import { isActive, nodeSpec, paramSpecs } from '@tabular-studio/registry';
import { useState } from 'react';
import { applyPatchAs } from '../state/suggestions';
import { ParamEditor } from './ParamEditor';

const KINDS = [
  ['ratio', 'One column divided by another', 2],
  ['difference', 'One column minus another', 2],
  ['product', 'Two columns multiplied', 2],
  ['log', 'The logarithm of a column (values above zero)', 1],
  ['polynomial', 'A column raised to a power', 1],
  ['bin', 'A column cut into equal-width ranges', 1],
  ['cyclical', 'A repeating column (month, weekday, hour) as sine and cosine', 1],
  ['lag', 'The value from some rows above', 1],
  ['rolling_mean', 'The average of the rows above', 1],
] as const;

/** Makes one new column from one or two number columns. Each kind shows the name of what it runs. */
export function NewColumn({ numeric, disabled }: { numeric: string[]; disabled: boolean }) {
  const specs = paramSpecs('derive_feature');
  const [kind, setKind] = useState<(typeof KINDS)[number][0]>('ratio');
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [name, setName] = useState('');
  const [values, setValues] = useState<Record<string, unknown>>({});
  const entry = KINDS.find((k) => k[0] === kind) ?? KINDS[0];
  const need = entry[2];
  const a = first || numeric[0] || '';
  const b = second || numeric[1] || numeric[0] || '';
  const valueOf = (n: string): unknown => (n === 'kind' ? kind : (values[n] ?? specs[n]?.default));
  const shown = Object.entries(specs).filter(
    ([n, s]) =>
      !['newName', 'kind', 'sourceColumns', 'datePart'].includes(n) && isActive(s, valueOf),
  );
  const sources = need === 2 ? [a, b] : [a];
  const ready = a !== '' && (need === 1 || (b !== '' && b !== a));
  const suggested = `${a}${need === 2 ? `_${kind}_${b}` : `_${kind}`}`;
  const official = specs['kind']?.optionNames?.[kind];

  return (
    <details>
      <summary>Make a new column from the number columns</summary>
      <div className="stack">
        <label className="field">
          <span className="field-label">What to make</span>
          <select
            value={kind}
            disabled={disabled}
            onChange={(e) => setKind(e.target.value as typeof kind)}
          >
            {KINDS.map(([k, label]) => (
              <option key={k} value={k}>
                {label} · {specs['kind']?.optionNames?.[k] ?? k}
              </option>
            ))}
          </select>
        </label>
        <div className="row">
          <label>
            {need === 2 ? 'First column ' : 'Column '}
            <select value={a} disabled={disabled} onChange={(e) => setFirst(e.target.value)}>
              {numeric.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          {need === 2 && (
            <label>
              Second column{' '}
              <select value={b} disabled={disabled} onChange={(e) => setSecond(e.target.value)}>
                {numeric.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          )}
          <label>
            Name{' '}
            <input
              type="text"
              value={name}
              placeholder={suggested}
              disabled={disabled}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        </div>
        {shown.map(([n, s]) => (
          <label key={n} className="row">
            <strong>{s.label}</strong>
            <ParamEditor
              id={`nc-${n}`}
              spec={s}
              value={valueOf(n)}
              disabled={disabled}
              onChange={(v) => setValues({ ...values, [n]: v })}
            />
            <span className="muted small">{s.help}</span>
          </label>
        ))}
        {official && <p className="muted small">Runs: {official}</p>}
        <div className="row">
          <button
            type="button"
            disabled={disabled || !ready}
            onClick={() => {
              const params: Record<string, string | number | boolean | string[] | null> = {
                newName: name.trim() || suggested,
                kind,
                sourceColumns: sources,
              };
              for (const [n] of shown) {
                const v = valueOf(n);
                if (v !== null && v !== undefined) params[n] = v as never;
              }
              void applyPatchAs(`Make the column “${name.trim() || suggested}”`, [
                { op: 'addNode', node: { type: 'derive_feature', params }, source: 'user' },
              ]);
              setName('');
            }}
          >
            Add the column
          </button>
          <span className="muted small">
            {nodeSpec('derive_feature').label}: the column is made the same way for every part.
          </span>
        </div>
      </div>
    </details>
  );
}
