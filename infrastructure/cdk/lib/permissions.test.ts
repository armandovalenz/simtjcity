// Colocated sanity checks for the permission table and `toPolicyStatements`.
// The exhaustive linter and ARN property tests are separate tasks (4.4–4.9);
// these guard the shape, the A-48 amendments and the Environment scoping.

import { describe, expect, it } from 'vitest';

import type { ArnContext, ArnResourceNames, PermissionEntry, RoleId } from './permissions.js';
import { PERMISSIONS, lintPermissions, toPolicyStatements } from './permissions.js';

/** A fixture `ArnContext` with literal (non-token) names, for `dev`. */
function fixtureCtx(env: 'dev' | 'demo' = 'dev'): ArnContext {
  const names: ArnResourceNames = {
    artifactBucket: `simtj-${env}-artifacts`,
    projectsTable: env === 'dev' ? 'SimTJ-Dev-Projects' : 'SimTJ-Demo-Projects',
    simulationsTable: env === 'dev' ? 'SimTJ-Dev-Simulations' : 'SimTJ-Demo-Simulations',
    userPoolId: `${env}-pool`,
    functionName: (id) => `simtj-${env}-${id}`,
    roleName: (id) => `simtj-${env}-${id}-role`,
    stateMachineName: (name) => `SimTJ-${env}-${name}`,
    agentRuntimeId: (agent) => `simtj_${env}_${agent}`,
    ecrRepoName: (repo) => `simtj-${env}-${repo}`,
    taskDefinitionFamily: (job) => `simtj-${env}-${job}`,
    simClusterName: `simtj-${env}-sim`,
    ownLogGroupArn: `arn:aws:logs:us-west-2:111111111111:log-group:/aws/lambda/simtj-${env}:*`,
    bedrockModelArns: ['arn:aws:bedrock:us-west-2:111111111111:inference-profile/claude'],
    helperBedrockModelArns: ['UNUSED_HELPER_MODEL'],
    helperMemoryArn: 'UNUSED_HELPER_MEMORY',
    helperGuardrailArn: 'UNUSED_HELPER_GUARDRAIL',
    helperGuardrailVersionArn: 'UNUSED_HELPER_GUARDRAIL:1',
  };
  return { partition: 'aws', region: 'us-west-2', account: '111111111111', env, names };
}

/** All entries owned by one role. */
function entriesFor(role: RoleId) {
  return PERMISSIONS.filter((e) => e.component === role);
}

describe('PERMISSIONS table', () => {
  it('has a valid requestId on every entry', () => {
    for (const entry of PERMISSIONS) {
      expect(entry.requestId === 'PLATFORM' || /^IR-\d+$/.test(entry.requestId)).toBe(true);
    }
  });

  it('leaves no entry blocked (IR-014 GSI1 query is active, 3.17)', () => {
    expect(PERMISSIONS.some((e) => e.blocked === true)).toBe(false);
  });

  it('gives the comparison role a GSI1 Query on the Projects_Table (A-48, 3.17)', () => {
    const gsi1Query = entriesFor('comparison').some(
      (e) =>
        e.actions.includes('dynamodb:Query') &&
        e.resources.some((r) => r.kind === 'table' && r.table === 'projects' && r.index === 'GSI1'),
    );
    expect(gsi1Query).toBe(true);
  });

  it('gives each Self_Cleanup writer DeleteObject on only its own key (A-48, 3.16)', () => {
    const selfCleanup: ReadonlyArray<[RoleId, string]> = [
      ['comparison', 'comparisonResult'],
      ['planning-worker', 'planningResult'],
      ['evaluation-worker', 'evaluationReport'],
    ];
    for (const [role, pattern] of selfCleanup) {
      const deletes = entriesFor(role).flatMap((e) =>
        e.actions.includes('s3:DeleteObject') ? e.resources : [],
      );
      expect(deletes.length).toBe(1);
      expect(deletes[0]).toEqual({ kind: 's3', bucket: 'artifact', pattern });
    }
  });

  it('attaches the leading-keys condition to every ConditionCheckItem on projects (3.15)', () => {
    const roles = [
      'demand-build-task',
      'comparison',
      'planning-api',
      'planning-worker',
      'evaluation-api',
      'evaluation-worker',
      'run-create',
    ] as const;
    for (const role of roles) {
      const cc = entriesFor(role).filter((e) => e.actions.includes('dynamodb:ConditionCheckItem'));
      expect(cc.length).toBeGreaterThan(0);
      for (const entry of cc) {
        expect(entry.conditions?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys']).toEqual([
          'PROJECT#*',
        ]);
      }
    }
  });

  it('restricts each AI worker to invoking only its own runtime (3.9)', () => {
    const planning = entriesFor('planning-worker').find((e) =>
      e.actions.includes('bedrock-agentcore:InvokeAgentRuntime'),
    );
    const evaluation = entriesFor('evaluation-worker').find((e) =>
      e.actions.includes('bedrock-agentcore:InvokeAgentRuntime'),
    );
    expect(planning?.resources).toEqual([{ kind: 'agentRuntime', id: 'planning' }]);
    expect(evaluation?.resources).toEqual([{ kind: 'agentRuntime', id: 'evaluation' }]);
  });

  it('keeps runtime roles free of S3 and DynamoDB actions (13.1, 13.5)', () => {
    for (const role of ['planning-runtime', 'evaluation-runtime'] as const) {
      for (const entry of entriesFor(role)) {
        for (const action of entry.actions) {
          expect(action.startsWith('s3:')).toBe(false);
          expect(action.startsWith('dynamodb:')).toBe(false);
        }
      }
    }
  });
});

describe('toPolicyStatements', () => {
  it('renders Environment-scoped ARNs and skips empty/blocked entries', () => {
    const statements = toPolicyStatements(PERMISSIONS, fixtureCtx('dev'));
    // Every rendered resource ARN names the dev bucket/tables, never demo.
    for (const statement of statements) {
      for (const resource of statement.resources) {
        expect(resource).not.toContain('Demo');
        expect(resource).not.toContain('demo');
      }
    }
    // pre-token has no actions, so it contributes no statement.
    expect(statements.length).toBe(PERMISSIONS.filter((e) => e.actions.length > 0).length);
  });

  it('adds the s3:prefix projects/* condition to a ListBucket grant (22.4)', () => {
    const sweeper = PERMISSIONS.filter(
      (e) => e.component === 'orphan-sweeper' && e.actions.includes('s3:ListBucket'),
    );
    const [rendered] = toPolicyStatements(sweeper, fixtureCtx('dev'));
    const json = rendered?.toStatementJson() as {
      Condition?: { StringLike?: { 's3:prefix'?: string[] } };
    };
    expect(json.Condition?.StringLike?.['s3:prefix']).toEqual(['projects/*']);
  });

  it('resolves the sim-cluster sentinel in the run machine ecs:RunTask grant (3.6)', () => {
    const runTask = PERMISSIONS.filter(
      (e) => e.component === 'run-machine' && e.actions.includes('ecs:RunTask'),
    );
    const [rendered] = toPolicyStatements(runTask, fixtureCtx('dev'));
    const json = rendered?.toStatementJson() as {
      Condition?: { ArnEquals?: { 'ecs:cluster'?: string } };
    };
    expect(json.Condition?.ArnEquals?.['ecs:cluster']).toBe(
      'arn:aws:ecs:us-west-2:111111111111:cluster/simtj-dev-sim',
    );
  });
});

describe('run machine ecs:TagResource (IR-040)', () => {
  const tag = PERMISSIONS.filter((e) => e.actions.includes('ecs:TagResource'));

  it('is granted to the run machine only, on sim-cluster tasks, tag-on-create only', () => {
    expect(tag.map((e) => e.component)).toEqual(['run-machine']);
    const [rendered] = toPolicyStatements(tag, fixtureCtx('dev'));
    const json = rendered?.toStatementJson() as {
      Action: string;
      Resource: string | string[];
      Condition?: { StringEquals?: Record<string, string> };
    };
    expect(json.Action).toBe('ecs:TagResource');
    expect(json.Resource).toBe('arn:aws:ecs:us-west-2:111111111111:task/simtj-dev-sim/*');
    expect(json.Condition).toEqual({ StringEquals: { 'ecs:CreateAction': 'RunTask' } });
  });
});

describe('lintPermissions', () => {
  /**
   * Replace the first entry matching `find` with `patch` applied. `find`
   * defaults to the first entry owned by `role`.
   */
  function mutate(
    role: RoleId,
    patch: (e: PermissionEntry) => PermissionEntry,
    find: (e: PermissionEntry) => boolean = (e) => e.component === role,
  ): PermissionEntry[] {
    const index = PERMISSIONS.findIndex(find);
    expect(index).toBeGreaterThanOrEqual(0);
    const target = PERMISSIONS[index];
    if (target === undefined) throw new Error('no matching permission entry');
    const next = [...PERMISSIONS];
    next[index] = patch(target);
    return next;
  }

  it('reports no violation on the real PERMISSIONS table', () => {
    expect(lintPermissions(PERMISSIONS)).toEqual([]);
  });

  it('checks only the IR-NNN format when no register id set is given', () => {
    const mutated = mutate('project', (e) => ({ ...e, requestId: 'IR-999' }));
    // IR-999 is well-formed, so REGISTERED does not fire without a known-id set.
    expect(lintPermissions(mutated).some((v) => v.rule === 'REGISTERED')).toBe(false);
    // With a known-id set that lacks IR-999, REGISTERED fires.
    const known = new Set(['IR-001', 'IR-005']);
    expect(lintPermissions(mutated, undefined, known).some((v) => v.rule === 'REGISTERED')).toBe(
      true,
    );
  });

  it('catches a service wildcard action (NO_SERVICE_WILDCARD)', () => {
    const mutated = mutate('version', (e) => ({ ...e, actions: ['s3:*'] }));
    expect(lintPermissions(mutated).some((v) => v.rule === 'NO_SERVICE_WILDCARD')).toBe(true);
  });

  it('catches dynamodb:Scan anywhere (NO_SCAN)', () => {
    const mutated = mutate('run-read', (e) => ({ ...e, actions: [...e.actions, 'dynamodb:Scan'] }));
    expect(lintPermissions(mutated).some((v) => v.rule === 'NO_SCAN')).toBe(true);
  });

  it('catches an S3/DynamoDB action on a runtime role (AGENT_NO_DATA)', () => {
    const mutated = mutate('planning-runtime', (e) => ({
      ...e,
      actions: [...e.actions, 's3:GetObject'],
      resources: [...e.resources, { kind: 's3', bucket: 'artifact', pattern: 'ai' }],
    }));
    expect(lintPermissions(mutated).some((v) => v.rule === 'AGENT_NO_DATA')).toBe(true);
  });

  it('catches a worker invoking the other runtime (AGENTCORE_INVOKERS)', () => {
    const mutated = mutate(
      'planning-worker',
      (e) => ({ ...e, resources: [{ kind: 'agentRuntime', id: 'evaluation' }] }),
      (e) =>
        e.component === 'planning-worker' &&
        e.actions.includes('bedrock-agentcore:InvokeAgentRuntime'),
    );
    expect(lintPermissions(mutated).some((v) => v.rule === 'AGENTCORE_INVOKERS')).toBe(true);
  });

  it('catches a widened Self_Cleanup delete (PROJECT_DELETE_EXCLUSIVE)', () => {
    // planning-worker widened from planningResult to the whole `ai` area.
    const mutated = mutate(
      'planning-worker',
      (e) => ({ ...e, resources: [{ kind: 's3', bucket: 'artifact', pattern: 'ai' }] }),
      (e) => e.component === 'planning-worker' && e.actions.includes('s3:DeleteObject'),
    );
    expect(lintPermissions(mutated).some((v) => v.rule === 'PROJECT_DELETE_EXCLUSIVE')).toBe(true);
  });

  it('catches a ConditionCheckItem without the LeadingKeys condition (PROJECT_CONDITION_CHECK)', () => {
    const mutated = mutate(
      'comparison',
      (e) => ({
        component: e.component,
        actions: e.actions,
        resources: e.resources,
        requestingSpec: e.requestingSpec,
        requestId: e.requestId,
        reason: e.reason,
      }),
      (e) => e.component === 'comparison' && e.actions.includes('dynamodb:ConditionCheckItem'),
    );
    expect(lintPermissions(mutated).some((v) => v.rule === 'PROJECT_CONDITION_CHECK')).toBe(true);
  });

  it('catches a non-logs action on pre-token (PRETOKEN_LOGS_ONLY)', () => {
    const mutated = mutate('pre-token', (e) => ({
      ...e,
      actions: ['dynamodb:GetItem'],
      resources: [{ kind: 'table', table: 'projects' }],
    }));
    expect(lintPermissions(mutated).some((v) => v.rule === 'PRETOKEN_LOGS_ONLY')).toBe(true);
  });
});

describe('IR-043 transit catalog grant', () => {
  const entries = PERMISSIONS.filter((e) => e.requestId === 'IR-043');
  it('gives artifact-access s3:GetObject only, on the catalog display and manifest patterns', () => {
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry?.component).toBe('artifact-access');
    expect(entry?.actions).toEqual(['s3:GetObject']);
    expect(entry?.resources).toEqual([
      { kind: 's3', bucket: 'artifact', pattern: 'transitCatalogDisplay' },
      { kind: 's3', bucket: 'artifact', pattern: 'transitCatalogManifest' },
    ]);
  });
});
describe('IR-044 network prep transit catalog grant', () => {
  const entries = PERMISSIONS.filter((e) => e.requestId === 'IR-044');
  it('gives network-prep-task s3:GetObject only, on the three catalog keys', () => {
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry?.component).toBe('network-prep-task');
    expect(entry?.actions).toEqual(['s3:GetObject']);
    expect(entry?.resources).toEqual([
      { kind: 's3', bucket: 'artifact', pattern: 'transitCatalogOriginalRoutes' },
      { kind: 's3', bucket: 'artifact', pattern: 'transitStopCatalogManifest' },
      { kind: 's3', bucket: 'artifact', pattern: 'transitStopCatalogStops' },
    ]);
  });
});
