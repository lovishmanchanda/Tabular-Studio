import { optionName } from '@tabular-studio/registry';
import type { PrepareStep } from '../state/project';
import { useProject } from '../state/project';
import { requestRun } from '../state/run';
import { recordEdit } from '../state/suggestions';

const DETECTORS = ['isolation_forest', 'local_outlier_factor'];
const isForest = (s: PrepareStep): boolean =>
  s.type === 'handle_outliers' && DETECTORS.includes(String(s.params['method']?.value));

/**
 * Finds rows that look unusual across all the number columns at once (an isolation forest), and
 * marks them or removes them from the training rows. Validation and test rows are never removed.
 */
export function UnusualRows({ numeric, disabled }: { numeric: string[]; disabled: boolean }) {
  const prepare = useProject((p) => p.prepare);
  const step = prepare.find(isForest);
  const action = String(step?.params['action']?.value ?? '');
  const share = Number(step?.params['contamination']?.value ?? 0.05);
  const detector = String(step?.params['method']?.value ?? 'isolation_forest');
  const official = optionName('handle_outliers', 'method', detector);

  const set = (next: string, contamination = share, method = detector): void => {
    recordEdit('Unusual rows');
    useProject.setState((s) => {
      const rest = s.prepare.filter((x) => !isForest(x));
      if (next === '') return { prepare: rest };
      const used = new Set(rest.map((x) => x.id));
      let n = 1;
      while (used.has(`p${n}`)) n++;
      return {
        prepare: [
          ...rest,
          {
            id: `p${n}`,
            type: 'handle_outliers',
            params: {
              columns: { value: numeric, source: 'user' },
              method: { value: method, source: 'user' },
              action: { value: next, source: 'user' },
              contamination: { value: contamination, source: 'user' },
            },
          },
        ],
      };
    });
    void requestRun().catch(() => undefined);
  };

  if (numeric.length < 2) return null;
  return (
    <section>
      <h2>Unusual rows</h2>
      <p className="muted">
        The column-by-column choices above look at one column at a time. This looks at all the
        number columns together and finds rows that do not look like the rest. Needs every empty
        cell filled first.
      </p>
      <div className="row">
        <label>
          What to do{' '}
          <select value={action} disabled={disabled} onChange={(e) => set(e.target.value)}>
            <option value="">Leave them</option>
            <option value="flag">Mark them with a yes-or-no column</option>
            <option value="remove">Remove them from the training rows</option>
          </select>
        </label>
        {action !== '' && (
          <label>
            How{' '}
            <select
              value={detector}
              disabled={disabled}
              onChange={(e) => set(action, share, e.target.value)}
            >
              <option value="isolation_forest">Isolation forest (rows easy to set apart)</option>
              <option value="local_outlier_factor">
                Local outlier factor (rows in a sparse area)
              </option>
            </select>
          </label>
        )}
        {action !== '' && (
          <label>
            Share treated as unusual{' '}
            <input
              type="number"
              min={0.001}
              max={0.5}
              step={0.01}
              value={share}
              disabled={disabled}
              onChange={(e) => set(action, Math.min(0.5, Math.max(0.001, Number(e.target.value))))}
            />
          </label>
        )}
      </div>
      {official && <p className="muted small">Runs: {official}</p>}
    </section>
  );
}
