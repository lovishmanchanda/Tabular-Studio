/// <reference lib="webworker" />
// The in-browser engine: Python (Pyodide) running in a worker, so the page stays responsive.
// It loads the Python runtime and the Tabular Studio package from this site, never from another host.
import type { OpenedFile, TrainingEvent } from '@tabular-studio/engine-client';
import type { WorkerMessage, WorkerRequest, WorkerResult } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

interface PyodideApi {
  FS: { mkdirTree(path: string): void; writeFile(path: string, data: Uint8Array | string): void };
  loadPackage(names: string | string[]): Promise<void>;
  runPython(code: string): unknown;
  globals: {
    get(name: string): unknown;
    set(name: string, value: unknown): void;
    delete(name: string): void;
  };
  setInterruptBuffer(buffer: Int32Array): void;
}

const BASE = self.location.origin;
let pyodide: PyodideApi | null = null;
let queue: Promise<void> = Promise.resolve();
/** Steps that need scikit-learn. The package is large, so it loads on first use, not at start-up. */
const DROPPABLE = new Set(['batch_end', 'weights_snapshot', 'activation_sample', 'sample_rows']);
const LEARNING_STEPS = [
  'impute',
  'handle_outliers',
  'encode',
  'scale',
  'select_features',
  'reduce_dimensions',
  'custom_code',
  'model',
  'validate',
];
/**
 * Files with at least this many rows get pyarrow, so cached results are stored as compressed
 * Feather. Below it the cache falls back to compressed pickles, which are fast enough for small
 * tables and save a 10 MB download.
 */
const ARROW_ROWS = 100_000;
let rowCount = 0;

/** Libraries that are downloaded when something first needs them, and what the page says meanwhile. */
const ON_DEMAND = {
  'scikit-learn':
    'Loading the modelling library (scikit-learn, about 20 MB). This happens once, and the browser keeps it.',
  pyarrow: 'Loading the table library for large files (pyarrow, about 10 MB). This happens once.',
  xgboost: 'Loading XGBoost (about 1 MB). This happens once.',
  lightgbm: 'Loading LightGBM (about 3 MB). This happens once.',
  'python-calamine': 'Loading the spreadsheet reader (under 1 MB). This happens once.',
} as const;
const loaded = new Set<string>();

/** Loads a library the first time it is needed, and tells the page why the pause is happening. */
async function need(library: keyof typeof ON_DEMAND): Promise<void> {
  if (loaded.has(library)) return;
  post({ type: 'notice', text: ON_DEMAND[library] });
  try {
    await pyodide?.loadPackage(library);
    loaded.add(library);
  } finally {
    post({ type: 'notice', text: null });
  }
}

/** Loads the heavier libraries a pipeline needs. */
async function ensurePackagesFor(pipelineJson: string): Promise<void> {
  const nodes = (JSON.parse(pipelineJson) as { nodes: { type: string }[] }).nodes;
  if (nodes.some((n) => LEARNING_STEPS.includes(n.type))) await need('scikit-learn');
  if (rowCount >= ARROW_ROWS) await need('pyarrow');
  if (pipelineJson.includes('"gradient_boosting"')) await need('xgboost');
  if (pipelineJson.includes('"lightgbm"')) await need('lightgbm');
}

const post = (message: WorkerMessage): void => self.postMessage(message);

/** Runs Python source with named values and returns the text it leaves in `_out`. */
function py(source: string, values: Record<string, unknown> = {}): string {
  if (!pyodide) throw new Error('The engine has not started');
  for (const [name, value] of Object.entries(values)) pyodide.globals.set(name, value);
  pyodide.runPython(source);
  return String(pyodide.globals.get('_out'));
}

/** Puts a data file where Python can read it, with the reader it needs. Returns its path. */
async function storeFile(file: { name: string; bytes: ArrayBuffer }): Promise<string> {
  pyodide?.FS.mkdirTree('/data');
  const path = `/data/${file.name.replace(/[^\w.-]/g, '_')}`;
  pyodide?.FS.writeFile(path, new Uint8Array(file.bytes));
  if (py('_out = session.is_spreadsheet(_path)', { _path: path }) === 'true')
    await need('python-calamine');
  return path;
}

async function init(
  interrupt: SharedArrayBuffer | null,
  cancel: SharedArrayBuffer | null,
  id: number,
): Promise<void> {
  const steps = 4;
  const progress = (step: number, stage: string): void =>
    post({ type: 'progress', stage, step, steps });

  progress(1, 'Starting Python');
  const { loadPyodide } = (await import(/* @vite-ignore */ `${BASE}/pyodide/pyodide.mjs`)) as {
    loadPyodide(options: { indexURL: string }): Promise<PyodideApi>;
  };
  pyodide = await loadPyodide({ indexURL: `${BASE}/pyodide/` });

  progress(2, 'Loading the data tools');
  await pyodide.loadPackage(['numpy', 'pandas']);

  progress(3, 'Loading Tabular Studio');
  const manifest = (await (await fetch(`${BASE}/engine/manifest.json`)).json()) as {
    python: string[];
  };
  pyodide.FS.mkdirTree('/py/tabular_studio_nodes');
  pyodide.FS.mkdirTree('/registry');
  for (const file of manifest.python) {
    pyodide.FS.writeFile(`/py/${file}`, await (await fetch(`${BASE}/engine/${file}`)).text());
  }
  pyodide.FS.writeFile(
    '/registry/registry.json',
    await (await fetch(`${BASE}/engine/registry.json`)).text(),
  );
  py(
    "import os, sys\nos.environ['TABULAR_STUDIO_REGISTRY'] = '/registry/registry.json'\nsys.path.insert(0, '/py')\nfrom tabular_studio_nodes import session\n_out = 'ok'",
  );
  if (interrupt) pyodide.setInterruptBuffer(new Int32Array(interrupt));
  if (cancel) {
    // The training loops read this flag at every step, because some libraries swallow the interrupt.
    pyodide.globals.set('_cancel_flag', new Int32Array(cancel));
    py("session.set_cancel_flag(_cancel_flag)\n_out = 'ok'");
  }

  progress(4, 'Ready');
  post({ type: 'result', id, result: null });
}

/** Runs a training job. Events leave the worker in batches, so the page is not flooded. */
function runTrain(request: Extract<WorkerRequest, { type: 'train' }>): WorkerResult {
  let queue: TrainingEvent[] = [];
  let lastFlush = performance.now();
  const flush = (): void => {
    if (queue.length === 0) return;
    post({ type: 'events', id: request.id, events: queue });
    queue = [];
    lastFlush = performance.now();
  };
  const send = (text: string): void => {
    const event = JSON.parse(text) as TrainingEvent;
    const previous = queue[queue.length - 1];
    // A droppable event replaces an unsent one of the same kind, so a busy page never falls behind.
    if (
      previous &&
      DROPPABLE.has(event.type) &&
      previous.type === event.type &&
      previous.node === event.node
    )
      queue[queue.length - 1] = event;
    else queue.push(event);
    if (performance.now() - lastFlush >= 33 || queue.length >= 60) flush();
  };
  try {
    const out = py('_out = session.run_train(_pipeline, _hashes, _run_id, _viz, _send)', {
      _pipeline: request.pipeline,
      _hashes: request.hashes,
      _run_id: request.runId,
      _viz: request.viz,
      _send: send,
    });
    return JSON.parse(out) as WorkerResult;
  } finally {
    flush();
  }
}

/** Calls one of the session functions after a run: explain, test, predict, export and the saved cache. */
async function runCall(request: Extract<WorkerRequest, { type: 'call' }>): Promise<WorkerResult> {
  const names = request.args.map((_, i) => `_a${i}`);
  const values: Record<string, unknown> = {};
  request.args.forEach((value, i) => (values[`_a${i}`] = value));
  const call = `session.${request.fn}(${names.join(', ')})`;
  switch (request.fn) {
    case 'has_run':
      return py(`_out = 'true' if ${call} else 'false'`, values) === 'true';
    case 'cache_import': {
      values['_blob'] = request.blob;
      const ok = py(
        `_out = 'true' if session.cache_import(_a0, _blob.to_py().tobytes()) else 'false'`,
        values,
      );
      return ok === 'true';
    }
    case 'cache_export': {
      py(`_blob = ${call}\n_out = 'none' if _blob is None else 'some'`, values);
      const proxy = pyodide?.globals.get('_blob') as
        { toJs(): Uint8Array; destroy(): void } | undefined;
      if (!proxy || typeof proxy.toJs !== 'function') return null;
      const bytes = proxy.toJs();
      proxy.destroy();
      return bytes;
    }
    case 'predict_file': {
      if (!request.file) throw new Error('No file to predict for');
      values['_a1'] = await storeFile(request.file);
      return JSON.parse(py(`_out = ${call}`, values)) as WorkerResult;
    }
    case 'tune_search':
    case 'chart_data':
    case 'table_after':
      await ensurePackagesFor(request.args[0] ?? '');
      return JSON.parse(py(`_out = ${call}`, values)) as WorkerResult;
    case 'cache_keys':
    default:
      return JSON.parse(py(`_out = ${call}`, values)) as WorkerResult;
  }
}

async function handle(request: WorkerRequest): Promise<void> {
  try {
    let result: WorkerResult = null;
    if (request.type === 'init') {
      await init(request.interrupt, request.cancel, request.id);
      return;
    }
    if (request.type === 'train') {
      await ensurePackagesFor(request.pipeline);
      result = runTrain(request);
      post({ type: 'result', id: request.id, result });
      return;
    }
    if (request.type === 'call') {
      post({ type: 'result', id: request.id, result: await runCall(request) });
      return;
    }
    if (request.type === 'openFile') {
      const opened = JSON.parse(
        py('_out = session.open_file(_path, _settings)', {
          _path: await storeFile(request),
          _settings: JSON.stringify(request.settings),
        }),
      ) as OpenedFile;
      rowCount = opened.profile.rows;
      result = opened;
    } else {
      await ensurePackagesFor(request.pipeline);
      result = JSON.parse(
        py('_out = session.run_early(_pipeline, _hashes)', {
          _pipeline: request.pipeline,
          _hashes: request.hashes,
        }),
      ) as WorkerResult;
    }
    post({ type: 'result', id: request.id, result });
  } catch (error) {
    const e = error as { type?: string; name?: string; message?: string };
    const lines = String(e.message ?? error)
      .trim()
      .split('\n');
    post({
      type: 'error',
      id: request.id,
      name: e.type ?? e.name ?? 'Error',
      message: lines[lines.length - 1] ?? 'Something went wrong',
    });
  }
}

// Jobs run one at a time, in the order they arrive.
self.onmessage = (event: MessageEvent<WorkerRequest>): void => {
  queue = queue.then(() => handle(event.data));
};
