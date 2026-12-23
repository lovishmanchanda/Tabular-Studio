import { nodesOfType, paramValue, percent, plural, roleOf, suggest } from '../helpers';
import type { Rule } from '../types';

const ALL = ['regression', 'classification', 'clustering', 'forecasting'] as const;
const DELIMITERS = [';', '\t', '|'] as const;

export const D01: Rule = {
  id: 'D01_few_rows',
  group: 'D',
  stage: 'data',
  severity: 'warn',
  priority: 60,
  appliesTo: ALL,
  uses: 'raw',
  evaluate(ctx) {
    const rows = ctx.raw.rows;
    if (rows >= ctx.thresholds.D01.minRows) return [];
    return [
      suggest(D01, {
        target: { kind: 'dataset' },
        message: `This file has only ${rows} rows.`,
        why: 'With so few rows, scores swing a lot from one split to the next. Prefer simple models, avoid neural networks, and read the scores with caution.',
        evidence: { rows, minRows: ctx.thresholds.D01.minRows },
        buckets: rows < ctx.thresholds.D01.minRows / 2 ? 'tiny' : 'small',
      }),
    ];
  },
};

export const D03: Rule = {
  id: 'D03_duplicate_rows',
  group: 'D',
  stage: 'tidy',
  severity: 'warn',
  priority: 50,
  appliesTo: ALL,
  uses: 'raw',
  evaluate(ctx) {
    const { rows, duplicates } = ctx.raw;
    if (rows === 0 || duplicates / rows <= ctx.thresholds.D03.duplicateShare) return [];
    if (nodesOfType(ctx.pipeline, 'drop_duplicates').length > 0) return [];
    const share = duplicates / rows;
    return [
      suggest(D03, {
        target: { kind: 'dataset' },
        message: `${duplicates} rows (${percent(share)}) are exact copies of another row.`,
        why: 'Copies can land in both the training and the test rows, which makes the score look better than it is.',
        evidence: { duplicates, share },
        actions: [
          {
            label: 'Remove duplicate rows',
            patch: [{ op: 'addNode', node: { type: 'drop_duplicates', params: {} } }],
          },
        ],
        buckets: String(Math.floor(share * 10) / 10),
      }),
    ];
  },
};

export const D04: Rule = {
  id: 'D04_wrong_separator',
  group: 'D',
  stage: 'data',
  severity: 'warn',
  priority: 90,
  appliesTo: ALL,
  uses: 'raw',
  evaluate(ctx) {
    const first = ctx.raw.columns[0];
    if (ctx.raw.columnCount !== 1 || !first) return [];
    const found = DELIMITERS.find((d) => first.name.includes(d));
    const load = nodesOfType(ctx.pipeline, 'load_csv')[0];
    // A sheet has cells, not separators.
    if (!found || !load || paramValue(load, 'sheet')) return [];
    if (paramValue(load, 'delimiter') === found) return [];
    const label = found === '\t' ? 'a tab' : `"${found}"`;
    return [
      suggest(D04, {
        target: { kind: 'dataset' },
        message: `The whole header was read as one column, and it contains ${label}.`,
        why: 'The file probably uses that character as its separator, not a comma.',
        evidence: { columns: 1, separator: found },
        actions: [
          {
            label: `Use ${label} as the separator`,
            patch: [{ op: 'setParam', node: load.id, param: 'delimiter', value: found }],
          },
        ],
        buckets: found,
      }),
    ];
  },
};

/** What the loader treats as empty unless told otherwise (the default of the `missingMarkers` setting). */
export const DEFAULT_MARKERS = ['', 'NA', 'N/A', 'NaN', 'null'];

const markerLabel = (value: string): string =>
  value.trim() === '' ? 'a blank space' : `"${value}"`;

export const D06: Rule = {
  id: 'D06_missing_markers',
  group: 'D',
  stage: 'data',
  severity: 'warn',
  priority: 75,
  appliesTo: ALL,
  uses: 'raw',
  evaluate(ctx) {
    const load = nodesOfType(ctx.pipeline, 'load_csv')[0];
    if (!load) return [];
    const current = paramValue(load, 'missingMarkers');
    const known = Array.isArray(current) ? current.map(String) : DEFAULT_MARKERS;
    const hits = ctx.raw.columns.flatMap((c) =>
      roleOf(ctx.pipeline, c.name) === 'exclude'
        ? []
        : (c.markers ?? [])
            .filter((m) => !known.includes(m.value))
            .map((m) => ({ column: c.name, value: m.value, count: m.count })),
    );
    if (hits.length === 0) return [];
    const values = [...new Set(hits.map((h) => h.value))];
    const columns = [...new Set(hits.map((h) => h.column))];
    const cells = hits.reduce((sum, h) => sum + h.count, 0);
    const labels = values.map(markerLabel).join(' and ');
    const where =
      columns.length === 1
        ? `"${columns[0]}"`
        : `${columns.length} columns (${columns.slice(0, 3).join(', ')}${columns.length > 3 ? ', …' : ''})`;
    return [
      suggest(D06, {
        target: { kind: 'dataset' },
        message: `${labels} probably stands for a missing value in ${where}.`,
        why: `${plural(cells, 'cell')} hold ${labels}. While they are read as ordinary text, the column is not counted as having empty cells, a number column that contains one becomes text, and the value is treated as a category of its own. Reading them as empty lets the missing-value steps deal with them.`,
        evidence: { markers: values.join(' '), columns: columns.length, cells },
        actions: [
          {
            label: `Read ${labels} as empty`,
            patch: [
              {
                op: 'setParam',
                node: load.id,
                param: 'missingMarkers',
                value: [...known, ...values],
              },
            ],
          },
        ],
        buckets: `${values.join('')}:${columns.length}`,
      }),
    ];
  },
};

export const DATASET_RULES: Rule[] = [D01, D03, D04, D06];
