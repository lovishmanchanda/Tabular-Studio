import type { LoadSettings, TrainOutcome } from '@tabular-studio/engine-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { friendlyError } from '../src/engine/errors';
import { fileBytes, fileStem } from '../src/finish/files';
import {
  FIRST_REASON,
  chooseCutoff,
  otherTestedRuns,
  runFinalTest,
  testWasUsed,
} from '../src/finish/finalTest';
import { runPayload } from '../src/finish/info';
import { compareScores, ensureModel, requireRunFile, useFinish } from '../src/finish/model';
import { startValue } from '../src/screens/ExplainScreen';
import { gapSentence } from '../src/screens/TestScreen';
import { buildTrainingPipeline } from '../src/pipeline/build';
import {
  finishedRecord,
  scoresInUse,
  startedRecord,
  summaryOf,
  type ChosenCutoff,
  type RunRecord,
} from '../src/runs/records';
import { deleteRun, editRun, useRuns } from '../src/runs/store';
import { getEngine } from '../src/state/engine';
import { blockedReason } from '../src/state/gates';
import { initialProject, useProject, type ProjectState } from '../src/state/project';
import type * as RunModule from '../src/state/run';
import { col } from './helpers';

vi.mock('../src/state/engine', () => ({ getEngine: vi.fn() }));
// The file that is open is the one the runs below were trained on
vi.mock('../src/state/run', async (original) => ({
  ...(await original<typeof RunModule>()),
  getDataKey: () => Promise.resolve('abc'),
}));

function project(): ProjectState {
  return {
    ...initialProject(),
    name: 'Home Prices!',
    goal: 'number',
    roles: { area: 'feature', price: 'target' },
    dataset: {
      name: 'x.csv',
      source: 'file',
      settings: {},
      profile: {
        rows: 100,
        columnCount: 2,
        duplicates: 0,
        memoryMB: 1,
        columns: [col('area'), col('price')],
      },
    },
    model: { algorithm: 'ridge', params: {}, preset: null },
  };
}

function record(extra: Partial<RunRecord> = {}): RunRecord {
  const p = project();
  const { pipeline } = buildTrainingPipeline(p);
  const outcome: TrainOutcome = {
    status: 'succeeded',
    durationMs: 10,
    validation: { rmse: 10, r2: 0.9 },
    train: { rmse: 8, r2: 0.95 },
    classRecall: { a: { recall: 0.1, support: 20, share: 0.2 } },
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
  });
  return { ...finishedRecord(started, outcome, 0), ...extra };
}

describe('the final test log', () => {
  it('counts a run as tested once it has an entry in the log', () => {
    expect(testWasUsed(record())).toBe(false);
    expect(
      testWasUsed(record({ testAccess: [{ at: '2026-11-10T10:00:00Z', reason: FIRST_REASON }] })),
    ).toBe(true);
  });

  it('puts the test score into what the rules see, and the class recall', () => {
    const r = record({ metrics: { ...record().metrics, test: { rmse: 12, r2: 0.8 } } });
    const s = summaryOf(r);
    expect(s.testScore).toBe(12);
    expect(s.classRecall?.['a']?.recall).toBe(0.1);
    expect(summaryOf(record()).testScore).toBeUndefined();
  });
});

describe('opening the test rows for a second model', () => {
  const opened = { at: '2026-11-10T10:00:00Z', reason: FIRST_REASON };

  it('finds the other runs whose test rows were opened', () => {
    const a = record({ runId: 'a', testAccess: [opened] });
    const b = record({ runId: 'b' });
    expect(otherTestedRuns(b, [a, b]).map((r) => r.runId)).toEqual(['a']);
    expect(otherTestedRuns(a, [a, b])).toEqual([]);
  });

  it('refuses to test another run without a reason, before touching the engine', async () => {
    const a = record({ runId: 'a', testAccess: [opened] });
    const b = record({ runId: 'b' });
    useRuns.setState({ runs: [a, b], loaded: true });
    await expect(runFinalTest(b)).rejects.toThrow(/already opened/);
    await expect(runFinalTest(b, '   ')).rejects.toThrow(/already opened/);
    useRuns.setState({ runs: [], loaded: true });
  });
});

describe('a chosen cut-off', () => {
  const cutoff: ChosenCutoff = {
    value: 0.3,
    kind: 'probability',
    positive: 'yes',
    scores: { f1: 0.7, recall: 0.9 },
  };
  const saved = (): RunRecord | undefined => useRuns.getState().runs[0];
  const engine = () => {
    const finalTest = vi
      .fn()
      .mockResolvedValue({ test: { f1: 0.6 }, rows: 15, interval: null, metric: 'f1' });
    vi.mocked(getEngine).mockReturnValue({
      hasRun: () => Promise.resolve(true),
      finalTest,
    } as unknown as ReturnType<typeof getEngine>);
    return finalTest;
  };
  afterEach(() => useRuns.setState({ runs: [], loaded: true }));

  it('is kept with the run, and the final test is scored at it', async () => {
    const finalTest = engine();
    useRuns.setState({ runs: [record()], loaded: true });
    await chooseCutoff(record(), cutoff);
    expect(saved()?.cutoff).toEqual(cutoff);
    expect(finalTest).not.toHaveBeenCalled();
    await runFinalTest(saved() as RunRecord);
    expect(finalTest).toHaveBeenCalledWith('run_1', ['rmse', 'r2', 'f1', 'recall'], '', 0.3);
  });

  it('needs a reason once the test rows are open, and is then tested again and logged', async () => {
    const finalTest = engine();
    const tested = record({ testAccess: [{ at: '2026-11-10T10:00:00Z', reason: FIRST_REASON }] });
    useRuns.setState({ runs: [tested], loaded: true });
    await expect(chooseCutoff(tested, cutoff)).rejects.toThrow(/already opened/);
    expect(saved()?.cutoff).toBeUndefined();
    await chooseCutoff(tested, cutoff, 'misses cost more');
    expect(finalTest).toHaveBeenCalledWith(
      'run_1',
      ['rmse', 'r2', 'f1', 'recall'],
      'misses cost more',
      0.3,
    );
    expect(saved()?.cutoff).toEqual(cutoff);
    expect(saved()?.testAccess.at(-1)?.reason).toBe('misses cost more');
  });

  it('changes the validation scores a test is held against, and no others', () => {
    const plain = record({
      primaryMetric: 'f1',
      metrics: { ...record().metrics, validation: { f1: 0.8, roc_auc: 0.95 } },
    });
    expect(scoresInUse(plain)).toEqual({ f1: 0.8, roc_auc: 0.95 });
    expect(summaryOf(plain).cutoffScore).toBeUndefined();
    const chosen = { ...plain, cutoff };
    expect(scoresInUse(chosen)).toMatchObject({ f1: 0.7, roc_auc: 0.95 });
    expect(summaryOf(chosen)).toMatchObject({ validationScore: 0.8, cutoffScore: 0.7 });
    expect(runPayload(chosen, project())).toMatchObject({ cutoff });
    expect(runPayload(plain, project())).toMatchObject({ cutoff: null });
  });
});

describe('the file a run belongs to', () => {
  const train = vi.fn();
  const openWith = (settings: LoadSettings): void => {
    useProject.setState({ dataset: { ...project().dataset!, settings } });
  };
  beforeEach(() => {
    train.mockReset();
    vi.mocked(getEngine).mockReturnValue({
      hasRun: () => Promise.resolve(true),
      train,
    } as unknown as ReturnType<typeof getEngine>);
  });
  afterEach(() => useProject.setState(initialProject()));

  const another = { dataset: { name: 'y.csv', fingerprint: 'xyz', rows: 100 } };

  it.each([
    ['another file', another, {}, /not the one/],
    ['another separator', {}, { delimiter: ';' }, /read in another way/],
    ['rows skipped', {}, { skipRows: 2 }, /read in another way/],
    ['other missing markers', {}, { missingMarkers: ['?'] }, /read in another way/],
  ])('refuses %s, though the engine still holds the model', async (_, run, settings, message) => {
    openWith(settings);
    for (const force of [false, true])
      await expect(ensureModel(record(run), force)).rejects.toThrow(message);
    await expect(requireRunFile(record(run))).rejects.toThrow(message);
    expect(train).not.toHaveBeenCalled();
  });

  it('takes a default that is written out as no difference', async () => {
    openWith({ delimiter: ',', header: true, encoding: 'utf-8', skipRows: 0 });
    await expect(ensureModel(record())).resolves.toBeNull();
  });
});

describe('edits made while the final test runs', () => {
  const chosen: ChosenCutoff = { value: 0.3, kind: 'probability', positive: 'yes', scores: {} };
  const result = { test: { rmse: 12 }, rows: 15, interval: null, metric: 'rmse' };
  /** Starts a final test that stays open until the engine is made to answer. */
  async function testing() {
    let answer!: (value: typeof result) => void;
    let fail!: (reason: Error) => void;
    const finalTest = vi.fn(
      () => new Promise<typeof result>((...settle) => void ([answer, fail] = settle)),
    );
    vi.mocked(getEngine).mockReturnValue({
      hasRun: () => Promise.resolve(true),
      finalTest,
    } as unknown as ReturnType<typeof getEngine>);
    useRuns.setState({ runs: [record({ cutoff: chosen })], loaded: true });
    expect(useFinish.getState().testing).toBe(false);
    const done = runFinalTest(record({ cutoff: chosen }));
    await vi.waitFor(() => expect(finalTest).toHaveBeenCalled());
    expect(useFinish.getState().testing).toBe(true);
    return { done, answer: () => answer(result), fail };
  }
  afterEach(() => useRuns.setState({ runs: [], loaded: true }));

  it('keeps a new name and note, and saves the cut-off that was tested', async () => {
    const run = await testing();
    await editRun('run_1', { label: 'the good one', notes: 'keep', cutoff: null });
    run.answer();
    await run.done;
    expect(useRuns.getState().runs).toMatchObject([
      { label: 'the good one', notes: 'keep', cutoff: chosen, metrics: { test: result.test } },
    ]);
    expect(useFinish.getState().testing).toBe(false);
  });

  it('leaves a deleted run deleted', async () => {
    const run = await testing();
    await deleteRun('run_1');
    run.answer();
    await run.done;
    expect(useRuns.getState().runs).toEqual([]);
  });

  it('is over when the test fails', async () => {
    const run = await testing();
    run.fail(new Error('no'));
    await expect(run.done).rejects.toThrow('no');
    expect(useFinish.getState().testing).toBe(false);
  });
});

describe('the value a what-if box starts with', () => {
  const top = (value: string) => ({ top: [{ value, count: 3 }] });
  it.each([
    ['a number', col('a', 'float', { median: 3.14159 }), '3.14'],
    ['a whole number without a median', col('a', 'int', { mean: 7 }), '7'],
    ['a date', col('d', 'datetime', { max: '2026-03-07T00:00:00' }), '2026-03-07'],
    [
      'a date with a time',
      col('d', 'datetime', { max: '2026-03-07T23:39:00' }),
      '2026-03-07T23:39:00',
    ],
    ['yes or no', col('b', 'bool', top('True')), 'true'],
    ['a category', col('c', 'category', top('True')), 'True'],
    ['an empty number', col('a', 'float', { median: null, mean: null }), '0'],
    ['an empty date', col('d', 'datetime', { max: null }), ''],
    ['an empty category', col('c', 'category', { top: [] }), ''],
  ])('for %s', (_, column, value) => expect(startValue(column)).toBe(value));
});

describe('the gap between validation and test', () => {
  it('says so when the scores are close', () => {
    expect(gapSentence('rmse', 10, 10.1)).toMatch(/very close/);
  });
  it('warns when the test score is clearly worse, for a lower-is-better score', () => {
    expect(gapSentence('rmse', 10, 13)).toMatch(/clearly worse/);
    expect(gapSentence('r2', 0.9, 0.6)).toMatch(/clearly worse/);
  });
  it('calls a small drop normal and a gain luck', () => {
    expect(gapSentence('rmse', 10, 10.6)).toMatch(/a little worse/);
    expect(gapSentence('rmse', 10, 8)).toMatch(/better/);
  });
  it('says nothing when a score is missing', () => {
    expect(gapSentence('rmse', null, 3)).toBe('');
  });
});

describe('training a run again', () => {
  it('measures the biggest difference as a share of the saved score', () => {
    expect(compareScores({ rmse: 10, r2: 0.9 }, { rmse: 10, r2: 0.9 })).toBe(0);
    expect(compareScores({ rmse: 10 }, { rmse: 11 })).toBeCloseTo(0.1);
    expect(compareScores({ rmse: null }, { rmse: 5 })).toBe(0);
    expect(compareScores(null, { rmse: 5 })).toBe(0);
  });
});

describe('files', () => {
  it('turns text and base64 files into bytes', () => {
    expect([
      ...fileBytes({ name: 'a.txt', mime: 'text/plain', encoding: 'text', content: 'hé' }),
    ]).toEqual([104, 195, 169]);
    expect([
      ...fileBytes({ name: 'a.zip', mime: 'application/zip', encoding: 'base64', content: 'AQID' }),
    ]).toEqual([1, 2, 3]);
  });
  it('makes a safe file name from the project name', () => {
    expect(fileStem('Home Prices!')).toBe('home-prices');
    expect(fileStem('  ')).toBe('model');
  });
  it('gives the engine the facts the model card needs', () => {
    expect(runPayload(record(), project())).toMatchObject({
      name: 'Home Prices!',
      fileName: 'home-prices',
      algorithm: 'ridge',
    });
  });
  it('counts the rows of the split the run was trained with, and never of the one open now', () => {
    const now = { ...project(), splitResult: { rows: { train: 70, validation: 15, test: 15 } } };
    expect(runPayload(record(), now)['rows']).toBeNull();
    const rows = { train: 80, validation: 10, test: 10 };
    const outcome: TrainOutcome = { status: 'succeeded', durationMs: 1, rows };
    expect(runPayload(finishedRecord(record(), outcome, 0), now)).toMatchObject({ rows });
  });
});

describe('moving on from the last screens', () => {
  const p = { ...project(), candidate: 'run_1' };
  it('needs a chosen run before Explain', () => {
    expect(blockedReason('explain', { ...p, candidate: null }, [record()])).toMatch(
      /Choose the run/,
    );
    expect(blockedReason('explain', p, [record()])).toBeUndefined();
  });
  it('needs the final test to have run before moving past it', () => {
    expect(blockedReason('test', p, [record()])).toMatch(/Run the final test/);
    const tested = record({
      metrics: { ...record().metrics, test: { rmse: 11 } },
      testAccess: [{ at: '2026-11-10T10:00:00Z', reason: FIRST_REASON }],
    });
    expect(blockedReason('test', p, [tested])).toBeUndefined();
  });
});

describe('engine messages', () => {
  it('drops the technical code from a message', () => {
    expect(
      friendlyError(
        'ValueError',
        "ValueError: E_MISSING_COLUMNS: the new data has no column 'area'",
      ),
    ).toBe("The new data has no column 'area'");
  });
});

describe('the Data screen gate', () => {
  it('says plainly when a file has no rows of data', () => {
    const p = project();
    const empty = {
      ...p,
      dataset: p.dataset && {
        ...p.dataset,
        profile: { ...p.dataset.profile, rows: 0, columnCount: 1 },
      },
    };
    expect(blockedReason('data', empty, [])).toMatch(/no rows of data/);
  });
});
