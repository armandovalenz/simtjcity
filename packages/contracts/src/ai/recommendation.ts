// Recommendation contracts (spin-agent-delegation, requirements 15, 16, 19 to 22 and 23).
// A delegated planning or evaluation request that completes with recommendations leaves
// two copies: a short-lived Helper memory entry (an index) and this durable record, which
// the Helper_API writes under the project and is the authority. The model and the product
// agents never write it.
//
// `Recommendation` is a document Contract: it is stored in DynamoDB, so it carries
// `schemaVersion`. It is immutable. Nothing updates it, and there is no "used" flag
// (requirement 22). The text is short and capped per item and per record, so it stays
// inside the "DynamoDB holds metadata" rule with no S3 overflow. A longer source text is
// cut at a sentence boundary and flagged `truncated: true`; the full text stays in the
// source request.
//
// Refinements:
// - `Recommendation`: `runIds` has no duplicates. `DUPLICATE` at `/runIds/{i}` of the
//   second occurrence.
// - `Recommendation`: a `planning` record has no run IDs, because a planning request names
//   a scenario version and no runs. `INVARIANT_VIOLATED` at `/runIds`.
import { z } from 'zod';
import { HELPER_DELEGATION_TARGETS } from '../constants/helper-chat.js';
import { boundedArray, boundedString } from '../primitives/bounded.js';
import { CandidateIdSchema, ID_SCHEMAS, UuidSchema, VersionIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { RecommendationTargetSchema } from './recommendation-target.js';

/** The agent that produced a recommendation: `planning` or `evaluation`. */
export const RecommendationSourceAgentSchema = z.enum(HELPER_DELEGATION_TARGETS);

/**
 * One recommendation: 1 to MAX_RECOMMENDATION_TEXT_LENGTH characters of text, the places it
 * names (`targets`, at most MAX_RECOMMENDATION_TARGETS; absent for a recommendation about
 * the whole scenario) and `truncated`, true when the source text was cut. For a planning
 * source `candidateId` names the candidate the text came from. Text only: no metric and no
 * prediction. Strict.
 */
export const RecommendationItemSchema = z
  .strictObject({
    text: boundedString('MAX_RECOMMENDATION_TEXT_LENGTH', { min: 1 }),
    targets: boundedArray(RecommendationTargetSchema, 'MAX_RECOMMENDATION_TARGETS', 1).optional(),
    truncated: z.boolean().optional(),
    candidateId: CandidateIdSchema.optional(),
  })
  .meta({ title: 'RecommendationItem' });
export type RecommendationItem = z.infer<typeof RecommendationItemSchema>;

const RecommendationBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('Recommendation'),
  recommendationId: ID_SCHEMAS.rec,
  projectId: ID_SCHEMAS.prj,
  sourceAgent: RecommendationSourceAgentSchema,
  /** The planning or evaluation request the recommendations came from. */
  sourceRequestId: ID_SCHEMAS.req,
  scenarioId: ID_SCHEMAS.scn,
  scenarioVersionId: VersionIdSchema,
  runIds: boundedArray(ID_SCHEMAS.run, 'MAX_COMPARISON_PARTICIPANTS'),
  recommendations: boundedArray(RecommendationItemSchema, 'MAX_RECOMMENDATIONS_PER_RECORD', 1),
  createdAt: UtcTimestampSchema,
  /** The Cognito `sub` of the user whose delegation produced the record (audit only). */
  createdBy: UuidSchema,
});

/** The `Recommendation` Contract: a durable, immutable record of delegated recommendations. */
export const RecommendationSchema = RecommendationBaseSchema.superRefine((value, ctx) => {
  const seen = new Set<string>();
  value.runIds.forEach((runId, i) => {
    if (seen.has(runId)) {
      addRefinementIssue(
        ctx,
        ['runIds', i],
        { fieldCode: 'DUPLICATE' },
        'This run ID duplicates an earlier run.',
      );
    }
    seen.add(runId);
  });
  if (value.sourceAgent === 'planning' && value.runIds.length > 0) {
    addRefinementIssue(
      ctx,
      ['runIds'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A planning recommendation names no runs.',
    );
  }
});
export type Recommendation = z.infer<typeof RecommendationSchema>;
