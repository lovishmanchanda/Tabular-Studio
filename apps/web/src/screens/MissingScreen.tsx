import { optionName } from '@tabular-studio/registry';
import type { ColumnProfile } from '@tabular-studio/engine-client';
import { StepList } from '../components/StepList';
import { Bar, count, percent } from '../components/ui';
import { TYPE_LABEL } from '../components/ColumnTable';
import { setColumnStep, stepFor } from '../pipeline/prepare';
import { useProject } from '../state/project';
import { requestRun, useRun } from '../state/run';
import { UnusualRows } from '../components/UnusualRows';
import { useUi } from '../state/ui';
import { applyAllFirst, recordEdit, useSuggestions } from '../state/suggestions';
import { featureColumns, trainProfileOf, unfilled } from './shared';

const isNumber = (c: ColumnProfile): boolean => c.dtype === 'int' || c.dtype === 'float';

const filled = (value: string, label: string): string => {
  const official = optionName('impute', 'strategy', value);
  return official ? `${label} · ${official}` : label;
};
const FILL_NUMBER = (
  [
    ['median', 'Median (the middle value)'],
    ['mean', 'Average'],
    ['most_frequent', 'Most common value'],
    ['constant', 'A fixed value (0)'],
    ['knn', 'Look at similar rows'],
    ['iterative', 'Predict it from the other columns'],
  ] as const
).map(([v, label]) => [v, filled(v, label)] as const);
const FILL_TEXT = (
  [
    ['most_frequent', 'Most common value'],
    ['constant', 'The word “missing”'],
  ] as const
).map(([v, label]) => [v, filled(v, label)] as const);

function edit(
  label: string,
  fn: (
    prepare: ReturnType<typeof useProject.getState>['prepare'],
  ) => ReturnType<typeof useProject.getState>['prepare'],
): void {
  recordEdit(label);
  useProject.setState((s) => ({ prepare: fn(s.prepare) }));
  void requestRun().catch(() => undefined);
}

/**
 * Most rows share one value (a money column that is mostly zero), so the middle half of the rows
 * is a single value. Clipping to it would erase the column, so a percentile range is used instead.
 */
const mostlyOneValue = (c: ColumnProfile): boolean => typeof c.q1 === 'number' && c.q1 === c.q3;

export function MissingScreen() {
  const project = useProject();
  const mode = useUi((u) => u.mode);
  const running = useRun((r) => r.running);
  const runError = useRun((r) => r.error);
  const suggestions = useSuggestions();
  const profile = trainProfileOf(project);
  if (!profile)
    return (
      <p className="notice warn">Make the split first. These steps learn from the training rows.</p>
    );

  const features = featureColumns(project);
  const rows = features.filter((c) => c.missing > 0 || (c.outliers ?? 0) > 0);
  const output = project.splitResult?.outputProfile;
  const left = unfilled(project);
  const fills = suggestions.filter(
    (s) => s.stage === 'missing' && (s.ruleId.startsWith('C05') || s.ruleId.startsWith('C06')),
  );

  const setFill = (c: ColumnProfile, value: string): void => {
    if (value === 'remove') {
      recordEdit(`Remove “${c.name}”`);
      useProject.setState((s) => ({
        prepare: setColumnStep(s.prepare, 'impute', c.name, null),
        tidy: { ...s.tidy, dropColumns: [...new Set([...s.tidy.dropColumns, c.name])] },
      }));
      void requestRun().catch(() => undefined);
      return;
    }
    if (value === '')
      return edit(`Stop filling “${c.name}”`, (p) => setColumnStep(p, 'impute', c.name, null));
    const values: Record<string, unknown> =
      value === 'constant'
        ? { strategy: 'constant', fillValue: isNumber(c) ? 0 : 'missing' }
        : { strategy: value };
    edit(`Fill “${c.name}”`, (p) => setColumnStep(p, 'impute', c.name, values));
  };
  const setOutliers = (c: ColumnProfile, value: string): void =>
    edit(`Extreme values in “${c.name}”`, (p) =>
      setColumnStep(
        p,
        'handle_outliers',
        c.name,
        value === 'clip'
          ? mostlyOneValue(c)
            ? { method: 'percentile', lowerPercentile: 1, upperPercentile: 99, action: 'clip' }
            : { method: 'iqr', action: 'clip' }
          : null,
      ),
    );

  if (rows.length === 0) {
    return (
      <div className="stack">
        <p className="notice info">
          None of the columns have empty cells or extreme values in the training rows. You can
          continue.
        </p>
        <StepList types={['impute', 'handle_outliers']} />
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="row-between">
        <p className="muted">
          The fill values are worked out from the {count(profile.rows)} training rows only, then
          used for every part. That is what keeps the test rows honest.
        </p>
        {fills.length > 0 && (
          <button
            type="button"
            data-guide-for="fills"
            disabled={running}
            onClick={() => void applyAllFirst('Use the suggested fills', fills)}
          >
            Use the suggested fills
          </button>
        )}
      </div>
      {runError && (
        <p className="notice error" role="alert">
          {runError}
        </p>
      )}
      {left.length > 0 && (
        <p className="notice warn">
          {left.length} {left.length === 1 ? 'column' : 'columns'} left to fill or remove before you
          can continue.
        </p>
      )}
      <div
        className="table-wrap"
        tabIndex={0}
        role="region"
        aria-label="Columns with empty or extreme values"
      >
        <table className="data-table">
          <thead>
            <tr>
              <th>Column</th>
              <th>Type</th>
              <th>Empty</th>
              <th>Extreme values</th>
              <th>Fill empty cells with</th>
              <th>Extreme values</th>
              <th>After</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const fill = String(
                stepFor(project.prepare, 'impute', c.name)?.params['strategy']?.value ?? '',
              );
              const clip = stepFor(project.prepare, 'handle_outliers', c.name) ? 'clip' : 'leave';
              const after = output?.columns.find((o) => o.name === c.name);
              return (
                <tr key={c.name}>
                  <td className="mono">{c.name}</td>
                  <td>{TYPE_LABEL[c.dtype]}</td>
                  <td>
                    <Bar value={c.missingPct} label={percent(c.missingPct)} />{' '}
                    {c.missing > 0 ? `${count(c.missing)} (${percent(c.missingPct)})` : ''}
                  </td>
                  <td>{isNumber(c) && (c.outliers ?? 0) > 0 ? count(c.outliers ?? 0) : ''}</td>
                  <td>
                    {c.missing > 0 && c.dtype !== 'datetime' ? (
                      <select
                        aria-label={`Fill “${c.name}” with`}
                        value={fill}
                        disabled={running}
                        onChange={(e) => setFill(c, e.target.value)}
                      >
                        <option value="">Choose…</option>
                        {(isNumber(c) ? FILL_NUMBER : FILL_TEXT).map(([v, label]) => (
                          <option key={v} value={v}>
                            {label}
                          </option>
                        ))}
                        <option value="remove">Remove the column</option>
                      </select>
                    ) : (
                      ''
                    )}
                  </td>
                  <td>
                    {isNumber(c) && (c.outliers ?? 0) > 0 ? (
                      <select
                        aria-label={`Extreme values in “${c.name}”`}
                        value={clip}
                        disabled={running}
                        onChange={(e) => setOutliers(c, e.target.value)}
                      >
                        <option value="leave">Leave as they are</option>
                        <option value="clip">
                          {mostlyOneValue(c)
                            ? 'Pull in to the 1st to 99th percentile'
                            : 'Pull in to the usual range'}
                        </option>
                      </select>
                    ) : (
                      ''
                    )}
                  </td>
                  <td>
                    {fill && after ? (
                      <span className={after.missing === 0 ? 'after-note' : 'partial'}>
                        {after.missing === 0
                          ? 'no empty cells'
                          : `${count(after.missing)} still empty`}
                      </span>
                    ) : (
                      ''
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {mode === 'expert' && (
        <UnusualRows numeric={features.filter(isNumber).map((c) => c.name)} disabled={running} />
      )}
      <StepList types={['impute', 'handle_outliers']} />
    </div>
  );
}
