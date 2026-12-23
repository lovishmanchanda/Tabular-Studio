import type { LoadSettings } from '@tabular-studio/engine-client';
import { MODELS } from '../pipeline/models';
import { SCREENS, type ScreenId } from '../screens';
import {
  PREPARE_TYPES,
  initialProject,
  type PrepareStep,
  type ProjectState,
} from '../state/project';

/**
 * The project file: the choices made so far, without the data. Open it, add the same data file
 * again, and the choices are back. It is plain JSON, so it can be shared or kept in version control.
 */
export interface ProjectFile {
  tabularStudioProject: 1;
  savedAt: string;
  project: Pick<
    ProjectState,
    | 'name'
    | 'topic'
    | 'goal'
    | 'roles'
    | 'tidy'
    | 'split'
    | 'seed'
    | 'metric'
    | 'prepare'
    | 'model'
    | 'validation'
  > & {
    dataset: { name: string; settings: LoadSettings } | null;
  };
}

export function toProjectFile(state: ProjectState, now = new Date()): ProjectFile {
  const {
    name,
    topic,
    goal,
    roles,
    tidy,
    split,
    seed,
    dataset,
    metric,
    prepare,
    model,
    validation,
  } = state;
  return {
    tabularStudioProject: 1,
    savedAt: now.toISOString(),
    project: {
      name,
      topic,
      goal,
      roles,
      tidy,
      split,
      seed,
      metric,
      prepare,
      model,
      validation,
      dataset: dataset ? { name: dataset.name, settings: dataset.settings } : null,
    },
  };
}

/** The steps of a project that run Python code. Code that came in a file is read before it runs. */
export const codeStepsOf = (project: { prepare: PrepareStep[] }): PrepareStep[] =>
  project.prepare.filter((s) => s.type === 'custom_code');

export type ParsedProjectFile = { ok: true; file: ProjectFile } | { ok: false; reason: string };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A project file holds choices, not data, so anything bigger than this is not one. */
export const MAX_PROJECT_FILE_CHARS = 2_000_000;

const ROLES = ['feature', 'target', 'exclude', 'reference'];
const STRATEGIES = ['random', 'stratified', 'group', 'time', 'none'];
const isParams = (v: unknown): boolean =>
  isObject(v) && Object.values(v).every((p) => isObject(p) && 'value' in p);

/** Why the choices in a project file cannot be used, or null when they look right. */
function problemWith(p: Record<string, unknown>): string | null {
  if (typeof p['name'] !== 'string' || p['name'].length > 200)
    return 'The project file has no usable name.';
  if (p['goal'] !== null && !['number', 'category', 'groups'].includes(p['goal'] as string))
    return 'The project file has an unknown goal.';
  if (!isObject(p['roles']) || !isObject(p['tidy']) || !isObject(p['split']))
    return 'The project file is missing its choices.';
  if (!Object.values(p['roles']).every((r) => ROLES.includes(r as string)))
    return 'The project file gives a column an unknown role.';
  const split = p['split'];
  if (
    !STRATEGIES.includes(split['strategy'] as string) ||
    !Array.isArray(split['ratios']) ||
    split['ratios'].length !== 3 ||
    !split['ratios'].every((x) => typeof x === 'number' && x >= 0 && x <= 1)
  )
    return 'The project file has an invalid split.';
  if (p['prepare'] !== undefined) {
    const steps = p['prepare'];
    if (
      !Array.isArray(steps) ||
      !steps.every(
        (x) =>
          isObject(x) &&
          typeof x['id'] === 'string' &&
          (PREPARE_TYPES as readonly string[]).includes(x['type'] as string) &&
          isParams(x['params']),
      )
    )
      return 'The project file has an invalid preparation step.';
  }
  const model = p['model'];
  if (model !== undefined && model !== null) {
    if (
      !isObject(model) ||
      !MODELS.some((m) => m.id === model['algorithm']) ||
      !isParams(model['params'])
    )
      return 'The project file names a model this version does not know.';
  }
  return null;
}

export function parseProjectFile(text: string): ParsedProjectFile {
  if (text.length > MAX_PROJECT_FILE_CHARS)
    return { ok: false, reason: 'This file is too big to be a Tabular Studio project file.' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      ok: false,
      reason: 'This is not a Tabular Studio project file (it is not valid JSON).',
    };
  }
  // `noesisProject` marks files saved before the app was renamed.
  const marked = isObject(raw) && (raw['tabularStudioProject'] === 1 || raw['noesisProject'] === 1);
  if (!isObject(raw) || !marked || !isObject(raw['project'])) {
    return { ok: false, reason: 'This is not a Tabular Studio project file.' };
  }
  const problem = problemWith(raw['project']);
  if (problem) return { ok: false, reason: problem };
  return { ok: true, file: raw as unknown as ProjectFile };
}

/** What a project file describes: choices restored, data not yet added, and how to read it. */
export function projectFromFile(file: ProjectFile): {
  project: ProjectState;
  completed: ScreenId[];
  screen: ScreenId;
  settings: LoadSettings;
} {
  const base = initialProject();
  const p = file.project;
  const project: ProjectState = {
    ...base,
    name: p.name,
    topic: typeof p.topic === 'string' ? p.topic : '',
    goal: p.goal,
    roles: p.roles,
    tidy: { ...base.tidy, ...p.tidy },
    split: { ...base.split, ...p.split },
    seed: typeof p.seed === 'number' ? p.seed : base.seed,
    metric: typeof p.metric === 'string' ? p.metric : null,
    prepare: Array.isArray(p.prepare) ? p.prepare : [],
    model: p.model ?? null,
    validation: p.validation ?? base.validation,
    dataset: null,
  };
  // The project screen is done when a goal was chosen; the data must be added again.
  const completed: ScreenId[] = p.goal ? ['project'] : [];
  const screen = SCREENS.find((s) => s.id === (p.goal ? 'data' : 'project'))?.id ?? 'project';
  const settings = isObject(p.dataset?.settings) ? p.dataset.settings : {};
  return { project, completed, screen, settings };
}

export function downloadName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || 'project'}.tabular-studio.json`;
}
