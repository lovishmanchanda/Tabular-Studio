import type {
  EarlyRunResult,
  LoadSettings,
  OpenedFile,
  TrainOutcome,
  TrainingEvent,
  VizLevel,
} from '@tabular-studio/engine-client';

/** Messages between the page and the engine worker. */
export type WorkerRequest =
  | {
      id: number;
      type: 'init';
      interrupt: SharedArrayBuffer | null;
      cancel: SharedArrayBuffer | null;
    }
  | { id: number; type: 'openFile'; name: string; bytes: ArrayBuffer; settings: LoadSettings }
  | { id: number; type: 'runEarly'; pipeline: string; hashes: string }
  | {
      id: number;
      type: 'train';
      pipeline: string;
      hashes: string;
      runId: string;
      viz: VizLevel;
    }
  /** A call to one of the session functions listed in the worker, with plain-text arguments. */
  | {
      id: number;
      type: 'call';
      fn: CallName;
      args: string[];
      /** A file the call reads, for example the new rows to predict. */
      file?: { name: string; bytes: ArrayBuffer };
      /** Bytes handed to the call, for a result-cache entry. */
      blob?: Uint8Array;
    };

export type CallName =
  | 'has_run'
  | 'explain_run'
  | 'explain_answer'
  | 'tune_search'
  | 'table_after'
  | 'chart_data'
  | 'test_run'
  | 'predict_file'
  | 'predict_row'
  | 'export_text'
  | 'run_facts'
  | 'export_bundle'
  | 'cache_keys'
  | 'cache_export'
  | 'cache_import';

export type WorkerResult =
  | OpenedFile
  | EarlyRunResult
  | TrainOutcome
  | Uint8Array
  | boolean
  | string[]
  | Record<string, unknown>
  | null;

export type WorkerMessage =
  | { type: 'progress'; stage: string; step: number; steps: number }
  /** What the engine is busy with outside a start-up step, for example a first-time download. Null clears it. */
  | { type: 'notice'; text: string | null }
  | { type: 'events'; id: number; events: TrainingEvent[] }
  | { type: 'result'; id: number; result: WorkerResult }
  | { type: 'error'; id: number; name: string; message: string };
