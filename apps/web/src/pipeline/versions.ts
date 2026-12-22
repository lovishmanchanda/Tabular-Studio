import { nodeSpec } from '@tabular-studio/registry';
import type { PipelineNode } from '@tabular-studio/schema';
import type { ProjectState } from '../state/project';
import { buildEarlyPipeline } from './build';
import type { Editable } from './apply';

/** The project as it was when `choices` were made: the same file and goal, those choices. */
export function projectWith(project: ProjectState, choices: Editable): ProjectState {
  return {
    ...project,
    roles: choices.roles,
    tidy: choices.tidy,
    split: choices.split,
    metric: choices.metric,
    prepare: choices.prepare,
    dismissed: choices.dismissed,
    model: choices.model,
  };
}

const list = (value: unknown): string =>
  Array.isArray(value)
    ? value.length > 2
      ? `${value.slice(0, 2).join(', ')} and ${value.length - 2} more`
      : value.join(', ')
    : '';

/** A short name for a step, for a list of steps: what it is and which columns it works on. */
export function stepTitle(node: PipelineNode): string {
  const label = nodeSpec(node.type).label;
  const p = (name: string): unknown => node.params[name]?.value;
  const detail =
    node.type === 'derive_feature'
      ? String(p('newName') ?? '')
      : node.type === 'custom_code'
        ? String(p('mode') ?? '')
        : node.type === 'split'
          ? String(p('strategy') ?? '')
          : list(p('columns') ?? p('sourceColumns'));
  return detail ? `${label} (${detail})` : label;
}

export interface StepChoice {
  id: string;
  title: string;
}

/** The steps up to the split and after it, in the order they run, as the data window lists them. */
export function stepsOf(project: ProjectState): StepChoice[] {
  if (!project.dataset || !project.goal) return [];
  try {
    return buildEarlyPipeline(project).pipeline.nodes.map((n) => ({
      id: n.id,
      title: stepTitle(n),
    }));
  } catch {
    return [];
  }
}
