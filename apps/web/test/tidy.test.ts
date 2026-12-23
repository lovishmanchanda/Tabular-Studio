import { describe, expect, it } from 'vitest';
import { tidyFixes, withAllFixes } from '../src/pipeline/tidy';
import { initialProject, type ProjectState } from '../src/state/project';
import { col, profileOf } from './helpers';

const project: ProjectState = {
  ...initialProject(),
  goal: 'number',
  roles: { km: 'feature', country: 'feature', note: 'feature', minutes: 'target' },
  dataset: {
    name: 'deliveries.csv',
    source: 'file',
    settings: {},
    profile: profileOf(
      [
        col('km'),
        col('country', 'category', { constant: true }),
        col('note', 'category', { missingPct: 0.94 }),
        col('minutes', 'float', { missing: 4, missingPct: 0.04 }),
      ],
      { duplicates: 7 },
    ),
  },
};

describe('the Tidy screen', () => {
  it('offers a fix for each problem it finds', () => {
    expect(tidyFixes(project).map((f) => f.key)).toEqual([
      'dupes',
      'target',
      'drop-country',
      'drop-note',
    ]);
  });

  it('applies all of them together, and each can be switched off again', () => {
    const all = withAllFixes(project.tidy, tidyFixes(project));
    expect(all).toEqual({
      dropDuplicates: true,
      dropMissingTarget: true,
      dropColumns: ['country', 'note'],
    });
    const after = tidyFixes({ ...project, tidy: all });
    expect(after.every((f) => f.on)).toBe(true);
    expect(after.find((f) => f.key === 'drop-country')?.set(all, false).dropColumns).toEqual([
      'note',
    ]);
  });

  it('never offers to remove the column to predict', () => {
    const roles = { ...project.roles, minutes: 'feature' as const, country: 'target' as const };
    expect(tidyFixes({ ...project, roles }).map((f) => f.key)).not.toContain('drop-country');
  });
});
