// Page and query contracts (geospatial-persistence gap X-03, DC-25). Every list
// route takes `limit` and `cursor` and answers `{ items, nextCursor }`. The
// contract bounds `limit` at MAX_PAGE_LIMIT; a route that allows less (50 for
// projects, 60 for allowlist users) applies its own ceiling and default in the
// handler. The query string arrives as text: turning `limit=20` into the number
// 20 is the HTTP pipeline's job, so these schemas validate typed values.
//
// `PageResponseSchema` is the envelope with unvalidated items. It is exported for
// tests and for code that only reads `nextCursor`, but it is not a registered
// Contract: an envelope that accepts any item would defeat the strict-object
// rule of DC-9, so it has no JSON Schema, no Pydantic model and no fixtures. A
// route validates its page with `pageResponseSchema(ItemSchema)` instead, which
// keeps the same bounds.
//
// None of them carries `schemaVersion` (DC-9): all are request or response views.

import { z } from 'zod';
import { AllowlistUserSchema } from '../access/allowlist.js';
import { CursorSchema } from '../access/member-view.js';
import { boundedArray, boundedInt } from '../primitives/bounded.js';
import { ID_SCHEMAS } from '../primitives/ids.js';
import { ZoneSetPointerSchema } from '../demand/zone-set-pointer.js';
import { ProjectSchema } from '../project/project.js';
import { StudyAreaSchema } from '../project/study-area.js';
import { RunSchema } from '../run/run.js';
import { ScenarioSchema } from '../scenario/scenario-version.js';
import { DemandPointerViewSchema } from './views.js';

/** `limit` in 1..MAX_PAGE_LIMIT. */
export const PageLimitSchema = boundedInt(1, 'MAX_PAGE_LIMIT');

/** Query of every list route: both keys optional. */
export const PageQuerySchema = z.strictObject({
  limit: PageLimitSchema.optional(),
  cursor: CursorSchema.optional(),
});

export type PageQuery = z.infer<typeof PageQuerySchema>;

/**
 * Query of `GET …/demand-revisions`: the page keys plus an optional
 * `zoneSetRevisionId` filter (X-03).
 */
export const ZoneSetQuerySchema = z.strictObject({
  limit: PageLimitSchema.optional(),
  cursor: CursorSchema.optional(),
  zoneSetRevisionId: ID_SCHEMAS.zones.optional(),
});

export type ZoneSetQuery = z.infer<typeof ZoneSetQuerySchema>;

/** `{ items, nextCursor }` for items validated by `item`; `nextCursor` is null on the last page. */
export function pageResponseSchema<T extends z.ZodType>(item: T) {
  return z.strictObject({
    items: boundedArray(item, 'MAX_PAGE_LIMIT'),
    nextCursor: CursorSchema.nullable(),
  });
}

/** The page envelope with unvalidated items. */
export const PageResponseSchema = pageResponseSchema(z.unknown());

export type PageResponse = z.infer<typeof PageResponseSchema>;

/**
 * `GET /projects` response (web-shell-auth gap G-1, X-03): a page of `Project`
 * documents. The route applies its own ceiling of 50 items; the contract bound is
 * MAX_PAGE_LIMIT.
 */
export const ProjectPageSchema = pageResponseSchema(ProjectSchema);

export type ProjectPage = z.infer<typeof ProjectPageSchema>;

/**
 * `GET /admin/users` response (web-shell-auth gap G-1, X-03): a page of
 * `AllowlistUser` views. The route applies its own ceiling of 60 items; the
 * contract bound is MAX_PAGE_LIMIT.
 */
export const AllowlistUserPageSchema = pageResponseSchema(AllowlistUserSchema);

export type AllowlistUserPage = z.infer<typeof AllowlistUserPageSchema>;

/**
 * `GET /scenarios/{scenarioId}/runs` response (scenario-comparison G-08, DC-33): a
 * page of `Run` documents, newest first. The page field is `nextCursor`, the one
 * name every list route uses (G-09 resolved in DC-33); the route applies its own
 * ceiling, the contract bound is MAX_PAGE_LIMIT.
 */
export const RunPageSchema = pageResponseSchema(RunSchema);

export type RunPage = z.infer<typeof RunPageSchema>;

/**
 * `GET /projects/{projectId}/scenarios` response (scenario-comparison G-08, DC-33): a
 * page of `Scenario` documents with `nextCursor`, like every other list route.
 */
export const ScenarioPageSchema = pageResponseSchema(ScenarioSchema);

export type ScenarioPage = z.infer<typeof ScenarioPageSchema>;

/**
 * `GET /projects/{projectId}/areas` response (2d-editor G-03, DC-36): a page of
 * `StudyArea` documents with `nextCursor`.
 */
export const StudyAreaPageSchema = pageResponseSchema(StudyAreaSchema);
export type StudyAreaPage = z.infer<typeof StudyAreaPageSchema>;

/**
 * `GET …/areas/{areaId}/zone-sets` response (2d-editor G-03, DC-36): a page of
 * `ZoneSetPointer` documents, newest first, with `nextCursor`.
 */
export const ZoneSetPageSchema = pageResponseSchema(ZoneSetPointerSchema);
export type ZoneSetPage = z.infer<typeof ZoneSetPageSchema>;

/**
 * `GET /projects/{projectId}/demand-revisions` response (2d-editor G-03, DC-36): a page
 * of `DemandPointerView` documents with `nextCursor`.
 */
export const DemandRevisionPageSchema = pageResponseSchema(DemandPointerViewSchema);
export type DemandRevisionPage = z.infer<typeof DemandRevisionPageSchema>;
