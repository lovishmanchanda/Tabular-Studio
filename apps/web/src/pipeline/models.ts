import type { Param } from '@tabular-studio/schema';
import type { ModelChoice, Goal, ProjectState } from '../state/project';
import { needsScaling } from '@tabular-studio/rules';
import { TASK_OF_GOAL } from './guess';

export type Preset = 'fast' | 'balanced' | 'accurate';

export interface ModelInfo {
  id: string;
  name: string;
  /** The class in the library this model comes from, so it can be found in its documentation. */
  official: string;
  /** One line on what it is good at. */
  strength: string;
  /** One line on the data size and shape it suits. */
  suits: string;
  /** What the Train screen shows while it learns, or null when it trains in one step. */
  watch: string | null;
  /** A simple first model to measure the others against. */
  baseline: boolean;
  tasks: readonly ('regression' | 'classification')[];
  presets: Record<Preset, Record<string, Param['value']>>;
}

const same = (v: Record<string, Param['value']>): ModelInfo['presets'] => ({
  fast: v,
  balanced: v,
  accurate: v,
});

/** The models in the first release. Each preset fills in a handful of settings. */
export const MODELS: ModelInfo[] = [
  {
    id: 'dummy',
    official: 'DummyClassifier / DummyRegressor',
    name: 'Constant guess',
    strength: 'Gives every row the same answer: the average, or the most common class.',
    suits: 'Any size. Not a real model: it shows the score that takes no learning at all.',
    watch: null,
    baseline: false,
    tasks: ['regression', 'classification'],
    presets: same({}),
  },
  {
    id: 'linear_regression',
    official: 'LinearRegression',
    name: 'Linear regression',
    strength: 'Fits a straight-line relationship. Fast, and easy to read.',
    suits: 'Any size. A good first model for predicting a number.',
    watch: 'The weight of each column.',
    baseline: true,
    tasks: ['regression'],
    presets: same({}),
  },
  {
    id: 'logistic_regression',
    official: 'LogisticRegression',
    name: 'Logistic regression',
    strength: 'Draws a straight boundary between classes. Fast, and gives probabilities.',
    suits: 'Any size. A good first model for predicting a category.',
    watch: 'The weight of each column.',
    baseline: true,
    tasks: ['classification'],
    presets: {
      fast: { C: 0.1, max_iter: 100 },
      balanced: { C: 1, max_iter: 200 },
      accurate: { C: 10, max_iter: 500 },
    },
  },
  {
    id: 'ridge',
    official: 'Ridge',
    name: 'Ridge regression',
    strength: 'Linear regression that resists overfitting when columns overlap.',
    suits: 'Any size, especially many related columns.',
    watch: 'The weight of each column.',
    baseline: false,
    tasks: ['regression'],
    presets: { fast: { alpha: 10 }, balanced: { alpha: 1 }, accurate: { alpha: 0.1 } },
  },
  {
    id: 'lasso',
    official: 'Lasso',
    name: 'Lasso regression',
    strength: 'Like ridge, but pushes unhelpful columns to exactly zero, so it also picks columns.',
    suits: 'Any size, especially when many columns may not matter.',
    watch: 'The weight of each column.',
    baseline: false,
    tasks: ['regression'],
    presets: { fast: { alpha: 1 }, balanced: { alpha: 0.1 }, accurate: { alpha: 0.01 } },
  },
  {
    id: 'elastic_net',
    name: 'Elastic net regression',
    official: 'ElasticNet',
    strength: 'A mix of ridge and lasso: shrinks weights and also drops columns that do not help.',
    suits: 'Any size, especially many columns that overlap.',
    watch: 'The weight of each column.',
    baseline: false,
    tasks: ['regression'],
    presets: {
      fast: { alpha: 1, l1_ratio: 0.5 },
      balanced: { alpha: 0.1, l1_ratio: 0.5 },
      accurate: { alpha: 0.01, l1_ratio: 0.5 },
    },
  },
  {
    id: 'decision_tree',
    official: 'DecisionTreeClassifier / DecisionTreeRegressor',
    name: 'Decision tree',
    strength: 'A flowchart of yes-or-no questions. Easy to read, and needs no scaling.',
    suits: 'Any size. One tree tends to memorise, so keep it shallow.',
    watch: 'The tree itself, and which columns it relies on.',
    baseline: false,
    tasks: ['regression', 'classification'],
    presets: {
      fast: { max_depth: 3 },
      balanced: { max_depth: 6, min_samples_leaf: 5 },
      accurate: { max_depth: 12, min_samples_leaf: 2 },
    },
  },
  {
    id: 'knn',
    official: 'KNeighborsClassifier / KNeighborsRegressor',
    name: 'Nearest neighbours',
    strength:
      'Predicts from the most similar rows it has seen. Nothing to learn, so nothing to tune much.',
    suits: 'Up to tens of thousands of rows, on scaled columns. Slow to predict on big files.',
    watch: null,
    baseline: false,
    tasks: ['regression', 'classification'],
    presets: {
      fast: { n_neighbors: 15 },
      balanced: { n_neighbors: 5 },
      accurate: { n_neighbors: 3, weights: 'distance' },
    },
  },
  {
    id: 'svm',
    official: 'SVC / SVR',
    name: 'Support vector machine',
    strength: 'Finds the boundary with the widest margin. The rbf kernel can curve it.',
    suits: 'Up to about 50,000 rows, on scaled columns. Time grows with the square of the rows.',
    watch: null,
    baseline: false,
    tasks: ['regression', 'classification'],
    presets: {
      fast: { C: 0.1, kernel: 'rbf' },
      balanced: { C: 1, kernel: 'rbf' },
      accurate: { C: 10, kernel: 'rbf' },
    },
  },
  {
    id: 'naive_bayes',
    official: 'GaussianNB',
    name: 'Naive Bayes',
    strength: 'Treats each column as independent and combines simple probabilities. Very fast.',
    suits: 'Any size. A quick check for predicting a category, even on small files.',
    watch: null,
    baseline: false,
    tasks: ['classification'],
    presets: same({}),
  },
  {
    id: 'random_forest',
    official: 'RandomForestClassifier / RandomForestRegressor',
    name: 'Random forest',
    strength: 'Many decision trees that vote. Strong on mixed, messy tables.',
    suits: 'Up to a few hundred thousand rows. Needs no scaling.',
    watch: 'Trees being added, and the first trees themselves.',
    baseline: false,
    tasks: ['regression', 'classification'],
    presets: {
      fast: { n_estimators: 30, max_depth: 8 },
      balanced: { n_estimators: 100, max_depth: null },
      accurate: { n_estimators: 300, max_depth: null },
    },
  },
  {
    id: 'gradient_boosting',
    official: 'XGBClassifier / XGBRegressor (XGBoost)',
    name: 'Gradient boosting (XGBoost)',
    strength:
      'Trees added one at a time, each fixing the last one’s mistakes. Often the most accurate on tables.',
    suits: 'Thousands to hundreds of thousands of rows.',
    watch: 'The loss after every round.',
    baseline: false,
    tasks: ['regression', 'classification'],
    presets: {
      fast: { n_estimators: 50, learning_rate: 0.2, max_depth: 3 },
      balanced: { n_estimators: 100, learning_rate: 0.1, max_depth: 3 },
      accurate: { n_estimators: 300, learning_rate: 0.05, max_depth: 5 },
    },
  },
  {
    id: 'extra_trees',
    name: 'Extra trees',
    official: 'ExtraTreesClassifier / ExtraTreesRegressor',
    strength:
      'Like a random forest, but each split point is picked at random. Faster, and often as good.',
    suits: 'Up to a few hundred thousand rows. Needs no scaling.',
    watch: 'Trees being added, and the first trees themselves.',
    baseline: false,
    tasks: ['regression', 'classification'],
    presets: {
      fast: { n_estimators: 30, max_depth: 8 },
      balanced: { n_estimators: 100, max_depth: null },
      accurate: { n_estimators: 300, max_depth: null },
    },
  },
  {
    id: 'adaboost',
    name: 'AdaBoost',
    official: 'AdaBoostClassifier / AdaBoostRegressor',
    strength:
      'Many very small trees, each paying more attention to the rows the last ones got wrong.',
    suits: 'Small and medium tables. Sensitive to noisy rows.',
    watch: null,
    baseline: false,
    tasks: ['regression', 'classification'],
    presets: {
      fast: { n_estimators: 25, learning_rate: 1 },
      balanced: { n_estimators: 50, learning_rate: 1 },
      accurate: { n_estimators: 200, learning_rate: 0.5 },
    },
  },
  {
    id: 'hist_gradient_boosting',
    name: 'Histogram gradient boosting',
    official: 'HistGradientBoostingClassifier / HistGradientBoostingRegressor',
    strength:
      'scikit-learn’s own fast boosted trees. Handles empty cells itself and is quick on big tables.',
    suits: 'Thousands to millions of rows.',
    watch: null,
    baseline: false,
    tasks: ['regression', 'classification'],
    presets: {
      fast: { max_iter: 50, learning_rate: 0.2 },
      balanced: { max_iter: 100, learning_rate: 0.1 },
      accurate: { max_iter: 300, learning_rate: 0.05 },
    },
  },
  {
    id: 'lightgbm',
    official: 'LGBMClassifier / LGBMRegressor (LightGBM)',
    name: 'LightGBM',
    strength:
      'Fast boosted trees that grow leaf by leaf. Often as accurate as XGBoost and quicker on big tables.',
    suits: 'Thousands to millions of rows. Handles empty cells itself.',
    watch: null,
    baseline: false,
    tasks: ['regression', 'classification'],
    presets: {
      fast: { n_estimators: 50, learning_rate: 0.2, num_leaves: 15 },
      balanced: { n_estimators: 100, learning_rate: 0.1, num_leaves: 31 },
      accurate: { n_estimators: 300, learning_rate: 0.05, num_leaves: 63 },
    },
  },
  {
    id: 'bagging',
    official: 'BaggingClassifier / BaggingRegressor',
    name: 'Bagging',
    strength:
      'Trains the same simple model on many random draws of the rows and averages them. Steadier than one copy.',
    suits: 'Small and medium tables. Slower than one model by the number of copies.',
    watch: null,
    baseline: false,
    tasks: ['regression', 'classification'],
    presets: {
      fast: { n_estimators: 5 },
      balanced: { n_estimators: 10 },
      accurate: { n_estimators: 50 },
    },
  },
  {
    id: 'voting',
    official: 'VotingClassifier / VotingRegressor',
    name: 'Voting ensemble',
    strength: 'Several different models answer, and the answers are averaged or voted on.',
    suits:
      'When no single model clearly wins. Scale the columns if a linear or nearest-neighbour member is chosen.',
    watch: null,
    baseline: false,
    tasks: ['regression', 'classification'],
    presets: same({}),
  },
  {
    id: 'stacking',
    official: 'StackingClassifier / StackingRegressor',
    name: 'Stacking ensemble',
    strength: 'Several models answer, and a final simple model learns how best to combine them.',
    suits:
      'Medium tables, where a small gain is worth the extra time. Scale the columns if a linear or nearest-neighbour member is chosen.',
    watch: null,
    baseline: false,
    tasks: ['regression', 'classification'],
    presets: same({}),
  },
  {
    id: 'mlp',
    official: 'MLPClassifier / MLPRegressor',
    name: 'Neural network',
    strength: 'Layers of units that learn patterns. Can model curved relationships.',
    suits: 'Thousands of rows or more, on scaled columns. Slower in the browser than the others.',
    watch: 'The layers, how strong each connection is, and the loss after every epoch.',
    baseline: false,
    tasks: ['regression', 'classification'],
    presets: {
      fast: { hidden_layers: [32], epochs: 30 },
      balanced: { hidden_layers: [64, 32], epochs: 100 },
      accurate: { hidden_layers: [128, 64, 32], epochs: 200 },
    },
  },
];

export const modelInfo = (id: string): ModelInfo | undefined => MODELS.find((m) => m.id === id);

/** What a person calls a model: "Random forest", not "random_forest". */
export const modelName = (id: string): string => modelInfo(id)?.name ?? id.replaceAll('_', ' ');

/** The models, grouped by how they work, so a long list reads as a few short ones. */
export const FAMILIES: { title: string; about: string; ids: string[] }[] = [
  {
    title: 'Straight-line models',
    about: 'Fast and easy to read. A good place to start.',
    ids: ['linear_regression', 'logistic_regression', 'ridge', 'lasso', 'elastic_net'],
  },
  {
    title: 'Trees and forests',
    about: 'Questions and answers that split the rows. No scaling needed.',
    ids: ['decision_tree', 'random_forest', 'extra_trees'],
  },
  {
    title: 'Boosting',
    about: 'Many small trees, each one correcting the last. Often the most accurate on tables.',
    ids: ['gradient_boosting', 'hist_gradient_boosting', 'lightgbm', 'adaboost'],
  },
  {
    title: 'Neighbours, margins and probabilities',
    about: 'Models that compare rows, or draw a margin, or count.',
    ids: ['knn', 'svm', 'naive_bayes'],
  },
  {
    title: 'Layers of units',
    about: 'Layers of small units. Needs scaled numbers and a little more time.',
    ids: ['mlp'],
  },
  {
    title: 'Combined models',
    about: 'Several models that vote or are stacked. Slower, and often a little better.',
    ids: ['bagging', 'voting', 'stacking'],
  },
  {
    title: 'The bar to beat',
    about: 'Learns nothing from the columns. Any useful model must score better than this.',
    ids: ['dummy'],
  },
];

/** Ticked to begin with when several models are tried at once: quick ones that work differently. */
export const FIRST_TRIES: readonly string[] = [
  'dummy',
  'linear_regression',
  'logistic_regression',
  'decision_tree',
  'random_forest',
  'gradient_boosting',
  'lightgbm',
];

/** The models that suit what the user wants to find out. Grouping rows has none in this release. */
export function modelsFor(goal: Goal | null): ModelInfo[] {
  if (goal === null || goal === 'groups') return [];
  const task = TASK_OF_GOAL[goal];
  return MODELS.filter((m) => m.tasks.includes(task));
}

export const asParams = (
  values: Record<string, Param['value']>,
  source: Param['source'],
): Record<string, Param> =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { value: v, source }]));

/** A model with the settings of a preset, written as suggestions. */
export function choose(algorithm: string, preset: Preset | null = 'balanced'): ModelChoice {
  const info = modelInfo(algorithm);
  return {
    algorithm,
    preset,
    params: preset && info ? asParams(info.presets[preset], 'suggested') : {},
  };
}

/** This model as the project would train it: with the person's own settings if it is the one they chose. */
export const modelFor = (project: ProjectState, algorithm: string): ModelChoice =>
  project.model?.algorithm === algorithm ? project.model : choose(algorithm);

/** Whether this model leans on the columns with the biggest numbers, and nothing scales them yet. */
export const lacksScaling = (project: ProjectState, algorithm: string): boolean =>
  !project.prepare.some((s) => s.type === 'scale') &&
  needsScaling(
    algorithm,
    (name) => modelFor(project, algorithm).params[name]?.value,
    project.goal === 'category',
  );
