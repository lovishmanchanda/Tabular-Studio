import { describe, expect, it } from 'vitest';
import {
  BLOCK_MB,
  MLP_ROW_EPOCH_LIMIT,
  SLOW_SECONDS,
  TOO_SLOW_SECONDS,
  WARN_MB,
  duration,
  estimateSeconds,
  guardFor,
  memoryGuard,
} from '../src/training/guard';
import { choose } from '../src/pipeline/models';
import { initialProject, type ProjectState } from '../src/state/project';
import { col, profileOf } from './helpers';

describe('the memory guard', () => {
  it('lets small jobs through without a word', () => {
    const g = memoryGuard(10_000, 20, 'random_forest');
    expect(g.blocking).toBeNull();
    expect(g.warning).toBeNull();
    expect(g.estimateMB).toBeLessThan(WARN_MB);
  });

  it('warns before the job is too big, then refuses', () => {
    const warn = memoryGuard(1_000_000, 10, 'ridge');
    expect(warn.estimateMB).toBeLessThan(BLOCK_MB);
    const big = memoryGuard(5_000_000, 10, 'ridge');
    expect(big.estimateMB).toBeGreaterThan(BLOCK_MB);
    expect(big.blocking).toMatch(/fewer rows or columns/);
    const mid = memoryGuard(300_000, 10, 'random_forest', { trees: 50 });
    expect(mid.estimateMB).toBeGreaterThan(WARN_MB);
    expect(mid.estimateMB).toBeLessThan(BLOCK_MB);
    expect(mid.warning).toMatch(/memory/);
  });

  it('matches what was measured: a forest of 50 trees on 500,000 rows by 10 columns used about 1,950 MB', () => {
    const g = memoryGuard(500_000, 10, 'random_forest', { trees: 50 });
    expect(g.estimateMB).toBeGreaterThan(1_700);
    expect(g.estimateMB).toBeLessThan(2_300);
    // one million rows of a linear model used about 725 MB
    const linear = memoryGuard(1_000_000, 10, 'linear_regression');
    expect(linear.estimateMB).toBeGreaterThan(650);
    expect(linear.estimateMB).toBeLessThan(950);
  });

  it('grows a forest with its number of trees', () => {
    expect(memoryGuard(200_000, 10, 'random_forest', { trees: 300 }).estimateMB).toBeGreaterThan(
      memoryGuard(200_000, 10, 'random_forest', { trees: 50 }).estimateMB * 3,
    );
  });

  it('counts the extra copies that cross-validation makes', () => {
    expect(memoryGuard(100_000, 50, 'ridge', { folds: 5 }).estimateMB).toBeGreaterThan(
      memoryGuard(100_000, 50, 'ridge').estimateMB,
    );
  });

  it('refuses a neural network bigger than the browser can finish', () => {
    const rows = 100_000;
    const ok = memoryGuard(rows, 10, 'mlp', { epochs: MLP_ROW_EPOCH_LIMIT / rows });
    expect(ok.blocking).toBeNull();
    const big = memoryGuard(rows, 10, 'mlp', { epochs: MLP_ROW_EPOCH_LIMIT / rows + 1 });
    expect(big.blocking).toMatch(/epochs/);
  });
});

describe('the time estimate', () => {
  const within = (value: number, measured: number): void => {
    expect(value).toBeGreaterThan(measured * 0.6);
    expect(value).toBeLessThan(measured * 1.6);
  };

  it('is close to the timings measured in the engine', () => {
    within(estimateSeconds('random_forest', 200_000, 10, { trees: 50 }), 31);
    within(estimateSeconds('random_forest', 500_000, 10, { trees: 50 }), 84);
    within(estimateSeconds('gradient_boosting', 1_000_000, 10, { rounds: 100, depth: 3 }), 6.1);
    within(estimateSeconds('decision_tree', 1_000_000, 10), 15);
    within(estimateSeconds('svm', 20_000, 10), 16);
    within(estimateSeconds('knn', 100_000, 10), 15);
    within(estimateSeconds('mlp', 500_000, 10, { epochs: 5 }), 27);
  });

  it('repeats the fit for each cross-validation round, except for nearest neighbours and SVMs', () => {
    const one = estimateSeconds('random_forest', 100_000, 10, { trees: 50 });
    expect(estimateSeconds('random_forest', 100_000, 10, { trees: 50, folds: 5 })).toBeCloseTo(
      one * 5,
    );
  });

  it('warns about a long run and refuses one that would take a quarter of an hour', () => {
    const slow = memoryGuard(50_000, 10, 'svm');
    expect(estimateSeconds('svm', 50_000, 10)).toBeGreaterThan(SLOW_SECONDS);
    expect(slow.warning).toMatch(/minutes/);
    expect(slow.blocking).toBeNull();
    const huge = memoryGuard(160_000, 10, 'svm');
    expect(estimateSeconds('svm', 160_000, 10)).toBeGreaterThan(TOO_SLOW_SECONDS);
    expect(huge.blocking).toMatch(/too many|would take/);
    expect(memoryGuard(5_000, 10, 'svm')).toMatchObject({ warning: null, blocking: null });
  });
});

describe('the guard for a project', () => {
  const project = (algorithm: string, patch: Partial<ProjectState> = {}): ProjectState => ({
    ...initialProject(),
    goal: 'number',
    roles: { a: 'feature', b: 'exclude', y: 'target' },
    splitResult: {
      rows: { train: 100_000, validation: 0, test: 0 },
      trainProfile: profileOf([col('a'), col('b'), col('y')]),
    },
    model: choose(algorithm),
    ...patch,
  });

  it('counts the training rows, the feature columns and the settings of the model', () => {
    expect(guardFor(project('random_forest'))).toEqual(
      memoryGuard(100_000, 1, 'random_forest', { trees: 100 }),
    );
    expect(
      guardFor(project('gradient_boosting', { model: choose('gradient_boosting', 'accurate') })),
    ).toEqual(memoryGuard(100_000, 1, 'gradient_boosting', { rounds: 300, depth: 5 }));
    expect(guardFor(project('mlp')).seconds).toBeCloseTo((100_000 * 100) / 94_000);
  });

  it('repeats the fit for every round when models are checked in rounds', () => {
    const rounds = project('random_forest', { validation: { method: 'kfold', k: 4 } });
    expect(guardFor(rounds).seconds).toBeCloseTo(guardFor(project('random_forest')).seconds * 4);
  });

  it('is silent before a model is chosen', () => {
    expect(guardFor(initialProject())).toMatchObject({ seconds: 0, blocking: null, warning: null });
  });
});

describe('a length of time in words', () => {
  it('never says less than a second, and picks the unit', () => {
    expect([0.01, 1.4, 2, 89, 90, 7200].map(duration)).toEqual([
      '1 second',
      '1 second',
      '2 seconds',
      '89 seconds',
      '2 minutes',
      '2.0 hours',
    ]);
  });
});
