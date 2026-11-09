// `lib/stacks/metadata-stack.ts` — the Metadata_Stack (`SimTJ-<Env>-Metadata`).
//
// The two DynamoDB tables that are the authoritative state store for the app
// (tech.md "Storage"): `SimTJ-<Env>-Projects` and `SimTJ-<Env>-Simulations`.
// DynamoDB holds metadata only — projects, areas, scenarios, versions, run
// state, AI request references — while the bulk payloads live in the
// Storage_Stack's Artifact_Bucket with a pointer. Both tables, their indexes,
// key attribute names, projections and the TTL attribute come from the single
// source `lib/table-schema.ts`, which `lib/permissions.ts` references by the
// same names, so one file defines them for both the resources and the grants.
//
// This stack creates exactly the two tables and nothing else (9.10, "No third
// table"). It grants no role: each consuming stack (Api, Simulation) takes a
// table as a typed construct prop in `bin/app.ts` and adds its own
// least-privilege statements from `PERMISSIONS`. So nothing here attaches a
// policy or calls a `grant*` helper.
//
// Per-table controls (Requirement 9, IS-12):
//   - 9.1/9.3  `PK`/`SK` partition/sort keys, both tables (TABLE_PARTITION_KEY /
//              TABLE_SORT_KEY).
//   - 9.2/9.4  `GSI1` (`GSI1PK`/`GSI1SK`) on both tables, projection `ALL`.
//   - 9.11     `MemberIndex` (`MemberPK`/`MemberSK`) on the Projects_Table only,
//              `INCLUDE` projection of MEMBER_INDEX_INCLUDED_ATTRIBUTES
//              (`addedAt`), so `services/api` lists a user's projects by Query.
//   - 9.12     `ProjectItemsIndex` (`ProjectItemsPK`, no sort key) on BOTH
//              tables, sparse, so the Project_Delete_Worker reaches every item of
//              one project by Query and never Scan (9.9): `KEYS_ONLY` on the
//              Projects_Table, `INCLUDE` [`status`] on the Simulations_Table.
//   - 9.5      on-demand (pay-per-request) billing — no provisioned capacity.
//   - 9.6      point-in-time recovery on.
//   - 9.7      server-side encryption with the AWS-owned key (no KMS cost, A-04).
//   - 9.8      TTL attribute `expiresAt`, so idempotency records expire.
//
// Stack checklist (tasks.md "Stack task checklist"): `SimtjStack` subclass,
// physical stack name `SimTJ-<Env>-Metadata` via `stackName`, typed props only,
// no `fromLookup`, no `tryGetContext`. The stateful tables follow `cfg.removal`:
// `RETAIN` + deletion protection on in `demo` so a stack teardown never destroys
// state; `DESTROY` + deletion protection off in `dev` for an ephemeral env.

import { RemovalPolicy } from 'aws-cdk-lib';
import {
  AttributeType,
  Billing,
  ProjectionType,
  TableEncryptionV2,
  TableV2,
  type GlobalSecondaryIndexPropsV2,
  type ITableV2,
} from 'aws-cdk-lib/aws-dynamodb';
import type { Construct } from 'constructs';

import { SimtjStack, type SimtjStackProps, type StackName } from '../constructs/simtj-stack.js';
import {
  GSI1_INDEX_NAME,
  GSI1_PK_ATTRIBUTE,
  GSI1_SK_ATTRIBUTE,
  MEMBER_INDEX_INCLUDED_ATTRIBUTES,
  MEMBER_INDEX_NAME,
  MEMBER_PK_ATTRIBUTE,
  MEMBER_SK_ATTRIBUTE,
  PROJECT_ITEMS_INDEX_NAME,
  PROJECT_ITEMS_PK_ATTRIBUTE,
  PROJECT_ITEMS_PROJECTION,
  projectsTableName,
  simulationsTableName,
  TABLE_PARTITION_KEY,
  TABLE_SORT_KEY,
  TTL_ATTRIBUTE,
  type IndexProjection,
} from '../table-schema.js';

/** Props for the Metadata_Stack: only the shared frozen config (design). */
export type MetadataStackProps = SimtjStackProps;

/**
 * Map the schema's CloudFormation-named projection string to the CDK
 * `ProjectionType` enum. The enum values are identical strings, but the typed
 * props demand the enum member.
 */
function toCdkProjectionType(type: IndexProjection['projectionType']): ProjectionType {
  switch (type) {
    case 'ALL':
      return ProjectionType.ALL;
    case 'KEYS_ONLY':
      return ProjectionType.KEYS_ONLY;
    case 'INCLUDE':
      return ProjectionType.INCLUDE;
  }
}

/** The `GSI1` definition shared by both tables (9.2, 9.4): projection `ALL`. */
const GSI1_PROPS: GlobalSecondaryIndexPropsV2 = {
  indexName: GSI1_INDEX_NAME,
  partitionKey: { name: GSI1_PK_ATTRIBUTE, type: AttributeType.STRING },
  sortKey: { name: GSI1_SK_ATTRIBUTE, type: AttributeType.STRING },
  // Default projection for TableV2 GSIs is ALL; stated explicitly for the reader.
};

/**
 * Build the `ProjectItemsIndex` GSI props for a table from the schema's
 * per-table projection (9.12): partition key `ProjectItemsPK`, no sort key,
 * `KEYS_ONLY` on the Projects_Table and `INCLUDE` [`status`] on the
 * Simulations_Table. The `TableV2` GSI shape takes the projection via
 * `projectionType` + `nonKeyAttributes`.
 */
function projectItemsIndexProps(projection: IndexProjection): GlobalSecondaryIndexPropsV2 {
  return {
    indexName: PROJECT_ITEMS_INDEX_NAME,
    partitionKey: { name: PROJECT_ITEMS_PK_ATTRIBUTE, type: AttributeType.STRING },
    // No sort key: one project's items are a single partition queried whole.
    projectionType: toCdkProjectionType(projection.projectionType),
    ...(projection.nonKeyAttributes !== undefined
      ? { nonKeyAttributes: [...projection.nonKeyAttributes] }
      : {}),
  };
}

/**
 * The authoritative metadata store of one Environment: the Projects_Table and
 * the Simulations_Table (Requirement 9). Exposes both as typed construct
 * references for the Api_Stack and Simulation_Stack; every cross-stack link in
 * this app is a prop, never a name-based import (1.5). Consumers add their own
 * scoped IAM statements from `PERMISSIONS`; this stack grants nothing.
 */
export class MetadataStack extends SimtjStack {
  /** `SimTJ-<Env>-Projects` — projects, areas, scenarios, versions, membership. */
  readonly projectsTable: ITableV2;

  /** `SimTJ-<Env>-Simulations` — run records and their scenario-indexed views. */
  readonly simulationsTable: ITableV2;

  constructor(scope: Construct, name: string, props: MetadataStackProps) {
    // `bin/app.ts` passes `p('Metadata')` = `SimTJ-<Env>-Metadata`; `SimtjStack`
    // sets it as the stack name and asserts the `SimTJ-` prefix type.
    super(scope, name as StackName, props);
    const { config } = props;

    const retain = config.removal.stateful === 'RETAIN';
    const removalPolicy = retain ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
    const { deletionProtection } = config.removal;

    // Controls common to both tables (9.5–9.8): on-demand billing, PITR, the
    // AWS-owned SSE key (no KMS to manage or pay for, A-04), the `expiresAt` TTL
    // attribute, and the Environment removal/deletion-protection policy.
    const commonTableProps = {
      partitionKey: { name: TABLE_PARTITION_KEY, type: AttributeType.STRING },
      sortKey: { name: TABLE_SORT_KEY, type: AttributeType.STRING },
      // 9.5 — pay-per-request; no provisioned capacity to size or scale.
      billing: Billing.onDemand(),
      // 9.6 — point-in-time recovery on both tables.
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      // 9.7 — server-side encryption with the AWS-owned (DynamoDB-owned) key;
      // encryption at rest with no KMS key to manage or pay for (A-04).
      encryption: TableEncryptionV2.dynamoOwnedKey(),
      // 9.8 — idempotency records expire at `expiresAt`.
      timeToLiveAttribute: TTL_ATTRIBUTE,
      // Stateful-resource removal (cfg.removal): RETAIN + deletion protection in
      // `demo` so a teardown never destroys state; DESTROY + no protection in
      // `dev` so an ephemeral environment cleans up fully.
      removalPolicy,
      deletionProtection,
    } as const;

    // Projects_Table (9.1, 9.2, 9.11, 9.12): PK/SK, GSI1 (ALL), MemberIndex
    // (INCLUDE addedAt) and ProjectItemsIndex (KEYS_ONLY, no sort key).
    const projectsTable = new TableV2(this, 'ProjectsTable', {
      ...commonTableProps,
      tableName: projectsTableName(config.env),
      globalSecondaryIndexes: [
        GSI1_PROPS,
        {
          indexName: MEMBER_INDEX_NAME,
          partitionKey: { name: MEMBER_PK_ATTRIBUTE, type: AttributeType.STRING },
          sortKey: { name: MEMBER_SK_ATTRIBUTE, type: AttributeType.STRING },
          projectionType: ProjectionType.INCLUDE,
          nonKeyAttributes: [...MEMBER_INDEX_INCLUDED_ATTRIBUTES],
        },
        projectItemsIndexProps(PROJECT_ITEMS_PROJECTION.projects),
      ],
    });

    // Simulations_Table (9.3, 9.4, 9.12): PK/SK, GSI1 (ALL) and
    // ProjectItemsIndex (INCLUDE [status], no sort key). No MemberIndex here.
    const simulationsTable = new TableV2(this, 'SimulationsTable', {
      ...commonTableProps,
      tableName: simulationsTableName(config.env),
      globalSecondaryIndexes: [
        GSI1_PROPS,
        projectItemsIndexProps(PROJECT_ITEMS_PROJECTION.simulations),
      ],
    });

    // Narrow to the interface the consuming stacks depend on (same pattern as
    // the Storage_Stack's `Bucket as IBucket`): consumers only need `ITableV2`.
    // `TableV2` implements `ITableV2` at runtime; the cast satisfies
    // `exactOptionalPropertyTypes`, under which the concrete class's optional
    // `tableId`/`tableArn` tokens do not line up with the interface's required
    // members.
    this.projectsTable = projectsTable as ITableV2;
    this.simulationsTable = simulationsTable as ITableV2;
  }
}
