import type { VizLevel } from '@tabular-studio/engine-client';

/**
 * How much the browser engine's memory grows, per byte of the prepared feature table (rows times
 * columns times 8), while each algorithm trains and scores. Measured in the engine's own runtime
 * (Pyodide) on tables of 200,000 to 1,000,000 rows by 10 columns; see docs/research/guard-calibration.md.
 * A random forest also grows with its number of trees, so its factor is worked out from them.
 */
const FACTOR: Record<string, number> = {
  linear_regression: 8,
  ridge: 8,
  lasso: 8,
  elastic_net: 8,
  // Not measured on big tables yet: these take the nearest measured relative, kept on the safe side.
  adaboost: 10,
  hist_gradient_boosting: 8,
  lightgbm: 8,
  // Combined models hold several models at once. Not measured on big tables yet: kept on the safe side.
  bagging: 12,
  voting: 20,
  stacking: 24,
  logistic_regression: 7,
  naive_bayes: 8,
  decision_tree: 10,
  gradient_boosting: 7,
  mlp: 9,
  knn: 16,
  svm: 150,
};
const FOREST_BASE = 6;
const FOREST_PER_TREE = 0.85;
/** What the engine holds before any table is loaded (the libraries, about 220 MB with the first model). */
export const BASE_MB = 220;

/** Above this estimate the browser may run out of memory, so the screen warns first. */
export const WARN_MB = 1200;
/** Above this the run would almost certainly fail, so it does not start. */
export const BLOCK_MB = 2800;
/** A neural network in the browser handles about 94,000 row-epochs a second, so this is about a minute. */
export const MLP_ROW_EPOCH_LIMIT = 5_000_000;
/** From this long the screen says the run will take a while; from the second figure it does not start. */
export const SLOW_SECONDS = 60;
export const TOO_SLOW_SECONDS = 900;

/** Settings that change how long or how big a run is. Anything left out uses the model's default. */
export interface GuardSettings {
  epochs?: number;
  folds?: number;
  trees?: number;
  rounds?: number;
  depth?: number;
}

/**
 * About how many seconds the model step takes in the browser, from timings of the engine's own
 * runtime on a laptop: seconds per row (a random forest, per tree), and for nearest neighbours and
 * support vector machines seconds per row squared. Cross-validation repeats the fit for each fold.
 */
export function estimateSeconds(
  algorithm: string,
  rows: number,
  columns: number,
  settings: GuardSettings = {},
): number {
  const width = Math.sqrt(Math.max(1, columns) / 10);
  const folds = Math.max(1, settings.folds ?? 1);
  let seconds: number;
  switch (algorithm) {
    case 'random_forest':
    case 'extra_trees':
      seconds = rows * (settings.trees ?? 100) * 3.3e-6 * width;
      break;
    case 'gradient_boosting':
    case 'hist_gradient_boosting':
    case 'lightgbm':
    case 'adaboost':
      seconds = rows * (settings.rounds ?? 100) * 6e-8 * ((settings.depth ?? 3) / 3) * width;
      break;
    case 'decision_tree':
      seconds = rows * 1.5e-5 * width;
      break;
    case 'bagging':
    case 'voting':
    case 'stacking':
      // Several models trained one after another (stacking trains each again for the final model).
      seconds = rows * 3e-5 * width * (algorithm === 'stacking' ? 3 : 1);
      break;
    case 'knn':
      seconds = rows * rows * 1.5e-9;
      break;
    case 'svm':
      seconds = rows * rows * 4e-8;
      break;
    case 'mlp':
      seconds = (rows * (settings.epochs ?? 100)) / 94_000;
      break;
    default:
      seconds = rows * 1.2e-6 * width;
  }
  return seconds * (algorithm === 'knn' || algorithm === 'svm' ? 1 : folds);
}

const duration = (seconds: number): string =>
  seconds < 90
    ? `${Math.round(seconds)} seconds`
    : seconds < 5400
      ? `${Math.round(seconds / 60)} minutes`
      : `${(seconds / 3600).toFixed(1)} hours`;

export interface Guard {
  estimateMB: number;
  /** Why the run cannot start, or null. */
  blocking: string | null;
  /** A heads-up that does not stop the run, or null. */
  warning: string | null;
}

/**
 * Looks before the run starts: how much memory it will probably need, and whether a neural
 * network is bigger than the browser can finish in a reasonable time. The numbers are estimates
 * from the experiment (docs/research/spike-results.md), not promises.
 */
export function memoryGuard(
  rows: number,
  columns: number,
  algorithm: string,
  settings: GuardSettings = {},
): Guard {
  const factor =
    (algorithm === 'random_forest' || algorithm === 'extra_trees'
      ? FOREST_BASE + FOREST_PER_TREE * (settings.trees ?? 100)
      : (FACTOR[algorithm] ?? 8)) + (settings.folds ? 1 : 0);
  const estimateMB = Math.round(BASE_MB + (rows * columns * 8 * factor) / 1e6);
  const seconds = estimateSeconds(algorithm, rows, columns, settings);
  const n = rows.toLocaleString('en-GB');
  if (algorithm === 'mlp' && settings.epochs && rows * settings.epochs > MLP_ROW_EPOCH_LIMIT) {
    return {
      estimateMB,
      blocking: `${n} rows for ${settings.epochs} epochs is more than the browser can train in a reasonable time. Lower the epochs, use fewer rows, or choose another model.`,
      warning: null,
    };
  }
  if (estimateMB > BLOCK_MB) {
    return {
      estimateMB,
      blocking: `This would need about ${estimateMB.toLocaleString('en-GB')} MB of memory, more than the browser can give. Use fewer rows or columns, or a lighter model.`,
      warning: null,
    };
  }
  if (seconds > TOO_SLOW_SECONDS) {
    return {
      estimateMB,
      blocking: `${n} rows would take about ${duration(seconds)} with this model in the browser. Use fewer rows, or a faster model such as a random forest, XGBoost or a linear model.`,
      warning: null,
    };
  }
  if (estimateMB > WARN_MB) {
    return {
      estimateMB,
      blocking: null,
      warning: `This may need about ${estimateMB.toLocaleString('en-GB')} MB of memory. If the browser runs out, use fewer rows or columns.`,
    };
  }
  if (seconds > SLOW_SECONDS) {
    return {
      estimateMB,
      blocking: null,
      warning: `This will take about ${duration(seconds)} in the browser. You can press Stop at any time.`,
    };
  }
  return { estimateMB, blocking: null, warning: null };
}

/** `full` detail up to 50,000 rows, `light` above, as the event design says. */
export const defaultViz = (rows: number): VizLevel => (rows <= 50_000 ? 'full' : 'light');
