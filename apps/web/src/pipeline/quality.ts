import type { DatasetProfile } from '@tabular-studio/engine-client';

export interface QualityNote {
  key: string;
  level: 'good' | 'note' | 'warn';
  text: string;
}

export interface Quality {
  rows: number;
  columns: number;
  /** Share of cells that have a value, 0 to 1. */
  complete: number;
  notes: QualityNote[];
}

const list = (names: string[], shown = 4): string =>
  names.length <= shown
    ? names.map((n) => `“${n}”`).join(', ')
    : `${names
        .slice(0, shown)
        .map((n) => `“${n}”`)
        .join(', ')} and ${names.length - shown} more`;

const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/**
 * What a first look at the file shows: how complete it is, what repeats, what is probably an
 * identifier, numbers stored as text, stand-ins for missing values, and how even the classes are.
 * Everything comes from the profile of the file as it was read, so no model has seen it yet.
 */
export function qualityOf(
  profile: DatasetProfile,
  roles: Record<string, string> = {},
  target?: { name: string; classes?: { count: number }[] },
): Quality {
  const cells = Math.max(1, profile.rows * Math.max(1, profile.columns.length));
  const empty = profile.columns.reduce((sum, c) => sum + c.missing, 0);
  const notes: QualityNote[] = [];
  const kept = profile.columns.filter((c) => roles[c.name] !== 'exclude');

  notes.push(
    empty === 0
      ? { key: 'complete', level: 'good', text: 'Every cell has a value.' }
      : {
          key: 'complete',
          level: empty / cells > 0.1 ? 'warn' : 'note',
          text: `${(100 - (100 * empty) / cells).toFixed(1)}% of the cells have a value (${plural(empty, 'empty cell')}).`,
        },
  );
  const sparse = profile.columns.filter((c) => c.missingPct > 0.4).map((c) => c.name);
  if (sparse.length > 0)
    notes.push({
      key: 'sparse',
      level: 'warn',
      text: `More than 40% is empty in ${list(sparse)}. Filling would invent most of the values.`,
    });
  if (profile.duplicates > 0)
    notes.push({
      key: 'duplicates',
      level: profile.duplicates / Math.max(1, profile.rows) > 0.01 ? 'warn' : 'note',
      text: `${plural(profile.duplicates, 'row')} repeat${profile.duplicates === 1 ? 's' : ''} an earlier row.`,
    });
  const ids = kept.filter((c) => c.idLike).map((c) => c.name);
  if (ids.length > 0)
    notes.push({
      key: 'ids',
      level: 'note',
      text: `${list(ids)} look${ids.length === 1 ? 's' : ''} like ${ids.length === 1 ? 'an identifier' : 'identifiers'}: a different value on almost every row.`,
    });
  const constant = kept.filter((c) => c.constant).map((c) => c.name);
  if (constant.length > 0)
    notes.push({
      key: 'constant',
      level: 'note',
      text: `${list(constant)} never change${constant.length === 1 ? 's, so it tells' : ', so they tell'} the model nothing.`,
    });
  const asText = profile.columns.filter((c) => c.numberLike).map((c) => c.name);
  if (asText.length > 0)
    notes.push({
      key: 'numbers-as-text',
      level: 'warn',
      text: `${list(asText)} ${asText.length === 1 ? 'is' : 'are'} read as text, but almost every value is a number. A stray word or a blank space is probably the cause.`,
    });
  const standIns = profile.columns.filter((c) => (c.markers ?? []).length > 0).map((c) => c.name);
  if (standIns.length > 0)
    notes.push({
      key: 'stand-ins',
      level: 'warn',
      text: `${list(standIns)} hold${standIns.length === 1 ? 's' : ''} a sign such as ? or - that probably means “missing”.`,
    });
  if (profile.rows < 500)
    notes.push({
      key: 'small',
      level: 'note',
      text: `Only ${plural(profile.rows, 'row')}: scores will swing a lot from one split to the next.`,
    });
  const counts = target?.classes?.map((c) => c.count) ?? [];
  if (counts.length >= 2) {
    const total = counts.reduce((a, b) => a + b, 0);
    const smallest = Math.min(...counts) / Math.max(1, total);
    notes.push({
      key: 'classes',
      level: smallest < 0.1 ? 'warn' : smallest < 0.25 ? 'note' : 'good',
      text:
        smallest >= 0.25
          ? `The classes are fairly even (the smallest is ${Math.round(smallest * 100)}% of the rows).`
          : `The smallest class is ${smallest < 0.01 ? 'under 1' : Math.round(smallest * 100)}% of the rows, so a model can look accurate by always guessing the common one.`,
    });
  }
  return {
    rows: profile.rows,
    columns: profile.columns.length,
    complete: 1 - empty / cells,
    notes,
  };
}
