import { useEffect, useMemo, useState } from 'react';
import type { SearchConfig, SearchSetting } from '@tabular-studio/engine-client';
import { paramSpecs } from '@tabular-studio/registry';
import { modelName } from '../pipeline/models';
import { useProject } from '../state/project';
import { useUi } from '../state/ui';
import { SLOW_SECONDS, TOO_SLOW_SECONDS } from '../training/guard';
import { useRuns } from '../runs/store';
import {
  defaultSpace,
  runSearch,
  searchSeconds,
  settingsFromSpace,
  stopSearch,
  useSearch,
} from '../training/search';
import { Notice } from './ui';

const fmt = (v: unknown): string =>
  typeof v === 'number' ? String(Number.isInteger(v) ? v : Number(v.toPrecision(4))) : String(v);

const duration = (s: number): string =>
  s < 90 ? `${Math.round(s)} seconds` : `${Math.round(s / 60)} minutes`;

/**
 * Tries many combinations of a model's settings and ranks them. Every trial is scored by
 * cross-validation on the training rows only, so the validation and test rows stay untouched.
 */
export function SettingsSearch({
  onUse,
}: {
  onUse: (settings: Record<string, number | string | boolean | null>) => void;
}) {
  const project = useProject();
  const mode = useUi((u) => u.mode);
  const { running, result, error, forModel } = useSearch();
  const runs = useRuns((s) => s.runs);
  const model = project.model;
  const task = project.goal === 'number' ? 'regression' : 'classification';
  const algorithm = model?.algorithm;
  const defaults = useMemo(
    () => (algorithm ? defaultSpace(algorithm, task) : {}),
    [algorithm, task],
  );
  const [method, setMethod] = useState<'random' | 'grid' | 'bayesian'>('random');
  const [trials, setTrials] = useState(20);
  const [folds, setFolds] = useState(3);
  const [space, setSpace] = useState<Record<string, SearchSetting>>(defaults);
  useEffect(() => setSpace(defaults), [defaults]);

  if (!model || Object.keys(defaults).length === 0 || !project.splitResult) return null;
  const specs = paramSpecs('model', model.algorithm, task);
  const rows = project.splitResult.rows['train'] ?? 0;
  const output = project.splitResult.outputProfile ?? project.splitResult.trainProfile;
  const columns = Math.max(
    1,
    (output?.columns ?? []).filter((c) => (project.roles[c.name] ?? 'feature') === 'feature')
      .length,
  );
  const config: SearchConfig = { method, nTrials: trials, folds, timeLimitSeconds: 300, space };
  const lastRun = runs.find((r) => r.algorithm === model.algorithm && r.status === 'succeeded');
  const seconds = searchSeconds(model.algorithm, rows, columns, config, {
    settings: settingsFromSpace(model.algorithm, space),
    ...(lastRun ? { lastFitSeconds: lastRun.durationMs / 1000 } : {}),
  });
  const chosen = Object.keys(space);
  const blocked = chosen.length === 0 || seconds > TOO_SLOW_SECONDS;
  const shown = result && forModel === model.algorithm ? result : null;

  const toggle = (name: string, on: boolean): void => {
    const next = { ...space };
    if (on) next[name] = defaults[name] as SearchSetting;
    else delete next[name];
    setSpace(next);
  };
  const setRange = (name: string, at: 0 | 1, value: number): void => {
    const current = space[name];
    if (!current || !Number.isFinite(value)) return;
    const range: [number, number] = [...current.range];
    range[at] = value;
    setSpace({ ...space, [name]: { ...current, range } });
  };

  return (
    <section className="card stack" aria-label="Search for good settings">
      <h2>Search for good settings</h2>
      <p className="muted">
        Instead of guessing the settings, try many combinations of {modelName(model.algorithm)}.
        Each one is scored by cross-validation on the training rows only, so the validation and test
        rows stay untouched. Pick the best, then train it as usual and read its validation score.
      </p>
      <div className="param-grid">
        {Object.keys(defaults).map((name) => {
          const spec = specs[name];
          const on = name in space;
          const entry = space[name] ?? defaults[name];
          return (
            <div key={name} className="param-row">
              <label>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={running}
                  onChange={(e) => toggle(name, e.target.checked)}
                />{' '}
                <strong>{spec?.label ?? name}</strong>
                {mode === 'expert' && <code className="small"> {name}</code>}
                <span className="muted small block">
                  {entry?.scale === 'log' ? 'spread on a log scale' : 'spread evenly'}
                </span>
              </label>
              {entry && (
                <span className="row">
                  <input
                    type="number"
                    aria-label={`${name} lowest`}
                    value={entry.range[0]}
                    disabled={running || !on || mode !== 'expert'}
                    onChange={(e) => setRange(name, 0, Number(e.target.value))}
                  />
                  <span>to</span>
                  <input
                    type="number"
                    aria-label={`${name} highest`}
                    value={entry.range[1]}
                    disabled={running || !on || mode !== 'expert'}
                    onChange={(e) => setRange(name, 1, Number(e.target.value))}
                  />
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="row">
        <label>
          Method{' '}
          <select
            value={method}
            disabled={running}
            onChange={(e) => setMethod(e.target.value as 'random' | 'grid' | 'bayesian')}
          >
            <option value="random">Random search · RandomizedSearchCV style</option>
            <option value="grid">Grid search · GridSearchCV style</option>
            <option value="bayesian">
              Bayesian search · learns from the scores so far (Gaussian process)
            </option>
          </select>
        </label>
        <label>
          Combinations{' '}
          <input
            type="number"
            min={2}
            max={200}
            value={trials}
            disabled={running}
            onChange={(e) => setTrials(Math.max(2, Math.min(200, Number(e.target.value) || 2)))}
          />
        </label>
        <label>
          Folds{' '}
          <input
            type="number"
            min={2}
            max={10}
            value={folds}
            disabled={running}
            onChange={(e) => setFolds(Math.max(2, Math.min(10, Number(e.target.value) || 2)))}
          />
        </label>
      </div>
      <p className="muted small">
        About {duration(seconds)} in the browser ({trials} combinations × {folds} folds). It stops
        starting new ones after 5 minutes.
      </p>
      {seconds > SLOW_SECONDS && seconds <= TOO_SLOW_SECONDS && (
        <Notice kind="warn">
          This will take a while. Fewer combinations or folds make it quicker.
        </Notice>
      )}
      {seconds > TOO_SLOW_SECONDS && (
        <Notice kind="error">
          This would take about {duration(seconds)}. Use fewer combinations, fewer folds or a faster
          model.
        </Notice>
      )}
      <div className="row">
        {running ? (
          <button type="button" onClick={() => void stopSearch()}>
            Stop
          </button>
        ) : (
          <button
            type="button"
            className="primary"
            disabled={blocked}
            onClick={() => void runSearch(config)}
          >
            Search
          </button>
        )}
        {running && <span className="muted">Searching… the page stays usable.</span>}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {shown && (
        <div className="stack" role="region" aria-label="Search results">
          <p>
            Tried {shown.tried} of {shown.planned} combinations in {duration(shown.seconds)}
            {shown.stopped === 'time_limit' ? ' (stopped at the time limit)' : ''}
            {shown.stopped === 'cancelled' ? ' (stopped)' : ''}. Score: {shown.metric.toUpperCase()}
            , {shown.higherIsBetter ? 'higher' : 'lower'} is better.
          </p>
          <table className="data-table">
            <thead>
              <tr>
                <th>#</th>
                {shown.searched.map((n) => (
                  <th key={n}>{specs[n]?.label ?? n}</th>
                ))}
                <th>Score (training rows, cross-validated)</th>
                <th>
                  <span className="sr-only">Use</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.trials.slice(0, 10).map((t, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  {shown.searched.map((n) => (
                    <td key={n}>{fmt(t.settings[n])}</td>
                  ))}
                  <td>
                    {t.score === null ? 'failed' : fmt(t.score)}
                    {t.spread !== null && t.score !== null ? ` ± ${fmt(t.spread)}` : ''}
                  </td>
                  <td>
                    <button type="button" onClick={() => onUse(t.settings)}>
                      Use these
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
