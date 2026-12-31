import type { AnswerExplanation, Explanation } from '@tabular-studio/engine-client';
import { describeWhy } from '../../finish/why';
import { Bars } from '../train/Bars';
import { count, percent, readable } from '../ui';

/** Parts of an explanation that the screens and the report both show. */

/** The rows an explanation was measured on, and what that means for its numbers. */
export function MeasuredOn({ explanation: { partition, rows } }: { explanation: Explanation }) {
  return partition === 'validation' ? (
    <>
      <strong>{count(rows)} validation rows</strong>: rows the model did not learn from.
    </>
  ) : (
    <>
      <strong>{count(rows)} training rows</strong> (the split kept no validation rows). The model
      learned from these rows, so expect it to do worse on new ones.
    </>
  );
}

/** The size of a mistake, or how sure the model was of a wrong call. */
export function howWrong({ error, confidence }: Explanation['worst'][number]): string {
  if (error !== undefined) return readable(Math.abs(error));
  return confidence === undefined ? '' : `${Math.round(confidence * 100)}%`;
}

export function ImportanceBars({ explanation }: { explanation: Explanation }) {
  return (
    <Bars
      label="Importance of each column"
      signed={false}
      limit={12}
      items={explanation.importance.map((i) => ({
        feature: i.feature,
        value: Math.max(0, i.importance),
      }))}
    />
  );
}

/** How to read the matrix of right and wrong calls. */
export function CallsInWords({ errorRate }: { errorRate: number | undefined }) {
  return (
    <p className="muted">
      Each row is the true class. The shaded green cell is the share called right; the other cells
      show what it was mistaken for. {percent(1 - (errorRate ?? 0))} of rows were called correctly.
    </p>
  );
}

/** How far off the answers of a number model are. */
export function TypicalError({
  residuals: { meanError, meanAbsoluteError, p90AbsoluteError },
}: {
  residuals: NonNullable<Explanation['residuals']>;
}) {
  return (
    <>
      On average the answer is off by <strong>{readable(meanAbsoluteError)}</strong>, and for 9 rows
      in 10 by less than <strong>{readable(p90AbsoluteError)}</strong>.
      {Math.abs(meanError) > meanAbsoluteError * 0.3 &&
        ` It tends to ${meanError > 0 ? 'guess too high' : 'guess too low'} (by ${readable(Math.abs(meanError))} on average).`}
    </>
  );
}

/** The answer for one row beside the usual one, and how far each column pushed it. */
export function AnswerPushes({ found }: { found: AnswerExplanation }) {
  const { text, items, more, rest, format } = describeWhy(found);
  return (
    <>
      <p>
        {text} The bars show how each column moved it from one to the other: to the right is up, to
        the left is down.
      </p>
      <Bars
        label="How far each column pushed the answer"
        signed
        limit={items.length}
        format={format}
        items={items}
      />
      <p className="muted small">
        {more.count > 0 &&
          `${more.count} more ${more.count === 1 ? 'column' : 'columns'} pushed it by ${format(more.push)}${more.count === 1 ? '' : ' together'}. `}
        {rest > 0 &&
          `${rest} other ${rest === 1 ? 'column' : 'columns'} made no clear difference. `}
        This is what the model used, estimated from many mixed rows. It does not show what causes
        the result in real life.
      </p>
    </>
  );
}
