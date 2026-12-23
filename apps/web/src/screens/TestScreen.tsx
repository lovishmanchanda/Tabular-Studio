import { modelName } from '../pipeline/models';
import { useState } from 'react';
import { Notice, count } from '../components/ui';
import { useCandidate } from '../finish/candidate';
import { FIRST_REASON, otherTestedRuns, runFinalTest, testWasUsed } from '../finish/finalTest';
import { useFinish } from '../finish/model';
import { formatScore, isBetter, metricInfo } from '../runs/metrics';
import { useRuns } from '../runs/store';
import { useProject } from '../state/project';

/** How the test score compares with the validation score, in one plain sentence. */
export function gapSentence(
  metric: string,
  validation: number | null | undefined,
  test: number | null | undefined,
): string {
  if (typeof validation !== 'number' || typeof test !== 'number') return '';
  const worse = isBetter(validation, test, metric);
  const same = Math.abs(test - validation) / Math.max(Math.abs(validation), 1e-12) < 0.02;
  if (same)
    return 'The test score is very close to the validation score. The model holds up on new rows.';
  if (!worse)
    return 'The test score is better than the validation score. That happens by chance, most of all on a small test set; do not expect it to repeat.';
  const gap = Math.abs(test - validation) / Math.max(Math.abs(validation), 1e-12);
  return gap > 0.1
    ? 'The test score is clearly worse than the validation score. Expect new data to score nearer the test score.'
    : 'The test score is a little worse than the validation score. That is normal: the model was chosen because it did well on the validation rows.';
}

function UnlockForm({
  busy,
  warning,
  button,
  onGo,
  onCancel,
}: {
  busy: boolean;
  warning: string;
  button: string;
  onGo: (reason: string) => void;
  onCancel?: () => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <div className="stack">
      <Notice kind="warn">{warning}</Notice>
      <label className="field">
        <span className="field-label">Reason</span>
        <textarea
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="For example: the file was corrected and the model trained again"
        />
      </label>
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={busy || reason.trim().length < 5}
          onClick={() => onGo(reason)}
        >
          {busy ? 'Working…' : button}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

export function TestScreen() {
  const run = useCandidate();
  const goal = useProject((s) => s.goal);
  const preparing = useFinish((s) => s.preparing);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const runs = useRuns((r) => r.runs);

  if (goal === 'groups')
    return (
      <Notice kind="info">Grouping rows has no test set. It arrives in a later version.</Notice>
    );
  if (!run) return <Notice kind="info">Choose a run on the Compare screen first.</Notice>;

  const used = testWasUsed(run);
  // Every time the test rows were opened in this project, whichever run it was for
  const openings = runs
    .flatMap((r) => r.testAccess.map((a) => ({ ...a, run: r.label })))
    .sort((x, y) => x.at.localeCompare(y.at));
  const others = otherTestedRuns(run, runs);
  const info = metricInfo(run.primaryMetric);
  const go = async (why?: string): Promise<void> => {
    setBusy(true);
    setProblem(null);
    try {
      await runFinalTest(run, why);
      setUnlocking(false);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'The test could not be run.');
    } finally {
      setBusy(false);
    }
  };

  const names = Object.keys(run.metrics.validation ?? {});
  return (
    <div className="stack">
      {!used && (
        <section className="card stack" aria-label="Before you run the test">
          <h2>One honest score</h2>
          <p>
            The test rows have been kept apart since the split. No model was trained on them, and no
            setting was chosen by looking at them. Scoring the model on them now gives the best
            guess of how it will do on new data.
          </p>
          <p>
            <strong>Do this once.</strong> If you look at the test score and then change the model
            to improve it, the test rows become part of how you chose, and the score stops being an
            honest guide. The app keeps a log of every time they are opened.
          </p>
          <p className="muted">
            You are about to test <strong>{run.label}</strong> ({modelName(run.algorithm)}
            ), which scored {formatScore(run.metrics.validation?.[run.primaryMetric])} {info.label}{' '}
            on validation rows.
          </p>
          {others.length === 0 ? (
            <div className="row">
              <button
                type="button"
                className="primary"
                data-guide-for="test"
                disabled={busy}
                onClick={() => void go()}
              >
                {busy ? 'Working…' : 'Run the final test'}
              </button>
            </div>
          ) : (
            <UnlockForm
              busy={busy}
              warning={`The test rows were already opened for ${others.map((r) => r.label).join(', ')}. Choosing between models by their test scores uses the test rows to choose, and the score stops being honest. If you need to test this one too, say why; it is saved with the run.`}
              button="Unlock and test"
              onGo={(why) => void go(why)}
            />
          )}
          {preparing === run.runId && (
            <p className="muted" role="status">
              Training the model again from its saved settings first…
            </p>
          )}
        </section>
      )}

      {problem && <Notice kind="error">{problem}</Notice>}

      {used && run.metrics.test && (
        <section className="card stack" aria-label="Test result">
          <h2>Result on the test rows</h2>
          <p>
            {gapSentence(
              run.primaryMetric,
              run.metrics.validation?.[run.primaryMetric],
              run.metrics.test[run.primaryMetric],
            )}
          </p>
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Scores on validation and test rows"
          >
            <table className="data-table compare-scores">
              <thead>
                <tr>
                  <th>Score</th>
                  <th>Validation</th>
                  <th>Test</th>
                </tr>
              </thead>
              <tbody>
                {names.map((n) => (
                  <tr key={n} className={n === run.primaryMetric ? 'chosen' : ''}>
                    <td>
                      {metricInfo(n).label}
                      {n === run.primaryMetric && <span className="tag">main</span>}
                    </td>
                    <td>{formatScore(run.metrics.validation?.[n])}</td>
                    <td className="strong">{formatScore(run.metrics.test?.[n])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {run.testInterval && (
            <p className="muted">
              With {count(run.testRows ?? 0)} test rows, the {info.label} could plausibly be
              anywhere from <strong>{formatScore(run.testInterval[0])}</strong> to{' '}
              <strong>{formatScore(run.testInterval[1])}</strong>.{' '}
              {(run.testRows ?? 0) < 500
                ? 'A small test set gives a wide range; that is not a flaw in the model.'
                : 'That is how far the score could move if the test rows were drawn again.'}
            </p>
          )}
        </section>
      )}

      {(used || openings.length > 0) && (
        <section className="card stack" aria-label="Test log">
          <h2>Who opened the test rows</h2>
          <ul className="log">
            {openings.map((a) => (
              <li key={`${a.run}-${a.at}`}>
                <span className="mono small">{new Date(a.at).toLocaleString('en-GB')}</span>{' '}
                <strong>{a.run}</strong>:{' '}
                {a.reason === FIRST_REASON ? 'first final test.' : `unlocked again: “${a.reason}”`}
              </li>
            ))}
          </ul>
          {!used ? null : !unlocking ? (
            <div className="row">
              <button type="button" onClick={() => setUnlocking(true)}>
                Unlock the test rows again…
              </button>
            </div>
          ) : (
            <UnlockForm
              busy={busy}
              warning="Testing again, or after changing anything, makes the score less trustworthy. Write why you need to; it is saved with the run."
              button="Unlock and test again"
              onGo={(why) => void go(why)}
              onCancel={() => setUnlocking(false)}
            />
          )}
        </section>
      )}
    </div>
  );
}
