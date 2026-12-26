import type { RunRecord } from '../runs/records';
import type { ProjectState } from '../state/project';
import { fileStem } from './files';

/** What the engine's model card and code need to know about a run, as plain data. */
export function runPayload(run: RunRecord, project: ProjectState): Record<string, unknown> {
  return {
    name: project.name,
    fileName: fileStem(project.name),
    algorithm: run.algorithm,
    primaryMetric: run.primaryMetric,
    createdAt: run.createdAt,
    dataset: run.dataset,
    metrics: run.metrics,
    testInterval: run.testInterval ?? null,
    cutoff: run.cutoff ?? null,
    // Older records have no counts, and the split open now may be another one.
    rows: run.rows ?? null,
  };
}
