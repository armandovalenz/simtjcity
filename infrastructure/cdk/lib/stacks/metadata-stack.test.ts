// Full Template.fromStack unit tests for the Metadata_Stack (task 10.2).
//
// The Metadata_Stack is the authoritative metadata store of one Environment: the
// two DynamoDB tables `SimTJ-<Env>-Projects` and `SimTJ-<Env>-Simulations` and
// nothing else (9.10, "No third table"). CDK `TableV2` synthesizes as
// `AWS::DynamoDB::GlobalTable`, so these assertions target that resource type and
// the property locations CDK actually emits:
//   - top level: `KeySchema` (PK HASH / SK RANGE), `GlobalSecondaryIndexes`
//     (each with full `KeySchema` + `Projection`), `BillingMode PAY_PER_REQUEST`,
//     `SSESpecification`, `TimeToLiveSpecification`;
//   - per replica (`Replicas[0]`): `PointInTimeRecoverySpecification` and
//     `DeletionProtectionEnabled`.
//
// These pin the Requirement 9 controls (9.1–9.12) and the per-Environment
// removal policy against the synthesized CloudFormation template:
//   - exactly two GlobalTables, named SimTJ-<Env>-Projects / SimTJ-<Env>-
//     Simulations (9.1, 9.3, 9.10);
//   - PK (HASH) / SK (RANGE) key schema on both (9.1, 9.3);
//   - GSI1 (GSI1PK/GSI1SK) on both, projection ALL (9.2, 9.4);
//   - MemberIndex (MemberPK/MemberSK, INCLUDE [addedAt]) on the Projects_Table
//     only; the Simulations_Table has no MemberIndex (9.11);
//   - ProjectItemsIndex (ProjectItemsPK partition key, no sort key) on BOTH
//     tables: KEYS_ONLY on projects, INCLUDE [status] on simulations (9.12, A-48);
//   - on-demand (pay-per-request) billing, no provisioned throughput (9.5);
//   - PITR enabled, SSE present, TTL on `expiresAt` enabled (9.6, 9.7, 9.8);
//   - demo → DeletionProtectionEnabled true + DeletionPolicy Retain; dev →
//     deletion protection false + DeletionPolicy Delete (cfg.removal);
//   - the physical stack name SimTJ-Dev-Metadata / SimTJ-Demo-Metadata.
//
// Index names, key attribute names, projections and the TTL attribute are
// imported from `lib/table-schema.ts` — the single source the stack itself uses —
// rather than hard-coded, so a schema rename moves the test with the resource.
// Both dev and demo InfraConfig objects are built via loadConfig(reader, {}) from
// the committed cdk.json, reusing the reader/helper pattern from the other stack
// tests.

import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { type ContextReader, type InfraConfig, loadConfig } from '../config.js';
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
} from '../table-schema.js';
import { MetadataStack } from './metadata-stack.js';

const GLOBAL_TABLE = 'AWS::DynamoDB::GlobalTable';

const COMMITTED = (cdkJson as { context: { environments: Record<string, unknown> } }).context
  .environments;

function reader(top: Record<string, unknown>): ContextReader {
  return {
    tryGetContext(key: string): unknown {
      if (key === 'environments') return COMMITTED;
      return top[key];
    },
  };
}

function configFor(env: 'dev' | 'demo'): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2' }), {});
}

/** The physical stack name `bin/app.ts` passes as `p('Metadata')`. */
function stackNameFor(env: 'dev' | 'demo'): `SimTJ-${string}` {
  return `SimTJ-${env === 'dev' ? 'Dev' : 'Demo'}-Metadata`;
}

function metadataStack(env: 'dev' | 'demo'): MetadataStack {
  return new MetadataStack(new App(), stackNameFor(env), { config: configFor(env) });
}

function templateFor(env: 'dev' | 'demo'): Template {
  return Template.fromStack(metadataStack(env));
}

// ---------------------------------------------------------------------------
// Template shapes used by several assertions.
// ---------------------------------------------------------------------------

/** A single DynamoDB key-schema member as CloudFormation emits it. */
interface KeySchemaMember {
  readonly AttributeName: string;
  readonly KeyType: string;
}

/** One GSI as CloudFormation emits it on a GlobalTable (full key schema). */
interface GsiProps {
  readonly IndexName: string;
  readonly KeySchema: KeySchemaMember[];
  readonly Projection: { ProjectionType: string; NonKeyAttributes?: string[] };
}

/** One synthesized GlobalTable resource's Properties block. */
interface GlobalTableProps {
  readonly TableName: string;
  readonly BillingMode: string;
  readonly KeySchema: KeySchemaMember[];
  readonly GlobalSecondaryIndexes?: GsiProps[];
  readonly SSESpecification?: Record<string, unknown>;
  readonly TimeToLiveSpecification?: { AttributeName: string; Enabled: boolean };
  readonly ProvisionedThroughput?: unknown;
  readonly Replicas?: {
    DeletionProtectionEnabled?: boolean;
    PointInTimeRecoverySpecification?: { PointInTimeRecoveryEnabled: boolean };
    Region: string;
  }[];
}

/** Return the two tables of one Environment keyed by their physical TableName. */
function tablesByName(env: 'dev' | 'demo'): Record<string, GlobalTableProps> {
  const resources = templateFor(env).findResources(GLOBAL_TABLE);
  const byName: Record<string, GlobalTableProps> = {};
  for (const resource of Object.values(resources)) {
    const props = resource.Properties as GlobalTableProps;
    byName[props.TableName] = props;
  }
  return byName;
}

function projectsProps(env: 'dev' | 'demo'): GlobalTableProps {
  const props = tablesByName(env)[projectsTableName(env)];
  expect(props, `Projects_Table in ${env}`).toBeDefined();
  return props as GlobalTableProps;
}

function simulationsProps(env: 'dev' | 'demo'): GlobalTableProps {
  const props = tablesByName(env)[simulationsTableName(env)];
  expect(props, `Simulations_Table in ${env}`).toBeDefined();
  return props as GlobalTableProps;
}

function gsiByName(props: GlobalTableProps, indexName: string): GsiProps | undefined {
  return (props.GlobalSecondaryIndexes ?? []).find((gsi) => gsi.IndexName === indexName);
}

const ENVS = ['dev', 'demo'] as const;

describe('MetadataStack', () => {
  it('names the stack SimTJ-Dev-Metadata / SimTJ-Demo-Metadata', () => {
    expect(metadataStack('dev').stackName).toBe('SimTJ-Dev-Metadata');
    expect(metadataStack('demo').stackName).toBe('SimTJ-Demo-Metadata');
  });

  it('creates exactly the two metadata tables, named SimTJ-<Env>-Projects / -Simulations (9.10, no third table)', () => {
    for (const env of ENVS) {
      templateFor(env).resourceCountIs(GLOBAL_TABLE, 2);
      const names = Object.keys(tablesByName(env)).sort();
      expect(names).toEqual([simulationsTableName(env), projectsTableName(env)].sort());
    }
  });

  it('gives both tables a PK (HASH) / SK (RANGE) key schema (9.1, 9.3)', () => {
    for (const env of ENVS) {
      for (const props of [projectsProps(env), simulationsProps(env)]) {
        expect(props.KeySchema).toEqual([
          { AttributeName: TABLE_PARTITION_KEY, KeyType: 'HASH' },
          { AttributeName: TABLE_SORT_KEY, KeyType: 'RANGE' },
        ]);
      }
    }
  });

  it('defines GSI1 (GSI1PK HASH / GSI1SK RANGE, projection ALL) on both tables (9.2, 9.4)', () => {
    for (const env of ENVS) {
      for (const props of [projectsProps(env), simulationsProps(env)]) {
        const gsi1 = gsiByName(props, GSI1_INDEX_NAME);
        expect(gsi1, `GSI1 on ${props.TableName}`).toBeDefined();
        expect(gsi1?.KeySchema).toEqual([
          { AttributeName: GSI1_PK_ATTRIBUTE, KeyType: 'HASH' },
          { AttributeName: GSI1_SK_ATTRIBUTE, KeyType: 'RANGE' },
        ]);
        expect(gsi1?.Projection).toEqual({ ProjectionType: 'ALL' });
      }
    }
  });

  it('defines MemberIndex (MemberPK/MemberSK, INCLUDE [addedAt]) on the Projects_Table only (9.11)', () => {
    for (const env of ENVS) {
      const member = gsiByName(projectsProps(env), MEMBER_INDEX_NAME);
      expect(member, `MemberIndex on Projects_Table in ${env}`).toBeDefined();
      expect(member?.KeySchema).toEqual([
        { AttributeName: MEMBER_PK_ATTRIBUTE, KeyType: 'HASH' },
        { AttributeName: MEMBER_SK_ATTRIBUTE, KeyType: 'RANGE' },
      ]);
      expect(member?.Projection).toEqual({
        ProjectionType: 'INCLUDE',
        NonKeyAttributes: [...MEMBER_INDEX_INCLUDED_ATTRIBUTES],
      });
      // Exactly ['addedAt'] — no extra included attributes.
      expect(member?.Projection.NonKeyAttributes).toEqual(['addedAt']);

      // The Simulations_Table carries no MemberIndex.
      expect(gsiByName(simulationsProps(env), MEMBER_INDEX_NAME)).toBeUndefined();
    }
  });

  it('defines ProjectItemsIndex (ProjectItemsPK, no sort key) on both tables: KEYS_ONLY on projects, INCLUDE [status] on simulations (9.12)', () => {
    for (const env of ENVS) {
      const onProjects = gsiByName(projectsProps(env), PROJECT_ITEMS_INDEX_NAME);
      const onSimulations = gsiByName(simulationsProps(env), PROJECT_ITEMS_INDEX_NAME);
      expect(onProjects, `ProjectItemsIndex on Projects_Table in ${env}`).toBeDefined();
      expect(onSimulations, `ProjectItemsIndex on Simulations_Table in ${env}`).toBeDefined();

      // Partition key ProjectItemsPK and no sort key (no RANGE member) on both.
      for (const gsi of [onProjects, onSimulations]) {
        expect(gsi?.KeySchema).toEqual([
          { AttributeName: PROJECT_ITEMS_PK_ATTRIBUTE, KeyType: 'HASH' },
        ]);
        expect(gsi?.KeySchema.some((k) => k.KeyType === 'RANGE')).toBe(false);
      }

      // Projection differs by table and matches the schema's source of truth.
      expect(onProjects?.Projection).toEqual({
        ProjectionType: PROJECT_ITEMS_PROJECTION.projects.projectionType,
      });
      expect(onProjects?.Projection).toEqual({ ProjectionType: 'KEYS_ONLY' });
      expect(onProjects?.Projection.NonKeyAttributes).toBeUndefined();

      expect(onSimulations?.Projection).toEqual({
        ProjectionType: PROJECT_ITEMS_PROJECTION.simulations.projectionType,
        NonKeyAttributes: [...(PROJECT_ITEMS_PROJECTION.simulations.nonKeyAttributes ?? [])],
      });
      expect(onSimulations?.Projection).toEqual({
        ProjectionType: 'INCLUDE',
        NonKeyAttributes: ['status'],
      });
    }
  });

  it('bills both tables on-demand (PAY_PER_REQUEST) with no provisioned throughput (9.5)', () => {
    for (const env of ENVS) {
      for (const props of [projectsProps(env), simulationsProps(env)]) {
        expect(props.BillingMode).toBe('PAY_PER_REQUEST');
        expect(props.ProvisionedThroughput).toBeUndefined();
      }
      // Belt and braces: no table carries a ProvisionedThroughput property.
      templateFor(env).hasResourceProperties(
        GLOBAL_TABLE,
        Match.not(Match.objectLike({ ProvisionedThroughput: Match.anyValue() })),
      );
    }
  });

  it('enables point-in-time recovery on both tables (per replica) (9.6)', () => {
    for (const env of ENVS) {
      for (const props of [projectsProps(env), simulationsProps(env)]) {
        const replica = props.Replicas?.[0];
        expect(replica, `replica of ${props.TableName}`).toBeDefined();
        expect(replica?.PointInTimeRecoverySpecification).toEqual({
          PointInTimeRecoveryEnabled: true,
        });
      }
    }
  });

  it('configures server-side encryption (SSESpecification present) on both tables (9.7)', () => {
    for (const env of ENVS) {
      for (const props of [projectsProps(env), simulationsProps(env)]) {
        // TableV2 with the AWS-owned key emits an SSESpecification block; it is
        // present (SSEEnabled false = DynamoDB-owned key, no KMS, A-04).
        expect(props.SSESpecification).toBeDefined();
      }
    }
  });

  it('enables TTL on the `expiresAt` attribute on both tables (9.8)', () => {
    for (const env of ENVS) {
      for (const props of [projectsProps(env), simulationsProps(env)]) {
        expect(props.TimeToLiveSpecification).toEqual({
          AttributeName: TTL_ATTRIBUTE,
          Enabled: true,
        });
      }
    }
  });

  it('retains the demo tables: DeletionProtectionEnabled true + DeletionPolicy Retain', () => {
    const template = templateFor('demo');
    template.hasResource(GLOBAL_TABLE, {
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
    });
    for (const props of [projectsProps('demo'), simulationsProps('demo')]) {
      expect(props.Replicas?.[0]?.DeletionProtectionEnabled).toBe(true);
    }
  });

  it('removes the dev tables: deletion protection false + DeletionPolicy Delete', () => {
    const template = templateFor('dev');
    template.hasResource(GLOBAL_TABLE, {
      DeletionPolicy: 'Delete',
      UpdateReplacePolicy: 'Delete',
    });
    for (const props of [projectsProps('dev'), simulationsProps('dev')]) {
      expect(props.Replicas?.[0]?.DeletionProtectionEnabled).toBe(false);
    }
  });

  it('exposes the two tables as typed construct references', () => {
    const stack = metadataStack('dev');
    expect(stack.projectsTable).toBeDefined();
    expect(stack.simulationsTable).toBeDefined();
    expect(stack.projectsTable.tableName).toBeDefined();
    expect(stack.simulationsTable.tableName).toBeDefined();
  });
});
