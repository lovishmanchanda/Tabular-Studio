import type { Explanation } from '@tabular-studio/engine-client';
import type { RunRecord } from '../runs/records';
import { getEngine } from '../state/engine';
import { ensureModel, requireRunFile } from './model';

/** Explanations are kept for this visit, so asking for one again is instant. */
const explanations = new Map<string, Explanation>();

/** What the model of a run relies on and where it fails, worked out once. */
export async function explanationOf(run: RunRecord): Promise<Explanation> {
  await requireRunFile(run);
  const known = explanations.get(run.runId);
  if (known) return known;
  await ensureModel(run);
  const found = await getEngine().explain(run.runId);
  explanations.set(run.runId, found);
  return found;
}
