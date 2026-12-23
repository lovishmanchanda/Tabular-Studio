import { nodeSpec } from '@tabular-studio/registry';
import type { NodeType } from '@tabular-studio/rules';
import { useEffect, useRef, useState } from 'react';
import { Bars } from '../components/train/Bars';
import { CurveChart } from '../components/train/CurveChart';
import { NetworkView } from '../components/train/NetworkView';
import { SeveralProgress } from '../components/train/SeveralProgress';
import { TreeView } from '../components/train/TreeView';
import { Notice } from '../components/ui';
import { buildTrainingPipeline } from '../pipeline/build';
import { modelInfo, modelName } from '../pipeline/models';
import { formatScore, metricInfo } from '../runs/metrics';
import { loadEvents, useRuns } from '../runs/store';
import { useProject } from '../state/project';
import { useCurrentHashes } from '../state/run';
import { findDuplicate, preflight, startTraining } from '../training/run';
import { clearSeveral, stopAll, useSeveral } from '../training/several';
import {
  seek,
  setPacing,
  showStoredRun,
  stepForward,
  useTraining,
  type Pacing,
} from '../training/store';
import type { SampleRows, VisualState } from '../training/events';
import type { RunRecord } from '../runs/records';

const PACING: [Pacing, string][] = [
  ['live', 'Live'],
  ['slow', 'Slow'],
  ['step', 'Step'],
];

const cell = (v: string | number | boolean | null): string =>
  v === null ? '' : typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : String(v);

/** The first rows after one step, with the columns that step added marked. */
function RowsTable({
  name,
  sample,
  before,
}: {
  name: string;
  sample: SampleRows;
  before: string[] | null;
}) {
  const fresh = new Set(before ? sample.columns.filter((c) => !before.includes(c)) : []);
  return (
    <div className="sample-rows">
      <p className="muted small">
        The first {sample.rows.length} of {sample.totalRows.toLocaleString('en-GB')}{' '}
        {sample.partition === 'train' ? 'training ' : ''}rows after “{name}”
        {sample.totalColumns > sample.columns.length
          ? `, showing ${sample.columns.length} of ${sample.totalColumns} columns`
          : ''}
        .{fresh.size > 0 ? ' Columns this step added are marked.' : ''}
      </p>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="First rows after a step">
        <table className="data-table">
          <thead>
            <tr>
              {sample.columns.map((c) => (
                <th key={c} scope="col" className={fresh.has(c) ? 'added' : ''}>
                  {c}
                  {fresh.has(c) && <span className="sr-only"> (added by this step)</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sample.rows.map((row, i) => (
              <tr key={i}>
                {row.map((v, j) => (
                  <td key={j} className="mono">
                    {cell(v)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Strip({ visual }: { visual: VisualState }) {
  const project = useProject();
  const [open, setOpen] = useState<string | null>(null);
  const types = new Map(buildTrainingPipeline(project).pipeline.nodes.map((n) => [n.id, n.type]));
  if (visual.nodes.length === 0) return null;
  const label = (id: string, known: string): string => {
    const type = (known || types.get(id) || '') as NodeType;
    return type ? nodeSpec(type).label : id;
  };
  const withRows = visual.nodes.filter((n) => visual.samples[n.id]);
  const shown = open && visual.samples[open] ? open : null;
  const previous = shown ? withRows[withRows.findIndex((n) => n.id === shown) - 1] : undefined;
  return (
    <div className="stack">
      <ol className="strip" aria-label="Steps of this run">
        {visual.nodes.map((n) => {
          const name = label(n.id, n.type);
          const inner = (
            <>
              <span className="strip-name">{name}</span>
              <span className="small muted">
                {n.status === 'cached'
                  ? 'reused'
                  : n.status === 'running'
                    ? 'working…'
                    : n.status === 'failed'
                      ? 'stopped'
                      : n.status === 'done'
                        ? `${Math.round(n.durationMs ?? 0)} ms`
                        : 'waiting'}
              </span>
            </>
          );
          return (
            <li key={n.id} className={`strip-node ${n.status}${shown === n.id ? ' open' : ''}`}>
              {visual.samples[n.id] ? (
                <button
                  type="button"
                  className="strip-button"
                  aria-expanded={shown === n.id}
                  title="Show the first rows after this step"
                  onClick={() => setOpen(shown === n.id ? null : n.id)}
                >
                  {inner}
                </button>
              ) : (
                inner
              )}
            </li>
          );
        })}
      </ol>
      {shown && visual.samples[shown] && (
        <RowsTable
          name={label(shown, visual.nodes.find((n) => n.id === shown)?.type ?? '')}
          sample={visual.samples[shown]}
          before={previous ? (visual.samples[previous.id]?.columns ?? null) : null}
        />
      )}
      {withRows.length > 0 && !shown && (
        <p className="muted small">Click a step to see the first rows after it.</p>
      )}
    </div>
  );
}

function Picture({ visual }: { visual: VisualState }) {
  const algorithm = visual.algorithm;
  const curve = (
    <CurveChart
      curve={visual.curve}
      total={visual.total}
      kind={visual.curveKind}
      label={visual.curveLabel}
    />
  );
  if (algorithm === 'mlp')
    return (
      <div className="train-grid">
        {visual.structure ? (
          <NetworkView
            structure={visual.structure}
            weights={visual.weights?.layers ?? null}
            epoch={visual.weights?.epoch ?? null}
          />
        ) : (
          <p className="muted">The network appears when training starts.</p>
        )}
        {curve}
      </div>
    );
  if (algorithm === 'random_forest') {
    const first = visual.trees[0] ?? [];
    return (
      <div className="train-grid">
        <div>
          <progress
            className="wide"
            max={visual.total ?? 1}
            value={visual.curve.at(-1)?.x ?? 0}
            aria-label="Trees grown"
          />
          <p className="muted small">
            {visual.curve.at(-1)?.x ?? 0} of {visual.total ?? '…'} trees grown
          </p>
          {curve}
        </div>
        <div>
          <h2 className="h-sub">The first tree</h2>
          <div className="scroll-x" tabIndex={0} role="region" aria-label="The tree, scrollable">
            <TreeView nodes={first} summary={visual.treeSummary[0]} />
          </div>
          {visual.importances && (
            <>
              <h2 className="h-sub">Which columns it relies on</h2>
              <Bars items={visual.importances} signed={false} label="Column importance" />
            </>
          )}
        </div>
      </div>
    );
  }
  if (algorithm === 'decision_tree') {
    const first = visual.trees[0] ?? [];
    return (
      <div className="train-grid">
        <div>
          <h2 className="h-sub">The tree</h2>
          <div className="scroll-x" tabIndex={0} role="region" aria-label="The tree, scrollable">
            <TreeView nodes={first} summary={visual.treeSummary[0]} />
          </div>
        </div>
        {visual.importances && (
          <div>
            <h2 className="h-sub">Which columns it relies on</h2>
            <Bars items={visual.importances} signed={false} label="Column importance" />
          </div>
        )}
      </div>
    );
  }
  if (algorithm && modelInfo(algorithm)?.watch === null)
    return (
      <p className="muted">
        This model trains in one step, so there is nothing to watch. Its scores appear when it
        finishes, and the Explain screen shows what it relies on.
      </p>
    );
  if (algorithm === 'gradient_boosting')
    return (
      <div className="train-grid">
        {curve}
        {visual.importances && (
          <div>
            <h2 className="h-sub">Which columns it relies on</h2>
            <Bars items={visual.importances} signed={false} label="Column importance" />
          </div>
        )}
      </div>
    );
  return (
    <div className="train-grid">
      <div>
        {visual.fitProgress && (
          <p className="muted">
            Solver used {visual.fitProgress.iter} of up to {visual.fitProgress.totalIter} steps
            {visual.fitProgress.converged === false
              ? ' and had not fully settled. Allow more steps in the settings.'
              : ' and settled.'}
          </p>
        )}
        {visual.coefficients ? (
          <>
            <h2 className="h-sub">How much each column pushes the prediction</h2>
            <Bars
              items={visual.coefficients.coefficients}
              signed
              animate={visual.coefficients.source === 'replay'}
              label="Column weights"
            />
            <p className="muted small">
              {visual.coefficients.source === 'replay' ? (
                <span className="replay-tag">
                  replay: this model is solved in one step, so the bars grow from zero for the
                  picture
                </span>
              ) : (
                <span className="live-tag">live</span>
              )}
            </p>
          </>
        ) : (
          <p className="muted">The weights appear when training ends.</p>
        )}
      </div>
    </div>
  );
}

function Scores({ record, metric }: { record: RunRecord; metric: string }) {
  const names = [
    metric,
    ...Object.keys(record.metrics.validation ?? {}).filter((n) => n !== metric),
  ];
  return (
    <table className="data-table scores">
      <thead>
        <tr>
          <th>Measure</th>
          <th>On rows it learned from</th>
          <th>On new rows (validation)</th>
        </tr>
      </thead>
      <tbody>
        {names.map((n) => (
          <tr key={n} className={n === metric ? 'primary-row' : ''}>
            <td title={metricInfo(n).meaning}>
              {metricInfo(n).label}
              {n === metric && <span className="tag">main</span>}
            </td>
            <td>{formatScore(record.metrics.train?.[n])}</td>
            <td>{formatScore(record.metrics.validation?.[n])}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function TrainScreen() {
  const project = useProject();
  const t = useTraining();
  const several = useSeveral((s) => s.running);
  // Between two models of a list nothing trains for a moment, but the work is not over.
  const busy = t.running || several;
  const runs = useRuns((s) => s.runs);
  const hashes = useCurrentHashes((s) => s.hashes);
  const [duplicate, setDuplicate] = useState<RunRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { guard, problem } = preflight();

  useEffect(() => setDuplicate(null), [project.model]);

  // Some models fit in one piece (a support vector machine, a stacked model) and report nothing
  // until they finish, so the clock on the page keeps time while they work.
  const startedAt = useRef<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [showAllRuns, setShowAllRuns] = useState(false);
  useEffect(() => {
    if (!t.running) {
      startedAt.current = null;
      return;
    }
    startedAt.current ??= Date.now();
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [t.running]);

  if (!project.model)
    return <Notice kind="warn">Choose a model first, on the Model screen.</Notice>;
  const info = modelInfo(project.model.algorithm);
  const metric = buildTrainingPipeline(project).pipeline.task.primaryMetric;
  const record = runs.find((r) => r.runId === t.runId);
  const done = runs.filter((r) => r.status === 'succeeded');
  const outdated =
    done.length > 0 &&
    hashes['m1'] !== undefined &&
    !done.some((r) => r.modelHash === hashes['m1']);

  const start = async (force = false): Promise<void> => {
    setError(null);
    try {
      if (!force) {
        const found = await findDuplicate();
        if (found) return setDuplicate(found);
      }
      setDuplicate(null);
      clearSeveral();
      await startTraining();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The run could not start.');
    }
  };
  const replay = async (run: RunRecord): Promise<void> => {
    const events = await loadEvents(run.runId);
    if (events.length === 0) return setError('This run has no stored events to replay.');
    showStoredRun(run.runId, events);
  };

  const clock = startedAt.current === null ? 0 : (now - startedAt.current) / 1000;
  const elapsedSeconds = Math.max(t.visual.elapsedMs / 1000, clock);
  const elapsed = elapsedSeconds.toFixed(1);
  const quiet = t.running && clock > 15 && clock - t.visual.elapsedMs / 1000 > 10;
  const total = t.events.length;
  const finished = !busy && t.runId !== null;
  const training = record ? modelName(record.algorithm) : (info?.name ?? '');

  return (
    <div className="stack">
      <div className="train-controls card">
        <div className="row">
          {busy ? (
            <button type="button" className="primary danger" onClick={() => void stopAll()}>
              Stop
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={problem !== null}
              onClick={() => void start()}
            >
              {done.length > 0 ? 'Train again' : 'Start training'}
            </button>
          )}
          <span className="muted" role="status" aria-live="polite">
            {t.running
              ? `Training ${training}… ${elapsed} s`
              : several
                ? 'Getting the next model ready…'
                : t.replay
                  ? 'Replaying a finished run'
                  : t.outcome?.status === 'succeeded'
                    ? `Finished in ${(t.outcome.durationMs / 1000).toFixed(1)} s`
                    : t.outcome?.status === 'cancelled'
                      ? 'Stopped'
                      : t.outcome?.status === 'failed'
                        ? 'The run stopped with a problem'
                        : `Ready to train ${info?.name ?? 'the model'}`}
          </span>
        </div>
        {quiet && (
          <p className="muted small">
            This model does one long calculation that cannot report its progress, so nothing moves
            below. The clock above shows it is still working; Stop ends it when it can.
          </p>
        )}
        <div className="row wrap">
          <span className="field-label">Speed</span>
          <div className="seg" role="group" aria-label="Speed">
            {PACING.map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={t.pacing === id}
                className={t.pacing === id ? 'on' : ''}
                onClick={() => setPacing(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {t.pacing === 'step' && (
            <>
              <button
                type="button"
                onClick={() => stepForward('event')}
                disabled={t.cursor >= total}
              >
                Next event
              </button>
              <button
                type="button"
                onClick={() => stepForward('epoch')}
                disabled={t.cursor >= total}
              >
                Next epoch
              </button>
            </>
          )}
          <label className="row small">
            <span className="field-label">Detail</span>
            <select
              value={t.viz}
              disabled={busy}
              onChange={(e) =>
                useTraining.setState({ viz: e.target.value as 'off' | 'light' | 'full' })
              }
            >
              <option value="full">Everything</option>
              <option value="light">Light</option>
              <option value="off">Basics only</option>
            </select>
          </label>
        </div>
        {(t.replay || t.pacing === 'step') && total > 0 && (
          <label className="row small">
            <span className="field-label">Position</span>
            <input
              type="range"
              min={0}
              max={total}
              value={t.cursor}
              onChange={(e) => seek(Number(e.target.value))}
              aria-label="Position in the run"
              style={{ flex: 1 }}
            />
            <span className="mono">
              {t.cursor}/{total}
            </span>
          </label>
        )}
      </div>

      {guard.warning && <Notice kind="warn">{guard.warning}</Notice>}
      {problem && <Notice kind="error">{problem}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {outdated && !busy && (
        <Notice kind="info">
          The model or the steps before it changed since your last run, so that result is out of
          date.
        </Notice>
      )}
      {duplicate && (
        <Notice kind="info">
          You already trained exactly this setup (“{duplicate.label}”,{' '}
          {metricInfo(duplicate.primaryMetric).label}{' '}
          {formatScore(duplicate.metrics.validation?.[duplicate.primaryMetric])} on new rows). Same
          data, same settings, same seed: the answer would be identical.{' '}
          <button
            type="button"
            onClick={() => void replay(duplicate).then(() => setDuplicate(null))}
          >
            Show that result
          </button>{' '}
          <button type="button" onClick={() => void start(true)}>
            Train again anyway
          </button>
        </Notice>
      )}

      <SeveralProgress />

      <Strip visual={t.visual} />
      {t.runId ? (
        <Picture visual={t.visual} />
      ) : (
        <div className="card muted">
          <p>
            Press <strong>Start training</strong>. You will see the steps run, the model learn, and
            a score on rows it did not learn from.{' '}
            {info?.watch ? `With ${info.name} you will see: ${info.watch.toLowerCase()}` : ''}
          </p>
        </div>
      )}

      {t.visual.earlyStop && (
        <Notice kind="info">
          Stopped early at epoch {t.visual.earlyStop.epoch}: the best epoch was{' '}
          {t.visual.earlyStop.bestEpoch}, and the model went back to it.
        </Notice>
      )}
      {t.visual.status === 'failed' && t.visual.error && (
        <Notice kind="error">
          <strong>{t.visual.error.message}</strong> {t.visual.error.hint}{' '}
          <span className="mono small">{t.visual.error.code}</span>
        </Notice>
      )}
      {t.visual.status === 'cancelled' && (
        <Notice kind="warn">
          You stopped this run. The earlier steps are kept, so the next run starts quickly.
        </Notice>
      )}

      {finished && record?.status === 'succeeded' && !t.replay && (
        <section className="card stack">
          <h2>Result of {record.label}</h2>
          <Scores record={record} metric={metric} />
          <p className="muted small">
            The left column is a check on rows the model has already seen, so it flatters the model.
            The right column uses rows it has never seen, and is the one to trust. The test rows are
            untouched.
          </p>
          {record.timings && <p className="muted small">{record.durationMs} ms in total.</p>}
        </section>
      )}

      {runs.length > 0 && (
        <section>
          <h2>Earlier runs</h2>
          <ul className="plain">
            {[...runs]
              .reverse()
              .slice(0, showAllRuns ? undefined : 6)
              .map((r) => (
                <li key={r.runId} className="row">
                  <strong>{r.label}</strong>
                  <span className="muted">
                    {r.status === 'succeeded'
                      ? `${metricInfo(r.primaryMetric).label} ${formatScore(r.metrics.validation?.[r.primaryMetric])}`
                      : r.status}
                  </span>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => void replay(r)}
                    disabled={busy}
                  >
                    Replay
                  </button>
                </li>
              ))}
          </ul>
          {runs.length > 6 && (
            <button type="button" className="quiet" onClick={() => setShowAllRuns((v) => !v)}>
              {showAllRuns ? 'Show fewer runs' : `Show all ${runs.length} runs`}
            </button>
          )}
        </section>
      )}
    </div>
  );
}
