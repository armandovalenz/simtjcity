// AI request and view contracts (DC-33): the bodies and responses of the
// evaluation request routes (ai-evaluation-agent X-02, scenario-comparison CR-13)
// and of the planning request routes (ai-planning-agent data-model additions).
//
// - `POST /projects/{projectId}/ai/evaluation-requests`:
//   `CreateEvaluationRequest` -> `EvaluationRequestAccepted`.
// - `GET  /projects/{projectId}/ai/evaluation-requests/{requestId}`:
//   `EvaluationRequestView`.
// - `POST /projects/{projectId}/ai/planning-requests`: `CreatePlanningRequest`
//   (exists, `planning.ts`) -> `PlanningRequestAccepted`.
// - `GET  /projects/{projectId}/ai/planning-requests/{requestId}`:
//   `PlanningRequestView`.
//
// A request ID is the existing `req-` ID (`ID_SCHEMAS.req`) for both agents; no
// per-agent prefix is added. None of these carries `schemaVersion` (DC-9): all are
// request or response views. The report and the proposal inside a view keep their
// own schema versions and refinements.
//
// Refinements:
// - `CreateEvaluationRequest`: exactly one of `comparisonId` or the pair
//   (`baselineRunId`, `comparisonRunIds`). Both forms, or neither, is reported at
//   `/comparisonId`; half of the pair at the missing half (`/baselineRunId` or
//   `/comparisonRunIds`).
// - `EvaluationRequestView`: `report` is present exactly when `status` is
//   `SUCCEEDED`; `failure` exactly when `FAILED`; `insufficientRuns`, `message`
//   and `suggestedAction` exactly when `INSUFFICIENT_DATA`. The nested `failure`
//   keeps the ErrorEnvelope RF-15 rule (`retryable` follows the code table).
// - `PlanningRequestView`: `proposal` exactly when `SUCCEEDED`; `failure` exactly
//   when `FAILED`.
import { z } from 'zod';
import {
  EVALUATION_REQUEST_STATUSES,
  EVALUATION_SUGGESTED_ACTIONS,
  INSUFFICIENT_RUN_REASONS,
  PLANNING_REQUEST_STATUSES,
} from '../constants/ai-requests.js';
import { D02_METRICS } from '../constants/metrics.js';
import { ErrorEnvelopeSchema } from '../errors/envelope.js';
import { boundedArray, boundedInt, boundedString } from '../primitives/bounded.js';
import { ID_SCHEMAS, UuidSchema, VersionIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { RunStatusSchema } from '../run/run.js';
import { EvaluationReportSchema } from './evaluation-report.js';
import { PlanningGoalSchema, PlanningLocaleSchema, PlanningProposalSchema } from './planning.js';

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

/**
 * What one request cost: how many model attempts ran, the tokens read and written
 * and the time spent in the product agent. Metadata for the live test and the
 * budget checks, never part of a report.
 */
export const AiUsageSchema = z.strictObject({
  attempts: boundedInt(0, 'MAX_AI_ATTEMPTS'),
  inputTokens: boundedInt(0, 'MAX_AI_TOKENS'),
  outputTokens: boundedInt(0, 'MAX_AI_TOKENS'),
  agentLatencyMs: boundedInt(0, 'MAX_AGENT_LATENCY_MS'),
});
export type AiUsage = z.infer<typeof AiUsageSchema>;

export const EvaluationRequestStatusSchema = z.enum(EVALUATION_REQUEST_STATUSES);
export const PlanningRequestStatusSchema = z.enum(PLANNING_REQUEST_STATUSES);

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

/**
 * The one-of rule of an evaluation request's inputs, shared with the Helper's
 * `delegateToEvaluation` action: exactly one of `comparisonId` or the pair
 * (`baselineRunId`, `comparisonRunIds`).
 */
export function checkEvaluationInputs(
  value: {
    readonly comparisonId?: string | undefined;
    readonly baselineRunId?: string | undefined;
    readonly comparisonRunIds?: readonly string[] | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  const hasComparison = value.comparisonId !== undefined;
  const hasBaseline = value.baselineRunId !== undefined;
  const hasRuns = value.comparisonRunIds !== undefined;
  if (hasComparison && (hasBaseline || hasRuns)) {
    // Both forms: the one-of issue is reported at `/comparisonId`.
    addRefinementIssue(
      ctx,
      ['comparisonId'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'Give either a comparison ID or a baseline run with comparison runs, not both.',
    );
  } else if (!hasComparison && !hasBaseline && !hasRuns) {
    // Neither form.
    addRefinementIssue(
      ctx,
      ['comparisonId'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'Give either a comparison ID or a baseline run with comparison runs.',
    );
  } else if (!hasComparison && hasBaseline !== hasRuns) {
    // Half of the pair: name the missing half.
    addRefinementIssue(
      ctx,
      [hasBaseline ? 'comparisonRunIds' : 'baselineRunId'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A baseline run and comparison runs are given together.',
    );
  }
}

/**
 * `CreateEvaluationRequest`: the body of the evaluation request endpoint. It names
 * the comparison to interpret (`comparisonId`) or the runs to compare
 * (`baselineRunId` with 1 to `MAX_COMPARISON_RUNS` `comparisonRunIds`), never both
 * and never neither. `locale` is required and has no default; `goal` is optional.
 * `projectId` comes from the path and `requestId`, `status` and `createdBy` from the
 * server, so the strict object rejects them as undeclared properties.
 */
export const CreateEvaluationRequestSchema = z
  .strictObject({
    comparisonId: ID_SCHEMAS.cmp.optional(),
    baselineRunId: ID_SCHEMAS.run.optional(),
    comparisonRunIds: boundedArray(ID_SCHEMAS.run, 'MAX_COMPARISON_RUNS', 1).optional(),
    locale: PlanningLocaleSchema,
    goal: PlanningGoalSchema.optional(),
  })
  .superRefine(checkEvaluationInputs);
export type CreateEvaluationRequest = z.infer<typeof CreateEvaluationRequestSchema>;

/** The 202 (or 200 for a reused request) body: the request ID, its status and the correlation ID. */
export const EvaluationRequestAcceptedSchema = z.strictObject({
  requestId: ID_SCHEMAS.req,
  status: EvaluationRequestStatusSchema,
  correlationId: UuidSchema,
});
export type EvaluationRequestAccepted = z.infer<typeof EvaluationRequestAcceptedSchema>;

/**
 * One run that blocks an evaluation: the run, why (`RUN_NOT_SUCCEEDED`,
 * `MANIFEST_MISSING`, `MANIFEST_INVALID` or `METRIC_MISSING`), and optionally the
 * run's status (for `RUN_NOT_SUCCEEDED`) or the missing D-02 metric (for
 * `METRIC_MISSING`).
 */
export const InsufficientRunSchema = z.strictObject({
  runId: ID_SCHEMAS.run,
  reason: z.enum(INSUFFICIENT_RUN_REASONS),
  status: RunStatusSchema.optional(),
  metric: z.enum(D02_METRICS).optional(),
});
export type InsufficientRun = z.infer<typeof InsufficientRunSchema>;

const EvaluationRequestViewBaseSchema = z.strictObject({
  requestId: ID_SCHEMAS.req,
  projectId: ID_SCHEMAS.prj,
  comparisonId: ID_SCHEMAS.cmp.nullable(),
  goal: PlanningGoalSchema.nullable(),
  locale: PlanningLocaleSchema,
  status: EvaluationRequestStatusSchema,
  correlationId: UuidSchema,
  createdAt: UtcTimestampSchema,
  startedAt: UtcTimestampSchema.optional(),
  finishedAt: UtcTimestampSchema.optional(),
  report: EvaluationReportSchema.optional(),
  failure: ErrorEnvelopeSchema.optional(),
  insufficientRuns: boundedArray(InsufficientRunSchema, 'MAX_INSUFFICIENT_RUNS', 1).optional(),
  message: boundedString('MAX_MESSAGE_LENGTH', { min: 1 }).optional(),
  suggestedAction: z.enum(EVALUATION_SUGGESTED_ACTIONS).optional(),
  usage: AiUsageSchema.optional(),
});

/**
 * `EvaluationRequestView`: the polling and display shape of one evaluation request.
 * The status couplings keep a view from showing a report on a failed request or a
 * failure on a succeeded one (truthfulness rule 7: no fabricated success).
 */
export const EvaluationRequestViewSchema = EvaluationRequestViewBaseSchema.superRefine(
  (value, ctx) => {
    const couple = (present: boolean, expected: boolean, field: string, text: string): void => {
      if (present !== expected) {
        addRefinementIssue(ctx, [field], { fieldCode: 'INVARIANT_VIOLATED' }, text);
      }
    };
    const succeeded = value.status === 'SUCCEEDED';
    const failed = value.status === 'FAILED';
    const insufficient = value.status === 'INSUFFICIENT_DATA';
    couple(
      value.report !== undefined,
      succeeded,
      'report',
      'A report is present exactly when the request succeeded.',
    );
    couple(
      value.failure !== undefined,
      failed,
      'failure',
      'A failure is present exactly when the request failed.',
    );
    couple(
      value.insufficientRuns !== undefined,
      insufficient,
      'insufficientRuns',
      'The insufficient runs are present exactly when the request has insufficient data.',
    );
    couple(
      value.message !== undefined,
      insufficient,
      'message',
      'A message is present exactly when the request has insufficient data.',
    );
    couple(
      value.suggestedAction !== undefined,
      insufficient,
      'suggestedAction',
      'A suggested action is present exactly when the request has insufficient data.',
    );
  },
);
export type EvaluationRequestView = z.infer<typeof EvaluationRequestViewSchema>;

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

/** The 202 body of a planning request: the request ID, its status and the correlation ID. */
export const PlanningRequestAcceptedSchema = z.strictObject({
  requestId: ID_SCHEMAS.req,
  status: PlanningRequestStatusSchema,
  correlationId: UuidSchema,
});
export type PlanningRequestAccepted = z.infer<typeof PlanningRequestAcceptedSchema>;

const PlanningRequestViewBaseSchema = z.strictObject({
  requestId: ID_SCHEMAS.req,
  projectId: ID_SCHEMAS.prj,
  scenarioId: ID_SCHEMAS.scn,
  sourceScenarioVersionId: VersionIdSchema,
  goal: PlanningGoalSchema,
  locale: PlanningLocaleSchema,
  status: PlanningRequestStatusSchema,
  correlationId: UuidSchema,
  createdAt: UtcTimestampSchema,
  startedAt: UtcTimestampSchema.optional(),
  finishedAt: UtcTimestampSchema.optional(),
  proposal: PlanningProposalSchema.optional(),
  failure: ErrorEnvelopeSchema.optional(),
  usage: AiUsageSchema.optional(),
});

/**
 * `PlanningRequestView`: the polling and display shape of one planning request.
 * `proposal` is present exactly when the request succeeded and `failure` exactly
 * when it failed. A proposal in a view is still a proposal: it requires user
 * approval and carries `validated: false` candidates until validated.
 */
export const PlanningRequestViewSchema = PlanningRequestViewBaseSchema.superRefine((value, ctx) => {
  if ((value.proposal !== undefined) !== (value.status === 'SUCCEEDED')) {
    addRefinementIssue(
      ctx,
      ['proposal'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A proposal is present exactly when the request succeeded.',
    );
  }
  if ((value.failure !== undefined) !== (value.status === 'FAILED')) {
    addRefinementIssue(
      ctx,
      ['failure'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A failure is present exactly when the request failed.',
    );
  }
});
export type PlanningRequestView = z.infer<typeof PlanningRequestViewSchema>;
