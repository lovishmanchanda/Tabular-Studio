import {
  CancelledError,
  type AnswerExplanation,
  type Engine,
  type EarlyRunResult,
  type EngineProgress,
  type ExportFile,
  type ExportFormat,
  type ExplainAbout,
  type Explanation,
  type FinalTestResult,
  type LoadSettings,
  type OpenedFile,
  type PredictFileResult,
  type PredictRowResult,
  type RunFacts,
  type SearchConfig,
  type ChartData,
  type ChartRequest,
  type TableView,
  type SearchResult,
  type TrainOutcome,
  type TrainRequest,
  type TrainingEvent,
} from '@tabular-studio/engine-client';
import { friendlyError } from './errors';
import type { CallName, WorkerMessage, WorkerRequest, WorkerResult } from './protocol';

type Distribute<T> = T extends unknown ? Omit<T, 'id'> : never;
interface Waiting {
  resolve: (value: WorkerResult) => void;
  reject: (reason: Error) => void;
  onEvents?: (events: TrainingEvent[]) => void;
}

/** The in-browser engine: talks to the Python worker. */
export class BrowserEngine implements Engine {
  private worker!: Worker;
  private nextId = 1;
  private pending = new Map<number, Waiting>();
  private onProgress: (progress: EngineProgress) => void = () => undefined;
  /** Called with what the engine is loading on first use, and with null when it is done. */
  onNotice: (text: string | null) => void = () => undefined;
  /** Called when the engine's background worker dies, for example when the browser runs out of memory. */
  onCrash: (message: string) => void = () => undefined;
  private interrupt: Int32Array | null = null;
  private cancelFlag: Int32Array | null = null;
  private buffers: { interrupt: SharedArrayBuffer | null; cancel: SharedArrayBuffer | null } = {
    interrupt: null,
    cancel: null,
  };
  /** The file that is open, so a restarted engine can open it again. */
  private lastOpen: { file: { name: string; bytes: ArrayBuffer }; settings: LoadSettings } | null =
    null;

  constructor() {
    this.spawn();
  }

  private spawn(): void {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const message = event.data;
      if (message.type === 'notice') {
        this.onNotice(message.text);
        return;
      }
      if (message.type === 'progress') {
        this.onProgress({ stage: message.stage, step: message.step, steps: message.steps });
        return;
      }
      const waiting = this.pending.get(message.id);
      if (!waiting) return;
      if (message.type === 'events') {
        waiting.onEvents?.(message.events);
        return;
      }
      this.pending.delete(message.id);
      if (message.type === 'result') waiting.resolve(message.result);
      else
        waiting.reject(
          message.name === 'KeyboardInterrupt'
            ? new CancelledError()
            : new Error(friendlyError(message.name, message.message)),
        );
    };
    this.worker.onerror = (event) => {
      for (const waiting of this.pending.values())
        waiting.reject(new Error(event.message || 'The engine stopped unexpectedly'));
      this.pending.clear();
      this.onCrash(
        'The engine stopped unexpectedly. This usually means the browser ran out of memory, often with a large file or a big model.',
      );
    };
  }

  private send(
    message: Distribute<WorkerRequest>,
    onEvents?: (events: TrainingEvent[]) => void,
  ): Promise<WorkerResult> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, ...(onEvents ? { onEvents } : {}) });
      this.worker.postMessage({ ...message, id });
    });
  }

  async init(onProgress: (progress: EngineProgress) => void): Promise<void> {
    this.onProgress = onProgress;
    // Stopping running Python needs shared memory, which needs the page to be cross-origin isolated.
    const shared = typeof SharedArrayBuffer !== 'undefined' && self.crossOriginIsolated;
    this.buffers = {
      interrupt: shared ? new SharedArrayBuffer(4) : null,
      cancel: shared ? new SharedArrayBuffer(4) : null,
    };
    this.interrupt = this.buffers.interrupt ? new Int32Array(this.buffers.interrupt) : null;
    this.cancelFlag = this.buffers.cancel ? new Int32Array(this.buffers.cancel) : null;
    await this.send({ type: 'init', ...this.buffers });
  }

  async openFile(
    file: { name: string; bytes: ArrayBuffer },
    settings: LoadSettings = {},
  ): Promise<OpenedFile> {
    const { name, bytes } = file;
    const opened = (await this.send({ type: 'openFile', name, bytes, settings })) as OpenedFile;
    this.lastOpen = { file: { name, bytes }, settings: opened.settings };
    return opened;
  }

  async runEarly(pipeline: string, hashes: Record<string, string> = {}): Promise<EarlyRunResult> {
    return (await this.send({
      type: 'runEarly',
      pipeline,
      hashes: JSON.stringify(hashes),
    })) as EarlyRunResult;
  }

  async train(
    request: TrainRequest,
    onEvents: (events: TrainingEvent[]) => void,
  ): Promise<TrainOutcome> {
    if (this.cancelFlag) Atomics.store(this.cancelFlag, 0, 0);
    return (await this.send(
      {
        type: 'train',
        pipeline: request.pipeline,
        hashes: JSON.stringify(request.hashes),
        runId: request.runId,
        viz: request.viz,
      },
      onEvents,
    )) as TrainOutcome;
  }

  private async call<T>(
    fn: CallName,
    args: string[],
    extra: { file?: { name: string; bytes: ArrayBuffer }; blob?: Uint8Array } = {},
  ): Promise<T> {
    return (await this.send({ type: 'call', fn, args, ...extra })) as T;
  }

  tuneSearch(
    pipeline: string,
    hashes: Record<string, string>,
    config: SearchConfig,
  ): Promise<SearchResult> {
    if (this.cancelFlag) Atomics.store(this.cancelFlag, 0, 0);
    return this.call<SearchResult>('tune_search', [
      pipeline,
      JSON.stringify(hashes),
      JSON.stringify(config),
    ]);
  }

  tableAfter(
    pipeline: string,
    hashes: Record<string, string>,
    node: string,
    part: 'train' | 'validation' | 'all',
    rows: number,
  ): Promise<TableView> {
    return this.call<TableView>('table_after', [
      pipeline,
      JSON.stringify(hashes),
      node,
      part,
      String(rows),
    ]);
  }

  chartData(
    pipeline: string,
    hashes: Record<string, string>,
    node: string,
    request: ChartRequest,
  ): Promise<ChartData> {
    return this.call<ChartData>('chart_data', [
      pipeline,
      JSON.stringify(hashes),
      node,
      JSON.stringify(request),
    ]);
  }

  hasRun(runId: string): Promise<boolean> {
    return this.call<boolean>('has_run', [runId]);
  }

  explain(runId: string): Promise<Explanation> {
    return this.call<Explanation>('explain_run', [runId]);
  }

  explainAnswer(runId: string, about: ExplainAbout): Promise<AnswerExplanation> {
    return this.call<AnswerExplanation>('explain_answer', [runId, JSON.stringify(about)]);
  }

  finalTest(
    runId: string,
    metrics: string[],
    unlockReason = '',
    cutoff: number | null = null,
  ): Promise<FinalTestResult> {
    return this.call<FinalTestResult>('test_run', [
      runId,
      JSON.stringify(metrics),
      unlockReason,
      JSON.stringify(cutoff),
    ]);
  }

  predictFile(
    runId: string,
    file: { name: string; bytes: ArrayBuffer },
    cutoff: number | null = null,
  ): Promise<PredictFileResult> {
    const args = [runId, file.name, JSON.stringify(cutoff)];
    return this.call<PredictFileResult>('predict_file', args, { file });
  }

  predictRow(
    runId: string,
    values: Record<string, unknown>,
    cutoff: number | null = null,
  ): Promise<PredictRowResult> {
    return this.call<PredictRowResult>('predict_row', [
      runId,
      JSON.stringify(values),
      JSON.stringify(cutoff),
    ]);
  }

  async exportText(
    pipeline: string,
    run: Record<string, unknown>,
    formats: ExportFormat[],
  ): Promise<ExportFile[]> {
    const out = await this.call<{ files: ExportFile[] }>('export_text', [
      pipeline,
      JSON.stringify(run),
      JSON.stringify(formats),
    ]);
    return out.files;
  }

  runFacts(runId: string, run: Record<string, unknown>): Promise<RunFacts> {
    return this.call<RunFacts>('run_facts', [runId, JSON.stringify(run)]);
  }

  async exportBundle(runId: string, run: Record<string, unknown>): Promise<ExportFile[]> {
    const out = await this.call<{ files: ExportFile[] }>('export_bundle', [
      runId,
      JSON.stringify(run),
    ]);
    return out.files;
  }

  cacheKeys(): Promise<string[]> {
    return this.call<string[]>('cache_keys', []);
  }

  cacheExport(key: string): Promise<Uint8Array | null> {
    return this.call<Uint8Array | null>('cache_export', [key]);
  }

  cacheImport(key: string, blob: Uint8Array): Promise<boolean> {
    return this.call<boolean>('cache_import', [key], { blob });
  }

  /**
   * Stops the running job. With shared memory the training loop sees a flag at its next step and
   * the interrupt stops long library calls, so the engine keeps its state. Without it, the only
   * way to stop is to throw the worker away and start a new one, which takes a few seconds.
   */
  async cancel(): Promise<void> {
    if (this.pending.size === 0) return;
    if (this.cancelFlag && this.interrupt) {
      Atomics.store(this.cancelFlag, 0, 1);
      Atomics.store(this.interrupt, 0, 2);
      return;
    }
    const waiting = [...this.pending.values()];
    this.pending.clear();
    this.worker.terminate();
    for (const w of waiting) w.reject(new CancelledError());
    this.spawn();
    await this.init(this.onProgress);
    if (this.lastOpen) await this.openFile(this.lastOpen.file, this.lastOpen.settings);
  }

  dispose(): void {
    this.worker.terminate();
    this.pending.clear();
  }
}
