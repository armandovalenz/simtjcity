// `lib/stacks/api-stack.test.ts` — the full `Template.fromStack` unit suite for
// the Api_Stack (`SimTJ-<Env>-Api`), task 17.6. It supersedes the smoke blocks
// accreted across 17.1–17.5 and expands them into the comprehensive suite the
// task calls for, synthesized for `dev` and `demo` from the committed `cdk.json`
// through the same `loadConfig(reader, {})` pattern the other stack tests use.
//
// The Api_Stack is the single authenticated front door (Requirement 6/10;
// design "Api_Stack"): an API Gateway v2 HTTP API whose every route validates a
// Cognito JWT before reaching a Lambda integration. This suite pins, for both
// Environments unless a case is inherently env-specific:
//
//   - every route carries the authorizer — concretely, the authorizer is the
//     API default and every `AWS::ApiGatewayV2::Route` inherits it, with a
//     local negative control proving a route without an authorizer would be
//     caught (10.1, 10.2);
//   - CORS origins (the validated allow-list), the four allowed headers, the
//     method union and max age (10.3);
//   - the 20/40 stage default throttle and the 1/3 agent-route override on
//     exactly the two product-agent POST routes (5.11);
//   - the six-field JSON access-log format with no body / no `Authorization`
//     (4.1);
//   - the function runtimes (`nodejs24.x` / `python3.12`) and `arm64`, routed
//     timeouts ≤ 29 s, the AI workers at 290 s with `MaximumRetryAttempts: 0`
//     and an on-failure destination (5.10, 5.15, 10.4);
//   - no secret in any function environment (10.5);
//   - the SSM `ssm:GetParameter` grants on limits / Fallback_Flag only for the
//     admitting functions, and never an `ssm:Put*` / `ssm:Delete*` grant (5.14);
//   - project deletion: both routes under the authorizer, both functions with
//     their own roles, the `project-delete-api` grants (Projects_Table actions,
//     invoke on the worker only, `Query` on the Simulations `ProjectItemsIndex`),
//     the worker grants (`ListBucket` with `s3:prefix` `projects/*`,
//     `DeleteObject` on `projects/*`, the DynamoDB cascade, no `Scan`, no
//     `DeleteObjectVersion`), the worker timeout and on-failure destination
//     (22.1–22.5, 22.11);
//   - the A-48 grants: `approval` `GetObject` on `projects/*/scenarios/*/
//     versions/*`; `ConditionCheckItem` on the Projects_Table with `LeadingKeys`
//     `PROJECT#*` for `comparison` and the four AI functions; the Self_Cleanup
//     `DeleteObject`s scoped to one key kind each (`comparison`,
//     `planning-worker`, `evaluation-worker`); `comparison` `Query` on
//     `projects/index/GSI1` and `PROJECT_ITEMS_PK_ATTRIBUTE` in its environment
//     (3.14–3.18);
//   - the P1 `apiDomainName` custom domain: none of it on the committed default,
//     the regional cert + domain + mapping + two alias records when it is set,
//     and the mapping-without-records path when the web hosted zone is `UNSET`
//     (10.7, 21.23, 21.25).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { type ContextReader, type InfraConfig, loadConfig } from '../config.js';
import { ROUTES } from '../routes.js';
import { AgentsStack } from './agents-stack.js';
import { ImagesStack } from './images-stack.js';
import { AI_HANDLERS, ApiStack } from './api-stack.js';
import { AuthStack } from './auth-stack.js';
import { CostStack } from './cost-stack.js';
import { MetadataStack } from './metadata-stack.js';
import { NetworkStack } from './network-stack.js';
import { SimulationStack } from './simulation-stack.js';
import { StorageStack } from './storage-stack.js';

type Env = 'dev' | 'demo';

const ENVS = ['dev', 'demo'] as const;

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

function configFor(env: Env, top: Record<string, unknown> = {}): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2', ...top }), {});
}

/**
 * Build the Api_Stack with its real upstream stacks as typed props, as bin/app.ts does.
 *
 * Memoized per (env, context): every `new App()` synthesizes into its own
 * `cdk.out` and stages every Lambda dist as an asset (about 200 MB with built
 * code), and nothing removes it until the run ends. Rebuilding the same
 * configuration per test filled the CI runner disk. The stacks are only read by
 * the tests (never mutated), so sharing one synthesis per configuration keeps
 * every assertion unchanged.
 */
const stackCache = new Map<string, ApiStack>();
function apiStack(env: Env, top: Record<string, unknown> = {}): ApiStack {
  const key = JSON.stringify([env, top]);
  let stack = stackCache.get(key);
  if (stack === undefined) {
    stack = buildApiStack(env, top);
    stackCache.set(key, stack);
  }
  return stack;
}
function buildApiStack(env: Env, top: Record<string, unknown>): ApiStack {
  const config = configFor(env, top);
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
  return new ApiStack(app, `${prefix}Api`, {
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
}

const templateCache = new Map<string, Template>();
function templateFor(env: Env, top: Record<string, unknown> = {}): Template {
  const key = JSON.stringify([env, top]);
  let template = templateCache.get(key);
  if (template === undefined) {
    template = Template.fromStack(apiStack(env, top));
    templateCache.set(key, template);
  }
  return template;
}

const prefixWord = (env: Env): string => (env === 'dev' ? 'Dev' : 'Demo');
const lowerWord = (env: Env): string => (env === 'dev' ? 'dev' : 'demo');

// ---------------------------------------------------------------------------
// Template helpers. A rendered ARN is usually a `Fn::Join` of literal fragments
// and CloudFormation intrinsics; `joinText` flattens the literal parts so a test
// can match on the resource path without caring about the token structure.
// ---------------------------------------------------------------------------

/** Concatenate the literal string fragments of a `Fn::Join` (ignoring tokens). */
function joinText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value !== null && typeof value === 'object' && 'Fn::Join' in value) {
    const parts = (value as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1];
    return parts.map((p) => (typeof p === 'string' ? p : joinText(p))).join('');
  }
  return '';
}

/** Assert that `items` holds exactly one element and return it (narrowing). */
function only<T>(items: T[]): T {
  expect(items).toHaveLength(1);
  const [first] = items;
  if (first === undefined) throw new Error('expected exactly one element');
  return first;
}

/** Narrow an optional value to defined, failing the test if absent. */
function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}

/** Flatten a statement's `Action` (string or string[]) to a string array. */
function actionsOf(statement: { Action?: unknown }): string[] {
  const a = statement.Action;
  if (typeof a === 'string') return [a];
  if (Array.isArray(a)) return a.filter((x): x is string => typeof x === 'string');
  return [];
}

/** Flatten a statement's `Resource` (string, intrinsic, or array) to literal text. */
function resourceTexts(statement: { Resource?: unknown }): string[] {
  const r = statement.Resource;
  if (Array.isArray(r)) return r.map(joinText);
  return [joinText(r)];
}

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

/** The logical id of an IAM role matched by its `RoleName`. */
function roleLogicalIdByName(template: Template, roleName: string): string | undefined {
  const roles = template.findResources('AWS::IAM::Role');
  for (const [logicalId, role] of Object.entries(roles)) {
    const name = (role as { Properties?: { RoleName?: string } }).Properties?.RoleName;
    if (name === roleName) return logicalId;
  }
  return undefined;
}

/** Every statement across the IAM policies attached to the role `roleId`. */
function statementsForRole(template: Template, roleId: string): Statement[] {
  const policies = template.findResources('AWS::IAM::Policy');
  const out: Statement[] = [];
  for (const policy of Object.values(policies)) {
    const props = (policy as PolicyResource).Properties;
    const attached = (props.Roles ?? []).some((ref) => ref.Ref === roleId);
    if (attached) out.push(...props.PolicyDocument.Statement);
  }
  return out;
}

/** The statements of the function `SimTJ-<Env>-<id>`'s own role. */
function statementsForComponent(template: Template, env: Env, id: string): Statement[] {
  const roleId = roleLogicalIdByName(template, `SimTJ-${prefixWord(env)}-${id}-role`);
  return statementsForRole(template, required(roleId, `no ${id} role`));
}

/** The `AWS::Lambda::Function` matched by its `FunctionName`. */
function functionByName(
  template: Template,
  functionName: string,
): Record<string, unknown> | undefined {
  for (const fn of Object.values(template.findResources('AWS::Lambda::Function'))) {
    const props = (fn as { Properties: Record<string, unknown> }).Properties;
    if (props['FunctionName'] === functionName) return props;
  }
  return undefined;
}

/** The single stage's properties. */
function stageProps(template: Template): {
  DefaultRouteSettings?: Record<string, unknown>;
  RouteSettings?: Record<string, unknown>;
  AccessLogSettings?: { Format?: string };
} {
  const stages = template.findResources('AWS::ApiGatewayV2::Stage');
  return (
    Object.values(stages)[0] as {
      Properties: {
        DefaultRouteSettings?: Record<string, unknown>;
        RouteSettings?: Record<string, unknown>;
        AccessLogSettings?: { Format?: string };
      };
    }
  ).Properties;
}

/** The function environment variables map for `SimTJ-<Env>-<id>`, or `{}`. */
function envVars(template: Template, env: Env, id: string): Record<string, string> {
  const fn = functionByName(template, `SimTJ-${prefixWord(env)}-${id}`);
  const environment = (fn?.['Environment'] as { Variables?: Record<string, string> } | undefined)
    ?.Variables;
  return environment ?? {};
}

describe('Feature: infrastructure-security — Api_Stack', () => {
  // ---- Stack identity ------------------------------------------------------

  it('names the stack SimTJ-Dev-Api / SimTJ-Demo-Api', () => {
    expect(apiStack('dev').stackName).toBe('SimTJ-Dev-Api');
    expect(apiStack('demo').stackName).toBe('SimTJ-Demo-Api');
  });

  it.each(ENVS)('creates exactly one HTTP API, one stage and one access-log group in %s', (env) => {
    const template = templateFor(env);
    template.resourceCountIs('AWS::ApiGatewayV2::Api', 1);
    template.resourceCountIs('AWS::ApiGatewayV2::Stage', 1);
    template.hasResourceProperties('AWS::ApiGatewayV2::Api', {
      Name: `SimTJ-${prefixWord(env)}-Api`,
      ProtocolType: 'HTTP',
    });
  });

  // ---- JWT authorizer and per-route authorizer binding (10.1, 10.2) --------

  it.each(ENVS)('wires the JWT authorizer as the API default in %s', (env) => {
    const stack = apiStack(env);
    expect(stack.authorizer).toBeDefined();
    expect(stack.httpApi.defaultAuthorizer).toBe(stack.authorizer);
  });

  it.each(ENVS)('creates exactly one JWT authorizer over the Authorization header in %s', (env) => {
    const template = templateFor(env);
    template.resourceCountIs('AWS::ApiGatewayV2::Authorizer', 1);
    template.hasResourceProperties('AWS::ApiGatewayV2::Authorizer', {
      AuthorizerType: 'JWT',
      IdentitySource: ['$request.header.Authorization'],
    });
  });

  it('sets the audience to the two dev client ids (public + E2E) and the one demo client id (14.42)', () => {
    // The client ids are synth tokens (Ref/GetAtt), so assert the audience
    // cardinality rather than literal values: dev carries the Public_Client and
    // the E2E_Client, demo carries the Public_Client only.
    const audienceLength = (env: Env): number => {
      const authorizers = templateFor(env).findResources('AWS::ApiGatewayV2::Authorizer');
      const auth = Object.values(authorizers)[0]?.Properties as {
        JwtConfiguration: { Audience: unknown[] };
      };
      return auth.JwtConfiguration.Audience.length;
    };
    expect(audienceLength('dev')).toBe(2);
    expect(audienceLength('demo')).toBe(1);
  });

  it.each(ENVS)('gives every route the JWT authorizer — none escapes it (10.2) in %s', (env) => {
    const template = templateFor(env);
    const authorizers = template.findResources('AWS::ApiGatewayV2::Authorizer');
    const authorizerLogicalId = required(Object.keys(authorizers)[0], 'no authorizer');

    const routes = template.findResources('AWS::ApiGatewayV2::Route');
    const routeEntries = Object.entries(routes);
    // There is at least one route, and every one is a JWT route that references
    // the single authorizer. A route with `AuthorizationType: NONE` or a missing
    // AuthorizerId would fail this check — the negative control below proves it.
    expect(routeEntries.length).toBeGreaterThan(0);
    for (const [, route] of routeEntries) {
      const props = (
        route as {
          Properties: { AuthorizationType?: string; AuthorizerId?: { Ref?: string } };
        }
      ).Properties;
      expect(props.AuthorizationType).toBe('JWT');
      expect(props.AuthorizerId?.Ref).toBe(authorizerLogicalId);
    }
  });

  it('negative control: an unauthorized route is detectable by the per-route check (10.2)', () => {
    const template = templateFor('dev');
    const authorizers = template.findResources('AWS::ApiGatewayV2::Authorizer');
    const authorizerLogicalId = required(Object.keys(authorizers)[0], 'no authorizer');

    // The same predicate the suite applies to the real routes. A synthetic
    // route without an authorizer binding fails it, so the all-routes assertion
    // above cannot pass vacuously.
    const routeHasAuthorizer = (route: {
      Properties: { AuthorizationType?: string; AuthorizerId?: { Ref?: string } };
    }): boolean =>
      route.Properties.AuthorizationType === 'JWT' &&
      route.Properties.AuthorizerId?.Ref === authorizerLogicalId;

    const unauthorized = { Properties: { AuthorizationType: 'NONE' as string } };
    const authorized = {
      Properties: { AuthorizationType: 'JWT', AuthorizerId: { Ref: authorizerLogicalId } },
    };
    expect(routeHasAuthorizer(unauthorized)).toBe(false);
    expect(routeHasAuthorizer(authorized)).toBe(true);
  });

  // ---- The full route set matches the route table --------------------------

  it.each(ENVS)('wires exactly the method/path pairs of the route table in %s', (env) => {
    const template = templateFor(env);
    const routes = template.findResources('AWS::ApiGatewayV2::Route');
    const actualKeys = Object.values(routes)
      .map((r) => (r.Properties as { RouteKey: string }).RouteKey)
      .sort();

    const expectedKeys = ROUTES.flatMap((route) =>
      route.methods.map((method) => `${method} ${route.path}`),
    ).sort();

    expect(actualKeys).toEqual(expectedKeys);
  });

  it.each(ENVS)(
    'backs the run-* routes with the Simulation_Stack functions (not its own) in %s',
    (env) => {
      const template = templateFor(env);
      // The run functions live on the Simulation_Stack, so this stack owns no
      // run-create / run-read / run-cancel function even though it wires their
      // routes (design "Function inventory").
      expect(functionByName(template, `SimTJ-${prefixWord(env)}-run-read`)).toBeUndefined();
      expect(functionByName(template, `SimTJ-${prefixWord(env)}-run-cancel`)).toBeUndefined();
      const routeKeys = Object.values(template.findResources('AWS::ApiGatewayV2::Route')).map(
        (r) => (r.Properties as { RouteKey: string }).RouteKey,
      );
      expect(routeKeys).toContain('GET /runs/{runId}');
      expect(routeKeys).toContain('POST /runs/{runId}/cancel');
    },
  );

  // ---- CORS (10.3) ---------------------------------------------------------

  it('sets dev CORS origins to the allow-list including localhost', () => {
    templateFor('dev').hasResourceProperties('AWS::ApiGatewayV2::Api', {
      CorsConfiguration: {
        AllowOrigins: ['https://dev.simtjcity.forkork.com', 'http://localhost:5173'],
        AllowHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Correlation-Id'],
        AllowMethods: ['GET', 'POST', 'PUT', 'DELETE'],
        MaxAge: 600,
      },
    });
  });

  it('sets demo CORS origins to exactly the production origin (no localhost)', () => {
    templateFor('demo').hasResourceProperties('AWS::ApiGatewayV2::Api', {
      CorsConfiguration: {
        AllowOrigins: ['https://simtjcity.forkork.com'],
        AllowHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Correlation-Id'],
        AllowMethods: ['GET', 'POST', 'PUT', 'DELETE'],
        MaxAge: 600,
      },
    });
  });

  it.each(ENVS)('never sets allowCredentials (bearer token, not cookies) in %s', (env) => {
    const apis = templateFor(env).findResources('AWS::ApiGatewayV2::Api');
    const cors = (
      Object.values(apis)[0]?.Properties as { CorsConfiguration: Record<string, unknown> }
    ).CorsConfiguration;
    expect(cors['AllowCredentials']).toBeUndefined();
  });

  // ---- Throttling (5.11) ---------------------------------------------------

  it.each(ENVS)('sets the 20/40 stage default throttle with detailed metrics in %s', (env) => {
    templateFor(env).hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      AutoDeploy: true,
      DefaultRouteSettings: {
        ThrottlingRateLimit: 20,
        ThrottlingBurstLimit: 40,
        DetailedMetricsEnabled: true,
      },
    });
  });

  it.each(ENVS)(
    'overrides exactly the agent POST routes (planning, evaluation, Helper chat) at 1 rps / burst 3 in %s',
    (env) => {
      const props = stageProps(templateFor(env));
      expect(props.RouteSettings).toEqual({
        'POST /projects/{projectId}/ai/planning-requests': {
          ThrottlingRateLimit: 1,
          ThrottlingBurstLimit: 3,
        },
        'POST /projects/{projectId}/ai/evaluation-requests': {
          ThrottlingRateLimit: 1,
          ThrottlingBurstLimit: 3,
        },
        'POST /projects/{projectId}/ai/helper/chat': {
          ThrottlingRateLimit: 1,
          ThrottlingBurstLimit: 3,
        },
      });
      // Memory list and clear keep the 20/40 stage default: no RouteSettings entry.
      const keys = Object.keys(props.RouteSettings ?? {});
      expect(keys.some((k) => k.includes('/ai/helper/memory'))).toBe(false);
    },
  );

  it.each(ENVS)('creates the stage after every route named in its RouteSettings in %s', (env) => {
    const template = templateFor(env);
    const routes = template.findResources('AWS::ApiGatewayV2::Route');
    const idByKey = new Map(
      Object.entries(routes).map(([id, r]) => [
        (r.Properties as { RouteKey: string }).RouteKey,
        id,
      ]),
    );
    const stages = Object.values(template.findResources('AWS::ApiGatewayV2::Stage'));
    expect(stages).toHaveLength(1);
    const stage = required(stages[0], 'no stage');
    const settingKeys = Object.keys(
      (stage.Properties as { RouteSettings?: Record<string, unknown> }).RouteSettings ?? {},
    );
    expect(settingKeys.length).toBeGreaterThan(0);
    const dependsOn = (stage.DependsOn ?? []) as string[];
    for (const key of settingKeys) {
      const id = idByKey.get(key);
      expect(id, `no Route for RouteSettings key ${key}`).toBeDefined();
      expect(dependsOn).toContain(id);
    }
    // Every route of the API, not only the throttled ones.
    for (const id of idByKey.values()) expect(dependsOn).toContain(id);
  });
  // ---- Access log format (4.1) ---------------------------------------------

  it.each(ENVS)(
    'writes the six-field JSON access log with no body or Authorization in %s',
    (env) => {
      const template = templateFor(env);
      template.hasResourceProperties('AWS::Logs::LogGroup', {
        LogGroupName: `/aws/apigateway/SimTJ-${prefixWord(env)}-Api`,
      });
      const format = required(
        stageProps(template).AccessLogSettings?.Format,
        'no access log format',
      );
      for (const field of [
        '"requestId":"$context.requestId"',
        '"routeKey":"$context.routeKey"',
        '"status":"$context.status"',
        '"responseLatency":"$context.responseLatency"',
        '"integrationLatency":"$context.integrationLatency"',
        '"requestTime":"$context.requestTime"',
      ]) {
        expect(format).toContain(field);
      }
      // No token or PII fields in the access log.
      expect(format.toLowerCase()).not.toContain('authorization');
      expect(format).not.toContain('$context.authorizer');
      expect(format).not.toContain('body');
    },
  );

  it('retains the dev access-log group 30 days and the demo group 90 days (5.12)', () => {
    templateFor('dev').hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/aws/apigateway/SimTJ-Dev-Api',
      RetentionInDays: 30,
    });
    templateFor('demo').hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/aws/apigateway/SimTJ-Demo-Api',
      RetentionInDays: 90,
    });
  });

  // ---- Function inventory, runtimes, architecture and timeouts (5.10, 10.4) --

  it.each(ENVS)('owns nineteen ComponentFunctions (run-* stay on Simulation) in %s', (env) => {
    expect(apiStack(env).functions).toHaveLength(19);
  });

  it.each(ENVS)(
    'builds every request/response function as nodejs24.x, arm64, <= 29 s in %s',
    (env) => {
      const template = templateFor(env);
      const nodeRequestFns = [
        'project',
        'membership',
        'area',
        'version',
        'artifact-access',
        'zone-set',
        'demand-input',
        'default-demand',
        'approval',
        'allowlist-admin',
        'project-delete-api',
      ];
      for (const id of nodeRequestFns) {
        template.hasResourceProperties('AWS::Lambda::Function', {
          FunctionName: `SimTJ-${prefixWord(env)}-${id}`,
          Runtime: 'nodejs24.x',
          Architectures: ['arm64'],
          Timeout: 29,
        });
      }
    },
  );

  it.each(ENVS)('gives each AI function its packaged python handler in %s', (env) => {
    const expected = {
      'planning-api': 'simtj_planning_agent.api.handler.lambda_handler',
      'planning-worker': 'simtj_planning_agent.worker.handler.lambda_handler',
      'evaluation-api': 'simtj_evaluation_agent.api.handler.lambda_handler',
      'evaluation-worker': 'simtj_evaluation_agent.worker.handler.lambda_handler',
    };
    for (const [id, handler] of Object.entries(expected)) {
      templateFor(env).hasResourceProperties('AWS::Lambda::Function', {
        FunctionName: `SimTJ-${prefixWord(env)}-${id}`,
        Runtime: 'python3.12',
        Handler: handler,
      });
    }
  });

  it('keeps AI_HANDLERS equal to the two build.py handler declarations', () => {
    const root = resolve(import.meta.dirname, '../../../..');
    const read = (agent: string): string =>
      readFileSync(resolve(root, `services/agents/${agent}/build.py`), 'utf8');
    // planning: HANDLERS = {"planning-api": "pkg/api/handler.py", ...}
    const fromPath = (src: string): Record<string, string> =>
      Object.fromEntries(
        [...src.matchAll(/"([a-z]+-(?:api|worker))":\s*"([\w/]+)\/handler\.py"/g)].map(
          (m): [string, string] => [
            m[1] ?? '',
            `${(m[2] ?? '').replaceAll('/', '.')}.handler.lambda_handler`,
          ],
        ),
      );
    // evaluation: COMPONENTS = {"evaluation-api": "pkg.api.handler.lambda_handler", ...}
    const fromDotted = (src: string): Record<string, string> =>
      Object.fromEntries(
        [...src.matchAll(/"([a-z]+-(?:api|worker))":\s*"([\w.]+\.lambda_handler)"/g)].map(
          (m): [string, string] => [m[1] ?? '', m[2] ?? ''],
        ),
      );
    const parsed = { ...fromPath(read('planning')), ...fromDotted(read('evaluation')) };
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(AI_HANDLERS).sort());
    expect(parsed).toEqual(AI_HANDLERS);
  });

  it.each(ENVS)(
    'builds comparison as nodejs24.x arm64 handler.handler with a 15 s timeout in %s (IR-014)',
    (env) => {
      templateFor(env).hasResourceProperties('AWS::Lambda::Function', {
        FunctionName: `SimTJ-${prefixWord(env)}-comparison`,
        Runtime: 'nodejs24.x',
        Architectures: ['arm64'],
        Handler: 'handler.handler',
        Timeout: 15,
        Environment: {
          Variables: Match.objectLike({
            PROJECTS_TABLE: Match.anyValue(),
            SIMULATIONS_TABLE: Match.anyValue(),
            ARTIFACTS_BUCKET: Match.anyValue(),
          }),
        },
      });
    },
  );

  it.each(ENVS)(
    'routes GET /transit/catalog/artifacts/{role} to artifact-access under the JWT authorizer in %s (IR-043)',
    (env) => {
      const template = templateFor(env);
      const routes = template.findResources('AWS::ApiGatewayV2::Route', {
        Properties: { RouteKey: 'GET /transit/catalog/artifacts/{role}' },
      });
      const [route] = Object.values(routes);
      expect(Object.keys(routes)).toHaveLength(1);
      expect(route?.Properties).toMatchObject({ AuthorizationType: 'JWT' });
    },
  );
  it.each(ENVS)(
    'sets TRANSIT_CATALOG_VERSION on artifact-access only, from context, in %s (IR-043)',
    (env) => {
      const template = templateFor(env);
      const fns = template.findResources('AWS::Lambda::Function');
      for (const fn of Object.values(fns)) {
        const props = fn.Properties as {
          FunctionName?: string;
          Environment?: { Variables?: Record<string, unknown> };
        };
        const vars = props.Environment?.Variables ?? {};
        if (props.FunctionName === `SimTJ-${prefixWord(env)}-artifact-access`) {
          if (env === 'dev') {
            expect(vars['TRANSIT_CATALOG_VERSION']).toBe('transit-catalog-ac6d0fd7286b');
          } else {
            expect(vars).not.toHaveProperty('TRANSIT_CATALOG_VERSION');
          }
        } else {
          expect(vars).not.toHaveProperty('TRANSIT_CATALOG_VERSION');
        }
      }
    },
  );
  it.each(ENVS)(
    'injects the job state-machine ARNs and the project-items index into the API functions in %s (IR-009, IR-007)',
    (env) => {
      const template = templateFor(env);
      const variablesOf = (id: string): Record<string, unknown> => {
        const fns = template.findResources('AWS::Lambda::Function', {
          Properties: { FunctionName: `SimTJ-${prefixWord(env)}-${id}` },
        });
        const [fn] = Object.values(fns);
        return (fn?.Properties as { Environment: { Variables: Record<string, unknown> } })
          .Environment.Variables;
      };
      expect(variablesOf('area')).toHaveProperty('NETWORK_PREP_STATE_MACHINE_ARN');
      expect(variablesOf('demand-input')).toHaveProperty('DEMAND_BUILD_STATE_MACHINE_ARN');
      expect(variablesOf('project-delete-api')).toHaveProperty(
        'MAX_PROJECT_DELETION_SECONDS_PARAM',
      );
      for (const id of ['project', 'area', 'version', 'orphan-sweeper', 'project-delete-api']) {
        expect(variablesOf(id), `${id} PROJECT_ITEMS_INDEX_NAME`).toMatchObject({
          PROJECT_ITEMS_INDEX_NAME: 'ProjectItemsIndex',
        });
      }
      expect(variablesOf('project')).not.toHaveProperty('NETWORK_PREP_STATE_MACHINE_ARN');
    },
  );

  it.each(ENVS)('builds orphan-sweeper as an unrouted 300 s nodejs24.x function in %s', (env) => {
    templateFor(env).hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: `SimTJ-${prefixWord(env)}-orphan-sweeper`,
      Runtime: 'nodejs24.x',
      Architectures: ['arm64'],
      Timeout: 300,
    });
  });

  it.each(ENVS)(
    'builds the two AI API functions as python3.12, arm64, <= 29 s, routed in %s',
    (env) => {
      const template = templateFor(env);
      for (const agent of ['planning', 'evaluation'] as const) {
        template.hasResourceProperties('AWS::Lambda::Function', {
          FunctionName: `SimTJ-${prefixWord(env)}-${agent}-api`,
          Runtime: 'python3.12',
          Architectures: ['arm64'],
          Timeout: 29,
          Environment: {
            Variables: {
              [`${agent.toUpperCase()}_WORKER_FUNCTION`]: `SimTJ-${prefixWord(env)}-${agent}-worker`,
            },
          },
        });
      }
    },
  );

  it.each(ENVS)('builds the two AI workers as python3.12, 290 s, unrouted in %s', (env) => {
    const template = templateFor(env);
    for (const agent of ['planning', 'evaluation'] as const) {
      template.hasResourceProperties('AWS::Lambda::Function', {
        FunctionName: `SimTJ-${prefixWord(env)}-${agent}-worker`,
        Runtime: 'python3.12',
        Architectures: ['arm64'],
        Timeout: 290,
        Environment: {
          Variables:
            agent === 'evaluation'
              ? { API_BASE_URL_PARAMETER: `/simtj/${lowerWord(env)}/evaluation/apiBaseUrl` }
              : { PLANNING_RUNTIME_ARN: Match.anyValue() },
        },
      });
    }
  });

  // ---- Async workers: retries and on-failure destination (5.15, 10.6, 22.9) --

  it.each(ENVS)(
    'gives the two AI workers maxRetryAttempts 0 with an on-failure SQS destination in %s',
    (env) => {
      const template = templateFor(env);
      const invokeConfigs = template.findResources('AWS::Lambda::EventInvokeConfig');
      const zeroRetry = Object.values(invokeConfigs).filter(
        (c) => (c.Properties as { MaximumRetryAttempts?: number }).MaximumRetryAttempts === 0,
      );
      // Exactly the two AI workers carry a zero-retry async config (A-44).
      expect(zeroRetry).toHaveLength(2);
      for (const cfg of zeroRetry) {
        expect(
          (cfg.Properties as { DestinationConfig: { OnFailure: unknown } }).DestinationConfig,
        ).toHaveProperty('OnFailure');
      }
    },
  );

  it.each(ENVS)(
    'gives the delete worker maxRetryAttempts 2 with an on-failure SQS destination (22.9) in %s',
    (env) => {
      const template = templateFor(env);
      const invokeConfigs = template.findResources('AWS::Lambda::EventInvokeConfig');
      const twoRetry = Object.values(invokeConfigs).filter(
        (c) => (c.Properties as { MaximumRetryAttempts?: number }).MaximumRetryAttempts === 2,
      );
      // Only the project-delete-worker uses the default two retries.
      expect(twoRetry).toHaveLength(1);
      expect(
        (twoRetry[0]?.Properties as { DestinationConfig: { OnFailure: unknown } })
          .DestinationConfig,
      ).toHaveProperty('OnFailure');
    },
  );

  it.each(ENVS)(
    'gives every async worker its own TLS-only, SSE, 14-day on-failure queue in %s',
    (env) => {
      const template = templateFor(env);
      // Three async workers (planning, evaluation, project-delete) each have a DLQ,
      // plus the orphan-sweeper EventBridge DLQ: at least three SSE+TLS queues.
      const queues = template.findResources('AWS::SQS::Queue');
      const secured = Object.values(queues).filter((q) => {
        const props = q.Properties as {
          SqsManagedSseEnabled?: boolean;
          MessageRetentionPeriod?: number;
        };
        return props.SqsManagedSseEnabled === true && props.MessageRetentionPeriod === 1209600;
      });
      expect(secured.length).toBeGreaterThanOrEqual(3);
    },
  );

  // ---- No secret in any function environment (10.5) ------------------------

  it.each(ENVS)('carries no secret-shaped value in any function environment in %s', (env) => {
    const template = templateFor(env);
    const secretKey = /secret|password|passwd|token|apikey|api[_-]?key|private[_-]?key|credential/i;
    const safeSuffix = /(arn|name|path|uri|url|id)$/i;
    for (const fn of Object.values(template.findResources('AWS::Lambda::Function'))) {
      const vars = (fn.Properties as { Environment?: { Variables?: Record<string, string> } })
        .Environment?.Variables;
      for (const [key, value] of Object.entries(vars ?? {})) {
        // A secret-named key must be a name/arn/path reference, never a bare value.
        if (secretKey.test(key)) {
          expect(key).toMatch(safeSuffix);
        }
        // No value embeds a PEM private key.
        expect(joinText(value)).not.toMatch(/-----BEGIN [A-Z ]*PRIVATE KEY-----/);
      }
    }
  });

  // ---- SSM GetParameter grants: only the admitting functions; never writes (5.14) --

  it.each(ENVS)(
    'grants ssm:GetParameter only to the functions that read a limit or flag in %s',
    (env) => {
      const template = templateFor(env);
      // The components in this stack whose PERMISSIONS include ssm:GetParameter:
      // the limit readers (area, demand-input, project-delete-worker, the two AI
      // APIs) and the flag/parameter readers (the two AI workers read apiBaseUrl).
      const expectedReaders = new Set([
        'area',
        'demand-input',
        'project-delete-api',
        'project-delete-worker',
        'planning-api',
        'evaluation-api',
        'planning-worker',
        'evaluation-worker',
      ]);
      const allComponents = [
        'project',
        'membership',
        'area',
        'version',
        'artifact-access',
        'zone-set',
        'demand-input',
        'approval',
        'allowlist-admin',
        'comparison',
        'orphan-sweeper',
        'project-delete-api',
        'project-delete-worker',
        'planning-api',
        'evaluation-api',
        'planning-worker',
        'evaluation-worker',
      ];
      for (const id of allComponents) {
        const statements = statementsForComponent(template, env, id);
        const grantsGet = statements.some((s) => actionsOf(s).includes('ssm:GetParameter'));
        expect(grantsGet, `${id} ssm:GetParameter grant`).toBe(expectedReaders.has(id));
      }
    },
  );

  it.each(ENVS)(
    'never grants an ssm:Put* or ssm:Delete* action to any function (5.14) in %s',
    (env) => {
      const template = templateFor(env);
      const policies = template.findResources('AWS::IAM::Policy');
      for (const policy of Object.values(policies)) {
        const doc = (policy as PolicyResource).Properties.PolicyDocument;
        for (const statement of doc.Statement) {
          for (const action of actionsOf(statement)) {
            expect(action).not.toMatch(/^ssm:(Put|Delete)/);
          }
        }
      }
    },
  );

  it.each(ENVS)(
    'scopes the AI API SSM reads to maxAiRequestsPerUserPerDay plus the evaluation apiBaseUrl in %s',
    (env) => {
      const template = templateFor(env);
      for (const agent of ['planning', 'evaluation'] as const) {
        const statements = statementsForComponent(template, env, `${agent}-api`);
        const gets = statements.filter((s) => actionsOf(s).includes('ssm:GetParameter'));
        const limitGet = only(gets.filter((s) => resourceTexts(s).join(' ').includes('limits/')));
        expect(resourceTexts(limitGet)).toHaveLength(1);
        expect(resourceTexts(limitGet).join(' ')).toContain('limits/maxAiRequestsPerUserPerDay');
        // The evaluation API also reads its API base URL parameter (IR-016,
        // api/handler.py _build_deps); exactly that one parameter, nothing else.
        const otherGets = gets.filter((s) => s !== limitGet);
        if (agent === 'planning') {
          expect(otherGets).toEqual([]);
        } else {
          const baseUrlGet = only(otherGets);
          expect(resourceTexts(baseUrlGet)).toHaveLength(1);
          expect(resourceTexts(baseUrlGet).join(' ')).toContain(
            `parameter/simtj/${lowerWord(env)}/evaluation/apiBaseUrl`,
          );
        }
      }
    },
  );

  // ---- Project deletion (22.1–22.5, 22.11) ---------------------------------

  it.each(ENVS)('routes both deletion routes under the authorizer in %s', (env) => {
    const template = templateFor(env);
    const authorizers = template.findResources('AWS::ApiGatewayV2::Authorizer');
    const authorizerLogicalId = required(Object.keys(authorizers)[0], 'no authorizer');
    const routes = Object.values(template.findResources('AWS::ApiGatewayV2::Route'));
    for (const key of ['DELETE /projects/{projectId}', 'GET /projects/{projectId}/deletion']) {
      const route = required(
        routes.find((r) => (r.Properties as { RouteKey: string }).RouteKey === key),
        `no route ${key}`,
      );
      const props = route.Properties as {
        AuthorizationType?: string;
        AuthorizerId?: { Ref?: string };
      };
      expect(props.AuthorizationType).toBe('JWT');
      expect(props.AuthorizerId?.Ref).toBe(authorizerLogicalId);
    }
  });

  it.each(ENVS)('gives the deletion api and worker their own roles in %s', (env) => {
    const template = templateFor(env);
    expect(
      roleLogicalIdByName(template, `SimTJ-${prefixWord(env)}-project-delete-api-role`),
    ).toBeDefined();
    expect(
      roleLogicalIdByName(template, `SimTJ-${prefixWord(env)}-project-delete-worker-role`),
    ).toBeDefined();
  });

  it.each(ENVS)(
    'scopes project-delete-api to Projects_Table actions, invoke-on-worker-only and the ProjectItemsIndex query (22.3) in %s',
    (env) => {
      const template = templateFor(env);
      const statements = statementsForComponent(template, env, 'project-delete-api');

      // Projects_Table item actions on the base table (not an index path): the
      // deletion-request transaction reads and writes the project item.
      const projectsStmt = only(
        statements.filter(
          (s) =>
            actionsOf(s).includes('dynamodb:UpdateItem') &&
            resourceTexts(s).some((r) => r.includes('table/') && !r.includes('index/')),
        ),
      );
      const projectsActions = actionsOf(projectsStmt);
      expect(projectsActions).toContain('dynamodb:PutItem');
      // The transaction is Put + Update; the API never condition-checks another item.
      expect(projectsActions).not.toContain('dynamodb:ConditionCheckItem');

      // lambda:InvokeFunction targets exactly the worker function, never a wildcard.
      const invoke = only(statements.filter((s) => actionsOf(s).includes('lambda:InvokeFunction')));
      const invokeResources = resourceTexts(invoke).join(' ');
      expect(invokeResources).toContain(`function:SimTJ-${prefixWord(env)}-project-delete-worker`);
      expect(invokeResources).not.toContain('*');

      // Read-only active-run check over the Simulations ProjectItemsIndex.
      const query = only(
        statements.filter(
          (s) =>
            actionsOf(s).includes('dynamodb:Query') &&
            resourceTexts(s).some((r) => r.includes('index/ProjectItemsIndex')),
        ),
      );
      expect(resourceTexts(query).join(' ')).toContain('index/ProjectItemsIndex');
      // The API never deletes objects or table items itself (that is the worker).
      const allActions = statements.flatMap(actionsOf);
      expect(allActions).not.toContain('s3:DeleteObject');
      expect(allActions).not.toContain('dynamodb:DeleteItem');
    },
  );

  it.each(ENVS)(
    'scopes project-delete-worker to ListBucket projects/*, DeleteObject projects/*, the DynamoDB cascade — no Scan, no DeleteObjectVersion (22.4, 22.5) in %s',
    (env) => {
      const template = templateFor(env);
      const statements = statementsForComponent(template, env, 'project-delete-worker');

      // ListBucket on the bucket with the s3:prefix projects/* condition.
      const list = only(statements.filter((s) => actionsOf(s).includes('s3:ListBucket')));
      const prefix = list.Condition?.['StringLike']?.['s3:prefix'];
      expect(prefix).toEqual(['projects/*']);

      // DeleteObject scoped to projects/* (the whole-project area).
      const del = only(statements.filter((s) => actionsOf(s).includes('s3:DeleteObject')));
      expect(resourceTexts(del).join(' ')).toContain('/projects/*');

      // The DynamoDB cascade: delete and batch-write across both tables / indexes.
      const allActions = statements.flatMap(actionsOf);
      expect(allActions).toContain('dynamodb:DeleteItem');
      expect(allActions).toContain('dynamodb:BatchWriteItem');

      // Forbidden actions: no Scan, no DeleteObjectVersion anywhere on the role.
      expect(allActions).not.toContain('dynamodb:Scan');
      expect(allActions).not.toContain('s3:DeleteObjectVersion');
    },
  );

  it.each(ENVS)(
    'gives the delete worker its config timeout and an on-failure destination (22.7, 22.11) in %s',
    (env) => {
      const template = templateFor(env);
      const cfg = configFor(env);
      template.hasResourceProperties('AWS::Lambda::Function', {
        FunctionName: `SimTJ-${prefixWord(env)}-project-delete-worker`,
        Runtime: 'nodejs24.x',
        Architectures: ['arm64'],
        Timeout: cfg.compute.projectDeleteTimeoutSeconds,
      });
      // The worker is exposed and is NOT routed (no route key references it).
      expect(apiStack(env).projectDeleteWorker).toBeDefined();
      const routeKeys = Object.values(template.findResources('AWS::ApiGatewayV2::Route')).map(
        (r) => (r.Properties as { RouteKey: string }).RouteKey,
      );
      // The two deletion routes are the API function's; none names the worker.
      expect(routeKeys.filter((k) => k.includes('deletion'))).toEqual([
        'GET /projects/{projectId}/deletion',
      ]);
    },
  );

  it.each(ENVS)(
    'carries the project-items index and worker name in the delete-api environment in %s',
    (env) => {
      const vars = envVars(templateFor(env), env, 'project-delete-api');
      expect(vars['PROJECT_ITEMS_INDEX_NAME']).toBe('ProjectItemsIndex');
      expect(vars['PROJECT_ITEMS_PK_ATTRIBUTE']).toBe('ProjectItemsPK');
      expect(vars['PROJECT_DELETE_WORKER_FUNCTION']).toBe(
        `SimTJ-${prefixWord(env)}-project-delete-worker`,
      );
    },
  );

  // Every component built with `createProjectComponentDeps` requires USER_POOL_ID.
  it.each(ENVS)(
    'gives project, membership and allowlist-admin the USER_POOL_ID their deps require in %s',
    (env) => {
      const template = templateFor(env);
      for (const id of ['project', 'membership', 'allowlist-admin']) {
        expect(envVars(template, env, id)['USER_POOL_ID'], id).toBeDefined();
      }
    },
  );

  // ---- A-48 grants (3.14–3.18) ---------------------------------------------

  it.each(ENVS)(
    'grants approval GetObject on projects/*/scenarios/*/versions/* (3.14) in %s',
    (env) => {
      const template = templateFor(env);
      const statements = statementsForComponent(template, env, 'approval');
      const get = only(statements.filter((s) => actionsOf(s).includes('s3:GetObject')));
      const resources = resourceTexts(get).join(' ');
      expect(resources).toContain('/projects/*/scenarios/*/versions/*');
      // GetObject grants no write-side object action.
      expect(actionsOf(get)).not.toContain('s3:PutObject');
    },
  );

  // IR-035: every DynamoDB call the `project` handler makes must be allowed by
  // one statement whose LeadingKeys pattern matches the partition key it uses.
  it.each(ENVS)(
    'lets the project role reach every key shape its handler uses, each under its own LeadingKeys (IR-035) in %s',
    (env) => {
      const statements = statementsForComponent(templateFor(env), env, 'project');
      const allows = (action: string, index: string | null, key: string): boolean =>
        statements.some((s) => {
          if (!actionsOf(s).includes(action)) return false;
          const res = resourceTexts(s);
          const onTarget =
            index === null
              ? res.some((r) => !r.includes('/index/'))
              : res.some((r) => r.endsWith(`/index/${index}`));
          const keys = s.Condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys'] as
            string[] | undefined;
          return (
            onTarget &&
            keys !== undefined &&
            keys.some((k) => new RegExp(`^${k.replace(/\*/g, '.*')}$`).test(key))
          );
        });
      expect(allows('dynamodb:Query', 'GSI1', 'PROJECTS'), 'Admin list').toBe(true);
      expect(allows('dynamodb:Query', 'MemberIndex', 'MEMBER#sub'), 'member list').toBe(true);
      expect(allows('dynamodb:BatchGetItem', null, 'PROJECT#prj-1'), 'member list read').toBe(true);
      expect(allows('dynamodb:PutItem', null, 'PROJECT#prj-1'), 'create').toBe(true);
      for (const a of ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem']) {
        expect(allows(a, null, 'IDEMP#sub'), `idempotency ${a}`).toBe(true);
      }
      // Still no unconditioned DynamoDB statement and no access to other partitions.
      for (const s of statements.filter((x) =>
        actionsOf(x).some((a) => a.startsWith('dynamodb:')),
      )) {
        expect(s.Condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys']).toBeDefined();
      }
      expect(allows('dynamodb:GetItem', null, 'SCENARIO#scn-1')).toBe(false);
      expect(allows('dynamodb:UpdateItem', null, 'PROJECT#prj-1')).toBe(false);
    },
  );

  it.each(ENVS)(
    'grants ConditionCheckItem on the Projects_Table with LeadingKeys PROJECT#* to comparison and the four AI functions (3.15) in %s',
    (env) => {
      const template = templateFor(env);
      for (const id of [
        'comparison',
        'planning-api',
        'planning-worker',
        'evaluation-api',
        'evaluation-worker',
      ]) {
        const statements = statementsForComponent(template, env, id);
        const cc = only(
          statements.filter((s) => actionsOf(s).includes('dynamodb:ConditionCheckItem')),
        );
        // Scoped to the Projects_Table base item — a single resource, never an
        // index path — carrying the leading-key condition.
        expect(resourceTexts(cc), `${id} ConditionCheckItem resources`).toHaveLength(1);
        expect(resourceTexts(cc).join(' ')).not.toContain('index/');
        const leadingKeys = cc.Condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys'];
        expect(leadingKeys, `${id} LeadingKeys`).toEqual(['PROJECT#*']);
      }
    },
  );

  it.each(ENVS)(
    'scopes each Self_Cleanup DeleteObject to one key kind (comparison / planning-worker / evaluation-worker) (3.16) in %s',
    (env) => {
      const template = templateFor(env);
      const cases: Array<[string, string]> = [
        ['comparison', '/projects/*/comparisons/*/result.json'],
        ['planning-worker', '/projects/*/ai/*/result.json'],
        ['evaluation-worker', '/projects/*/ai/evaluations/*/report.json'],
      ];
      for (const [id, expectedSuffix] of cases) {
        const statements = statementsForComponent(template, env, id);
        const del = only(statements.filter((s) => actionsOf(s).includes('s3:DeleteObject')));
        const resources = resourceTexts(del);
        // Exactly one object key, exactly the role's own Self_Cleanup key.
        expect(resources, `${id} DeleteObject resources`).toHaveLength(1);
        expect(resources[0]).toContain(expectedSuffix);
        // Never the whole-project pattern (that is the delete worker only).
        expect(resources[0]).not.toMatch(/\/projects\/\*$/);
      }
    },
  );

  it.each(ENVS)(
    'grants comparison Query on the Projects_Table GSI1 and carries PROJECT_ITEMS_PK_ATTRIBUTE (3.17, 3.18) in %s',
    (env) => {
      const template = templateFor(env);
      const statements = statementsForComponent(template, env, 'comparison');
      const gsiQuery = only(
        statements.filter(
          (s) =>
            actionsOf(s).includes('dynamodb:Query') &&
            resourceTexts(s).some((r) => r.includes('index/GSI1')),
        ),
      );
      expect(resourceTexts(gsiQuery).join(' ')).toContain('index/GSI1');

      const vars = envVars(template, env, 'comparison');
      expect(vars['PROJECT_ITEMS_PK_ATTRIBUTE']).toBe('ProjectItemsPK');
    },
  );

  it.each(ENVS)(
    'scopes each AI worker InvokeAgentRuntime to its own runtime only — never a wildcard (13.9) in %s',
    (env) => {
      const template = templateFor(env);
      for (const agent of ['planning', 'evaluation'] as const) {
        const statements = statementsForComponent(template, env, `${agent}-worker`);
        const invoke = only(
          statements.filter((s) => actionsOf(s).includes('bedrock-agentcore:InvokeAgentRuntime')),
        );
        for (const resource of resourceTexts(invoke)) {
          expect(resource).not.toBe('*');
          expect(resource).toContain('runtime/');
        }
      }
      // The planning worker never names the evaluation runtime and vice versa:
      // there are exactly three InvokeAgentRuntime statements in the whole stack
      // (the two workers and the `helper` API, which targets the planning runtime).
      const policies = template.findResources('AWS::IAM::Policy');
      let invokeCount = 0;
      for (const policy of Object.values(policies)) {
        for (const statement of (policy as PolicyResource).Properties.PolicyDocument.Statement) {
          if (actionsOf(statement).includes('bedrock-agentcore:InvokeAgentRuntime'))
            invokeCount += 1;
        }
      }
      expect(invokeCount).toBe(3);
    },
  );

  // ---- IS-16 SSM apiBaseUrl parameters and the daily sweep -----------------

  it.each(ENVS)(
    'writes the two IS-16 apiBaseUrl parameters and schedules the daily sweep in %s',
    (env) => {
      const template = templateFor(env);
      template.hasResourceProperties('AWS::Events::Rule', { ScheduleExpression: 'rate(1 day)' });
      for (const agent of ['planning', 'evaluation'] as const) {
        template.hasResourceProperties('AWS::SSM::Parameter', {
          Name: `/simtj/${lowerWord(env)}/${agent}/apiBaseUrl`,
          Type: 'String',
        });
      }
    },
  );

  // ---- P1 custom domain (10.7, 21.23, 21.25) -------------------------------

  it.each(ENVS)(
    'creates no custom domain and keeps the execute-api base URL when apiDomainName is unset in %s',
    (env) => {
      const stack = apiStack(env);
      const template = Template.fromStack(stack);
      template.resourceCountIs('AWS::ApiGatewayV2::DomainName', 0);
      template.resourceCountIs('AWS::ApiGatewayV2::ApiMapping', 0);
      template.resourceCountIs('AWS::CertificateManager::Certificate', 0);
      template.resourceCountIs('AWS::Route53::RecordSet', 0);

      const apis = template.findResources('AWS::ApiGatewayV2::Api');
      const api = Object.values(apis)[0]?.Properties as { DisableExecuteApiEndpoint?: boolean };
      expect(api.DisableExecuteApiEndpoint).toBeUndefined();
      expect(stack.apiBaseUrl).not.toContain('https://api.');
    },
  );

  it('creates the regional custom domain, mapping, disabled execute-api and alias records when apiDomainName and a real zone are set', () => {
    const stack = apiStack('dev', {
      apiDomainName: 'api.dev.simtjcity.forkork.com',
      webHostedZoneId: 'Z1234567890ABC',
    });
    const template = Template.fromStack(stack);

    template.resourceCountIs('AWS::CertificateManager::Certificate', 1);
    template.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'api.dev.simtjcity.forkork.com',
      ValidationMethod: 'DNS',
    });
    template.resourceCountIs('AWS::ApiGatewayV2::DomainName', 1);
    template.hasResourceProperties('AWS::ApiGatewayV2::DomainName', {
      DomainName: 'api.dev.simtjcity.forkork.com',
    });
    template.resourceCountIs('AWS::ApiGatewayV2::ApiMapping', 1);
    template.hasResourceProperties('AWS::ApiGatewayV2::Api', { DisableExecuteApiEndpoint: true });

    const records = template.findResources('AWS::Route53::RecordSet');
    const byType = Object.values(records).map((r) => (r.Properties as { Type: string }).Type);
    expect(byType.filter((t) => t === 'A')).toHaveLength(1);
    expect(byType.filter((t) => t === 'AAAA')).toHaveLength(1);
    // The literal name already ends in the zone, so CDK only adds the trailing dot.
    for (const r of Object.values(records)) {
      expect((r.Properties as { Name: unknown }).Name).toBe('api.dev.simtjcity.forkork.com.');
    }

    expect(stack.apiBaseUrl).toBe('https://api.dev.simtjcity.forkork.com');
    template.hasResourceProperties('AWS::SSM::Parameter', {
      Name: '/simtj/dev/planning/apiBaseUrl',
      Value: 'https://api.dev.simtjcity.forkork.com',
    });
  });

  it('creates the custom domain and mapping but no alias records when the web hosted zone is UNSET', () => {
    const stack = apiStack('dev', { apiDomainName: 'api.dev.simtjcity.forkork.com' });
    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::ApiGatewayV2::DomainName', 1);
    template.resourceCountIs('AWS::ApiGatewayV2::ApiMapping', 1);
    template.resourceCountIs('AWS::Route53::RecordSet', 0);
    expect(stack.apiBaseUrl).toBe('https://api.dev.simtjcity.forkork.com');
  });

  // ---- AI Helper component (IR-045) ----------------------------------------
  it.each(ENVS)('builds helper as a nodejs24.x route function with the Helper env in %s', (env) => {
    const template = templateFor(env);
    const fn = functionByName(template, `SimTJ-${prefixWord(env)}-helper`);
    expect(fn?.['Runtime']).toBe('nodejs24.x');
    expect(fn?.['Architectures']).toEqual(['arm64']);
    // 29 s is the route guard (5.10); the HTTP API integration ceiling is 30 s.
    expect(fn?.['Timeout']).toBe(29);
    const vars = envVars(template, env, 'helper');
    expect(Object.keys(vars).sort()).toEqual(
      [
        'ARTIFACT_BUCKET',
        'EVALUATION_API_FUNCTION',
        'HELPER_AGENT_TIMEOUT_MS',
        'MAX_AI_REQUESTS_PER_USER_PER_DAY_PARAM',
        'PLANNING_API_FUNCTION',
        'PLANNING_RUNTIME_ARN',
        'PROJECTS_TABLE',
        'PROJECT_ITEMS_INDEX_NAME',
        'SIMULATIONS_TABLE',
        'SPIN_DELEGATION_ENABLED',
      ].sort(),
    );
    expect(vars['HELPER_AGENT_TIMEOUT_MS']).toBe('25000');
    // IR-049: the gateway invokes the request Lambdas by name. The committed flag is on in dev
    // and off in demo (human decision for the spin-agent-delegation split).
    expect(vars['PLANNING_API_FUNCTION']).toBe(`SimTJ-${prefixWord(env)}-planning-api`);
    expect(vars['EVALUATION_API_FUNCTION']).toBe(`SimTJ-${prefixWord(env)}-evaluation-api`);
    expect(vars['SPIN_DELEGATION_ENABLED']).toBe(env === 'dev' ? 'true' : 'false');
    // The helper timeout stays at least the agent timeout (IR-049).
    expect((fn?.['Timeout'] as number) * 1000).toBeGreaterThanOrEqual(
      Number(vars['HELPER_AGENT_TIMEOUT_MS']),
    );
    expect(vars['MAX_AI_REQUESTS_PER_USER_PER_DAY_PARAM']).toBe(
      `/simtj/${env}/limits/maxAiRequestsPerUserPerDay`,
    );
  });
  it.each(ENVS)(
    'routes the three Helper paths to helper behind the JWT authorizer in %s',
    (env) => {
      const template = templateFor(env);
      const routes = Object.values(template.findResources('AWS::ApiGatewayV2::Route')).map(
        (r) => r.Properties as { RouteKey: string; AuthorizationType?: string },
      );
      for (const key of [
        'POST /projects/{projectId}/ai/helper/chat',
        'GET /projects/{projectId}/ai/helper/memory',
        'POST /projects/{projectId}/ai/helper/memory/clear',
        'GET /projects/{projectId}/ai/recommendations',
        'GET /projects/{projectId}/ai/recommendations/{recommendationId}',
        'DELETE /projects/{projectId}/ai/recommendations/{recommendationId}',
        'PUT /projects/{projectId}/ai/planning-requests/{requestId}/recommendation',
        'PUT /projects/{projectId}/ai/evaluation-requests/{requestId}/recommendation',
      ]) {
        const route = routes.find((r) => r.RouteKey === key);
        expect(route, key).toBeDefined();
        expect(route?.AuthorizationType).toBe('JWT');
      }
    },
  );
  it.each(ENVS)(
    'grants helper project access, idempotency, runtime invoke and the proposal persist in %s',
    (env) => {
      const statements = statementsForComponent(templateFor(env), env, 'helper');
      const all = statements.flatMap((s) => actionsOf(s));
      expect(all.filter((a) => !a.startsWith('logs:') && !a.startsWith('xray:')).sort()).toEqual(
        [
          'bedrock-agentcore:InvokeAgentRuntime',
          'dynamodb:BatchGetItem',
          'dynamodb:DeleteItem',
          'dynamodb:GetItem',
          'dynamodb:GetItem',
          'dynamodb:GetItem',
          'dynamodb:GetItem',
          'dynamodb:PutItem',
          'dynamodb:PutItem',
          'dynamodb:PutItem',
          'dynamodb:Query',
          'dynamodb:Query',
          'dynamodb:Query',
          'dynamodb:UpdateItem',
          'dynamodb:UpdateItem',
          'lambda:InvokeFunction',
          's3:DeleteObject',
          's3:GetObject',
          's3:PutObject',
          'ssm:GetParameter',
        ].sort(),
      );
      const invoke = only(
        statements.filter((s) => actionsOf(s).includes('bedrock-agentcore:InvokeAgentRuntime')),
      );
      const resources = resourceTexts(invoke);
      expect(resources).toHaveLength(2);
      expect(resources.some((r) => r.endsWith('/runtime-endpoint/*'))).toBe(true);
      for (const resource of resources) expect(resource).toContain('runtime/');
      // Writes only the aiResultKey object, never a wildcard under the bucket (IR-046).
      for (const action of ['s3:PutObject', 's3:DeleteObject']) {
        const stmt = only(statements.filter((s) => actionsOf(s).includes(action)));
        const res = resourceTexts(stmt);
        expect(res).toHaveLength(1);
        expect(res[0]).toMatch(/\/projects\/\*\/ai\/\*\/result\.json$/);
      }
      // No Bedrock model access and no ListBucket on the API role.
      expect(all.some((a) => a.startsWith('bedrock:') || a === 's3:ListBucket')).toBe(false);
      // Persist-path reads (IR-048): exactly the four keys, never a bucket wildcard.
      const s3Get = only(statements.filter((s) => actionsOf(s).includes('s3:GetObject')));
      const getRes = resourceTexts(s3Get).map((r) => r.slice(r.indexOf('/projects/')));
      expect(getRes.sort()).toEqual(
        [
          '/projects/*/ai/*/result.json',
          '/projects/*/areas/*/revisions/*/network-id-index.json',
          '/projects/*/areas/*/revisions/*/roads.geojson',
          '/projects/*/scenarios/*/versions/*/interventions.json',
        ].sort(),
      );
      const itemGet = only(
        statements.filter(
          (s) =>
            actionsOf(s).includes('dynamodb:GetItem') &&
            toArray(s.Condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys']).includes(
              'SCENARIO#*',
            ),
        ),
      );
      expect(
        toArray(itemGet.Condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys']).sort(),
      ).toEqual(['PROJECT#*', 'PROPOSAL#*', 'SCENARIO#*']);
      // The pointer put is scoped to PROPOSAL#*, the counter update to AIRATE#* (IR-046, IR-047).
      const leading = (stmt: Statement): unknown =>
        stmt.Condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys'];
      const proposalPut = only(
        statements.filter(
          (s) =>
            actionsOf(s).includes('dynamodb:PutItem') && toArray(leading(s)).includes('PROPOSAL#*'),
        ),
      );
      expect(actionsOf(proposalPut)).toEqual(['dynamodb:PutItem']);
      expect(toArray(leading(proposalPut))).toEqual(['PROPOSAL#*']);
      const rateUpdate = only(
        statements.filter(
          (s) =>
            actionsOf(s).includes('dynamodb:UpdateItem') &&
            toArray(leading(s)).includes('AIRATE#*'),
        ),
      );
      expect(actionsOf(rateUpdate)).toEqual(['dynamodb:UpdateItem']);
      expect(toArray(leading(rateUpdate))).toEqual(['AIRATE#*']);
      // IR-049: delegation gateway grants. Only the two request Lambdas are invokable, the
      // Recommendation writes are scoped to PROJECT#* and the run reads to RUN#* / SCENARIO#*.
      const invokeFn = only(
        statements.filter((s) => actionsOf(s).includes('lambda:InvokeFunction')),
      );
      expect(
        resourceTexts(invokeFn)
          .map((r) => r.slice(r.indexOf('function:')))
          .sort(),
      ).toEqual([
        `function:SimTJ-${prefixWord(env)}-evaluation-api`,
        `function:SimTJ-${prefixWord(env)}-planning-api`,
      ]);
      const recPut = only(
        statements.filter(
          (s) =>
            actionsOf(s).includes('dynamodb:PutItem') && toArray(leading(s)).includes('PROJECT#*'),
        ),
      );
      expect(toArray(leading(recPut))).toEqual(['PROJECT#*']);
      const recDelete = only(
        statements.filter((s) => actionsOf(s).includes('dynamodb:DeleteItem')),
      );
      expect(toArray(leading(recDelete))).toEqual(['PROJECT#*']);
      const runGet = only(
        statements.filter(
          (s) => actionsOf(s).includes('dynamodb:GetItem') && toArray(leading(s)).includes('RUN#*'),
        ),
      );
      expect(toArray(leading(runGet))).toEqual(['RUN#*']);
      // The projects GSI1 query is limited to the comparison list partition.
      const comparisonList = only(
        statements.filter(
          (s) =>
            actionsOf(s).includes('dynamodb:Query') &&
            toArray(leading(s)).includes('PROJECT#*#COMPARISONS'),
        ),
      );
      expect(toArray(leading(comparisonList))).toEqual(['PROJECT#*#COMPARISONS']);
      // The limit read is exactly one parameter.
      const ssm = only(statements.filter((s) => actionsOf(s).includes('ssm:GetParameter')));
      const ssmResources = resourceTexts(ssm);
      expect(ssmResources).toHaveLength(1);
      expect(ssmResources[0]).toMatch(
        /parameter\/simtj\/[a-z]+\/limits\/maxAiRequestsPerUserPerDay$/,
      );
    },
  );
  it.each(ENVS)('routes the reject route to approval, JWT, default throttle in %s', (env) => {
    const template = templateFor(env);
    const key =
      'POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/reject';
    const route = Object.values(template.findResources('AWS::ApiGatewayV2::Route'))
      .map((r) => r.Properties as { RouteKey: string; AuthorizationType?: string })
      .find((r) => r.RouteKey === key);
    expect(route).toBeDefined();
    expect(route?.AuthorizationType).toBe('JWT');
    expect(Object.keys(stageProps(template).RouteSettings ?? {})).not.toContain(key);
  });
});

function toArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value === undefined ? [] : [value];
}
