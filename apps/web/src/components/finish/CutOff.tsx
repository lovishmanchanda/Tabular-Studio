import type { CutoffRows, Explanation } from '@tabular-studio/engine-client';
import { type ReactNode, useMemo, useState } from 'react';
import {
  type Calls,
  type SliderRange,
  cheapest,
  costOf,
  counter,
  cutoffRule,
  explanationAt,
  scoresAt,
  sliderRange,
} from '../../finish/cutoff';
import { chooseCutoff, testWasUsed } from '../../finish/finalTest';
import { useFinish } from '../../finish/model';
import { formatScore } from '../../runs/metrics';
import type { RunRecord } from '../../runs/records';
import { Field, Notice, count as grouped } from '../ui';
import { UnlockForm } from './UnlockForm';

interface Tried {
  rows: CutoffRows;
  /** The cut-off the run answers at: the one saved with it, or the model's own. */
  inUse: number;
  /** Where the slider is. It is saved with the run only when the user says so. */
  value: number;
  move: (value: number) => void;
  count: (cutoff: number) => Calls;
}

/**
 * The cut-off being tried for a run, and the explanation as it looks there. At the model's own
 * cut-off that is the engine's explanation itself.
 */
export function useCutoff(
  run: RunRecord | undefined,
  explanation: Explanation | null,
): { tried: Tried | null; view: Explanation | null } {
  const [moved, setMoved] = useState<{ runId: string; value: number } | null>(null);
  const rows = explanation?.cutoff;
  const count = useMemo(() => (rows ? counter(rows) : null), [rows]);
  if (!run || !explanation || !rows || !count) return { tried: null, view: explanation };
  const inUse = run.cutoff?.value ?? rows.own;
  const value = moved?.runId === run.runId ? moved.value : inUse;
  const move = (to: number): void => setMoved({ runId: run.runId, value: to });
  return {
    tried: { rows, inUse, value, move, count },
    view: value === rows.own ? explanation : explanationAt(explanation, count(value)),
  };
}

/** Suggests a cut-off from what each kind of mistake costs. */
function CostOfMistakes({ rows, value, move, count, range }: Tried & { range: SliderRange }) {
  const [falseAlarm, setFalseAlarm] = useState('');
  const [missed, setMissed] = useState('');
  const costs = { falseAlarm: Number(falseAlarm), missed: Number(missed) };
  const usable = costs.falseAlarm >= 0 && costs.missed >= 0 && costs.falseAlarm + costs.missed > 0;
  const best = usable && falseAlarm && missed ? cheapest(rows, range, count, costs) : null;
  const total = (cutoff: number): string =>
    costOf(count(cutoff), costs).toLocaleString('en-GB', { maximumFractionDigits: 2 });
  return (
    <details className="more">
      <summary>Suggest one from what mistakes cost</summary>
      <div className="stack">
        <div className="whatif">
          <Field label="One false alarm costs">
            <input
              type="number"
              min={0}
              step="any"
              value={falseAlarm}
              onChange={(e) => setFalseAlarm(e.target.value)}
              placeholder="for example 1"
            />
          </Field>
          <Field label="One missed row costs">
            <input
              type="number"
              min={0}
              step="any"
              value={missed}
              onChange={(e) => setMissed(e.target.value)}
              placeholder="for example 5"
            />
          </Field>
        </div>
        {best !== null && (
          <div className="row wrap" aria-live="polite">
            <span>
              A cut-off of <strong>{best}</strong> costs least on these rows: {total(best)}, against{' '}
              {total(value)} where the slider is.
            </span>
            <button type="button" disabled={best === value} onClick={() => move(best)}>
              Move it there
            </button>
          </div>
        )}
      </div>
    </details>
  );
}

/**
 * The slider for the cut-off of a two-class model, and the button that keeps it with the run. What
 * is inside it (the matrix) goes right under the figures, so both can be watched while it moves.
 */
export function CutOff({
  run,
  tried,
  children,
}: {
  run: RunRecord;
  tried: Tried;
  children: ReactNode;
}) {
  const { rows, inUse, value, move, count } = tried;
  const testing = useFinish((s) => s.testing);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const range = useMemo(() => sliderRange(rows), [rows]);
  const calls = count(value);
  const scores = scoresAt(calls);

  const use = async (reason?: string): Promise<void> => {
    setBusy(true);
    setProblem(null);
    try {
      const { kind, own, positive } = rows;
      await chooseCutoff(run, value === own ? null : { value, kind, positive, scores }, reason);
      setAsking(false);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'The cut-off could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack" role="group" aria-label="Cut-off">
      <Field
        label={`Cut-off (${rows.kind}): ${value.toFixed(range.digits)}`}
        hint={`A row is called “${rows.positive}” when its ${rows.kind} is above this. Lower it to miss fewer, raise it for fewer false alarms.${rows.kind === 'score' ? ' This model gives a score on its own scale, not a probability.' : ''}`}
      >
        <input
          type="range"
          min={range.min}
          max={range.max}
          step={range.step}
          value={value}
          onChange={(e) => move(Number(e.target.value))}
          aria-valuetext={`${value}: ${calls.falseAlarms} false alarms, ${calls.missed} missed`}
        />
      </Field>
      <dl className="figures">
        {[
          ['False alarms', grouped(calls.falseAlarms)],
          ['Missed', grouped(calls.missed)],
          ['Precision', formatScore(scores['precision'])],
          ['Recall', formatScore(scores['recall'])],
          ['F1', formatScore(scores['f1'])],
        ].map(([name, figure]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{figure}</dd>
          </div>
        ))}
      </dl>
      {children}
      <CostOfMistakes {...tried} range={range} />
      <p className="muted small">
        {run.cutoff
          ? `In use: ${cutoffRule(run.cutoff)}. The final test, new predictions and every export follow it.`
          : `In use: the model’s own cut-off, ${rows.own}.`}
      </p>
      {problem && <Notice kind="error">{problem}</Notice>}
      {asking && value !== inUse ? (
        <UnlockForm
          busy={busy || testing}
          warning="The test rows were already opened for this run. Another cut-off means scoring them again, which makes the test score less trustworthy. Write why you need to; it is saved with the run."
          button="Unlock and test again"
          onGo={(why) => void use(why)}
          onCancel={() => setAsking(false)}
        />
      ) : (
        <div className="row wrap">
          <button
            type="button"
            className="primary"
            disabled={busy || testing || value === inUse}
            onClick={() => (testWasUsed(run) ? setAsking(true) : void use())}
          >
            Use this cut-off
          </button>
          <button type="button" disabled={value === rows.own} onClick={() => move(rows.own)}>
            Back to the model’s own
          </button>
          {testing && !busy && (
            <span className="muted small" role="status">
              The final test is running. You can change the cut-off when it is done.
            </span>
          )}
        </div>
      )}
    </div>
  );
}
