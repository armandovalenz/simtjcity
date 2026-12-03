// `lib/permissions.ts` — the one permission table (`PERMISSIONS`) and the pure
// renderer `toPolicyStatements` (design mechanism 2, "Permission table").
//
// Every Component_Role's IAM statements are declared here as data, each tagged
// with the requesting spec (`requestingSpec`) and the Request_Register id
// (`requestId`, `IR-NNN` or `PLATFORM`, 19.5). The stacks (tasks 8+) turn these
// entries into `iam.PolicyStatement`s through `toPolicyStatements`, so there is
// a single reviewed source for every grant. The linter (`lintPermissions`,
// task 4.4) runs over this same data; the property and example tests (4.5–4.9)
// compare it with independent reference predicates.
//
// Resource ARNs are rendered against an `ArnContext` so a statement is always
// scoped to one Environment's resources (Property 13, 8.6). S3 object grants
// come from `S3_PATTERNS` (task 4.2); the leading-key condition and index names
// come from `table-schema.ts`; `iamGlobMatch` is reused by the linter.
//
// NOTE ON `component`. The design `PermissionEntry` types `component` as
// `ComponentId`. The real table also carries task, execution, state-machine,
// runtime and custom-resource-provider roles, which are not Lambda components.
// This module widens the field to `RoleId` (the `ComponentId` union plus those
// extra role ids) so every row of the design "Permission table" is expressible;
// `SINGLE_OWNER` (3.1) still holds because each `RoleId` appears once.

import * as iam from 'aws-cdk-lib/aws-iam';

import type { EnvName, OwnerSpec } from './config.js';
import type { ComponentId, LimitName } from './limits.js';
import { S3_PATTERNS, type S3PatternName } from './s3-prefixes.js';
import {
  GSI1_INDEX_NAME,
  MEMBER_INDEX_NAME,
  PROJECT_ITEMS_INDEX_NAME,
  PROJECT_LEADING_KEYS_CONDITION,
} from './table-schema.js';

// ---------------------------------------------------------------------------
// Role, job and repo identifiers
// ---------------------------------------------------------------------------

/** A Fargate job id (design "Permission table"; `ecsTaskDef`). */
export type JobId = 'sumo' | 'network-prep' | 'demand-build';

/** An ECR repository id (design "Permission table"; `ecrRepo`). */
export type RepoId = 'sumo' | 'planning' | 'evaluation';

/**
 * Every role that owns an entry in `PERMISSIONS`. The `ComponentId` union
 * (Lambda components + the two Fargate-job Limits readers) plus the task,
 * execution, state-machine, runtime and custom-resource-provider roles the
 * design "Permission table" lists that are not Lambda components.
 */
export type RoleId =
  | ComponentId
  | 'sumo-task'
  | 'sumo-execution'
  | 'network-prep-task'
  | 'network-prep-execution'
  | 'demand-build-task'
  | 'demand-build-execution'
  | 'run-machine'
  | 'network-prep-machine'
  | 'demand-build-machine'
  | 'planning-runtime'
  | 'evaluation-runtime'
  | 'custom-resource-providers';

/** A reference to another role, used by `iam:PassRole` / role-targeted grants. */
export type RoleRef = RoleId;

// ---------------------------------------------------------------------------
// Resource references (design "Permission table" `ResourceRef`)
// ---------------------------------------------------------------------------

/** A DynamoDB index name a statement may extend a table ARN with. */
export type TableIndex = 'GSI1' | 'MemberIndex' | 'ProjectItemsIndex';

/**
 * A declarative resource reference. `toPolicyStatements` renders each kind to a
 * concrete, Environment-scoped ARN (or ARN list) from the `ArnContext`.
 */
export type ResourceRef =
  | { kind: 's3'; bucket: 'artifact'; pattern: S3PatternName | `${S3PatternName}/${string}` }
  | { kind: 's3Bucket'; bucket: 'artifact' }
  | { kind: 'table'; table: 'projects' | 'simulations'; index?: TableIndex }
  | { kind: 'limits'; names: readonly LimitName[] | 'ALL' }
  | { kind: 'fallbackFlag' }
  | { kind: 'apiBaseUrlParameter'; agent: 'planning' | 'evaluation' }
  | { kind: 'userPool' }
  | { kind: 'stateMachine'; name: 'run' | 'networkPrep' | 'demandBuild' }
  | { kind: 'function'; id: ComponentId }
  | { kind: 'agentRuntime'; id: 'planning' | 'evaluation' }
  | { kind: 'iotTopic'; pattern: string }
  | { kind: 'iotClient'; prefix: string }
  | { kind: 'bedrockModels' }
  | { kind: 'helperBedrockModels' }
  | { kind: 'helperMemory' }
  | { kind: 'helperGuardrail' }
  | { kind: 'ecsTaskDef'; job: JobId }
  | { kind: 'ecsTask'; cluster: 'sim' }
  | { kind: 'role'; of: RoleRef }
  | { kind: 'logGroup'; own: true }
  | { kind: 'ecrRepo'; repo: RepoId }
  | { kind: 'sfnEcsRule' }
  | { kind: 'execution'; machine: 'run' };

/** An IAM condition block: `operator → { conditionKey → value(s) }`. */
export type ConditionBlock = Readonly<Record<string, Record<string, string | readonly string[]>>>;

/** One Component_Role statement (design `PermissionEntry`). */
export interface PermissionEntry {
  /** The owning role; one entry list per role (3.1). */
  readonly component: RoleId;
  readonly actions: readonly string[];
  readonly resources: readonly ResourceRef[];
  readonly conditions?: ConditionBlock;
  /** The spec that requested the grant (19.5). */
  readonly requestingSpec: OwnerSpec;
  /** The Request_Register id, `IR-NNN` or `PLATFORM` (19.5). */
  readonly requestId: `IR-${number}` | 'PLATFORM';
  readonly reason: string;
  /** Awaiting a requirements amendment: linted, never synthesized. */
  readonly blocked?: true;
}

// ---------------------------------------------------------------------------
// ARN context and rendering
// ---------------------------------------------------------------------------

/**
 * The physical names and ids `toPolicyStatements` needs to build concrete ARNs.
 * The stacks fill this from their constructed resources (CDK tokens are fine);
 * tests pass literal strings. All fields are required so a forgotten resource
 * is a type error, not a silently malformed ARN.
 */
export interface ArnResourceNames {
  readonly artifactBucket: string;
  readonly projectsTable: string;
  readonly simulationsTable: string;
  readonly userPoolId: string;
  /** Physical function name per `ComponentId`. */
  readonly functionName: (id: ComponentId) => string;
  /** Physical IAM role name per `RoleId`. */
  readonly roleName: (id: RoleRef) => string;
  /** Physical state-machine name per machine key. */
  readonly stateMachineName: (name: 'run' | 'networkPrep' | 'demandBuild') => string;
  /** AgentCore runtime id per agent. */
  readonly agentRuntimeId: (agent: 'planning' | 'evaluation') => string;
  /** ECR repository name per repo id. */
  readonly ecrRepoName: (repo: RepoId) => string;
  /** ECS task-definition family per job id. */
  readonly taskDefinitionFamily: (job: JobId) => string;
  /** ECS cluster name for the sim cluster. */
  readonly simClusterName: string;
  /** The own log group ARN of the role being rendered. */
  readonly ownLogGroupArn: string;
  /** The configured Bedrock model ARNs (`bedrock.modelArns`). */
  readonly bedrockModelArns: readonly string[];
  /**
   * The AI Helper model grant: inference-profile ARN plus the foundation-model ARNs it routes
   * to (`bedrock.helperModelArns`). Only the Agents_Stack supplies real values; every other
   * stack passes an inert sentinel, since only `planning-runtime` references it.
   */
  readonly helperBedrockModelArns: readonly string[];
  /** The AI Helper AgentCore Memory ARN (`attrMemoryArn`, a deploy-time token). Agents_Stack only. */
  readonly helperMemoryArn: string;
  /**
   * The AI Helper guardrail ARN without a version (`attrGuardrailArn`). `bedrock:ApplyGuardrail`
   * is granted on it. Agents_Stack only; rendering a `helperGuardrail` ref without it throws.
   */
  readonly helperGuardrailArn?: string;
  /**
   * The pinned `<guardrail ARN>:<version>` the runtime must pass on every model call. It is the
   * value of the `bedrock:GuardrailIdentifier` condition. Agents_Stack only.
   */
  readonly helperGuardrailVersionArn?: string;
}

/**
 * Everything needed to render an Environment-scoped ARN. `partition`, `region`
 * and `account` are CDK tokens at synth; `env` scopes the SSM and IoT topic
 * paths; `names` supplies physical resource names.
 */
export interface ArnContext {
  readonly partition: string;
  readonly region: string;
  readonly account: string;
  readonly env: EnvName;
  readonly names: ArnResourceNames;
}

/** The AgentCore Memory data-plane actions the planning runtime holds on the Helper Memory. */
export const HELPER_MEMORY_ACTIONS = [
  'bedrock-agentcore:CreateEvent',
  'bedrock-agentcore:ListEvents',
  'bedrock-agentcore:GetEvent',
  'bedrock-agentcore:DeleteEvent',
  'bedrock-agentcore:ListSessions',
  'bedrock-agentcore:RetrieveMemoryRecords',
  'bedrock-agentcore:ListMemoryRecords',
  'bedrock-agentcore:GetMemoryRecord',
  'bedrock-agentcore:DeleteMemoryRecord',
] as const;
const SSM_LIMIT_PREFIX = 'limits';

/** `arn:<partition>:<service>:<region>:<account>:<resource>`. */
function arn(ctx: ArnContext, service: string, resource: string, regionless = false): string {
  const region = regionless || service === 's3' ? '' : ctx.region;
  const account = service === 's3' ? '' : ctx.account;
  return `arn:${ctx.partition}:${service}:${region}:${account}:${resource}`;
}

/** SSM parameter ARN for `/simtj/<env>/<suffix>`. */
function ssmParameterArn(ctx: ArnContext, suffix: string): string {
  return arn(ctx, 'ssm', `parameter/simtj/${ctx.env}/${suffix}`);
}

/** DynamoDB table ARN, optionally extended with an index path. */
function tableArn(ctx: ArnContext, table: 'projects' | 'simulations', index?: TableIndex): string {
  const name = table === 'projects' ? ctx.names.projectsTable : ctx.names.simulationsTable;
  const base = arn(ctx, 'dynamodb', `table/${name}`);
  if (index === undefined) return base;
  const indexName =
    index === 'GSI1'
      ? GSI1_INDEX_NAME
      : index === 'MemberIndex'
        ? MEMBER_INDEX_NAME
        : PROJECT_ITEMS_INDEX_NAME;
  return `${base}/index/${indexName}`;
}

/** Render a single `ResourceRef` to one or more concrete ARNs. */
function renderResource(ref: ResourceRef, ctx: ArnContext): string[] {
  const n = ctx.names;
  switch (ref.kind) {
    case 's3':
      return [`${arn(ctx, 's3', n.artifactBucket)}/${resolveS3Pattern(ref.pattern)}`];
    case 's3Bucket':
      return [arn(ctx, 's3', n.artifactBucket)];
    case 'table':
      return [tableArn(ctx, ref.table, ref.index)];
    case 'limits': {
      // 'ALL' renders as a single wildcard parameter path under the limits
      // prefix; a named list renders one parameter ARN per name.
      if (ref.names === 'ALL') {
        return [ssmParameterArn(ctx, `${SSM_LIMIT_PREFIX}/*`)];
      }
      return ref.names.map((name) => ssmParameterArn(ctx, `${SSM_LIMIT_PREFIX}/${name}`));
    }
    case 'fallbackFlag':
      return [ssmParameterArn(ctx, 'flags/fallbackMode')];
    case 'apiBaseUrlParameter':
      return [ssmParameterArn(ctx, `${ref.agent}/apiBaseUrl`)];
    case 'userPool':
      return [arn(ctx, 'cognito-idp', `userpool/${n.userPoolId}`)];
    case 'stateMachine':
      return [arn(ctx, 'states', `stateMachine:${n.stateMachineName(ref.name)}`)];
    case 'function':
      return [arn(ctx, 'lambda', `function:${n.functionName(ref.id)}`)];
    case 'agentRuntime': {
      const id = n.agentRuntimeId(ref.id);
      // The worker may invoke the runtime and any of its endpoints (3.9).
      return [
        arn(ctx, 'bedrock-agentcore', `runtime/${id}`),
        arn(ctx, 'bedrock-agentcore', `runtime/${id}/runtime-endpoint/*`),
      ];
    }
    case 'iotTopic':
      return [arn(ctx, 'iot', renderIotPattern(ref.pattern, ctx))];
    case 'iotClient':
      return [arn(ctx, 'iot', `client/${renderIotPattern(ref.prefix, ctx)}`)];
    case 'bedrockModels':
      return [...n.bedrockModelArns];
    case 'helperBedrockModels':
      return [...n.helperBedrockModelArns];
    case 'helperMemory':
      return [n.helperMemoryArn];
    case 'helperGuardrail':
      return [requireName(n.helperGuardrailArn, 'helperGuardrailArn')];
    case 'ecsTaskDef':
      return [arn(ctx, 'ecs', `task-definition/${n.taskDefinitionFamily(ref.job)}:*`)];
    case 'ecsTask':
      return [arn(ctx, 'ecs', `task/${n.simClusterName}/*`)];
    case 'role':
      return [arn(ctx, 'iam', `role/${n.roleName(ref.of)}`, true)];
    case 'logGroup':
      return [n.ownLogGroupArn];
    case 'ecrRepo':
      return [arn(ctx, 'ecr', `repository/${n.ecrRepoName(ref.repo)}`)];
    case 'sfnEcsRule':
      return [arn(ctx, 'events', 'rule/StepFunctionsGetEventsForECSTaskRule')];
    case 'execution':
      return [arn(ctx, 'states', `execution:${n.stateMachineName('run')}:*`)];
  }
}

/**
 * Resolve an S3 pattern reference, which is either a bare `S3PatternName` or a
 * `name/suffix` form (a sub-path under a named area, e.g.
 * `networkRevision/*\/manifest.json`). The bare name maps through `S3_PATTERNS`;
 * the `name/suffix` form replaces the name with its pattern and keeps the suffix.
 */
function resolveS3Pattern(pattern: S3PatternName | `${S3PatternName}/${string}`): string {
  if (pattern in S3_PATTERNS) {
    return S3_PATTERNS[pattern as S3PatternName];
  }
  const slash = pattern.indexOf('/');
  const head = pattern.slice(0, slash) as S3PatternName;
  const tail = pattern.slice(slash + 1);
  const base = S3_PATTERNS[head];
  // Each `S3_PATTERNS` base already ends in a trailing `*` that stands for the
  // object under the named area. A `name/suffix` ref scopes to a specific
  // key below that area, so the suffix occupies that trailing wildcard — it is
  // not an extra path segment. Strip the base's trailing `*` before joining so:
  //   demand (`projects/*/demand/*`) + `*/od-inputs.json`
  //     -> `projects/*/demand/*/od-inputs.json` (the suffix's leading `*` is the
  //        revision segment), never a doubled `.../*/*/...`; and
  //   runOutputs (`projects/*/runs/*/outputs/*`) + `metrics.json`
  //     -> `projects/*/runs/*/outputs/metrics.json`, the exact object, never
  //        `.../outputs/*/metrics.json` (which matches no real key).
  if (base.endsWith('*')) {
    return `${base.slice(0, -1)}${tail}`;
  }
  return `${base}/${tail}`;
}

/** Replace the `<env>` placeholder in an IoT topic pattern with the Environment. */
function renderIotPattern(pattern: string, ctx: ArnContext): string {
  return pattern.replace('<env>', ctx.env);
}

/** The `s3:prefix` condition a `ListBucket` on the artifact bucket always carries. */
const S3_LIST_PREFIX_CONDITION: ConditionBlock = {
  StringLike: { 's3:prefix': [S3_PATTERNS.project] },
};

/**
 * Sentinel condition value that `toPolicyStatements` replaces with the sim
 * cluster ARN of the current Environment. Used by the `ecs:cluster` condition
 * on the state-machine `ecs:RunTask` grants (3.6), whose real value is only
 * knowable from the `ArnContext`.
 */
export const SIM_CLUSTER_ARN_SENTINEL = '${SIM_CLUSTER_ARN}' as const;

/**
 * Sentinel condition value that `toPolicyStatements` replaces with the pinned
 * `<guardrail ARN>:<version>` of the AI Helper, for the `bedrock:GuardrailIdentifier` condition.
 */
export const HELPER_GUARDRAIL_VERSION_ARN_SENTINEL = '${HELPER_GUARDRAIL_VERSION_ARN}' as const;
/** An `ArnResourceNames` field a rendered ref needs; a missing value is a synth error. */
function requireName(value: string | undefined, field: string): string {
  if (value === undefined) {
    throw new Error(`ArnContext.names.${field} is required to render this permission entry`);
  }
  return value;
}
/** The sim-cluster ARN for `ctx` (`arn:…:ecs:…:cluster/<name>`). */
function simClusterArn(ctx: ArnContext): string {
  return arn(ctx, 'ecs', `cluster/${ctx.names.simClusterName}`);
}

/** Resolve the sim-cluster sentinel inside a rendered condition block. */
function resolveConditionSentinels(block: ConditionBlock, ctx: ArnContext): ConditionBlock {
  const out: Record<string, Record<string, string | readonly string[]>> = {};
  for (const [op, keys] of Object.entries(block)) {
    const inner: Record<string, string | readonly string[]> = {};
    for (const [key, value] of Object.entries(keys)) {
      inner[key] =
        value === SIM_CLUSTER_ARN_SENTINEL
          ? simClusterArn(ctx)
          : value === HELPER_GUARDRAIL_VERSION_ARN_SENTINEL
            ? requireName(ctx.names.helperGuardrailVersionArn, 'helperGuardrailVersionArn')
            : value;
    }
    out[op] = inner;
  }
  return out;
}

/**
 * Render permission entries to `iam.PolicyStatement`s for one Environment.
 *
 * `blocked` entries are skipped (visible in review, never synthesized). Each
 * entry becomes one Allow statement with its actions and the ARNs of its
 * resources. A `s3Bucket` (`ListBucket`) reference adds the `s3:prefix`
 * `projects/*` condition (22.4); an entry's own `conditions` are merged in.
 *
 */
export function toPolicyStatements(
  entries: readonly PermissionEntry[],
  ctx: ArnContext,
): iam.PolicyStatement[] {
  const statements: iam.PolicyStatement[] = [];
  for (const entry of entries) {
    if (entry.blocked === true) continue;
    // A role with no data actions (e.g. `pre-token`) contributes no statement;
    // its own-log-group grant is added by the owning construct, not here.
    if (entry.actions.length === 0) continue;

    const resources = entry.resources.flatMap((ref) => renderResource(ref, ctx));
    const hasBucketList = entry.resources.some((r) => r.kind === 's3Bucket');
    const merged = mergeConditions(entry.conditions, hasBucketList);
    const conditions = merged === undefined ? undefined : resolveConditionSentinels(merged, ctx);

    statements.push(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [...entry.actions],
        resources,
        ...(conditions === undefined ? {} : { conditions: toCdkConditions(conditions) }),
      }),
    );
  }
  return statements;
}

/** Merge an entry's own conditions with the automatic `ListBucket` prefix. */
function mergeConditions(
  own: ConditionBlock | undefined,
  hasBucketList: boolean,
): ConditionBlock | undefined {
  if (!hasBucketList) return own;
  // IR-038: an entry that declares `Null s3:prefix = true` is the keyless
  // ListBucket that makes S3 answer a missing-key GetObject with 404 instead of
  // 403. The automatic `StringLike s3:prefix` would never match such a request
  // (a GetObject carries no `s3:prefix`), so it is not added.
  if (own?.['Null']?.['s3:prefix'] === 'true') return own;
  if (own === undefined) return S3_LIST_PREFIX_CONDITION;
  // The bucket-list prefix and an entry's own conditions never share an operator
  // in the table, so a shallow merge is exact.
  return { ...own, ...S3_LIST_PREFIX_CONDITION };
}

/** Convert the readonly condition block to the mutable shape CDK expects. */
function toCdkConditions(block: ConditionBlock): Record<string, Record<string, string | string[]>> {
  const out: Record<string, Record<string, string | string[]>> = {};
  for (const [op, keys] of Object.entries(block)) {
    const inner: Record<string, string | string[]> = {};
    for (const [key, value] of Object.entries(keys)) {
      inner[key] = typeof value === 'string' ? value : [...value];
    }
    out[op] = inner;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Shared action groups
// ---------------------------------------------------------------------------

const DDB = {
  get: 'dynamodb:GetItem',
  query: 'dynamodb:Query',
  put: 'dynamodb:PutItem',
  update: 'dynamodb:UpdateItem',
  batchGet: 'dynamodb:BatchGetItem',
  del: 'dynamodb:DeleteItem',
  conditionCheck: 'dynamodb:ConditionCheckItem',
  batchWrite: 'dynamodb:BatchWriteItem',
} as const;

const S3A = {
  get: 's3:GetObject',
  put: 's3:PutObject',
  del: 's3:DeleteObject',
  list: 's3:ListBucket',
} as const;

const ECR_PULL = ['ecr:BatchGetImage', 'ecr:GetDownloadUrlForLayer'] as const;

/** `s3` resource ref on the artifact bucket for a named pattern. */
function s3(pattern: S3PatternName | `${S3PatternName}/${string}`): ResourceRef {
  return { kind: 's3', bucket: 'artifact', pattern };
}
/** `table` resource ref. */
function table(t: 'projects' | 'simulations', index?: TableIndex): ResourceRef {
  return index === undefined ? { kind: 'table', table: t } : { kind: 'table', table: t, index };
}
/** `limits` resource ref for a named list. */
function limits(names: readonly LimitName[] | 'ALL'): ResourceRef {
  return { kind: 'limits', names };
}

/** The leading-keys condition block (3.15), as a `ConditionBlock`. */
const PROJECT_CONDITION: ConditionBlock = PROJECT_LEADING_KEYS_CONDITION;

/**
 * A `dynamodb:LeadingKeys` condition for the given partition-key value patterns.
 * On a table it matches the item's `PK`; on a `Query` of a GSI it matches the
 * INDEX partition key value (`PROJECTS`, `MEMBER#<sub>`, ...), which is why a
 * `PROJECT#*` condition alone denies every index query.
 */
function leadingKeys(...patterns: readonly string[]): ConditionBlock {
  return { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': patterns } };
}

/**
 * The shared `services/api` pipeline reads `PROJECT#<id>/META` and
 * `PROJECT#<id>/MEMBER#<sub>` with one consistent `BatchGetItem` for every
 * project-scoped route (`access/project-access.ts`).
 */
const PIPELINE_ACCESS_CONDITION: ConditionBlock = leadingKeys('PROJECT#*');

/**
 * The idempotency gate of every `idempotent: true` route reads, takes and
 * completes `IDEMP#<sub>/KEY#<key>` on the Projects_Table (`idempotency/store.ts`:
 * `GetItem`, conditional `PutItem`, conditional `UpdateItem`).
 */
const IDEMPOTENCY_CONDITION: ConditionBlock = leadingKeys('IDEMP#*');

/** `BatchGetItem` for the pipeline project-access read (gap closed by the IAM audit). */
function pipelineAccessEntry(
  component: RoleId,
  extraLeadingKeys: readonly string[] = [],
): PermissionEntry {
  return {
    component,
    actions: [DDB.batchGet],
    resources: [table('projects')],
    conditions:
      extraLeadingKeys.length === 0
        ? PIPELINE_ACCESS_CONDITION
        : leadingKeys('PROJECT#*', ...extraLeadingKeys),
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-005',
    reason:
      'Project-scoped routes read the project and membership items with one BatchGetItem (access/project-access.ts).',
  };
}

/** Idempotency record `GetItem`/`PutItem`/`UpdateItem` on `IDEMP#<sub>` (IAM audit). */
function idempotencyEntry(component: RoleId): PermissionEntry {
  return {
    component,
    actions: [DDB.get, DDB.put, DDB.update],
    resources: [table('projects')],
    conditions: IDEMPOTENCY_CONDITION,
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-005',
    reason:
      'Idempotency gate: read, lock and complete the IDEMP#<sub> record (idempotency/store.ts, 12.x).',
  };
}

/**
 * The grants shared by the two Default_Demand_Service components (D-15, IR-037):
 * `default-demand` (the retry route) and `default-demand-trigger` (invoked by the NetworkPrep
 * machine). Both run `startDefaultDemand` (`domain/default-demand.ts`): GetItem, PutItem and
 * UpdateItem on `PROJECT#<id>` items only (study area, zone set pointer, demand build); no Query,
 * no ConditionCheckItem, no index. S3 reads the two network indexes, writes and reads the
 * zone-set artifacts, and writes the demand-build inputs once (`If-None-Match`).
 */
function defaultDemandEntries(component: RoleId): PermissionEntry[] {
  return [
    {
      component,
      actions: [DDB.get, DDB.put, DDB.update],
      resources: [table('projects')],
      conditions: PROJECT_CONDITION,
      requestingSpec: 'geospatial-persistence',
      requestId: 'IR-037',
      reason:
        'Default demand job: GetItem area and zone set pointer, PutItem zone set pointer and demand build, UpdateItem study area `defaultDemand`.',
    },
    {
      component,
      actions: [S3A.get],
      resources: [
        s3('networkRevision/*/network-id-index.json'),
        s3('networkRevision/*/feature-index.json'),
      ],
      requestingSpec: 'geospatial-persistence',
      requestId: 'IR-037',
      reason: 'Read the network id index and feature index to build the default zone set.',
    },
    {
      component,
      actions: [S3A.put, S3A.get],
      resources: [s3('zoneSet')],
      requestingSpec: 'geospatial-persistence',
      requestId: 'IR-037',
      reason: 'Write the default zone set; read it back when the conditional write finds the key.',
    },
    {
      // IR-038. The job reads zone-sets/<id>/manifest.json before it exists (a
      // reserved zoneSetRevisionId). Without s3:ListBucket S3 answers that GET with
      // 403, which the blob adapter does not treat as missing (INTERNAL_ERROR).
      // A GetObject carries no `s3:prefix`, so only a keyless grant is evaluated
      // for it; `Null s3:prefix = true` matches exactly requests without a prefix.
      component,
      actions: [S3A.list],
      resources: [{ kind: 's3Bucket', bucket: 'artifact' }],
      conditions: { Null: { 's3:prefix': 'true' } },
      requestingSpec: 'geospatial-persistence',
      requestId: 'IR-038',
      reason:
        'Missing zone-set manifest reads as 404, not 403 (keyless ListBucket, Null s3:prefix). Object reads stay limited to the GetObject grants above.',
    },
    {
      component,
      actions: [S3A.put],
      resources: [s3('demandBuild/*/inputs.json')],
      requestingSpec: 'geospatial-persistence',
      requestId: 'IR-037',
      reason: 'Write the default demand build inputs (If-None-Match).',
    },
    {
      component,
      actions: ['states:StartExecution'],
      resources: [{ kind: 'stateMachine', name: 'demandBuild' }],
      requestingSpec: 'geospatial-persistence',
      requestId: 'IR-037',
      reason: 'Start the DemandBuild workflow.',
    },
  ];
}

/**
 * IR-041. A keyless `s3:ListBucket` (`Null s3:prefix = true`) so S3 answers a GetObject or
 * HeadObject on a missing key with 404 instead of 403 (see IR-038). Added only to roles whose
 * handler treats a missing object as an expected outcome. A GetObject carries no `s3:prefix`, so a
 * `StringLike s3:prefix` condition would never match; this grant matches requests with no prefix
 * and denies any prefixed listing. Object reads stay limited to the role's GetObject grants.
 */
function missingKeyListEntry(component: RoleId, reason: string): PermissionEntry {
  return {
    component,
    actions: [S3A.list],
    resources: [{ kind: 's3Bucket', bucket: 'artifact' }],
    conditions: { Null: { 's3:prefix': 'true' } },
    requestingSpec: 'infrastructure-security',
    requestId: 'IR-041',
    reason,
  };
}

// ---------------------------------------------------------------------------
// The permission table
// ---------------------------------------------------------------------------

/**
 * `PERMISSIONS` — the data behind every Component_Role policy (design
 * "Permission table"). Declaration order follows the design table. Resource
 * ARNs are object ARNs on the Artifact_Bucket of the same Environment; table
 * ARNs include `/index/<name>` only where a row lists an index.
 *
 * The A-48 amendments are applied in place (see the header of each affected
 * entry): `approval` reads (3.14), the seven `ConditionCheckItem` statements
 * with `PROJECT_LEADING_KEYS_CONDITION` (3.15), the three Self_Cleanup
 * `DeleteObject`s (3.16) and the `comparison` GSI1 `Query` (3.17). No entry is
 * `blocked` — IR-014's comparison GSI1 query is active (3.17).
 */
export const PERMISSIONS: readonly PermissionEntry[] = [
  // Auth --------------------------------------------------------------------
  {
    component: 'pre-token',
    actions: [],
    resources: [],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-001',
    reason: 'Pre-token trigger has no data access; own logs only (20.8).',
  },

  // Api ---------------------------------------------------------------------
  // `project` (IAM audit): exactly the commands `createProjectComponentDeps` sends
  // for POST /projects, GET /projects and GET /projects/{projectId}. No Cognito
  // action: the port is wired but never called by these routes.
  {
    component: 'project',
    actions: [DDB.get, DDB.put],
    resources: [table('projects')],
    conditions: PROJECT_CONDITION,
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-005',
    reason: 'GetItem/PutItem of PROJECT#<id>/META (create, read, create-retry).',
  },
  pipelineAccessEntry('project'),
  idempotencyEntry('project'),
  {
    component: 'project',
    actions: [DDB.query],
    resources: [table('projects', 'GSI1')],
    conditions: leadingKeys('PROJECTS'),
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-005',
    reason: 'Admin project list: Query GSI1 with GSI1PK = PROJECTS (domain/projects.ts).',
  },
  {
    component: 'project',
    actions: [DDB.query],
    resources: [table('projects', 'MemberIndex')],
    conditions: leadingKeys('MEMBER#*'),
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-005',
    reason:
      'Member project list: Query MemberIndex with MemberPK = MEMBER#<sub> (domain/projects.ts).',
  },
  {
    component: 'membership',
    actions: [
      DDB.get,
      DDB.query,
      DDB.put,
      DDB.del,
      'cognito-idp:ListUsers',
      'cognito-idp:AdminGetUser',
      'cognito-idp:AdminListGroupsForUser',
    ],
    resources: [table('projects'), table('projects', 'MemberIndex'), { kind: 'userPool' }],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-003',
    reason:
      'Member management on the Projects_Table; read-only Cognito lookups to resolve users (3.13, 14.33, IS-14).',
  },
  pipelineAccessEntry('membership'),
  idempotencyEntry('membership'),
  {
    // IAM audit: the deletion record lives at PROJECTDELETION#<id>/META, which a
    // bare `PROJECT#*` leading-keys condition denies. The transaction is Put (record)
    // + Update (project flag); reads are GetItem and the shared BatchGetItem.
    component: 'project-delete-api',
    actions: [DDB.get, DDB.put, DDB.update],
    resources: [table('projects')],
    conditions: leadingKeys('PROJECT#*', 'PROJECTDELETION#*'),
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-019',
    reason: 'Project-deletion request transaction on the Projects_Table (geo 29.1, 29.7).',
  },
  pipelineAccessEntry('project-delete-api', ['PROJECTDELETION#*']),
  {
    component: 'project-delete-api',
    actions: ['lambda:InvokeFunction'],
    resources: [{ kind: 'function', id: 'project-delete-worker' }],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-019',
    reason: 'Invoke the deletion worker only (22.3).',
  },
  {
    component: 'project-delete-api',
    actions: [DDB.query],
    resources: [table('simulations', 'ProjectItemsIndex')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-019',
    reason: 'Read-only active-run check over the project items index (22.3, IS-13).',
  },
  {
    // Gap closed in the wave-4 batch: the API reads the deletion budget for the
    // staleness rule (geo 29.23); `createMaxProjectDeletionSecondsReader`.
    component: 'project-delete-api',
    actions: ['ssm:GetParameter'],
    resources: [limits(['maxProjectDeletionSeconds'])],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-019',
    reason: 'Read maxProjectDeletionSeconds for the deletion staleness rule (geo 29.23).',
  },
  {
    component: 'project-delete-worker',
    actions: [S3A.list],
    resources: [{ kind: 's3Bucket', bucket: 'artifact' }],
    // s3:prefix projects/* added automatically by toPolicyStatements (22.4).
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-019',
    reason: 'List project objects for cascade delete, scoped to projects/* (22.4).',
  },
  {
    component: 'project-delete-worker',
    actions: [S3A.del],
    resources: [s3('project')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-019',
    reason:
      'Delete every project object (projects/*). No DeleteObjectVersion: noncurrent versions age out by lifecycle (A-46); DeleteObjects batch needs no extra action (22.4).',
  },
  {
    component: 'project-delete-worker',
    actions: [DDB.query, DDB.get, DDB.update, DDB.del, DDB.batchWrite],
    resources: [
      table('projects'),
      table('simulations'),
      table('projects', 'GSI1'),
      table('projects', 'MemberIndex'),
      table('projects', 'ProjectItemsIndex'),
      table('simulations', 'GSI1'),
      table('simulations', 'ProjectItemsIndex'),
    ],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-019',
    reason: 'DynamoDB cascade delete on both tables and their indexes (22.5). No Scan.',
  },
  {
    component: 'project-delete-worker',
    actions: ['ssm:GetParameter'],
    resources: [limits(['maxProjectDeletionSeconds'])],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-019',
    reason: 'Read the deletion-budget limit.',
  },
  {
    component: 'area',
    actions: [DDB.get, DDB.query, DDB.put, DDB.update],
    resources: [table('projects')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-008',
    reason: 'Study-area read/create on the Projects_Table.',
  },
  {
    component: 'area',
    actions: [S3A.put, S3A.get],
    resources: [s3('networkRevision/*/boundary.geojson')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-008',
    reason:
      'Write the study-area boundary GeoJSON; read it back when the conditional write finds the key (domain/areas.ts).',
  },
  pipelineAccessEntry('area'),
  {
    component: 'area',
    actions: ['ssm:GetParameter'],
    resources: [limits(['maxStudyAreaKm2'])],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-008',
    reason: 'Read the study-area size limit.',
  },
  {
    component: 'area',
    actions: ['states:StartExecution'],
    resources: [{ kind: 'stateMachine', name: 'networkPrep' }],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-009',
    reason: 'Start the network-preparation workflow.',
  },
  {
    component: 'version',
    actions: [DDB.get, DDB.query, DDB.put, DDB.update, DDB.conditionCheck],
    resources: [table('projects')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-005',
    reason: 'Scenario-version read/create on the Projects_Table.',
  },
  {
    component: 'version',
    actions: [S3A.put, S3A.get],
    resources: [s3('scenarioVersion')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-005',
    reason: 'Write and read the scenario-version patch set.',
  },
  {
    component: 'version',
    actions: [S3A.get],
    resources: [
      s3('networkRevision/*/network-id-index.json'),
      s3('networkRevision/*/roads.geojson'),
      s3('demand/*/manifest.json'),
    ],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-005',
    reason:
      'Read the network id index, the roads and the demand manifest to validate a version (domain/versions.ts).',
  },
  pipelineAccessEntry('version'),
  {
    component: 'artifact-access',
    actions: [DDB.get, DDB.query],
    resources: [table('projects')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-005',
    reason: 'Authorize artifact presign requests against the Projects_Table.',
  },
  {
    component: 'artifact-access',
    actions: [S3A.get],
    resources: [
      s3('networkRevision'),
      s3('zoneSet'),
      s3('demand/*/od-inputs.json'),
      // IR-039: the editor's default demand panel reads the demand manifest.
      s3('demand/*/manifest.json'),
      s3('scenarioVersion'),
    ],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-006',
    reason:
      'HeadObject and presigned reads of network, zone-set, demand input, demand manifest and scenario-version artifacts.',
  },
  missingKeyListEntry(
    'artifact-access',
    'Missing artifact (for example network-geometry.json of an older revision) reads as 404 NOT_FOUND, not 403 (keyless ListBucket, Null s3:prefix).',
  ),
  pipelineAccessEntry('artifact-access'),
  {
    component: 'artifact-access',
    actions: [S3A.get],
    resources: [s3('transitCatalogDisplay'), s3('transitCatalogManifest')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-043',
    reason: 'Presign reads of the citywide transit catalog manifest and display artifacts.',
  },
  {
    component: 'zone-set',
    actions: [DDB.get, DDB.query, DDB.put, DDB.conditionCheck],
    resources: [table('projects')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-006',
    reason: 'Zone-set read/create on the Projects_Table.',
  },
  pipelineAccessEntry('zone-set'),
  {
    component: 'zone-set',
    actions: [DDB.query],
    resources: [table('projects', 'GSI1')],
    conditions: leadingKeys('AREA#*#ZONESETS'),
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-006',
    reason: 'List zone sets of a study area: Query GSI1 with GSI1PK = AREA#<id>#ZONESETS.',
  },
  idempotencyEntry('zone-set'),
  {
    component: 'zone-set',
    actions: [S3A.put, S3A.get],
    resources: [s3('zoneSet')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-006',
    reason: 'Write and read zone-set artifacts.',
  },
  {
    component: 'zone-set',
    actions: [S3A.get],
    resources: [s3('networkRevision')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-006',
    reason: 'Read the network revision to validate zone geometry.',
  },
  {
    component: 'demand-input',
    actions: [DDB.get, DDB.query, DDB.put, DDB.update, DDB.conditionCheck],
    resources: [table('projects')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-007',
    reason: 'Demand-input read/create on the Projects_Table.',
  },
  {
    component: 'demand-input',
    actions: [S3A.put],
    resources: [s3('demandBuild')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-007',
    reason: 'Write demand-build inputs.',
  },
  {
    component: 'demand-input',
    actions: [S3A.get],
    resources: [s3('demand'), s3('demandBuild'), s3('zoneSet/*/manifest.json')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-007',
    reason:
      'Read demand artifacts, the demand-build inputs (conditional-write read-back) and the zone-set manifest.',
  },
  pipelineAccessEntry('demand-input'),
  {
    component: 'demand-input',
    actions: [DDB.query],
    resources: [table('projects', 'GSI1')],
    conditions: leadingKeys('ZONESET#*#DEMANDS'),
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-007',
    reason: 'List demand revisions of a zone set: Query GSI1 with GSI1PK = ZONESET#<id>#DEMANDS.',
  },
  {
    component: 'demand-input',
    actions: ['ssm:GetParameter'],
    resources: [limits(['maxDemandTrips', 'maxDemandWindowSeconds'])],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-007',
    reason: 'Read the demand limits.',
  },
  {
    component: 'demand-input',
    actions: ['states:StartExecution'],
    resources: [{ kind: 'stateMachine', name: 'demandBuild' }],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-007',
    reason: 'Start the demand-build workflow.',
  },
  {
    // A-48 (3.14): GetItem covers the Source_Version item (SCENARIO#*/VERSION#*,
    // ConsistentRead) and the proposal item (PROPOSAL#*/META).
    component: 'approval',
    actions: [DDB.get, DDB.query, DDB.put, DDB.update, DDB.conditionCheck],
    resources: [table('projects')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-005',
    reason:
      'Approval read/write on the Projects_Table; GetItem reads the source version and proposal items (3.14).',
  },
  {
    // A-48 (3.14): GetObject on scenarioVersion for the Source_Version interventions.json.
    component: 'approval',
    actions: [S3A.get],
    resources: [
      s3('ai'),
      s3('networkRevision/*/network-id-index.json'),
      s3('networkRevision/*/roads.geojson'),
      s3('scenarioVersion'),
    ],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-005',
    reason:
      'Read the AI proposal, the network id index and roads, and the source-version patch set (3.14).',
  },
  pipelineAccessEntry('approval'),
  {
    component: 'approval',
    actions: [S3A.put],
    resources: [s3('scenarioVersion')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-005',
    reason: 'Write the approved scenario version.',
  },
  {
    component: 'allowlist-admin',
    actions: [
      'cognito-idp:AdminCreateUser',
      'cognito-idp:AdminAddUserToGroup',
      'cognito-idp:AdminRemoveUserFromGroup',
      'cognito-idp:AdminDisableUser',
      'cognito-idp:AdminEnableUser',
      'cognito-idp:AdminUserGlobalSignOut',
      'cognito-idp:AdminGetUser',
      'cognito-idp:ListUsers',
      'cognito-idp:AdminListGroupsForUser',
    ],
    resources: [{ kind: 'userPool' }],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-004',
    reason: 'Admin user allowlist management on the user pool (14.33).',
  },
  idempotencyEntry('allowlist-admin'),
  {
    component: 'orphan-sweeper',
    actions: [S3A.list],
    resources: [{ kind: 's3Bucket', bucket: 'artifact' }],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-011',
    reason: 'List project objects to find orphans, scoped to projects/*.',
  },
  {
    component: 'orphan-sweeper',
    actions: [S3A.del],
    resources: [s3('networkRevision'), s3('zoneSet'), s3('scenarioVersion')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-011',
    reason: 'Delete orphaned area and scenario artifacts (narrow set predating Req 22, A-47).',
  },
  {
    component: 'orphan-sweeper',
    actions: [DDB.get, DDB.query],
    resources: [table('projects')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-011',
    reason: 'Read the Projects_Table to decide which artifacts are orphaned.',
  },
  {
    // IAM audit: `reportIdsOf` queries the ProjectItemsIndex (an index ARN is a
    // separate resource) and batch-reads the EVALREQ# items it finds.
    component: 'orphan-sweeper',
    actions: [DDB.query],
    resources: [table('projects', 'ProjectItemsIndex')],
    conditions: leadingKeys('PROJECTITEMS#*'),
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-011',
    reason: 'Enumerate one project\u2019s items by ProjectItemsPK (domain/sweeper.ts).',
  },
  {
    component: 'orphan-sweeper',
    actions: [DDB.batchGet],
    resources: [table('projects')],
    conditions: leadingKeys('EVALREQ#*'),
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-011',
    reason: 'Batch-read the EVALREQ# request items found through the index (domain/sweeper.ts).',
  },
  {
    component: 'network-prep-failure',
    actions: [DDB.update],
    resources: [table('projects')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-009',
    reason: 'Mark the network preparation failed on the Projects_Table.',
  },
  {
    // IR-037: `failDefaultDemandOfBuild` (domain/default-demand.ts) reads the build item, the zone
    // set pointer and the study area (GetItem), then moves `defaultDemand` to FAILED (UpdateItem).
    // Every item is on `PROJECT#<id>`.
    component: 'demand-build-failure',
    actions: [DDB.get, DDB.update],
    resources: [table('projects')],
    conditions: PROJECT_CONDITION,
    requestingSpec: 'synthetic-demand',
    requestId: 'IR-037',
    reason:
      'Mark the demand build failed, and its default demand FAILED, on the Projects_Table (GetItem build, zone set pointer and area; UpdateItem build and area).',
  },
  ...defaultDemandEntries('default-demand'),
  pipelineAccessEntry('default-demand'),
  idempotencyEntry('default-demand'),
  ...defaultDemandEntries('default-demand-trigger'),

  // Simulation --------------------------------------------------------------
  {
    component: 'run-create',
    actions: [DDB.get, DDB.query],
    resources: [table('projects')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Read the Projects_Table to authorize a run.',
  },
  {
    // A-48 (3.15, SR-13): ConditionCheckItem on projects with LeadingKeys PROJECT#*.
    component: 'run-create',
    actions: [DDB.conditionCheck],
    resources: [table('projects')],
    conditions: PROJECT_CONDITION,
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Condition-check the project item within its partition (3.15, SR-13).',
  },
  {
    component: 'run-create',
    actions: [DDB.get, DDB.query, DDB.put, DDB.update],
    resources: [table('simulations'), table('simulations', 'GSI1')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Create and track the run record on the Simulations_Table.',
  },
  {
    component: 'run-create',
    actions: [S3A.get],
    resources: [
      s3('scenarioVersion'),
      s3('networkRevision/*/manifest.json'),
      s3('demand/*/manifest.json'),
    ],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Read the version, network manifest and demand manifest for fingerprinting.',
  },
  {
    component: 'run-create',
    actions: [S3A.put],
    resources: [s3('runInputs')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Write the run input bundle.',
  },
  {
    // SR-02 (1.11): remove the run input bundle when the run cannot be started.
    component: 'run-create',
    actions: [S3A.del],
    resources: [s3('runInputs')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Delete the run input bundle of a run that failed to start (SR-02, 1.11).',
  },
  {
    // SR-02 (4.1): run-create publishes the CREATED / start-failure status.
    component: 'run-create',
    actions: ['iot:Publish'],
    resources: [{ kind: 'iotTopic', pattern: 'topic/simtj/<env>/projects/*/runs/*' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Publish the created or start-failed run status (SR-02, 12.3).',
  },
  {
    component: 'run-create',
    actions: ['ssm:GetParameter'],
    resources: [limits('ALL'), { kind: 'fallbackFlag' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Read all limits and the fallback flag to gate a run.',
  },
  {
    component: 'run-create',
    actions: ['states:StartExecution'],
    resources: [{ kind: 'stateMachine', name: 'run' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Start the run workflow.',
  },
  {
    component: 'run-read',
    actions: [DDB.get, DDB.query],
    resources: [table('projects'), table('simulations'), table('simulations', 'GSI1')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Read project and run records to serve run reads.',
  },
  {
    component: 'run-read',
    actions: [S3A.get],
    resources: [s3('runOutputs')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Presign run output reads.',
  },
  {
    component: 'run-read',
    actions: ['ssm:GetParameter'],
    resources: [{ kind: 'fallbackFlag' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Read the fallback flag for degraded-mode responses.',
  },
  {
    component: 'run-cancel',
    actions: [DDB.get, DDB.query],
    resources: [table('projects')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Read the Projects_Table to authorize a cancel.',
  },
  {
    component: 'run-cancel',
    actions: [DDB.get, DDB.update],
    resources: [table('simulations')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Update the run record on cancel.',
  },
  {
    component: 'run-cancel',
    actions: ['states:StopExecution'],
    resources: [{ kind: 'execution', machine: 'run' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Stop the run execution.',
  },
  {
    component: 'run-cancel',
    actions: ['ecs:StopTask'],
    resources: [{ kind: 'ecsTask', cluster: 'sim' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Stop the SUMO task in the sim cluster.',
  },
  {
    // SR-04 (4.1, 4.3): run-cancel writes CANCELLED and publishes it.
    component: 'run-cancel',
    actions: ['iot:Publish'],
    resources: [{ kind: 'iotTopic', pattern: 'topic/simtj/<env>/projects/*/runs/*' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Publish the cancelled run status (SR-04, 12.3).',
  },
  {
    component: 'run-validator',
    actions: [DDB.get, DDB.update],
    resources: [table('simulations')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Update the run record after validation.',
  },
  {
    component: 'run-validator',
    actions: [DDB.get],
    resources: [table('projects')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Read the Projects_Table during validation.',
  },
  {
    component: 'run-validator',
    actions: [S3A.get],
    resources: [s3('runInputs'), s3('scenarioVersion'), s3('networkRevision'), s3('demand')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Read run inputs and source artifacts to validate the manifest.',
  },
  {
    component: 'run-validator',
    actions: ['iot:Publish'],
    resources: [{ kind: 'iotTopic', pattern: 'topic/simtj/<env>/projects/*/runs/*' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Publish run status to the run topics of this Environment (12.3).',
  },
  {
    component: 'run-finalizer',
    actions: [DDB.get, DDB.update],
    resources: [table('simulations')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Finalize the run record.',
  },
  {
    component: 'run-finalizer',
    actions: [S3A.get],
    resources: [s3('runOutputs'), s3('runInputs')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Read run outputs and inputs to validate the result manifest.',
  },
  {
    component: 'run-finalizer',
    actions: [S3A.get],
    resources: [s3('networkRevision/*/network-geometry.json')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-042',
    reason:
      'Read the network revision display geometry to cross-check signal tlsIds (signals.ts readGeometryTlsIds). A missing object reads as 404 through the IR-041 keyless ListBucket.',
  },
  missingKeyListEntry(
    'run-finalizer',
    'Absent runner-failure.json and absent run outputs read as 404 (expected on non-engine failures), not 403 (keyless ListBucket, Null s3:prefix).',
  ),
  {
    // SR-05 (17.2): the Fargate ARM64 list prices for the cost estimate.
    component: 'run-finalizer',
    actions: ['ssm:GetParameter'],
    resources: [limits(['fargateArm64VcpuHourUsd', 'fargateArm64GbHourUsd'])],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Read the Fargate ARM64 price parameters for run measurements (SR-05).',
  },
  {
    component: 'run-finalizer',
    actions: ['iot:Publish'],
    resources: [{ kind: 'iotTopic', pattern: 'topic/simtj/<env>/projects/*/runs/*' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Publish the terminal run status (12.3).',
  },
  {
    component: 'run-failure-handler',
    actions: [DDB.get, DDB.update],
    resources: [table('simulations')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Mark the run failed.',
  },
  {
    // SR-03 (6.9): stop a task that outlived its step timeout.
    component: 'run-failure-handler',
    actions: ['ecs:StopTask'],
    resources: [{ kind: 'ecsTask', cluster: 'sim' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Stop the SUMO task in the sim cluster after States.Timeout (SR-03, 6.9).',
  },
  {
    // SR-05 (17.2): the Fargate ARM64 list prices for the cost estimate.
    component: 'run-failure-handler',
    actions: ['ssm:GetParameter'],
    resources: [limits(['fargateArm64VcpuHourUsd', 'fargateArm64GbHourUsd'])],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Read the Fargate ARM64 price parameters for run measurements (SR-05).',
  },
  {
    component: 'run-failure-handler',
    actions: ['iot:Publish'],
    resources: [{ kind: 'iotTopic', pattern: 'topic/simtj/<env>/projects/*/runs/*' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Publish the failed run status (12.3).',
  },
  {
    component: 'run-reconciler',
    actions: [DDB.get, DDB.update],
    resources: [table('simulations')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Reconcile stuck run records.',
  },
  {
    component: 'run-reconciler',
    actions: ['states:DescribeExecution'],
    resources: [{ kind: 'execution', machine: 'run' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Describe run executions to reconcile state.',
  },
  {
    component: 'run-reconciler',
    actions: ['iot:Publish'],
    resources: [{ kind: 'iotTopic', pattern: 'topic/simtj/<env>/projects/*/runs/*' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Publish reconciled run status (12.3).',
  },

  // Comparison --------------------------------------------------------------
  {
    // GetItem only (no table-level Query, no Scan, no BatchGetItem): the
    // comparison list is a GSI1 query below, everything else is a keyed read.
    component: 'comparison',
    actions: [DDB.get],
    resources: [table('projects'), table('simulations')],
    requestingSpec: 'scenario-comparison',
    requestId: 'IR-014',
    reason: 'Read project and run records to gate comparability.',
  },
  {
    // A-48 (3.17): comparison list on projects/GSI1 (GSI1PK PROJECT#<id>#COMPARISONS).
    component: 'comparison',
    actions: [DDB.query],
    resources: [table('projects', 'GSI1')],
    requestingSpec: 'scenario-comparison',
    requestId: 'IR-014',
    reason: 'List comparison pointers on the Projects_Table GSI1 (3.17).',
  },
  {
    component: 'comparison',
    actions: [DDB.put],
    resources: [table('projects')],
    requestingSpec: 'scenario-comparison',
    requestId: 'IR-014',
    reason: 'Write the comparison pointer item.',
  },
  {
    // A-48 (3.15): ConditionCheckItem on projects with LeadingKeys PROJECT#*.
    component: 'comparison',
    actions: [DDB.conditionCheck],
    resources: [table('projects')],
    conditions: PROJECT_CONDITION,
    requestingSpec: 'scenario-comparison',
    requestId: 'IR-014',
    reason: 'Condition-check the project item within its partition (3.15).',
  },
  {
    component: 'comparison',
    actions: [S3A.get],
    resources: [
      s3('runOutputs/manifest.json'),
      s3('runOutputs/metrics.json'),
      s3('demand/*/manifest.json'),
      s3('comparisonResult'),
    ],
    requestingSpec: 'scenario-comparison',
    requestId: 'IR-014',
    reason: 'Read run manifests, metrics and the demand manifest to compute deltas.',
  },
  {
    component: 'comparison',
    actions: [S3A.put],
    resources: [s3('comparisonResult')],
    requestingSpec: 'scenario-comparison',
    requestId: 'IR-014',
    reason: 'Write the comparison result.',
  },
  {
    // A-48 (3.16): Self_Cleanup delete of its own result only.
    component: 'comparison',
    actions: [S3A.del],
    resources: [s3('comparisonResult')],
    requestingSpec: 'scenario-comparison',
    requestId: 'IR-014',
    reason: 'Self-cleanup of a stranded comparison result after a failed condition check (3.16).',
  },

  // Realtime ----------------------------------------------------------------
  {
    component: 'iot-authorizer',
    actions: [DDB.get],
    resources: [table('simulations'), table('projects')],
    requestingSpec: 'realtime-mqtt',
    requestId: 'IR-013',
    reason: 'Authorize MQTT topic subscriptions against both tables (12.x).',
  },

  // AI ----------------------------------------------------------------------
  // `helper` (IR-045): forwards to the planning runtime; no data of its own. The project-scoped
  // access read is one BatchGetItem; chat and memory clear are idempotent routes.
  pipelineAccessEntry('helper'),
  idempotencyEntry('helper'),
  {
    component: 'helper',
    actions: ['bedrock-agentcore:InvokeAgentRuntime'],
    resources: [{ kind: 'agentRuntime', id: 'planning' }],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-045',
    reason: 'Invoke the planning runtime and its endpoints only (3.9).',
  },
  // `helper` persists a Helper_Proposal (Requirement 17, tasks 18.1 and 18.2). The artifact is the
  // `aiResultKey` object; the pointer and the daily counter are written in one transaction, so
  // each item needs its own leading-keys-scoped action (no ConditionCheckItem is used).
  {
    component: 'helper',
    actions: [S3A.put],
    resources: [s3('planningResult')],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-046',
    reason: 'Write the Helper_Proposal artifact (aiResultKey only, put-if-absent).',
  },
  {
    // The key it wrote: cleanup of this call's artifact after a cancelled transaction.
    component: 'helper',
    actions: [S3A.del],
    resources: [s3('planningResult')],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-046',
    reason: 'Self-cleanup of the artifact this call wrote when the pointer transaction cancels.',
  },
  {
    component: 'helper',
    actions: [DDB.put],
    resources: [table('projects')],
    conditions: leadingKeys('PROPOSAL#*'),
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-046',
    reason:
      'Conditional PutItem of the PROPOSAL# pointer (attribute_not_exists) in the persist transaction.',
  },
  {
    component: 'helper',
    actions: [DDB.update],
    resources: [table('projects')],
    conditions: leadingKeys('AIRATE#*'),
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-047',
    reason:
      'Increment the AIRATE#<sub>/DAY# counter in the same transaction as the pointer (Req 9 condition).',
  },
  {
    component: 'helper',
    actions: ['ssm:GetParameter'],
    resources: [limits(['maxAiRequestsPerUserPerDay'])],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-047',
    reason: 'Read the AI request rate limit for the Helper_Proposal daily count.',
  },
  // `helper` persist-path reads (IR-048), mirroring the `approval` reads (A-48, 3.14) but scoped
  // to the exact keys: the scenario/version items, the proposal item, the proposal artifact,
  // the network id index and roads, and the source version patch set. No ListBucket: `approval`
  // holds none either.
  {
    component: 'helper',
    actions: [DDB.get],
    resources: [table('projects')],
    conditions: leadingKeys('PROJECT#*', 'SCENARIO#*', 'PROPOSAL#*'),
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-048',
    reason:
      'GetItem of the project, scenario version and PROPOSAL#/META items the Helper_Proposal persist path reads.',
  },
  {
    component: 'helper',
    actions: [S3A.get],
    resources: [
      s3('planningResult'),
      s3('networkRevision/*/network-id-index.json'),
      s3('networkRevision/*/roads.geojson'),
      s3('scenarioVersion/*/interventions.json'),
    ],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-048',
    reason:
      'Read the proposal artifact, the network id index and roads, and the source-version patch set.',
  },
  // `helper` Spín delegation gateway and Recommendation records (IR-049). IAM cannot narrow the
  // sort key, so the code alone limits the Recommendation writes to RECOMMENDATION# and RECSRC#.
  {
    component: 'helper',
    actions: ['lambda:InvokeFunction'],
    resources: [
      { kind: 'function', id: 'planning-api' },
      { kind: 'function', id: 'evaluation-api' },
    ],
    requestingSpec: 'spin-agent-delegation',
    requestId: 'IR-049',
    reason:
      'Invoke the planning and evaluation request Lambdas as the caller (delegation gateway).',
  },
  {
    component: 'helper',
    actions: [DDB.get],
    resources: [table('simulations')],
    conditions: leadingKeys('RUN#*'),
    requestingSpec: 'spin-agent-delegation',
    requestId: 'IR-049',
    reason: 'GetItem of the RUN# manifest item the delegation gateway reads.',
  },
  {
    component: 'helper',
    actions: [DDB.query],
    resources: [table('simulations', 'GSI1')],
    conditions: leadingKeys('SCENARIO#*'),
    requestingSpec: 'spin-agent-delegation',
    requestId: 'IR-049',
    reason: 'Query the scenario run listing on GSI1 for the delegation gateway.',
  },
  {
    component: 'helper',
    actions: [DDB.get],
    resources: [table('projects')],
    conditions: leadingKeys('COMPARISON#*'),
    requestingSpec: 'spin-agent-delegation',
    requestId: 'IR-049',
    reason: 'GetItem of the COMPARISON# META item the delegation gateway reads.',
  },
  {
    component: 'helper',
    actions: [DDB.query],
    resources: [table('projects', 'GSI1')],
    // The gateway only reads the comparison list partition (GSI1PK PROJECT#<id>#COMPARISONS).
    conditions: leadingKeys('PROJECT#*#COMPARISONS'),
    requestingSpec: 'spin-agent-delegation',
    requestId: 'IR-049',
    reason: 'Query the project comparison listing on GSI1 for the delegation gateway.',
  },
  {
    component: 'helper',
    actions: [DDB.query],
    resources: [table('projects')],
    conditions: leadingKeys('PROJECT#*', 'EVALKEY#*'),
    requestingSpec: 'spin-agent-delegation',
    requestId: 'IR-049',
    reason: 'Query the Recommendation list and the EVALKEY# report list for the gateway.',
  },
  {
    component: 'helper',
    actions: [DDB.put],
    resources: [table('projects')],
    conditions: leadingKeys('PROJECT#*'),
    requestingSpec: 'spin-agent-delegation',
    requestId: 'IR-049',
    reason:
      'PutItem inside the TransactWriteItems that creates a Recommendation and its RECSRC# item.',
  },
  {
    component: 'helper',
    actions: [DDB.del],
    resources: [table('projects')],
    conditions: leadingKeys('PROJECT#*'),
    requestingSpec: 'spin-agent-delegation',
    requestId: 'IR-049',
    reason:
      'DeleteItem of a Recommendation and its RECSRC# item. Reads reuse the IR-048 GetItem grant.',
  },
  {
    component: 'planning-api',
    actions: [DDB.get, DDB.query, DDB.put, DDB.update],
    resources: [table('projects')],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason:
      'Record a planning request; UpdateItem is the per-user rate counter and the QUEUED/RUNNING to FAILED writes.',
  },
  {
    component: 'planning-api',
    actions: [S3A.get],
    resources: [s3('planningResult')],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason: 'GET of a SUCCEEDED request reads its proposal artifact (api/view.py).',
  },
  {
    component: 'planning-api',
    actions: [DDB.conditionCheck],
    resources: [table('projects')],
    conditions: PROJECT_CONDITION,
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason: 'Condition-check the project item within its partition (3.15).',
  },
  {
    component: 'planning-api',
    actions: ['ssm:GetParameter'],
    resources: [limits(['maxAiRequestsPerUserPerDay'])],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason: 'Read the AI request rate limit.',
  },
  {
    component: 'planning-api',
    actions: ['lambda:InvokeFunction'],
    resources: [{ kind: 'function', id: 'planning-worker' }],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason: 'Invoke the planning worker asynchronously.',
  },
  {
    component: 'planning-worker',
    actions: [DDB.get, DDB.update, DDB.put],
    resources: [table('projects')],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason:
      'Record the planning result; the persist transaction also Puts the PROPOSAL# pointer item (worker/persist.py).',
  },
  {
    component: 'planning-worker',
    actions: [S3A.get],
    resources: [s3('networkRevision/*/network-id-index.json')],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason: 'Load the network id index to validate candidate operations (PA-7).',
  },
  {
    component: 'planning-worker',
    actions: [DDB.conditionCheck],
    resources: [table('projects')],
    conditions: PROJECT_CONDITION,
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason: 'Condition-check the project item within its partition (3.15).',
  },
  {
    component: 'planning-worker',
    actions: [S3A.put],
    resources: [s3('planningResult')],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason: 'Write the planning proposal artifact (aiResultKey only, never an evaluation report).',
  },
  {
    // A-48 (3.16): Self_Cleanup delete of its own result only.
    component: 'planning-worker',
    actions: [S3A.del],
    resources: [s3('planningResult')],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason: 'Self-cleanup of a stranded planning result after a failed condition check (3.16).',
  },
  {
    component: 'planning-worker',
    actions: ['bedrock-agentcore:InvokeAgentRuntime'],
    resources: [{ kind: 'agentRuntime', id: 'planning' }],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason: 'Invoke the planning runtime and its endpoints only (3.9).',
  },
  {
    component: 'planning-worker',
    actions: ['ssm:GetParameter'],
    resources: [{ kind: 'apiBaseUrlParameter', agent: 'planning' }],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason: 'Read the planning API base URL parameter.',
  },
  {
    component: 'evaluation-api',
    actions: [DDB.get, DDB.query, DDB.put, DDB.update],
    resources: [table('projects')],
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason:
      'Record an evaluation request; UpdateItem is the invoke-failure and stale-request FAILED writes.',
  },
  {
    component: 'evaluation-api',
    actions: [S3A.get],
    resources: [s3('evaluationReport')],
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason: 'GET of a SUCCEEDED request reads its report artifact (api/view.py).',
  },
  {
    component: 'evaluation-api',
    actions: [DDB.conditionCheck],
    resources: [table('projects')],
    conditions: PROJECT_CONDITION,
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason: 'Condition-check the project item within its partition (3.15).',
  },
  {
    component: 'evaluation-api',
    actions: ['ssm:GetParameter'],
    resources: [limits(['maxAiRequestsPerUserPerDay'])],
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason: 'Read the AI request rate limit.',
  },
  {
    component: 'evaluation-api',
    actions: ['ssm:GetParameter'],
    resources: [{ kind: 'apiBaseUrlParameter', agent: 'evaluation' }],
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason: 'Read the evaluation API base URL parameter (api/handler.py _build_deps).',
  },
  {
    component: 'evaluation-api',
    actions: ['lambda:InvokeFunction'],
    resources: [{ kind: 'function', id: 'evaluation-worker' }],
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason: 'Invoke the evaluation worker asynchronously.',
  },
  {
    component: 'evaluation-worker',
    actions: [DDB.get, DDB.update, DDB.put],
    resources: [table('projects')],
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason:
      'Record the evaluation result; the persist transaction also Puts the evaluation-key and list entries (worker/persist.py).',
  },
  {
    component: 'evaluation-worker',
    actions: [DDB.conditionCheck],
    resources: [table('projects')],
    conditions: PROJECT_CONDITION,
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason: 'Condition-check the project item within its partition (3.15).',
  },
  {
    component: 'evaluation-worker',
    actions: [S3A.get],
    resources: [s3('comparison')],
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason: 'Read the comparison result the evaluation narrative cites.',
  },
  {
    component: 'evaluation-worker',
    actions: [S3A.put],
    resources: [s3('planningResult'), s3('evaluationReport')],
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason:
      'Write its request result (aiResultKey) and the evaluation report (evaluationReportKey) only.',
  },
  {
    // A-48 (3.16): Self_Cleanup delete of its own report only.
    component: 'evaluation-worker',
    actions: [S3A.del],
    resources: [s3('evaluationReport')],
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason: 'Self-cleanup of a stranded evaluation report after a failed condition check (3.16).',
  },
  {
    component: 'evaluation-worker',
    actions: ['bedrock-agentcore:InvokeAgentRuntime'],
    resources: [{ kind: 'agentRuntime', id: 'evaluation' }],
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason: 'Invoke the evaluation runtime and its endpoints only (3.9).',
  },
  {
    component: 'evaluation-worker',
    actions: ['ssm:GetParameter'],
    resources: [{ kind: 'apiBaseUrlParameter', agent: 'evaluation' }],
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason: 'Read the evaluation API base URL parameter.',
  },

  // SUMO task and execution -------------------------------------------------
  {
    component: 'sumo-task',
    actions: [S3A.get],
    resources: [s3('networkRevision'), s3('scenarioVersion'), s3('demand'), s3('runInputs')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Read the run inputs and source artifacts to run SUMO.',
  },
  {
    component: 'sumo-task',
    actions: [S3A.put],
    resources: [s3('runOutputs')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Write run outputs.',
  },
  {
    component: 'sumo-task',
    actions: [DDB.update],
    resources: [table('simulations')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Update the run record with progress.',
  },
  {
    component: 'sumo-task',
    actions: ['iot:Publish'],
    resources: [{ kind: 'iotTopic', pattern: 'topic/simtj/<env>/projects/*/runs/*' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Publish run telemetry to this Environment\u2019s run topics (3.4, 12.3).',
  },
  // IR-013: no `iot:Connect` here. The runner publishes through the IoT Core
  // data-plane HTTPS `Publish` API (`iot:Publish` above), which opens no MQTT
  // connection, so a client-id grant would be unused.
  {
    component: 'sumo-execution',
    actions: [...ECR_PULL],
    resources: [{ kind: 'ecrRepo', repo: 'sumo' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Pull the SUMO image for the task (3.5).',
  },

  // Network-prep task and execution ----------------------------------------
  {
    component: 'network-prep-task',
    actions: [S3A.get, S3A.put],
    resources: [s3('networkRevision')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-009',
    reason: 'Read and write the network revision artifacts.',
  },
  {
    component: 'network-prep-task',
    actions: [DDB.get, DDB.update],
    resources: [table('projects')],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-009',
    reason: 'Update the Projects_Table with preparation progress.',
  },
  {
    component: 'network-prep-task',
    actions: [S3A.get],
    resources: [
      s3('transitCatalogOriginalRoutes'),
      s3('transitStopCatalogManifest'),
      s3('transitStopCatalogStops'),
    ],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-044',
    reason:
      'Read the citywide transit catalog original routes and the stop catalog to inject catalog routes as base transit routes at network prep.',
  },
  {
    component: 'network-prep-task',
    actions: ['ssm:GetParameter'],
    resources: [limits(['maxNetworkEdges', 'maxPreparationSeconds'])],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-009',
    reason: 'Read the network-preparation limits.',
  },
  {
    component: 'network-prep-execution',
    actions: [...ECR_PULL],
    resources: [{ kind: 'ecrRepo', repo: 'sumo' }],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-009',
    reason: 'Pull the SUMO image for the network-prep task.',
  },

  // Demand-build task and execution ----------------------------------------
  {
    component: 'demand-build-task',
    actions: [S3A.get],
    resources: [s3('demandBuild'), s3('networkRevision'), s3('zoneSet')],
    requestingSpec: 'synthetic-demand',
    requestId: 'IR-010',
    reason: 'Read demand-build inputs and source artifacts.',
  },
  {
    component: 'demand-build-task',
    actions: [S3A.put],
    resources: [s3('demand')],
    requestingSpec: 'synthetic-demand',
    requestId: 'IR-010',
    reason: 'Write the synthetic demand revision.',
  },
  {
    // X-02 (synthetic-demand): the builder removes its own partial objects.
    component: 'demand-build-task',
    actions: [S3A.del],
    resources: [s3('demand')],
    requestingSpec: 'synthetic-demand',
    requestId: 'IR-010',
    reason: 'Delete a partially written demand revision object on failure (X-02).',
  },
  {
    component: 'demand-build-task',
    actions: [DDB.get, DDB.query, DDB.put, DDB.update],
    resources: [table('projects')],
    requestingSpec: 'synthetic-demand',
    requestId: 'IR-010',
    reason: 'Record the demand revision on the Projects_Table.',
  },
  {
    // A-48 (3.15): ConditionCheckItem on projects with LeadingKeys PROJECT#*.
    component: 'demand-build-task',
    actions: [DDB.conditionCheck],
    resources: [table('projects')],
    conditions: PROJECT_CONDITION,
    requestingSpec: 'synthetic-demand',
    requestId: 'IR-010',
    reason: 'Condition-check the project item within its partition (3.15).',
  },
  {
    component: 'demand-build-task',
    actions: ['ssm:GetParameter'],
    resources: [
      limits([
        'maxDemandTrips',
        'maxDemandWindowSeconds',
        'maxDemandBuildSeconds',
        'maxUnroutableFraction',
      ]),
    ],
    requestingSpec: 'synthetic-demand',
    requestId: 'IR-010',
    reason: 'Read the demand-build limits.',
  },
  {
    component: 'demand-build-execution',
    actions: [...ECR_PULL],
    resources: [{ kind: 'ecrRepo', repo: 'sumo' }],
    requestingSpec: 'synthetic-demand',
    requestId: 'IR-010',
    reason: 'Pull the SUMO image for the demand-build task.',
  },

  // State machines ----------------------------------------------------------
  {
    component: 'run-machine',
    actions: ['ecs:RunTask'],
    resources: [{ kind: 'ecsTaskDef', job: 'sumo' }],
    conditions: { ArnEquals: { 'ecs:cluster': SIM_CLUSTER_ARN_SENTINEL } },
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Run the SUMO task in the sim cluster (3.6).',
  },
  {
    component: 'run-machine',
    actions: ['iam:PassRole'],
    resources: [
      { kind: 'role', of: 'sumo-task' },
      { kind: 'role', of: 'sumo-execution' },
    ],
    conditions: { StringEquals: { 'iam:PassedToService': 'ecs-tasks.amazonaws.com' } },
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Pass the SUMO task and execution roles to ECS (3.6).',
  },
  {
    component: 'run-machine',
    actions: ['ecs:StopTask', 'ecs:DescribeTasks'],
    resources: [{ kind: 'ecsTask', cluster: 'sim' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Stop and describe the SUMO task (3.6).',
  },
  {
    component: 'run-machine',
    actions: ['ecs:TagResource'],
    resources: [{ kind: 'ecsTask', cluster: 'sim' }],
    conditions: { StringEquals: { 'ecs:CreateAction': 'RunTask' } },
    requestingSpec: 'infrastructure-security',
    requestId: 'IR-041',
    reason:
      'Tag the SUMO task at RunTask time (simtj:runId, simtj:correlationId; tag-on-create only).',
  },
  {
    component: 'run-machine',
    actions: ['events:PutTargets', 'events:PutRule', 'events:DescribeRule'],
    resources: [{ kind: 'sfnEcsRule' }],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Manage the Step Functions ECS-task event rule (3.6).',
  },
  {
    component: 'run-machine',
    actions: ['lambda:InvokeFunction'],
    resources: [
      { kind: 'function', id: 'run-validator' },
      { kind: 'function', id: 'run-finalizer' },
      { kind: 'function', id: 'run-failure-handler' },
    ],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Invoke the run lifecycle functions (3.6).',
  },
  {
    component: 'run-machine',
    actions: [DDB.update],
    resources: [table('simulations')],
    requestingSpec: 'simulation-lifecycle',
    requestId: 'IR-012',
    reason: 'Update the run record from the machine (3.6).',
  },
  {
    component: 'network-prep-machine',
    actions: ['ecs:RunTask'],
    resources: [{ kind: 'ecsTaskDef', job: 'network-prep' }],
    conditions: { ArnEquals: { 'ecs:cluster': SIM_CLUSTER_ARN_SENTINEL } },
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-009',
    reason: 'Run the network-prep task (3.6).',
  },
  {
    component: 'network-prep-machine',
    actions: ['iam:PassRole'],
    resources: [
      { kind: 'role', of: 'network-prep-task' },
      { kind: 'role', of: 'network-prep-execution' },
    ],
    conditions: { StringEquals: { 'iam:PassedToService': 'ecs-tasks.amazonaws.com' } },
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-009',
    reason: 'Pass the network-prep roles to ECS.',
  },
  {
    component: 'network-prep-machine',
    actions: ['ecs:StopTask', 'ecs:DescribeTasks'],
    resources: [{ kind: 'ecsTask', cluster: 'sim' }],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-009',
    reason: 'Stop and describe the network-prep task.',
  },
  {
    component: 'network-prep-machine',
    actions: ['events:PutTargets', 'events:PutRule', 'events:DescribeRule'],
    resources: [{ kind: 'sfnEcsRule' }],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-009',
    reason: 'Manage the ECS-task event rule.',
  },
  {
    component: 'network-prep-machine',
    actions: ['lambda:InvokeFunction'],
    resources: [{ kind: 'function', id: 'network-prep-failure' }],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-009',
    reason: 'Invoke the network-prep failure function.',
  },
  {
    component: 'network-prep-machine',
    actions: ['lambda:InvokeFunction'],
    resources: [{ kind: 'function', id: 'default-demand-trigger' }],
    requestingSpec: 'geospatial-persistence',
    requestId: 'IR-037',
    reason: 'Invoke the default demand trigger after the preparation task succeeds (D-15).',
  },
  {
    component: 'demand-build-machine',
    actions: ['ecs:RunTask'],
    resources: [{ kind: 'ecsTaskDef', job: 'demand-build' }],
    conditions: { ArnEquals: { 'ecs:cluster': SIM_CLUSTER_ARN_SENTINEL } },
    requestingSpec: 'synthetic-demand',
    requestId: 'IR-010',
    reason: 'Run the demand-build task (3.6).',
  },
  {
    component: 'demand-build-machine',
    actions: ['iam:PassRole'],
    resources: [
      { kind: 'role', of: 'demand-build-task' },
      { kind: 'role', of: 'demand-build-execution' },
    ],
    conditions: { StringEquals: { 'iam:PassedToService': 'ecs-tasks.amazonaws.com' } },
    requestingSpec: 'synthetic-demand',
    requestId: 'IR-010',
    reason: 'Pass the demand-build roles to ECS.',
  },
  {
    component: 'demand-build-machine',
    actions: ['ecs:StopTask', 'ecs:DescribeTasks'],
    resources: [{ kind: 'ecsTask', cluster: 'sim' }],
    requestingSpec: 'synthetic-demand',
    requestId: 'IR-010',
    reason: 'Stop and describe the demand-build task.',
  },
  {
    component: 'demand-build-machine',
    actions: ['events:PutTargets', 'events:PutRule', 'events:DescribeRule'],
    resources: [{ kind: 'sfnEcsRule' }],
    requestingSpec: 'synthetic-demand',
    requestId: 'IR-010',
    reason: 'Manage the ECS-task event rule.',
  },
  {
    component: 'demand-build-machine',
    actions: ['lambda:InvokeFunction'],
    resources: [{ kind: 'function', id: 'demand-build-failure' }],
    requestingSpec: 'synthetic-demand',
    requestId: 'IR-010',
    reason: 'Invoke the demand-build failure function.',
  },

  // AgentCore runtimes ------------------------------------------------------
  {
    component: 'planning-runtime',
    actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
    resources: [{ kind: 'bedrockModels' }],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason: 'Invoke the allowlisted Bedrock models (13.1, 13.5).',
  },
  {
    component: 'planning-runtime',
    actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
    resources: [{ kind: 'helperBedrockModels' }],
    // The call is allowed only when it names the pinned Helper guardrail version.
    conditions: {
      StringEquals: { 'bedrock:GuardrailIdentifier': HELPER_GUARDRAIL_VERSION_ARN_SENTINEL },
    },
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-045',
    reason:
      'Invoke the AI Helper model: its inference profile and the foundation models it routes to. Allowed only with the pinned Helper guardrail version.',
  },
  {
    component: 'planning-runtime',
    actions: ['bedrock:ApplyGuardrail'],
    resources: [{ kind: 'helperGuardrail' }],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-045',
    reason: 'Apply the AI Helper guardrail; its ARN only.',
  },
  {
    component: 'planning-runtime',
    actions: [...HELPER_MEMORY_ACTIONS],
    resources: [{ kind: 'helperMemory' }],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-045',
    reason: 'Read and write the AI Helper conversation memory; the Memory ARN only.',
  },
  {
    component: 'planning-runtime',
    actions: [...ECR_PULL],
    resources: [{ kind: 'ecrRepo', repo: 'planning' }],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason: 'Pull its own container image.',
  },
  {
    component: 'planning-runtime',
    actions: ['ssm:GetParameter'],
    resources: [{ kind: 'apiBaseUrlParameter', agent: 'planning' }],
    requestingSpec: 'ai-planning-agent',
    requestId: 'IR-015',
    reason: 'Read its API base URL. No S3, no DynamoDB (13.1, 13.5).',
  },
  {
    component: 'evaluation-runtime',
    actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
    resources: [{ kind: 'bedrockModels' }],
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason: 'Invoke the allowlisted Bedrock models (13.1, 13.5).',
  },
  {
    component: 'evaluation-runtime',
    actions: [...ECR_PULL],
    resources: [{ kind: 'ecrRepo', repo: 'evaluation' }],
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason: 'Pull its own container image.',
  },
  {
    component: 'evaluation-runtime',
    actions: ['ssm:GetParameter'],
    resources: [{ kind: 'apiBaseUrlParameter', agent: 'evaluation' }],
    requestingSpec: 'ai-evaluation-agent',
    requestId: 'IR-016',
    reason: 'Read its API base URL. No S3, no DynamoDB (13.1, 13.5).',
  },
];

// ---------------------------------------------------------------------------
// The permission linter (`lintPermissions`, task 4.4)
// ---------------------------------------------------------------------------
//
// `lintPermissions` runs the design "Lint rules" over `PERMISSIONS` as data,
// before any ARN is rendered, so a forbidden grant is caught at `loadConfig`
// time rather than at synth. Each rule here is one independent predicate over
// the entry list; the property and example tests (4.5, 4.9) compare this
// function with reference predicates and with mutated tables. `loadConfig`
// calls `lintPermissions(PERMISSIONS, cfg)` and turns any violation into
// `ConfigError('INVALID', 'permissions')`.
//
// The linter is deliberately independent of `toPolicyStatements`: it reads the
// declarative `actions`/`resources`/`conditions`/`component` fields directly,
// so a bug in the renderer cannot hide a forbidden grant from the linter and
// vice versa.

/** The set of AWS services whose actions may never carry a `*` (design NO_SERVICE_WILDCARD). */
const WILDCARD_FORBIDDEN_SERVICES = new Set([
  's3',
  'dynamodb',
  'iot',
  'bedrock',
  'bedrock-agentcore',
]);

/**
 * The roles that may hold a narrow `s3:DeleteObject`, and the exact set of
 * `S3_PATTERNS` names each may delete on (design PROJECT_DELETE_EXCLUSIVE):
 * `orphan-sweeper` on three area/scenario patterns (A-47), and each Self_Cleanup
 * writer on the one key kind it writes (3.16). Every other role: none. The
 * `project-delete-worker` is handled separately, as it alone may delete on the
 * whole-project `project` pattern.
 */
const ALLOWED_NARROW_DELETE: Readonly<Record<string, ReadonlySet<S3PatternName>>> = {
  'orphan-sweeper': new Set<S3PatternName>(['networkRevision', 'zoneSet', 'scenarioVersion']),
  comparison: new Set<S3PatternName>(['comparisonResult']),
  // SR-02 (simulation-lifecycle 1.11): run-create removes the input bundle of a run
  // that could not be started. X-02 (synthetic-demand): the demand builder removes
  // its own partial objects. Both are Self_Cleanup on the one key kind they write.
  'run-create': new Set<S3PatternName>(['runInputs']),
  'demand-build-task': new Set<S3PatternName>(['demand']),
  'planning-worker': new Set<S3PatternName>(['planningResult']),
  helper: new Set<S3PatternName>(['planningResult']),
  'evaluation-worker': new Set<S3PatternName>(['evaluationReport']),
};

/** The roles that must carry the leading-keys condition on a projects ConditionCheckItem (3.15). */
const PROJECT_CONDITION_ROLES: ReadonlySet<RoleId> = new Set<RoleId>([
  'demand-build-task',
  'comparison',
  'planning-api',
  'planning-worker',
  'evaluation-api',
  'evaluation-worker',
  'run-create',
]);

/** The AgentCore invoker roles (two workers and the Helper API) and the runtime each may invoke (3.9). */
const AGENTCORE_WORKER_RUNTIME: Readonly<Record<string, 'planning' | 'evaluation'>> = {
  'planning-worker': 'planning',
  'evaluation-worker': 'evaluation',
  // The AI Helper API forwards chat and memory calls to the planning runtime (IR-045).
  helper: 'planning',
};

/** The read-only Cognito actions `membership` is allowed to hold (3.13, 14.33). */
const MEMBERSHIP_COGNITO_READ = new Set([
  'cognito-idp:ListUsers',
  'cognito-idp:AdminGetUser',
  'cognito-idp:AdminListGroupsForUser',
]);

/** The SSM write actions forbidden on limits or the flag (design NO_SSM_WRITE, 5.14). */
const SSM_WRITE_ACTIONS = new Set([
  'ssm:PutParameter',
  'ssm:DeleteParameter',
  'ssm:DeleteParameters',
  'ssm:LabelParameterVersion',
  'ssm:AddTagsToResource',
]);

/** The dev E2E secret SSM path no role may read (design NO_E2E_SECRET_READ, 14.42). */
const E2E_SECRET_PATH = '/simtj/dev/auth/e2e-users';

/** One lint violation: the rule it broke, the offending role, and why. */
export interface LintViolation {
  readonly rule: string;
  readonly component: RoleId;
  readonly message: string;
}

/** Does `action` match `*` or `<service>:*` (bare service wildcard)? */
function isServiceWildcard(action: string): boolean {
  if (action === '*') return true;
  const colon = action.indexOf(':');
  if (colon === -1) return action.includes('*');
  return action.slice(colon + 1) === '*';
}

/** The service prefix of an action (`s3:GetObject` → `s3`), or '' when none. */
function serviceOf(action: string): string {
  const colon = action.indexOf(':');
  return colon === -1 ? '' : action.slice(0, colon);
}

/** Does the entry carry the leading-keys condition for `PROJECT#*` (3.15)? */
function hasLeadingKeysCondition(entry: PermissionEntry): boolean {
  const keys = entry.conditions?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys'];
  if (keys === undefined) return false;
  const list = typeof keys === 'string' ? [keys] : keys;
  return list.includes('PROJECT#*');
}

/** Does the entry list a DynamoDB resource on the given table (ignoring index)? */
function touchesTable(entry: PermissionEntry, table: 'projects' | 'simulations'): boolean {
  return entry.resources.some((r) => r.kind === 'table' && r.table === table);
}

/** All `s3` object-pattern refs an entry carries (not the `s3Bucket` ref). */
function s3ObjectPatterns(entry: PermissionEntry): string[] {
  return entry.resources
    .filter((r): r is Extract<ResourceRef, { kind: 's3' }> => r.kind === 's3')
    .map((r) => r.pattern);
}

/** The bare `S3PatternName` of an `s3` pattern ref (strips any `/suffix`). */
function patternHead(pattern: string): S3PatternName {
  const slash = pattern.indexOf('/');
  const head = slash === -1 ? pattern : pattern.slice(0, slash);
  return head as S3PatternName;
}

/**
 * Lint `entries` against the design "Lint rules". Returns every violation found
 * (empty when the table is clean). `knownRegisterIds`, when given, is the set of
 * `IR-NNN` ids present in the Request_Register; `REGISTERED` then checks
 * membership in that set. When it is absent (the default, before task 26.1
 * passes the parsed register), `REGISTERED` checks only the `IR-NNN` format.
 */
export function lintPermissions(
  entries: readonly PermissionEntry[],
  _cfg?: unknown,
  knownRegisterIds?: ReadonlySet<string>,
): LintViolation[] {
  const violations: LintViolation[] = [];
  const add = (rule: string, component: RoleId, message: string): void => {
    violations.push({ rule, component, message });
  };

  for (const entry of entries) {
    const { component } = entry;

    const isRuntime = component === 'planning-runtime' || component === 'evaluation-runtime';
    const isDeleteWorker = component === 'project-delete-worker';

    for (const action of entry.actions) {
      const service = serviceOf(action);

      // NO_SERVICE_WILDCARD (3.2): `*`/`<service>:*`, or any `*` in an action
      // of S3, DynamoDB, IoT, Bedrock or AgentCore.
      if (isServiceWildcard(action)) {
        add('NO_SERVICE_WILDCARD', component, `action '${action}' is a service wildcard`);
      } else if (action.includes('*') && WILDCARD_FORBIDDEN_SERVICES.has(service)) {
        add('NO_SERVICE_WILDCARD', component, `action '${action}' contains '*'`);
      }

      // NO_SCAN (9.9).
      if (action === 'dynamodb:Scan') {
        add('NO_SCAN', component, 'dynamodb:Scan is never permitted');
      }

      // NO_SES_SEND (14.24).
      if (action.startsWith('ses:Send')) {
        add('NO_SES_SEND', component, `action '${action}' is a forbidden ses:Send*`);
      }

      // NO_SSM_WRITE (5.14): a write action touching a limits/flag parameter.
      if (SSM_WRITE_ACTIONS.has(action)) {
        const touchesLimitsOrFlag = entry.resources.some(
          (r) => r.kind === 'limits' || r.kind === 'fallbackFlag',
        );
        if (touchesLimitsOrFlag) {
          add('NO_SSM_WRITE', component, `action '${action}' writes a limits/flag parameter`);
        }
      }

      // AGENT_NO_DATA (3.8, 13.1, 13.5): a runtime role holds no s3:/dynamodb:.
      if (isRuntime && (service === 's3' || service === 'dynamodb')) {
        add('AGENT_NO_DATA', component, `runtime role holds data action '${action}'`);
      }

      // AGENTCORE_INVOKERS (3.9).
      if (action === 'bedrock-agentcore:InvokeAgentRuntime') {
        const expected = AGENTCORE_WORKER_RUNTIME[component];
        if (expected === undefined) {
          add('AGENTCORE_INVOKERS', component, 'only the AI workers may invoke a runtime');
        } else {
          const wrongRuntime = entry.resources.some(
            (r) => r.kind === 'agentRuntime' && r.id !== expected,
          );
          if (wrongRuntime) {
            add('AGENTCORE_INVOKERS', component, `may invoke only the ${expected} runtime`);
          }
        }
      }

      // COGNITO_ADMIN_SCOPE (3.13, 14.33).
      if (service === 'cognito-idp' && component !== 'allowlist-admin') {
        if (component === 'membership') {
          if (!MEMBERSHIP_COGNITO_READ.has(action)) {
            add('COGNITO_ADMIN_SCOPE', component, `membership may not hold '${action}'`);
          }
        } else {
          add('COGNITO_ADMIN_SCOPE', component, `only allowlist-admin may hold '${action}'`);
        }
      }

      // PRETOKEN_LOGS_ONLY (20.8): pre-token has only logs actions.
      if (component === 'pre-token' && service !== 'logs') {
        add('PRETOKEN_LOGS_ONLY', component, `pre-token may not hold '${action}'`);
      }

      // PROJECT_DELETE_INVOKER (22.3).
      if (action === 'lambda:InvokeFunction') {
        const invokesDeleteWorker = entry.resources.some(
          (r) => r.kind === 'function' && r.id === 'project-delete-worker',
        );
        if (invokesDeleteWorker && component !== 'project-delete-api') {
          add(
            'PROJECT_DELETE_INVOKER',
            component,
            'only project-delete-api may invoke project-delete-worker',
          );
        }
        if (component === 'project-delete-api' && !invokesDeleteWorker) {
          add(
            'PROJECT_DELETE_INVOKER',
            component,
            'project-delete-api may invoke only project-delete-worker',
          );
        }
      }

      // PROJECT_DELETE_EXCLUSIVE — the version/batch-write half (3.16, 22.5, 22.6).
      // `s3:DeleteObjectVersion` is forbidden on every role, the worker included:
      // no role deletes noncurrent versions, so objects stay recoverable until
      // the 30/90-day lifecycle rule expires them (A-46, design "Negative
      // checks"). The worker's cascade uses only `DeleteObject`/`DeleteObjects`.
      if (action === 's3:DeleteObjectVersion') {
        add(
          'PROJECT_DELETE_EXCLUSIVE',
          component,
          's3:DeleteObjectVersion is never permitted; noncurrent versions age out by lifecycle (A-46)',
        );
      }
      if (action === 'dynamodb:BatchWriteItem' && !isDeleteWorker) {
        const onTable = touchesTable(entry, 'projects') || touchesTable(entry, 'simulations');
        if (onTable) {
          add(
            'PROJECT_DELETE_EXCLUSIVE',
            component,
            'dynamodb:BatchWriteItem on a table is reserved to project-delete-worker',
          );
        }
      }
    }

    // PROJECT_DELETE_EXCLUSIVE — the s3:DeleteObject half (3.16, 22.6).
    if (entry.actions.includes('s3:DeleteObject')) {
      const patterns = s3ObjectPatterns(entry);
      if (isDeleteWorker) {
        // The worker may delete only on the whole-project pattern (22.4).
        for (const pattern of patterns) {
          if (patternHead(pattern) !== 'project') {
            add(
              'PROJECT_DELETE_EXCLUSIVE',
              component,
              `project-delete-worker may delete only on 'project', not '${pattern}'`,
            );
          }
        }
      } else {
        const allowed = ALLOWED_NARROW_DELETE[component];
        for (const pattern of patterns) {
          const head = patternHead(pattern);
          if (head === 'project') {
            add(
              'PROJECT_DELETE_EXCLUSIVE',
              component,
              `only project-delete-worker may delete on the whole-project pattern`,
            );
          } else if (allowed === undefined || !allowed.has(head)) {
            add(
              'PROJECT_DELETE_EXCLUSIVE',
              component,
              `s3:DeleteObject on '${pattern}' is outside this role's allowed delete set`,
            );
          }
        }
      }
    }

    // PROJECT_DELETE_EXCLUSIVE — project-delete-worker extra guards (22.4, 22.5).
    if (isDeleteWorker) {
      // ListBucket must carry the s3:prefix projects/* condition.
      if (entry.actions.includes('s3:ListBucket')) {
        const hasBucket = entry.resources.some((r) => r.kind === 's3Bucket');
        const prefixes = entry.conditions?.['StringLike']?.['s3:prefix'];
        const prefixList =
          prefixes === undefined ? [] : typeof prefixes === 'string' ? [prefixes] : prefixes;
        // The automatic prefix condition is added by toPolicyStatements for an
        // s3Bucket ref; the linter accepts either an explicit prefix here or the
        // s3Bucket ref that guarantees it. A ListBucket with neither is a leak.
        if (!hasBucket && !prefixList.includes(S3_PATTERNS.project)) {
          add(
            'PROJECT_DELETE_EXCLUSIVE',
            component,
            'project-delete-worker s3:ListBucket lacks the projects/* prefix condition',
          );
        }
      }
    }

    // PROJECT_CONDITION_CHECK (3.15).
    if (
      entry.actions.includes('dynamodb:ConditionCheckItem') &&
      PROJECT_CONDITION_ROLES.has(component)
    ) {
      if (touchesTable(entry, 'simulations')) {
        add(
          'PROJECT_CONDITION_CHECK',
          component,
          'ConditionCheckItem on the Simulations_Table is not permitted',
        );
      }
      if (touchesTable(entry, 'projects') && !hasLeadingKeysCondition(entry)) {
        add(
          'PROJECT_CONDITION_CHECK',
          component,
          'ConditionCheckItem on the Projects_Table lacks the LeadingKeys PROJECT#* condition',
        );
      }
    }

    // NO_E2E_SECRET_READ (14.42): no role names the dev E2E secret path.
    if (referencesE2eSecret(entry)) {
      add('NO_E2E_SECRET_READ', component, 'no role may read /simtj/dev/auth/e2e-users');
    }

    // REGISTERED (19.5).
    if (entry.requestId !== 'PLATFORM') {
      if (!/^IR-\d+$/.test(entry.requestId)) {
        add('REGISTERED', component, `requestId '${entry.requestId}' is not IR-NNN or PLATFORM`);
      } else if (knownRegisterIds !== undefined && !knownRegisterIds.has(entry.requestId)) {
        add('REGISTERED', component, `requestId '${entry.requestId}' has no Request_Register row`);
      }
    }
  }

  // SINGLE_OWNER (3.1): at the table level every `RoleId` naturally owns several
  // entries, which is expected; the data model cannot express two roles "sharing"
  // an id, since `component` is a single `RoleId`. The cross-stack half of 3.1
  // (one `ComponentId` constructed in two stacks) is checked in the stack tests,
  // where the construct tree is available. No table-level check is possible or
  // needed here.

  return violations;
}

/** Does any resource ref of `entry` resolve to the dev E2E secret SSM path (14.42)? */
function referencesE2eSecret(entry: PermissionEntry): boolean {
  // No ResourceRef kind encodes an arbitrary SSM path; the e2e secret is never
  // expressible through `limits`/`fallbackFlag`/`apiBaseUrlParameter`. The guard
  // is defensive: if a future ref kind carries a raw path equal to the secret,
  // this catches it. Today it scans any string-valued property of a ref.
  for (const ref of entry.resources) {
    for (const value of Object.values(ref as Record<string, unknown>)) {
      if (typeof value === 'string' && value.includes(E2E_SECRET_PATH)) return true;
    }
  }
  return false;
}
