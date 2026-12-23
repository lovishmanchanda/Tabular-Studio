import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { choose } from '../src/pipeline/models';
import type { RunRecord } from '../src/runs/records';
import { SCREENS } from '../src/screens';
import { MARKS, TIPS, nextAction, type GuideState } from '../src/state/guide';
import { initialProject, type ProjectState } from '../src/state/project';
import { col, profileOf } from './helpers';

const src = path.resolve(import.meta.dirname, '../src');
const sources = fs
  .readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.tsx'))
  .map((f) => fs.readFileSync(path.join(src, f), 'utf8'))
  .join('\n');
const css = fs.readFileSync(path.join(src, 'styles/app.css'), 'utf8');

const churn = (patch: Partial<ProjectState> = {}): ProjectState => ({
  ...initialProject(),
  goal: 'category',
  roles: { age: 'feature', plan: 'feature', left: 'target' },
  dataset: {
    name: 'churn.csv',
    source: 'sample',
    settings: {},
    profile: profileOf(
      [
        col('age', 'float', { missing: 5, missingPct: 0.05 }),
        col('plan', 'category'),
        col('left', 'category', { unique: 2 }),
      ],
      { duplicates: 3 },
    ),
  },
  ...patch,
});
const at = (patch: Partial<ProjectState> = {}, more: Partial<GuideState> = {}): GuideState => ({
  project: churn(patch),
  runs: [],
  busy: false,
  misread: false,
  ...more,
});
const run = { runId: 'r', status: 'succeeded', testAccess: [] } as unknown as RunRecord;

describe('the guide', () => {
  it('has a short explanation for every screen, in plain words', () => {
    for (const { id } of SCREENS) {
      const { about, actions = [] } = TIPS[id];
      expect(about.length, id).toBeLessThan(200);
      for (const { text } of actions) expect(text, id).toMatch(/[.]$/);
    }
  });

  it('points only at controls that exist, and each is outlined', () => {
    for (const mark of MARKS) {
      expect(sources, mark).toMatch(new RegExp(`data-guide-for=("${mark}"|\\{[^}]*'${mark}')`));
      expect(css, mark).toContain(`.shell[data-guide='${mark}'] [data-guide-for='${mark}']`);
    }
  });

  it('asks for what is left to do, then for Next', () => {
    expect(nextAction('tidy', at()).mark).toBe('tidy');
    const tidy = { dropDuplicates: true, dropMissingTarget: false, dropColumns: [] };
    expect(nextAction('tidy', at({ tidy })).mark).toBe('next');
    expect(nextAction('explore', at()).mark).toBe('next');
  });

  it('has a misread file put right before anything else', () => {
    expect(nextAction('data', at({}, { misread: true })).mark).toBe('suggestion');
    expect(nextAction('data', at()).mark).toBe('next');
    expect(nextAction('data', at({ dataset: null })).mark).toBe('file');
  });

  it('has the columns scaled before models that need it, then trains, then waits', () => {
    const scaled = {
      prepare: [{ id: 'p1', type: 'scale' as const, params: {} }],
      model: choose('dummy'),
    };
    expect(nextAction('model', at()).mark).toBe('scale');
    expect(nextAction('model', at(scaled)).mark).toBe('several');
    // predicting a number, none of the first models needs it
    expect(nextAction('model', at({ goal: 'number' })).mark).toBe('several');
    expect(nextAction('train', at(scaled, { busy: true }))).not.toHaveProperty('mark');
    expect(nextAction('train', at(scaled, { busy: true, runs: [run] })).text).toMatch(/Wait/);
    expect(nextAction('train', at(scaled, { runs: [run] })).mark).toBe('next');
  });
});
