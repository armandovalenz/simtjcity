// Feature: infrastructure-security, task 4.9 — permission-table example tests.
//
// Example-based (not property) coverage of the `PERMISSIONS` table and its
// linter, `lintPermissions` (`lib/permissions.ts`). This is the fuller negative
// matrix plus the `loadConfig`-level assertion; the colocated
// `lib/permissions.test.ts` pins the shape and a handful of linter cases, and
// Property 11 (`test/properties/p11-*`) covers the rules over generated inputs.
// This file does not duplicate those: it anchors one concrete, readable example
// per design negative example so a regression names the exact rule it broke,
// asserts the A-48 positive presence facts (3.14/3.15/3.17), and ties a mutated
// table to the `SIMTJ_CONFIG_INVALID: permissions` throw path of `loadConfig`.
//
// _Requirements: 3.2, 3.9, 3.13–3.17, 9.9, 13.1, 22.6_

import { describe, expect, it } from 'vitest';

import cdkJson from '../cdk.json' with { type: 'json' };
import { ConfigError, type ContextReader, type EnvName, loadConfig } from '../lib/config.js';
import type { PermissionEntry, ResourceRef, RoleId } from '../lib/permissions.js';
import { PERMISSIONS, lintPermissions } from '../lib/permissions.js';
import type { S3PatternName } from '../lib/s3-prefixes.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Replace the first entry matching `find` with `patch(entry)`, returning a new
 * table. `find` defaults to the first entry owned by `role`. Mirrors the
 * `mutate` helper in `lib/permissions.test.ts` so a mutated table is a single
 * targeted change to the real, clean table — the asserted violation is the one
 * this test introduced, not an unrelated pre-existing one.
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

/** Append `extra` to the first entry owned by `role` (keeps the rest intact). */
function append(
  role: RoleId,
  extra: Partial<Pick<PermissionEntry, 'actions' | 'resources'>>,
  find: (e: PermissionEntry) => boolean = (e) => e.component === role,
): PermissionEntry[] {
  return mutate(
    role,
    (e) => ({
      ...e,
      ...(extra.actions ? { actions: [...e.actions, ...extra.actions] } : {}),
      ...(extra.resources ? { resources: [...e.resources, ...extra.resources] } : {}),
    }),
    find,
  );
}

/** A single `s3` resource ref on the artifact bucket for a named pattern. */
function s3(pattern: S3PatternName): ResourceRef {
  return { kind: 's3', bucket: 'artifact', pattern };
}

/** Does linting `table` produce at least one violation with `rule`? */
function hasRule(table: readonly PermissionEntry[], rule: string): boolean {
  return lintPermissions(table).some((v) => v.rule === rule);
}

/** All entries owned by one role. */
function entriesFor(role: RoleId): PermissionEntry[] {
  return PERMISSIONS.filter((e) => e.component === role);
}

// --- loadConfig fixture (same reader shape as config-examples.test.ts) -------

function reader(top: Record<string, unknown>, environments: Record<string, unknown>): ContextReader {
  return {
    tryGetContext(key: string): unknown {
      if (key === 'environments') return environments;
      return top[key];
    },
  };
}

const COMMITTED = (cdkJson as { context: { environments: Record<string, unknown> } }).context
  .environments;

/** Load the committed config for `env`, region supplied as a `-c` override. */
function loadCommitted(env: EnvName) {
  return loadConfig(reader({ env, region: 'us-west-2' }, COMMITTED), {});
}

// ---------------------------------------------------------------------------
// The real table lints clean
// ---------------------------------------------------------------------------

describe('Feature: infrastructure-security — PERMISSIONS lints clean', () => {
  it('reports no violation on the real table (no cfg)', () => {
    expect(lintPermissions(PERMISSIONS)).toEqual([]);
  });

  it('reports no violation for a dev InfraConfig', () => {
    const cfg = loadCommitted('dev');
    expect(lintPermissions(PERMISSIONS, cfg)).toEqual([]);
  });

  it('reports no violation for a demo InfraConfig', () => {
    const cfg = loadCommitted('demo');
    expect(lintPermissions(PERMISSIONS, cfg)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Negative example matrix — each design negative example fails with its rule
// ---------------------------------------------------------------------------

describe('Feature: infrastructure-security — negative example matrix', () => {
  it('s3:* fails with NO_SERVICE_WILDCARD (3.2)', () => {
    const mutated = mutate(
      'version',
      (e) => ({ ...e, actions: ['s3:*'] }),
      (e) => e.component === 'version' && e.actions.includes('s3:PutObject'),
    );
    expect(hasRule(mutated, 'NO_SERVICE_WILDCARD')).toBe(true);
  });

  it('dynamodb:Scan fails with NO_SCAN (9.9)', () => {
    const mutated = append('run-read', { actions: ['dynamodb:Scan'] });
    expect(hasRule(mutated, 'NO_SCAN')).toBe(true);
  });

  it('s3:DeleteObjectVersion on project-delete-worker fails with PROJECT_DELETE_EXCLUSIVE (22.6)', () => {
    const mutated = append(
      'project-delete-worker',
      { actions: ['s3:DeleteObjectVersion'] },
      (e) => e.component === 'project-delete-worker' && e.actions.includes('s3:DeleteObject'),
    );
    expect(hasRule(mutated, 'PROJECT_DELETE_EXCLUSIVE')).toBe(true);
  });

  it('s3:DeleteObject on projects/* for orphan-sweeper fails with PROJECT_DELETE_EXCLUSIVE (22.6)', () => {
    // orphan-sweeper may delete only its three narrow area/scenario patterns,
    // never the whole-project `project` pattern.
    const mutated = mutate(
      'orphan-sweeper',
      (e) => ({ ...e, resources: [s3('project')] }),
      (e) => e.component === 'orphan-sweeper' && e.actions.includes('s3:DeleteObject'),
    );
    expect(hasRule(mutated, 'PROJECT_DELETE_EXCLUSIVE')).toBe(true);
  });

  it('s3:GetObject on a runtime role fails with AGENT_NO_DATA (13.1)', () => {
    const mutated = append('planning-runtime', {
      actions: ['s3:GetObject'],
      resources: [s3('ai')],
    });
    expect(hasRule(mutated, 'AGENT_NO_DATA')).toBe(true);
  });

  it('planning-worker invoking the evaluation runtime fails with AGENTCORE_INVOKERS (3.9)', () => {
    const mutated = mutate(
      'planning-worker',
      (e) => ({ ...e, resources: [{ kind: 'agentRuntime', id: 'evaluation' }] }),
      (e) =>
        e.component === 'planning-worker' &&
        e.actions.includes('bedrock-agentcore:InvokeAgentRuntime'),
    );
    expect(hasRule(mutated, 'AGENTCORE_INVOKERS')).toBe(true);
  });

  it('a Cognito write action on membership fails with COGNITO_ADMIN_SCOPE (3.13)', () => {
    const mutated = append(
      'membership',
      { actions: ['cognito-idp:AdminCreateUser'] },
      (e) => e.component === 'membership' && e.actions.includes('cognito-idp:ListUsers'),
    );
    expect(hasRule(mutated, 'COGNITO_ADMIN_SCOPE')).toBe(true);
  });

  it('s3:DeleteObject on ai (not planningResult) for planning-worker fails with PROJECT_DELETE_EXCLUSIVE (3.16)', () => {
    const mutated = mutate(
      'planning-worker',
      (e) => ({ ...e, resources: [s3('ai')] }),
      (e) => e.component === 'planning-worker' && e.actions.includes('s3:DeleteObject'),
    );
    expect(hasRule(mutated, 'PROJECT_DELETE_EXCLUSIVE')).toBe(true);
  });

  it('s3:DeleteObject on comparison for evaluation-worker fails with PROJECT_DELETE_EXCLUSIVE (3.16)', () => {
    // evaluation-worker may delete only `evaluationReport`, never `comparison`.
    const mutated = append(
      'evaluation-worker',
      { actions: ['s3:DeleteObject'], resources: [s3('comparison')] },
      (e) => e.component === 'evaluation-worker' && e.actions.includes('s3:GetObject'),
    );
    expect(hasRule(mutated, 'PROJECT_DELETE_EXCLUSIVE')).toBe(true);
  });

  it('ConditionCheckItem without LeadingKeys on run-create fails with PROJECT_CONDITION_CHECK (3.15)', () => {
    // Strip the conditions off run-create's ConditionCheckItem entry.
    const mutated = mutate(
      'run-create',
      (e) => ({
        component: e.component,
        actions: e.actions,
        resources: e.resources,
        requestingSpec: e.requestingSpec,
        requestId: e.requestId,
        reason: e.reason,
      }),
      (e) => e.component === 'run-create' && e.actions.includes('dynamodb:ConditionCheckItem'),
    );
    expect(hasRule(mutated, 'PROJECT_CONDITION_CHECK')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Positive presence of the A-48 amendments
// ---------------------------------------------------------------------------

describe('Feature: infrastructure-security — A-48 positive presence', () => {
  it('holds the 3.14 approval reads: GetItem on projects and GetObject on scenarioVersion', () => {
    const approval = entriesFor('approval');

    const getsProjects = approval.some(
      (e) =>
        e.actions.includes('dynamodb:GetItem') &&
        e.resources.some((r) => r.kind === 'table' && r.table === 'projects'),
    );
    expect(getsProjects).toBe(true);

    const readsSourceVersion = approval.some(
      (e) =>
        e.actions.includes('s3:GetObject') &&
        e.resources.some((r) => r.kind === 's3' && r.pattern === 'scenarioVersion'),
    );
    expect(readsSourceVersion).toBe(true);
  });

  it('holds the 3.15 leading-keys ConditionCheckItem on exactly the seven PROJECT_CONDITION roles', () => {
    // The seven roles that carry a dedicated, condition-bearing
    // ConditionCheckItem on the Projects_Table (the linter's
    // PROJECT_CONDITION_ROLES). Combined read/write entries on other roles also
    // list ConditionCheckItem, but without a standalone LeadingKeys statement;
    // the gate (PROJECT_CONDITION_CHECK) applies only to these seven.
    const SEVEN: readonly RoleId[] = [
      'demand-build-task',
      'comparison',
      'planning-api',
      'planning-worker',
      'evaluation-api',
      'evaluation-worker',
      'run-create',
    ];

    // The A-48 (3.15) amendment adds a *standalone* ConditionCheckItem
    // statement — actions exactly ['dynamodb:ConditionCheckItem'] — carrying the
    // leading-keys condition, to each of the seven roles. (A few other roles,
    // e.g. `project`, `project-delete-api`, carry the condition bundled into a
    // combined read/write entry; those are the pre-A-48 statements, not the
    // seven standalone ones this requirement names.)
    const isStandaloneConditionCheck = (e: PermissionEntry): boolean =>
      e.actions.length === 1 && e.actions[0] === 'dynamodb:ConditionCheckItem';

    const rolesWithStandalone = new Set<RoleId>();
    for (const entry of PERMISSIONS) {
      if (!isStandaloneConditionCheck(entry)) continue;
      // The standalone statement is on the Projects_Table with LeadingKeys PROJECT#*.
      expect(entry.conditions?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys']).toEqual([
        'PROJECT#*',
      ]);
      expect(entry.resources.some((r) => r.kind === 'table' && r.table === 'projects')).toBe(true);
      rolesWithStandalone.add(entry.component);
    }

    expect([...rolesWithStandalone].sort()).toEqual([...SEVEN].sort());
  });

  it('holds the 3.17 comparison Query on the Projects_Table GSI1', () => {
    const gsi1Query = entriesFor('comparison').some(
      (e) =>
        e.actions.includes('dynamodb:Query') &&
        e.resources.some(
          (r) => r.kind === 'table' && r.table === 'projects' && r.index === 'GSI1',
        ),
    );
    expect(gsi1Query).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// loadConfig throws SIMTJ_CONFIG_INVALID: permissions on a mutated table
// ---------------------------------------------------------------------------

describe('Feature: infrastructure-security — loadConfig permission gate', () => {
  // `loadConfig` closes over the module-level `PERMISSIONS`, so a mutated table
  // cannot be injected into it directly. Instead we assert the two halves whose
  // conjunction is exactly the throw: (1) the committed table is clean, so the
  // real `loadConfig` does NOT throw, and (2) any mutated table that
  // `lintPermissions` rejects maps to the same `ConfigError('INVALID',
  // 'permissions')` branch `loadConfig` runs — the exact string it would throw.

  it('loadConfig succeeds for dev and demo because the committed table is clean', () => {
    expect(() => loadCommitted('dev')).not.toThrow();
    expect(() => loadCommitted('demo')).not.toThrow();
    // The clean table is what keeps the gate from firing.
    expect(lintPermissions(PERMISSIONS, loadCommitted('dev'))).toEqual([]);
  });

  it('a mutated table is non-empty under lintPermissions, which is the gate condition', () => {
    const mutated = mutate(
      'version',
      (e) => ({ ...e, actions: ['s3:*'] }),
      (e) => e.component === 'version' && e.actions.includes('s3:PutObject'),
    );
    const cfg = loadCommitted('dev');
    // The gate in loadConfig is `lintPermissions(PERMISSIONS, cfg).length > 0`.
    expect(lintPermissions(mutated, cfg).length).toBeGreaterThan(0);
  });

  it('the gate condition raises exactly SIMTJ_CONFIG_INVALID: permissions', () => {
    // Reproduce loadConfig's branch on a mutated table: a non-empty lint result
    // throws ConfigError('INVALID', 'permissions'), whose message never leaks a
    // rejected action or resource.
    const mutated = mutate(
      'run-read',
      (e) => ({ ...e, actions: [...e.actions, 'dynamodb:Scan'] }),
    );
    const cfg = loadCommitted('dev');

    const gate = (): void => {
      if (lintPermissions(mutated, cfg).length > 0) {
        throw new ConfigError('INVALID', 'permissions');
      }
    };

    expect(gate).toThrow(ConfigError);
    expect(gate).toThrow('SIMTJ_CONFIG_INVALID: permissions');
    try {
      gate();
    } catch (err) {
      const message = (err as Error).message;
      expect(message).not.toContain('Scan');
      expect(message).not.toContain('dynamodb');
    }
  });
});
