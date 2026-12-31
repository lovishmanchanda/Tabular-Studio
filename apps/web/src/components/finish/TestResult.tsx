import type { TestOpening } from '../../finish/finalTest';
import { formatScore, metricInfo } from '../../runs/metrics';
import { scoresInUse, type RunRecord } from '../../runs/records';
import { count, day } from '../ui';

/** The scores of a tested run beside its validation scores, and how far the main one could move. */
export function TestScores({ run }: { run: RunRecord }) {
  const validation = scoresInUse(run);
  const info = metricInfo(run.primaryMetric);
  const rounds = run.metrics.folds?.length ?? 0;
  return (
    <>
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
              <th>{rounds > 0 ? 'Before the test' : 'Validation'}</th>
              <th>Test</th>
            </tr>
          </thead>
          <tbody>
            {Object.keys(validation).map((n) => (
              <tr key={n} className={n === run.primaryMetric ? 'chosen' : ''}>
                <td>
                  {metricInfo(n).label}
                  {n === run.primaryMetric && <span className="tag">main</span>}
                </td>
                <td>{formatScore(validation[n])}</td>
                <td className="strong">{formatScore(run.metrics.test?.[n])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rounds > 0 && (
        <p className="muted small">
          Before the test: the average of {rounds} rounds on the training rows.
          {run.cutoff && ' The scores that the cut-off changes are from the validation rows.'}
        </p>
      )}
      {run.testInterval && (
        <p className="muted">
          With {count(run.testRows ?? 0)} test rows, the {info.label} could plausibly be anywhere
          from <strong>{formatScore(run.testInterval[0])}</strong> to{' '}
          <strong>{formatScore(run.testInterval[1])}</strong>.{' '}
          {(run.testRows ?? 0) < 500
            ? 'A small test set gives a wide range; that is not a flaw in the model.'
            : 'That is how far the score could move if the test rows were drawn again.'}
        </p>
      )}
    </>
  );
}

/** When the test rows were opened, for which run, and why. */
export function TestLog({ openings }: { openings: TestOpening[] }) {
  return (
    <ul className="log">
      {openings.map((o) => (
        <li key={`${o.run}-${o.at}`}>
          {day(o.at)}, <strong>{o.run}</strong>: {o.why}
        </li>
      ))}
    </ul>
  );
}
