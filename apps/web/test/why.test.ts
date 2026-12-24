import type { AnswerExplanation } from '@tabular-studio/engine-client';
import { describe, expect, it } from 'vitest';
import { describeWhy } from '../src/finish/why';

const found = (change: Partial<AnswerExplanation> = {}): AnswerExplanation => ({
  kind: 'value',
  answer: 224.31,
  usual: 163.1,
  predicted: 224.31,
  columns: [
    { column: 'area', value: 99.94, push: 48.2, unsure: 1 },
    { column: 'age', value: null, push: -3.456, unsure: 0.2 },
    { column: 'rooms', value: 4, push: 0.3, unsure: 0.4 },
    { column: 'city', value: 'Bath', push: 0, unsure: 0 },
  ],
  ...change,
});

describe('why the model gave an answer', () => {
  it('sets the answer beside the usual one, in the unit of the target', () => {
    const why = describeWhy(found());
    expect(why.text).toBe('The answer is 224. For an ordinary row it is 163.');
    expect(why.items.map((i) => i.feature)).toEqual(['area = 99.94', 'age = empty']);
    expect(why.items.map((i) => why.format(i.value))).toEqual(['+48.20', '−3.46']);
  });

  it('counts the columns whose push is not clear, and does not draw them', () => {
    expect(describeWhy(found()).rest).toBe(2);
  });

  it('speaks of chances for a category, and of scores when a model has no chances', () => {
    const chance = describeWhy(
      found({ kind: 'chance', answer: 0.92, usual: 0.171, predicted: 'yes' }),
    );
    expect(chance.text).toBe(
      'The model gives “yes” a chance of 92%. For an ordinary row that chance is 17.1%.',
    );
    expect(chance.format(0.234)).toBe('+23.4 points');
    const score = describeWhy(
      found({ kind: 'score', answer: 1.2, usual: -0.004, predicted: 'no' }),
    );
    expect(score.text).toBe('The score for “no” is 1.20. For an ordinary row it is -0.0040.');
  });
});
