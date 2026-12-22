import { paramSpecs } from '@tabular-studio/registry';
import type { SearchConfig, SearchResult, SearchSetting } from '@tabular-studio/engine-client';
import { nodeHashes } from '@tabular-studio/schema';
import { create } from 'zustand';
import { buildTrainingPipeline } from '../pipeline/build';
import { restoreCache } from '../state/cache';
import { getEngine } from '../state/engine';
import { useProject } from '../state/project';
import { getDataKey } from '../state/run';
import { estimateSeconds, type GuardSettings } from './guard';

/** The ranges the registry suggests for a model's settings (those marked for tuning). */
export function defaultSpace(
  algorithm: string,
  task: 'regression' | 'classification',
): Record<string, SearchSetting> {
  const out: Record<string, SearchSetting> = {};
  for (const [name, spec] of Object.entries(paramSpecs('model', algorithm, task))) {
    if (!spec.tune || (spec.type !== 'int' && spec.type !== 'float')) continue;
    out[name] = {
      type: spec.type,
      range: [spec.tune.range[0], spec.tune.range[1]],
      scale: spec.tune.scale ?? 'linear',
    };
  }
  return out;
}

/**
 * The settings that set how long one fit takes, taken from the middle of the ranges being searched
 * (the middle on a log scale for a log range), so a search over 500 rounds is not timed as 100.
 */
export function settingsFromSpace(
  algorithm: string,
  space: Record<string, SearchSetting>,
): GuardSettings {
  const middle = (name: string): number | undefined => {
    const s = space[name];
    if (!s || typeof s.range[0] !== 'number' || typeof s.range[1] !== 'number') return undefined;
    const [lo, hi] = s.range as [number, number];
    return s.scale === 'log' && lo > 0 ? Math.sqrt(lo * hi) : (lo + hi) / 2;
  };
  const out: GuardSettings = {};
  const rounds = middle('n_estimators') ?? middle('max_iter');
  if (rounds !== undefined) {
    if (algorithm === 'random_forest' || algorithm === 'extra_trees') out.trees = rounds;
    else out.rounds = rounds;
  }
  const epochs = middle('epochs') ?? middle('max_iter');
  if (epochs !== undefined && algorithm === 'mlp') out.epochs = epochs;
  const depth = middle('max_depth');
  if (depth !== undefined) out.depth = depth;
  return out;
}

/**
 * About how long a search takes: the time of one fit, for each fold of each trial. Each fold fits
 * on part of the training rows, so a little less than the whole. When an earlier run of the same
 * model exists, its real time counts too, and the longer of the two guesses is used: a guess that
 * is too short promises a wait that does not come.
 */
export function searchSeconds(
  algorithm: string,
  rows: number,
  columns: number,
  config: Pick<SearchConfig, 'nTrials' | 'folds'>,
  hints: { settings?: GuardSettings; lastFitSeconds?: number } = {},
): number {
  const share = (config.folds - 1) / config.folds;
  const fits = config.nTrials * config.folds;
  const byFormula =
    estimateSeconds(algorithm, Math.round(rows * share), columns, hints.settings) * fits;
  const measured = hints.lastFitSeconds ? hints.lastFitSeconds * share * fits : 0;
  return Math.max(byFormula, measured);
}

interface SearchState {
  running: boolean;
  result: SearchResult | null;
  error: string | null;
  /** The choices the result was found for, so it is not shown against a different model. */
  forModel: string | null;
}

export const useSearch = create<SearchState>(() => ({
  running: false,
  result: null,
  error: null,
  forModel: null,
}));

export async function runSearch(config: SearchConfig): Promise<void> {
  const project = useProject.getState();
  if (!project.model) return;
  useSearch.setState({ running: true, error: null });
  try {
    const { pipeline, issues } = buildTrainingPipeline(project);
    if (issues.length > 0)
      throw new Error(issues[0]?.message ?? 'The choices are not complete yet');
    const hashes = await nodeHashes(pipeline, await getDataKey());
    await restoreCache(hashes);
    const result = await getEngine().tuneSearch(JSON.stringify(pipeline), hashes, config);
    useSearch.setState({ result, forModel: project.model.algorithm });
  } catch (e) {
    useSearch.setState({
      error: e instanceof Error ? e.message : 'The search could not be run.',
    });
  } finally {
    useSearch.setState({ running: false });
  }
}

export async function stopSearch(): Promise<void> {
  await getEngine().cancel();
}
