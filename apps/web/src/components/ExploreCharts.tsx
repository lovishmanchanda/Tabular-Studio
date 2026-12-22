import type { ChartData, ChartRequest, ColumnProfile } from '@tabular-studio/engine-client';
import { useEffect, useRef, useState } from 'react';
import { fetchChart } from '../state/preview';
import { useProject } from '../state/project';
import {
  BigHistogram,
  BoxPlots,
  ByClassBoxes,
  Heatmap,
  LabelledBars,
  ScatterPlot,
  SERIES,
} from './Graphs';
import { percent } from './ui';

type Kind = 'spread' | 'pair' | 'target' | 'matrix' | 'class' | 'missing';

const isNumber = (c: ColumnProfile): boolean => c.dtype === 'int' || c.dtype === 'float';

const KINDS: { id: Kind; label: string; help: string }[] = [
  {
    id: 'spread',
    label: 'How one column is spread',
    help: 'Where its values sit, and any that stray.',
  },
  { id: 'pair', label: 'Two columns against each other', help: 'One dot per row.' },
  { id: 'target', label: 'Which columns move with the target', help: 'Ranked from the strongest.' },
  { id: 'matrix', label: 'How the number columns relate', help: 'Every pair at once.' },
  { id: 'class', label: 'A column within each class', help: 'Does it differ between classes?' },
  { id: 'missing', label: 'Where the empty cells are', help: 'Share of each column left empty.' },
];

/**
 * A choice of graphs for the training rows. The ones that need only the column profile are drawn
 * at once; the ones that compare columns ask the engine for points (a sample, from the training
 * rows only).
 */
export function ExploreCharts({
  columns,
  rows,
  target,
  classification,
}: {
  columns: ColumnProfile[];
  /** Rows in the training part, for turning counts into shares. */
  rows: number;
  target: string | undefined;
  classification: boolean;
}) {
  const project = useProject();
  const numbers = columns.filter(isNumber);
  const available = KINDS.filter((k) => {
    if (k.id === 'target') return columns.some((c) => c.targetCorr != null);
    if (k.id === 'class') return classification && numbers.length > 0;
    if (k.id === 'pair' || k.id === 'matrix') return numbers.length >= 2;
    if (k.id === 'missing') return columns.some((c) => c.missing > 0);
    return columns.length > 0;
  });
  const [kind, setKind] = useState<Kind>('spread');
  const [column, setColumn] = useState(columns[0]?.name ?? '');
  const [x, setX] = useState(numbers[0]?.name ?? '');
  const [y, setY] = useState(numbers[1]?.name ?? numbers[0]?.name ?? '');
  const [colourByClass, setColourByClass] = useState(true);
  const [data, setData] = useState<ChartData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [again, setAgain] = useState(0);
  const ticket = useRef(0);

  const active = available.some((k) => k.id === kind) ? kind : (available[0]?.id ?? 'spread');
  const classColumn = numbers.some((c) => c.name === column) ? column : (numbers[0]?.name ?? '');
  const matrixColumns = [...numbers]
    .sort((a, b) => Math.abs(b.targetCorr ?? 0) - Math.abs(a.targetCorr ?? 0))
    .slice(0, 14)
    .map((c) => c.name);

  const request: ChartRequest | null =
    active === 'pair' && x && y
      ? {
          kind: 'scatter',
          x,
          y,
          ...(classification && colourByClass && target ? { color: target } : {}),
        }
      : active === 'matrix'
        ? { kind: 'correlation', columns: matrixColumns }
        : active === 'class' && target && classColumn
          ? { kind: 'by_class', column: classColumn, group: target }
          : null;
  const requestKey = JSON.stringify(request);

  useEffect(() => {
    if (!request) {
      setData(null);
      setError(null);
      return;
    }
    const mine = ++ticket.current;
    setLoading(true);
    const timer = setTimeout(() => {
      fetchChart(project, request)
        .then((d) => {
          if (mine !== ticket.current) return;
          setData(d);
          setError(null);
        })
        .catch((e: unknown) => {
          if (mine !== ticket.current) return;
          setData(null);
          setError(e instanceof Error ? e.message : 'The chart could not be drawn.');
        })
        .finally(() => {
          if (mine === ticket.current) setLoading(false);
        });
    }, 200);
    return () => clearTimeout(timer);
    // The request is the only thing that changes what is drawn; the project is read when it runs.
  }, [requestKey, again]);

  const picked = columns.find((c) => c.name === column) ?? columns[0];
  const columnPicker = (
    value: string,
    onChange: (v: string) => void,
    label: string,
    only: ColumnProfile[] = columns,
  ) => (
    <label className="field inline">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {only.map((c) => (
          <option key={c.name} value={c.name}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );

  let body: React.ReactNode = null;
  if (active === 'spread' && picked) {
    if (picked.histogram && picked.histogram.min != null && picked.histogram.max != null) {
      body = (
        <div className="stack">
          <BigHistogram
            counts={picked.histogram.counts}
            min={picked.histogram.min}
            max={picked.histogram.max}
            mean={picked.mean}
            median={picked.median}
            label={`Spread of ${picked.name}`}
          />
          {picked.min != null &&
            picked.q1 != null &&
            picked.median != null &&
            picked.q3 != null &&
            picked.max != null && (
              <BoxPlots
                label={`Box plot of ${picked.name}`}
                boxes={[
                  {
                    name: picked.name,
                    min: Number(picked.min),
                    q1: picked.q1,
                    median: picked.median,
                    q3: picked.q3,
                    max: Number(picked.max),
                    mean: picked.mean,
                    colour: SERIES[0] as string,
                  },
                ]}
              />
            )}
          {(picked.outliers ?? 0) > 0 && (
            <p className="muted small">
              {picked.outliers} {picked.outliers === 1 ? 'row lies' : 'rows lie'} far outside the
              middle half, past the whiskers of an ordinary box plot.
            </p>
          )}
        </div>
      );
    } else if (picked.top && picked.top.length > 0) {
      const shown = picked.top.reduce((a, t) => a + t.count, 0);
      body = (
        <LabelledBars
          label={`The most common values of ${picked.name}`}
          items={picked.top.map((t) => ({ name: t.value, value: t.count }))}
          format={(v) => v.toLocaleString('en-GB')}
          caption={
            <span className="muted small">
              {picked.unique.toLocaleString('en-GB')} different values. The {picked.top.length} most
              common cover {percent(shown / Math.max(1, rows - picked.missing))} of the rows that
              have a value.
            </span>
          }
        />
      );
    } else {
      body = <p className="muted">There is nothing to draw for this column.</p>;
    }
  } else if (active === 'target') {
    const ranked = columns
      .filter((c) => c.targetCorr != null)
      .sort((a, b) => Math.abs(b.targetCorr ?? 0) - Math.abs(a.targetCorr ?? 0));
    body = (
      <LabelledBars
        label="Columns ranked by how closely they move with the target"
        items={ranked.map((c) => ({
          name: c.name,
          value: Math.abs(c.targetCorr ?? 0),
          note: (c.targetCorr ?? 0) < 0 ? '(falls as it rises)' : '',
        }))}
        format={(v) => v.toFixed(2)}
        max={1}
        caption={
          <span className="muted small">
            1 means a perfect straight-line link, 0 means none. A column near 1 may be giving the
            answer away.
          </span>
        }
      />
    );
  } else if (active === 'missing') {
    const items = columns
      .filter((c) => c.missing > 0)
      .sort((a, b) => b.missingPct - a.missingPct)
      .map((c) => ({ name: c.name, value: c.missingPct }));
    body = (
      <LabelledBars
        label="Share of each column that is empty"
        items={items}
        format={(v) => percent(v)}
        max={1}
      />
    );
  } else if (loading && !data) {
    body = (
      <p className="muted" role="status">
        Drawing…
      </p>
    );
  } else if (error) {
    body = (
      <div className="notice warn" role="alert">
        <p>{error}</p>
        <button type="button" onClick={() => setAgain((n) => n + 1)}>
          Try again
        </button>
      </div>
    );
  } else if (data?.kind === 'scatter' && active === 'pair') {
    body = <ScatterPlot data={data} />;
  } else if (data?.kind === 'correlation' && active === 'matrix') {
    body = <Heatmap data={data} />;
  } else if (data?.kind === 'by_class' && active === 'class') {
    body = <ByClassBoxes data={data} />;
  }

  return (
    <section className="card stack" aria-label="Graphs">
      <div className="row-between">
        <h2>Graphs</h2>
        <label className="field inline">
          <span>Show</span>
          <select value={active} onChange={(e) => setKind(e.target.value as Kind)}>
            {available.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="muted small">{available.find((k) => k.id === active)?.help}</p>
      <div className="row wrap">
        {active === 'spread' && columnPicker(picked?.name ?? '', setColumn, 'Column')}
        {active === 'pair' && (
          <>
            {columnPicker(x, setX, 'Across', numbers)}
            {columnPicker(y, setY, 'Up', numbers)}
            {classification && target && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={colourByClass}
                  onChange={(e) => setColourByClass(e.target.checked)}
                />
                Colour by “{target}”
              </label>
            )}
          </>
        )}
        {active === 'class' && columnPicker(classColumn, setColumn, 'Column', numbers)}
      </div>
      <div aria-live="polite" className={loading && data ? 'dimmed' : ''}>
        {body}
      </div>
    </section>
  );
}
