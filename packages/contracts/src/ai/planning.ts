// The `PlanningProposal` and `CreatePlanningRequest` Contracts (Requirements
// 1.1, 14.1-14.9; design "Comparison and AI", RF-14). The planning product
// agent proposes candidate patch sets; a proposal cannot skip human approval,
// because `requiresUserApproval` is fixed to the literal `true` (14.3). A
// candidate's operations reuse the `PatchSet` operation union, so the proposal
// and a saved scenario version share one operation vocabulary and one set of
// patch-set rules (14.4, 14.6).
//
// Refinement:
// - RF-14 (14.5, 14.6): `candidateId` is unique across the proposal, and inside
//   each candidate RF-01 (unique `opId`) and RF-02 (no shared
//   Operation_Target_Key) hold, so a candidate's operations would pass the
//   `PatchSet` rules of Requirement 4 criteria 5 to 8. RF-03 (unique `stopIds`
//   on an `UPSERT_TRANSIT_ROUTE`) is enforced by the operation member schema
//   itself, as in `PatchSet`.

import { z } from 'zod';
import { EXPECTED_DIRECTIONS } from '../constants/ai-requests.js';
import { D02_METRICS } from '../constants/metrics.js';
import { PLANNING_GOALS, PLANNING_LOCALES, PROPOSAL_ORIGINS } from '../constants/planning.js';
import { boundedArray, boundedString } from '../primitives/bounded.js';
import { CandidateIdSchema, ID_SCHEMAS, UuidSchema, VersionIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { OperationSchema } from '../scenario/operations.js';
import { operationTargetKey } from '../scenario/operation-target.js';
import { RecommendationTargetSchema } from './recommendation-target.js';

// ---------------------------------------------------------------------------
// Shared enums
// ---------------------------------------------------------------------------

/** A Planning_Goal: one of the five values, one per D-02 metric (14.2). */
export const PlanningGoalSchema = z.enum(PLANNING_GOALS);

/** A Planning_Locale: `es-MX` or `en-US`, with no default (14.7). */
export const PlanningLocaleSchema = z.enum(PLANNING_LOCALES);
/** A Proposal_Origin (DC-55): `PLANNING_REQUEST` or `HELPER_CHAT`. */
export const ProposalOriginSchema = z.enum(PROPOSAL_ORIGINS);

// ---------------------------------------------------------------------------
// Candidate (14.4)
// ---------------------------------------------------------------------------

/**
 * The direction a candidate expects its goal metric to move (DC-33). A direction
 * only, never a number: an unsimulated proposal has no measured effect to state.
 */
export const ExpectedDirectionSchema = z.strictObject({
  metric: z.enum(D02_METRICS),
  direction: z.enum(EXPECTED_DIRECTIONS),
});
export type ExpectedDirection = z.infer<typeof ExpectedDirectionSchema>;

/**
 * One proposal candidate (14.4): a `candidateId` scoped to the proposal, the
 * `operations` of the `PatchSet` union (0 to MAX_OPERATIONS_PER_PATCH_SET), a
 * `rationale` of at most MAX_RATIONALE_LENGTH characters, up to MAX_ASSUMPTIONS
 * free-text `assumptions`, and a `validated` flag the mechanical check sets. The
 * operations reuse `OperationSchema`, so a candidate's operations carry the same
 * shapes and RF-03 (unique `stopIds`) as a patch set. Strict.
 */
export const PlanningCandidateSchema = z.strictObject({
  candidateId: CandidateIdSchema,
  operations: boundedArray(OperationSchema, 'MAX_OPERATIONS_PER_PATCH_SET'),
  rationale: boundedString('MAX_RATIONALE_LENGTH'),
  assumptions: boundedArray(boundedString('MAX_TEXT_ITEM_LENGTH', { min: 1 }), 'MAX_ASSUMPTIONS'),
  validated: z.boolean(),
  // DC-33, optional so a proposal written before the change still parses.
  /** What could go wrong, up to MAX_RISKS entries of at most MAX_RATIONALE_LENGTH characters. */
  risks: boundedArray(boundedString('MAX_RATIONALE_LENGTH', { min: 1 }), 'MAX_RISKS').optional(),
  expectedDirection: ExpectedDirectionSchema.optional(),
  // spin-agent-delegation, optional so a candidate written before the change still parses.
  /**
   * The road segments, intersections and traffic signals the rationale names, up to
   * MAX_RECOMMENDATION_TARGETS. Each resolves in the proposal's `baseNetworkRevisionId`;
   * the Helper_API checks that. Absent when the candidate is not about a place.
   */
  targets: boundedArray(RecommendationTargetSchema, 'MAX_RECOMMENDATION_TARGETS', 1).optional(),
});

export type PlanningCandidate = z.infer<typeof PlanningCandidateSchema>;

// ---------------------------------------------------------------------------
// PlanningProposal (14.1) with RF-14
// ---------------------------------------------------------------------------

const PlanningProposalBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('PlanningProposal'),
  proposalId: ID_SCHEMAS.prop,
  projectId: ID_SCHEMAS.prj,
  sourceScenarioVersionId: VersionIdSchema,
  baseNetworkRevisionId: ID_SCHEMAS.net,
  // DC-55: optional so a Helper proposal needs no goal; RF-14b couples it to `origin`.
  /** Present exactly when `origin` is absent or `PLANNING_REQUEST` (RF-14b). */
  goal: PlanningGoalSchema.optional(),
  candidates: boundedArray(PlanningCandidateSchema, 'MAX_CANDIDATES_PER_PROPOSAL', 1),
  requiresUserApproval: z.literal(true),
  // DC-55, optional so a proposal written before the change still parses. Absent means
  // `PLANNING_REQUEST`.
  /** How the proposal came to exist: the planning flow or one Helper chat turn. */
  origin: ProposalOriginSchema.optional(),
  /** DC-33: the language of the rationale, assumptions and risks. */
  locale: PlanningLocaleSchema.optional(),
  /**
   * spin-agent-delegation 4a.4: the request whose stored recommendation this plan was made from.
   * Set by the server, never by the model. The approved version names the proposal in
   * `createdBy.proposalId`, so this id reaches the version through it.
   */
  sourceRequestId: ID_SCHEMAS.req.optional(),
  correlationId: UuidSchema,
  createdAt: UtcTimestampSchema,
});

/**
 * The `PlanningProposal` Contract (14.1) with RF-14. Each candidate's operation
 * shapes (including RF-03) are checked by the base schema before the refinement
 * runs; RF-14 then adds the cross-operation rules per candidate and the
 * cross-candidate uniqueness, emitting the register's paths.
 */
export const PlanningProposalSchema = PlanningProposalBaseSchema.superRefine((value, ctx) => {
  // RF-14 (14.5): `candidateId` is unique across the proposal.
  const seenCandidateIds = new Set<string>();
  value.candidates.forEach((candidate, c) => {
    if (seenCandidateIds.has(candidate.candidateId)) {
      addRefinementIssue(
        ctx,
        ['candidates', c, 'candidateId'],
        { fieldCode: 'DUPLICATE' },
        'This candidate ID duplicates an earlier candidate.',
      );
    } else {
      seenCandidateIds.add(candidate.candidateId);
    }
  });

  // RF-14 (14.6): inside each candidate, RF-01 (unique `opId`) and RF-02 (no
  // shared Operation_Target_Key) hold, so the operations would pass the PatchSet
  // rules of Requirement 4 criteria 5 to 8.
  value.candidates.forEach((candidate, c) => {
    // RF-01: unique opId, reported at the second occurrence.
    const seenOpIds = new Set<string>();
    candidate.operations.forEach((op, j) => {
      if (seenOpIds.has(op.opId)) {
        addRefinementIssue(
          ctx,
          ['candidates', c, 'operations', j, 'opId'],
          { fieldCode: 'DUPLICATE' },
          'This operation ID duplicates an earlier operation.',
        );
      } else {
        seenOpIds.add(op.opId);
      }
    });

    // RF-02: no two operations share an Operation_Target_Key. The top code
    // CONFLICTING_OPERATIONS becomes the ErrorEnvelope code.
    const seenTargets = new Set<string>();
    candidate.operations.forEach((op, j) => {
      const key = operationTargetKey(op);
      if (seenTargets.has(key)) {
        addRefinementIssue(
          ctx,
          ['candidates', c, 'operations', j],
          { fieldCode: 'INVARIANT_VIOLATED', topCode: 'CONFLICTING_OPERATIONS' },
          'This operation conflicts with an earlier operation on the same target.',
        );
      } else {
        seenTargets.add(key);
      }
    });
  });
  // RF-14b (DC-55, 17.10): `goal` follows `origin`; a Helper proposal is one validated
  // candidate.
  const isHelperChat = value.origin === 'HELPER_CHAT';
  if (isHelperChat === (value.goal !== undefined)) {
    addRefinementIssue(
      ctx,
      ['goal'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A goal is present exactly when the proposal does not come from the Helper chat.',
    );
  }
  if (isHelperChat && (value.candidates.length !== 1 || value.candidates[0]?.validated !== true)) {
    addRefinementIssue(
      ctx,
      ['candidates'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A Helper proposal has exactly one candidate, and it is validated.',
    );
  }
});

export type PlanningProposal = z.infer<typeof PlanningProposalSchema>;

// ---------------------------------------------------------------------------
// CreatePlanningRequest (14.7-14.9)
// ---------------------------------------------------------------------------

/**
 * The `CreatePlanningRequest` Contract (14.7): the body of the planning request
 * endpoint. `scenarioId` is required because a scenario version ID such as
 * `v000001` names a version only within one scenario (14.8, D-05). `projectId`
 * comes from the path and `createdBy`, `role`, `status` and `requestId` from the
 * server, so the strict object rejects them as undeclared properties (14.9).
 * `locale` has no default. `note` is optional.
 */
export const CreatePlanningRequestSchema = z.strictObject({
  scenarioId: ID_SCHEMAS.scn,
  areaId: ID_SCHEMAS.area,
  sourceScenarioVersionId: VersionIdSchema,
  goal: PlanningGoalSchema,
  locale: PlanningLocaleSchema,
  note: boundedString('MAX_PLANNING_NOTE_LENGTH').optional(),
  /**
   * The request a stored recommendation came from. Sent by the Helper_API only, when it creates
   * a scenario from a stored recommendation; the proposal carries it as `sourceRequestId`.
   */
  sourceRequestId: ID_SCHEMAS.req.optional(),
});

export type CreatePlanningRequest = z.infer<typeof CreatePlanningRequestSchema>;
