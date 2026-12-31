import type {
  AnswerExplanation,
  Explanation,
  RunFacts,
  TrainOutcome,
} from '@tabular-studio/engine-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
// The store first: report/make and finish/model sit on an import cycle that only works this way round
import { deleteRun, editRun, useRuns } from '../src/runs/store';
import { buildTrainingPipeline } from '../src/pipeline/build';
import { comparableRuns, headline, safeNames, type ReportFacts } from '../src/report/facts';
import { makeReport } from '../src/report/make';
import { reportPage } from '../src/report/page';
import { finishedRecord, startedRecord, type RunRecord } from '../src/runs/records';
import { getEngine } from '../src/state/engine';
import { initialProject, useProject, type ProjectState } from '../src/state/project';
import type * as RunModule from '../src/state/run';
import { col, profileOf } from './helpers';

vi.mock('../src/state/engine', () => ({ getEngine: vi.fn() }));
vi.mock('../src/state/run', async (original) => ({
  ...(await original<typeof RunModule>()),
  getDataKey: () => Promise.resolve('abc'),
}));

/** Values that belong to single rows. None may be in a report made without them, however written. */
const ROW_VALUES =
  /98[,.]?765|99k|87[,.]?654|88k|76[,.]?543|77k|65[,.]?432|54[,.]?321|31337|31336|SECRET/i;

const columns = () => [
  col('area', 'float', { min: 98765.4321, max: 87654.321, median: 76543.21, q1: 65432.1 }),
  col('town', 'category', { top: [{ value: 'SECRET-TOWN', count: 1 }], unique: 3 }),
  col('price', 'float', { min: 54321.9, max: 98765.4321 }),
];
const profile = () =>
  Object.assign(profileOf(columns()), { examples: [{ town: 'SECRET-EXAMPLE' }] });

function project(extra: Partial<ProjectState> = {}): ProjectState {
  return {
    ...initialProject(),
    name: 'Home Prices',
    goal: 'number',
    roles: { area: 'feature', town: 'feature', price: 'target' },
    dataset: { name: 'x.csv', source: 'file', settings: {}, profile: profile() },
    model: { algorithm: 'ridge', params: {}, preset: null },
    ...extra,
  };
}

function record(extra: Partial<RunRecord> = {}): RunRecord {
  const { pipeline } = buildTrainingPipeline(project());
  const outcome: TrainOutcome = {
    status: 'succeeded',
    durationMs: 10,
    validation: { rmse: 10, r2: 0.9 },
    train: { rmse: 8, r2: 0.95 },
  };
  const started = startedRecord({
    runId: 'run_1',
    pipeline,
    nodeHashes: {},
    modelNode: 'm1',
    dataset: { name: 'x.csv', fingerprint: 'abc', rows: 100 },
    primaryMetric: 'rmse',
    vizLevel: 'off',
    label: 'ridge #1',
    now: new Date('2026-11-10T10:00:00Z'),
  });
  return { ...finishedRecord(started, outcome, 0), ...extra };
}

const original = { area: 76543.21, town: 'SECRET-TOWN' };

const numberModel = (): Explanation => ({
  partition: 'validation',
  rows: 30,
  task: 'regression',
  needs: ['area', 'town'],
  importance: [
    { feature: 'area', importance: 0.7, spread: 0.01 },
    { feature: 'town', importance: 0.1, spread: 0.01 },
  ],
  residuals: {
    actual: [98765.4321, 87654.321],
    predicted: [65432.1, 54321.9],
    meanError: -12,
    meanAbsoluteError: 34,
    p90AbsoluteError: 56,
  },
  errorHistogram: { edges: [-60, 0, 60], counts: [1, 29] },
  worst: [
    {
      position: 3,
      actual: 98765.4321,
      predicted: 65432.1,
      error: -87654.321,
      values: { area: 76543.21 },
      row: 31336,
      fileRow: 31337,
      original,
    },
  ],
});

/** Two classes, four validation rows: at 0.5 two calls are right, at 0.3 three are. */
const classifier = (extra: Partial<Explanation> = {}): Explanation => ({
  partition: 'validation',
  rows: 4,
  task: 'classification',
  needs: ['area', 'town'],
  importance: [{ feature: 'area', importance: 0.5, spread: 0 }],
  confusion: {
    classes: ['no', 'yes'],
    matrix: [
      [1, 1],
      [1, 1],
    ],
    perClass: ['no', 'yes'].map((name) => ({
      class: name,
      precision: 0.5,
      recall: 0.5,
      f1: 0.5,
      support: 2,
    })),
  },
  errorRate: 0.5,
  cutoff: {
    kind: 'probability',
    own: 0.5,
    positive: 'yes',
    scores: [0.9, 0.6, 0.4, 0.2],
    truth: [1, 0, 1, 0],
  },
  worst: [
    {
      position: 1,
      actual: 'no',
      predicted: 'yes',
      confidence: 0.6,
      values: { area: 98765.4321 },
      row: 31336,
      fileRow: 31337,
      original,
    },
  ],
  ...extra,
});

const answer = (kind: AnswerExplanation['kind'] = 'value'): AnswerExplanation => ({
  kind,
  answer: kind === 'value' ? 4321.5 : 0.92,
  usual: kind === 'value' ? 1234.5 : 0.25,
  predicted: kind === 'value' ? 4321.5 : 'yes',
  columns: [
    { column: 'area', value: 98765.4321, push: 40, unsure: 1 },
    { column: 'town', value: 'SECRET-TOWN', push: -3, unsure: 0.1 },
  ],
});

const engineFacts: RunFacts = {
  rows: { train: 1400, validation: 301, test: 299 },
  steps: ['Load the file', 'Model (ridge)'],
  limits: ['Only reliable for data like this.'],
  libraries: { python: '3.13', numpy: '2.0' },
};

function facts(extra: Partial<ReportFacts> = {}): ReportFacts {
  const run = extra.run ?? record();
  const explanation = extra.explanation ?? numberModel();
  return {
    withRows: false,
    project: 'Home Prices',
    madeAt: '2026-11-12T10:00:00Z',
    run,
    runs: [run],
    openings: [],
    profile: profile(),
    engine: engineFacts,
    explanation,
    answer: { row: explanation.worst[0]!, found: answer() },
    ...extra,
  };
}

/** The words of a page without its styles and tags. */
const words = (html: string): string =>
  html
    .replace(/<style>[\s\S]*?<\/style>/, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
const headings = (html: string): string[] =>
  [...html.matchAll(/<h2>(.*?)<\/h2>/g)].map((m) => m[1]!);
/** The cells of the confusion matrix, row by row. */
const matrix = (html: string): number[] =>
  [...html.matchAll(/<td class="(?:right|wrong)"[^>]*>(\d+)<\/td>/g)].map((m) => Number(m[1]));

/** What must hold for every report, whatever is in it. */
function expectInert(html: string): void {
  expect(html.startsWith('<!doctype html>')).toBe(true);
  expect(html).not.toMatch(/<(script|button|a|img|link|iframe|object|embed|form|input)[\s/>]/i);
  expect(html).not.toMatch(/<[^>]*\s(src|href|srcset|action|xlink:href|on[a-z]+)\s*=/i);
  expect(html).not.toMatch(/url\(|@import|@font-face/i);
  expect(html).toContain(
    'http-equiv="Content-Security-Policy" content="default-src &#x27;none&#x27;; style-src &#x27;unsafe-inline&#x27;"',
  );
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
  // a style sheet is not decoded by the browser, so an escaped quote would break its rule
  expect(style).not.toMatch(/&(quot|#x27|gt|lt|amp);/);
  expect(style).toContain("'Segoe UI'");
  expect(style).toContain('--surface-0');
  expect(style).toContain('.confusion');
  expect(html).not.toMatch(/\bNaN\b|\bInfinity\b|>undefined<|\[object /);
}

describe('a report without values from the rows', () => {
  it('has nothing of any single row, for a number model', () => {
    const html = reportPage(facts());
    expectInert(html);
    expect(html).not.toMatch(ROW_VALUES);
    expect(html).not.toContain('<circle');
    expect(headings(html)).toEqual([
      'What the model relies on',
      'How well it does',
      'The final test',
      'Limits',
      'How it was made',
    ]);
    const text = words(html);
    expect(text).toContain('No value from any single row of the file is in this report');
    expect(text).toContain('Training rows 1,400 Validation rows 301 Test rows 299');
    expect(text).toContain('On average the answer is off by 34');
    expect(text).toContain('How big the mistakes are');
    expect(text).not.toContain('Mistakes against the predicted value');
    expect(text).not.toContain('The rows it got most wrong');
  });

  it('has nothing of any single row, for a classifier with a chosen cut-off', () => {
    const run = record({
      primaryMetric: 'f1',
      metrics: { ...record().metrics, validation: { f1: 0.5, recall: 0.5 } },
      cutoff: { value: 0.3, kind: 'probability', positive: 'yes', scores: { f1: 0.8, recall: 1 } },
    });
    const explanation = classifier();
    const html = reportPage(
      facts({
        run,
        explanation,
        answer: { row: explanation.worst[0]!, found: answer('chance') },
      }),
    );
    expectInert(html);
    expect(html).not.toMatch(ROW_VALUES);
    const text = words(html);
    expect(text).not.toContain('a chance of 92%');
    // counted by hand at 0.3: one right and one wrong "no", and both "yes" rows found
    expect(matrix(html)).toEqual([1, 1, 0, 2]);
    expect(text).toContain('75% of rows were called correctly');
    expect(text).toMatch(/F1 0\.500 0\.800 Recall 0\.500 1\.00/);
  });

  it('counts at the model’s own cut-off when none was chosen', () => {
    const html = reportPage(facts({ explanation: classifier(), answer: null }));
    expect(matrix(html)).toEqual([1, 1, 1, 1]);
    expect(words(html)).not.toContain('cut-off');
  });

  it('names what a step made after a word in a cell by its column only', () => {
    const { pipelineSnapshot } = record();
    const made = {
      id: 'd1',
      type: 'derive_feature',
      params: { newName: { value: 'size', source: 'user' } },
    } as unknown as (typeof pipelineSnapshot.nodes)[number];
    const names = safeNames(
      ['town_tfidf_boris', 'area', 'size', 'size_sin', 'town_Paris', 'towns', 'pc1'].map(
        (feature) => ({
          feature,
          importance: 1,
          spread: 0,
        }),
      ),
      { ...pipelineSnapshot, nodes: [...pipelineSnapshot.nodes, made] },
    ).map((i) => i.feature);
    expect(names).toEqual([
      'made from town (1)',
      'area',
      'size',
      'size_sin',
      'made from town (2)',
      'made by a step (1)',
      'made by a step (2)',
    ]);

    const explanation = numberModel();
    explanation.importance.push({ feature: 'town_SECRET', importance: 0.2, spread: 0 });
    expect(reportPage(facts({ explanation }))).toContain('made from town (1)');
    expect(reportPage(facts({ explanation }))).not.toContain('SECRET');
    expect(reportPage(facts({ explanation, withRows: true }))).toContain('town_SECRET');
  });
});

describe('a report with values from the rows', () => {
  it('shows the worst rows with their line, the dots and the explained values', () => {
    const html = reportPage(facts({ withRows: true }));
    expectInert(html);
    const text = words(html);
    expect(text).toContain('includes values from rows of the file');
    expect(text).toContain('is on line 31337 of the file, where price is really 98765');
    expect(text).toContain('Line Actual Predicted Off by area town');
    expect(text).toContain('31337 98765 65432 87654 76543 SECRET-TOWN');
    expect(text).toContain('area = 98765');
    expect(text).toContain('town = SECRET-TOWN');
    expect(text).toContain('Mistakes against the predicted value');
    // two rows, drawn once against the actual value and once as mistakes
    expect(html.match(/<circle/g)?.length).toBeGreaterThanOrEqual(4);
  });

  it('says that the explained answer is at the model’s own cut-off when another was chosen', () => {
    const cutoff = { value: 0.3, kind: 'probability', positive: 'yes', scores: {} } as const;
    const explanation = classifier();
    const html = reportPage(
      facts({
        withRows: true,
        run: record({ cutoff }),
        explanation,
        answer: { row: explanation.worst[0]!, found: answer('chance') },
      }),
    );
    expect(words(html)).toContain('a chance of 92%');
    expect(words(html)).toContain(
      'The model’s answer here is at its own cut-off, not at the chosen one.',
    );
  });

  it('writes an empty cell as empty, and leaves the table out when no row has a known line', () => {
    const explanation = numberModel();
    explanation.worst[0]!.original = { area: null, town: 'Bath' };
    expect(words(reportPage(facts({ withRows: true, explanation })))).toContain('empty Bath');
    delete explanation.worst[0]!.original;
    const html = reportPage(facts({ withRows: true, explanation, answer: null }));
    expect(words(html)).not.toContain('The rows it got most wrong');
  });
});

describe('the result in plain words', () => {
  const scored = (validation: Record<string, number>, extra: Partial<RunRecord> = {}): RunRecord =>
    record({ metrics: { ...record().metrics, validation }, ...extra });

  it('says how far off a number is, and how many in 100 are right for a category', () => {
    expect(headline(scored({ rmse: 10, mae: 7.5 }))).toMatchObject({
      figure: '7.50',
      after: 'in the units of price',
      on: 'on validation rows, which it did not learn from',
    });
    expect(headline(scored({ f1: 0.8, accuracy: 0.864 }))?.figure).toBe('86 in 100');
    expect(headline(scored({ accuracy: 0.999 }))?.figure).toBe('99 in 100');
    expect(headline(scored({ rmse: 10 }))).toBeNull();
  });

  it('takes the score from where the main one is from', () => {
    const cutoff = {
      value: 0.3,
      kind: 'probability',
      positive: 'yes',
      scores: { accuracy: 0.7 },
    } as const;
    const chosen = scored({ roc_auc: 0.9, accuracy: 0.8 }, { cutoff, primaryMetric: 'roc_auc' });
    expect(headline(chosen)?.figure).toBe('70 in 100');
    chosen.metrics.test = { accuracy: 0.6 };
    expect(headline(chosen)).toMatchObject({
      figure: '60 in 100',
      on: expect.stringContaining('on the test rows'),
    });
  });

  it('gives the true reason for care in a report without a final test', () => {
    const said = (extra: Partial<ReportFacts>) => words(reportPage(facts(extra)));
    const other = record({ runId: 'other' });
    expect(said({})).not.toContain('may score a little worse');
    expect(said({ runs: [record(), other] })).toContain('used to choose between models');
    const cutoff = { value: 0.3, kind: 'probability', positive: 'yes', scores: {} } as const;
    const run = record({ cutoff });
    const text = said({
      run,
      runs: [run, other],
      openings: [{ at: '2026-11-11T10:00:00Z', run: 'other', why: 'first final test.' }],
    });
    expect(text).toContain('The cut-off was chosen on validation rows');
    expect(text).not.toContain('used to choose between models');
    expect(text).toContain('already opened for another model tried here');
  });
});

describe('what the report says about the final test and the split', () => {
  it('calls the score of a model checked in rounds an average, and not one on validation rows', () => {
    const folds = [{ rmse: 9 }, { rmse: 11 }];
    const run = record({ metrics: { ...record().metrics, folds } });
    // the validation score of this run is judged by another metric
    const other = record({ runId: 'o', label: 'one set', primaryMetric: 'r2' });
    const engine = { ...engineFacts, rows: { train: 1400, validation: 0, test: 299 } };
    const text = words(reportPage(facts({ run, runs: [run, other], engine })));
    expect(text).toContain('10.00 RMSE on average over 2 rounds on the training rows');
    expect(text).toContain('it was trained in 2 rounds');
    expect(text).not.toMatch(/The validation rows were|RMSE on validation rows/);
    expect(text).toContain('Not a like-for-like comparison: it was checked in another way.');
    expect(text.match(/like-for-like/g)).toHaveLength(1);
    expect(text).toMatch(/one set Ridge regression Not a.*? way\. 10\.00 8\.000/);

    const tested = { ...run, metrics: { ...run.metrics, test: { rmse: 12 } } };
    const after = words(reportPage(facts({ run: tested, runs: [tested], engine })));
    expect(after).toContain('Score Before the test Test');
    expect(after).toContain('Before the test: the average of 2 rounds on the training rows.');
  });

  it('says plainly that it has not been run', () => {
    const text = words(reportPage(facts()));
    expect(text).toContain('The final test has not been run.');
    expect(text).toContain('10.00 RMSE on validation rows');
    expect(text).not.toContain('Each time the test rows were opened');
  });

  it('gives the test score, its range and why the rows were opened', () => {
    const run = record({
      metrics: { ...record().metrics, test: { rmse: 12, r2: 0.8 } },
      testInterval: [11, 13],
      testRows: 15,
    });
    const openings = [{ at: '2026-11-11T10:00:00Z', run: 'ridge #1', why: 'first final test.' }];
    const text = words(reportPage(facts({ run, openings })));
    expect(text).toContain('12.00 RMSE on the test rows');
    expect(text).toContain('from 11.00 to 13.00');
    expect(text).toContain('ridge #1 : first final test.');
    expect(text).not.toContain('has not been run');
  });

  it('says when the split kept no validation rows', () => {
    const explanation = classifier({ partition: 'train', rows: 1, cutoff: null });
    const text = words(
      reportPage(
        facts({
          explanation,
          answer: null,
          engine: { ...engineFacts, rows: { train: 1, validation: 0, test: 0 } },
        }),
      ),
    );
    expect(text).toContain('1 training rows (the split kept no validation rows)');
    expect(text).toContain('Training rows 1 Validation rows 0 Test rows 0');
    expect(text).toContain('expect it to do worse on new ones');
  });
});

describe('names that look like markup', () => {
  const hostile = '"><script>alert(1)</script></style><img src=x onerror=alert(2)>';

  it('come out as text, wherever they are written', () => {
    const run = record({ label: `run ${hostile}` });
    const explanation = numberModel();
    explanation.needs = [hostile];
    explanation.importance = [{ feature: hostile, importance: 1, spread: 0 }];
    const found = answer();
    found.columns = [{ column: hostile, value: hostile, push: 4, unsure: 0 }];
    explanation.worst[0]!.original = { [hostile]: hostile };
    for (const withRows of [false, true]) {
      const html = reportPage(
        facts({
          withRows,
          run,
          runs: [run],
          project: `name ${hostile}`,
          openings: [
            { at: '2026-11-11T10:00:00Z', run: run.label, why: `opened again: “${hostile}”` },
          ],
          profile: profileOf([col(hostile)]),
          engine: { ...engineFacts, steps: [hostile], limits: [hostile] },
          explanation,
          answer: { row: explanation.worst[0]!, found },
        }),
      );
      expectInert(html.replaceAll(/&lt;.*?&gt;/g, ''));
      expect(html).not.toMatch(/<script|<img/);
      expect(html.match(/<\/style>/g)).toHaveLength(1);
      expect(html.match(/&lt;script&gt;/g)!.length).toBeGreaterThan(7);
    }
  });
});

describe('making the report of a run', () => {
  const run = record({ runId: 'mine' });
  const otherFile = record({
    runId: 'f',
    label: 'from another file',
    dataset: { name: 'y.csv', fingerprint: 'xyz', rows: 9 },
    testAccess: [{ at: '2026-11-11T10:00:00Z', reason: 'other file reason' }],
  });
  const otherTarget = record({
    runId: 't',
    label: 'other target',
    pipelineSnapshot: {
      ...run.pipelineSnapshot,
      dataset: {
        ...run.pipelineSnapshot.dataset,
        columns: run.pipelineSnapshot.dataset.columns.map((c) => ({
          ...c,
          role: c.name === 'area' ? ('target' as const) : ('feature' as const),
        })),
      },
    },
  });
  const sibling = record({ runId: 's', label: 'the other forest' });

  function engine(explanation = numberModel()) {
    const mock = {
      hasRun: () => Promise.resolve(true),
      explain: vi.fn().mockResolvedValue(explanation),
      explainAnswer: vi.fn().mockResolvedValue(answer()),
      runFacts: vi.fn().mockResolvedValue(engineFacts),
    };
    vi.mocked(getEngine).mockReturnValue(mock as unknown as ReturnType<typeof getEngine>);
    useProject.setState(project());
    return mock;
  }
  afterEach(() => {
    useRuns.setState({ runs: [], loaded: true });
    useProject.setState(initialProject());
  });

  it('holds it only against runs of the same file and target', async () => {
    expect(comparableRuns(run, [run, otherFile, otherTarget, sibling])).toEqual([run, sibling]);
    useRuns.setState({ runs: [run, otherFile, otherTarget, sibling], loaded: true });
    // a run id of its own: explanations are kept for the visit
    const mock = engine();
    const file = await makeReport(run, false);
    expect(file).toMatchObject({
      name: 'home-prices-report.html',
      mime: 'text/html',
      encoding: 'text',
    });
    expect(file.content).toContain('the other forest');
    expect(file.content).not.toMatch(/from another file|other target|other file reason/);
    expect(file.content).not.toMatch(ROW_VALUES);
    expect(mock.explainAnswer).not.toHaveBeenCalled();
    await makeReport(run, true);
    expect(mock.explainAnswer).toHaveBeenCalledWith('mine', { row: 31336 });
  });

  it('is still made when the row cannot be explained', async () => {
    const mine = record({ runId: 'refused' });
    useRuns.setState({ runs: [mine], loaded: true });
    engine().explainAnswer.mockRejectedValue(new Error('columns made from the rows above'));
    const { content } = await makeReport(mine, true);
    expect(headings(content)).not.toContain('One answer explained');
    expect(headings(content)).toContain('Limits');
    expect(content).toContain('SECRET-TOWN');
  });

  it('asks about no row when none has a known place in the file', async () => {
    const mine = record({ runId: 'unplaced' });
    useRuns.setState({ runs: [mine], loaded: true });
    const explanation = numberModel();
    delete explanation.worst[0]!.row;
    const mock = engine(explanation);
    const { content } = await makeReport(mine, true);
    expect(mock.explainAnswer).not.toHaveBeenCalled();
    expect(headings(content)).not.toContain('One answer explained');
  });

  it('takes in a change made while it was being gathered', async () => {
    const mine = record({ runId: 'edited' });
    useRuns.setState({ runs: [mine], loaded: true });
    const mock = engine();
    mock.runFacts.mockImplementationOnce(async () => {
      await editRun('edited', { label: 'renamed in the wait' });
      return { ...engineFacts, limits: ['stale limit'] };
    });
    const { content } = await makeReport(mine, false);
    expect(content).toContain('renamed in the wait');
    expect(content).not.toContain('stale limit');
    expect(mock.runFacts).toHaveBeenCalledTimes(2);
  });

  it('keeps the run in the list when it is deleted during the wait', async () => {
    const mine = record({ runId: 'deleted', label: 'deleted in the wait' });
    useRuns.setState({ runs: [mine, sibling], loaded: true });
    engine().runFacts.mockImplementation(async () => {
      await deleteRun('deleted');
      return engineFacts;
    });
    const { content } = await makeReport(mine, false);
    expect(words(content)).toMatch(/deleted in the wait chosen/);
    expect(content).toContain('the other forest');
  });

  it('refuses when another file is open', async () => {
    const mine = record({ runId: 'gone', dataset: otherFile.dataset });
    useRuns.setState({ runs: [mine], loaded: true });
    engine();
    await expect(makeReport(mine, false)).rejects.toThrow(/not the one/);
  });
});
