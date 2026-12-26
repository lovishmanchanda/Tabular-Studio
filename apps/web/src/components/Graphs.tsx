import type { ByClassData, CorrelationData, ScatterData } from '@tabular-studio/engine-client';
import { createContext, useContext, useRef } from 'react';

/** The colours of groups in a chart, in a fixed order: the same group is always the same colour. */
export const SERIES = Array.from({ length: 8 }, (_, i) => `var(--chart-${i + 1})`);

const W = 560;
const PAD = { l: 52, r: 14, t: 12, b: 36 };

/** A number as short as is still useful on an axis. */
/** Two decimals, without a minus sign on a value that rounds to zero. */
export const two = (v: number): string => (Math.abs(v) < 0.005 ? '0.00' : v.toFixed(2));

export function short(v: number): string {
  const a = Math.abs(v);
  if (Number.isInteger(v) && a < 1e4) return String(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(0)}k`;
  if (a >= 1000) return v.toFixed(0);
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  if (a === 0) return '0';
  return v.toFixed(2);
}

/** About `count` round values between lo and hi, for axis labels. */
export function ticks(lo: number, hi: number, count = 5): number[] {
  if (!(hi > lo)) return [lo];
  const rough = (hi - lo) / Math.max(1, count - 1);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * power >= rough) ?? 10) * power;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step)
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

/**
 * Draws a chart into a PNG and downloads it. The chart's colours come from style rules and
 * variables on the page, which a picture on its own would not have, so every colour and size is
 * copied onto the elements first. Everything stays on this computer.
 */
export function savePicture(svg: SVGSVGElement, name: string): void {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const from = [svg, ...svg.querySelectorAll('*')];
  const to = [copy, ...copy.querySelectorAll('*')];
  const keep = [
    'fill',
    'fill-opacity',
    'stroke',
    'stroke-width',
    'stroke-dasharray',
    'stroke-linejoin',
    'stroke-opacity',
    'opacity',
    'font-size',
    'font-family',
    'font-weight',
    'text-anchor',
  ];
  from.forEach((node, i) => {
    const style = getComputedStyle(node);
    (to[i] as SVGElement).setAttribute(
      'style',
      keep.map((k) => `${k}:${style.getPropertyValue(k)}`).join(';'),
    );
  });
  const box = svg.viewBox.baseVal;
  const scale = 2;
  const width = Math.round(box.width * scale);
  const height = Math.round(box.height * scale);
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', String(width));
  copy.setAttribute('height', String(height));
  const paper = getComputedStyle(document.documentElement).getPropertyValue('--surface-1').trim();
  const back = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  back.setAttribute('x', String(box.x));
  back.setAttribute('y', String(box.y));
  back.setAttribute('width', String(box.width));
  back.setAttribute('height', String(box.height));
  back.setAttribute('fill', paper || '#ffffff');
  copy.insertBefore(back, copy.firstChild);
  const image = new Image();
  image.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.drawImage(image, 0, 0, width, height);
    const link = document.createElement('a');
    link.download = `${
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'graph'
    }.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
}

/** Whether a graph offers to be saved as a picture. The report turns it off: nothing in it can be pressed. */
export const SavePictures = createContext(true);

function Frame({
  label,
  height,
  children,
  caption,
}: {
  label: string;
  height: number;
  children: React.ReactNode;
  caption?: React.ReactNode;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const canSave = useContext(SavePictures);
  return (
    <figure className="chart">
      <svg ref={ref} viewBox={`0 0 ${W} ${height}`} role="img" aria-label={label}>
        {children}
      </svg>
      {(caption || canSave) && (
        <figcaption>
          {caption}
          {canSave && (
            <button
              type="button"
              className="quiet save-picture"
              onClick={() => ref.current && savePicture(ref.current, label)}
            >
              Save as picture
            </button>
          )}
        </figcaption>
      )}
    </figure>
  );
}

/** A column's spread as bars, with its axis, its middle value and its average marked. */
export function BigHistogram({
  counts,
  min,
  max,
  mean,
  median,
  label,
  xLabel = 'values',
}: {
  counts: number[];
  min: number;
  max: number;
  mean?: number | null | undefined;
  median?: number | null | undefined;
  label: string;
  /** What the bars stand on. */
  xLabel?: string;
}) {
  const H = 230;
  const top = Math.max(1, ...counts);
  const span = max > min ? max - min : 1;
  const sx = (v: number): number => PAD.l + ((v - min) / span) * (W - PAD.l - PAD.r);
  const bw = (W - PAD.l - PAD.r) / counts.length;
  const sy = (c: number): number => H - PAD.b - (c / top) * (H - PAD.b - PAD.t);
  return (
    <Frame
      label={label}
      height={H}
      caption={
        <>
          {median != null && <span className="legend median">Middle value {short(median)}</span>}
          {mean != null && <span className="legend mean">Average {short(mean)}</span>}
          <span className="muted small">Taller bars hold more rows.</span>
        </>
      }
    >
      {ticks(0, top, 4).map((t) => (
        <g key={t}>
          <line x1={PAD.l} x2={W - PAD.r} y1={sy(t)} y2={sy(t)} className="grid" />
          <text x={PAD.l - 6} y={sy(t) + 4} textAnchor="end" className="axis">
            {short(t)}
          </text>
        </g>
      ))}
      {counts.map((c, i) => (
        <rect
          key={i}
          x={PAD.l + i * bw + 1}
          y={sy(c)}
          width={Math.max(1, bw - 2)}
          height={Math.max(0, H - PAD.b - sy(c))}
          rx={2}
          className="bar-fill"
        >
          <title>{`${c} rows`}</title>
        </rect>
      ))}
      {ticks(min, max, 5).map((t) => (
        <text key={t} x={sx(t)} y={H - 16} textAnchor="middle" className="axis">
          {short(t)}
        </text>
      ))}
      {median != null && max > min && (
        <line x1={sx(median)} x2={sx(median)} y1={PAD.t} y2={H - PAD.b} className="mark-median" />
      )}
      {mean != null && max > min && (
        <line x1={sx(mean)} x2={sx(mean)} y1={PAD.t} y2={H - PAD.b} className="mark-mean" />
      )}
      <text x={(PAD.l + W - PAD.r) / 2} y={H - 2} textAnchor="middle" className="axis">
        {xLabel}
      </text>
      <text transform={`translate(11 ${H / 2}) rotate(-90)`} textAnchor="middle" className="axis">
        rows
      </text>
    </Frame>
  );
}

interface Box {
  name: string;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  mean?: number | null | undefined;
  count?: number | undefined;
  colour: string;
}

/** One box per group on a shared axis: the line is the middle value, the box holds the middle half. */
export function BoxPlots({ boxes, label }: { boxes: Box[]; label: string }) {
  const row = 34;
  const H = PAD.t + boxes.length * row + PAD.b;
  const lo = Math.min(...boxes.map((b) => b.min));
  const hi = Math.max(...boxes.map((b) => b.max));
  const span = hi > lo ? hi - lo : 1;
  const left = 96;
  const sx = (v: number): number => left + ((v - lo) / span) * (W - left - PAD.r);
  return (
    <Frame
      label={label}
      height={H}
      caption={
        <span className="muted small">
          The box holds the middle half of the rows. The line inside is the middle value, and the
          whiskers reach the smallest and largest.
        </span>
      }
    >
      {ticks(lo, hi, 5).map((t) => (
        <g key={t}>
          <line x1={sx(t)} x2={sx(t)} y1={PAD.t} y2={H - PAD.b} className="grid" />
          <text x={sx(t)} y={H - 16} textAnchor="middle" className="axis">
            {short(t)}
          </text>
        </g>
      ))}
      {boxes.map((b, i) => {
        const y = PAD.t + i * row + row / 2;
        return (
          <g key={b.name}>
            <text x={left - 8} y={y + 4} textAnchor="end" className="axis">
              {b.name.length > 14 ? `${b.name.slice(0, 13)}…` : b.name}
            </text>
            <line x1={sx(b.min)} x2={sx(b.max)} y1={y} y2={y} className="whisker" />
            <line x1={sx(b.min)} x2={sx(b.min)} y1={y - 5} y2={y + 5} className="whisker" />
            <line x1={sx(b.max)} x2={sx(b.max)} y1={y - 5} y2={y + 5} className="whisker" />
            <rect
              x={sx(b.q1)}
              y={y - 9}
              width={Math.max(2, sx(b.q3) - sx(b.q1))}
              height={18}
              rx={3}
              fill={b.colour}
              fillOpacity={0.35}
              stroke={b.colour}
              strokeWidth={1.5}
            >
              <title>{`${b.name}: ${short(b.min)} to ${short(b.max)}, middle ${short(b.median)}${b.count ? `, ${b.count} rows` : ''}`}</title>
            </rect>
            <line
              x1={sx(b.median)}
              x2={sx(b.median)}
              y1={y - 9}
              y2={y + 9}
              stroke={b.colour}
              strokeWidth={2.5}
            />
            {b.mean != null && <circle cx={sx(b.mean)} cy={y} r={2.5} className="mean-dot" />}
          </g>
        );
      })}
    </Frame>
  );
}

export function ByClassBoxes({ data }: { data: ByClassData }) {
  return (
    <BoxPlots
      label={`${data.column} within each ${data.group}`}
      boxes={data.groups.flatMap((g, i) =>
        g.min === null || g.q1 === null || g.median === null || g.q3 === null || g.max === null
          ? []
          : [
              {
                name: g.group,
                min: g.min,
                q1: g.q1,
                median: g.median,
                q3: g.q3,
                max: g.max,
                mean: g.mean,
                count: g.count,
                colour: SERIES[i % SERIES.length] as string,
              },
            ],
      )}
    />
  );
}

/** Horizontal bars for a few labelled amounts (the common values of a column, or missing shares). */
export function LabelledBars({
  items,
  label,
  format = (v: number) => String(v),
  max,
  caption,
}: {
  items: { name: string; value: number; note?: string }[];
  label: string;
  format?: (v: number) => string;
  max?: number;
  caption?: React.ReactNode;
}) {
  const row = 26;
  const left = 130;
  const H = PAD.t + items.length * row + 8;
  const top = max ?? Math.max(1e-9, ...items.map((i) => i.value));
  return (
    <Frame label={label} height={H} caption={caption}>
      {items.map((item, i) => {
        const y = PAD.t + i * row;
        const w = Math.max(0, (item.value / top) * (W - left - 70));
        return (
          <g key={item.name}>
            <text x={left - 8} y={y + 15} textAnchor="end" className="axis">
              {item.name.length > 18 ? `${item.name.slice(0, 17)}…` : item.name}
            </text>
            <rect x={left} y={y + 3} width={w} height={16} rx={3} className="bar-fill">
              <title>{`${item.name}: ${format(item.value)}`}</title>
            </rect>
            <text x={left + w + 6} y={y + 15} className="axis">
              {format(item.value)}
              {item.note ? ` ${item.note}` : ''}
            </text>
          </g>
        );
      })}
    </Frame>
  );
}

/** Two columns against each other, a dot per row, coloured by group when asked. */
export function ScatterPlot({ data }: { data: ScatterData }) {
  const H = 340;
  const xs = data.points.map((p) => p[0]);
  const ys = data.points.map((p) => p[1]);
  if (xs.length === 0)
    return <p className="muted">There are no rows with a value in both columns.</p>;
  const widen = (lo: number, hi: number): [number, number] => {
    if (lo === hi) return [lo - 1, hi + 1];
    const pad = (hi - lo) * 0.04;
    return [lo - pad, hi + pad];
  };
  const [x0, x1] = widen(Math.min(...xs), Math.max(...xs));
  const [y0, y1] = widen(Math.min(...ys), Math.max(...ys));
  const sx = (v: number): number => PAD.l + ((v - x0) / (x1 - x0)) * (W - PAD.l - PAD.r);
  const sy = (v: number): number => H - PAD.b - ((v - y0) / (y1 - y0)) * (H - PAD.b - PAD.t);
  return (
    <Frame
      label={`${data.y} against ${data.x}`}
      height={H}
      caption={
        <>
          {data.groups.map((g, i) => (
            <span key={g} className="legend swatch" style={{ ['--swatch' as string]: SERIES[i] }}>
              {g}
            </span>
          ))}
          {data.correlation !== null && (
            <span className="muted small">
              Move together: {two(data.correlation)} (−1 to 1; near 0 means no straight-line link).
            </span>
          )}
          {data.shown < data.used && (
            <span className="muted small">
              A sample of {data.shown.toLocaleString('en-GB')} of{' '}
              {data.used.toLocaleString('en-GB')} rows.
            </span>
          )}
        </>
      }
    >
      {ticks(y0, y1, 5).map((t) => (
        <g key={`y${t}`}>
          <line x1={PAD.l} x2={W - PAD.r} y1={sy(t)} y2={sy(t)} className="grid" />
          <text x={PAD.l - 6} y={sy(t) + 4} textAnchor="end" className="axis">
            {short(t)}
          </text>
        </g>
      ))}
      {ticks(x0, x1, 6).map((t) => (
        <text key={`x${t}`} x={sx(t)} y={H - 18} textAnchor="middle" className="axis">
          {short(t)}
        </text>
      ))}
      {data.points.map(([x, y, g], i) => (
        <circle
          key={i}
          cx={sx(x)}
          cy={sy(y)}
          r={3}
          fill={SERIES[g % SERIES.length] as string}
          fillOpacity={0.55}
        />
      ))}
      <text x={(PAD.l + W - PAD.r) / 2} y={H - 3} textAnchor="middle" className="axis">
        {data.x}
      </text>
      <text transform={`translate(11 ${H / 2}) rotate(-90)`} textAnchor="middle" className="axis">
        {data.y}
      </text>
    </Frame>
  );
}

/** The most of its colour a cell takes, so that the number written on it stays readable. */
export const CELL_SHARE = 0.5;

/** Every pair of number columns as a square: the main colour when they rise together, coral when one falls as the other rises. */
export function Heatmap({ data }: { data: CorrelationData }) {
  const n = data.columns.length;
  const cell = Math.min(46, Math.floor((W - 130) / n));
  const left = 110;
  const top = 100;
  const H = top + n * cell + 12;
  const showValues = cell >= 34;
  return (
    <Frame
      label="How the number columns move together"
      height={H}
      caption={
        <>
          <span className="legend swatch" style={{ ['--swatch' as string]: 'var(--chart-1)' }}>
            Rise together
          </span>
          <span className="legend swatch" style={{ ['--swatch' as string]: 'var(--chart-4)' }}>
            One falls as the other rises
          </span>
          <span className="muted small">
            Two columns that move almost exactly together carry the same news twice.
          </span>
        </>
      }
    >
      {data.columns.map((name, i) => (
        <g key={name}>
          <text x={left - 6} y={top + i * cell + cell / 2 + 4} textAnchor="end" className="axis">
            {name.length > 14 ? `${name.slice(0, 13)}…` : name}
          </text>
          <text
            transform={`translate(${left + i * cell + cell / 2 + 4} ${top - 6}) rotate(-50)`}
            className="axis"
          >
            {name.length > 14 ? `${name.slice(0, 13)}…` : name}
          </text>
        </g>
      ))}
      {data.matrix.map((row, i) =>
        row.map((v, j) => {
          const amount = v === null ? 0 : Math.min(1, Math.abs(v));
          const colour = v !== null && v < 0 ? 'var(--chart-4)' : 'var(--chart-1)';
          return (
            <g key={`${i}-${j}`}>
              <rect
                x={left + j * cell}
                y={top + i * cell}
                width={cell - 2}
                height={cell - 2}
                rx={3}
                fill={`color-mix(in srgb, ${colour} ${Math.round(amount * CELL_SHARE * 100)}%, var(--surface-1))`}
                stroke="var(--border)"
              >
                <title>
                  {`${data.columns[i]} and ${data.columns[j]}: ${v === null ? 'not enough values' : two(v)}`}
                </title>
              </rect>
              {showValues && v !== null && (
                <text
                  x={left + j * cell + (cell - 2) / 2}
                  y={top + i * cell + (cell - 2) / 2 + 4}
                  textAnchor="middle"
                  className="cell-value"
                >
                  {two(v)}
                </text>
              )}
            </g>
          );
        }),
      )}
    </Frame>
  );
}

/** A curve through points between 0 and 1 on both axes (ROC and precision-recall curves). */
export function CurvePlot({
  points,
  xLabel,
  yLabel,
  label,
  reference,
  caption,
}: {
  points: [number, number][];
  xLabel: string;
  yLabel: string;
  label: string;
  /** A line to compare with: the diagonal of a guess, or a flat line at a share. */
  reference?: { from: [number, number]; to: [number, number]; name: string } | undefined;
  caption?: React.ReactNode;
}) {
  const H = 340;
  const sx = (v: number): number => PAD.l + v * (W - PAD.l - PAD.r);
  const sy = (v: number): number => H - PAD.b - v * (H - PAD.b - PAD.t);
  const path = points
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`)
    .join(' ');
  const marks = [0, 0.25, 0.5, 0.75, 1];
  return (
    <Frame
      label={label}
      height={H}
      caption={
        <>
          <span className="legend swatch" style={{ ['--swatch' as string]: 'var(--chart-1)' }}>
            The model
          </span>
          {reference && (
            <span className="legend swatch" style={{ ['--swatch' as string]: 'var(--text-muted)' }}>
              {reference.name}
            </span>
          )}
          {caption}
        </>
      }
    >
      {marks.map((t) => (
        <g key={t}>
          <line x1={PAD.l} x2={W - PAD.r} y1={sy(t)} y2={sy(t)} className="grid" />
          <text x={PAD.l - 6} y={sy(t) + 4} textAnchor="end" className="axis">
            {t}
          </text>
          <text x={sx(t)} y={H - 18} textAnchor="middle" className="axis">
            {t}
          </text>
        </g>
      ))}
      {reference && (
        <line
          x1={sx(reference.from[0])}
          y1={sy(reference.from[1])}
          x2={sx(reference.to[0])}
          y2={sy(reference.to[1])}
          className="reference"
        />
      )}
      <path d={path} fill="none" stroke="var(--chart-1)" strokeWidth={2.5} strokeLinejoin="round" />
      <text x={(PAD.l + W - PAD.r) / 2} y={H - 3} textAnchor="middle" className="axis">
        {xLabel}
      </text>
      <text transform={`translate(11 ${H / 2}) rotate(-90)`} textAnchor="middle" className="axis">
        {yLabel}
      </text>
    </Frame>
  );
}
