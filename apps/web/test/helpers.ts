import type { ColumnProfile, DatasetProfile } from '@tabular-studio/engine-client';

/** An unremarkable column, for tests that only care about a few of its facts. */
export const col = (
  name: string,
  dtype: ColumnProfile['dtype'] = 'float',
  extra: Partial<ColumnProfile> = {},
): ColumnProfile => ({
  name,
  dtype,
  missing: 0,
  missingPct: 0,
  unique: 100,
  uniquePct: 0.1,
  constant: false,
  idLike: false,
  ...extra,
});

/** The profile of a file with these columns. */
export const profileOf = (
  columns: ColumnProfile[],
  extra: Partial<DatasetProfile> = {},
): DatasetProfile => ({
  rows: 100,
  columnCount: columns.length,
  duplicates: 0,
  memoryMB: 1,
  columns,
  ...extra,
});
