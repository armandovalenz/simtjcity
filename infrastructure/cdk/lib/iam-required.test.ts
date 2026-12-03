// Per-function required IAM actions (the audit in `infrastructure/cdk/IAM_AUDIT.md`).
//
// Each row is an AWS SDK command a deployed function actually sends, with the
// concrete resource and, for DynamoDB, the `dynamodb:LeadingKeys` value (the
// item `PK`, or the INDEX partition-key value for a GSI `Query`) or, for S3
// `ListBucket`, the `s3:prefix`. The row is evaluated against the rendered
// statements of `PERMISSIONS` with a small IAM evaluator (action, resource glob,
// leading-keys and prefix conditions), so removing or narrowing a grant fails
// here. The S3 keys come from the real `@simtj/contracts` key builders.
//
// Source of the rows: the SDK calls in `services/api`, `services/simulation`,
// `services/comparison`, `services/realtime` and `services/agents/*` (see the
// "code" column of IAM_AUDIT.md). The rows are what the code sends, not what the
// table used to grant.

import {
  aiResultKey,
  comparisonResultKey,
  demandBuildInputsKey,
  demandManifestKey,
  demandOdInputsKey,
  evaluationReportKey,
  networkBoundaryKey,
  networkGeometryKey,
  networkFeatureIndexKey,
  networkIdIndexKey,
  networkManifestKey,
  networkRoadsKey,
  runInputKey,
  runMetricsKey,
  runOutputKey,
  runResultManifestKey,
  scenarioInterventionsKey,
  zoneSetGeojsonKey,
  zoneSetManifestKey,
} from '@simtj/contracts';
import { describe, expect, it } from 'vitest';

import { iamGlobMatch } from './iam-match.js';
import type { ComponentId } from './limits.js';
import type { ArnContext, ArnResourceNames } from './permissions.js';
import { PERMISSIONS, toPolicyStatements } from './permissions.js';

// --- Fixture identifiers -----------------------------------------------------

const ULID = '01arz3ndektsv4rrffq69g5fav';
const PRJ = `prj-${ULID}`;
const AREA = `area-${ULID}`;
const NET = `net-${ULID}`;
const SCN = `scn-${ULID}`;
const RUN = `run-${ULID}`;
const REQ = `req-${ULID}`;
const DEMAND = `demand-${ULID}`;
const DBUILD = `dbuild-${ULID}`;
const ZSET = `zones-${ULID}`;
const CMP = `cmp-${ULID}`;
const REPORT = `rep-${ULID}`;
const SUB = '11111111-2222-4333-8444-555555555555';
const VERSION = 'v000001';

const net = { projectId: PRJ, areaId: AREA, networkRevisionId: NET };

// --- ARN context (mirrors permissions.test.ts) -------------------------------

const ENV = 'dev' as const;
const ACCOUNT = '111111111111';
const REGION = 'us-west-2';
const names: ArnResourceNames = {
  artifactBucket: `simtj-${ENV}-artifacts`,
  projectsTable: 'SimTJ-Dev-Projects',
  simulationsTable: 'SimTJ-Dev-Simulations',
  userPoolId: `${ENV}-pool`,
  functionName: (id) => `simtj-${ENV}-${id}`,
  roleName: (id) => `simtj-${ENV}-${id}-role`,
  stateMachineName: (name) => `SimTJ-${ENV}-${name}`,
  agentRuntimeId: (agent) => `simtj_${ENV}_${agent}`,
  ecrRepoName: (repo) => `simtj-${ENV}-${repo}`,
  taskDefinitionFamily: (job) => `simtj-${ENV}-${job}`,
  simClusterName: `simtj-${ENV}-sim`,
  ownLogGroupArn: `arn:aws:logs:${REGION}:${ACCOUNT}:log-group:/aws/lambda/simtj-${ENV}:*`,
  bedrockModelArns: [`arn:aws:bedrock:${REGION}:${ACCOUNT}:inference-profile/claude`],
  helperBedrockModelArns: ['UNUSED_HELPER_MODEL'],
  helperMemoryArn: 'UNUSED_HELPER_MEMORY',
};
const CTX: ArnContext = { partition: 'aws', region: REGION, account: ACCOUNT, env: ENV, names };

// --- Required-command rows ---------------------------------------------------

interface Required {
  /** The SDK command, for the failure message and the audit table. */
  readonly command: string;
  readonly action: string;
  readonly resource: string;
  /** `dynamodb:LeadingKeys` value of the request, when it is a DynamoDB item or index request. */
  readonly leadingKey?: string;
  /** `s3:prefix` of a `ListObjectsV2` request. */
  readonly prefix?: string;
}

const table = (t: 'Projects' | 'Simulations', index?: string): string =>
  `arn:aws:dynamodb:${REGION}:${ACCOUNT}:table/SimTJ-Dev-${t}${index === undefined ? '' : `/index/${index}`}`;

/** A keyed DynamoDB command; `pk` is the item partition key. */
const ddb = (
  command: string,
  action: string,
  t: 'Projects' | 'Simulations',
  pk: string,
): Required => ({ command, action, resource: table(t), leadingKey: pk });

/** A GSI `Query`: the leading key is the index partition-key value. */
const ddbIndex = (t: 'Projects' | 'Simulations', index: string, pk: string): Required => ({
  command: `Query ${index}`,
  action: 'dynamodb:Query',
  resource: table(t, index),
  leadingKey: pk,
});

const object = (key: string): string => `arn:aws:s3:::${names.artifactBucket}/${key}`;
const s3 = (command: string, action: string, key: string): Required => ({
  command,
  action,
  resource: object(key),
});
const getObject = (key: string): Required => s3('GetObject', 's3:GetObject', key);
const putObject = (key: string): Required => s3('PutObject', 's3:PutObject', key);
const deleteObject = (key: string): Required => s3('DeleteObject', 's3:DeleteObject', key);
const listBucket = (prefix: string): Required => ({
  command: 'ListObjectsV2',
  action: 's3:ListBucket',
  resource: `arn:aws:s3:::${names.artifactBucket}`,
  prefix,
});
/** A `GetObject` on a missing key: S3 checks `s3:ListBucket` with no `s3:prefix` in the request. */
const missingKeyCheck: Required = {
  command: 'GetObject (missing key, 404 vs 403 check)',
  action: 's3:ListBucket',
  resource: `arn:aws:s3:::${names.artifactBucket}`,
};

const ssm = (name: string): Required => ({
  command: 'GetParameter',
  action: 'ssm:GetParameter',
  resource: `arn:aws:ssm:${REGION}:${ACCOUNT}:parameter/simtj/${ENV}/${name}`,
});
const limit = (name: string): Required => ssm(`limits/${name}`);

const lambdaInvoke = (id: ComponentId): Required => ({
  command: 'Invoke',
  action: 'lambda:InvokeFunction',
  resource: `arn:aws:lambda:${REGION}:${ACCOUNT}:function:${names.functionName(id)}`,
});
const startExecution = (machine: 'networkPrep' | 'demandBuild' | 'run'): Required => ({
  command: 'StartExecution',
  action: 'states:StartExecution',
  resource: `arn:aws:states:${REGION}:${ACCOUNT}:stateMachine:${names.stateMachineName(machine)}`,
});
const cognito = (action: string): Required => ({
  command: action.split(':')[1] ?? action,
  action,
  resource: `arn:aws:cognito-idp:${REGION}:${ACCOUNT}:userpool/${names.userPoolId}`,
});
const iotPublish: Required = {
  command: 'Publish',
  action: 'iot:Publish',
  resource: `arn:aws:iot:${REGION}:${ACCOUNT}:topic/simtj/${ENV}/projects/${PRJ}/runs/${RUN}/events`,
};

// Projects_Table partitions and the index partitions the code uses.
const P = `PROJECT#${PRJ}`;
const IDEMP = `IDEMP#${SUB}`;

/** The idempotency gate: `GetItem`, conditional `PutItem`, conditional `UpdateItem`. */
const idempotency = (t: 'Projects' | 'Simulations' = 'Projects'): Required[] => [
  ddb('GetItem IDEMP', 'dynamodb:GetItem', t, IDEMP),
  ddb('PutItem IDEMP', 'dynamodb:PutItem', t, IDEMP),
  ddb('UpdateItem IDEMP', 'dynamodb:UpdateItem', t, IDEMP),
];
/** `access/project-access.ts`: one consistent BatchGetItem of PROJECT#<id> items. */
const projectAccess: Required = ddb('BatchGetItem', 'dynamodb:BatchGetItem', 'Projects', P);

/** The Default_Demand_Service job (`domain/default-demand.ts`), shared by both components. */
function defaultDemand(): Required[] {
  return [
    ddb('GetItem area, zone set pointer', 'dynamodb:GetItem', 'Projects', P),
    ddb('PutItem zone set pointer, demand build', 'dynamodb:PutItem', 'Projects', P),
    ddb('UpdateItem area defaultDemand', 'dynamodb:UpdateItem', 'Projects', P),
    getObject(networkIdIndexKey(net)),
    getObject(networkFeatureIndexKey(net)),
    putObject(zoneSetGeojsonKey({ projectId: PRJ, areaId: AREA, zoneSetRevisionId: ZSET })),
    getObject(zoneSetManifestKey({ projectId: PRJ, areaId: AREA, zoneSetRevisionId: ZSET })),
    putObject(demandBuildInputsKey({ projectId: PRJ, demandBuildId: DBUILD })),
    startExecution('demandBuild'),
    missingKeyCheck,
  ];
}
const REQUIRED: Partial<Record<ComponentId, readonly Required[]>> = {
  // --- services/api --------------------------------------------------------
  project: [
    ddb('GetItem', 'dynamodb:GetItem', 'Projects', P),
    ddb('PutItem', 'dynamodb:PutItem', 'Projects', P),
    projectAccess,
    ...idempotency(),
    ddbIndex('Projects', 'GSI1', 'PROJECTS'),
    ddbIndex('Projects', 'MemberIndex', `MEMBER#${SUB}`),
  ],
  'project-delete-api': [
    projectAccess,
    ddb(
      'BatchGetItem deletion record',
      'dynamodb:BatchGetItem',
      'Projects',
      `PROJECTDELETION#${PRJ}`,
    ),
    ddb('GetItem deletion record', 'dynamodb:GetItem', 'Projects', `PROJECTDELETION#${PRJ}`),
    ddb(
      'PutItem deletion record (transaction)',
      'dynamodb:PutItem',
      'Projects',
      `PROJECTDELETION#${PRJ}`,
    ),
    ddb('UpdateItem project flag (transaction)', 'dynamodb:UpdateItem', 'Projects', P),
    ddb('UpdateItem deletion record', 'dynamodb:UpdateItem', 'Projects', `PROJECTDELETION#${PRJ}`),
    ddbIndex('Simulations', 'ProjectItemsIndex', `PROJECTITEMS#${PRJ}`),
    lambdaInvoke('project-delete-worker'),
    limit('maxProjectDeletionSeconds'),
  ],
  'project-delete-worker': [
    ddb('Query project partition', 'dynamodb:Query', 'Projects', P),
    ddbIndex('Projects', 'ProjectItemsIndex', `PROJECTITEMS#${PRJ}`),
    ddbIndex('Simulations', 'ProjectItemsIndex', `PROJECTITEMS#${PRJ}`),
    ddb('GetItem projects', 'dynamodb:GetItem', 'Projects', P),
    ddb('GetItem simulations', 'dynamodb:GetItem', 'Simulations', `RUN#${RUN}`),
    ddb('GetItem deletion record', 'dynamodb:GetItem', 'Projects', `PROJECTDELETION#${PRJ}`),
    ddb('UpdateItem deletion record', 'dynamodb:UpdateItem', 'Projects', `PROJECTDELETION#${PRJ}`),
    ddb('DeleteItem projects', 'dynamodb:DeleteItem', 'Projects', P),
    ddb('BatchWriteItem simulations', 'dynamodb:BatchWriteItem', 'Simulations', `RUN#${RUN}`),
    listBucket(`projects/${PRJ}/`),
    deleteObject(runOutputKey({ projectId: PRJ, runId: RUN, name: 'trajectory-000000.json' })),
    limit('maxProjectDeletionSeconds'),
  ],
  membership: [
    ddb('GetItem', 'dynamodb:GetItem', 'Projects', P),
    ddb('PutItem membership', 'dynamodb:PutItem', 'Projects', P),
    ddb('DeleteItem membership', 'dynamodb:DeleteItem', 'Projects', P),
    ddb('Query members', 'dynamodb:Query', 'Projects', P),
    projectAccess,
    ...idempotency(),
    cognito('cognito-idp:ListUsers'),
    cognito('cognito-idp:AdminListGroupsForUser'),
  ],
  area: [
    ddb('GetItem', 'dynamodb:GetItem', 'Projects', P),
    ddb('Query areas', 'dynamodb:Query', 'Projects', P),
    ddb('PutItem area', 'dynamodb:PutItem', 'Projects', P),
    ddb('UpdateItem area', 'dynamodb:UpdateItem', 'Projects', P),
    projectAccess,
    ...idempotency(),
    putObject(networkBoundaryKey(net)),
    getObject(networkBoundaryKey(net)),
    startExecution('networkPrep'),
    limit('maxStudyAreaKm2'),
  ],
  version: [
    ddb('GetItem project/scenario', 'dynamodb:GetItem', 'Projects', P),
    ddb('GetItem version', 'dynamodb:GetItem', 'Projects', `SCENARIO#${SCN}`),
    ddb('Query versions', 'dynamodb:Query', 'Projects', `SCENARIO#${SCN}`),
    ddb('PutItem version (transaction)', 'dynamodb:PutItem', 'Projects', `SCENARIO#${SCN}`),
    ddb('UpdateItem scenario (transaction)', 'dynamodb:UpdateItem', 'Projects', P),
    projectAccess,
    ...idempotency(),
    putObject(
      scenarioInterventionsKey({ projectId: PRJ, scenarioId: SCN, scenarioVersionId: VERSION }),
    ),
    getObject(
      scenarioInterventionsKey({ projectId: PRJ, scenarioId: SCN, scenarioVersionId: VERSION }),
    ),
    getObject(networkIdIndexKey(net)),
    getObject(networkRoadsKey(net)),
    getObject(demandManifestKey({ projectId: PRJ, demandRevisionId: DEMAND })),
  ],
  'artifact-access': [
    ddb('GetItem', 'dynamodb:GetItem', 'Projects', P),
    ddb('GetItem version', 'dynamodb:GetItem', 'Projects', `SCENARIO#${SCN}`),
    projectAccess,
    getObject(networkManifestKey(net)),
    getObject(networkIdIndexKey(net)),
    getObject(networkGeometryKey(net)),
    missingKeyCheck,
    getObject(zoneSetGeojsonKey({ projectId: PRJ, areaId: AREA, zoneSetRevisionId: ZSET })),
    getObject(demandOdInputsKey({ projectId: PRJ, demandRevisionId: DEMAND })),
    getObject(demandManifestKey({ projectId: PRJ, demandRevisionId: DEMAND })),
    getObject(
      scenarioInterventionsKey({ projectId: PRJ, scenarioId: SCN, scenarioVersionId: VERSION }),
    ),
  ],
  'zone-set': [
    ddb('GetItem', 'dynamodb:GetItem', 'Projects', P),
    ddb('PutItem zone-set', 'dynamodb:PutItem', 'Projects', P),
    ddb('Query', 'dynamodb:Query', 'Projects', P),
    ddbIndex('Projects', 'GSI1', `AREA#${AREA}#ZONESETS`),
    projectAccess,
    ...idempotency(),
    putObject(zoneSetGeojsonKey({ projectId: PRJ, areaId: AREA, zoneSetRevisionId: ZSET })),
    getObject(zoneSetGeojsonKey({ projectId: PRJ, areaId: AREA, zoneSetRevisionId: ZSET })),
    getObject(networkIdIndexKey(net)),
  ],
  'demand-input': [
    ddb('GetItem', 'dynamodb:GetItem', 'Projects', P),
    ddb('PutItem demand build', 'dynamodb:PutItem', 'Projects', P),
    ddb('UpdateItem demand build', 'dynamodb:UpdateItem', 'Projects', P),
    ddbIndex('Projects', 'GSI1', `ZONESET#${ZSET}#DEMANDS`),
    projectAccess,
    ...idempotency(),
    putObject(demandBuildInputsKey({ projectId: PRJ, demandBuildId: DBUILD })),
    getObject(demandBuildInputsKey({ projectId: PRJ, demandBuildId: DBUILD })),
    getObject(zoneSetManifestKey({ projectId: PRJ, areaId: AREA, zoneSetRevisionId: ZSET })),
    startExecution('demandBuild'),
  ],
  approval: [
    ddb('GetItem project/scenario', 'dynamodb:GetItem', 'Projects', P),
    ddb('GetItem proposal', 'dynamodb:GetItem', 'Projects', `PROPOSAL#${REQ}`),
    ddb('PutItem version (transaction)', 'dynamodb:PutItem', 'Projects', `SCENARIO#${SCN}`),
    ddb('UpdateItem proposal', 'dynamodb:UpdateItem', 'Projects', `PROPOSAL#${REQ}`),
    projectAccess,
    ...idempotency(),
    getObject(aiResultKey({ projectId: PRJ, requestId: REQ })),
    getObject(networkIdIndexKey(net)),
    getObject(networkRoadsKey(net)),
    getObject(
      scenarioInterventionsKey({ projectId: PRJ, scenarioId: SCN, scenarioVersionId: VERSION }),
    ),
    putObject(
      scenarioInterventionsKey({ projectId: PRJ, scenarioId: SCN, scenarioVersionId: VERSION }),
    ),
  ],
  'allowlist-admin': [
    ...idempotency(),
    cognito('cognito-idp:ListUsers'),
    cognito('cognito-idp:AdminGetUser'),
    cognito('cognito-idp:AdminListGroupsForUser'),
    cognito('cognito-idp:AdminCreateUser'),
    cognito('cognito-idp:AdminAddUserToGroup'),
    cognito('cognito-idp:AdminRemoveUserFromGroup'),
    cognito('cognito-idp:AdminDisableUser'),
    cognito('cognito-idp:AdminEnableUser'),
    cognito('cognito-idp:AdminUserGlobalSignOut'),
  ],
  'orphan-sweeper': [
    ddb('GetItem', 'dynamodb:GetItem', 'Projects', P),
    ddb('GetItem plan request', 'dynamodb:GetItem', 'Projects', `PLANREQ#${REQ}`),
    ddbIndex('Projects', 'ProjectItemsIndex', `PROJECTITEMS#${PRJ}`),
    ddb('BatchGetItem EVALREQ', 'dynamodb:BatchGetItem', 'Projects', `EVALREQ#${REQ}`),
    listBucket('projects/'),
    deleteObject(networkBoundaryKey(net)),
    deleteObject(zoneSetGeojsonKey({ projectId: PRJ, areaId: AREA, zoneSetRevisionId: ZSET })),
    deleteObject(
      scenarioInterventionsKey({ projectId: PRJ, scenarioId: SCN, scenarioVersionId: VERSION }),
    ),
  ],
  'network-prep-failure': [ddb('UpdateItem study area', 'dynamodb:UpdateItem', 'Projects', P)],
  'demand-build-failure': [
    ddb('GetItem demand build, zone set pointer, area', 'dynamodb:GetItem', 'Projects', P),
    ddb('UpdateItem demand build, area', 'dynamodb:UpdateItem', 'Projects', P),
  ],
  'default-demand': [...defaultDemand(), projectAccess, ...idempotency()],
  'default-demand-trigger': defaultDemand(),

  // --- services/simulation -------------------------------------------------
  'run-create': [
    ddb('GetItem project/scenario/area', 'dynamodb:GetItem', 'Projects', P),
    ddb('GetItem version', 'dynamodb:GetItem', 'Projects', `SCENARIO#${SCN}`),
    ddb('GetItem run', 'dynamodb:GetItem', 'Simulations', `RUN#${RUN}`),
    ddb('GetItem idempotency', 'dynamodb:GetItem', 'Simulations', IDEMP),
    ddb('PutItem run (transaction)', 'dynamodb:PutItem', 'Simulations', `RUN#${RUN}`),
    ddb('PutItem idempotency (transaction)', 'dynamodb:PutItem', 'Simulations', IDEMP),
    ddb('UpdateItem active counter (transaction)', 'dynamodb:UpdateItem', 'Simulations', 'LIMITS'),
    ddb(
      'UpdateItem day counter (transaction)',
      'dynamodb:UpdateItem',
      'Simulations',
      `USER#${SUB}`,
    ),
    ddb('ConditionCheckItem project (transaction)', 'dynamodb:ConditionCheckItem', 'Projects', P),
    ddb('UpdateItem run executionArn', 'dynamodb:UpdateItem', 'Simulations', `RUN#${RUN}`),
    getObject(networkManifestKey(net)),
    getObject(demandManifestKey({ projectId: PRJ, demandRevisionId: DEMAND })),
    putObject(runInputKey({ projectId: PRJ, runId: RUN, name: 'manifest.json' })),
    deleteObject(runInputKey({ projectId: PRJ, runId: RUN, name: 'manifest.json' })),
    startExecution('run'),
    limit('maxConcurrentRuns'),
    limit('maxRunsPerUserPerDay'),
    ssm('flags/fallbackMode'),
    iotPublish,
  ],
  'run-read': [
    ddb('GetItem project/member', 'dynamodb:GetItem', 'Projects', P),
    ddb('GetItem run', 'dynamodb:GetItem', 'Simulations', `RUN#${RUN}`),
    ddb('Query versions (project of scenario)', 'dynamodb:Query', 'Projects', `SCENARIO#${SCN}`),
    ddbIndex('Simulations', 'GSI1', `SCENARIO#${SCN}`),
    getObject(runResultManifestKey({ projectId: PRJ, runId: RUN })),
    getObject(runMetricsKey({ projectId: PRJ, runId: RUN })),
  ],
  'run-cancel': [
    ddb('GetItem project/member', 'dynamodb:GetItem', 'Projects', P),
    ddb('GetItem run', 'dynamodb:GetItem', 'Simulations', `RUN#${RUN}`),
    ddb('UpdateItem run (transaction)', 'dynamodb:UpdateItem', 'Simulations', `RUN#${RUN}`),
    ddb('UpdateItem active counter (transaction)', 'dynamodb:UpdateItem', 'Simulations', 'LIMITS'),
    {
      command: 'StopExecution',
      action: 'states:StopExecution',
      resource: `arn:aws:states:${REGION}:${ACCOUNT}:execution:${names.stateMachineName('run')}:${RUN}`,
    },
    {
      command: 'StopTask',
      action: 'ecs:StopTask',
      resource: `arn:aws:ecs:${REGION}:${ACCOUNT}:task/${names.simClusterName}/0123456789abcdef`,
    },
    iotPublish,
  ],
  'run-validator': [
    ddb('GetItem run', 'dynamodb:GetItem', 'Simulations', `RUN#${RUN}`),
    ddb('GetItem version', 'dynamodb:GetItem', 'Projects', `SCENARIO#${SCN}`),
    ddb('UpdateItem run (transaction)', 'dynamodb:UpdateItem', 'Simulations', `RUN#${RUN}`),
    ddb('UpdateItem active counter (transaction)', 'dynamodb:UpdateItem', 'Simulations', 'LIMITS'),
    getObject(runInputKey({ projectId: PRJ, runId: RUN, name: 'manifest.json' })),
    getObject(
      scenarioInterventionsKey({ projectId: PRJ, scenarioId: SCN, scenarioVersionId: VERSION }),
    ),
    getObject(networkRoadsKey(net)),
    getObject(networkIdIndexKey(net)),
    iotPublish,
  ],
  'run-finalizer': [
    ddb('GetItem run', 'dynamodb:GetItem', 'Simulations', `RUN#${RUN}`),
    ddb('UpdateItem run (transaction)', 'dynamodb:UpdateItem', 'Simulations', `RUN#${RUN}`),
    ddb('UpdateItem active counter (transaction)', 'dynamodb:UpdateItem', 'Simulations', 'LIMITS'),
    getObject(runResultManifestKey({ projectId: PRJ, runId: RUN })),
    getObject(runInputKey({ projectId: PRJ, runId: RUN, name: 'manifest.json' })),
    getObject(networkGeometryKey(net)),
    missingKeyCheck,
    limit('fargateArm64VcpuHourUsd'),
    limit('fargateArm64GbHourUsd'),
    iotPublish,
  ],
  'run-failure-handler': [
    ddb('GetItem run', 'dynamodb:GetItem', 'Simulations', `RUN#${RUN}`),
    ddb('UpdateItem run (transaction)', 'dynamodb:UpdateItem', 'Simulations', `RUN#${RUN}`),
    ddb('UpdateItem active counter (transaction)', 'dynamodb:UpdateItem', 'Simulations', 'LIMITS'),
    {
      command: 'StopTask',
      action: 'ecs:StopTask',
      resource: `arn:aws:ecs:${REGION}:${ACCOUNT}:task/${names.simClusterName}/0123456789abcdef`,
    },
    limit('fargateArm64VcpuHourUsd'),
    limit('fargateArm64GbHourUsd'),
    iotPublish,
  ],
  'run-reconciler': [
    ddb('GetItem run', 'dynamodb:GetItem', 'Simulations', `RUN#${RUN}`),
    ddb('UpdateItem run (transaction)', 'dynamodb:UpdateItem', 'Simulations', `RUN#${RUN}`),
    ddb('UpdateItem active counter (transaction)', 'dynamodb:UpdateItem', 'Simulations', 'LIMITS'),
    iotPublish,
  ],

  // --- services/comparison -------------------------------------------------
  comparison: [
    ddb('GetItem project/member/version', 'dynamodb:GetItem', 'Projects', P),
    ddb('GetItem version', 'dynamodb:GetItem', 'Projects', `SCENARIO#${SCN}`),
    ddb('GetItem pointer', 'dynamodb:GetItem', 'Projects', `COMPARISON#${CMP}`),
    ddb('GetItem run', 'dynamodb:GetItem', 'Simulations', `RUN#${RUN}`),
    ddb('PutItem pointer (transaction)', 'dynamodb:PutItem', 'Projects', `COMPARISON#${CMP}`),
    ddb('ConditionCheckItem project (transaction)', 'dynamodb:ConditionCheckItem', 'Projects', P),
    ddbIndex('Projects', 'GSI1', `PROJECT#${PRJ}#COMPARISONS`),
    getObject(runResultManifestKey({ projectId: PRJ, runId: RUN })),
    getObject(runMetricsKey({ projectId: PRJ, runId: RUN })),
    getObject(demandManifestKey({ projectId: PRJ, demandRevisionId: DEMAND })),
    getObject(comparisonResultKey({ projectId: PRJ, comparisonId: CMP })),
    putObject(comparisonResultKey({ projectId: PRJ, comparisonId: CMP })),
    deleteObject(comparisonResultKey({ projectId: PRJ, comparisonId: CMP })),
  ],

  // --- services/realtime ---------------------------------------------------
  'iot-authorizer': [
    ddb('GetItem run', 'dynamodb:GetItem', 'Simulations', `RUN#${RUN}`),
    ddb('GetItem member', 'dynamodb:GetItem', 'Projects', P),
  ],

  // --- services/agents -----------------------------------------------------
  'planning-api': [
    ddb('GetItem project/idempotency/request', 'dynamodb:GetItem', 'Projects', P),
    ddb('GetItem idempotency', 'dynamodb:GetItem', 'Projects', IDEMP),
    ddb('GetItem request', 'dynamodb:GetItem', 'Projects', `PLANREQ#${REQ}`),
    ddb('PutItem request (transaction)', 'dynamodb:PutItem', 'Projects', `PLANREQ#${REQ}`),
    ddb('PutItem idempotency (transaction)', 'dynamodb:PutItem', 'Projects', IDEMP),
    ddb('UpdateItem rate counter (transaction)', 'dynamodb:UpdateItem', 'Projects', `USER#${SUB}`),
    ddb('UpdateItem request FAILED', 'dynamodb:UpdateItem', 'Projects', `PLANREQ#${REQ}`),
    ddb('ConditionCheckItem project (transaction)', 'dynamodb:ConditionCheckItem', 'Projects', P),
    getObject(aiResultKey({ projectId: PRJ, requestId: REQ })),
    limit('maxAiRequestsPerUserPerDay'),
    lambdaInvoke('planning-worker'),
  ],
  'planning-worker': [
    ddb('GetItem request', 'dynamodb:GetItem', 'Projects', `PLANREQ#${REQ}`),
    ddb('UpdateItem request', 'dynamodb:UpdateItem', 'Projects', `PLANREQ#${REQ}`),
    ddb('PutItem proposal (transaction)', 'dynamodb:PutItem', 'Projects', `PROPOSAL#${REQ}`),
    ddb('ConditionCheckItem project (transaction)', 'dynamodb:ConditionCheckItem', 'Projects', P),
    getObject(networkIdIndexKey(net)),
    putObject(aiResultKey({ projectId: PRJ, requestId: REQ })),
    deleteObject(aiResultKey({ projectId: PRJ, requestId: REQ })),
    {
      command: 'InvokeAgentRuntime',
      action: 'bedrock-agentcore:InvokeAgentRuntime',
      resource: `arn:aws:bedrock-agentcore:${REGION}:${ACCOUNT}:runtime/simtj_${ENV}_planning/runtime-endpoint/DEFAULT`,
    },
  ],
  'evaluation-api': [
    ddb('GetItem project/comparison/request', 'dynamodb:GetItem', 'Projects', P),
    ddb('GetItem idempotency', 'dynamodb:GetItem', 'Projects', IDEMP),
    ddb('GetItem comparison pointer', 'dynamodb:GetItem', 'Projects', `COMPARISON#${CMP}`),
    ddb('Query report list', 'dynamodb:Query', 'Projects', `COMPARISON#${CMP}`),
    ddb('PutItem request (transaction)', 'dynamodb:PutItem', 'Projects', `EVALREQ#${REQ}`),
    ddb('PutItem idempotency (transaction)', 'dynamodb:PutItem', 'Projects', IDEMP),
    ddb('UpdateItem request FAILED', 'dynamodb:UpdateItem', 'Projects', `EVALREQ#${REQ}`),
    ddb('ConditionCheckItem project (transaction)', 'dynamodb:ConditionCheckItem', 'Projects', P),
    getObject(evaluationReportKey({ projectId: PRJ, reportId: REPORT })),
    limit('maxAiRequestsPerUserPerDay'),
    ssm('evaluation/apiBaseUrl'),
    lambdaInvoke('evaluation-worker'),
  ],
  'evaluation-worker': [
    ddb('GetItem request', 'dynamodb:GetItem', 'Projects', `EVALREQ#${REQ}`),
    ddb('UpdateItem request', 'dynamodb:UpdateItem', 'Projects', `EVALREQ#${REQ}`),
    ddb(
      'PutItem evaluation key + list entry (transaction)',
      'dynamodb:PutItem',
      'Projects',
      `EVALKEY#${CMP}`,
    ),
    ddb('ConditionCheckItem project (transaction)', 'dynamodb:ConditionCheckItem', 'Projects', P),
    putObject(evaluationReportKey({ projectId: PRJ, reportId: REPORT })),
    deleteObject(evaluationReportKey({ projectId: PRJ, reportId: REPORT })),
    {
      command: 'InvokeAgentRuntime',
      action: 'bedrock-agentcore:InvokeAgentRuntime',
      resource: `arn:aws:bedrock-agentcore:${REGION}:${ACCOUNT}:runtime/simtj_${ENV}_evaluation/runtime-endpoint/DEFAULT`,
    },
    ssm('evaluation/apiBaseUrl'),
  ],
};

// --- A small IAM evaluator ---------------------------------------------------

interface StatementJson {
  Effect: string;
  Action: string | string[];
  Resource: string | string[];
  Condition?: Record<string, Record<string, string | string[]>>;
}

const asList = (v: string | string[]): string[] => (Array.isArray(v) ? v : [v]);

/** Does the statement's condition block allow this request? Unknown operators deny. */
function conditionAllows(condition: StatementJson['Condition'], request: Required): boolean {
  if (condition === undefined) return true;
  for (const [operator, keys] of Object.entries(condition)) {
    for (const [key, raw] of Object.entries(keys)) {
      const patterns = asList(raw);
      if (operator === 'ForAllValues:StringLike' && key === 'dynamodb:LeadingKeys') {
        if (request.leadingKey === undefined) return false;
        if (!patterns.some((p) => iamGlobMatch(p, request.leadingKey as string))) return false;
      } else if (operator === 'Null' && key === 's3:prefix') {
        // `Null s3:prefix = true` matches only a request that carries no prefix.
        if (patterns[0] === 'true' ? request.prefix !== undefined : request.prefix === undefined)
          return false;
      } else if (operator === 'StringLike' && key === 's3:prefix') {
        if (request.prefix === undefined) return false;
        if (!patterns.some((p) => iamGlobMatch(p, request.prefix as string))) return false;
      } else {
        return false;
      }
    }
  }
  return true;
}

function statementsFor(role: ComponentId): StatementJson[] {
  const entries = PERMISSIONS.filter((e) => e.component === role);
  return toPolicyStatements(entries, CTX).map((s) => s.toStatementJson() as StatementJson);
}

function allowed(statements: readonly StatementJson[], request: Required): boolean {
  return statements.some(
    (s) =>
      s.Effect === 'Allow' &&
      asList(s.Action).includes(request.action) &&
      asList(s.Resource).some((r) => iamGlobMatch(r, request.resource)) &&
      conditionAllows(s.Condition, request),
  );
}

describe('required IAM actions per function (IAM_AUDIT.md)', () => {
  const roles = Object.keys(REQUIRED) as ComponentId[];

  it('covers every ComponentFunction that sends AWS SDK calls', () => {
    const expected: ComponentId[] = [
      'project',
      'project-delete-api',
      'project-delete-worker',
      'membership',
      'area',
      'version',
      'artifact-access',
      'zone-set',
      'demand-input',
      'default-demand',
      'approval',
      'allowlist-admin',
      'orphan-sweeper',
      'network-prep-failure',
      'demand-build-failure',
      'default-demand-trigger',
      'run-create',
      'run-read',
      'run-cancel',
      'run-validator',
      'run-finalizer',
      'run-failure-handler',
      'run-reconciler',
      'comparison',
      'iot-authorizer',
      'planning-api',
      'planning-worker',
      'evaluation-api',
      'evaluation-worker',
    ];
    expect([...roles].sort()).toEqual([...expected].sort());
  });

  describe.each(roles)('%s', (role) => {
    const statements = statementsFor(role);
    const rows = REQUIRED[role] ?? [];
    it.each(rows.map((r) => [`${r.command} ${r.action} ${r.resource}`, r] as const))(
      'allows %s',
      (_label, row) => {
        expect(allowed(statements, row), `${role} may not ${row.action} on ${row.resource}`).toBe(
          true,
        );
      },
    );
  });

  it('the project function (GET/POST /projects) holds no Cognito, no Scan and no table-wide Query', () => {
    const statements = statementsFor('project');
    for (const s of statements) {
      for (const action of asList(s.Action)) {
        expect(action.startsWith('cognito-idp:')).toBe(false);
        expect(action).not.toBe('dynamodb:Scan');
      }
    }
    // The index queries are scoped to the exact index partition value the code uses.
    expect(allowed(statements, ddbIndex('Projects', 'GSI1', 'PROJECT#anything'))).toBe(false);
    expect(allowed(statements, ddbIndex('Projects', 'MemberIndex', 'PROJECTS'))).toBe(false);
    expect(
      allowed(statements, ddb('GetItem other tenant', 'dynamodb:GetItem', 'Projects', 'RUN#x')),
    ).toBe(false);
  });

  it.each(['default-demand', 'default-demand-trigger'] as const)(
    '%s ListBucket is keyless only: no prefixed listing (IR-038)',
    (role) => {
      const statements = statementsFor(role);
      expect(allowed(statements, listBucket('projects/'))).toBe(false);
      expect(allowed(statements, listBucket('projects/x/areas/y/zone-sets/'))).toBe(false);
    },
  );
  it('keyless ListBucket is held only by the roles whose handler relies on NotFound (IR-038, IR-041)', () => {
    const holders = PERMISSIONS.filter(
      (e) => e.actions.includes('s3:ListBucket') && e.conditions?.['Null'] !== undefined,
    ).map((e) => e.component);
    expect([...holders].sort()).toEqual([
      'artifact-access',
      'default-demand',
      'default-demand-trigger',
      'run-finalizer',
    ]);
  });
  it.each(['artifact-access', 'run-finalizer'] as const)(
    '%s ListBucket is keyless only: no prefixed listing (IR-041)',
    (role) => {
      const statements = statementsFor(role);
      expect(allowed(statements, missingKeyCheck)).toBe(true);
      expect(allowed(statements, listBucket('projects/'))).toBe(false);
      expect(allowed(statements, listBucket('projects/x/areas/y/revisions/'))).toBe(false);
    },
  );

  it('project-delete-api cannot touch run, comparison or idempotency partitions', () => {
    const statements = statementsFor('project-delete-api');
    for (const pk of [`RUN#${RUN}`, `COMPARISON#${CMP}`, IDEMP]) {
      expect(allowed(statements, ddb('GetItem', 'dynamodb:GetItem', 'Projects', pk))).toBe(false);
    }
  });
});
