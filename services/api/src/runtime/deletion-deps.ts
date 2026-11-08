// Production wiring of the two project-deletion components (IR-019). Kept apart
// from `deps.ts` so concurrent edits to that shared file do not collide.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { S3Client } from '@aws-sdk/client-s3';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { randomBytes } from 'node:crypto';
import { AwsBlob, AwsDb, AwsInvoker, requireEnv } from '../adapters/aws/index.js';
import { UlidIds } from '../adapters/memory/ids.js';
import { DEFAULT_MAX_PROJECT_DELETION_SECONDS } from '../domain/project-deletion.js';
import type { Deps } from '../http/pipeline.js';
import { createLogger } from '../log/logger.js';
import type { Blob, CognitoPort, Invoker, Jobs, Params } from '../ports/index.js';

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

type Env = Readonly<Record<string, string | undefined>>;

function baseDeps(env: Env): Pick<Deps, 'db' | 'clock' | 'ids' | 'logger'> {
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
  };
}

/**
 * Reads `maxProjectDeletionSeconds` per call from the SSM path in
 * `MAX_PROJECT_DELETION_SECONDS_PARAM`. When that variable is absent the default
 * (900) applies. `api-stack.ts` sets it for the worker only (infra-agent gap:
 * the API needs it, and `ssm:GetParameter`, for the 29.23 staleness test).
 */
export function createMaxProjectDeletionSecondsReader(
  env: Env = process.env,
  client: SSMClient = new SSMClient({}),
): () => Promise<number> {
  const name = env['MAX_PROJECT_DELETION_SECONDS_PARAM'];
  return async () => {
    if (name === undefined || name === '') return DEFAULT_MAX_PROJECT_DELETION_SECONDS;
    const out = await client.send(new GetParameterCommand({ Name: name }));
    const value = Number(out.Parameter?.Value);
    if (!Number.isFinite(value) || value <= 0) throw new Error('InvalidParameter');
    return value;
  };
}

/** `project-delete-api`: tables, index name and `PROJECT_DELETE_WORKER_FUNCTION`. */
export function createProjectDeleteApiDeps(env: Env = process.env): Deps {
  return {
    ...baseDeps(env),
    invoker: new AwsInvoker({
      client: new LambdaClient({}),
      deletionWorkerFunction: requireEnv(env, 'PROJECT_DELETE_WORKER_FUNCTION'),
    }),
    blob: unavailable('blob') as Blob,
    jobs: unavailable('jobs') as Jobs,
    params: unavailable('params') as Params,
    cognito: unavailable('cognito') as CognitoPort,
  };
}

/** `project-delete-worker`: tables, index name and `ARTIFACT_BUCKET`. */
export function createProjectDeleteWorkerDeps(env: Env = process.env): Deps {
  return {
    ...baseDeps(env),
    blob: new AwsBlob({ client: new S3Client({}), bucket: requireEnv(env, 'ARTIFACT_BUCKET') }),
    invoker: unavailable('invoker') as Invoker,
    jobs: unavailable('jobs') as Jobs,
    params: unavailable('params') as Params,
    cognito: unavailable('cognito') as CognitoPort,
  };
}
