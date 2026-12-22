import type { ChartData, ChartRequest, TableView } from '@tabular-studio/engine-client';
import { nodeHashes } from '@tabular-studio/schema';
import { buildEarlyPipeline } from '../pipeline/build';
import { restoreCache } from './cache';
import { getEngine } from './engine';
import type { ProjectState } from './project';
import { getDataKey } from './run';

export type ShownPart = 'train' | 'validation' | 'all';

/**
 * The first rows of the table as it leaves one step of this project's pipeline. Steps that did not
 * change come from the result cache, so looking is quick. The test rows cannot be asked for.
 */
export async function fetchTable(
  project: ProjectState,
  node: string,
  part: ShownPart,
  rows = 50,
): Promise<TableView> {
  const { pipeline, issues } = buildEarlyPipeline(project);
  if (issues.length > 0) throw new Error(issues[0]?.message ?? 'The choices are not complete yet');
  const hashes = await nodeHashes(pipeline, await getDataKey());
  await restoreCache(hashes);
  return getEngine().tableAfter(JSON.stringify(pipeline), hashes, node, part, rows);
}

/**
 * Points or a summary for one chart of the training rows, taken just after the split. The test
 * rows are not in them. Steps that did not change come from the result cache.
 */
export async function fetchChart(project: ProjectState, request: ChartRequest): Promise<ChartData> {
  const { pipeline, issues } = buildEarlyPipeline(project);
  if (issues.length > 0) throw new Error(issues[0]?.message ?? 'The choices are not complete yet');
  const split = pipeline.nodes.find((n) => n.type === 'split');
  if (!split) throw new Error('Make the split first. The charts look at the training rows.');
  const hashes = await nodeHashes(pipeline, await getDataKey());
  await restoreCache(hashes);
  return getEngine().chartData(JSON.stringify(pipeline), hashes, split.id, request);
}
