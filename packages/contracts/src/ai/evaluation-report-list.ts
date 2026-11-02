// The `EvaluationReportSummary` and `EvaluationReportList` Contracts
// (Requirements 1.1, 27.1-27.6; design "Comparison and AI", RF-35, G4). The
// evaluation product agent's `GET /projects/{projectId}/ai/evaluation-requests`
// response is an `EvaluationReportList`: a bounded page of `EvaluationReportSummary`
// items, one per evaluation request for a comparison. A summary is the small
// index view of a stored `EvaluationReport`, not the report itself: it carries
// the request and report IDs, the requested `goal` (or `null` for a request sent
// without one), the `locale` and the creation time, and nothing else. Neither
// Contract carries `schemaVersion` (DC-9): both are response views.
//
// The list carries no `nextCursor`, because that route returns at most
// `MAX_EVALUATION_REPORTS_PAGE` items with no pagination; adding a cursor later is
// an optional field and a MINOR bump under Requirement 18.5.
//
// Refinement:
// - RF-35 (27.6): `items[].requestId` is unique across the page, reported at the
//   `requestId` of the second occurrence.

import { z } from 'zod';
import { PlanningGoalSchema } from './planning.js';
import { PLANNING_LOCALES } from '../constants/planning.js';
import { boundedArray } from '../primitives/bounded.js';
import { ID_SCHEMAS } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { UtcTimestampSchema } from '../primitives/time.js';

// ---------------------------------------------------------------------------
// Shared enums
// ---------------------------------------------------------------------------

/**
 * The report `locale`: `es-MX` or `en-US` (27.2). It reuses the Planning_Locales
 * vocabulary, the two locales the evaluation product agent produces its narrative
 * in.
 */
export const EvaluationReportLocaleSchema = z.enum(PLANNING_LOCALES);

// ---------------------------------------------------------------------------
// EvaluationReportSummary (27.2, 27.3)
// ---------------------------------------------------------------------------

/**
 * One `EvaluationReportSummary` (27.2): exactly `requestId` (the `req-` ID), the
 * `reportId` (the `rep-` ID), the requested `goal` (a Planning_Goal, or `null`
 * for a request sent without a goal), the `locale` and `createdAt`. Strict, so a
 * `createdBy`, `resultS3Key`, `status`, `narrative`, `findings` or any other
 * property of the full `EvaluationReport` is rejected as an undeclared property
 * (27.3). `goal` is a required nullable key: a request without a goal carries
 * `null`, never an absent key.
 */
export const EvaluationReportSummarySchema = z.strictObject({
  requestId: ID_SCHEMAS.req,
  reportId: ID_SCHEMAS.rep,
  goal: PlanningGoalSchema.nullable(),
  locale: EvaluationReportLocaleSchema,
  createdAt: UtcTimestampSchema,
});

export type EvaluationReportSummary = z.infer<typeof EvaluationReportSummarySchema>;

// ---------------------------------------------------------------------------
// EvaluationReportList (27.1, 27.4-27.6) with RF-35
// ---------------------------------------------------------------------------

const EvaluationReportListBaseSchema = z.strictObject({
  items: boundedArray(EvaluationReportSummarySchema, 'MAX_EVALUATION_REPORTS_PAGE'),
});

/**
 * The `EvaluationReportList` Contract (27.4): exactly `items`, holding 0 to
 * `MAX_EVALUATION_REPORTS_PAGE` summaries (27.4, 27.5). RF-35 (27.6) adds that
 * the summaries' `requestId` values are unique across the page, so one request
 * never appears twice in a list; a repeat is reported at the `requestId` of the
 * second occurrence with field code `DUPLICATE`.
 */
export const EvaluationReportListSchema = EvaluationReportListBaseSchema.superRefine(
  (value, ctx) => {
    // RF-35 (27.6): items[].requestId is unique, reported at the second occurrence.
    const seenRequestIds = new Set<string>();
    value.items.forEach((item, index) => {
      if (seenRequestIds.has(item.requestId)) {
        addRefinementIssue(
          ctx,
          ['items', index, 'requestId'],
          { fieldCode: 'DUPLICATE' },
          'This request ID duplicates an earlier item.',
        );
      } else {
        seenRequestIds.add(item.requestId);
      }
    });
  },
);

export type EvaluationReportList = z.infer<typeof EvaluationReportListSchema>;
