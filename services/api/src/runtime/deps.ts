// Production wiring of `Deps` for the project and membership components. Those
// components use the Projects_Table, the Simulations_Table index names and the
// Cognito user pool only; the other ports fail loudly if a component that was
// not given them ever touches one.
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { SFNClient } from '@aws-sdk/client-sfn';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { randomBytes } from 'node:crypto';
import {
  AwsBlob,
  AwsCognito,
  AwsDb,
  AwsJobs,
  AwsParams,
  requireEnv,
} from '../adapters/aws/index.js';
import { UlidIds } from '../adapters/memory/ids.js';
import type { Deps } from '../http/pipeline.js';
import { createLogger } from '../log/logger.js';
import type { Blob, Invoker, Jobs, Params } from '../ports/index.js';

const SYSTEM_CLOCK = { now: (): Date => new Date() };

function unavailable(port: string): object {
  return new Proxy(
    {},
    {
      get() {
        throw new Error(`port not configured for this component: ${port}`);
      },
    },
  );
}

/** A port that is built on first use, so a missing environment value fails that call only. */
function lazy<T extends object>(build: () => T): T {
  let instance: T | undefined;
  return new Proxy({} as T, {
    get(_target, property) {
      instance ??= build();
      const value: unknown = Reflect.get(instance, property, instance);
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(instance)
        : value;
    },
  });
}

/** `PROJECTS_TABLE`, `SIMULATIONS_TABLE`, `PROJECT_ITEMS_INDEX_NAME`, `USER_POOL_ID`. */
export function createProjectComponentDeps(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Deps {
  const clock = SYSTEM_CLOCK;
  const db = new AwsDb({
    client: DynamoDBDocumentClient.from(new DynamoDBClient({})),
    projectsTable: requireEnv(env, 'PROJECTS_TABLE'),
    simulationsTable: requireEnv(env, 'SIMULATIONS_TABLE'),
    projectItemsIndexName: requireEnv(env, 'PROJECT_ITEMS_INDEX_NAME'),
    clock,
  });
  const cognito = new AwsCognito({
    client: new CognitoIdentityProviderClient({}),
    userPoolId: requireEnv(env, 'USER_POOL_ID'),
  });
  return {
    db,
    cognito,
    clock,
    ids: new UlidIds(clock, () => randomBytes(4).readUInt32BE(0) / 4294967296),
    logger: createLogger(),
    blob: unavailable('blob') as Blob,
    jobs: unavailable('jobs') as Jobs,
    invoker: unavailable('invoker') as Invoker,
    params: unavailable('params') as Params,
  };
}

/** `artifact-access`: `PROJECTS_TABLE`, `SIMULATIONS_TABLE`, `PROJECT_ITEMS_INDEX_NAME`, `ARTIFACT_BUCKET`. */
export function createArtifactComponentDeps(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Deps {
  const clock = SYSTEM_CLOCK;
  return {
    db: new AwsDb({
      client: DynamoDBDocumentClient.from(new DynamoDBClient({})),
      projectsTable: requireEnv(env, 'PROJECTS_TABLE'),
      simulationsTable: requireEnv(env, 'SIMULATIONS_TABLE'),
      projectItemsIndexName: requireEnv(env, 'PROJECT_ITEMS_INDEX_NAME'),
      clock,
    }),
    blob: new AwsBlob({ client: new S3Client({}), bucket: requireEnv(env, 'ARTIFACT_BUCKET') }),
    clock,
    ids: new UlidIds(clock, () => randomBytes(4).readUInt32BE(0) / 4294967296),
    logger: createLogger(),
    cognito: unavailable('cognito') as Deps['cognito'],
    jobs: unavailable('jobs') as Jobs,
    invoker: unavailable('invoker') as Invoker,
    params: unavailable('params') as Params,
  };
}

/**
 * `area` component: `PROJECTS_TABLE`, `SIMULATIONS_TABLE`, `PROJECT_ITEMS_INDEX_NAME`,
 * `ARTIFACT_BUCKET`, `MAX_STUDY_AREA_KM2_PARAM` and `NETWORK_PREP_STATE_MACHINE_ARN`.
 * The last one is not injected by `api-stack.ts` yet (infra-agent gap, see report).
 */
export function createAreaComponentDeps(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Deps {
  const clock = SYSTEM_CLOCK;
  const db = new AwsDb({
    client: DynamoDBDocumentClient.from(new DynamoDBClient({})),
    projectsTable: requireEnv(env, 'PROJECTS_TABLE'),
    simulationsTable: requireEnv(env, 'SIMULATIONS_TABLE'),
    projectItemsIndexName: requireEnv(env, 'PROJECT_ITEMS_INDEX_NAME'),
    clock,
  });
  const networkPrepArn = requireEnv(env, 'NETWORK_PREP_STATE_MACHINE_ARN');
  return {
    db,
    clock,
    ids: new UlidIds(clock, () => randomBytes(4).readUInt32BE(0) / 4294967296),
    logger: createLogger(),
    blob: new AwsBlob({ client: new S3Client({}), bucket: requireEnv(env, 'ARTIFACT_BUCKET') }),
    jobs: new AwsJobs({
      client: new SFNClient({}),
      stateMachineArns: { networkPrep: networkPrepArn, demandBuild: networkPrepArn },
    }),
    params: new AwsParams({
      client: new SSMClient({}),
      parameterNames: { maxStudyAreaKm2: requireEnv(env, 'MAX_STUDY_AREA_KM2_PARAM') },
    }),
    cognito: unavailable('cognito') as Deps['cognito'],
    invoker: unavailable('invoker') as Invoker,
  };
}

/** `version` component: `PROJECTS_TABLE`, `SIMULATIONS_TABLE`, `PROJECT_ITEMS_INDEX_NAME`, `ARTIFACT_BUCKET`. */
export function createVersionComponentDeps(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Deps {
  const clock = SYSTEM_CLOCK;
  return {
    db: new AwsDb({
      client: DynamoDBDocumentClient.from(new DynamoDBClient({})),
      projectsTable: requireEnv(env, 'PROJECTS_TABLE'),
      simulationsTable: requireEnv(env, 'SIMULATIONS_TABLE'),
      projectItemsIndexName: requireEnv(env, 'PROJECT_ITEMS_INDEX_NAME'),
      clock,
    }),
    blob: new AwsBlob({ client: new S3Client({}), bucket: requireEnv(env, 'ARTIFACT_BUCKET') }),
    clock,
    ids: new UlidIds(clock, () => randomBytes(4).readUInt32BE(0) / 4294967296),
    logger: createLogger(),
    cognito: unavailable('cognito') as Deps['cognito'],
    jobs: unavailable('jobs') as Jobs,
    invoker: unavailable('invoker') as Invoker,
    params: unavailable('params') as Params,
  };
}

/** `orphan-sweeper`: `PROJECTS_TABLE`, `SIMULATIONS_TABLE`, `PROJECT_ITEMS_INDEX_NAME`, `ARTIFACT_BUCKET`. */
export function createSweeperComponentDeps(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Pick<Deps, 'db' | 'blob' | 'clock' | 'logger'> {
  const clock = SYSTEM_CLOCK;
  return {
    db: new AwsDb({
      client: DynamoDBDocumentClient.from(new DynamoDBClient({})),
      projectsTable: requireEnv(env, 'PROJECTS_TABLE'),
      simulationsTable: requireEnv(env, 'SIMULATIONS_TABLE'),
      projectItemsIndexName: requireEnv(env, 'PROJECT_ITEMS_INDEX_NAME'),
      clock,
    }),
    blob: new AwsBlob({ client: new S3Client({}), bucket: requireEnv(env, 'ARTIFACT_BUCKET') }),
    clock,
    logger: createLogger(),
  };
}

/** `network-prep-failure` and `demand-build-failure`: the Projects_Table only. */
export function createJobFailureComponentDeps(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Pick<Deps, 'db' | 'logger'> {
  return {
    db: new AwsDb({
      client: DynamoDBDocumentClient.from(new DynamoDBClient({})),
      projectsTable: requireEnv(env, 'PROJECTS_TABLE'),
      simulationsTable: requireEnv(env, 'SIMULATIONS_TABLE'),
      projectItemsIndexName: requireEnv(env, 'PROJECT_ITEMS_INDEX_NAME'),
      clock: SYSTEM_CLOCK,
    }),
    logger: createLogger(),
  };
}

/**
 * `demand-input` component: `PROJECTS_TABLE`, `SIMULATIONS_TABLE`, `PROJECT_ITEMS_INDEX_NAME`,
 * `ARTIFACT_BUCKET` and `DEMAND_BUILD_STATE_MACHINE_ARN` (not injected by `api-stack.ts` yet;
 * infra-agent gap). This component only starts `demandBuild`.
 */
export function createDemandInputComponentDeps(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Deps {
  const clock = SYSTEM_CLOCK;
  const demandBuildArn = requireEnv(env, 'DEMAND_BUILD_STATE_MACHINE_ARN');
  return {
    db: new AwsDb({
      client: DynamoDBDocumentClient.from(new DynamoDBClient({})),
      projectsTable: requireEnv(env, 'PROJECTS_TABLE'),
      simulationsTable: requireEnv(env, 'SIMULATIONS_TABLE'),
      projectItemsIndexName: requireEnv(env, 'PROJECT_ITEMS_INDEX_NAME'),
      clock,
    }),
    blob: new AwsBlob({ client: new S3Client({}), bucket: requireEnv(env, 'ARTIFACT_BUCKET') }),
    jobs: new AwsJobs({
      client: new SFNClient({}),
      stateMachineArns: { networkPrep: demandBuildArn, demandBuild: demandBuildArn },
    }),
    clock,
    ids: new UlidIds(clock, () => randomBytes(4).readUInt32BE(0) / 4294967296),
    logger: createLogger(),
    cognito: unavailable('cognito') as Deps['cognito'],
    invoker: unavailable('invoker') as Invoker,
    params: unavailable('params') as Params,
  };
}

/**
 * `default-demand` and `default-demand-trigger` components (Requirement 30): `PROJECTS_TABLE`,
 * `SIMULATIONS_TABLE`, `PROJECT_ITEMS_INDEX_NAME`, `ARTIFACT_BUCKET` and
 * `DEMAND_BUILD_STATE_MACHINE_ARN`. They only start `demandBuild`.
 */
export function createDefaultDemandComponentDeps(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Deps {
  return createDemandInputComponentDeps(env);
}

/**
 * `helper` component: `PROJECTS_TABLE`, `SIMULATIONS_TABLE`, `PROJECT_ITEMS_INDEX_NAME` (project
 * access and the idempotency record), plus `PLANNING_RUNTIME_ARN` and the optional
 * `HELPER_AGENT_TIMEOUT_MS`, read when the first request builds the agent client. A proposal
 * also needs `ARTIFACT_BUCKET` and `MAX_AI_REQUESTS_PER_USER_PER_DAY_PARAM` (the SSM parameter
 * name), read when the first proposal is stored; without them the proposal is refused with
 * `PROPOSAL_UNAVAILABLE` and chat, memory and every other reply keep working.
 */
export function createHelperComponentDeps(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Deps {
  const clock = SYSTEM_CLOCK;
  return {
    db: new AwsDb({
      client: DynamoDBDocumentClient.from(new DynamoDBClient({})),
      projectsTable: requireEnv(env, 'PROJECTS_TABLE'),
      simulationsTable: requireEnv(env, 'SIMULATIONS_TABLE'),
      projectItemsIndexName: requireEnv(env, 'PROJECT_ITEMS_INDEX_NAME'),
      clock,
    }),
    clock,
    ids: new UlidIds(clock, () => randomBytes(4).readUInt32BE(0) / 4294967296),
    logger: createLogger(),
    blob: lazy(
      () => new AwsBlob({ client: new S3Client({}), bucket: requireEnv(env, 'ARTIFACT_BUCKET') }),
    ),
    cognito: unavailable('cognito') as Deps['cognito'],
    jobs: unavailable('jobs') as Jobs,
    invoker: unavailable('invoker') as Invoker,
    params: lazy(
      () =>
        new AwsParams({
          client: new SSMClient({}),
          parameterNames: {
            maxAiRequestsPerUserPerDay: requireEnv(env, 'MAX_AI_REQUESTS_PER_USER_PER_DAY_PARAM'),
          },
        }),
    ),
  };
}
