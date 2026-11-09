/**
 * DynamoDB table and index schema for the Metadata_Stack (Requirement 9, IS-12).
 *
 * Pure data: logical table names (built from the Env_Prefix), index names, key
 * attribute names, projections and the TTL attribute. The Metadata_Stack turns
 * these into `Table`/`GlobalSecondaryIndex` definitions, and `permissions.ts`
 * references the same index names, so there is a single source for both.
 *
 * `docs/DATA_MODEL.md` is the upstream authority; this file mirrors it for the
 * two metadata tables. No third table exists (9.10).
 */

import { type Env, envPrefix } from './naming.js';

/** Base (un-prefixed) logical names of the two metadata tables. */
export const PROJECTS_TABLE_BASE_NAME = 'Projects' as const;
export const SIMULATIONS_TABLE_BASE_NAME = 'Simulations' as const;

/** The physical table name for `env`, e.g. `SimTJ-Dev-Projects` (9.1, 9.3). */
export function projectsTableName(env: Env): string {
  return `${envPrefix(env)}${PROJECTS_TABLE_BASE_NAME}`;
}
export function simulationsTableName(env: Env): string {
  return `${envPrefix(env)}${SIMULATIONS_TABLE_BASE_NAME}`;
}

/** Table primary key attribute names, shared by both tables (9.1, 9.3). */
export const TABLE_PARTITION_KEY = 'PK' as const;
export const TABLE_SORT_KEY = 'SK' as const;

/**
 * `GSI1` — present on both tables with the same attribute names (9.2, 9.4).
 * Projects_Table: `GSI1PK` = `PROJECTS`, `GSI1SK` = `PROJECT#<createdAt>#<projectId>`.
 * Simulations_Table: `GSI1PK` = `SCENARIO#<scenarioId>`, `GSI1SK` = `STARTED#<ts>#<runId>`.
 * Both project all attributes.
 */
export const GSI1_INDEX_NAME = 'GSI1' as const;
export const GSI1_PK_ATTRIBUTE = 'GSI1PK' as const;
export const GSI1_SK_ATTRIBUTE = 'GSI1SK' as const;

/**
 * `MemberIndex` — Projects_Table only (9.11). `MemberPK` = `MEMBER#<userSub>`,
 * `MemberSK` = `PROJECT#<projectId>`, projecting the table and index keys plus
 * the `addedAt` attribute, so `services/api` lists a user's projects by Query.
 */
export const MEMBER_INDEX_NAME = 'MemberIndex' as const;
export const MEMBER_PK_ATTRIBUTE = 'MemberPK' as const;
export const MEMBER_SK_ATTRIBUTE = 'MemberSK' as const;
/** Non-key attribute the `MemberIndex` projection includes beyond the keys (9.11). */
export const MEMBER_INDEX_INCLUDED_ATTRIBUTES = ['addedAt'] as const;

/**
 * `ProjectItemsIndex` — sparse index on both tables (9.12, IS-12). Partition key
 * attribute `ProjectItemsPK` = `PROJECTITEMS#<projectId>`, no sort key, so the
 * Project_Delete_Worker reaches every item of one project by Query and never
 * Scan (9.9). Projection differs by table: `KEYS_ONLY` on the Projects_Table,
 * `INCLUDE` of exactly `status` on the Simulations_Table (A-48).
 */
export const PROJECT_ITEMS_INDEX_NAME = 'ProjectItemsIndex' as const;
export const PROJECT_ITEMS_PK_ATTRIBUTE = 'ProjectItemsPK' as const;

/** DynamoDB projection types, as CloudFormation names them. */
export type ProjectionType = 'ALL' | 'KEYS_ONLY' | 'INCLUDE';

/** A projection with the non-key attributes an `INCLUDE` projection carries. */
export interface IndexProjection {
  readonly projectionType: ProjectionType;
  /** Present only for `INCLUDE`. */
  readonly nonKeyAttributes?: readonly string[];
}

/**
 * The `ProjectItemsIndex` projection per table (9.12):
 * `KEYS_ONLY` on the Projects_Table, `INCLUDE` [`status`] on the Simulations_Table.
 */
export const PROJECT_ITEMS_PROJECTION: {
  readonly projects: IndexProjection;
  readonly simulations: IndexProjection;
} = {
  projects: { projectionType: 'KEYS_ONLY' },
  simulations: { projectionType: 'INCLUDE', nonKeyAttributes: ['status'] },
} as const;

/**
 * The IAM condition that scopes a `dynamodb:Query`/`ConditionCheckItem` on the
 * Projects_Table (and its indexes) to a project partition only (3.15). Encoded
 * as an IAM policy condition block: `ForAllValues:StringLike` on
 * `dynamodb:LeadingKeys` restricted to `PROJECT#*`.
 */
export const PROJECT_LEADING_KEYS_CONDITION: {
  readonly 'ForAllValues:StringLike': { readonly 'dynamodb:LeadingKeys': readonly string[] };
} = {
  'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['PROJECT#*'] },
} as const;

/** TTL attribute enabled on both tables, so idempotency records expire (9.8). */
export const TTL_ATTRIBUTE = 'expiresAt' as const;
