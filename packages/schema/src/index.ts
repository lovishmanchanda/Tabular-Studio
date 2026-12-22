import { validateGraph } from './graph';
import { validateParams } from './params';
import type { ValidationResult } from './issues';
import { validateStructure } from './structure';
import type { TabularStudioPipeline } from './generated/pipeline';

export type { TabularStudioPipeline, Node as PipelineNode, Param } from './generated/pipeline';
export { ISSUE_CODES, type Issue, type IssueCode, type ValidationResult } from './issues';
export { validateGraph } from './graph';
export { validateParams } from './params';
export { validateStructure } from './structure';
export {
  ENGINE_EPOCH,
  canonicalJson,
  datasetKey,
  effectiveParams,
  nodeHashes,
  nodeStatuses,
  sha256,
  shortHash,
  type NodeStatus,
} from './hash';

/**
 * Checks a pipeline file completely: first its shape, then the rules that need the whole graph.
 * Graph and setting checks only run on a file whose shape is valid.
 */
export function validatePipeline(data: unknown): ValidationResult {
  const structural = validateStructure(data);
  if (structural.length > 0) return { ok: false, issues: structural };
  const pipeline = data as TabularStudioPipeline;
  const issues = [...validateGraph(pipeline), ...validateParams(pipeline)];
  return { ok: issues.length === 0, issues };
}
