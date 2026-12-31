import type { CutoffRows, Explanation, Scores } from '@tabular-studio/engine-client';
import type { ChosenCutoff } from '../runs/records';

/**
 * The cut-off of a two-class model: a row that scores above it is called the positive class.
 * The engine sends every validation row's score once, and everything here is counted from those,
 * so moving the slider never waits for the engine.
 */

/** How the rows are called at one cut-off. */
export interface Calls {
  /** Really positive, and called positive. */
  caught: number;
  /** Really positive, but called negative. */
  missed: number;
  /** Really negative, but called positive. */
  falseAlarms: number;
  /** Really negative, and called negative. */
  cleared: number;
}

/** How many of the sorted scores are above the cut-off, found by halving the search each time. */
function above(sorted: Float64Array, cutoff: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] as number) > cutoff) high = middle;
    else low = middle + 1;
  }
  return sorted.length - low;
}

/** Sorts the rows once, and returns a function that counts the calls at any cut-off. */
export function counter({ scores, truth }: CutoffRows): (cutoff: number) => Calls {
  const sorted = (label: number): Float64Array =>
    Float64Array.from(scores.filter((_, i) => truth[i] === label)).sort();
  const positives = sorted(1);
  const negatives = sorted(0);
  return (cutoff) => {
    const caught = above(positives, cutoff);
    const falseAlarms = above(negatives, cutoff);
    return {
      caught,
      missed: positives.length - caught,
      falseAlarms,
      cleared: negatives.length - falseAlarms,
    };
  };
}

/** The scores of one class. A share of nothing counts as 0, as it does in the engine. */
function classScores(right: number, called: number, real: number) {
  return {
    precision: called ? right / called : 0,
    recall: real ? right / real : 0,
    f1: called + real ? (2 * right) / (called + real) : 0,
    support: real,
  };
}

const positiveScores = (c: Calls) =>
  classScores(c.caught, c.caught + c.falseAlarms, c.caught + c.missed);

const errorRate = (c: Calls): number =>
  (c.missed + c.falseAlarms) / (c.caught + c.missed + c.falseAlarms + c.cleared);

/** The scores that depend on the cut-off. The others, such as ROC AUC, look at every cut-off at once. */
export function scoresAt(calls: Calls): Scores {
  const { precision, recall, f1 } = positiveScores(calls);
  return { accuracy: 1 - errorRate(calls), precision, recall, f1 };
}

/** The explanation with its right and wrong calls counted at another cut-off. */
export function explanationAt(explanation: Explanation, calls: Calls): Explanation {
  const [negative = '', positive = ''] = explanation.confusion?.classes ?? [];
  const { caught, missed, falseAlarms, cleared } = calls;
  return {
    ...explanation,
    errorRate: errorRate(calls),
    confusion: {
      classes: [negative, positive],
      matrix: [
        [cleared, falseAlarms],
        [missed, caught],
      ],
      perClass: [
        { class: negative, ...classScores(cleared, cleared + missed, cleared + falseAlarms) },
        { class: positive, ...positiveScores(calls) },
      ],
    },
  };
}

/** The explanation as it looks at a cut-off. At the model's own it is the engine's explanation itself. */
export function viewAt(
  explanation: Explanation,
  cutoff: number,
  count?: (cutoff: number) => Calls,
): Explanation {
  const rows = explanation.cutoff;
  if (!rows || cutoff === rows.own) return explanation;
  return explanationAt(explanation, (count ?? counter(rows))(cutoff));
}

export interface SliderRange {
  min: number;
  max: number;
  step: number;
  /** Decimals that show every step of the slider exactly. */
  digits: number;
}

/** From 0 to 1 for a probability. A score has no fixed scale, so its range is the model's own. */
export function sliderRange({ kind, own, scores }: CutoffRows): SliderRange {
  if (kind === 'probability') return { min: 0, max: 1, step: 0.01, digits: 2 };
  let low = own;
  let high = own;
  for (const s of scores) {
    low = Math.min(low, s);
    high = Math.max(high, s);
  }
  // Steps of a round size, at least a hundred of them. The model's own cut-off, 0, is one.
  const power = Math.floor(Math.log10((high - low || 1) / 100));
  const step = 10 ** power;
  const digits = Math.max(0, -power);
  const round = (v: number): number => Number(v.toFixed(digits));
  return {
    min: round(Math.floor(low / step) * step),
    max: round(Math.ceil(high / step) * step),
    step: round(step),
    digits,
  };
}

export interface Costs {
  falseAlarm: number;
  missed: number;
}

export const costOf = (calls: Calls, costs: Costs): number =>
  calls.falseAlarms * costs.falseAlarm + calls.missed * costs.missed;

/** The step of the slider with the lowest cost. Between equals, the one nearest the model's own cut-off. */
export function cheapest(
  { own }: CutoffRows,
  { min, max, step, digits }: SliderRange,
  count: (cutoff: number) => Calls,
  costs: Costs,
): number {
  let best = own;
  let lowest = costOf(count(own), costs);
  const steps = Math.round((max - min) / step);
  for (let i = 0; i <= steps; i++) {
    const value = Number((min + i * step).toFixed(digits));
    const cost = costOf(count(value), costs);
    if (cost < lowest || (cost === lowest && Math.abs(value - own) < Math.abs(best - own))) {
      best = value;
      lowest = cost;
    }
  }
  return best;
}

/** The rule a chosen cut-off stands for, in words. */
export const cutoffRule = ({ kind, positive, value }: ChosenCutoff): string =>
  `a row is called “${positive}” when its ${kind} is above ${value}`;
