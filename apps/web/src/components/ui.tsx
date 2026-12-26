import type { ReactNode } from 'react';

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="muted small">{hint}</span>}
    </label>
  );
}

export function Notice({
  kind,
  children,
}: {
  kind: 'error' | 'info' | 'warn';
  children: ReactNode;
}) {
  return (
    <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'note'}>
      {children}
    </div>
  );
}

export function Bar({ value, label }: { value: number; label?: string }) {
  return (
    <span className="minibar" title={label}>
      <i style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
    </span>
  );
}

export const percent = (x: number | null | undefined): string =>
  x == null ? '' : `${Math.round(x * 1000) / 10}%`;
export const count = (n: number): string => n.toLocaleString('en-GB');

/** A value as a person would write it: whole from a hundred up, two decimals below that. */
export function readable(value: unknown): string {
  if (typeof value !== 'number') return String(value);
  const size = Math.abs(value);
  if (Number.isInteger(value) || size >= 100) return value.toFixed(0);
  return size < 0.01 ? value.toPrecision(2) : value.toFixed(2);
}

/** The value of a cell, which may have none. */
export const cellText = (value: unknown): string => (value == null ? 'empty' : readable(value));

/** A date as it is read out: 5 March 2026. */
export const day = (at: string): string =>
  new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
