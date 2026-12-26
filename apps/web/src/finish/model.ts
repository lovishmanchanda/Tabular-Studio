import { canonicalJson, effectiveParams, type PipelineNode } from '@tabular-studio/schema';
import { create } from 'zustand';
import { loadStepParams } from '../pipeline/build';
import type { RunRecord } from '../runs/records';
import { getEngine } from '../state/engine';
import { useProject } from '../state/project';
import { getDataKey } from '../state/run';

/** How a model trained again compares with the saved scores of the same run. */
export interface Reproduction {
  /** Largest difference between a saved and a repeated validation score, as a share of the saved score. */
  worst: number;
  identical: boolean;
  checkedAt: string;
}

interface FinishState {
  /** Whether the model of a run is being trained again (after a reload it is no longer in memory). */
  preparing: string | null;
  /** Whether a model is being scored on the test rows, on any screen. */
  testing: boolean;
  reproduction: Record<string, Reproduction>;
}
export const useFinish = create<FinishState>(() => ({
  preparing: null,
  testing: false,
  reproduction: {},
}));

/** Scores this close count as identical: the same code and seed give the same numbers to the last digits. */
const SAME = 1e-9;

export function compareScores(
  saved: Record<string, number | null> | null | undefined,
  again: Record<string, number | null> | null | undefined,
): number {
  let worst = 0;
  for (const [name, a] of Object.entries(saved ?? {})) {
    const b = again?.[name];
    if (typeof a !== 'number' || typeof b !== 'number') continue;
    worst = Math.max(worst, Math.abs(a - b) / Math.max(Math.abs(a), 1e-12));
  }
  return worst;
}

/** Refuses a run when the file open now is another one, or is read in another way than for the run. */
export async function requireRunFile({ dataset, pipelineSnapshot }: RunRecord): Promise<void> {
  if (dataset.fingerprint !== (await getDataKey()))
    throw new Error(
      'The file open now is not the one this model was trained on. Open the original file.',
    );
  const load = pipelineSnapshot.nodes.find((n) => n.type === 'load_csv') as PipelineNode;
  const settings = (params: PipelineNode['params']): string =>
    canonicalJson(effectiveParams({ ...load, params }, pipelineSnapshot.task.type));
  if (
    settings(load.params) !==
    settings(loadStepParams(useProject.getState().dataset?.settings ?? {}))
  )
    throw new Error(
      'The file is now read in another way than for this model. Undo that change, or train the model again.',
    );
}

/**
 * Makes sure the model of a run is in the engine's memory. After a reload it is not, so it is
 * trained again from the run's own saved pipeline, seed and file; the scores are compared with the
 * saved ones, which doubles as the reproduce check.
 */
export async function ensureModel(run: RunRecord, force = false): Promise<Reproduction | null> {
  const engine = getEngine();
  // Asked first: a file that is being opened is open by the time the engine answers.
  const held = await engine.hasRun(run.runId);
  await requireRunFile(run);
  if (held && !force) return null;
  useFinish.setState({ preparing: run.runId });
  try {
    const outcome = await engine.train(
      {
        pipeline: JSON.stringify(run.pipelineSnapshot),
        hashes: run.nodeHashes,
        runId: run.runId,
        viz: 'off',
      },
      () => undefined,
    );
    if (outcome.status !== 'succeeded')
      throw new Error(outcome.error?.message ?? 'The model could not be trained again.');
    const worst = compareScores(run.metrics.validation, outcome.validation);
    const result: Reproduction = {
      worst,
      identical: worst <= SAME,
      checkedAt: new Date().toISOString(),
    };
    useFinish.setState((s) => ({ reproduction: { ...s.reproduction, [run.runId]: result } }));
    return result;
  } finally {
    useFinish.setState({ preparing: null });
  }
}
