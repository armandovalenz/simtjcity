// Feature: 2d-editor, Property 55: The Proposal_Preview is the contract merge, and the summary counts add up
import {
  CURRENT_SCHEMA_VERSION,
  mergeCandidateOperations,
  operationTargetKey,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbMergeCase, patchSetOf, proposalOf } from '../testing/proposals';
import { mergeSummary } from './merge-summary';
import { buildProposalPreview } from './proposal-preview';

describe('Feature: 2d-editor', () => {
  it('Property 55: The Proposal_Preview is the contract merge, and the summary counts add up (Validates: Requirements 17.7, 17.24, 17.26)', () => {
    fc.assert(
      fc.property(arbMergeCase, fc.constantFrom('net-unit-0001', 'net-other-0002'), (c, net) => {
        const loaded = patchSetOf(c.source);
        const proposal = proposalOf([c.candidate], { baseNetworkRevisionId: net });
        const preview = buildProposalPreview(loaded, proposal, 'c1');
        // Element for element the contract merge, not normalized.
        expect(preview.operations).toEqual(mergeCandidateOperations(c.source, c.candidate));
        expect(preview.baseNetworkRevisionId).toBe(loaded.baseNetworkRevisionId);
        expect(preview.schemaVersion).toBe(CURRENT_SCHEMA_VERSION.PatchSet);
        const summary = mergeSummary(c.source, c.candidate);
        const candidateKeys = new Set(c.candidate.map(operationTargetKey));
        expect(summary.keptCount + summary.replacedCount).toBe(c.source.length);
        expect(summary.keptCount + summary.addedCount).toBe(preview.operations.length);
        expect(summary.replacedCount).toBe(
          c.source.filter((op) => candidateKeys.has(operationTargetKey(op))).length,
        );
      }),
    );
  });
});
