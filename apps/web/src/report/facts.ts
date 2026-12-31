import type {
  AnswerExplanation,
  DatasetProfile,
  Explanation,
  RunFacts,
} from '@tabular-studio/engine-client';
import { readable } from '../components/ui';
import type { TestOpening } from '../finish/finalTest';
import { scoresInUse, type RunRecord } from '../runs/records';

/** Everything the report says, gathered before it is drawn. */
export interface ReportFacts {
  /** Whether values from single rows of the file go in. */
  withRows: boolean;
  project: string;
  madeAt: string;
  run: RunRecord;
  /** The runs it can be held against, itself among them. */
  runs: RunRecord[];
  /** Every time the test rows were opened for one of those runs. */
  openings: TestOpening[];
  profile: DatasetProfile;
  engine: RunFacts;
  explanation: Explanation;
  /** Why one row got its answer, or null when no row is explained. */
  answer: { row: Explanation['worst'][number]; found: AnswerExplanation } | null;
}

/** The column a run predicts. */
export const targetOf = (run: RunRecord): string =>
  run.pipelineSnapshot.dataset.columns.find((c) => c.role === 'target')?.name ?? '';

/** The runs that predict the same column of the same file. The scores of any other say nothing here. */
export const comparableRuns = (run: RunRecord, runs: readonly RunRecord[]): RunRecord[] =>
  runs.filter(
    (r) => r.dataset.fingerprint === run.dataset.fingerprint && targetOf(r) === targetOf(run),
  );

/** How a run was checked. Scores from different ways of checking are not like for like. */
export function checkOf({ metrics, pipelineSnapshot }: RunRecord): {
  method: string;
  rounds: number;
} {
  const step = pipelineSnapshot.nodes.find((n) => n.type === 'validate');
  return { method: String(step?.params['method']?.value), rounds: metrics.folds?.length ?? 0 };
}

/** The rows a score of this run is from, in words. */
export function scoredOn(run: RunRecord, metric = run.primaryMetric): string {
  if (run.metrics.test) return 'on the test rows, which were kept apart for one last check';
  const { rounds } = checkOf(run);
  // The scores at a chosen cut-off are counted on the validation rows, however the model was checked.
  return rounds === 0 || run.cutoff?.scores[metric] !== undefined
    ? 'on validation rows, which it did not learn from'
    : `on average over ${rounds} rounds on the training rows, each time on rows it had not learned from`;
}

export interface Headline {
  before: string;
  figure: string;
  after: string;
  on: string;
}

/** How good the model is without a word from statistics, or null when those scores were not kept. */
export function headline(run: RunRecord): Headline | null {
  const { mae, accuracy } = run.metrics.test ?? scoresInUse(run);
  if (typeof mae === 'number')
    return {
      before: 'On average its answers are off by',
      figure: readable(mae),
      after: `in the units of ${targetOf(run)}`,
      on: scoredOn(run, 'mae'),
    };
  if (typeof accuracy !== 'number') return null;
  const right = Math.round(accuracy * 100);
  return {
    before: '',
    figure: `${accuracy < 1 ? Math.min(right, 99) : right} in 100`,
    after: 'rows were called right',
    on: scoredOn(run, 'accuracy'),
  };
}

/** The scores about one of two classes, which mean little without its name. */
export const ABOUT_ONE_CLASS = ['f1', 'precision', 'recall', 'pr_auc'];

/**
 * The importances without words from the cells. A step can name what it makes after a word it found
 * (`notes_tfidf_anna`), so only columns of the file, and names the user typed, are named as they are.
 */
export function safeNames(
  importance: Explanation['importance'],
  { dataset, nodes }: RunRecord['pipelineSnapshot'],
): Explanation['importance'] {
  const typed = nodes.flatMap((n) => {
    const name = n.params['newName']?.value;
    return typeof name === 'string' ? [name] : [];
  });
  const columns = [...dataset.columns.map((c) => c.name), ...typed];
  // A repeating number, such as the hour, becomes two columns.
  const known = new Set([...columns, ...typed.flatMap((n) => [`${n}_sin`, `${n}_cos`])]);
  columns.sort((a, b) => b.length - a.length);
  const made = new Map<string, number>();
  return importance.map((i) => {
    if (known.has(i.feature)) return i;
    const from = columns.find(
      (c) => i.feature.startsWith(c) && /^[^\p{L}\p{N}]/u.test(i.feature.slice(c.length)),
    );
    const name = from === undefined ? 'made by a step' : `made from ${from}`;
    const number = (made.get(name) ?? 0) + 1;
    made.set(name, number);
    return { ...i, feature: `${name} (${number})` };
  });
}

/** What the report may say when the values of rows stay out: no value from any single row. */
export function withoutRows(facts: ReportFacts): ReportFacts {
  const { explanation, run } = facts;
  const { residuals } = explanation;
  return {
    ...facts,
    answer: null,
    explanation: {
      ...explanation,
      importance: safeNames(explanation.importance, run.pipelineSnapshot),
      worst: [],
      ...(residuals && { residuals: { ...residuals, actual: [], predicted: [] } }),
    },
  };
}
