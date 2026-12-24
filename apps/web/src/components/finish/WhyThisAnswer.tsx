import type { AnswerExplanation, ExplainAbout } from '@tabular-studio/engine-client';
import { useEffect, useState } from 'react';
import { ensureModel } from '../../finish/model';
import { describeWhy } from '../../finish/why';
import type { RunRecord } from '../../runs/records';
import { getEngine } from '../../state/engine';
import { Bars } from '../train/Bars';
import { Notice } from '../ui';

/** Which columns pushed the model's answer for one row up or down, and how far. */
export function WhyThisAnswer({ run, about }: { run: RunRecord; about: ExplainAbout }) {
  const [found, setFound] = useState<AnswerExplanation | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setFound(null);
    setProblem(null);
    ensureModel(run)
      .then(() => getEngine().explainAnswer(run.runId, about))
      .then((result) => live && setFound(result))
      .catch(
        (e: unknown) =>
          live && setProblem(e instanceof Error ? e.message : 'The answer could not be explained.'),
      );
    return () => {
      live = false;
    };
  }, [run, about]);

  if (problem) return <Notice kind="error">{problem}</Notice>;
  if (!found)
    return (
      <p className="muted" role="status">
        Working out why…
      </p>
    );
  const { text, items, rest, format } = describeWhy(found);
  return (
    <div className="why stack" aria-live="polite">
      <p>
        {text} The bars show how each column moved it from one to the other: to the right is up, to
        the left is down.
      </p>
      <Bars label="How far each column pushed the answer" signed format={format} items={items} />
      <p className="muted small">
        {rest > 0 &&
          `${rest} other ${rest === 1 ? 'column' : 'columns'} made no clear difference. `}
        This is what the model used, estimated from many mixed rows. It does not show what causes
        the result in real life.
      </p>
    </div>
  );
}
