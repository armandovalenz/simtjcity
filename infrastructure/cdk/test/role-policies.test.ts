// `test/role-policies.test.ts` — the whole-app, cross-stack per-role policy
// snapshot (task 21.1; Requirements 3.1, 3.12, 3.16, 8.6, 22.6).
//
// Every other stack test asserts one stack in isolation. This suite synthesizes
// the ENTIRE Infra_App for BOTH Environments — every stack wired exactly as
// `bin/app.ts` wires it, credential-free through `loadConfig(reader, {})` — and
// then audits the IAM that fell out of all of them together. It is the backstop
// that proves the single permission table (`PERMISSIONS`) is the ONLY source of
// every Component_Role's grants: no stack quietly widened a role, no construct
// added a data action the table never declared, and no role in one Environment
// can touch the other Environment's resources.
//
// WHAT IS CHECKED
//
//   1. Per-role action+resource snapshot (3.1, 3.12). For every Lambda
//      Component_Role — the roles named `SimTJ-<Env>-<id>-role`, one per
//      `ComponentId` — the merged (action, resource) set across all its attached
//      `AWS::IAM::Policy` statements must EQUAL the set rendered from
//      `PERMISSIONS` for that component PLUS the one own-log statement the
//      `ComponentFunction` construct adds. An extra action or an extra resource
//      fails: the comparison is set EQUALITY, not containment.
//
//      The non-Lambda roles (the Fargate `<job>-task` / `<job>-execution`
//      roles, the three state-machine roles, the two AgentCore runtime roles)
//      carry sanctioned resourceless exceptions from `iam-exceptions.ts` (ECR
//      auth token, Step Functions vended-log delivery, X-Ray) on top of their
//      `PERMISSIONS` grants, so for them the audit asserts that every action is
//      either declared in `PERMISSIONS` for that role or is one of the listed
//      exceptions — still catching any extra DATA action a stack might add.
//
//   2. Environment isolation (8.6). Across every role in both apps, no statement
//      rendered for `dev` may name a `demo` resource and vice versa. The
//      Environment name is embedded in the SSM, IoT, ECS, state-machine, log and
//      role ARNs, so a cross-Environment grant shows up as the wrong env token
//      in a resource string.
//
//   3. `s3:DeleteObject` exclusivity (3.16, 22.6). Across every role in both
//      apps, `project-delete-worker` is the ONLY role whose `s3:DeleteObject`
//      resource is the whole-project `projects/*` prefix. Every OTHER role that
//      holds `s3:DeleteObject` must scope it to one of the narrow
//      `orphan-sweeper` or Self_Cleanup patterns its own `PERMISSIONS` entry
//      declares (comparison → `.../comparisons/*/result.json`, planning-worker →
//      `.../ai/*/result.json`, evaluation-worker → `.../ai/evaluations/*/
//      report.json`, orphan-sweeper → network / zone-set / scenario-version).
//      The expected patterns are DERIVED from `PERMISSIONS` + `S3_PATTERNS`, not
//      hand-typed, so a table change moves this check with it.
//
// HOW RESOURCES ARE COMPARED. A rendered ARN in the template is a `Fn::Join` of
// literal fragments and CloudFormation intrinsics (the bucket name, a table
// name, the account/region tokens). `joinText` keeps only the literal fragments.
// Both the expected statements (rendered here) and the actual statements
// (from the template) are flattened the same way, with the token-valued resource
// NAMES (bucket, table, user pool) rendered as empty strings on the expected
// side so the literal remnants — the S3 key pattern, the `/index/<name>` suffix,
// the `/simtj/<env>/...` SSM path, the IoT topic pattern — line up exactly. That
// is precisely the part 3.16, 8.6 and 22.6 are about.

import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import cdkJson from '../cdk.json' with { type: 'json' };
import { type ContextReader, type InfraConfig, loadConfig } from '../lib/config.js';
import type { ComponentId } from '../lib/limits.js';
import {
  type ArnContext,
  type ArnResourceNames,
  PERMISSIONS,
  type PermissionEntry,
  type RepoId,
  type RoleId,
  type RoleRef,
  toPolicyStatements,
} from '../lib/permissions.js';
import { S3_PATTERNS } from '../lib/s3-prefixes.js';
import { AgentsStack } from '../lib/stacks/agents-stack.js';
import { ImagesStack } from '../lib/stacks/images-stack.js';
import { ApiStack } from '../lib/stacks/api-stack.js';
import { AuthStack } from '../lib/stacks/auth-stack.js';
import { CostStack } from '../lib/stacks/cost-stack.js';
import { MetadataStack } from '../lib/stacks/metadata-stack.js';
import { NetworkStack } from '../lib/stacks/network-stack.js';
import { RealtimeStack } from '../lib/stacks/realtime-stack.js';
import { SimulationStack } from '../lib/stacks/simulation-stack.js';
import { StorageStack } from '../lib/stacks/storage-stack.js';

type Env = 'dev' | 'demo';
const ENVS = ['dev', 'demo'] as const;

const prefixWord = (env: Env): string => (env === 'dev' ? 'Dev' : 'Demo');
const lowerWord = (env: Env): string => (env === 'dev' ? 'dev' : 'demo');
const otherEnv = (env: Env): Env => (env === 'dev' ? 'demo' : 'dev');

// ---------------------------------------------------------------------------
// Config, from the committed cdk.json (same pattern as every stack test).
// ---------------------------------------------------------------------------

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

function configFor(env: Env): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2' }), {});
}

// ---------------------------------------------------------------------------
// Build the whole app for one Environment, exactly as bin/app.ts does for the
// stacks that own IAM roles. The web / cost / observability / ci-access stacks
// add no Component_Role policies that PERMISSIONS owns, so the IAM-bearing
// stacks below are sufficient — and keeping the set credential-free and
// deterministic (no WebCert us-east-1 cross-region, no nag aspect) keeps the
// synth fast and token-stable.
// ---------------------------------------------------------------------------

interface BuiltApp {
  readonly templates: Template[];
  readonly config: InfraConfig;
}

function buildApp(env: Env): BuiltApp {
  const config = configFor(env);
  const prefix = config.envPrefix;
  const app = new App();

  const auth = new AuthStack(app, `${prefix}Auth`, { config });
  const images = new ImagesStack(app, `${prefix}Images`, { config });
  const agents = new AgentsStack(app, `${prefix}Agents`, {
    config,
    repositories: { planning: images.planningRepository, evaluation: images.evaluationRepository },
  });
  const network = new NetworkStack(app, `${prefix}Network`, { config });
  const storage = new StorageStack(app, `${prefix}Storage`, { config });
  const metadata = new MetadataStack(app, `${prefix}Metadata`, { config });
  const cost = new CostStack(app, `${prefix}Cost`, { config });
  const simulation = new SimulationStack(app, `${prefix}Simulation`, {
    config,
    sumoRepository: images.sumoRepository,
    ownerSpec: 'simulation-lifecycle',
    vpc: network.vpc,
    taskSecurityGroup: network.taskSecurityGroup,
    artifactBucket: storage.artifactBucket,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
    limits: cost.limits,
    iotDataEndpoint: 'a1b2c3d4e5f6g7-ats.iot.us-west-2.amazonaws.com',
  });
  const realtime = new RealtimeStack(app, `${prefix}Realtime`, {
    config,
    ownerSpec: 'realtime-mqtt',
    userPool: auth.userPool,
    acceptedClientIds: auth.acceptedClientIds,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
  });
  const api = new ApiStack(app, `${prefix}Api`, {
    config,
    userPool: auth.userPool,
    acceptedClientIds: auth.acceptedClientIds,
    artifactBucket: storage.artifactBucket,
    projectsTable: metadata.projectsTable,
    simulationsTable: metadata.simulationsTable,
    runFunctions: {
      runCreate: simulation.functionsById['run-create'].fn,
      runRead: simulation.functionsById['run-read'].fn,
      runCancel: simulation.functionsById['run-cancel'].fn,
    },
    jobStateMachineArns: {
      networkPrep: simulation.networkPrepStateMachine.stateMachine.stateMachineArn,
      demandBuild: simulation.demandBuildStateMachine.stateMachine.stateMachineArn,
    },
    agents: agents.runtimes,
  });

  const stacks = [auth, agents, simulation, realtime, api];
  return { templates: stacks.map((s) => Template.fromStack(s)), config };
}

// ---------------------------------------------------------------------------
// Template plumbing.
// ---------------------------------------------------------------------------

interface Statement {
  Action?: unknown;
  Resource?: unknown;
  Effect?: string;
  Condition?: Record<string, Record<string, unknown>>;
}

interface PolicyResource {
  Properties: {
    PolicyDocument: { Statement: Statement[] };
    Roles?: Array<{ Ref?: string }>;
  };
}

/** Concatenate the literal string fragments of a `Fn::Join` (ignoring tokens). */
function joinText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value !== null && typeof value === 'object' && 'Fn::Join' in value) {
    const parts = (value as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1];
    return parts.map((p) => (typeof p === 'string' ? p : joinText(p))).join('');
  }
  return '';
}

/** Flatten a statement's `Action` (string or string[]) to a string array. */
function actionsOf(statement: Statement): string[] {
  const a = statement.Action;
  if (typeof a === 'string') return [a];
  if (Array.isArray(a)) return a.filter((x): x is string => typeof x === 'string');
  return [];
}

/** Flatten a statement's `Resource` (string, intrinsic, or array) to literal text. */
function resourceTexts(statement: Statement): string[] {
  const r = statement.Resource;
  if (Array.isArray(r)) return r.map(joinText);
  return [joinText(r)];
}

/** Every (action, resource-literal) pair in a statement, as `action\u0000resource`. */
function pairsOf(statement: Statement): string[] {
  const actions = actionsOf(statement);
  const resources = resourceTexts(statement);
  const out: string[] = [];
  for (const action of actions) {
    for (const resource of resources) {
      out.push(`${action}\u0000${resource}`);
    }
  }
  return out;
}

/** The logical id of each IAM role, with its physical RoleName (if any). */
interface RoleInfo {
  readonly logicalId: string;
  readonly roleName: string | undefined;
  readonly template: Template;
}

function allRoles(templates: Template[]): RoleInfo[] {
  const out: RoleInfo[] = [];
  for (const template of templates) {
    for (const [logicalId, role] of Object.entries(template.findResources('AWS::IAM::Role'))) {
      const roleName = (role as { Properties?: { RoleName?: string } }).Properties?.RoleName;
      out.push({ logicalId, roleName, template });
    }
  }
  return out;
}

/** Every statement across the IAM policies attached to `role` in its template. */
function statementsForRole(role: RoleInfo): Statement[] {
  const out: Statement[] = [];
  for (const policy of Object.values(role.template.findResources('AWS::IAM::Policy'))) {
    const props = (policy as PolicyResource).Properties;
    const attached = (props.Roles ?? []).some((ref) => ref.Ref === role.logicalId);
    if (attached) out.push(...props.PolicyDocument.Statement);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Map a synthesized IAM role to the PERMISSIONS RoleId it implements.
//
//  - Lambda Component_Roles carry the physical name `SimTJ-<Env>-<id>-role`.
//  - AgentCore runtime roles carry `SimTJ-<Env>-<agent>-runtime-role`.
//  - The Fargate task/execution roles and the state-machine roles carry NO
//    physical name, but their CloudFormation logical ids are stable and
//    descriptive (`SumoJobTaskRole...`, `RunMachineRole...`): match on them.
//  - Every other role (CDK custom-resource provider service roles, the IoT
//    logging role, etc.) is NOT a PERMISSIONS Component_Role and is skipped.
// ---------------------------------------------------------------------------

/** All RoleIds that appear in PERMISSIONS (every table owner). */
const ROLE_IDS: ReadonlySet<RoleId> = new Set(PERMISSIONS.map((e) => e.component));

/** Logical-id prefix → RoleId for the roles that have no physical name. */
const LOGICAL_ID_ROLE: ReadonlyArray<readonly [string, RoleId]> = [
  ['SumoJobTaskRole', 'sumo-task'],
  ['SumoJobExecutionRole', 'sumo-execution'],
  ['NetworkPrepJobTaskRole', 'network-prep-task'],
  ['NetworkPrepJobExecutionRole', 'network-prep-execution'],
  ['DemandBuildJobTaskRole', 'demand-build-task'],
  ['DemandBuildJobExecutionRole', 'demand-build-execution'],
  ['RunMachineRole', 'run-machine'],
  ['NetworkPrepMachineRole', 'network-prep-machine'],
  ['DemandBuildMachineRole', 'demand-build-machine'],
];

/** The RoleId a synthesized role implements, or `undefined` if it is not a Component_Role. */
function roleIdOf(role: RoleInfo, env: Env): RoleId | undefined {
  const prefix = `SimTJ-${prefixWord(env)}-`;
  if (role.roleName !== undefined && role.roleName.startsWith(prefix)) {
    // `SimTJ-<Env>-<id>-role` or `SimTJ-<Env>-<agent>-runtime-role`.
    const middle = role.roleName.slice(prefix.length);
    if (middle.endsWith('-runtime-role')) {
      const agent = middle.slice(0, -'-runtime-role'.length);
      const runtimeId = `${agent}-runtime` as RoleId;
      return ROLE_IDS.has(runtimeId) ? runtimeId : undefined;
    }
    if (middle.endsWith('-role')) {
      const id = middle.slice(0, -'-role'.length) as RoleId;
      return ROLE_IDS.has(id) ? id : undefined;
    }
    return undefined;
  }
  for (const [idPrefix, roleId] of LOGICAL_ID_ROLE) {
    if (role.logicalId.startsWith(idPrefix)) return roleId;
  }
  return undefined;
}

/** `true` for the Lambda Component_Roles (one per ComponentId) — the exact-snapshot set. */
function isComponentRole(roleId: RoleId): roleId is ComponentId {
  // A RoleId is a ComponentId exactly when it is neither a task/execution role,
  // a state-machine role, nor a runtime role. Those are listed explicitly in
  // `permissions.ts`; test membership structurally via the logical-id map plus
  // the `-runtime` suffix.
  if (roleId.endsWith('-runtime')) return false;
  if (LOGICAL_ID_ROLE.some(([, id]) => id === roleId)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// The expected side: render PERMISSIONS for a RoleId with an ArnContext whose
// token-valued resource NAMES are empty strings, so the flattened literal
// remnants match the tokenized actuals.
// ---------------------------------------------------------------------------

function expectedArnContext(env: Env): ArnContext {
  const envWord = prefixWord(env);
  const names: ArnResourceNames = {
    // Token-valued in the real stacks (Ref/GetAtt); empty here so the literal
    // remnants of an S3/DynamoDB/Cognito ARN (the key pattern, the index path)
    // match the flattened actual, which drops those same tokens.
    artifactBucket: '',
    projectsTable: '',
    simulationsTable: '',
    userPoolId: '',
    // Literal physical names (the stacks render these as literal strings too).
    functionName: (id: ComponentId): string => `SimTJ-${envWord}-${id}`,
    roleName: (id: RoleRef): string => `SimTJ-${envWord}-${id}-role`,
    stateMachineName: (name): string =>
      `SimTJ-${envWord}-${name === 'run' ? 'Run' : name === 'networkPrep' ? 'NetworkPrep' : 'DemandBuild'}`,
    // The AI workers (the only Component_Roles with an `agentRuntime` resource)
    // live on the Api_Stack, which renders the runtime id from a deploy-time
    // CfnRuntime attribute token (`props.agents[agent].id`), not the literal
    // `simtj_<env>_<agent>`. That token drops out of `joinText`, so the actual
    // resource flattens to `runtime/` — match it with an empty id here.
    agentRuntimeId: (): string => '',
    ecrRepoName: (repo: RepoId): string =>
      repo === 'sumo' ? `simtj-${lowerWord(env)}-sumo-runner` : `simtj-${lowerWord(env)}-${repo}`,
    taskDefinitionFamily: (job): string => `simtj-${lowerWord(env)}-${job}`,
    simClusterName: `SimTJ-${envWord}-Sim`,
    // The own-log statement is added here (not by toPolicyStatements); this
    // value is never consulted by the rendered PERMISSIONS statements.
    ownLogGroupArn: '',
    bedrockModelArns: configFor(env).bedrock.modelArns,
    helperBedrockModelArns: configFor(env).bedrock.helperModelArns ?? [],
    // A deploy-time `GetAtt` token in the real stack, so it drops out of the flattened actual.
    helperMemoryArn: '',
  };
  const cfg = configFor(env);
  return {
    // partition and account are CloudFormation tokens in the synthesized ARNs
    // (they drop out of `joinText`), so they are empty on the expected side.
    // The region, by contrast, resolves to the literal config region at synth
    // (`arn::<service>:us-west-2::…`), so it must be the literal here.
    partition: '',
    region: 'us-west-2',
    account: '',
    env: cfg.env,
    names,
  };
}

/**
 * The three asynchronous Component_Roles. `ComponentFunction.asyncInvoke` gives
 * each an on-failure SQS DLQ and CDK grants the function `sqs:SendMessage` /
 * `sqs:GetQueueAttributes` / `sqs:GetQueueUrl` on that queue (the queue ARN is a
 * token, so the resource flattens to the empty string). These are platform
 * grants the construct adds, not `PERMISSIONS` rows, so the exact snapshot adds
 * them explicitly for exactly these roles.
 */
const ASYNC_COMPONENT_IDS: ReadonlySet<ComponentId> = new Set<ComponentId>([
  'project-delete-worker',
  'planning-worker',
  'evaluation-worker',
]);
const ASYNC_SQS_ACTIONS = ['sqs:SendMessage', 'sqs:GetQueueAttributes', 'sqs:GetQueueUrl'] as const;

/** The PERMISSIONS entries owned by one RoleId. */
function entriesFor(roleId: RoleId): PermissionEntry[] {
  return PERMISSIONS.filter((e) => e.component === roleId);
}

/**
 * The normalized (action, resource-literal) pair set a Lambda Component_Role is
 * expected to carry: its PERMISSIONS statements rendered + the single own-log
 * statement `ComponentFunction` adds. The own-log group ARN flattens to the
 * literal `:log-group:/aws/lambda/SimTJ-<Env>-<id>:*` (region/account tokens
 * drop out), which is what the actual statement flattens to as well.
 */
function expectedComponentPairs(id: ComponentId, env: Env): Set<string> {
  const ctx = expectedArnContext(env);
  const statements = toPolicyStatements(entriesFor(id), ctx).map(statementJson);
  const pairs = new Set<string>();
  for (const s of statements) for (const p of pairsOf(s)) pairs.add(p);
  // The own-log statement: logs:CreateLogStream / logs:PutLogEvents on the own
  // group's streams. The construct scopes it to `${logGroup.logGroupArn}:*`,
  // whose ARN is a pure CloudFormation token, so only the trailing literal `:*`
  // survives `joinText` — the actual statement flattens to exactly `:*`.
  pairs.add('logs:CreateLogStream\u0000:*');
  pairs.add('logs:PutLogEvents\u0000:*');
  // The asynchronous workers also carry the CDK-added SQS grant on their own DLQ
  // (a token resource → empty literal) from `configureAsyncInvoke`.
  if (ASYNC_COMPONENT_IDS.has(id)) {
    for (const action of ASYNC_SQS_ACTIONS) pairs.add(`${action}\u0000`);
  }
  return pairs;
}

/** Render a CDK PolicyStatement to the resolved CloudFormation JSON shape. */
function statementJson(statement: { toStatementJson: () => unknown }): Statement {
  return statement.toStatementJson() as Statement;
}

// ---------------------------------------------------------------------------
// Pre-build both apps once (synth is the expensive step).
// ---------------------------------------------------------------------------

const APPS: Record<Env, BuiltApp> = {
  dev: buildApp('dev'),
  demo: buildApp('demo'),
};

describe('Feature: infrastructure-security — per-role policy snapshots', () => {
  // -------------------------------------------------------------------------
  // 1. Per-role action+resource snapshot (3.1, 3.12).
  // -------------------------------------------------------------------------

  it.each(ENVS)(
    'renders every Lambda Component_Role with exactly its PERMISSIONS + own-log grants in %s',
    (env) => {
      const { templates } = APPS[env];
      const roles = allRoles(templates);

      const checkedComponentIds: ComponentId[] = [];
      for (const role of roles) {
        const roleId = roleIdOf(role, env);
        if (roleId === undefined || !isComponentRole(roleId)) continue;

        const actual = new Set<string>();
        for (const s of statementsForRole(role)) for (const p of pairsOf(s)) actual.add(p);
        // A ComponentFunction with no data actions (e.g. `pre-token`) still has
        // the own-log statement, so its actual set is never empty.
        const expected = expectedComponentPairs(roleId, env);

        expect(
          setsEqual(actual, expected),
          `${roleId} (${env}) policy mismatch:\n` + diffReport(actual, expected),
        ).toBe(true);
        checkedComponentIds.push(roleId);
      }

      // Every ComponentId that owns at least one real (non-blocked, non-empty)
      // grant must have been found and checked, so the loop cannot pass
      // vacuously by skipping a role the synth forgot to create.
      const expectedIds = new Set(
        PERMISSIONS.filter((e) => isComponentRole(e.component)).map((e) => e.component),
      );
      for (const id of expectedIds) {
        expect(checkedComponentIds, `component role ${id} not found in ${env} synth`).toContain(id);
      }
      // Surface the count the task asks us to report.
      expect(new Set(checkedComponentIds).size).toBeGreaterThan(0);
    },
  );

  it.each(ENVS)(
    'keeps every non-Lambda role within its PERMISSIONS actions plus the sanctioned exceptions in %s',
    (env) => {
      const { templates } = APPS[env];
      const sanctioned = new Set<string>([
        // iam-exceptions.ts: the only unscoped (`*`) actions any role may hold.
        'ecr:GetAuthorizationToken',
        'iot:DescribeEndpoint',
        'xray:PutTraceSegments',
        'xray:PutTelemetryRecords',
        // Step Functions vended-log delivery (resourceless by AWS design).
        'logs:CreateLogDelivery',
        'logs:GetLogDelivery',
        'logs:UpdateLogDelivery',
        'logs:DeleteLogDelivery',
        'logs:ListLogDeliveries',
        'logs:PutResourcePolicy',
        'logs:DescribeResourcePolicies',
        'logs:DescribeLogGroups',
        // The own-log-group write every role may carry.
        'logs:CreateLogStream',
        'logs:PutLogEvents',
      ]);

      let checked = 0;
      for (const role of allRoles(templates)) {
        const roleId = roleIdOf(role, env);
        if (roleId === undefined || isComponentRole(roleId)) continue;

        const declared = new Set<string>();
        for (const e of entriesFor(roleId)) for (const a of e.actions) declared.add(a);

        for (const s of statementsForRole(role)) {
          for (const action of actionsOf(s)) {
            expect(
              declared.has(action) || sanctioned.has(action),
              `${roleId} (${env}) holds undeclared action ${action}`,
            ).toBe(true);
          }
        }
        checked += 1;
      }
      // The three state-machine roles, the six task/execution roles and the two
      // runtime roles — eleven non-Lambda Component_Roles — are all present.
      expect(checked).toBe(11);
    },
  );

  // -------------------------------------------------------------------------
  // 2. Environment isolation (8.6).
  // -------------------------------------------------------------------------

  it.each(ENVS)('names no resource of the other Environment in any role in %s', (env) => {
    const { templates } = APPS[env];
    const foreignLower = lowerWord(otherEnv(env));
    const foreignWord = prefixWord(otherEnv(env));
    // Env-qualified fragments that must never appear in this app's ARNs:
    //   /simtj/<otherenv>/...        SSM parameter paths
    //   simtj/<otherenv>/projects    IoT topic / client prefixes
    //   SimTJ-<Other>-                function / role / state-machine / cluster names
    //   simtj-<otherenv>-            ECR repo / task-definition families, log groups
    //   simtj_<otherenv>_            AgentCore runtime ids
    const foreignMarkers = [
      `/simtj/${foreignLower}/`,
      `simtj/${foreignLower}/`,
      `SimTJ-${foreignWord}-`,
      `simtj-${foreignLower}-`,
      `simtj_${foreignLower}_`,
    ];

    for (const role of allRoles(templates)) {
      const roleId = roleIdOf(role, env);
      if (roleId === undefined) continue;
      for (const s of statementsForRole(role)) {
        for (const resource of resourceTexts(s)) {
          for (const marker of foreignMarkers) {
            expect(
              resource.includes(marker),
              `${roleId} (${env}) names a ${otherEnv(env)} resource: ${resource}`,
            ).toBe(false);
          }
        }
        // The IoT publish/connect grants carry the Environment in the topic
        // pattern — assert the OWN env appears, proving the <env> placeholder
        // was rendered (not left literal or rendered for the wrong env).
        for (const resource of resourceTexts(s)) {
          if (resource.includes('topic/simtj/') || resource.includes('client/simtj-')) {
            const ownToken = resource.includes('client/')
              ? `simtj-${lowerWord(env)}-`
              : `simtj/${lowerWord(env)}/`;
            expect(
              resource.includes(ownToken),
              `${roleId} (${env}) IoT resource not scoped to its own env: ${resource}`,
            ).toBe(true);
          }
        }
      }
    }
  });

  // -------------------------------------------------------------------------
  // 3. s3:DeleteObject exclusivity (3.16, 22.6).
  // -------------------------------------------------------------------------

  it.each(ENVS)(
    'lets only project-delete-worker delete on projects/*, every other delete narrow in %s',
    (env) => {
      const { templates } = APPS[env];

      // Derive the allowed narrow-delete patterns per role from PERMISSIONS, so
      // the check tracks the table rather than a hand-typed list. For every role
      // except the whole-project deleter, collect the S3 patterns its DeleteObject
      // entries reference; the whole-project `project` pattern is allowed on
      // nothing but `project-delete-worker`.
      const narrowByRole = narrowDeletePatternsFromPermissions();

      let sawWholeProjectDeleter = false;
      for (const role of allRoles(templates)) {
        const roleId = roleIdOf(role, env);
        if (roleId === undefined) continue;

        for (const s of statementsForRole(role)) {
          if (!actionsOf(s).includes('s3:DeleteObject')) continue;
          for (const resource of resourceTexts(s)) {
            const suffix = s3SuffixOf(resource);
            if (suffix === undefined) continue;

            if (suffix === S3_PATTERNS.project) {
              // The whole-project prefix: only the delete worker may hold it.
              expect(
                roleId,
                `${roleId} (${env}) deletes on the whole-project prefix ${suffix}`,
              ).toBe('project-delete-worker');
              sawWholeProjectDeleter = true;
            } else {
              // A narrow delete: must be one of this role's own declared patterns.
              const allowed = narrowByRole.get(roleId) ?? new Set<string>();
              expect(
                allowed.has(suffix),
                `${roleId} (${env}) deletes on ${suffix}, not one of its declared narrow patterns ` +
                  `[${[...allowed].join(', ')}]`,
              ).toBe(true);
            }
          }
        }
      }
      // The exclusive deleter actually exists in the synth (no vacuous pass).
      expect(
        sawWholeProjectDeleter,
        `project-delete-worker whole-project delete missing in ${env}`,
      ).toBe(true);

      // And `project-delete-worker` is the SOLE holder of the whole-project
      // delete in PERMISSIONS itself (the data the stacks render from).
      const wholeProjectDeleters = new Set(
        PERMISSIONS.filter(
          (e) =>
            e.actions.includes('s3:DeleteObject') &&
            e.resources.some((r) => r.kind === 's3' && r.pattern === 'project'),
        ).map((e) => e.component),
      );
      expect([...wholeProjectDeleters]).toEqual(['project-delete-worker']);
    },
  );
});

/** For every delete-holding role except the whole-project deleter, its declared S3 suffix patterns. */
function narrowDeletePatternsFromPermissions(): Map<RoleId, Set<string>> {
  const out = new Map<RoleId, Set<string>>();
  for (const entry of PERMISSIONS) {
    if (!entry.actions.includes('s3:DeleteObject')) continue;
    for (const ref of entry.resources) {
      if (ref.kind !== 's3') continue;
      if (ref.pattern === 'project') continue; // whole-project handled separately
      const patternName = ref.pattern.includes('/')
        ? ref.pattern.slice(0, ref.pattern.indexOf('/'))
        : ref.pattern;
      if (!(patternName in S3_PATTERNS)) continue;
      const suffix = S3_PATTERNS[patternName as keyof typeof S3_PATTERNS];
      const set = out.get(entry.component) ?? new Set<string>();
      set.add(suffix);
      out.set(entry.component, set);
    }
  }
  return out;
}

/**
 * The S3 object-ARN suffix (the key pattern) of a flattened resource, or
 * `undefined` when the resource is not an S3 object ARN. The bucket name is a
 * token that drops out of `joinText`, so a flattened S3 object ARN looks like
 * `arn::s3:<region>::/projects/*` — the `:s3:` segment, then (after the empty
 * account) the `/<pattern>` key. The pattern is everything after the first `/`
 * that follows the `:s3:` marker.
 */
function s3SuffixOf(resource: string): string | undefined {
  const marker = ':s3:';
  const at = resource.indexOf(marker);
  if (at < 0) return undefined;
  const rest = resource.slice(at + marker.length);
  const slash = rest.indexOf('/');
  if (slash < 0) return undefined; // the bucket ARN itself, not an object ARN
  return rest.slice(slash + 1);
}

// ---------------------------------------------------------------------------
// Small set helpers with a readable diff on failure.
// ---------------------------------------------------------------------------

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

function diffReport(actual: Set<string>, expected: Set<string>): string {
  const extra = [...actual].filter((x) => !expected.has(x)).sort();
  const missing = [...expected].filter((x) => !actual.has(x)).sort();
  const fmt = (p: string): string => p.replace('\u0000', '  ->  ');
  return (
    `  EXTRA (in synth, not in table):\n${extra.map((x) => `    + ${fmt(x)}`).join('\n') || '    (none)'}\n` +
    `  MISSING (in table, not in synth):\n${missing.map((x) => `    - ${fmt(x)}`).join('\n') || '    (none)'}`
  );
}
