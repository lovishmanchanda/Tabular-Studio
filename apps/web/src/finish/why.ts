import type { AnswerExplanation } from '@tabular-studio/engine-client';
import { cellText, percent, readable } from '../components/ui';

/** The most columns drawn for one answer. */
const DRAWN = 12;

/** An explanation of one answer, ready to show. */
export interface Why {
  /** This answer beside the usual one, in words. */
  text: string;
  /** The columns that pushed it most, named with their value. */
  items: { feature: string; value: number }[];
  /** The columns with a clear push that are not drawn: how many, and their push together. */
  more: { count: number; push: number };
  /** How many columns made no clear difference. */
  rest: number;
  /** A push with its sign, in the unit of the answer. */
  format: (push: number) => string;
}

/** Puts an explanation into the words and units that fit the kind of model. */
export function describeWhy(found: AnswerExplanation): Why {
  const { kind, answer, usual, predicted, columns } = found;
  const chance = kind === 'chance';
  // A push no bigger than its own uncertainty says nothing, so it is counted and not drawn.
  const clear = columns.filter((c) => Math.abs(c.push) > 2 * c.unsure);
  const left = clear.slice(DRAWN);
  return {
    text: chance
      ? `The model gives “${predicted}” a chance of ${percent(answer)}. For an ordinary row that chance is ${percent(usual)}.`
      : kind === 'score'
        ? `The score for “${predicted}” is ${readable(answer)}. For an ordinary row it is ${readable(usual)}.`
        : `The model answers ${readable(answer)}. For an ordinary row it answers ${readable(usual)}.`,
    items: clear.slice(0, DRAWN).map((c) => ({
      feature: `${c.column} = ${cellText(c.value)}`,
      value: c.push,
    })),
    more: { count: left.length, push: left.reduce((sum, c) => sum + c.push, 0) },
    rest: columns.length - clear.length,
    format: (push) => {
      const size = Math.abs(push);
      return `${push < 0 ? '−' : '+'}${chance ? `${(size * 100).toFixed(1)} points` : readable(size)}`;
    },
  };
}
