// Feature: infrastructure-security — wave-4 Request_Register batch (IR-012 SR-02..SR-05,
// IR-013, IR-014 least privilege, IR-010 X-02, IR-019 API limit read).
//
// Example tests on the real `PERMISSIONS` table. They pin each grant the batch added
// or removed, so a regression names the request it breaks.
import { describe, expect, it } from 'vitest';

import { LIMIT_DEFINITIONS } from '../lib/limits.js';
import type { PermissionEntry, ResourceRef, RoleId } from '../lib/permissions.js';
import { PERMISSIONS, lintPermissions } from '../lib/permissions.js';

const entriesOf = (role: RoleId): PermissionEntry[] =>
  PERMISSIONS.filter((e) => e.component === role);

/** Every (action, resource) pair a role holds. */
function pairsOf(role: RoleId): Array<{ action: string; resource: ResourceRef }> {
  return entriesOf(role).flatMap((e) =>
    e.actions.flatMap((action) => e.resources.map((resource) => ({ action, resource }))),
  );
}

const holds = (
  role: RoleId,
  action: string,
  match: Partial<Record<string, unknown>> = {},
): boolean =>
  pairsOf(role).some(
    (p) =>
      p.action === action &&
      Object.entries(match).every(([k, v]) => (p.resource as Record<string, unknown>)[k] === v),
  );

const actionsOn = (role: RoleId, kind: string, key: string, value: unknown): string[] =>
  pairsOf(role)
    .filter(
      (p) => p.resource.kind === kind && (p.resource as Record<string, unknown>)[key] === value,
    )
    .map((p) => p.action)
    .sort();

const RUN_TOPICS = { kind: 'iotTopic', pattern: 'topic/simtj/<env>/projects/*/runs/*' };

describe('IR-012 simulation-lifecycle grants (SR-02..SR-05)', () => {
  it('SR-02: run-create deletes only the run input bundle and publishes run topics', () => {
    expect(holds('run-create', 's3:DeleteObject', { kind: 's3', pattern: 'runInputs' })).toBe(true);
    const deletes = pairsOf('run-create').filter((p) => p.action === 's3:DeleteObject');
    expect(deletes.map((p) => (p.resource as { pattern?: string }).pattern)).toEqual(['runInputs']);
    expect(holds('run-create', 'iot:Publish', RUN_TOPICS)).toBe(true);
  });

  it('SR-03: run-failure-handler may stop tasks in the sim cluster', () => {
    expect(holds('run-failure-handler', 'ecs:StopTask', { kind: 'ecsTask', cluster: 'sim' })).toBe(
      true,
    );
  });

  it('SR-04: run-cancel publishes the CANCELLED status to run topics', () => {
    expect(holds('run-cancel', 'iot:Publish', RUN_TOPICS)).toBe(true);
    expect(holds('run-cancel', 'ecs:StopTask', { kind: 'ecsTask', cluster: 'sim' })).toBe(true);
    expect(holds('run-cancel', 'states:StopExecution', { kind: 'execution' })).toBe(true);
  });

  it('SR-05: the price parameters exist, are readable by exactly the finalizer and failure handler', () => {
    const prices = LIMIT_DEFINITIONS.filter((d) => d.name.startsWith('fargateArm64'));
    expect(prices.map((d) => d.name)).toEqual(['fargateArm64VcpuHourUsd', 'fargateArm64GbHourUsd']);
    for (const price of prices) {
      expect([...price.readers].sort()).toEqual(['run-failure-handler', 'run-finalizer']);
    }
    for (const role of ['run-finalizer', 'run-failure-handler'] as const) {
      const read = pairsOf(role).find(
        (p) => p.action === 'ssm:GetParameter' && p.resource.kind === 'limits',
      );
      expect(read?.resource).toEqual({
        kind: 'limits',
        names: ['fargateArm64VcpuHourUsd', 'fargateArm64GbHourUsd'],
      });
    }
  });

  it('every role that publishes run events holds iot:Publish on the run topics only', () => {
    const publishers = new Set(
      PERMISSIONS.filter((e) => e.actions.includes('iot:Publish')).map((e) => e.component),
    );
    expect([...publishers].sort()).toEqual(
      [
        'run-cancel',
        'run-create',
        'run-failure-handler',
        'run-finalizer',
        'run-reconciler',
        'run-validator',
        'sumo-task',
      ].sort(),
    );
  });
});

describe('IR-013 realtime', () => {
  it('the SUMO task holds no iot:Connect (the runner publishes over the HTTPS data plane)', () => {
    const actions = entriesOf('sumo-task').flatMap((e) => e.actions);
    expect(actions).not.toContain('iot:Connect');
    expect(actions).toContain('iot:Publish');
  });

  it('nothing in the table grants iot:Connect to a Lambda or task role', () => {
    const connectors = PERMISSIONS.filter((e) => e.actions.includes('iot:Connect'));
    expect(connectors).toEqual([]);
  });
});

describe('IR-014 comparison least privilege', () => {
  it('Simulations_Table: GetItem only', () => {
    expect(actionsOn('comparison', 'table', 'table', 'simulations')).toEqual(['dynamodb:GetItem']);
  });

  it('Projects_Table: GetItem, PutItem and ConditionCheckItem on the table, Query on GSI1 only', () => {
    const tableLevel = pairsOf('comparison').filter(
      (p) =>
        p.resource.kind === 'table' &&
        p.resource.table === 'projects' &&
        p.resource.index === undefined,
    );
    expect(tableLevel.map((p) => p.action).sort()).toEqual([
      'dynamodb:ConditionCheckItem',
      'dynamodb:GetItem',
      'dynamodb:PutItem',
    ]);
    const indexed = pairsOf('comparison').filter(
      (p) => p.resource.kind === 'table' && p.resource.index !== undefined,
    );
    expect(indexed.map((p) => `${p.action}@${(p.resource as { index: string }).index}`)).toEqual([
      'dynamodb:Query@GSI1',
    ]);
  });

  it('holds no Update, Delete, Scan or BatchGet action on DynamoDB', () => {
    const actions = entriesOf('comparison').flatMap((e) => e.actions);
    for (const forbidden of [
      'dynamodb:UpdateItem',
      'dynamodb:DeleteItem',
      'dynamodb:Scan',
      'dynamodb:BatchGetItem',
      'dynamodb:BatchWriteItem',
    ]) {
      expect(actions, forbidden).not.toContain(forbidden);
    }
  });

  it('S3: reads run manifests, metrics, demand manifests and its result; writes and deletes only the result key', () => {
    const patterns = (action: string): string[] =>
      pairsOf('comparison')
        .filter((p) => p.action === action)
        .map((p) => (p.resource as { pattern: string }).pattern)
        .sort();
    expect(patterns('s3:GetObject')).toEqual(
      [
        'comparisonResult',
        'demand/*/manifest.json',
        'runOutputs/manifest.json',
        'runOutputs/metrics.json',
      ].sort(),
    );
    expect(patterns('s3:PutObject')).toEqual(['comparisonResult']);
    expect(patterns('s3:DeleteObject')).toEqual(['comparisonResult']);
  });
});

describe('IR-010 demand-build X-02 and IR-011 sweeper', () => {
  it('demand-build-task may delete only under the demand revision prefix', () => {
    const deletes = pairsOf('demand-build-task').filter((p) => p.action === 's3:DeleteObject');
    expect(deletes.map((p) => (p.resource as { pattern?: string }).pattern)).toEqual(['demand']);
  });

  it('orphan-sweeper still does not delete demand keys (the sweeper refuses them)', () => {
    const deletes = pairsOf('orphan-sweeper')
      .filter((p) => p.action === 's3:DeleteObject')
      .map((p) => (p.resource as { pattern?: string }).pattern)
      .sort();
    expect(deletes).toEqual(['networkRevision', 'scenarioVersion', 'zoneSet']);
  });
});

describe('IR-019 project-delete-api', () => {
  it('reads maxProjectDeletionSeconds and nothing else from SSM', () => {
    const reads = pairsOf('project-delete-api').filter((p) => p.action === 'ssm:GetParameter');
    expect(reads.map((p) => p.resource)).toEqual([
      { kind: 'limits', names: ['maxProjectDeletionSeconds'] },
    ]);
  });
});

describe('the amended table', () => {
  it('lints clean', () => {
    expect(lintPermissions(PERMISSIONS)).toEqual([]);
  });
});
