// Input_Set and comparisonId (Requirements 6.1, 16.10). The ID depends only on the
// Input_Set; `requireComparable` is not part of it (SC-4).
import type { ComparisonKind } from '@simtj/contracts';
import { canonicalJson, sha256Hex } from '@simtj/contracts';
import { COMPARISON_ALGORITHM_VERSION, type CreateComparisonRequest } from '../contract-gaps.js';
import type { ComparisonId, ProjectId, RunId } from '../ids.js';
import { sortUtf16 } from '../request/validate-create.js';

export interface InputSet {
  projectId: ProjectId;
  baselineRunId: RunId;
  comparisonRunIds: RunId[];
  comparisonKind: ComparisonKind;
  algorithmVersion: typeof COMPARISON_ALGORITHM_VERSION;
}

export function buildInputSet(r: CreateComparisonRequest): InputSet {
  return {
    projectId: r.projectId,
    baselineRunId: r.baselineRunId,
    comparisonRunIds: sortUtf16(r.comparisonRunIds),
    comparisonKind: r.comparisonKind ?? 'STREET_CHANGE',
    algorithmVersion: COMPARISON_ALGORITHM_VERSION,
  };
}

/** `cmp-` plus the first 26 hex characters (104 bits) of sha256 over the canonical JSON. */
export function deriveComparisonId(s: InputSet): ComparisonId {
  return `cmp-${sha256Hex(new TextEncoder().encode(canonicalJson(s))).slice(0, 26)}`;
}
