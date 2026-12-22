import type { TableView as View } from '@tabular-studio/engine-client';
import { useEffect, useRef, useState } from 'react';
import { projectWith, stepsOf } from '../pipeline/versions';
import { useDock } from '../state/dock';
import { fetchTable, type ShownPart } from '../state/preview';
import { useProject } from '../state/project';
import { useRun } from '../state/run';
import { revertTo, useHistory } from '../state/suggestions';
import { TableView } from './TableView';

const time = (at: string | undefined): string =>
  at ? new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';

/**
 * The data as it leaves any step, refreshed as steps are added or changed, with the earlier
 * versions of the choices beside it: look at the data as it was then, or go back to it.
 */
export function DataWindow() {
  const project = useProject();
  const running = useRun((r) => r.running);
  const stack = useHistory((h) => h.stack);
  const close = useDock((d) => d.close);
  const [chosen, setChosen] = useState<string | null>(null);
  const [part, setPart] = useState<ShownPart>('train');
  const [version, setVersion] = useState<number | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const ticket = useRef(0);

  const snapshot = version === null ? undefined : stack[version];
  const shown = snapshot ? projectWith(project, snapshot.before) : project;
  const steps = stepsOf(shown);
  const node = steps.find((s) => s.id === chosen)?.id ?? steps[steps.length - 1]?.id ?? null;
  const readDifferently =
    snapshot !== undefined &&
    JSON.stringify(snapshot.before.loadSettings) !==
      JSON.stringify(project.dataset?.settings ?? {});

  // Look again a moment after anything that changes the steps, once the engine is free.
  useEffect(() => {
    if (!node || running || readDifferently || !project.dataset) return;
    const mine = ++ticket.current;
    const timer = setTimeout(() => {
      setLoading(true);
      fetchTable(shown, node, part)
        .then((v) => {
          if (mine !== ticket.current) return;
          setView(v);
          setError(null);
        })
        .catch((e: unknown) => {
          if (mine !== ticket.current) return;
          setView(null);
          setError(e instanceof Error ? e.message : 'The table could not be shown.');
        })
        .finally(() => {
          if (mine === ticket.current) setLoading(false);
        });
    }, 250);
    return () => clearTimeout(timer);
    // `shown` is rebuilt every render; these are the parts of it that decide what is fetched.
  }, [
    node,
    part,
    running,
    version,
    snapshot,
    project.prepare,
    project.tidy,
    project.split,
    project.roles,
    project.dataset,
    project.splitResult,
    readDifferently,
  ]);

  if (!project.dataset || !project.goal)
    return (
      <p className="muted">Add a file and choose what to predict, then the data appears here.</p>
    );

  return (
    <div className="data-window">
      <div className="data-main">
        <div className="row">
          <label>
            After step{' '}
            <select
              value={node ?? ''}
              onChange={(e) => setChosen(e.target.value)}
              aria-label="Show the data after this step"
            >
              {steps.map((s, i) => (
                <option key={s.id} value={s.id}>
                  {i + 1}. {s.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Rows{' '}
            <select value={part} onChange={(e) => setPart(e.target.value as ShownPart)}>
              <option value="train">Training</option>
              <option value="validation">Validation</option>
            </select>
          </label>
          {snapshot && (
            <span className="tag">
              as it was before “{snapshot.label}”{' '}
              <button type="button" onClick={() => setVersion(null)}>
                Back to now
              </button>
            </span>
          )}
          {loading && <span className="muted small">Looking…</span>}
        </div>
        <p className="muted small">
          The test rows are never shown here: they stay unseen until the final test.
        </p>
        {readDifferently && (
          <p className="notice info">
            That version read the file with other settings (separator or missing-value markers). Go
            back to it to see its data.
          </p>
        )}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {view && !error && !readDifferently && <TableView view={view} />}
      </div>
      <aside className="data-history" aria-label="Versions">
        <div className="row-between">
          <h2 className="h-sub">Versions</h2>
          <button type="button" onClick={close}>
            Close
          </button>
        </div>
        <p className="muted small">
          Every change you make is kept. Look at the data as it was, or go back; going back is
          itself kept, so nothing is lost.
        </p>
        <ol className="versions" reversed>
          <li className={version === null ? 'on' : ''}>
            <strong>Now</strong>
            <button type="button" disabled={version === null} onClick={() => setVersion(null)}>
              Show the data
            </button>
          </li>
          {[...stack].reverse().map((s, k) => {
            const index = stack.length - 1 - k;
            return (
              <li key={index} className={version === index ? 'on' : ''}>
                <span>
                  {s.label.startsWith('Going back')
                    ? `Before ${s.label.charAt(0).toLowerCase()}${s.label.slice(1)}`
                    : `Before “${s.label}”`}{' '}
                  <span className="muted small">{time(s.at)}</span>
                </span>
                <span className="row">
                  <button type="button" onClick={() => setVersion(index)}>
                    Show the data
                  </button>
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => {
                      setVersion(null);
                      void revertTo(index);
                    }}
                  >
                    Go back to this
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
        {stack.length === 0 && <p className="muted small">No changes yet.</p>}
      </aside>
    </div>
  );
}
