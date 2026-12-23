import { modelName } from '../../pipeline/models';
import { formatScore, metricInfo } from '../../runs/metrics';
import { validationScore } from '../../runs/records';
import { bestAttempt, useSeveral, type Attempt } from '../../training/several';

const STATUS: Record<Attempt['status'], string> = {
  waiting: 'waiting',
  running: 'training…',
  succeeded: 'done',
  failed: 'failed',
  cancelled: 'stopped',
  interrupted: 'stopped',
};

/** The models of a "try several" list: which are done, which one leads, and what is still to come. */
export function SeveralProgress() {
  const { running, attempts } = useSeveral();
  if (attempts.length === 0) return null;
  const done = attempts.filter((a) => a.status !== 'waiting' && a.status !== 'running').length;
  const best = bestAttempt(attempts);
  const metric = best?.run?.primaryMetric;
  return (
    <section className="card stack" aria-label="Several models">
      <h2>
        {running
          ? `Trying several models: ${done} of ${attempts.length} done`
          : 'The models you tried'}
      </h2>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Models tried">
        <table className="data-table">
          <thead>
            <tr>
              <th>Model</th>
              <th>Status</th>
              <th>{metric ? metricInfo(metric).label : 'Score'} on new rows</th>
            </tr>
          </thead>
          <tbody>
            {attempts.map((a) => (
              <tr key={a.model.algorithm}>
                <td>
                  {modelName(a.model.algorithm)}
                  {a === best && <span className="tag good">best</span>}
                </td>
                <td className="muted">
                  {a.status === 'waiting' && !running ? 'not trained' : STATUS[a.status]}
                  {a.note && <span className="small block">{a.note}</span>}
                </td>
                <td className="strong">{a.run ? formatScore(validationScore(a.run)) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!running && best && (
        <p className="muted">
          {modelName(best.model.algorithm)} scored best on validation rows. Press Next to compare
          the runs. When many models are tried, the best score is partly luck, so the final test
          gives the honest one.
        </p>
      )}
    </section>
  );
}
