import type { TrainOutcome, TrainRequest } from '@tabular-studio/engine-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_TRIES, choose, modelsFor } from '../src/pipeline/models';
import { useRuns } from '../src/runs/store';
import { getEngine, useEngine } from '../src/state/engine';
import { useStorage } from '../src/state/persist';
import { initialProject, useProject, type ProjectState } from '../src/state/project';
import { setFileSource } from '../src/state/run';
import { memoryKv } from '../src/state/storage';
import { undoLast } from '../src/state/suggestions';
import { bestAttempt, stopAll, trainSeveral, useSeveral } from '../src/training/several';
import { clearTraining } from '../src/training/store';
import { col, profileOf } from './helpers';

vi.mock(import('../src/state/engine'), async (original) => ({
  ...(await original()),
  getEngine: vi.fn(),
}));

/** What the fake engine answers for each model: a validation RMSE, or a message to fail with. */
let answers: Record<string, number | string>;
let trained: string[];
let onTrain: (algorithm: string) => void | Promise<void>;
let file: ArrayBuffer;

const algorithmIn = (request: TrainRequest): string =>
  (JSON.parse(request.pipeline) as ProjectPipeline).nodes.find((n) => n.type === 'model')?.params
    .algorithm.value ?? '';
interface ProjectPipeline {
  nodes: { type: string; params: { algorithm: { value: string } } }[];
}

const project = (): ProjectState => ({
  ...initialProject(),
  goal: 'number',
  roles: { a: 'feature', y: 'target' },
  dataset: {
    name: 'x.csv',
    source: 'file',
    settings: {},
    profile: profileOf([col('a'), col('y')]),
  },
  splitResult: { rows: { train: 70, validation: 15, test: 15 } },
});

const statuses = (): string[] => useSeveral.getState().attempts.map((a) => a.status);

beforeEach(() => {
  answers = { dummy: 9, linear_regression: 3, decision_tree: 5, random_forest: 2 };
  trained = [];
  onTrain = () => undefined;
  file = new ArrayBuffer(8);
  setFileSource(() => file);
  useStorage(memoryKv());
  useProject.setState(project());
  useRuns.setState({ runs: [] });
  useSeveral.setState({ running: false, attempts: [] });
  useEngine.setState({ phase: 'ready' });
  clearTraining();
  vi.mocked(getEngine).mockReturnValue({
    cacheKeys: () => Promise.resolve([]),
    cancel: () => Promise.resolve(),
    runEarly: () => Promise.resolve(project().splitResult),
    train: async (request: TrainRequest): Promise<TrainOutcome> => {
      const algorithm = algorithmIn(request);
      trained.push(algorithm);
      await onTrain(algorithm);
      const answer = answers[algorithm];
      return typeof answer === 'number'
        ? { status: 'succeeded', durationMs: 1, train: { rmse: 1 }, validation: { rmse: answer } }
        : {
            status: 'failed',
            durationMs: 1,
            error: { code: 'E', message: answer ?? '', hint: '' },
          };
    },
  } as unknown as ReturnType<typeof getEngine>);
});

describe('trying several models', () => {
  it('trains them in turn, saves each as a run, and chooses the best', async () => {
    await trainSeveral(['dummy', 'random_forest', 'linear_regression']);
    expect(trained).toEqual(['dummy', 'random_forest', 'linear_regression']);
    expect(statuses()).toEqual(['succeeded', 'succeeded', 'succeeded']);
    expect(useRuns.getState().runs).toHaveLength(3);
    expect(bestAttempt(useSeveral.getState().attempts)?.model.algorithm).toBe('random_forest');
    expect(useProject.getState().model).toEqual(choose('random_forest'));
    expect(useSeveral.getState().running).toBe(false);
  });

  it('shows the result of an identical earlier run instead of training again', async () => {
    await trainSeveral(['linear_regression']);
    await trainSeveral(['linear_regression', 'decision_tree']);
    expect(trained).toEqual(['linear_regression', 'decision_tree']);
    expect(useSeveral.getState().attempts[0]?.note).toMatch(/Already trained/);
    expect(useSeveral.getState().attempts[0]?.run?.metrics.validation).toEqual({ rmse: 3 });
  });

  it('goes on after a model that fails, and says why', async () => {
    answers['linear_regression'] = 'The columns are not numbers yet';
    await trainSeveral(['linear_regression', 'decision_tree']);
    expect(statuses()).toEqual(['failed', 'succeeded']);
    expect(useSeveral.getState().attempts[0]?.note).toBe('The columns are not numbers yet');
    expect(useProject.getState().model?.algorithm).toBe('decision_tree');
  });

  it('Stop ends the list, and keeps what is done', async () => {
    onTrain = (algorithm) => (algorithm === 'decision_tree' ? stopAll() : undefined);
    await trainSeveral(['linear_regression', 'decision_tree', 'random_forest']);
    expect(trained).toEqual(['linear_regression', 'decision_tree']);
    expect(statuses()[2]).toBe('waiting');
  });

  it('ends when another file is opened or the engine stops', async () => {
    onTrain = () => void (file = new TextEncoder().encode('other').buffer);
    await trainSeveral(['linear_regression', 'decision_tree']);
    onTrain = () => useEngine.setState({ phase: 'error' });
    await trainSeveral(['random_forest', 'dummy']);
    expect(trained).toEqual(['linear_regression', 'random_forest']);
  });

  it('trains every model on the choices as they were at the start', async () => {
    onTrain = () => useProject.setState({ seed: 7, model: choose('ridge') });
    await trainSeveral(['linear_regression', 'decision_tree']);
    expect(useRuns.getState().runs.map((r) => r.seed)).toEqual([42, 42]);
    // a model chosen while waiting is not replaced by the best one
    expect(useProject.getState().model?.algorithm).toBe('ridge');
  });

  it('uses the settings a person gave their chosen model, and can be undone', async () => {
    const mine = {
      ...choose('random_forest'),
      params: { n_estimators: { value: 77, source: 'user' as const } },
    };
    useProject.setState({ model: mine });
    await trainSeveral(['dummy', 'linear_regression', 'random_forest']);
    expect(useProject.getState().model).toEqual(mine);
    useProject.setState({ model: choose('dummy') });
    await undoLast();
    expect(useProject.getState().model).toEqual(mine);
  });
});

describe('the models ticked to begin with', () => {
  it('are a handful for each task, with a guess to beat', () => {
    for (const goal of ['number', 'category'] as const) {
      const ids = modelsFor(goal).map((m) => m.id);
      const first = FIRST_TRIES.filter((id) => ids.includes(id));
      expect(first).toHaveLength(6);
      expect(first).toContain('dummy');
    }
  });
});
