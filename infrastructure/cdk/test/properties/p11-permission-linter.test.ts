// Feature: infrastructure-security, Property 11: The permission linter matches the IAM rules
//
// Property 11 (design "Correctness Properties"; Requirements 3.1, 3.2, 3.3, 3.8,
// 3.9, 3.13, 3.15, 3.16, 5.14, 9.9, 13.1, 13.5, 14.24, 14.33, 14.42, 20.8, 22.3,
// 22.4, 22.5, 22.6): for any generated permission table, `lintPermissions`
// reports a violation with rule R for component C exactly when the independent
// reference predicate for R holds for C's entries, for every rule in the design
// "Lint rules" table that is checkable at the entry level.
//
// The reference is INDEPENDENT: each `refRule*` below re-derives, from the
// declarative `component`/`actions`/`resources`/`conditions`/`requestId` fields
// of a generated `PermissionEntry`, whether that rule should fire — reading the
// design rule table, never calling `lintPermissions` to compute the oracle. The
// property asserts the *set* of `(rule, component)` pairs `lintPermissions`
// reports equals the union of the independently-predicted firings across the
// generated table.
//
// Scope note on NO_STAR_RESOURCE (3.3): the `ResourceRef` data model cannot
// express a literal `*` resource outside `iam-exceptions.ts`, so that rule has
// no entry-level trip and is intentionally not exercised here (the implementer
// flagged this). SINGLE_OWNER's cross-stack half (3.1) is checked in the stack
// tests where the construct tree exists; at the table level `component` is a
// single `RoleId`, so no table-level firing is possible — its requirement is
// covered here only through the per-role entry grouping the generators drive.
// REGISTERED (19.5) is checked only in its IR-NNN-format form (the default,
// no known-id set), matching how `lintPermissions` is called without a register.
//
// The generators exercise `s3:DeleteObjectVersion`, `dynamodb:BatchWriteItem`,
// `dynamodb:ConditionCheckItem` with and without the LeadingKeys condition,
// wildcard actions (`*`, `<service>:*`, embedded `*`), `projects/*` deletes, the
// Self_Cleanup patterns and their widened prefixes, every DynamoDB index, the
// AgentCore invoke pairing, Cognito admin/read actions, SSM writes, SES sends,
// pre-token non-logs actions, conditions and `blocked` flags.
//
// Validates: Requirements 3.1, 3.2, 3.3, 3.8, 3.9, 3.13, 3.15, 3.16, 5.14, 9.9, 13.1, 13.5, 14.24, 14.33, 14.42, 20.8, 22.3, 22.4, 22.5, 22.6

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  PERMISSIONS,
  lintPermissions,
  type ConditionBlock,
  type PermissionEntry,
  type ResourceRef,
  type RoleId,
  type TableIndex,
} from '../../lib/permissions.js';
import { S3_PATTERNS, type S3PatternName } from '../../lib/s3-prefixes.js';

// ---------------------------------------------------------------------------
// Fixed data the reference and the generators both read (from the design table)
// ---------------------------------------------------------------------------

const S3_PATTERN_NAMES = Object.keys(S3_PATTERNS) as S3PatternName[];

/** Roles that may hold a narrow `s3:DeleteObject`, with the pattern names allowed. */
const ALLOWED_NARROW_DELETE: Readonly<Record<string, ReadonlySet<S3PatternName>>> = {
  'orphan-sweeper': new Set<S3PatternName>(['networkRevision', 'zoneSet', 'scenarioVersion']),
  comparison: new Set<S3PatternName>(['comparisonResult']),
  // SR-02 and X-02: Self_Cleanup on the one key kind each role writes.
  'run-create': new Set<S3PatternName>(['runInputs']),
  'demand-build-task': new Set<S3PatternName>(['demand']),
  'planning-worker': new Set<S3PatternName>(['planningResult']),
  helper: new Set<S3PatternName>(['planningResult']),
  'evaluation-worker': new Set<S3PatternName>(['evaluationReport']),
};

/** Roles that must carry the LeadingKeys condition on a projects ConditionCheckItem (3.15). */
const PROJECT_CONDITION_ROLES: ReadonlySet<string> = new Set<string>([
  'demand-build-task',
  'comparison',
  'planning-api',
  'planning-worker',
  'evaluation-api',
  'evaluation-worker',
  'run-create',
]);

/** The two AgentCore worker roles and the runtime each may invoke (3.9). */
const AGENTCORE_WORKER_RUNTIME: Readonly<Record<string, 'planning' | 'evaluation'>> = {
  'planning-worker': 'planning',
  'evaluation-worker': 'evaluation',
  helper: 'planning',
};

/** The read-only Cognito actions `membership` may hold (3.13, 14.33). */
const MEMBERSHIP_COGNITO_READ = new Set([
  'cognito-idp:ListUsers',
  'cognito-idp:AdminGetUser',
  'cognito-idp:AdminListGroupsForUser',
]);

/** SSM write actions forbidden on a limits/flag parameter (5.14). */
const SSM_WRITE_ACTIONS = [
  'ssm:PutParameter',
  'ssm:DeleteParameter',
  'ssm:DeleteParameters',
  'ssm:LabelParameterVersion',
  'ssm:AddTagsToResource',
] as const;

/** A broad set of role ids spanning runtime, worker, api and task roles. */
const ROLE_IDS: readonly RoleId[] = [
  'pre-token',
  'project',
  'project-delete-api',
  'project-delete-worker',
  'membership',
  'area',
  'version',
  'orphan-sweeper',
  'comparison',
  'planning-api',
  'planning-worker',
  'evaluation-api',
  'evaluation-worker',
  'allowlist-admin',
  'run-create',
  'demand-build-task',
  'planning-runtime',
  'evaluation-runtime',
];

// The LeadingKeys condition block the implementation and reference both key on.
const LEADING_KEYS_CONDITION: ConditionBlock = {
  'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['PROJECT#*'] },
};

// ---------------------------------------------------------------------------
// Small helpers shared with the reference (pure string classification)
// ---------------------------------------------------------------------------

const WILDCARD_FORBIDDEN_SERVICES = new Set([
  's3',
  'dynamodb',
  'iot',
  'bedrock',
  'bedrock-agentcore',
]);

function serviceOf(action: string): string {
  const colon = action.indexOf(':');
  return colon === -1 ? '' : action.slice(0, colon);
}

function isServiceWildcard(action: string): boolean {
  if (action === '*') return true;
  const colon = action.indexOf(':');
  if (colon === -1) return action.includes('*');
  return action.slice(colon + 1) === '*';
}

function patternHead(pattern: string): S3PatternName {
  const slash = pattern.indexOf('/');
  return (slash === -1 ? pattern : pattern.slice(0, slash)) as S3PatternName;
}

function s3ObjectPatterns(entry: PermissionEntry): string[] {
  return entry.resources
    .filter((r): r is Extract<ResourceRef, { kind: 's3' }> => r.kind === 's3')
    .map((r) => r.pattern);
}

function touchesTable(entry: PermissionEntry, table: 'projects' | 'simulations'): boolean {
  return entry.resources.some((r) => r.kind === 'table' && r.table === table);
}

function hasLeadingKeys(entry: PermissionEntry): boolean {
  const keys = entry.conditions?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys'];
  if (keys === undefined) return false;
  const list = typeof keys === 'string' ? [keys] : keys;
  return list.includes('PROJECT#*');
}

// ---------------------------------------------------------------------------
// Independent reference predicates — one per lint rule, deciding whether that
// rule should fire for a single entry. Each returns the number of firings for
// that rule on the entry (the implementation adds one violation per offending
// action/pattern, so the reference matches that multiplicity).
// ---------------------------------------------------------------------------

/** Rule → number of `(rule, component)` violations the entry should produce. */
type RuleCount = Record<string, number>;

function refViolations(entry: PermissionEntry): RuleCount {
  const counts: RuleCount = {};
  const bump = (rule: string, n = 1): void => {
    counts[rule] = (counts[rule] ?? 0) + n;
  };

  const component = entry.component;
  const isRuntime = component === 'planning-runtime' || component === 'evaluation-runtime';
  const isDeleteWorker = component === 'project-delete-worker';

  for (const action of entry.actions) {
    const service = serviceOf(action);

    // NO_SERVICE_WILDCARD (3.2)
    if (isServiceWildcard(action)) {
      bump('NO_SERVICE_WILDCARD');
    } else if (action.includes('*') && WILDCARD_FORBIDDEN_SERVICES.has(service)) {
      bump('NO_SERVICE_WILDCARD');
    }

    // NO_SCAN (9.9)
    if (action === 'dynamodb:Scan') bump('NO_SCAN');

    // NO_SES_SEND (14.24)
    if (action.startsWith('ses:Send')) bump('NO_SES_SEND');

    // NO_SSM_WRITE (5.14)
    if ((SSM_WRITE_ACTIONS as readonly string[]).includes(action)) {
      const touchesLimitsOrFlag = entry.resources.some(
        (r) => r.kind === 'limits' || r.kind === 'fallbackFlag',
      );
      if (touchesLimitsOrFlag) bump('NO_SSM_WRITE');
    }

    // AGENT_NO_DATA (3.8, 13.1, 13.5)
    if (isRuntime && (service === 's3' || service === 'dynamodb')) bump('AGENT_NO_DATA');

    // AGENTCORE_INVOKERS (3.9)
    if (action === 'bedrock-agentcore:InvokeAgentRuntime') {
      const expected = AGENTCORE_WORKER_RUNTIME[component];
      if (expected === undefined) {
        bump('AGENTCORE_INVOKERS');
      } else if (entry.resources.some((r) => r.kind === 'agentRuntime' && r.id !== expected)) {
        bump('AGENTCORE_INVOKERS');
      }
    }

    // COGNITO_ADMIN_SCOPE (3.13, 14.33)
    if (service === 'cognito-idp' && component !== 'allowlist-admin') {
      if (component === 'membership') {
        if (!MEMBERSHIP_COGNITO_READ.has(action)) bump('COGNITO_ADMIN_SCOPE');
      } else {
        bump('COGNITO_ADMIN_SCOPE');
      }
    }

    // PRETOKEN_LOGS_ONLY (20.8)
    if (component === 'pre-token' && service !== 'logs') bump('PRETOKEN_LOGS_ONLY');

    // PROJECT_DELETE_INVOKER (22.3)
    if (action === 'lambda:InvokeFunction') {
      const invokesDeleteWorker = entry.resources.some(
        (r) => r.kind === 'function' && r.id === 'project-delete-worker',
      );
      if (invokesDeleteWorker && component !== 'project-delete-api') bump('PROJECT_DELETE_INVOKER');
      if (component === 'project-delete-api' && !invokesDeleteWorker)
        bump('PROJECT_DELETE_INVOKER');
    }

    // PROJECT_DELETE_EXCLUSIVE — version/batch-write half (3.16, 22.5, 22.6)
    // s3:DeleteObjectVersion is forbidden on every role, including the worker:
    // no role deletes noncurrent versions (A-46, design "Negative checks").
    if (action === 's3:DeleteObjectVersion') bump('PROJECT_DELETE_EXCLUSIVE');
    if (action === 'dynamodb:BatchWriteItem' && !isDeleteWorker) {
      if (touchesTable(entry, 'projects') || touchesTable(entry, 'simulations')) {
        bump('PROJECT_DELETE_EXCLUSIVE');
      }
    }
  }

  // PROJECT_DELETE_EXCLUSIVE — the s3:DeleteObject half (3.16, 22.4, 22.6)
  if (entry.actions.includes('s3:DeleteObject')) {
    const patterns = s3ObjectPatterns(entry);
    if (isDeleteWorker) {
      for (const pattern of patterns) {
        if (patternHead(pattern) !== 'project') bump('PROJECT_DELETE_EXCLUSIVE');
      }
    } else {
      const allowed = ALLOWED_NARROW_DELETE[component];
      for (const pattern of patterns) {
        const head = patternHead(pattern);
        if (head === 'project') {
          bump('PROJECT_DELETE_EXCLUSIVE');
        } else if (allowed === undefined || !allowed.has(head)) {
          bump('PROJECT_DELETE_EXCLUSIVE');
        }
      }
    }
  }

  // PROJECT_DELETE_EXCLUSIVE — project-delete-worker ListBucket guard (22.4)
  if (isDeleteWorker && entry.actions.includes('s3:ListBucket')) {
    const hasBucket = entry.resources.some((r) => r.kind === 's3Bucket');
    const prefixes = entry.conditions?.['StringLike']?.['s3:prefix'];
    const prefixList =
      prefixes === undefined ? [] : typeof prefixes === 'string' ? [prefixes] : prefixes;
    if (!hasBucket && !prefixList.includes(S3_PATTERNS.project)) bump('PROJECT_DELETE_EXCLUSIVE');
  }

  // PROJECT_CONDITION_CHECK (3.15)
  if (
    entry.actions.includes('dynamodb:ConditionCheckItem') &&
    PROJECT_CONDITION_ROLES.has(component)
  ) {
    if (touchesTable(entry, 'simulations')) bump('PROJECT_CONDITION_CHECK');
    if (touchesTable(entry, 'projects') && !hasLeadingKeys(entry)) bump('PROJECT_CONDITION_CHECK');
  }

  // REGISTERED (19.5) — format-only, matching a call without a known-id set.
  if (entry.requestId !== 'PLATFORM' && !/^IR-\d+$/.test(entry.requestId)) {
    bump('REGISTERED');
  }

  return counts;
}

/** Sum the per-entry reference counts into a table-wide `rule|component → count`. */
function referenceCounts(entries: readonly PermissionEntry[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const entry of entries) {
    const counts = refViolations(entry);
    for (const [rule, n] of Object.entries(counts)) {
      const key = `${rule}|${entry.component}`;
      out.set(key, (out.get(key) ?? 0) + n);
    }
  }
  return out;
}

/** Collapse `lintPermissions` output into the same `rule|component → count` map. */
function actualCounts(entries: readonly PermissionEntry[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const v of lintPermissions(entries)) {
    const key = `${v.rule}|${v.component}`;
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
}

function countsEqual(a: Map<string, number>, b: Map<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) {
    if (b.get(k) !== v) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Generators — a single `PermissionEntry` exercising every rule's inputs
// ---------------------------------------------------------------------------

// Actions drawn from real grants, wildcards, and the rule-tripping actions.
const actionArb = fc.constantFrom(
  '*',
  's3:*',
  'dynamodb:*',
  'iot:*',
  'bedrock:*',
  'bedrock-agentcore:*',
  's3:Get*',
  'dynamodb:Batch*',
  'logs:CreateLogStream',
  's3:GetObject',
  's3:PutObject',
  's3:DeleteObject',
  's3:DeleteObjectVersion',
  's3:ListBucket',
  'dynamodb:GetItem',
  'dynamodb:Query',
  'dynamodb:PutItem',
  'dynamodb:UpdateItem',
  'dynamodb:DeleteItem',
  'dynamodb:ConditionCheckItem',
  'dynamodb:BatchWriteItem',
  'dynamodb:Scan',
  'ses:SendEmail',
  'ses:SendRawEmail',
  'ssm:GetParameter',
  'ssm:PutParameter',
  'ssm:DeleteParameter',
  'cognito-idp:ListUsers',
  'cognito-idp:AdminGetUser',
  'cognito-idp:AdminCreateUser',
  'cognito-idp:AdminDisableUser',
  'lambda:InvokeFunction',
  'bedrock-agentcore:InvokeAgentRuntime',
  'bedrock:InvokeModel',
  'states:StartExecution',
);

const tableIndexArb: fc.Arbitrary<TableIndex | undefined> = fc.constantFrom(
  undefined,
  'GSI1',
  'MemberIndex',
  'ProjectItemsIndex',
);

const s3PatternArb: fc.Arbitrary<S3PatternName> = fc.constantFrom(...S3_PATTERN_NAMES);

const functionIdArb = fc.constantFrom(
  'project-delete-worker' as const,
  'planning-worker' as const,
  'run-validator' as const,
);

const resourceRefArb: fc.Arbitrary<ResourceRef> = fc.oneof(
  s3PatternArb.map((pattern): ResourceRef => ({ kind: 's3', bucket: 'artifact', pattern })),
  fc.constant<ResourceRef>({ kind: 's3Bucket', bucket: 'artifact' }),
  fc
    .tuple(fc.constantFrom('projects' as const, 'simulations' as const), tableIndexArb)
    .map(([t, index]): ResourceRef =>
      index === undefined ? { kind: 'table', table: t } : { kind: 'table', table: t, index },
    ),
  fc
    .constantFrom('planning' as const, 'evaluation' as const)
    .map((id): ResourceRef => ({ kind: 'agentRuntime', id })),
  functionIdArb.map((id): ResourceRef => ({ kind: 'function', id })),
  fc.constant<ResourceRef>({ kind: 'fallbackFlag' }),
  fc.constant<ResourceRef>({ kind: 'limits', names: 'ALL' }),
  fc.constant<ResourceRef>({ kind: 'userPool' }),
);

// Conditions: none, the real LeadingKeys block, or an s3:prefix projects/* block.
const conditionArb: fc.Arbitrary<ConditionBlock | undefined> = fc.constantFrom(
  undefined,
  LEADING_KEYS_CONDITION,
  { StringLike: { 's3:prefix': [S3_PATTERNS.project] } } as ConditionBlock,
);

const requestIdArb = fc.constantFrom<PermissionEntry['requestId']>(
  'PLATFORM',
  'IR-001',
  'IR-015',
  'IR-999',
);

const entryArb: fc.Arbitrary<PermissionEntry> = fc
  .record({
    component: fc.constantFrom(...ROLE_IDS),
    actions: fc.uniqueArray(actionArb, { minLength: 0, maxLength: 5 }),
    resources: fc.array(resourceRefArb, { minLength: 0, maxLength: 4 }),
    conditions: conditionArb,
    requestId: requestIdArb,
    blocked: fc.option(fc.constant(true as const), { nil: undefined }),
  })
  .map((r): PermissionEntry => {
    const base: PermissionEntry = {
      component: r.component,
      actions: r.actions,
      resources: r.resources,
      requestingSpec: 'infrastructure-security',
      requestId: r.requestId,
      reason: 'generated',
    };
    const withConditions =
      r.conditions === undefined ? base : { ...base, conditions: r.conditions };
    return r.blocked === undefined ? withConditions : { ...withConditions, blocked: true };
  });

const tableArb = fc.array(entryArb, { minLength: 1, maxLength: 8 });

// ---------------------------------------------------------------------------
// The property
// ---------------------------------------------------------------------------

describe('Feature: infrastructure-security', () => {
  it('Property 11: The permission linter matches the IAM rules (Validates: Requirements 3.1, 3.2, 3.3, 3.8, 3.9, 3.13, 3.15, 3.16, 5.14, 9.9, 13.1, 13.5, 14.24, 14.33, 14.42, 20.8, 22.3, 22.4, 22.5, 22.6)', () => {
    fc.assert(
      fc.property(tableArb, (entries) => {
        // `lintPermissions` reports a (rule, component) violation with the same
        // multiplicity as the union of the independently-predicted firings.
        expect(countsEqual(actualCounts(entries), referenceCounts(entries))).toBe(true);
      }),
    );
  });

  it('Property 11: the real PERMISSIONS table lints clean (stable example within the property coverage)', () => {
    // The authoritative table carries no violation — the lower bound of the
    // property (an all-compliant table yields the empty violation set).
    expect(lintPermissions(PERMISSIONS)).toEqual([]);
    expect(referenceCounts(PERMISSIONS).size).toBe(0);
  });
});
