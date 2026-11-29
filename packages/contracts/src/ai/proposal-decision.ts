// Helper proposal decision Contracts (DC-55, Requirement 17 of ai-planning-agent): the
// reject endpoint `POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/
// {candidateId}/reject` and the Decision_Record view.
//
// Neither carries `schemaVersion` (DC-9): both are request or response views. The
// proposal, candidate and project come from the path, and the caller from the
// authenticated identity, so the reject body holds nothing and a field in it is an
// undeclared property. The decision is a record of `ACCEPTED` or `REJECTED` only; it
// never creates a scenario version, which only the Approval_Endpoint does.
import { z } from 'zod';
import { PROPOSAL_DECISIONS } from '../constants/planning.js';
import { CandidateIdSchema, ID_SCHEMAS, UuidSchema } from '../primitives/ids.js';
import { UtcTimestampSchema } from '../primitives/time.js';

/** The body of the reject endpoint: empty and strict (17.35, 17.36). */
export const RejectCandidateRequestSchema = z.strictObject({});
export type RejectCandidateRequest = z.infer<typeof RejectCandidateRequestSchema>;

/**
 * The Decision_Record view and the 200 body of the reject endpoint (17.37, 17.54): which
 * proposal candidate was decided, how, when, and the correlation ID of the decision.
 */
export const CandidateDecisionSchema = z.strictObject({
  proposalId: ID_SCHEMAS.prop,
  candidateId: CandidateIdSchema,
  decision: z.enum(PROPOSAL_DECISIONS),
  decidedAt: UtcTimestampSchema,
  correlationId: UuidSchema,
});
export type CandidateDecision = z.infer<typeof CandidateDecisionSchema>;
