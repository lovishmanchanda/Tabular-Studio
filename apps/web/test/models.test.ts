import type { ColumnProfile } from '@tabular-studio/engine-client';
import { paramSpecs } from '@tabular-studio/registry';
import { validatePipeline } from '@tabular-studio/schema';
import { describe, expect, it } from 'vitest';
import { buildTrainingPipeline } from '../src/pipeline/build';
import { FAMILIES, MODELS, choose, modelsFor, type Preset } from '../src/pipeline/models';
import { initialProject, type ProjectState } from '../src/state/project';

const col = (name: string): ColumnProfile => ({
  name,
  dtype: 'float',
  missing: 0,
  missingPct: 0,
  unique: 100,
  uniquePct: 0.1,
  constant: false,
  idLike: false,
});

function project(goal: 'number' | 'category', model: ProjectState['model']): ProjectState {
  return {
    ...initialProject(),
    goal,
    roles: { a: 'feature', y: 'target' },
    dataset: {
      name: 'x.csv',
      source: 'file',
      settings: {},
      profile: {
        rows: 100,
        columnCount: 2,
        duplicates: 0,
        memoryMB: 1,
        columns: [col('a'), col('y')],
      },
    },
    model,
  };
}

describe('the model catalogue', () => {
  it('offers every algorithm of the registry that has a target', () => {
    const offered = new Set(MODELS.map((m) => m.id));
    for (const id of [
      'linear_regression',
      'ridge',
      'lasso',
      'logistic_regression',
      'decision_tree',
      'random_forest',
      'gradient_boosting',
      'knn',
      'svm',
      'naive_bayes',
      'mlp',
      'elastic_net',
      'extra_trees',
      'adaboost',
      'hist_gradient_boosting',
      'lightgbm',
      'bagging',
      'voting',
      'stacking',
    ])
      expect(offered.has(id), id).toBe(true);
    expect(modelsFor('number').map((m) => m.id)).not.toContain('naive_bayes');
    expect(modelsFor('category').map((m) => m.id)).not.toContain('lasso');
  });

  it('only sets options each model really has, and builds a valid pipeline for every preset', () => {
    for (const m of MODELS) {
      for (const task of m.tasks) {
        const goal = task === 'regression' ? 'number' : 'category';
        const specs = paramSpecs('model', m.id, task);
        for (const preset of ['fast', 'balanced', 'accurate'] as Preset[]) {
          for (const name of Object.keys(m.presets[preset]))
            expect(specs[name], `${m.id}.${name}`).toBeDefined();
          const { pipeline } = buildTrainingPipeline(project(goal, choose(m.id, preset)));
          const result = validatePipeline(pipeline);
          expect(result.issues, `${m.id} ${task} ${preset}`).toEqual([]);
        }
      }
    }
  });
});

describe('model families', () => {
  it('put every model in exactly one family, so none is hidden on the Model screen', () => {
    const listed = FAMILIES.flatMap((f) => f.ids).filter((id) => MODELS.some((m) => m.id === id));
    expect([...listed].sort()).toEqual(MODELS.map((m) => m.id).sort());
  });
});
