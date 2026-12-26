import type { ColumnProfile } from '@tabular-studio/engine-client';
import { count, percent } from '../components/ui';
import type { ProjectState, TidyChoices } from '../state/project';

/** One thing the Tidy screen offers to fix. */
export interface TidyFix {
  key: string;
  title: string;
  detail: string;
  /** Whether it is chosen now. */
  on: boolean;
  /** Set when no model can be trained without it. */
  required?: true;
  /** The choices with this fix switched on or off. */
  set: (tidy: TidyChoices, on: boolean) => TidyChoices;
}

/** A column nobody can learn from is mostly empty from here. */
const MOSTLY_EMPTY = 0.6;

/** The fixes that suit the open file. None of them learns anything from the data. */
export function tidyFixes({ dataset, roles, goal, tidy }: ProjectState): TidyFix[] {
  if (!dataset) return [];
  const { rows, duplicates, columns } = dataset.profile;
  const fixes: TidyFix[] = [];
  if (duplicates > 0)
    fixes.push({
      key: 'dupes',
      title: `${count(duplicates)} duplicate rows`,
      detail: `Identical rows count twice and can end up on both sides of the split. Removing them leaves ${count(rows - duplicates)} rows.`,
      on: tidy.dropDuplicates,
      set: (t, on) => ({ ...t, dropDuplicates: on }),
    });
  const target = columns.find((c) => roles[c.name] === 'target');
  if (goal !== 'groups' && target && target.missing > 0)
    fixes.push({
      key: 'target',
      title: `${count(target.missing)} rows have no value to predict`,
      detail: `${percent(target.missingPct)} of the rows. A model cannot learn from a row with no answer.`,
      on: tidy.dropMissingTarget,
      required: true,
      set: (t, on) => ({ ...t, dropMissingTarget: on }),
    });

  const removal = (c: ColumnProfile, title: string, detail: string): TidyFix => ({
    key: `drop-${c.name}`,
    title,
    detail,
    on: tidy.dropColumns.includes(c.name),
    set: (t, on) => {
      const others = t.dropColumns.filter((name) => name !== c.name);
      return { ...t, dropColumns: on ? [...others, c.name] : others };
    },
  });
  const removable = columns.filter(
    (c) => roles[c.name] !== 'target' && roles[c.name] !== 'reference',
  );
  return [
    ...fixes,
    ...removable
      .filter((c) => c.constant)
      .map((c) =>
        removal(
          c,
          `“${c.name}” has the same value in every row`,
          'A column that never changes tells the model nothing.',
        ),
      ),
    ...removable
      .filter((c) => !c.constant && c.missingPct > MOSTLY_EMPTY)
      .map((c) =>
        removal(
          c,
          `“${c.name}” is ${percent(c.missingPct)} empty`,
          'Too little is known to learn from it. Removing the column is usually safer than guessing the rest.',
        ),
      ),
  ];
}

/** The choices with every fix switched on. */
export const withAllFixes = (tidy: TidyChoices, fixes: readonly TidyFix[]): TidyChoices =>
  fixes.reduce((choices, fix) => fix.set(choices, true), tidy);
