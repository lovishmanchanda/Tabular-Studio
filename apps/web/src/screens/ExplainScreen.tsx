import type { ExplainAbout, Explanation, PredictRowResult } from '@tabular-studio/engine-client';
import { Fragment, useEffect, useState } from 'react';
import { ExplainGraphs } from '../components/ExplainGraphs';
import { ConfusionMatrix } from '../components/finish/ConfusionMatrix';
import { CutOff, useCutoff } from '../components/finish/CutOff';
import { Scatter } from '../components/finish/Scatter';
import { WhyThisAnswer } from '../components/finish/WhyThisAnswer';
import { Bars } from '../components/train/Bars';
import { Notice, count, percent, readable } from '../components/ui';
import { useCandidate } from '../finish/candidate';
import { cutoffRule } from '../finish/cutoff';
import { ensureModel, useFinish } from '../finish/model';
import { formatScore } from '../runs/metrics';
import type { RunRecord } from '../runs/records';
import { getEngine } from '../state/engine';
import { useProject } from '../state/project';

/** Explanations are kept for this visit, so coming back to the screen is instant. */
const explanations = new Map<string, Explanation>();

function WhatIf({ run }: { run: RunRecord }) {
  const cutoff = run.cutoff?.value;
  const project = useProject();
  const profile = project.dataset?.profile;
  const columns = (profile?.columns ?? []).filter(
    (c) =>
      (project.roles[c.name] ?? 'feature') === 'feature' &&
      !project.tidy.dropColumns.includes(c.name),
  );
  const start = (): Record<string, string> =>
    Object.fromEntries(
      columns.map((c) => [
        c.name,
        c.dtype === 'int' || c.dtype === 'float'
          ? String(Math.round((c.median ?? c.mean ?? 0) * 100) / 100)
          : (c.top?.[0]?.value ?? ''),
      ]),
    );
  const [values, setValues] = useState<Record<string, string>>(start);
  const [answer, setAnswer] = useState<PredictRowResult | null>(null);
  /** The values the answer is for. The form may have changed since. */
  const [asked, setAsked] = useState<ExplainAbout | null>(null);
  const [why, setWhy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // An answer given at another cut-off may no longer hold
  useEffect(() => setAnswer(null), [cutoff]);

  const ask = async (): Promise<void> => {
    setBusy(true);
    setProblem(null);
    setWhy(false);
    try {
      const payload = Object.fromEntries(
        columns.map((c) => {
          const v = values[c.name] ?? '';
          if (v.trim() === '') return [c.name, null];
          if (c.dtype === 'bool') return [c.name, v === 'true'];
          return [c.name, v];
        }),
      );
      await ensureModel(run);
      setAnswer(await getEngine().predictRow(run.runId, payload, cutoff));
      setAsked({ values: payload, cutoff });
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'The prediction failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card stack" aria-label="What if">
      <h2>What if…</h2>
      <p className="muted">
        Change the values and see what the model would say. Leave a box empty to say the value is
        unknown.
      </p>
      <div className="whatif">
        {columns.map((c) => (
          <label key={c.name} className="field">
            <span className="field-label">{c.name}</span>
            {c.dtype === 'category' && (c.top?.length ?? 0) > 0 ? (
              <select
                value={values[c.name] ?? ''}
                onChange={(e) => setValues({ ...values, [c.name]: e.target.value })}
              >
                {c.top?.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.value}
                  </option>
                ))}
              </select>
            ) : c.dtype === 'bool' ? (
              <select
                value={values[c.name] ?? ''}
                onChange={(e) => setValues({ ...values, [c.name]: e.target.value })}
              >
                <option value="true">yes</option>
                <option value="false">no</option>
              </select>
            ) : (
              <input
                type={c.dtype === 'int' || c.dtype === 'float' ? 'number' : 'text'}
                step="any"
                value={values[c.name] ?? ''}
                onChange={(e) => setValues({ ...values, [c.name]: e.target.value })}
              />
            )}
          </label>
        ))}
      </div>
      <div className="row wrap">
        <button type="button" className="primary" onClick={() => void ask()} disabled={busy}>
          {busy ? 'Working…' : 'Predict'}
        </button>
        <button
          type="button"
          onClick={() => {
            setValues(start());
            setAnswer(null);
          }}
        >
          Reset
        </button>
      </div>
      {problem && <Notice kind="error">{problem}</Notice>}
      {answer && (
        <div aria-live="polite">
          <div className="answer">{readable(answer.prediction)}</div>
          {Object.keys(answer.scores).length > 0 && (
            <div className="chips">
              {Object.entries(answer.scores).map(([k, v]) => (
                <span className="chip" key={k}>
                  {k.replace('probability_', 'chance of ').replace('score_', 'score for ')}{' '}
                  {k.startsWith('probability') ? `${Math.round(v * 100)}%` : v.toFixed(2)}
                </span>
              ))}
            </div>
          )}
          {run.cutoff && <p className="muted small">At your cut-off, {cutoffRule(run.cutoff)}.</p>}
          {!why && (
            <button type="button" onClick={() => setWhy(true)}>
              Why this answer?
            </button>
          )}
        </div>
      )}
      {answer && why && asked && <WhyThisAnswer run={run} about={asked} />}
    </section>
  );
}

export function ExplainScreen() {
  const run = useCandidate();
  const preparing = useFinish((s) => s.preparing);
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [asked, setAsked] = useState<{ row: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { tried, view } = useCutoff(run, explanation);

  useEffect(() => {
    if (!run) return;
    const cached = explanations.get(run.runId);
    if (cached) {
      setExplanation(cached);
      return;
    }
    let live = true;
    setAsked(null);
    setExplanation(null);
    setProblem(null);
    void (async () => {
      try {
        await ensureModel(run);
        const result = await getEngine().explain(run.runId);
        explanations.set(run.runId, result);
        if (live) setExplanation(result);
      } catch (e) {
        if (live) setProblem(e instanceof Error ? e.message : 'The explanation could not be made.');
      }
    })();
    return () => {
      live = false;
    };
  }, [run]);

  if (!run) return <Notice kind="info">Choose a run on the Compare screen first.</Notice>;
  if (problem) return <Notice kind="error">{problem}</Notice>;
  if (!explanation || !view)
    return (
      <p className="muted" role="status">
        {preparing === run.runId
          ? 'Training the model again from its saved settings (only the newest few stay in memory)…'
          : 'Working out what the model relies on…'}
      </p>
    );

  const where =
    explanation.partition === 'validation'
      ? `${count(explanation.rows)} validation rows`
      : `${count(explanation.rows)} training rows (the split kept no validation rows)`;

  const matrix = view.confusion && (
    <ConfusionMatrix classes={view.confusion.classes} matrix={view.confusion.matrix} />
  );

  return (
    <div className="stack">
      <Notice kind="info">
        Everything here is measured on <strong>{where}</strong>: rows the model did not learn from.
        The final test rows stay sealed.
      </Notice>

      <div className="explain-grid">
        <section className="card stack" aria-label="What the model relies on">
          <h2>What the model relies on</h2>
          <p className="muted">
            Each bar shows how much the score gets worse when that column&apos;s values are
            shuffled. A column near the top matters most, and one at zero makes no difference. If
            one column dominates, ask whether it could be giving the answer away.
          </p>
          <Bars
            label="Importance of each column"
            signed={false}
            limit={12}
            items={explanation.importance.map((i) => ({
              feature: i.feature,
              value: Math.max(0, i.importance),
            }))}
          />
        </section>

        {view.confusion && (
          <section className="card stack" aria-label="Right and wrong calls">
            <h2>Right and wrong calls</h2>
            <p className="muted">
              Each row is the true class. The shaded green cell is the share called right; the other
              cells show what it was mistaken for. {percent(1 - (view.errorRate ?? 0))} of rows were
              called correctly.
            </p>
            {tried ? (
              <CutOff key={run.runId} run={run} tried={tried}>
                {matrix}
              </CutOff>
            ) : (
              matrix
            )}
            <div
              className="table-wrap"
              tabIndex={0}
              role="region"
              aria-label="Scores for each class"
            >
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Class</th>
                    <th>Rows</th>
                    <th title="Of the rows it called this class, the share that were">Precision</th>
                    <th title="Of the rows that really are this class, the share it found">
                      Recall
                    </th>
                    <th>F1</th>
                  </tr>
                </thead>
                <tbody>
                  {view.confusion.perClass.map((c) => (
                    <tr key={c.class}>
                      <td>{c.class}</td>
                      <td>{count(c.support)}</td>
                      <td>{formatScore(c.precision)}</td>
                      <td className={c.recall < 0.2 ? 'strong' : ''}>{formatScore(c.recall)}</td>
                      <td>{formatScore(c.f1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {explanation.residuals && (
          <section className="card stack" aria-label="Predicted against actual">
            <h2>Predicted against actual</h2>
            <p className="muted">
              Points near the line are close calls. On average the answer is off by{' '}
              <strong>{readable(explanation.residuals.meanAbsoluteError)}</strong>, and for 9 rows
              in 10 by less than <strong>{readable(explanation.residuals.p90AbsoluteError)}</strong>
              .
              {Math.abs(explanation.residuals.meanError) >
                explanation.residuals.meanAbsoluteError * 0.3 &&
                ` It tends to ${explanation.residuals.meanError > 0 ? 'guess too high' : 'guess too low'} (by ${readable(Math.abs(explanation.residuals.meanError))} on average).`}
            </p>
            <Scatter
              actual={explanation.residuals.actual}
              predicted={explanation.residuals.predicted}
              label="Predicted values against actual values"
            />
          </section>
        )}
      </div>

      <ExplainGraphs explanation={view} />

      <section className="card stack" aria-label="Where it fails">
        <h2>Where it fails</h2>
        <p className="muted">
          {explanation.task === 'classification'
            ? 'The wrong calls it was most sure about.'
            : 'The rows with the biggest mistakes.'}{' '}
          Each row is shown as it is in your file, and below it as the model saw it, after filling
          and scaling.
          {view !== explanation && ' These are its answers at its own cut-off, not at yours.'}
        </p>
        {explanation.worst.length === 0 ? (
          <p className="muted">No wrong calls at all on these rows.</p>
        ) : (
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="The rows it got most wrong"
          >
            <table className="data-table">
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Actual</th>
                  <th>Predicted</th>
                  <th>{explanation.task === 'classification' ? 'Sure' : 'Off by'}</th>
                  <th>
                    <span className="sr-only">Explain</span>
                  </th>
                  <th>Main columns</th>
                </tr>
              </thead>
              <tbody>
                {explanation.worst.map((w) => (
                  <Fragment key={w.position}>
                    <tr>
                      <td>{w.fileRow ?? w.position + 1}</td>
                      <td>{readable(w.actual)}</td>
                      <td>{readable(w.predicted)}</td>
                      <td>
                        {w.error !== undefined
                          ? readable(w.error)
                          : w.confidence !== undefined
                            ? `${Math.round(w.confidence * 100)}%`
                            : ''}
                      </td>
                      <td>
                        {w.row !== undefined && (
                          <button
                            type="button"
                            aria-label={`Why row ${w.fileRow} got this answer`}
                            aria-expanded={asked?.row === w.row}
                            onClick={() =>
                              setAsked(asked?.row === w.row ? null : { row: w.row as number })
                            }
                          >
                            Why?
                          </button>
                        )}
                      </td>
                      <td>
                        {w.original && (
                          <span className="chips" aria-label="As in your file">
                            {Object.entries(w.original).map(([k, v]) => (
                              <span className="chip mono" key={k}>
                                {k} {readable(v)}
                              </span>
                            ))}
                          </span>
                        )}
                        <span className="chips muted" aria-label="As the model saw it">
                          {Object.entries(w.values).map(([k, v]) => (
                            <span className="chip mono" key={k}>
                              {k} {readable(v)}
                            </span>
                          ))}
                        </span>
                      </td>
                    </tr>
                    {asked && asked.row === w.row && (
                      <tr>
                        <td colSpan={6}>
                          <section aria-label="Why this answer">
                            <WhyThisAnswer run={run} about={asked} />
                          </section>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <WhatIf run={run} />
    </div>
  );
}
