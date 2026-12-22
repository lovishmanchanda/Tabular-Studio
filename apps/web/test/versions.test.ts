import { plainLabel } from '../src/state/suggestions';
import { CODE_TEMPLATES, nodeSpec } from '@tabular-studio/registry';
import type { DatasetProfile } from '@tabular-studio/engine-client';
import { validatePipeline } from '@tabular-studio/schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildEarlyPipeline } from '../src/pipeline/build';
import { projectWith, stepsOf } from '../src/pipeline/versions';
import { codeStepsOf, parseProjectFile, projectFromFile, toProjectFile } from '../src/project/file';
import { loadSaved, saveNow, useSave, useStorage } from '../src/state/persist';
import {
  initialProject,
  useProject,
  type PrepareStep,
  type ProjectState,
} from '../src/state/project';
import { memoryKv } from '../src/state/storage';
import { recordEdit, revertTo, useHistory } from '../src/state/suggestions';
import { useUi } from '../src/state/ui';

const profile: DatasetProfile = {
  rows: 100,
  columnCount: 3,
  duplicates: 0,
  memoryMB: 1,
  columns: [
    {
      name: 'a',
      dtype: 'float',
      missing: 0,
      missingPct: 0,
      unique: 90,
      uniquePct: 0.9,
      constant: false,
      idLike: false,
    },
    {
      name: 'city',
      dtype: 'category',
      missing: 0,
      missingPct: 0,
      unique: 3,
      uniquePct: 0.03,
      constant: false,
      idLike: false,
    },
    {
      name: 'y',
      dtype: 'float',
      missing: 0,
      missingPct: 0,
      unique: 90,
      uniquePct: 0.9,
      constant: false,
      idLike: false,
    },
  ],
};

const step = (
  id: string,
  type: PrepareStep['type'],
  params: Record<string, unknown>,
): PrepareStep => ({
  id,
  type,
  params: Object.fromEntries(
    Object.entries(params).map(([k, v]) => [k, { value: v as never, source: 'user' as const }]),
  ),
});

const base = (prepare: PrepareStep[] = []): ProjectState => ({
  ...initialProject(),
  goal: 'number',
  dataset: { name: 'x.csv', source: 'file', settings: {}, profile },
  roles: { a: 'feature', city: 'feature', y: 'target' },
  prepare,
});

const code = (id: string, extra: Record<string, unknown> = {}): PrepareStep =>
  step(id, 'custom_code', {
    code: 'def transform(df):\n    return df\n',
    mode: 'each',
    placement: 'end',
    ...extra,
  });

describe('the user’s own code in the pipeline', () => {
  const types = (p: ProjectState): string[] =>
    buildEarlyPipeline(p).pipeline.nodes.map((n) => n.id);

  it('runs after the split, and before encoding or at the end as chosen', () => {
    const encode = step('p1', 'encode', { columns: ['city'], method: 'onehot' });
    const scale = step('p2', 'scale', { method: 'standard' });
    expect(types(base([encode, scale, code('p3')]))).toEqual(['n0', 'n1', 'p1', 'p2', 'p3']);
    expect(types(base([encode, scale, code('p3', { placement: 'before_encoding' })]))).toEqual([
      'n0',
      'n1',
      'p3',
      'p1',
      'p2',
    ]);
  });

  it('builds a pipeline that passes the checks, with fit_on set, for every mode', () => {
    for (const mode of ['each', 'train', 'learn']) {
      const { pipeline, issues } = buildEarlyPipeline(base([code('p1', { mode })]));
      expect(issues, mode).toEqual([]);
      expect(validatePipeline(pipeline).ok, mode).toBe(true);
      expect(pipeline.nodes.find((n) => n.id === 'p1')?.fit_on).toBe('train');
    }
  });

  it('is described by its mode in the list of steps', () => {
    const steps = stepsOf(base([code('p1', { mode: 'train' })]));
    expect(steps.map((s) => s.title)).toContain(`${nodeSpec('custom_code').label} (train)`);
    expect(steps[0]?.title).toMatch(/^Load/i);
  });

  it('is found in a project file, so the code can be read before it runs', () => {
    const project = base([step('p1', 'scale', {}), code('p2')]);
    expect(codeStepsOf(project).map((s) => s.id)).toEqual(['p2']);
    const text = JSON.stringify(toProjectFile(project));
    const parsed = parseProjectFile(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(codeStepsOf(projectFromFile(parsed.file).project)).toHaveLength(1);
    expect(codeStepsOf(base([step('p1', 'scale', {})]))).toEqual([]);
  });

  it('has templates that name a mode and a function the engine needs', () => {
    const ids = CODE_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of CODE_TEMPLATES) {
      expect(['each', 'train', 'learn']).toContain(t.mode);
      expect(['end', 'before_encoding']).toContain(t.placement);
      expect(t.code).toMatch(/def transform\(/);
      if (t.mode === 'learn') expect(t.code).toMatch(/def fit\(/);
      expect(t.tasks.length).toBeGreaterThan(0);
    }
    expect(ids).toContain('smote');
  });
});

describe('versions', () => {
  beforeEach(() => {
    useProject.setState(base());
    useHistory.setState({ stack: [], last: null });
  });

  it('puts a snapshot’s choices into a project, keeping the file and the goal', () => {
    const before = base([step('p1', 'scale', {})]);
    const later = { ...before, prepare: [], goal: 'number' as const };
    const shown = projectWith(later, {
      roles: before.roles,
      tidy: before.tidy,
      split: before.split,
      metric: before.metric,
      prepare: before.prepare,
      dismissed: [],
      model: null,
      loadSettings: {},
    });
    expect(shown.prepare).toHaveLength(1);
    expect(shown.dataset).toBe(later.dataset);
  });

  it('goes back to any earlier version, and the way back is kept too', async () => {
    const one = step('p1', 'scale', { method: 'standard' });
    const two = step('p2', 'scale', { method: 'robust' });
    recordEdit('Add scaling'); // the choices before: none
    useProject.setState({ prepare: [one] });
    recordEdit('Change the scaling'); // before: [one]
    useProject.setState({ prepare: [two] });

    await revertTo(0);
    expect(useProject.getState().prepare).toEqual([]);
    const stack = useHistory.getState().stack;
    expect(stack).toHaveLength(3);
    expect(stack[2]?.label).toMatch(/Going back to before “Add scaling”/);
    expect(stack[2]?.before.prepare).toEqual([two]); // what it was when going back began

    await revertTo(2); // undo the going back
    expect(useProject.getState().prepare).toEqual([two]);
    await revertTo(1); // and the middle version is still there
    expect(useProject.getState().prepare).toEqual([one]);
  });

  it('ignores a version that does not exist', async () => {
    useProject.setState({ prepare: [step('p1', 'scale', {})] });
    await revertTo(7);
    expect(useProject.getState().prepare).toHaveLength(1);
    expect(useHistory.getState().stack).toHaveLength(0);
  });

  it('records when each change was made', () => {
    recordEdit('Something');
    expect(Date.parse(useHistory.getState().stack[0]?.at ?? '')).not.toBeNaN();
  });
});

describe('versions are saved with the project', () => {
  beforeEach(() => {
    useStorage(memoryKv());
    useSave.setState({ status: 'nothing', at: null });
    useUi.setState({ completed: [], screen: 'project' });
  });

  it('keeps the earlier versions across a reload, newest last, and at most a few dozen', async () => {
    useProject.setState({ ...base(), name: 'Homes' });
    useHistory.setState({
      stack: Array.from({ length: 60 }, (_, i) => ({
        label: `Edit ${i}`,
        before: { ...base(), loadSettings: {}, model: null, dismissed: [] },
      })).map((s) => ({
        label: s.label,
        before: {
          roles: s.before.roles,
          tidy: s.before.tidy,
          split: s.before.split,
          metric: s.before.metric,
          prepare: s.before.prepare,
          dismissed: [],
          model: null,
          loadSettings: {},
        },
      })),
      last: null,
    });
    await saveNow();
    const saved = await loadSaved();
    expect(saved?.history).toHaveLength(40);
    expect(saved?.history?.[39]?.label).toBe('Edit 59');
  });
});

describe('version labels', () => {
  it('never nest "Going back to before" inside itself', () => {
    expect(plainLabel('Fill with the average')).toBe('Fill with the average');
    expect(plainLabel('Going back to before “Remove your own code”')).toBe('Remove your own code');
    expect(plainLabel('Going back to before “Going back to before “Remove your own code””')).toBe(
      'Remove your own code',
    );
  });
});
