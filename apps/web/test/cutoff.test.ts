import type { CutoffRows, Explanation } from '@tabular-studio/engine-client';
import { describe, expect, it } from 'vitest';
import {
  cheapest,
  costOf,
  counter,
  cutoffRule,
  explanationAt,
  scoresAt,
  sliderRange,
} from '../src/finish/cutoff';

const rows: CutoffRows = {
  kind: 'probability',
  own: 0.5,
  positive: 'yes',
  scores: [0.9, 0.2, 0.5, 0.7, 0.4, 0.1],
  truth: [1, 0, 1, 0, 1, 0],
};
const count = counter(rows);

describe('counting the calls at a cut-off', () => {
  it('calls a row positive only above the line, as the model does', () => {
    expect(count(0.5)).toEqual({ caught: 1, missed: 2, falseAlarms: 1, cleared: 2 });
    expect(count(0.49)).toEqual({ caught: 2, missed: 1, falseAlarms: 1, cleared: 2 });
    expect(count(0)).toEqual({ caught: 3, missed: 0, falseAlarms: 3, cleared: 0 });
    expect(count(1)).toEqual({ caught: 0, missed: 3, falseAlarms: 0, cleared: 3 });
  });

  it('agrees with counting row by row, whatever the order and the ties', () => {
    const scores = Array.from({ length: 500 }, (_, i) => ((i * 37) % 101) / 100 - 0.3);
    const truth = scores.map((_, i) => (i % 3 === 0 ? 1 : 0));
    const fast = counter({ ...rows, kind: 'score', scores, truth });
    for (const cutoff of [-1, -0.3, 0, 0.01, 0.35, 0.7, 2]) {
      const called = (label: number) =>
        scores.filter((s, i) => s > cutoff && truth[i] === label).length;
      expect(fast(cutoff)).toMatchObject({ caught: called(1), falseAlarms: called(0) });
    }
  });

  it('turns the calls into scores, and a share of nothing into 0', () => {
    expect(scoresAt(count(0.3))).toEqual({
      accuracy: 1 - 1 / 6,
      precision: 0.75,
      recall: 1,
      f1: 6 / 7,
    });
    expect(scoresAt(count(1))).toEqual({ accuracy: 0.5, precision: 0, recall: 0, f1: 0 });
  });

  it('puts them in the shape the matrix and the table of classes use', () => {
    const own = {
      partition: 'validation',
      confusion: { classes: ['no', 'yes'], matrix: [], perClass: [] },
    } as unknown as Explanation;
    const { confusion, errorRate, partition } = explanationAt(own, count(0.3));
    expect(partition).toBe('validation');
    expect(errorRate).toBeCloseTo(1 / 6);
    expect(confusion?.matrix).toEqual([
      [2, 1],
      [0, 3],
    ]);
    expect(confusion?.perClass).toEqual([
      { class: 'no', precision: 1, recall: 2 / 3, f1: 0.8, support: 3 },
      { class: 'yes', precision: 0.75, recall: 1, f1: 6 / 7, support: 3 },
    ]);
  });
});

describe('the range of the slider', () => {
  it('runs from 0 to 1 for a probability', () => {
    expect(sliderRange(rows)).toEqual({ min: 0, max: 1, step: 0.01, digits: 2 });
  });

  it("covers a score's own range in round steps, with the model's own cut-off on one of them", () => {
    const score = { ...rows, kind: 'score' as const, own: 0 };
    expect(sliderRange({ ...score, scores: [-1.234, 2.071] })).toEqual({
      min: -1.24,
      max: 2.08,
      step: 0.01,
      digits: 2,
    });
    expect(sliderRange({ ...score, scores: [150, 420] })).toMatchObject({ min: 0, step: 1 });
    expect(sliderRange({ ...score, scores: [0, 0] }).step).toBe(0.01);
  });
});

describe('a cut-off from what mistakes cost', () => {
  const best = (falseAlarm: number, missed: number): number =>
    cheapest(rows, sliderRange(rows), count, { falseAlarm, missed });

  it('goes down when a miss is expensive and up when a false alarm is', () => {
    expect(best(1, 10)).toBe(0.39);
    expect(best(10, 1)).toBe(0.7);
  });

  it('is never beaten by another step, and stays near the own cut-off between equals', () => {
    const costs = { falseAlarm: 2, missed: 3 };
    const lowest = Math.min(
      ...Array.from({ length: 101 }, (_, i) => costOf(count(i / 100), costs)),
    );
    expect(costOf(count(best(2, 3)), costs)).toBe(lowest);
    expect(best(0, 0)).toBe(0.5);
  });
});

it('puts the rule in words', () => {
  expect(cutoffRule({ kind: 'score', positive: 'yes', value: -0.4, scores: {} })).toBe(
    'a row is called “yes” when its score is above -0.4',
  );
});
