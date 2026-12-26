/**
 * The contract between the app and whatever runs the Python steps: the in-browser worker today,
 * the local companion later. See docs/architecture/engine-choice.md.
 */

export type ColumnDtype = 'int' | 'float' | 'bool' | 'category' | 'string' | 'datetime';

export interface ColumnProfile {
  name: string;
  dtype: ColumnDtype;
  missing: number;
  missingPct: number;
  unique: number;
  uniquePct: number;
  constant: boolean;
  /** Looks like an identifier: nearly every value is different. */
  idLike: boolean;
  /** Text that is really numbers (at least 95% of values parse as numbers). */
  numberLike?: boolean;
  min?: number | string | null;
  max?: number | string | null;
  mean?: number | null;
  median?: number | null;
  std?: number | null;
  skew?: number | null;
  q1?: number | null;
  q3?: number | null;
  outliers?: number;
  /** Correlation with the target (number columns), when the target is a number or has two classes. */
  targetCorr?: number | null;
  /**
   * How well this column alone tells the target's classes apart, as balanced accuracy from 0 to 1
   * (targets with 20 different values or fewer).
   */
  targetSeparation?: number | null;
  /** Correlation of a date column with the target: does the target drift over time? */
  targetTrend?: number | null;
  histogram?: { counts: number[]; min: number | null; max: number | null };
  top?: { value: string; count: number }[];
  /** Text columns only: cells that look like a stand-in for a missing value ("?", "-", " ", "unknown"), with counts. */
  markers?: { value: string; count: number }[];
}

export interface TargetProfile {
  name: string;
  missing: number;
  unique: number;
  classes: { value: string; count: number }[];
  minorityShare?: number | null;
  skew?: number | null;
}

export interface DatasetProfile {
  rows: number;
  columnCount: number;
  duplicates: number;
  memoryMB: number | null;
  columns: ColumnProfile[];
  target?: TargetProfile;
}

/** Rows per part, and the profile of what the early steps produced. */
export interface EarlyRunResult {
  rows: Record<string, number>;
  /** After a split: the profile of the training rows right after the split, before any fill or encode. */
  trainProfile?: DatasetProfile;
  /** The training rows as they leave the last step: what a model would receive. */
  outputProfile?: DatasetProfile;
  /** Which steps ran and which were loaded from the result cache. */
  ran?: { executed: string[]; reused: string[] };
  cache?: { entries: number; megabytes: number; format: string };
  /** Before a split: the profile of the single table. */
  profile?: DatasetProfile;
}

export interface LoadSettings {
  delimiter?: string;
  header?: boolean;
  encoding?: string;
  missingMarkers?: string[];
  sampleRows?: number | null;
  /** The sheet of a spreadsheet. Left out, the first one that is not empty. */
  sheet?: string | null;
  /** Rows above the column names. Left out, worked out for a spreadsheet and none for a CSV. */
  skipRows?: number | null;
}

/** A file the engine has read. */
export interface OpenedFile {
  profile: DatasetProfile;
  /** What it was read with, including anything the engine worked out itself. */
  settings: LoadSettings;
  /** The sheets of a spreadsheet, none for a CSV. */
  sheets: string[];
}

/** How much detail a training run reports. `full` sends everything, `off` only the basics. */
export type VizLevel = 'off' | 'light' | 'full';

/** One thing that happened during a run (see docs/design/training-events.md). */
export interface TrainingEvent {
  v: 1;
  runId: string;
  /** Counts up by one per event. A gap means a droppable event was dropped. */
  seq: number;
  /** Milliseconds since the run started. */
  t: number;
  node: string | null;
  trial: number | null;
  type: string;
  /** `live` came from the real training process, `replay` was rebuilt from the fitted model. */
  source: 'live' | 'replay';
  data: Record<string, unknown>;
}

export type Scores = Record<string, number | null>;

export interface RunError {
  code: string;
  message: string;
  hint: string;
}

/** Rows in each part of the split. */
export type RowCounts = Record<'train' | 'validation' | 'test', number>;

/** What a training run produced. */
export interface TrainOutcome {
  status: 'succeeded' | 'failed' | 'cancelled';
  durationMs: number;
  error?: RunError;
  modelNode?: string;
  algorithm?: string;
  /** Per-algorithm detail from the fit: curves, early stopping, number of trees. */
  fit?: Record<string, unknown> | null;
  train?: Scores | null;
  validation?: Scores | null;
  /** Rows in each part of the split the model was trained with. */
  rows?: RowCounts;
  method?: string;
  spread?: Record<string, { mean: number | null; std: number | null }> | null;
  folds?: Scores[] | null;
  timings?: Record<string, number>;
  ran?: { executed: string[]; reused: string[] };
  /** Classification: recall, rows and share of each class on the validation rows. */
  classRecall?: Record<string, { recall: number; support: number; share: number }> | null;
}

/** One setting to search, and the range to try. `range` is [lowest, highest]. */
export interface SearchSetting {
  type: 'int' | 'float';
  range: [number, number];
  scale?: 'linear' | 'log';
}

export interface SearchConfig {
  method: 'grid' | 'random' | 'bayesian';
  nTrials: number;
  folds: number;
  /** Stops starting new trials after this many seconds. */
  timeLimitSeconds?: number | null;
  space: Record<string, SearchSetting>;
}

export interface SearchTrial {
  settings: Record<string, number | string | boolean | null>;
  /** The main score, averaged over the folds. Null when every fold failed. */
  score: number | null;
  spread: number | null;
  seconds: number;
}

/** One column of a table preview: how it differs from the step before. */
export interface TableColumn {
  name: string;
  dtype: ColumnDtype;
  status: 'new' | 'changed' | 'same';
}

/** The first rows of the table as it leaves one step. The test rows are never part of it. */
export interface TableView {
  node: string;
  type: string;
  part: 'all' | 'train' | 'validation';
  /** Rows in each part that can be shown (the test rows are not listed). */
  partRows: Record<string, number>;
  /** Rows in the same part before this step, or null for the first step. */
  previousRows: number | null;
  columns: TableColumn[];
  removedColumns: string[];
  /** Columns that did not fit in the view. */
  moreColumns: number;
  rows: (string | number | boolean | null)[][];
}

/** What a chart on the Explore screen asks for. Every chart is drawn from the training rows. */
export type ChartRequest =
  | { kind: 'scatter'; x: string; y: string; color?: string }
  | { kind: 'correlation'; columns: string[] }
  | { kind: 'by_class'; column: string; group: string };

export interface ScatterData {
  kind: 'scatter';
  x: string;
  y: string;
  /** The values of the colouring column, most common first. Empty when the points are not coloured. */
  groups: string[];
  /** x, y and the index of the point's group. */
  points: [number, number, number][];
  rows: number;
  /** Rows with a value for both columns. */
  used: number;
  /** Points drawn: a sample when there are many. */
  shown: number;
  correlation: number | null;
}
export interface CorrelationData {
  kind: 'correlation';
  columns: string[];
  matrix: (number | null)[][];
}
export interface ByClassData {
  kind: 'by_class';
  column: string;
  group: string;
  groups: {
    group: string;
    count: number;
    min: number | null;
    q1: number | null;
    median: number | null;
    q3: number | null;
    max: number | null;
    mean: number | null;
  }[];
}
export type ChartData = ScatterData | CorrelationData | ByClassData;

/** Settings tried by cross-validation on the training rows, best first. */
export interface SearchResult {
  algorithm: string;
  metric: string;
  higherIsBetter: boolean;
  method: 'grid' | 'random' | 'bayesian';
  folds: number;
  trials: SearchTrial[];
  tried: number;
  planned: number;
  stopped: 'time_limit' | 'cancelled' | null;
  searched: string[];
  seconds: number;
}

/** What is needed to count right and wrong calls at any cut-off: every validation row, once. */
export interface CutoffRows {
  /** A probability from 0 to 1, or a distance on the model's own scale. */
  kind: 'probability' | 'score';
  /** The cut-off the model uses by itself. A row above it is called the positive class. */
  own: number;
  /** The positive class: the second in sorted order. */
  positive: string;
  scores: number[];
  /** 1 for a row that really is the positive class, 0 for one that is not. */
  truth: number[];
}

/** What a trained model relies on and where it fails, computed on rows it did not learn from. */
export interface Explanation {
  partition: 'validation' | 'train';
  rows: number;
  task: 'regression' | 'classification';
  /** The columns of the file the model needs, in the order of the file. */
  needs: string[];
  /** How much the score drops when one feature is shuffled, largest first. */
  importance: { feature: string; importance: number; spread: number }[];
  confusion?: {
    classes: string[];
    /** Rows are the actual class, columns the predicted one. */
    matrix: number[][];
    perClass: { class: string; precision: number; recall: number; f1: number; support: number }[];
  };
  errorRate?: number;
  residuals?: {
    actual: number[];
    predicted: number[];
    meanError: number;
    meanAbsoluteError: number;
    p90AbsoluteError: number;
  };
  /** How far off the answers were, in bars (a number model). */
  errorHistogram?: { edges: number[]; counts: number[] };
  /** ROC and precision-recall curves (a two-class model). The second class is the positive one. */
  curves?: {
    positive: string;
    /** The share of rows that are the positive class. */
    share: number;
    roc: { fpr: number[]; tpr: number[]; auc: number };
    pr: { recall: number[]; precision: number[]; average: number };
  };
  /** Set for a two-class model that gives scores, when the split kept validation rows. */
  cutoff?: CutoffRows | null;
  worst: {
    position: number;
    actual: number | string;
    predicted: number | string;
    error?: number;
    confidence?: number;
    values: Record<string, number | string | null>;
    /** The row's place in the file, counted from 0. It can be asked about with `explainAnswer`. */
    row?: number;
    /** The line of the file the row is on, as a spreadsheet counts them. */
    fileRow?: number;
    /** The same row as it was in the file, before filling, encoding or scaling. */
    original?: Record<string, number | string | null>;
  }[];
}

/**
 * The answer to explain: a row the explanation lists, or values typed into a form, with the cut-off
 * the answer was given at if one was chosen.
 */
export type ExplainAbout =
  { row: number } | { values: Record<string, unknown>; cutoff?: number | undefined };

/** Why the model gave one row its answer. The usual answer plus every push is the answer. */
export interface AnswerExplanation {
  /** What the numbers are: a predicted value, the chance of the predicted class, or its score. */
  kind: 'value' | 'chance' | 'score';
  answer: number;
  /** The average for ordinary training rows. */
  usual: number;
  predicted: number | string | boolean;
  /** Every column the model was given, biggest push first. */
  columns: {
    column: string;
    value: number | string | boolean | null;
    push: number;
    /** How far the push could be off, because it is estimated from a sample. */
    unsure: number;
  }[];
}

export interface FinalTestResult {
  test: Scores;
  rows: number;
  /** A 95% range for the main score, from resampling the test rows. */
  interval: [number, number] | null;
  metric: string;
}

export interface PredictFileResult {
  rows: number;
  columns: string[];
  csv: string;
  preview: Record<string, unknown>[];
}

export interface PredictRowResult {
  prediction: number | string;
  scores: Record<string, number>;
}

/** A file the engine made for the user to save. */
export interface ExportFile {
  name: string;
  mime: string;
  encoding: 'text' | 'base64';
  content: string;
}

/** What the report says about a trained run, in the words of its model card. */
export interface RunFacts {
  /** Rows in each part of the split the model was trained with. */
  rows: RowCounts;
  /** The steps in the order they ran, one line each. */
  steps: string[];
  /** Where to be careful with the model. */
  limits: string[];
  /** The versions of the libraries it ran with. */
  libraries: Record<string, string>;
}

export type ExportFormat = 'script' | 'notebook' | 'card';

export interface TrainRequest {
  pipeline: string;
  hashes: Record<string, string>;
  runId: string;
  viz: VizLevel;
}

export type EnginePhase = 'idle' | 'loading' | 'ready' | 'error';

export interface EngineProgress {
  /** Plain-language name of what is happening. */
  stage: string;
  step: number;
  steps: number;
}

export interface Engine {
  /** Starts the engine. Resolves when it is ready to work. */
  init(onProgress: (progress: EngineProgress) => void): Promise<void>;
  /** Reads a CSV or spreadsheet the user chose. The bytes stay on this computer. */
  openFile(
    file: { name: string; bytes: ArrayBuffer },
    settings?: LoadSettings,
  ): Promise<OpenedFile>;
  /**
   * Runs a pipeline of data and preparation steps on the open file. `pipeline` is the pipeline
   * JSON. `hashes` maps each step id to its hash; steps whose result is cached under that hash
   * are loaded instead of run.
   */
  runEarly(pipeline: string, hashes?: Record<string, string>): Promise<EarlyRunResult>;
  /**
   * Trains the model the pipeline ends with and validates it, streaming events as they happen.
   * `onEvents` gets batches of events (roughly 30 times a second at most).
   */
  train(request: TrainRequest, onEvents: (events: TrainingEvent[]) => void): Promise<TrainOutcome>;
  /** Tries many settings of the model the pipeline ends with, scored by cross-validation on the training rows. */
  tuneSearch(
    pipeline: string,
    hashes: Record<string, string>,
    config: SearchConfig,
  ): Promise<SearchResult>;
  /** The first rows of the table as it leaves one step, and what changed since the step before. */
  tableAfter(
    pipeline: string,
    hashes: Record<string, string>,
    node: string,
    part: 'train' | 'validation' | 'all',
    rows: number,
  ): Promise<TableView>;
  /** Points and summaries for a chart of the training rows as they leave one step. */
  chartData(
    pipeline: string,
    hashes: Record<string, string>,
    node: string,
    request: ChartRequest,
  ): Promise<ChartData>;
  /** Whether a trained run is still in the engine's memory (it is not after a reload). */
  hasRun(runId: string): Promise<boolean>;
  /** What the model relies on and where it fails, on validation rows. */
  explain(runId: string): Promise<Explanation>;
  /** How far each column pushed the answer for one row. */
  explainAnswer(runId: string, about: ExplainAbout): Promise<AnswerExplanation>;
  /**
   * Scores the model on the test rows. The second look at the same model needs a written reason.
   * The page keeps the log; the engine only refuses a repeat without a reason. Like the two
   * predictions below, it uses the chosen cut-off of a two-class model, or the model's own.
   */
  finalTest(
    runId: string,
    metrics: string[],
    unlockReason?: string,
    cutoff?: number | null,
  ): Promise<FinalTestResult>;
  /** Predicts for every row of a new CSV or spreadsheet. */
  predictFile(
    runId: string,
    file: { name: string; bytes: ArrayBuffer },
    cutoff?: number | null,
  ): Promise<PredictFileResult>;
  /** Predicts for one row of values typed into a form. */
  predictRow(
    runId: string,
    values: Record<string, unknown>,
    cutoff?: number | null,
  ): Promise<PredictRowResult>;
  /** The script, notebook and model card for a pipeline. No trained model is needed. */
  exportText(
    pipeline: string,
    run: Record<string, unknown>,
    formats: ExportFormat[],
  ): Promise<ExportFile[]>;
  /** The steps, row counts and limits of a trained run, for the report. */
  runFacts(runId: string, run: Record<string, unknown>): Promise<RunFacts>;
  /** The model bundle (a zip) for a trained run. */
  exportBundle(runId: string, run: Record<string, unknown>): Promise<ExportFile[]>;
  /** Result cache: the keys held, one entry as bytes, and putting one back. */
  cacheKeys(): Promise<string[]>;
  cacheExport(key: string): Promise<Uint8Array | null>;
  cacheImport(key: string, blob: Uint8Array): Promise<boolean>;
  /** Asks the running job to stop. Resolves when the engine is ready for the next job. */
  cancel(): Promise<void>;
  dispose(): void;
}

/** Thrown when a job was stopped by the user. */
export class CancelledError extends Error {
  constructor() {
    super('Stopped');
    this.name = 'CancelledError';
  }
}
