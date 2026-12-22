import type { TableView as View } from '@tabular-studio/engine-client';

const show = (v: string | number | boolean | null): string => {
  if (v === null) return '·';
  if (typeof v === 'number')
    return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(5)));
  return String(v);
};

const PART_NAME: Record<string, string> = {
  all: 'all rows',
  train: 'training rows',
  validation: 'validation rows',
};

/** A table of rows from the engine, with new and changed columns marked. */
export function TableView({ view }: { view: View }) {
  const counts = Object.entries(view.partRows)
    .map(([name, n]) => `${n.toLocaleString('en-GB')} ${PART_NAME[name] ?? name}`)
    .join(' · ');
  const added = view.columns.filter((c) => c.status === 'new').length;
  const changed = view.columns.filter((c) => c.status === 'changed').length;
  const rowsNow = view.partRows[view.part] ?? 0;
  return (
    <div className="table-view">
      <p className="muted small">
        Showing the first {view.rows.length} of {rowsNow.toLocaleString('en-GB')}{' '}
        {PART_NAME[view.part]} ({counts}).
        {view.previousRows !== null && view.previousRows !== rowsNow
          ? ` This step changed the row count from ${view.previousRows.toLocaleString('en-GB')} to ${rowsNow.toLocaleString('en-GB')}.`
          : ''}
        {added > 0 ? ` ${added} new ${added === 1 ? 'column' : 'columns'}.` : ''}
        {changed > 0 ? ` ${changed} changed.` : ''}
        {view.removedColumns.length > 0
          ? ` Removed: ${view.removedColumns.slice(0, 6).join(', ')}${view.removedColumns.length > 6 ? ', …' : ''}.`
          : ''}
        {view.moreColumns > 0 ? ` ${view.moreColumns} more columns are not shown.` : ''}
      </p>
      <div className="scroll-x" tabIndex={0} role="region" aria-label="Rows, scrollable">
        <table className="data-table sample-rows">
          <thead>
            <tr>
              {view.columns.map((c) => (
                <th
                  key={c.name}
                  className={c.status === 'new' ? 'added' : c.status === 'changed' ? 'changed' : ''}
                  title={`${c.dtype}${c.status === 'new' ? ', new in this step' : c.status === 'changed' ? ', changed in this step' : ''}`}
                >
                  {c.name}
                  {c.status === 'new' && <span className="sr-only"> (new)</span>}
                  {c.status === 'changed' && <span className="sr-only"> (changed)</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.rows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j} className={cell === null ? 'muted' : ''}>
                    {show(cell)}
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
