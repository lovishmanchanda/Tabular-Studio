import { create } from 'zustand';
import { modelFor } from '../pipeline/models';
import { rankRuns, type RunRecord } from '../runs/records';
import { useEngine } from '../state/engine';
import { useProject, type ModelChoice, type ProjectState } from '../state/project';
import { getDataKey } from '../state/run';
import { recordEdit } from '../state/suggestions';
import { findDuplicate, startTraining, stopTraining } from './run';
import { useTraining } from './store';

/** One model of a "try several" list, and how it went. */
export interface Attempt {
  model: ModelChoice;
  status: 'waiting' | RunRecord['status'];
  run: RunRecord | null;
  /** Why it has no score, or where its score came from. */
  note: string | null;
}

interface SeveralState {
  running: boolean;
  attempts: Attempt[];
}

export const useSeveral = create<SeveralState>(() => ({ running: false, attempts: [] }));

/** Whether a model is training. Between two models of a list nothing runs for a moment, but the work is not over. */
export function useTrainingBusy(): boolean {
  const one = useTraining((t) => t.running);
  const several = useSeveral((s) => s.running);
  return one || several;
}

const update = (index: number, change: Partial<Attempt>): void =>
  useSeveral.setState(({ attempts }) => ({
    attempts: attempts.map((a, i) => (i === index ? { ...a, ...change } : a)),
  }));

/** The attempt with the best validation score so far. */
export function bestAttempt(attempts: readonly Attempt[]): Attempt | undefined {
  const runs = attempts.flatMap((a) => a.run ?? []);
  const best = rankRuns(runs, runs[0]?.primaryMetric ?? '')[0];
  return best && attempts.find((a) => a.run === best);
}

/** Trains one model, or takes the result of an earlier run that was exactly the same. */
async function attempt(project: ProjectState): Promise<Partial<Attempt>> {
  try {
    const earlier = await findDuplicate(project);
    const run = earlier ?? (await startTraining(project));
    const note = earlier ? 'Already trained, so that result is shown.' : null;
    return { status: run.status, run, note: run.error?.message ?? note };
  } catch (error) {
    const note = error instanceof Error ? error.message : 'The run could not start.';
    return { status: 'failed', note };
  }
}

/**
 * Trains several models one after another (the browser engine has a single thread), all on the
 * choices as they were at the start. A model that fails does not stop the others. The best one
 * becomes the chosen model at the end, unless another was chosen in the meantime.
 */
export async function trainSeveral(algorithms: readonly string[]): Promise<void> {
  const start = useProject.getState();
  const models = algorithms.map((id) => modelFor(start, id));
  const first = models[0];
  if (!first || useSeveral.getState().running) return;

  recordEdit('Try several models');
  useProject.setState({ model: first });
  useSeveral.setState({
    running: true,
    attempts: models.map((model) => ({ model, status: 'waiting', run: null, note: null })),
  });
  try {
    const file = await getDataKey();
    // Stop, a crashed engine or another file ends the list; the models left are not trained.
    const goOn = async (): Promise<boolean> =>
      useSeveral.getState().running &&
      useEngine.getState().phase !== 'error' &&
      (await getDataKey()) === file;
    for (const [i, model] of models.entries()) {
      if (!(await goOn())) break;
      update(i, { status: 'running' });
      update(i, await attempt({ ...start, model }));
    }
  } finally {
    useSeveral.setState({ running: false });
  }
  const best = bestAttempt(useSeveral.getState().attempts);
  if (best && useProject.getState().model === first) useProject.setState({ model: best.model });
}

/** Stops the model being trained, and the models waiting after it. */
export async function stopAll(): Promise<void> {
  useSeveral.setState({ running: false });
  await stopTraining();
}

/** Forgets the list, for example when one model is trained by itself. */
export const clearSeveral = (): void => useSeveral.setState({ attempts: [] });
