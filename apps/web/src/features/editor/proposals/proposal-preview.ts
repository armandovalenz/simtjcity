// Proposal_Preview (Requirements 17.7, 17.9, 17.13 to 17.15, 17.25, 17.26; ED-15). The preview is
// the contract merge, literally: not normalized, so it equals the patch set the Approval_Endpoint
// writes. The editor declares no merge rule.
import {
  CURRENT_SCHEMA_VERSION,
  mergeCandidateOperations,
  type PatchSet,
  type PlanningCandidate,
  type PlanningProposal,
} from '@simtj/contracts';
import type { ValidationResult } from '@simtj/scenario-engine';

export function findCandidate(
  proposal: PlanningProposal,
  candidateId: string,
): PlanningCandidate | null {
  return proposal.candidates.find((c) => c.candidateId === candidateId) ?? null;
}

/**
 * `loaded` is the loaded scenario version's patch set (not the Working_Patch_Set), because the
 * Approval_Endpoint merges onto the stored source version. Throws when the candidate is unknown;
 * callers check `findCandidate` first.
 */
export function buildProposalPreview(
  loaded: PatchSet,
  proposal: PlanningProposal,
  candidateId: string,
): PatchSet {
  const candidate = findCandidate(proposal, candidateId);
  if (candidate === null) throw new Error('unknown candidate');
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
    baseNetworkRevisionId: loaded.baseNetworkRevisionId,
    operations: mergeCandidateOperations(loaded.operations, candidate.operations),
  };
}

/** True when the candidate was made for another network revision than the loaded version's (17.9). */
export function hasNetworkMismatch(loaded: PatchSet, proposal: PlanningProposal): boolean {
  return proposal.baseNetworkRevisionId !== loaded.baseNetworkRevisionId;
}

export type ApproveControlState =
  | { readonly kind: 'absent' }
  | { readonly kind: 'disabled'; readonly reason: 'networkMismatch' }
  | { readonly kind: 'disabled'; readonly reason: 'invalid'; readonly errorCount: number }
  | { readonly kind: 'enabled' };

/** The rule table of "Approve as new version" (17.9, 17.13 to 17.15). */
export function approveControlState(input: {
  readonly allowed: boolean;
  readonly validation: ValidationResult;
  readonly networkMismatch: boolean;
}): ApproveControlState {
  if (!input.allowed) return { kind: 'absent' };
  if (input.networkMismatch) return { kind: 'disabled', reason: 'networkMismatch' };
  if (!input.validation.valid) {
    return {
      kind: 'disabled',
      reason: 'invalid',
      errorCount: input.validation.issues.filter((i) => i.severity === 'ERROR').length,
    };
  }
  return { kind: 'enabled' };
}
