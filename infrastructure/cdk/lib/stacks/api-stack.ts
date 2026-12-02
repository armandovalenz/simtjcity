// `lib/stacks/api-stack.ts` — the Api_Stack (`SimTJ-<Env>-Api`).
//
// The API Gateway v2 HTTP API of one Environment (Requirement 6/10; design
// "Api_Stack"). It is the single authenticated front door for every
// request/response operation: the browser SPA and the product agents reach the
// Lambda functions only through this API, and every route validates a Cognito
// JWT before it reaches an integration.
//
// This file now covers tasks 17.1 (the API skeleton), 17.2 (the
// request/response functions and their routes) and 17.3 (project deletion):
//
//  - 17.1 — the `HttpApi` `SimTJ-<Env>-Api` with CORS and a JWT authorizer set
//    as the API default, the `$default` stage with access logging and the
//    20 rps / burst 40 throttle, and the `apiBaseUrl` the SSM parameters and the
//    Web_Stack Runtime_Config read. (unchanged from 17.1)
//
//  - 17.2 — the synchronous request/response `ComponentFunction`s backing the
//    non-AI, non-project-delete routes: `project`, `membership`, `area`,
//    `version`, `artifact-access`, `zone-set`, `demand-input`, `approval`,
//    `allowlist-admin` (from `services/api/dist/<id>`) and `comparison` (from
//    `services/comparison/dist/comparison`), plus the non-routed `orphan-sweeper`
//    (from `services/api/dist/orphan-sweeper`) on a daily EventBridge schedule.
//    Each is built from `PERMISSIONS` for its `ComponentId` against this stack's
//    `ArnContext`, `nodejs24.x`, timeout ≤ 29 s, environment carrying resource
//    names / index names / parameter paths only. The routes in `lib/routes.ts`
//    whose component is one of the routed functions are wired with an
//    `HttpLambdaIntegration` under the default JWT authorizer, and the three
//    `run-*` routes reuse the Simulation_Stack's `run-create` / `run-read` /
//    `run-cancel` functions (they live on that stack, so this stack never
//    recreates them — design "Function inventory"). The two SSM `apiBaseUrl`
//    parameters `/simtj/<env>/planning/apiBaseUrl` and `/simtj/<env>/evaluation/
//    apiBaseUrl` (IS-16) are written here.
//
//  - 17.3 — project deletion (Requirement 22; design IS-12/IS-13/IS-15). Two
//    functions implement the two-phase flow:
//      * `project-delete-api` (`nodejs24.x`, `arm64`, ≤ 29 s, routed): the
//        synchronous front door on `DELETE /projects/{projectId}` and
//        `GET /projects/{projectId}/deletion`. It records the deletion request
//        and marks the project `deleting=true` (its Projects_Table transaction),
//        rejects when an active run still exists (read-only `Query` on the
//        Simulations_Table `ProjectItemsIndex`), and invokes the worker
//        (`lambda:InvokeFunction` on the worker only, IR-019). Both grants are in
//        `PERMISSIONS`; `PROJECT_DELETE_INVOKER` enforces that only this function
//        invokes the worker.
//      * `project-delete-worker` (`nodejs24.x`, `arm64`, asynchronous, NOT
//        routed): the cascade. Its timeout is `compute.projectDeleteTimeoutSeconds`
//        (up to 900 s, 22.7); it is `asyncInvoke` with the default two retries and
//        its own on-failure SQS DLQ (10.6, 22.9). It lists + deletes every
//        `projects/*` object and cascades the DynamoDB delete across both tables
//        and their indexes (its `PERMISSIONS`: `ListBucket` with `s3:prefix`
//        `projects/*`, `DeleteObject` on `projects/*`, the DynamoDB cascade; no
//        `DeleteObjectVersion`, no `Scan`). `PROJECT_DELETE_EXCLUSIVE` guarantees
//        only the worker holds the whole-project delete.
//    The `project-delete-api` resolves the worker's physical name through the
//    `ArnContext.functionName` accessor (`SimTJ-<Env>-project-delete-worker`),
//    so its `lambda:InvokeFunction` ARN resolves to the worker built here; its
//    environment carries the worker function NAME to invoke it at runtime. Both
//    functions receive `PROJECTS_TABLE`, `SIMULATIONS_TABLE`, `ARTIFACT_BUCKET`,
//    `PROJECT_ITEMS_INDEX_NAME`, `PROJECT_ITEMS_PK_ATTRIBUTE`; the worker also
//    gets the `maxProjectDeletionSeconds` limit parameter path. The two routes
//    are wired under the default JWT authorizer, and the worker is exposed as
//    `projectDeleteWorker`.
//
//  - 17.4 — the AI request flow (Requirement 10; design "Api_Stack" AI section).
//    Four `python3.12` `ComponentFunction`s (10.4): the two synchronous
//    request/response `planning-api` / `evaluation-api` (≤ 29 s, routed, from
//    `services/agents/<agent>/dist/<agent>-api`), whose environment carries the
//    matching worker function NAME to enqueue async work; and the two
//    asynchronous `planning-worker` / `evaluation-worker` (290 s per 5.15, NOT
//    routed, `asyncInvoke` with `maxRetryAttempts: 0` per A-44 and an on-failure
//    SQS DLQ, from `services/agents/<agent>/dist/<agent>-worker`). The worker's
//    `bedrock-agentcore:InvokeAgentRuntime` grant on its OWN runtime only
//    (AGENTCORE_INVOKERS, 13.9) comes from `PERMISSIONS`; the `ArnContext`
//    `agentRuntimeId` accessor now resolves to the real runtime id from
//    `props.agents`, and each worker's environment carries its runtime ARN/id.
//    The two agent-throttled `ROUTES` rows (`planning-api` / `evaluation-api`
//    POST request routes) are wired with their `HttpLambdaIntegration` AND the
//    per-route 1 rps / burst 3 throttle override (`AGENT_THROTTLE_*`); every
//    other route keeps the 20/40 stage default.
//
//  - 17.5 — the P1 `apiDomainName` custom domain (Requirement 23; design
//    "Api_Stack" custom-domain line). Gated entirely on `cfg.web.apiDomainName`:
//    when it is set, this stack creates a REGIONAL ACM certificate for the
//    Api_Domain_Name (DNS-validated in the Web_Hosted_Zone imported by
//    `webHostedZoneId`), an apigatewayv2 `DomainName` carrying that cert, an
//    `ApiMapping` from the `$default` stage to the custom domain, and — only when
//    `webHostedZoneId` is a real zone id (not `UNSET`), the same gate the SES
//    DKIM records use — the Route 53 alias `A` and `AAAA` records targeting the
//    API domain's regional endpoint (what `planDnsRecords` plans for purpose
//    `API`). The default `execute-api` endpoint is disabled only then (10.7), and
//    `apiBaseUrl` becomes `https://<apiDomainName>` so the IS-16 SSM parameters
//    and the Web_Stack Runtime_Config use the custom domain (21.23). When
//    `apiDomainName` is unset (the committed default) NONE of this is created and
//    `apiBaseUrl` stays the execute-api stage URL, so dev/demo synth is byte-stable.
//
// Routes are wired for every component whose function exists in this stack (the
// request/response set, `project-delete-api`, and now the two AI API functions)
// or is supplied by the Simulation_Stack (the `run-*` set). Task 17.6 asserts
// the complete route set once the P1 custom domain (17.5) lands.
//
// Stack checklist (tasks.md "Stack task checklist"): `SimtjStack` subclass,
// physical stack name `SimTJ-<Env>-Api` via the `p()` helper in `bin/app.ts`,
// typed construct props only. No `fromLookup`, no `tryGetContext`. The Lambda
// functions this stack adds are `ComponentFunction`s whose IAM comes only from
// `PERMISSIONS`, rendered against the stack's `ArnContext`.

import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import {
  ApiMapping,
  CfnApi,
  CfnRoute,
  CfnStage,
  CorsHttpMethod,
  DomainName,
  HttpApi,
  HttpMethod,
  HttpStage,
  LogGroupLogDestination,
} from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { AccessLogFormat } from 'aws-cdk-lib/aws-apigateway';
import { Certificate, CertificateValidation } from 'aws-cdk-lib/aws-certificatemanager';
import type { ITableV2 } from 'aws-cdk-lib/aws-dynamodb';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import * as logs from 'aws-cdk-lib/aws-logs';
import { ARecord, AaaaRecord, RecordTarget } from 'aws-cdk-lib/aws-route53';
import { ApiGatewayv2DomainProperties } from 'aws-cdk-lib/aws-route53-targets';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import { ParameterTier, StringParameter } from 'aws-cdk-lib/aws-ssm';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import type { IUserPool } from 'aws-cdk-lib/aws-cognito';
import type { Construct } from 'constructs';

import type { InfraConfig } from '../config.js';
import { ComponentFunction } from '../constructs/component-function.js';
import { importHostedZone } from '../external-references.js';
import type { ComponentId, LimitName } from '../limits.js';
import { checkPhysicalName } from '../naming.js';
import type { ArnContext, ArnResourceNames, RepoId, RoleRef } from '../permissions.js';
import {
  AGENT_THROTTLE_BURST,
  AGENT_THROTTLE_RATE,
  CORS_ALLOW_HEADERS,
  CORS_MAX_AGE_SECONDS,
  corsAllowedMethods,
  ROUTES,
  type RouteMethod,
  STAGE_THROTTLE_BURST,
  STAGE_THROTTLE_RATE,
} from '../routes.js';
import {
  GSI1_INDEX_NAME,
  MEMBER_INDEX_NAME,
  PROJECT_ITEMS_INDEX_NAME,
  PROJECT_ITEMS_PK_ATTRIBUTE,
} from '../table-schema.js';
import { SimtjStack, type SimtjStackProps, type StackName } from '../constructs/simtj-stack.js';
import type { AgentRuntimes } from './agents-stack.js';

/**
 * The `$default` stage name of an API Gateway v2 HTTP API. Using `$default`
 * mounts the API at the root of its endpoint (no stage path segment), which the
 * SPA and the agents expect.
 */
const DEFAULT_STAGE_NAME = '$default' as const;

/**
 * The access-log JSON format (design "Api_Stack", 4.1). Exactly six fields and
 * no more: the request id (the chain correlation id API Gateway assigns), the
 * matched route key, the response status, the two latency numbers and the
 * request time. It carries NO request body and NO `Authorization` header, so no
 * token or PII reaches the log (4.1; logs-are-sanitized invariant). Kept as the
 * literal `$context.*` template the design pins, so the 17.6 test can assert the
 * exact format string.
 */
const ACCESS_LOG_FORMAT =
  '{"requestId":"$context.requestId",' +
  '"routeKey":"$context.routeKey",' +
  '"status":"$context.status",' +
  '"responseLatency":"$context.responseLatency",' +
  '"integrationLatency":"$context.integrationLatency",' +
  '"requestTime":"$context.requestTime"}';

/** The request/response Lambda timeout, in seconds: the API Gateway ceiling (5.10). */
const REQUEST_TIMEOUT_SECONDS = 29;

/**
 * The `HELPER_AGENT_TIMEOUT_MS` value: how long the `helper` Lambda waits for the planning
 * runtime. The handler clamps it to 1 000 to 28 000 ms, under the 29 s route budget.
 */
const HELPER_AGENT_TIMEOUT_MS = 25_000;
/** The `comparison` timeout, in seconds (IR-014, scenario-comparison design). */
const COMPARISON_TIMEOUT_SECONDS = 15;
/** The `orphan-sweeper` timeout, in seconds (design "Function inventory", 5.9). */
const ORPHAN_SWEEPER_TIMEOUT_SECONDS = 300;

/**
 * The request/response `ComponentId`s this stack builds and routes (the non-AI,
 * non-project-delete request functions of the design "Function inventory").
 * `comparison` ships from `services/comparison`; every other one from
 * `services/api`. Declaration order follows the inventory. `orphan-sweeper` is
 * built too but is not in this list because it carries no route (it runs on a
 * daily schedule, below).
 */
const REQUEST_FUNCTION_IDS = [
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
  'helper',
  'comparison',
] as const satisfies readonly ComponentId[];

/** A request/response `ComponentId` this stack owns and routes. */
type RequestFunctionId = (typeof REQUEST_FUNCTION_IDS)[number];

/**
 * The three run routes are backed by functions that live on the
 * Simulation_Stack (design "Function inventory": `run-create`, `run-read`,
 * `run-cancel` → Stack = Simulation). This stack only attaches their route
 * integrations; it never recreates the functions.
 */
const RUN_ROUTE_COMPONENTS: ReadonlySet<ComponentId> = new Set<ComponentId>([
  'run-create',
  'run-read',
  'run-cancel',
]);

/**
 * The synchronous project-deletion front-door component (17.3). It backs
 * `DELETE /projects/{projectId}` and `GET /projects/{projectId}/deletion`, so it
 * is routed and must stay within the ≤ 29 s API Gateway budget (10.6, 22.1).
 */
const PROJECT_DELETE_API_ID = 'project-delete-api' as const satisfies ComponentId;

/**
 * The asynchronous project-deletion worker component (17.3). It carries NO
 * route; it is invoked only by `project-delete-api` (`lambda:InvokeFunction`,
 * IR-019) and cascades the S3 + DynamoDB delete. Its timeout is
 * `compute.projectDeleteTimeoutSeconds` (up to 900 s, 22.7).
 */
const PROJECT_DELETE_WORKER_ID = 'project-delete-worker' as const satisfies ComponentId;

/**
 * The default asynchronous-invocation retry budget for the delete worker
 * (design IS-13: "default 2 retries", 22.9). The on-failure SQS DLQ catches an
 * invocation that still fails after the retries, and the Observability_Stack
 * alarms on a message landing there.
 */
const PROJECT_DELETE_WORKER_RETRIES = 2 as const;

/**
 * The two synchronous AI request/response components (17.4). Each is a
 * `python3.12` (10.4) route function on the two AI POST/GET routes and must stay
 * within the ≤ 29 s API Gateway budget (5.10). It accepts a request, records it
 * and enqueues the asynchronous worker; its environment carries the worker
 * function NAME to invoke it (`lambda:InvokeFunction` grant from `PERMISSIONS`).
 */
const AI_API_IDS = ['planning-api', 'evaluation-api'] as const satisfies readonly ComponentId[];

/**
 * The two asynchronous AI worker components (17.4). Each is a `python3.12`
 * (10.4) NOT-routed function that invokes its own AgentCore runtime
 * (`bedrock-agentcore:InvokeAgentRuntime` on its OWN runtime only, 13.9,
 * AGENTCORE_INVOKERS). Timeout is 290 s (5.15); `asyncInvoke` with
 * `maxRetryAttempts: 0` (A-44) and an on-failure SQS DLQ.
 */
const AI_WORKER_IDS = [
  'planning-worker',
  'evaluation-worker',
] as const satisfies readonly ComponentId[];

/** An AI request/response `ComponentId`. */
type AiApiId = (typeof AI_API_IDS)[number];
/** An AI worker `ComponentId`. */
type AiWorkerId = (typeof AI_WORKER_IDS)[number];

/** The agent one AI component belongs to (`planning-api` → `planning`). */
function agentOf(id: AiApiId | AiWorkerId): 'planning' | 'evaluation' {
  return id.startsWith('planning') ? 'planning' : 'evaluation';
}

/**
 * The AI_Worker_Function timeout, in seconds (5.15): long enough for an
 * AgentCore `InvokeAgentRuntime` round trip, well beyond the ≤ 29 s route
 * budget — which is why the worker is NOT routed (the route guard exempts it,
 * A-44).
 */
const AI_WORKER_TIMEOUT_SECONDS = 290;

/**
 * The AI_Worker_Functions' asynchronous retry budget: zero (A-44, design
 * "Function inventory"). An AgentCore invocation is expensive and its request is
 * recorded before it runs, so a failed invocation goes straight to the
 * on-failure DLQ rather than being retried.
 */
const AI_WORKER_RETRIES = 0 as const;

/** Every AI component id this stack builds (the two APIs and the two workers). */
type AiFunctionId = AiApiId | AiWorkerId;
/**
 * The Lambda handler of each AI function: `<python module path>.<function>`.
 * The AI zips hold packages (`simtj_planning_agent/...`), not a root `index.py`,
 * so `index.handler` fails with `Runtime.ImportModuleError`.
 *
 * Source of truth: `HANDLERS` in `services/agents/planning/build.py` and
 * `COMPONENTS` in `services/agents/evaluation/build.py`. `api-stack.test.ts`
 * parses both files and fails if this map drifts from them.
 */
export const AI_HANDLERS: Readonly<Record<AiFunctionId, string>> = {
  'planning-api': 'simtj_planning_agent.api.handler.lambda_handler',
  'planning-worker': 'simtj_planning_agent.worker.handler.lambda_handler',
  'evaluation-api': 'simtj_evaluation_agent.api.handler.lambda_handler',
  'evaluation-worker': 'simtj_evaluation_agent.worker.handler.lambda_handler',
};

/**
 * Props for the Api_Stack.
 *
 * Task 17.1 needs only the Auth refs (the user pool for the JWT issuer and
 * `acceptedClientIds` for the audience). Task 17.2 adds the typed resource refs
 * its request/response functions read — the Storage bucket, the two Metadata
 * tables, the Auth user pool (membership resolves Cognito users against it) —
 * and the three Simulation run functions whose routes this stack wires. Task
 * 17.4 adds the Agents runtimes ref (`agents`), against which the
 * AI_Worker_Functions' `bedrock-agentcore:InvokeAgentRuntime` grants resolve
 * (13.9) and whose runtime ARN/id each worker's environment carries.
 */
export interface ApiStackProps extends SimtjStackProps {
  /**
   * The Cognito user pool whose issuer URL is the JWT authorizer issuer
   * (`https://cognito-idp.<region>.amazonaws.com/<userPoolId>`, 10.1). The
   * `membership` function also reads it (read-only Cognito lookups, IS-14).
   */
  readonly userPool: IUserPool;
  /**
   * The app client IDs accepted as the JWT audience: the Public_Client in every
   * Environment, plus the E2E_Client in `dev` only (14.42). Passed from
   * `auth.acceptedClientIds`.
   */
  readonly acceptedClientIds: readonly string[];
  /**
   * The Artifact_Bucket (Storage_Stack). The request functions read/write bulk
   * artifacts under it; the function environment carries its name only.
   */
  readonly artifactBucket: IBucket;
  /** The Projects_Table (Metadata_Stack). */
  readonly projectsTable: ITableV2;
  /** The Simulations_Table (Metadata_Stack). */
  readonly simulationsTable: ITableV2;
  /**
   * The Simulation_Stack run functions backing the `run-*` routes (design
   * "Function inventory"). This stack wires their route integrations; the
   * functions, their roles and their environments are owned by the
   * Simulation_Stack. `run-create` is reserved for a future `POST /runs` route
   * (it is in `ROUTES`); `run-read` and `run-cancel` back the read/cancel routes.
   */
  readonly runFunctions: {
    readonly runCreate: IFunction;
    readonly runRead: IFunction;
    readonly runCancel: IFunction;
  };
  /**
   * The NetworkPrep and DemandBuild state-machine ARNs (Simulation_Stack). `area`
   * and `demand-input` start these machines and read the ARN from
   * `NETWORK_PREP_STATE_MACHINE_ARN` / `DEMAND_BUILD_STATE_MACHINE_ARN`
   * (`services/api/src/runtime/deps.ts`); the matching `states:StartExecution`
   * grants come from `PERMISSIONS` (IR-009, IR-007).
   */
  readonly jobStateMachineArns: {
    readonly networkPrep: string;
    readonly demandBuild: string;
  };
  /**
   * The two AgentCore runtimes (Agents_Stack `runtimes`, 17.4). Each
   * AI_Worker_Function gets `bedrock-agentcore:InvokeAgentRuntime` on exactly
   * its own runtime (and endpoints) — the `ArnContext.agentRuntimeId` accessor
   * resolves to `agents[agent].id`, so the grant targets this Environment's
   * runtime and the worker's environment carries the runtime ARN/id (13.9).
   */
  readonly agents: AgentRuntimes;
}

/**
 * The API Gateway v2 HTTP API plane of one Environment (Requirement 6/10).
 * Exposes the typed references later parts and dependent stacks need: the
 * `HttpApi`, its JWT authorizer, the `$default` stage, the access-log group, the
 * request/response `ComponentFunction`s and the API base URL the SSM
 * `apiBaseUrl` parameters (IS-16) and the Web_Stack Runtime_Config read.
 */
export class ApiStack extends SimtjStack {
  /** The HTTP API `SimTJ-<Env>-Api`. */
  readonly httpApi: HttpApi;

  /**
   * The JWT authorizer validating Cognito tokens, set as the API default
   * authorizer so every route inherits it (10.1, 10.2). Exposed so the route
   * tests can confirm the default binding.
   */
  readonly authorizer: HttpJwtAuthorizer;

  /** The `$default` stage, auto-deploy, with throttle and access logging. */
  readonly defaultStage: HttpStage;

  /** The dedicated CloudWatch access-log group `/aws/apigateway/SimTJ-<Env>-Api`. */
  readonly accessLogGroup: logs.LogGroup;

  /**
   * The request/response functions this stack owns, keyed by component id, plus
   * `orphan-sweeper` and the two project-deletion functions (17.3). The
   * Observability_Stack reads the flat `functions` list.
   */
  readonly functionsById: Readonly<
    Record<
      | RequestFunctionId
      | 'orphan-sweeper'
      | 'project-delete-api'
      | 'project-delete-worker'
      | AiFunctionId,
      ComponentFunction
    >
  >;

  /** Every `ComponentFunction` this stack owns, as a flat list (Observability). */
  readonly functions: readonly ComponentFunction[];

  /**
   * The asynchronous project-deletion worker (17.3), exposed so the
   * Observability_Stack can alarm on its on-failure queue (22.9) and so a test
   * can assert its timeout and unrouted, async shape. It is invoked only by
   * `project-delete-api` (`lambda:InvokeFunction`, IR-019); the worker's own
   * `PERMISSIONS` carry the S3 + DynamoDB cascade grants.
   */
  readonly projectDeleteWorker: ComponentFunction;

  /**
   * The API base URL the Agents runtimes read from SSM (`/simtj/<env>/<agent>/
   * apiBaseUrl`, IS-16) and the Web_Stack feeds into the Runtime_Config
   * `apiBaseUrl` field (21.16, 21.23). It is the default execute-api endpoint URL
   * of the `$default` stage, except that when the P1 `apiDomainName` custom
   * domain is set (17.5) it is `https://<apiDomainName>`. Finalized in the
   * constructor before the SSM parameters are written.
   */
  readonly apiBaseUrl: string;

  constructor(scope: Construct, name: string, props: ApiStackProps) {
    // `bin/app.ts` passes `p('Api')` = `SimTJ-<Env>-Api`; `SimtjStack` sets it as
    // the stack name and asserts the `SimTJ-` prefix type.
    super(scope, name as StackName, props);
    const { config } = props;
    const { env } = config;

    // The physical HTTP API name `SimTJ-<Env>-Api`, prefix-checked (8.5). The
    // design names the API `SimTJ-<Env>-Api`; it is the mixedCase kind.
    const apiName = checkPhysicalName('mixedCase', `${config.envPrefix}Api`, env);

    // 1. JWT authorizer -------------------------------------------------------
    //
    // `HttpJwtAuthorizer` whose issuer is the Cognito user pool issuer URL and
    // whose audience is `acceptedClientIds` (10.1, 14.42). The issuer host is
    // assembled from the resolved region and the user pool id; both are tokens
    // at synth, so no region or pool-id literal lives in this source. The
    // identity source is the default `$request.header.Authorization` — the
    // bearer token the SPA and agents send. This authorizer is passed as the API
    // default below, so every route inherits it (10.2).
    const region = this.region;
    const jwtIssuer = `https://cognito-idp.${region}.amazonaws.com/${props.userPool.userPoolId}`;
    this.authorizer = new HttpJwtAuthorizer('JwtAuthorizer', jwtIssuer, {
      authorizerName: checkPhysicalName('mixedCase', `${config.envPrefix}ApiJwt`, env),
      jwtAudience: [...props.acceptedClientIds],
    });

    // 2. HTTP API with CORS and the default authorizer ------------------------
    //
    // CORS: `allowOrigins` is exactly `config.web.origins` (the validated
    // allow-list, 10.3); `allowMethods` is the union of the route-table methods
    // (design "CORS"); `allowHeaders` is the four allowed headers; `maxAge` is
    // 600 s. `allowCredentials` stays off: the API uses a bearer token in the
    // `Authorization` header, not cookies.
    //
    // `createDefaultStage: false` so the stage is created explicitly below with
    // the access-log settings and throttle the design requires; the API itself
    // carries only the authorizer and CORS.
    this.httpApi = new HttpApi(this, 'HttpApi', {
      apiName,
      createDefaultStage: false,
      defaultAuthorizer: this.authorizer,
      corsPreflight: {
        allowOrigins: [...config.web.origins],
        allowMethods: toCorsMethods(corsAllowedMethods()),
        allowHeaders: [...CORS_ALLOW_HEADERS],
        maxAge: Duration.seconds(CORS_MAX_AGE_SECONDS),
      },
    });

    // 3. Access-log group -----------------------------------------------------
    //
    // A dedicated CloudWatch log group `/aws/apigateway/SimTJ-<Env>-Api` with
    // this Environment's retention (30 d dev / 90 d demo, 5.12). The stage writes
    // the six-field JSON access log here (4.1).
    this.accessLogGroup = new logs.LogGroup(this, 'AccessLogGroup', {
      logGroupName: `/aws/apigateway/${apiName}`,
      removalPolicy:
        config.removal.stateful === 'RETAIN' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      retention:
        config.observability.retentionDays === 90
          ? logs.RetentionDays.THREE_MONTHS
          : logs.RetentionDays.ONE_MONTH,
    });

    // 4. `$default` stage -----------------------------------------------------
    //
    // Auto-deploy so route changes go live without a manual deployment; the
    // default throttle is 20 rps / burst 40 (5.11); detailed metrics on; access
    // logging writes the six-field JSON format (4.1). The 1 rps / burst 3
    // agent-route throttle (5.11) is a per-route override task 17.4 applies to
    // the two product-agent request routes; the stage default here is the 20/40
    // ceiling for every other route.
    this.defaultStage = new HttpStage(this, 'DefaultStage', {
      httpApi: this.httpApi,
      stageName: DEFAULT_STAGE_NAME,
      autoDeploy: true,
      throttle: { rateLimit: STAGE_THROTTLE_RATE, burstLimit: STAGE_THROTTLE_BURST },
      detailedMetricsEnabled: true,
      accessLogSettings: {
        destination: new LogGroupLogDestination(this.accessLogGroup),
        format: AccessLogFormat.custom(ACCESS_LOG_FORMAT),
      },
    });

    // 5. API base URL (provisional) -------------------------------------------
    //
    // The `$default` stage URL (the default execute-api endpoint). `HttpStage.url`
    // returns the stage endpoint URL as a token. This is the final value unless
    // the P1 custom domain is set, in which case section 9b overrides it with
    // `https://<apiDomainName>`. The one assignment to `this.apiBaseUrl` happens
    // in 9b (after the custom-domain block) so the readonly field is written once
    // and the SSM parameters (section 10) read the finalized value.
    // `apiEndpoint` has no trailing slash, unlike `HttpStage.url`; the web
    // RuntimeConfigSchema rejects a trailing slash and a CSP source with a path
    // matches only that exact path.
    const defaultStageUrl = this.httpApi.apiEndpoint;

    // 6. The shared ArnContext ------------------------------------------------
    //
    // One Environment-scoped context, built from the real constructed resources,
    // rendered for every request function role. `ownLogGroupArn` is overridden
    // per function by `ComponentFunction`. Only the accessors a request function
    // actually uses return a real value; the compute-plane accessors (ECS, ECR,
    // state machines, agent runtimes) are not reached by any request function's
    // `PERMISSIONS` and throw if one ever is (a forbidden grant would surface at
    // synth, not as a silently malformed ARN).
    const arnContext = this.buildArnContext(config, props);

    // 7. Request/response functions -------------------------------------------
    //
    // One `ComponentFunction` per routed request component, plus `orphan-sweeper`.
    // Each is `nodejs24.x`, `arm64`, ≤ 29 s, built from `PERMISSIONS` for its
    // `ComponentId` against the shared `ArnContext`, with `hasRouteIntegration`
    // set so the construct's ≤ 29 s route guard is active.
    const byId: Partial<
      Record<
        | RequestFunctionId
        | 'orphan-sweeper'
        | 'project-delete-api'
        | 'project-delete-worker'
        | AiFunctionId,
        ComponentFunction
      >
    > = {};

    for (const id of REQUEST_FUNCTION_IDS) {
      byId[id] = new ComponentFunction(this, functionConstructId(id), {
        config,
        arnContext,
        componentId: id,
        codeDir: this.codeDir(id),
        // `comparison` is built by tsc/esbuild from `services/comparison`
        // (`handler.ts` exports `handler`), with a 15 s budget (IR-014).
        handler: id === 'comparison' ? 'handler.handler' : 'index.handler',
        runtime: 'nodejs24.x',
        timeoutSeconds: id === 'comparison' ? COMPARISON_TIMEOUT_SECONDS : REQUEST_TIMEOUT_SECONDS,
        environment: this.functionEnvironment(id, props),
        hasRouteIntegration: true,
      });
    }

    // `orphan-sweeper` — not routed. A `ComponentFunction` with a 300 s timeout
    // (design "Function inventory", 5.9) invoked by a daily EventBridge rule.
    const orphanSweeper = new ComponentFunction(this, functionConstructId('orphan-sweeper'), {
      config,
      arnContext,
      componentId: 'orphan-sweeper',
      codeDir: this.codeDir('orphan-sweeper'),
      handler: 'index.handler',
      runtime: 'nodejs24.x',
      timeoutSeconds: ORPHAN_SWEEPER_TIMEOUT_SECONDS,
      environment: this.functionEnvironment('orphan-sweeper', props),
    });
    byId['orphan-sweeper'] = orphanSweeper;

    // 7b. Project deletion (17.3) ---------------------------------------------
    //
    // The two-phase delete flow (Requirement 22; design IS-12/IS-13/IS-15). The
    // worker is built FIRST so its physical name exists for the API function's
    // `lambda:InvokeFunction` ARN and for the env var the API function invokes
    // it with — though in practice the IAM ARN resolves by name through the
    // shared `ArnContext.functionName` (`SimTJ-<Env>-project-delete-worker`),
    // the same physical name the worker's `ComponentFunction` builds.
    //
    // `project-delete-worker`: asynchronous, NOT routed. Timeout is
    // `compute.projectDeleteTimeoutSeconds` (up to 900 s, 22.7); `asyncInvoke`
    // with the default two retries (IS-13) creates the `EventInvokeConfig` and
    // the own on-failure SQS DLQ (SSE, TLS-only, 14-day retention — 10.6, 22.9).
    // It receives both table names, the bucket name, the project-items index
    // name and PK attribute, and the `maxProjectDeletionSeconds` limit path.
    const projectDeleteWorker = new ComponentFunction(
      this,
      functionConstructId(PROJECT_DELETE_WORKER_ID),
      {
        config,
        arnContext,
        componentId: PROJECT_DELETE_WORKER_ID,
        codeDir: this.codeDir(PROJECT_DELETE_WORKER_ID),
        handler: 'index.handler',
        runtime: 'nodejs24.x',
        timeoutSeconds: config.compute.projectDeleteTimeoutSeconds,
        environment: this.projectDeleteEnvironment(PROJECT_DELETE_WORKER_ID, props),
        asyncInvoke: { maxRetryAttempts: PROJECT_DELETE_WORKER_RETRIES },
      },
    );
    byId[PROJECT_DELETE_WORKER_ID] = projectDeleteWorker;
    this.projectDeleteWorker = projectDeleteWorker;

    // `project-delete-api`: synchronous, routed on `DELETE /projects/{projectId}`
    // and `GET /projects/{projectId}/deletion`. ≤ 29 s route function
    // (`hasRouteIntegration: true` arms the guard). Its env carries the worker
    // function NAME so it can invoke it; the `lambda:InvokeFunction` grant on the
    // worker comes from `PERMISSIONS` (IR-019) and resolves through the same
    // name-built ARN.
    const projectDeleteApi = new ComponentFunction(
      this,
      functionConstructId(PROJECT_DELETE_API_ID),
      {
        config,
        arnContext,
        componentId: PROJECT_DELETE_API_ID,
        codeDir: this.codeDir(PROJECT_DELETE_API_ID),
        handler: 'index.handler',
        runtime: 'nodejs24.x',
        timeoutSeconds: REQUEST_TIMEOUT_SECONDS,
        environment: this.projectDeleteEnvironment(PROJECT_DELETE_API_ID, props),
        hasRouteIntegration: true,
      },
    );
    byId[PROJECT_DELETE_API_ID] = projectDeleteApi;

    // 7c. AI request flow (17.4) ----------------------------------------------
    //
    // The two synchronous AI API functions and the two asynchronous AI workers
    // (Requirement 10; design "Api_Stack" AI section, "Function inventory").
    // Every one is `python3.12` — the four AI component IDs are exactly the ones
    // `ComponentFunction` REQUIRES Python for (10.4); passing `nodejs24.x` would
    // throw. Each is built from `PERMISSIONS` against the shared `ArnContext`,
    // whose `agentRuntimeId` accessor now resolves to the real runtime id from
    // `props.agents`, so the worker's `bedrock-agentcore:InvokeAgentRuntime`
    // grant scopes to its own runtime (13.9, AGENTCORE_INVOKERS).
    //
    // Workers FIRST so their physical names exist for the API functions' env.
    //   `planning-worker` / `evaluation-worker`: asynchronous, NOT routed, 290 s
    //   timeout (5.15); `asyncInvoke` with `maxRetryAttempts: 0` (A-44) creates
    //   the `EventInvokeConfig` and the own on-failure SQS DLQ (SSE, TLS-only,
    //   14-day retention). The env carries the worker's runtime ARN/id.
    for (const id of AI_WORKER_IDS) {
      byId[id] = new ComponentFunction(this, functionConstructId(id), {
        config,
        arnContext,
        componentId: id,
        codeDir: this.codeDir(id),
        handler: AI_HANDLERS[id],
        runtime: 'python3.12',
        timeoutSeconds: AI_WORKER_TIMEOUT_SECONDS,
        environment: this.aiFunctionEnvironment(id, props),
        asyncInvoke: { maxRetryAttempts: AI_WORKER_RETRIES },
      });
    }

    //   `planning-api` / `evaluation-api`: synchronous, routed, ≤ 29 s route
    //   functions (`hasRouteIntegration: true` arms the guard). The env carries
    //   the matching worker function NAME to enqueue async work; the
    //   `lambda:InvokeFunction` grant on the worker comes from `PERMISSIONS`.
    for (const id of AI_API_IDS) {
      byId[id] = new ComponentFunction(this, functionConstructId(id), {
        config,
        arnContext,
        componentId: id,
        codeDir: this.codeDir(id),
        handler: AI_HANDLERS[id],
        runtime: 'python3.12',
        timeoutSeconds: REQUEST_TIMEOUT_SECONDS,
        environment: this.aiFunctionEnvironment(id, props),
        hasRouteIntegration: true,
      });
    }

    this.functionsById = byId as Record<
      | RequestFunctionId
      | 'orphan-sweeper'
      | 'project-delete-api'
      | 'project-delete-worker'
      | AiFunctionId,
      ComponentFunction
    >;
    const ownedIds: readonly (
      | RequestFunctionId
      | 'orphan-sweeper'
      | 'project-delete-api'
      | 'project-delete-worker'
      | AiFunctionId
    )[] = [
      ...REQUEST_FUNCTION_IDS,
      'orphan-sweeper',
      PROJECT_DELETE_WORKER_ID,
      PROJECT_DELETE_API_ID,
      ...AI_WORKER_IDS,
      ...AI_API_IDS,
    ];
    this.functions = ownedIds.map((id) => this.functionsById[id]);

    // 8. Route integrations ---------------------------------------------------
    //
    // Wire every `ROUTES` row whose component this stack can back: a request
    // function built above (now including the two AI API functions and
    // `project-delete-api`), or a Simulation_Stack `run-*` function supplied as a
    // prop. Each integration inherits the API default JWT authorizer (10.2). The
    // two `agentThrottle` rows (the `planning-api` / `evaluation-api` POST request
    // routes) additionally get the 1 rps / burst 3 per-route throttle override on
    // the `$default` stage; every other route keeps the 20/40 stage default.
    this.wireRoutes(props);

    // 9. Daily orphan-sweep schedule -----------------------------------------
    //
    // `rate(1 day)` EventBridge rule → `orphan-sweeper` (design "Function
    // inventory"), with an SSE, TLS-only dead-letter queue for events the target
    // could not accept.
    const sweepDlq = new Queue(this, 'OrphanSweeperDlq', {
      queueName: checkPhysicalName('mixedCase', `${config.envPrefix}OrphanSweeperDlq`, env),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      retentionPeriod: Duration.days(14),
    });
    new Rule(this, 'OrphanSweeperSchedule', {
      ruleName: checkPhysicalName('mixedCase', `${config.envPrefix}OrphanSweep`, env),
      description: 'Invoke orphan-sweeper once a day to reclaim orphaned artifacts (IR-011).',
      schedule: Schedule.rate(Duration.days(1)),
      targets: [new LambdaFunction(orphanSweeper.fn, { deadLetterQueue: sweepDlq })],
    });

    // 9b. P1 custom domain (17.5) ---------------------------------------------
    //
    // Gated entirely on `cfg.web.apiDomainName` (Requirement 23; design
    // "Api_Stack" custom-domain line). When it is unset — the committed default —
    // this block creates nothing and `apiBaseUrl` stays the execute-api stage
    // URL, so dev/demo synth is byte-stable. When it is set:
    //
    //   - a REGIONAL ACM certificate for the Api_Domain_Name, DNS-validated in
    //     the Web_Hosted_Zone (the cert lives in the resolved deploy region, 23 —
    //     distinct from the CloudFront `us-east-1` cert the Web_Cert_Stack owns);
    //   - an apigatewayv2 `DomainName` (regional endpoint) carrying that cert;
    //   - an `ApiMapping` from the `$default` stage to the custom domain (root
    //     mapping, no base path) so requests to `https://<apiDomainName>/…` reach
    //     the same routes as the execute-api endpoint;
    //   - the default `execute-api` endpoint disabled (10.7) so the custom domain
    //     is the only front door;
    //   - the Route 53 alias `A` and `AAAA` records for the Api_Domain_Name
    //     targeting the API domain's regional endpoint — what `planDnsRecords`
    //     plans for purpose `API` — but only when `webHostedZoneId` is a real zone
    //     id (not `UNSET`), the same gate the SES DKIM records use. With an UNSET
    //     zone id the DomainName and mapping are still created (so the custom
    //     host name works once DNS is pointed at it out-of-band), but no record is
    //     written into a zone this app cannot address.
    //
    // `apiBaseUrl` becomes `https://<apiDomainName>` so the IS-16 SSM parameters
    // (section 10) and the Web_Stack Runtime_Config use the custom domain (21.23).
    const apiDomainName = config.web.apiDomainName;
    if (apiDomainName !== undefined) {
      // The shared `forkork.com` zone, imported by ID without a lookup
      // (mechanism 4). It is referenced for the certificate's DNS validation and,
      // when the zone id is real, for the alias records below.
      const zone = importHostedZone(this, 'WebHostedZone', {
        hostedZoneId: config.web.hostedZoneId,
        zoneName: config.web.hostedZoneName,
      });

      // A REGIONAL ACM certificate for the Api_Domain_Name, validated by DNS in
      // the Web_Hosted_Zone (Requirement 23). It is issued in the resolved deploy
      // region (this stack's region), not `us-east-1`.
      const certificate = new Certificate(this, 'ApiCertificate', {
        domainName: apiDomainName,
        validation: CertificateValidation.fromDns(zone),
      });

      // The apigatewayv2 custom domain (regional endpoint by default) carrying
      // the regional certificate.
      const domainName = new DomainName(this, 'ApiDomain', {
        domainName: apiDomainName,
        certificate,
      });

      // Map the `$default` stage to the custom domain at the root path, so the
      // custom host name serves exactly the same routes as the execute-api stage.
      new ApiMapping(this, 'ApiMapping', {
        api: this.httpApi,
        domainName,
        stage: this.defaultStage,
      });

      // Disable the default `execute-api` endpoint ONLY now that a custom domain
      // exists (10.7). The `HttpApi` L2 does not surface this flag, so it is set
      // on the underlying `CfnApi`.
      const cfnApi = this.httpApi.node.defaultChild as CfnApi;
      cfnApi.disableExecuteApiEndpoint = true;

      // Route 53 alias records for the Api_Domain_Name targeting the API domain's
      // regional endpoint, matching `planDnsRecords` (purpose `API`). Gated on a
      // real zone id — the same gate the SES DKIM records use — so no record is
      // written when the zone cannot be addressed (`webHostedZoneId === 'UNSET'`).
      if (config.web.hostedZoneId !== 'UNSET') {
        const aliasTarget = RecordTarget.fromAlias(
          new ApiGatewayv2DomainProperties(
            domainName.regionalDomainName,
            domainName.regionalHostedZoneId,
          ),
        );
        new ARecord(this, 'ApiAliasA', {
          zone,
          recordName: apiDomainName,
          target: aliasTarget,
        });
        new AaaaRecord(this, 'ApiAliasAaaa', {
          zone,
          recordName: apiDomainName,
          target: aliasTarget,
        });
      }

      // The custom domain is the API base URL the SSM parameters and the
      // Runtime_Config read (21.23).
      this.apiBaseUrl = `https://${apiDomainName}`;
    } else {
      // No custom domain: the execute-api stage URL is the final base URL.
      this.apiBaseUrl = defaultStageUrl;
    }

    // 10. IS-16 SSM apiBaseUrl parameters -------------------------------------
    //
    // `/simtj/<env>/planning/apiBaseUrl` and `/simtj/<env>/evaluation/apiBaseUrl`,
    // String, value `apiBaseUrl` (IS-16). Each product-agent runtime reads only
    // its own parameter by name (its scoped `ssm:GetParameter` grant), so the
    // Agents_Stack takes no Api_Stack reference and no stack cycle appears. These
    // are NOT Limits_Parameters and no route writes them (5.14).
    for (const agent of ['planning', 'evaluation'] as const) {
      new StringParameter(this, `ApiBaseUrl-${agent}`, {
        parameterName: `/simtj/${env}/${agent}/apiBaseUrl`,
        stringValue: this.apiBaseUrl,
        tier: ParameterTier.STANDARD,
        description: `API base URL for the ${agent} product-agent runtime (${env}, IS-16).`,
      });
    }
  }

  /**
   * Wire the `ROUTES` whose component this stack can back. The routed request
   * functions come from `functionsById`; the three `run-*` routes reuse the
   * Simulation_Stack functions passed in props; the two project-deletion routes
   * use `project-delete-api` (17.3). The AI components are skipped and attached
   * by task 17.4. One `addRoutes` call per `ROUTES` row applies its method(s) on
   * its path with a dedicated `HttpLambdaIntegration`; the API default authorizer
   * is inherited (10.2).
   */
  private wireRoutes(props: ApiStackProps): void {
    // The `<method> <path>` route keys of the `agentThrottle` rows, collected so
    // the per-route 1 rps / burst 3 override is applied to exactly those routes
    // on the `$default` stage (below), leaving every other route on the 20/40
    // stage default.
    const agentRouteKeys: string[] = [];

    for (const route of ROUTES) {
      const handler = this.routeHandler(route.component, props);
      if (handler === undefined) continue; // left to 17.5 (custom domain only).

      const integrationId = `Integration-${route.component}-${routeSlug(route.path)}`;
      this.httpApi.addRoutes({
        path: route.path,
        methods: route.methods.map(toHttpMethod),
        integration: new HttpLambdaIntegration(integrationId, handler, {
          // The integration's own timeout matches the request budget; the
          // function's own timeout is the ≤ 29 s route guard (5.10).
          timeout: Duration.seconds(REQUEST_TIMEOUT_SECONDS),
        }),
      });

      if (route.agentThrottle === true) {
        for (const method of route.methods) {
          agentRouteKeys.push(`${method} ${route.path}`);
        }
      }
    }

    this.applyAgentThrottleOverrides(agentRouteKeys);
  }

  /**
   * Apply the per-route 1 rps / burst 3 throttle override (AGENT_THROTTLE_*,
   * 5.11) to exactly the agent-throttled route keys. API Gateway v2 expresses
   * per-route throttling as `RouteSettings` entries on the stage, keyed by the
   * `<method> <path>` route key; the `HttpStage` L2 does not surface them, so the
   * override is written onto the underlying `CfnStage.routeSettings`. The stage's
   * `DefaultRouteSettings` (the 20/40 ceiling) stays untouched, so only these two
   * routes are capped at 1/3 and every other route keeps the default (5.11).
   */
  private applyAgentThrottleOverrides(routeKeys: readonly string[]): void {
    if (routeKeys.length === 0) return;
    const cfnStage = this.defaultStage.node.defaultChild as CfnStage;
    // CloudFormation validates every `RouteSettings` key against an existing
    // Route when it creates the stage, but the stage references routes only by
    // key string, so no implicit dependency exists. Derive an explicit one on
    // every Route of this HttpApi (derived from the construct tree, so a route
    // added later is covered without a hand list).
    for (const child of this.httpApi.node.findAll()) {
      if (child instanceof CfnRoute) cfnStage.addResourceDependency(child);
    }
    // `RouteSettings` is a CloudFormation map keyed by the `<method> <path>`
    // route key; its value object uses the CloudFormation-cased property names
    // (`ThrottlingRateLimit` / `ThrottlingBurstLimit`). CDK does not rename the
    // inner keys of a free-form map, so a property override writes the CFN shape
    // directly, one entry per agent route key. The stage's `DefaultRouteSettings`
    // (20/40) is left untouched, so only these routes are capped at 1/3 (5.11).
    for (const key of routeKeys) {
      cfnStage.addPropertyOverride(`RouteSettings.${key}`, {
        ThrottlingRateLimit: AGENT_THROTTLE_RATE,
        ThrottlingBurstLimit: AGENT_THROTTLE_BURST,
      });
    }
  }

  /**
   * The Lambda backing one route component, or `undefined` when no function in
   * this stack backs it. The request functions come from `functionsById`; the
   * three `run-*` components come from the Simulation_Stack props;
   * `project-delete-api` (17.3) and the two AI API components (17.4) come from
   * `functionsById`. Every routed component now resolves to a handler.
   */
  private routeHandler(component: ComponentId, props: ApiStackProps): IFunction | undefined {
    if ((REQUEST_FUNCTION_IDS as readonly ComponentId[]).includes(component)) {
      return this.functionsById[component as RequestFunctionId].fn;
    }
    if (RUN_ROUTE_COMPONENTS.has(component)) {
      if (component === 'run-create') return props.runFunctions.runCreate;
      if (component === 'run-read') return props.runFunctions.runRead;
      return props.runFunctions.runCancel;
    }
    // Project deletion (17.3): the `DELETE /projects/{projectId}` and
    // `GET …/deletion` routes are backed by `project-delete-api`, built above.
    if (component === PROJECT_DELETE_API_ID) {
      return this.functionsById[PROJECT_DELETE_API_ID].fn;
    }
    // AI request flow (17.4): the two AI API functions back their POST/GET routes.
    if ((AI_API_IDS as readonly ComponentId[]).includes(component)) {
      return this.functionsById[component as AiApiId].fn;
    }
    return undefined;
  }

  /**
   * The environment for one request function: resource NAMES, index names and
   * parameter paths only, never a secret (10.5). Every request function reads
   * the Projects_Table; the ones whose `PERMISSIONS` touch the Simulations_Table,
   * the bucket, an index, the user pool or a state machine also receive those
   * names. The `comparison` function additionally carries `PROJECT_ITEMS_PK_ATTRIBUTE`
   * (3.18, design "Function inventory").
   */
  private functionEnvironment(
    id: RequestFunctionId | 'orphan-sweeper',
    props: ApiStackProps,
  ): Record<string, string> {
    const env: Record<string, string> = {
      PROJECTS_TABLE: props.projectsTable.tableName,
    };

    // Functions that read or write the Simulations_Table.
    if (id === 'comparison' || id === 'orphan-sweeper') {
      env['SIMULATIONS_TABLE'] = props.simulationsTable.tableName;
    }

    // Every `services/api` function builds its `AwsDb` adapter from both table
    // names and the project-items index name (`runtime/deps.ts`), whether or not
    // its own grants touch the Simulations_Table, so the names are always set.
    if (id !== 'comparison') {
      env['SIMULATIONS_TABLE'] = props.simulationsTable.tableName;
      env['PROJECT_ITEMS_INDEX_NAME'] = PROJECT_ITEMS_INDEX_NAME;
    }

    // Functions that read or write bulk artifacts get the bucket name.
    if (
      id === 'area' ||
      id === 'version' ||
      id === 'artifact-access' ||
      id === 'zone-set' ||
      id === 'demand-input' ||
      id === 'default-demand' ||
      id === 'approval' ||
      id === 'helper' ||
      id === 'comparison' ||
      id === 'orphan-sweeper'
    ) {
      env['ARTIFACT_BUCKET'] = props.artifactBucket.bucketName;
    }
    // The transit catalog version is deployment config, never hardcoded in the
    // handler (DC-34, IR-024). Absent for an environment with no published catalog.
    if (id === 'artifact-access' && this.config.transitCatalogVersion !== undefined) {
      env['TRANSIT_CATALOG_VERSION'] = this.config.transitCatalogVersion;
    }
    // The comparison service reads `ARTIFACTS_BUCKET` (`buildPortsFromEnv`).
    if (id === 'comparison') {
      env['ARTIFACTS_BUCKET'] = props.artifactBucket.bucketName;
    }

    // `membership` and `allowlist-admin` resolve Cognito users, so they need the
    // user pool id. `project` is wired through the same `createProjectComponentDeps`,
    // which requires `USER_POOL_ID` at construction even though `project` never calls
    // Cognito (its role holds no `cognito-idp` action). Without it every `project`
    // invoke fails with "missing environment variable USER_POOL_ID" (HTTP 500).
    // `membership` also queries the MemberIndex.
    if (id === 'membership' || id === 'allowlist-admin' || id === 'project') {
      env['USER_POOL_ID'] = props.userPool.userPoolId;
    }
    if (id === 'membership' || id === 'project') {
      env['MEMBER_INDEX_NAME'] = MEMBER_INDEX_NAME;
    }

    // `area` and `demand-input` start a workflow; the machines are owned by the
    // Simulation_Stack and passed in as ARNs. The size/trip limits each reads
    // come from SSM by the parameter path convention below.
    if (id === 'area') {
      env['NETWORK_PREP_STATE_MACHINE_ARN'] = props.jobStateMachineArns.networkPrep;
      env['MAX_STUDY_AREA_KM2_PARAM'] = this.limitParameterName('maxStudyAreaKm2');
    }
    // `default-demand` (D-15) only starts DemandBuild; it reads no limit.
    if (id === 'default-demand') {
      env['DEMAND_BUILD_STATE_MACHINE_ARN'] = props.jobStateMachineArns.demandBuild;
    }
    if (id === 'demand-input') {
      env['DEMAND_BUILD_STATE_MACHINE_ARN'] = props.jobStateMachineArns.demandBuild;
      env['MAX_DEMAND_TRIPS_PARAM'] = this.limitParameterName('maxDemandTrips');
      env['MAX_DEMAND_WINDOW_SECONDS_PARAM'] = this.limitParameterName('maxDemandWindowSeconds');
    }

    // `helper` forwards to the planning runtime by ARN (a deploy-time token). The
    // `InvokeAgentRuntime` grant on that runtime and its endpoints comes from `PERMISSIONS`
    // (IR-045). The agent timeout stays below the 29 s route budget; the handler clamps it.
    if (id === 'helper') {
      env['PLANNING_RUNTIME_ARN'] = props.agents.planning.arn;
      env['HELPER_AGENT_TIMEOUT_MS'] = String(HELPER_AGENT_TIMEOUT_MS);
      // Spín delegation (IR-049): the gateway invokes the planning and evaluation request
      // Lambdas by NAME (the exact physical name `PERMISSIONS` grants `lambda:InvokeFunction` on).
      env['PLANNING_API_FUNCTION'] = `${this.config.envPrefix}planning-api`;
      env['EVALUATION_API_FUNCTION'] = `${this.config.envPrefix}evaluation-api`;
      env['SPIN_DELEGATION_ENABLED'] = String(this.config.spinDelegationEnabled);
      // The Helper_Proposal daily count reads this one limit (IR-047), like the other TS functions.
      env['MAX_AI_REQUESTS_PER_USER_PER_DAY_PARAM'] = this.limitParameterName(
        'maxAiRequestsPerUserPerDay',
      );
    }
    // `comparison` lists project items by the GSI1 index and reads the project
    // items partition key attribute (3.17, 3.18).
    if (id === 'comparison') {
      env['GSI1_INDEX_NAME'] = GSI1_INDEX_NAME;
      env['PROJECT_ITEMS_INDEX_NAME'] = PROJECT_ITEMS_INDEX_NAME;
      env['PROJECT_ITEMS_PK_ATTRIBUTE'] = PROJECT_ITEMS_PK_ATTRIBUTE;
    }

    return env;
  }

  /**
   * The environment for a project-deletion function (17.3). Both the API and the
   * worker carry `PROJECTS_TABLE`, `SIMULATIONS_TABLE`, `ARTIFACT_BUCKET`,
   * `PROJECT_ITEMS_INDEX_NAME` and `PROJECT_ITEMS_PK_ATTRIBUTE` (they read the
   * project-items index to find active runs / cascade objects). The worker also
   * gets the `maxProjectDeletionSeconds` limit parameter PATH (the value is read
   * from SSM at runtime, never injected — 10.5). The API additionally gets the
   * worker's function NAME so it can invoke it (`PROJECT_DELETE_WORKER_FUNCTION`);
   * the matching `lambda:InvokeFunction` grant is in `PERMISSIONS` (IR-019). No
   * value is a secret (10.5).
   */
  private projectDeleteEnvironment(
    id: typeof PROJECT_DELETE_API_ID | typeof PROJECT_DELETE_WORKER_ID,
    props: ApiStackProps,
  ): Record<string, string> {
    const env: Record<string, string> = {
      PROJECTS_TABLE: props.projectsTable.tableName,
      SIMULATIONS_TABLE: props.simulationsTable.tableName,
      ARTIFACT_BUCKET: props.artifactBucket.bucketName,
      PROJECT_ITEMS_INDEX_NAME: PROJECT_ITEMS_INDEX_NAME,
      PROJECT_ITEMS_PK_ATTRIBUTE: PROJECT_ITEMS_PK_ATTRIBUTE,
    };

    if (id === PROJECT_DELETE_API_ID) {
      // The worker function NAME to invoke. The worker's `ComponentFunction`
      // sets its physical name to `SimTJ-<Env>-project-delete-worker`, the exact
      // name the `ArnContext.functionName` accessor builds for the
      // `lambda:InvokeFunction` ARN, so the env var and the IAM grant agree on one
      // physical name. Kept as that literal (not the construct token) so it stays
      // a stable, secret-free string even before the worker's logical id resolves.
      env['PROJECT_DELETE_WORKER_FUNCTION'] = `${this.config.envPrefix}${PROJECT_DELETE_WORKER_ID}`;
      // The API checks the deletion budget for the staleness rule (29.23), so it
      // reads the same limit path as the worker (and holds the matching grant).
      env['MAX_PROJECT_DELETION_SECONDS_PARAM'] = this.limitParameterName(
        'maxProjectDeletionSeconds',
      );
    } else {
      // The worker reads the deletion-budget limit from SSM by its path.
      env['MAX_PROJECT_DELETION_SECONDS_PARAM'] = this.limitParameterName(
        'maxProjectDeletionSeconds',
      );
    }

    return env;
  }

  /**
   * The environment for one AI function (17.4): resource NAMES, parameter paths
   * and the AgentCore runtime reference only, never a secret (10.5).
   *
   * Both the API and the worker of each agent carry `PROJECTS_TABLE` and
   * `ARTIFACT_BUCKET` (the API records the request on the Projects_Table and the
   * worker reads/writes the AI artifacts under the bucket). An AI API
   * additionally carries the matching worker function NAME to enqueue the
   * asynchronous work (`<AGENT>_WORKER_FUNCTION`); its `lambda:InvokeFunction`
   * grant on the worker comes from `PERMISSIONS`, resolving through the same
   * name-built ARN (`SimTJ-<Env>-<agent>-worker`). An AI worker additionally
   * carries its runtime ARN (`<AGENT>_RUNTIME_ARN`, from `props.agents`); the
   * evaluation functions also carry their API-base-URL parameter PATH and the
   * worker the model id; the
   * `bedrock-agentcore:InvokeAgentRuntime` grant on exactly that runtime comes
   * from `PERMISSIONS` (13.9).
   */
  private aiFunctionEnvironment(id: AiFunctionId, props: ApiStackProps): Record<string, string> {
    const agent = agentOf(id);
    const env: Record<string, string> = {
      PROJECTS_TABLE: props.projectsTable.tableName,
      ARTIFACT_BUCKET: props.artifactBucket.bucketName,
    };

    const workerName = `${this.config.envPrefix}${agent}-worker`;
    const apiBaseUrlParameter = `/simtj/${this.config.env}/${agent}/apiBaseUrl`;
    if ((AI_API_IDS as readonly ComponentId[]).includes(id)) {
      // The worker function NAME to invoke, under the exact variable the Python
      // handler reads (`PLANNING_WORKER_FUNCTION` / `EVALUATION_WORKER_FUNCTION`).
      // `ComponentFunction` sets the worker's physical name to
      // `SimTJ-<Env>-<agent>-worker`, the name the IAM grant is built from.
      env[`${agent.toUpperCase()}_WORKER_FUNCTION`] = workerName;
      if (agent === 'planning') {
        // The planning API reads `maxAiRequestsPerUserPerDay` under this prefix.
        env['LIMITS_PARAMETER_PREFIX'] = `/simtj/${this.config.env}/limits`;
      } else {
        env['API_BASE_URL_PARAMETER'] = apiBaseUrlParameter;
      }
    } else {
      // The worker invokes its own AgentCore runtime by ARN
      // (`<AGENT>_RUNTIME_ARN`, a deploy-time token); the `InvokeAgentRuntime`
      // grant on that runtime comes from `PERMISSIONS` (13.9).
      env[`${agent.toUpperCase()}_RUNTIME_ARN`] = props.agents[agent].arn;
      if (agent === 'evaluation') {
        env['API_BASE_URL_PARAMETER'] = apiBaseUrlParameter;
        env['BEDROCK_MODEL_ID'] = this.config.bedrock.inferenceProfileId;
      }
    }
    return env;
  }

  /**
   * The SSM parameter *name* (path) of one Limits_Parameter,
   * `/simtj/<env>/limits/<name>`. The function reads the value at runtime; the
   * `ssm:GetParameter` grant on exactly this parameter comes from `PERMISSIONS`.
   * This mirrors the Cost_Stack's `limitParameterName`; the env carries the path,
   * not the ARN and not the value (10.5).
   */
  private limitParameterName(name: LimitName): string {
    return `/simtj/${this.config.env}/limits/${name}`;
  }

  /**
   * The build-output directory for one component. `comparison` ships from
   * `services/comparison`; the four AI functions from
   * `services/agents/<agent>/dist/<id>` (e.g. `planning-api` →
   * `services/agents/planning/dist/planning-api`); every other request component
   * from `services/api` (design "Function inventory", 19.4). `ComponentFunction`
   * falls back to a placeholder when the directory is missing, so a
   * credential-free synth works before the services are built (A-12).
   */
  private codeDir(
    id:
      | RequestFunctionId
      | 'orphan-sweeper'
      | typeof PROJECT_DELETE_API_ID
      | typeof PROJECT_DELETE_WORKER_ID
      | AiFunctionId,
  ): string {
    // `bin/app.ts` runs from `infrastructure/cdk`; the services live two levels
    // up at the repo root under `services/`.
    if (
      (AI_API_IDS as readonly ComponentId[]).includes(id) ||
      (AI_WORKER_IDS as readonly ComponentId[]).includes(id)
    ) {
      const agent = agentOf(id as AiFunctionId);
      return `../../services/agents/${agent}/dist/${id}.zip`;
    }
    const service = id === 'comparison' ? 'comparison' : 'api';
    return `../../services/${service}/dist/${id}`;
  }

  /**
   * Build the Environment-scoped `ArnContext` every function role in this stack
   * renders against. The accessors a function reaches return real physical names
   * (bucket, tables, user pool, function names for the `project-delete-api` →
   * worker and `*-api` → worker `lambda:InvokeFunction` seams, state machines for
   * `area` / `demand-input`, and — since 17.4 — the two AgentCore runtime ids for
   * the AI workers' `bedrock-agentcore:InvokeAgentRuntime` grants, resolved from
   * `props.agents`). The remaining compute-plane accessors (ECS, ECR,
   * task-definition families) are never reached by any role this stack builds;
   * they throw if one ever is, so a forbidden grant is a synth error, not a
   * silently rendered ARN.
   */
  private buildArnContext(config: InfraConfig, props: ApiStackProps): ArnContext {
    const stack = Stack.of(this);
    const names: ArnResourceNames = {
      artifactBucket: props.artifactBucket.bucketName,
      projectsTable: props.projectsTable.tableName,
      simulationsTable: props.simulationsTable.tableName,
      userPoolId: props.userPool.userPoolId,
      // `SimTJ-<Env>-<id>`, the same physical name `ComponentFunction` builds, so
      // a `lambda:InvokeFunction` ARN (e.g. `project-delete-api` → worker, 17.3)
      // resolves to the function created in this stack.
      functionName: (id: ComponentId): string => `${config.envPrefix}${id}`,
      roleName: (id: RoleRef): string => `${config.envPrefix}${id}-role`,
      // `area` starts the NetworkPrep machine and `demand-input` the DemandBuild
      // machine (their `states:StartExecution` grants). The machines are owned by
      // the Simulation_Stack; its names follow `SimTJ-<Env>-{Run|NetworkPrep|
      // DemandBuild}`, so a name-built ARN here resolves to those machines
      // without a cross-stack reference (same convention the Simulation_Stack
      // uses). The grant resolves by name; no stack cycle appears.
      stateMachineName: (machine): string => {
        const suffix =
          machine === 'run' ? 'Run' : machine === 'networkPrep' ? 'NetworkPrep' : 'DemandBuild';
        return `${config.envPrefix}${suffix}`;
      },
      // The AI workers' `bedrock-agentcore:InvokeAgentRuntime` grants (13.9)
      // resolve against the real runtime id of the matching Agents_Stack runtime,
      // so each worker is scoped to its OWN runtime (and endpoints) only. The id
      // is a deploy-time token (`attrAgentRuntimeId`), passed in via `props.agents`.
      agentRuntimeId: (agent: 'planning' | 'evaluation'): string => props.agents[agent].id,
      ecrRepoName: (repo: RepoId) => forbidden(`ecrRepoName(${repo})`),
      taskDefinitionFamily: () => forbidden('taskDefinitionFamily'),
      // A plain string field (not a lazy accessor): no request function renders
      // an `ecsTask`/`ecsCluster` resource, so this sentinel is never used, and a
      // throwing value here would fire eagerly at context construction.
      simClusterName: 'API_NO_SIM_CLUSTER',
      // Overridden per function by `ComponentFunction`; a sentinel keeps the
      // field present.
      ownLogGroupArn: 'API_OWN_LOG_GROUP_UNUSED',
      bedrockModelArns: config.bedrock.modelArns,
      helperBedrockModelArns: ['UNUSED_HELPER_MODEL'],
      helperMemoryArn: 'UNUSED_HELPER_MEMORY',
    };
    return {
      partition: stack.partition,
      region: stack.region,
      account: stack.account,
      env: config.env,
      names,
    };
  }
}

/** Map our `RouteMethod` list to API Gateway v2 `CorsHttpMethod` values. */
function toCorsMethods(methods: readonly RouteMethod[]): CorsHttpMethod[] {
  return methods.map((method) => CorsHttpMethod[method]);
}

/** Map a `RouteMethod` string to the API Gateway v2 `HttpMethod` enum. */
function toHttpMethod(method: RouteMethod): HttpMethod {
  return HttpMethod[method];
}

/** `project` → `ProjectFunction`, `artifact-access` → `ArtifactAccessFunction`. */
function functionConstructId(id: ComponentId): string {
  return `${pascal(id)}Function`;
}

/** Turn a kebab-case id into PascalCase for a construct id. */
function pascal(id: string): string {
  return id
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

/**
 * A stable, unique construct-id slug for one route path, so two routes on the
 * same component (e.g. `/projects` and `/projects/{projectId}`) get distinct
 * integration construct ids. Non-alphanumeric characters become `-`.
 */
function routeSlug(path: string): string {
  return path.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'root';
}

/**
 * Throw for an `ArnResourceNames` accessor no role this stack builds may use.
 * Reaching one means an unexpected compute-plane grant slipped into one of this
 * stack's components' `PERMISSIONS`; failing here turns that into a synth error
 * instead of a silently rendered cross-plane ARN.
 */
function forbidden(accessor: string): never {
  throw new Error(`Api_Stack function reached a forbidden ArnResourceNames accessor: ${accessor}`);
}

/**
 * The `HttpMethod` mapping is re-exported so dependent parts (e.g. the P1
 * custom domain, 17.5) import it from one place.
 */
export type { HttpMethod };
