// Measures time and memory of one model on one generated table, inside Pyodide (the same engine as the browser).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const ROOT = path.resolve(import.meta.dirname, '../..');
const require = createRequire(ROOT + '/package.json');
const { loadPyodide } = await import(require.resolve('pyodide/pyodide.mjs'));
const [algorithm, rowsArg, task = 'regression'] = process.argv.slice(2);
const rows = Number(rowsArg);
const COLS = 10;
const src = path.join(ROOT, 'packages/nodes-py/src/tabular_studio_nodes');

const py = await loadPyodide({ packageCacheDir: path.join(ROOT, '.local', 'pyodide-cache') });
await py.loadPackage(['numpy', 'pandas', 'scipy', 'scikit-learn', ...(algorithm === 'gradient_boosting' ? ['xgboost'] : [])]);
py.FS.mkdirTree('/py/tabular_studio_nodes');
for (const f of fs.readdirSync(src).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`/py/tabular_studio_nodes/${f}`, fs.readFileSync(path.join(src, f), 'utf8'));
py.FS.mkdirTree('/registry');
py.FS.writeFile('/registry/registry.json', fs.readFileSync(path.join(ROOT, 'packages/registry/data/registry.json'), 'utf8'));
py.runPython("import os, sys\nos.environ['TABULAR_STUDIO_REGISTRY']='/registry/registry.json'\nsys.path.insert(0,'/py')\nfrom tabular_studio_nodes import session");
const heap = () => py._module.HEAPU8.length / 1e6;
const h0 = heap();

// the table, made inside Python so no time is spent on parsing here
py.runPython(`
import numpy as np, pandas as pd, io
rng = np.random.default_rng(1)
X = rng.normal(size=(${rows}, ${COLS}))
w = rng.normal(size=${COLS})
y = X @ w + rng.normal(scale=0.5, size=${rows})
df = pd.DataFrame(X, columns=[f"f{i}" for i in range(${COLS})])
df["y"] = (y > np.median(y)).astype(int) if "${task}" == "classification" else y
df.to_csv("/data.csv", index=False)
del X, df
import gc; gc.collect()
`);
const t0 = performance.now();
py.runPython("session.open_file('/data.csv', '{}')");
const openMs = performance.now() - t0;
const h1 = heap();

const cols = [...Array(COLS)].map((_, i) => ({ name: `f${i}`, dtype: 'float', role: 'feature' }));
cols.push({ name: 'y', dtype: task === 'classification' ? 'int' : 'float', role: 'target' });
const params = {
  random_forest: { n_estimators: 50 },
  gradient_boosting: { n_estimators: 100 },
  mlp: { hidden_layers: [32], epochs: 5, early_stopping: false },
}[algorithm] ?? {};
const p = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { value: v, source: 'user' }]));
const pipeline = {
  schemaVersion: '0.1', project: { name: 'cal', seed: 42, mode: 'expert' },
  dataset: { source: { kind: 'local-file', name: 'x.csv' }, columns: cols },
  task: { type: task, primaryMetric: task === 'classification' ? 'f1' : 'rmse' },
  nodes: [
    { id: 'n0', type: 'load_csv', params: {} },
    { id: 'n1', type: 'split', inputs: ['n0'], params: p({}) },
    { id: 'n2', type: 'scale', inputs: ['n1'], fit_on: 'train', params: p({}) },
    { id: 'm1', type: 'model', inputs: ['n2'], params: p({ algorithm, ...params }) },
    { id: 'v1', type: 'validate', inputs: ['m1'], params: p({ method: 'holdout' }) },
  ],
};
py.globals.set('_p', JSON.stringify(pipeline));
const t1 = performance.now();
let out;
try {
  out = JSON.parse(py.runPython("session.run_train(_p, '{}', 'cal', 'off', lambda _: None)"));
} catch (e) { out = { status: 'crashed', error: String(e).split('\n').slice(-2).join(' ') }; }
const trainMs = performance.now() - t1;
const h2 = heap();
const tableMB = (rows * (COLS + 1) * 8) / 1e6;
console.log(JSON.stringify({
  algorithm, task, rows, tableMB: +tableMB.toFixed(1), openMs: Math.round(openMs), trainMs: Math.round(trainMs),
  status: out.status, error: out.error?.message ?? out.error, timings: out.timings,
  heapAfterRuntimeMB: Math.round(h0), heapAfterOpenMB: Math.round(h1), heapAfterTrainMB: Math.round(h2),
  openFactor: +((h1 - h0) / tableMB).toFixed(1), trainFactor: +((h2 - h0) / tableMB).toFixed(1),
}));
