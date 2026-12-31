import { scoresInUse, type ChosenCutoff, type RunRecord } from '../runs/records';
import { editRun, findRun, saveRun, useRuns } from '../runs/store';
import { getEngine } from '../state/engine';
import { ensureModel, useFinish } from './model';

export const FIRST_REASON = 'First final test';

/** Whether the test rows have been scored for this run already. */
export const testWasUsed = (run: RunRecord): boolean => run.testAccess.length > 0;

/** One look at the test rows: when, for which run, and why. */
export interface TestOpening {
  at: string;
  run: string;
  why: string;
}

/** Every time the test rows were opened for these runs, oldest first. */
export const testOpenings = (runs: readonly RunRecord[]): TestOpening[] =>
  runs
    .flatMap((r) =>
      r.testAccess.map(({ at, reason }) => ({
        at,
        run: r.label,
        why: reason === FIRST_REASON ? 'first final test.' : `opened again: “${reason}”`,
      })),
    )
    .sort((x, y) => x.at.localeCompare(y.at));

/** Other runs whose test rows have been opened. Choosing between models by their test scores uses the test rows to choose. */
export const otherTestedRuns = (run: RunRecord, runs: readonly RunRecord[]): RunRecord[] =>
  runs.filter((r) => r.runId !== run.runId && r.testAccess.length > 0);

/**
 * Scores a run on the test rows. The first test of the project needs only the click. Every later
 * one, whether of the same model or of another run, needs a written reason, which is kept in the
 * run's record next to the date.
 */
export async function runFinalTest(run: RunRecord, reason?: string): Promise<RunRecord> {
  const unlock = reason?.trim() ?? '';
  const opened = testWasUsed(run) || otherTestedRuns(run, useRuns.getState().runs).length > 0;
  if (opened && !unlock)
    throw new Error(
      'The test rows were already opened for this project. Give a reason to unlock them.',
    );
  useFinish.setState({ testing: true });
  try {
    await ensureModel(run);
    const metrics = Object.keys(scoresInUse(run));
    const result = await getEngine().finalTest(run.runId, metrics, unlock, run.cutoff?.value);
    // The name, the notes and the kept mark may have been edited during the wait.
    const newest = findRun(run.runId);
    const base = newest ?? run;
    const updated: RunRecord = {
      ...base,
      cutoff: run.cutoff ?? null,
      metrics: { ...base.metrics, test: result.test },
      testInterval: result.interval,
      testRows: result.rows,
      testAccess: [
        ...base.testAccess,
        { at: new Date().toISOString(), reason: unlock || FIRST_REASON },
      ],
    };
    if (newest) await saveRun(updated); // a run deleted during the wait stays deleted
    return updated;
  } finally {
    useFinish.setState({ testing: false });
  }
}

/**
 * Keeps a cut-off with the run, or goes back to the model's own (null). Once the test rows have
 * been opened for the run, its test score belongs to the old cut-off, so they are scored again at
 * the new one: another look, which needs a reason and goes into the log.
 */
export async function chooseCutoff(
  run: RunRecord,
  cutoff: ChosenCutoff | null,
  reason?: string,
): Promise<void> {
  if (testWasUsed(run)) await runFinalTest({ ...run, cutoff }, reason);
  else await editRun(run.runId, { cutoff });
}
