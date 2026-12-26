import type { AnswerExplanation, ExplainAbout } from '@tabular-studio/engine-client';
import { useEffect, useState } from 'react';
import { ensureModel } from '../../finish/model';
import { findRun } from '../../runs/store';
import { getEngine } from '../../state/engine';
import { Notice } from '../ui';
import { AnswerPushes } from './Explained';

/** Which columns pushed the model's answer for one row up or down, and how far. */
export function WhyThisAnswer({ runId, about }: { runId: string; about: ExplainAbout }) {
  const [found, setFound] = useState<AnswerExplanation | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    // Looked up here, so that editing the run (its name, its cut-off) does not ask again.
    const run = findRun(runId);
    if (!run) return;
    let live = true;
    setFound(null);
    setProblem(null);
    ensureModel(run)
      .then(() => getEngine().explainAnswer(runId, about))
      .then((result) => live && setFound(result))
      .catch(
        (e: unknown) =>
          live && setProblem(e instanceof Error ? e.message : 'The answer could not be explained.'),
      );
    return () => {
      live = false;
    };
  }, [runId, about]);

  if (problem) return <Notice kind="error">{problem}</Notice>;
  if (!found)
    return (
      <p className="muted" role="status">
        Working out why…
      </p>
    );
  return (
    <div className="why stack" aria-live="polite">
      <AnswerPushes found={found} />
    </div>
  );
}
