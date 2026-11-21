// Merge summary (Requirement 17.24). `operationTargetKey` comes from `@simtj/contracts`: the editor
// declares no target key of its own (17.25).
import { operationTargetKey, type Operation } from '@simtj/contracts';

export interface MergeSummary {
  readonly keptCount: number;
  readonly replacedCount: number;
  readonly addedCount: number;
}

/**
 * `replacedCount` is the number of source operations whose target key appears among the candidate
 * operations, `keptCount` the other source operations, `addedCount` the candidate operations.
 */
export function mergeSummary(
  source: readonly Operation[],
  candidate: readonly Operation[],
): MergeSummary {
  const candidateKeys = new Set<string>();
  for (const op of candidate) candidateKeys.add(operationTargetKey(op));
  let replacedCount = 0;
  for (const op of source) {
    if (candidateKeys.has(operationTargetKey(op))) replacedCount += 1;
  }
  return {
    keptCount: source.length - replacedCount,
    replacedCount,
    addedCount: candidate.length,
  };
}
