import { modelName } from '../pipeline/models';
import { CancelledError } from '@tabular-studio/engine-client';
import { nodeHashes } from '@tabular-studio/schema';
import { buildTrainingPipeline } from '../pipeline/build';
import {
  decimateEvents,
  finishedRecord,
  newRunId,
  startedRecord,
  type RunRecord,
} from '../runs/records';
import { saveRun, useRuns } from '../runs/store';
import { restoreCache, saveCache } from '../state/cache';
import { getEngine } from '../state/engine';
import { useProject, type ProjectState } from '../state/project';
import { getDataKey } from '../state/run';
import { guardFor, type Guard } from './guard';
import { beginRun, finishRun, pushEvents, useTraining } from './store';

/** Everything to check before a run: the memory guard, and the problems of the pipeline itself. */
export function preflight(project: ProjectState = useProject.getState()): {
  guard: Guard;
  problem: string | null;
} {
  const guard = guardFor(project);
  if (!project.model) return { guard, problem: 'Choose a model first.' };
  const { issues } = buildTrainingPipeline(project);
  const addsRows = project.prepare.some(
    (s) => s.type === 'custom_code' && s.params['mode']?.value === 'train',
  );
  if (addsRows && project.validation.method !== 'holdout')
    guard.warning = [
      guard.warning,
      'Your own code changes the training rows, and the models are checked in several rounds. If the code adds rows (oversampling, say) the run is refused: copies of rows would sit on both sides of a round and the score would look better than it is. Check with one validation set instead.',
    ]
      .filter(Boolean)
      .join(' ');
  return { guard, problem: issues[0]?.message ?? guard.blocking };
}

/** An earlier succeeded run of exactly this pipeline on this file, if there is one. */
export async function findDuplicate(
  project: ProjectState = useProject.getState(),
): Promise<RunRecord | null> {
  const { pipeline } = buildTrainingPipeline(project);
  const hashes = await nodeHashes(pipeline, await getDataKey());
  const last = pipeline.nodes[pipeline.nodes.length - 1];
  if (!last) return null;
  const hash = hashes[last.id];
  return (
    useRuns
      .getState()
      .runs.find(
        (r) =>
          r.status === 'succeeded' && r.pipelineHash === hash && r.seed === pipeline.project.seed,
      ) ?? null
  );
}

/**
 * Trains the project's model. Events stream into the training store as they arrive; when the run ends
 * its record is saved with a thinned copy of the events, so it can be replayed later.
 */
export async function startTraining(
  project: ProjectState = useProject.getState(),
): Promise<RunRecord> {
  if (useTraining.getState().running) throw new Error('A model is already training.');
  const { problem } = preflight(project);
  if (problem) throw new Error(problem);
  const { pipeline } = buildTrainingPipeline(project);
  const hashes = await nodeHashes(pipeline, await getDataKey());
  const rows = project.dataset?.profile.rows ?? 0;
  const { viz } = useTraining.getState();
  const runId = newRunId();
  // Number the models that trained, so failed and stopped attempts do not use up numbers.
  const number = useRuns.getState().runs.filter((r) => r.status === 'succeeded').length + 1;
  const started = startedRecord({
    runId,
    pipeline,
    nodeHashes: hashes,
    modelNode: 'm1',
    dataset: { name: project.dataset?.name ?? '', fingerprint: await getDataKey(), rows },
    primaryMetric: pipeline.task.primaryMetric,
    vizLevel: viz,
    label: `${modelName(project.model?.algorithm ?? 'model')} #${number}`,
  });
  beginRun(runId, viz);
  await saveRun(started);
  let outcome;
  try {
    await restoreCache(hashes);
    outcome = await getEngine().train(
      { pipeline: JSON.stringify(pipeline), hashes, runId, viz },
      pushEvents,
    );
  } catch (error) {
    outcome =
      error instanceof CancelledError
        ? { status: 'cancelled' as const, durationMs: 0 }
        : {
            status: 'failed' as const,
            durationMs: 0,
            error: {
              code: 'E_ENGINE',
              message: error instanceof Error ? error.message : 'The run failed.',
              hint: 'The details are in the log.',
            },
          };
  }
  void saveCache();
  finishRun(outcome);
  const done = finishedRecord(started, outcome, useTraining.getState().events.length);
  await saveRun(done, decimateEvents(useTraining.getState().events));
  return done;
}

/** Stops the run in progress. The run ends as cancelled, and the engine is ready again. */
export async function stopTraining(): Promise<void> {
  await getEngine().cancel();
}
