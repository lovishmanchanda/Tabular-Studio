import type { ExportFile, Explanation, RunFacts } from '@tabular-studio/engine-client';
import { explanationOf } from '../finish/explanation';
import { fileStem } from '../finish/files';
import { testOpenings } from '../finish/finalTest';
import { runPayload } from '../finish/info';
import { ensureModel, requireRunFile } from '../finish/model';
import type { RunRecord } from '../runs/records';
import { findRun, useRuns } from '../runs/store';
import { getEngine } from '../state/engine';
import { useProject, type DatasetInfo } from '../state/project';
import { comparableRuns, type ReportFacts } from './facts';
import { reportPage } from './page';

/** Why the model gave the row it got most wrong its answer. The report can do without it. */
async function explainWorst(runId: string, { worst }: Explanation): Promise<ReportFacts['answer']> {
  const row = worst.find((w) => w.row !== undefined);
  if (!row) return null;
  try {
    return { row, found: await getEngine().explainAnswer(runId, { row: row.row as number }) };
  } catch {
    return null;
  }
}

/** Gathers what the report says about a run and makes the file. */
export async function makeReport(asked: RunRecord, withRows: boolean): Promise<ExportFile> {
  const { runId } = asked;
  const explanation = await explanationOf(asked);
  await ensureModel(asked);
  const answer = withRows ? await explainWorst(runId, explanation) : null;

  // Its name, its cut-off or its test score may change during a wait. The limits depend on them too,
  // so the engine is asked again until nothing changed while it answered.
  const newest = (): RunRecord => findRun(runId) ?? asked;
  let run: RunRecord;
  let engine: RunFacts;
  do {
    run = newest();
    engine = await getEngine().runFacts(runId, runPayload(run, useProject.getState()));
    await requireRunFile(run);
  } while (newest() !== run);

  const { name, dataset } = useProject.getState();
  const all = useRuns.getState().runs;
  const runs = comparableRuns(run, all.includes(run) ? all : [...all, run]); // it may be deleted by now
  const content = reportPage({
    withRows,
    project: name,
    madeAt: new Date().toISOString(),
    run,
    runs,
    openings: testOpenings(runs),
    profile: (dataset as DatasetInfo).profile, // the run's file is the one open: checked just now
    engine,
    explanation,
    answer,
  });
  return { name: `${fileStem(name)}-report.html`, mime: 'text/html', encoding: 'text', content };
}
