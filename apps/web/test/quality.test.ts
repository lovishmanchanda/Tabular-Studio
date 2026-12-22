import type { ColumnProfile, DatasetProfile } from '@tabular-studio/engine-client';
import { describe, expect, it } from 'vitest';
import { qualityOf } from '../src/pipeline/quality';

const col = (name: string, extra: Partial<ColumnProfile> = {}): ColumnProfile => ({
  name,
  dtype: 'float',
  missing: 0,
  missingPct: 0,
  unique: 50,
  uniquePct: 0.05,
  constant: false,
  idLike: false,
  ...extra,
});
const file = (columns: ColumnProfile[], extra: Partial<DatasetProfile> = {}): DatasetProfile => ({
  rows: 1000,
  columnCount: columns.length,
  duplicates: 0,
  memoryMB: 1,
  columns,
  ...extra,
});
const keys = (p: DatasetProfile, roles = {}, target?: Parameters<typeof qualityOf>[2]): string[] =>
  qualityOf(p, roles, target).notes.map((n) => n.key);

describe('the first look at the file', () => {
  it('says so when everything is fine', () => {
    const q = qualityOf(file([col('a'), col('b')]));
    expect(q.notes.map((n) => n.key)).toEqual(['complete']);
    expect(q.notes[0]?.level).toBe('good');
    expect(q.complete).toBe(1);
  });

  it('counts empty cells across the whole file and names sparse columns', () => {
    const p = file([col('a', { missing: 500, missingPct: 0.5 }), col('b')]);
    const q = qualityOf(p);
    expect(q.complete).toBeCloseTo(0.75);
    expect(keys(p)).toContain('sparse');
    expect(q.notes[0]?.text).toContain('75.0%');
  });

  it('notes repeats, identifiers, constants and a small file', () => {
    const p = file([col('id', { idLike: true }), col('flag', { constant: true })], {
      rows: 120,
      duplicates: 1,
    });
    expect(keys(p)).toEqual(expect.arrayContaining(['duplicates', 'ids', 'constant', 'small']));
    expect(qualityOf(p).notes.find((n) => n.key === 'duplicates')?.text).toBe(
      '1 row repeats an earlier row.',
    );
  });

  it('does not mention columns the person has already left out', () => {
    const p = file([col('id', { idLike: true }), col('a')]);
    expect(keys(p, { id: 'exclude' })).not.toContain('ids');
  });

  it('spots numbers stored as text and signs that stand for missing', () => {
    const p = file([
      col('charges', { dtype: 'string', numberLike: true }),
      col('job', { dtype: 'string', markers: [{ value: '?', count: 3 }] }),
    ]);
    expect(keys(p)).toEqual(expect.arrayContaining(['numbers-as-text', 'stand-ins']));
  });

  it('judges the class balance from the smallest class', () => {
    const rows = (a: number, b: number) => ({ name: 'y', classes: [{ count: a }, { count: b }] });
    const level = (a: number, b: number) =>
      qualityOf(file([col('x')]), {}, rows(a, b)).notes.find((n) => n.key === 'classes')?.level;
    expect(level(500, 500)).toBe('good');
    expect(level(800, 200)).toBe('note');
    expect(level(950, 50)).toBe('warn');
  });
});
