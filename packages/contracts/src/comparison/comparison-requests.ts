// The comparison request and list views (scenario-comparison CR-03, CR-06; DC-31).
// `CreateComparisonRequest` is the strict body of `POST /projects/{projectId}/comparisons`:
// the caller names the runs and, optionally, whether an incomparable pair is refused
// and which kind of comparison it wants. Everything else (deltas, `comparable`,
// provenance, owner) is server-owned, so an undeclared key such as `deltas`,
// `comparable`, `createdBy` or `role` fails with `UNDECLARED_PROPERTY`.
// `ComparisonSummary` is the small index view of a stored `ComparisonResult`, and
// `ComparisonListResponse` is one page of them. Neither carries `schemaVersion` (DC-9):
// all three are request or response views.
import { z } from 'zod';
import { CursorSchema } from '../access/member-view.js';
import { boundedArray } from '../primitives/bounded.js';
import { ID_SCHEMAS } from '../primitives/ids.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { ComparisonKindSchema } from './comparison-result.js';

/**
 * `CreateComparisonRequest` (CR-03): `projectId`, `baselineRunId`, 1 to
 * `MAX_COMPARISON_RUNS` `comparisonRunIds`, and the optional `requireComparable` and
 * `comparisonKind` (the service defaults to `STREET_CHANGE`). Strict.
 */
export const CreateComparisonRequestSchema = z.strictObject({
  projectId: ID_SCHEMAS.prj,
  baselineRunId: ID_SCHEMAS.run,
  comparisonRunIds: boundedArray(ID_SCHEMAS.run, 'MAX_COMPARISON_RUNS', 1),
  requireComparable: z.boolean().optional(),
  comparisonKind: ComparisonKindSchema.optional(),
});
export type CreateComparisonRequest = z.infer<typeof CreateComparisonRequestSchema>;

/**
 * `ComparisonSummary` (CR-06): `comparisonId`, `baselineRunId`, `comparisonRunIds`,
 * `comparisonKind`, `comparable`, `createdAt`, and nothing else. Strict.
 */
export const ComparisonSummarySchema = z.strictObject({
  comparisonId: ID_SCHEMAS.cmp,
  baselineRunId: ID_SCHEMAS.run,
  comparisonRunIds: boundedArray(ID_SCHEMAS.run, 'MAX_COMPARISON_RUNS', 1),
  comparisonKind: ComparisonKindSchema,
  comparable: z.boolean(),
  createdAt: UtcTimestampSchema,
});
export type ComparisonSummary = z.infer<typeof ComparisonSummarySchema>;

/**
 * `ComparisonListResponse` (CR-06): 0 to `MAX_COMPARISON_LIST_PAGE` summaries and a
 * `nextToken` (at most `MAX_CURSOR_LENGTH` characters, or `null` on the last page). The
 * field is `nextToken`, as the design names it, not `nextCursor`.
 */
export const ComparisonListResponseSchema = z.strictObject({
  items: boundedArray(ComparisonSummarySchema, 'MAX_COMPARISON_LIST_PAGE'),
  nextToken: CursorSchema.nullable(),
});
export type ComparisonListResponse = z.infer<typeof ComparisonListResponseSchema>;
