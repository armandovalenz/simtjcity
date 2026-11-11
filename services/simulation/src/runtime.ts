// Runtime wiring: builds the Run_Api dependencies from the Lambda environment (SR-08) on the
// first call, so importing a handler module creates no AWS client. Nothing here runs in the
// unit tests; they inject the memory adapters into the handler functions directly.
import { createHash } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { ECSClient } from '@aws-sdk/client-ecs';
import { S3Client } from '@aws-sdk/client-s3';
import { SFNClient } from '@aws-sdk/client-sfn';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { RunApiDeps } from './api/deps.js';
import { LimitsCache } from './api/limits.js';
import { SystemClock } from './adapters/aws/clock.js';
import { AwsDb } from './adapters/aws/db.js';
import { AwsEcs } from './adapters/aws/ecs.js';
import { UlidIdSource } from './adapters/aws/id-source.js';
import { EmfMetrics } from './adapters/aws/metrics.js';
import { AwsObjectStore } from './adapters/aws/object-store.js';
import { AwsSfn } from './adapters/aws/sfn.js';
import { AwsSsm } from './adapters/aws/ssm.js';
import { createIotDataTransport } from '@simtj/realtime';
import { createRealtimeEventPublisher } from './adapters/realtime-publisher.js';
import { createLogger } from './log.js';
import { createPatchValidator, loadScenarioEngine } from './adapters/scenario-engine.js';
import type { RunCancelDeps } from './handlers/run-cancel.js';
import type { RunFailureHandlerDeps } from './handlers/run-failure-handler.js';
import type { RunFinalizerDeps } from './handlers/run-finalizer.js';
import type { RunValidatorDeps } from './handlers/run-validator.js';
import type { EventPublisherPort } from './ports/event-publisher.js';
import type { PatchValidator } from './ports/patch-validator.js';

function required(env: Readonly<Record<string, string | undefined>>, name: string): string {
  const value = env[name];
  if (value === undefined || value === '') throw new Error(`missing environment variable ${name}`);
  return value;
}

/**
 * Publishes through `@simtj/realtime` over IoT Core when `IOT_DATA_ENDPOINT` is set. Without it
 * the stand-in rejects every publish with a stated reason; `publishSafely` logs it and the run
 * status, which DynamoDB owns, is unaffected (4.7). Nothing is pretended to be published.
 */
export class UnavailableEventPublisher implements EventPublisherPort {
  publish(): Promise<void> {
    return Promise.reject(new Error('run event publisher is not wired (IOT_DATA_ENDPOINT unset)'));
  }
}
export function buildEventPublisher(
  env: Readonly<Record<string, string | undefined>>,
): EventPublisherPort {
  const endpoint = env['IOT_DATA_ENDPOINT'];
  if (endpoint === undefined || endpoint.trim() === '') return new UnavailableEventPublisher();
  return createRealtimeEventPublisher({
    transport: createIotDataTransport({ endpoint }),
    env: required(env, 'ENVIRONMENT'),
  });
}
export function buildRunApiDeps(
  env: Readonly<Record<string, string | undefined>> = process.env,
): RunApiDeps {
  const clock = new SystemClock();
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const stateMachineArn = required(env, 'RUN_STATE_MACHINE_ARN');
  const simulationsTable = required(env, 'SIMULATIONS_TABLE');
  const fallbackFlagName = env['FALLBACK_FLAG_NAME'];
  return {
    db: new AwsDb({
      client: doc,
      projectsTable: required(env, 'PROJECTS_TABLE'),
      simulationsTable,
    }),
    objects: new AwsObjectStore({
      client: new S3Client({}),
      bucket: required(env, 'ARTIFACTS_BUCKET'),
      clock,
    }),
    sfn: new AwsSfn({ client: new SFNClient({}), stateMachineArn }),
    clock,
    ids: new UlidIdSource(),
    log: createLogger(),
    metrics: new EmfMetrics(),
    events: buildEventPublisher(env),
    limits: new LimitsCache(new AwsSsm(new SSMClient({})), clock, {
      limitsPrefix: required(env, 'LIMITS_PREFIX'),
      ...(fallbackFlagName === undefined || fallbackFlagName === '' ? {} : { fallbackFlagName }),
    }),
    cursorSecret:
      env['RUN_CURSOR_SECRET'] ??
      createHash('sha256')
        .update(`simtj-run-cursor|${simulationsTable}|${stateMachineArn}`)
        .digest('hex'),
  };
}

let cached: RunApiDeps | undefined;

/** The shared dependencies of one Lambda execution environment. */
export function runApiDeps(): RunApiDeps {
  cached ??= buildRunApiDeps();
  return cached;
}

let cachedValidator: PatchValidator | undefined;
/** The Patch_Set_Validator over `@simtj/scenario-engine`; fails with a stated reason if absent. */
async function patchValidator(): Promise<PatchValidator> {
  cachedValidator ??= createPatchValidator(await loadScenarioEngine());
  return cachedValidator;
}

const environmentName = (env: Readonly<Record<string, string | undefined>>): string =>
  required(env, 'ENVIRONMENT');

/** Dependencies of `run-validator`. */
export async function runValidatorDeps(): Promise<RunValidatorDeps> {
  const { db, clock, events, log, objects } = runApiDeps();
  return { db, clock, events, log, objects, validator: await patchValidator() };
}

/** Dependencies of `run-finalizer`. */
export function runFinalizerDeps(
  env: Readonly<Record<string, string | undefined>> = process.env,
): RunFinalizerDeps {
  const { db, clock, events, log, objects, metrics, limits } = runApiDeps();
  return {
    db,
    clock,
    events,
    log,
    objects,
    metrics,
    prices: limits,
    environment: environmentName(env),
  };
}

function ecsOf(env: Readonly<Record<string, string | undefined>>): AwsEcs {
  return new AwsEcs({ client: new ECSClient({}), cluster: required(env, 'ECS_CLUSTER') });
}

/** Dependencies of `run-failure-handler`. */
export function runFailureHandlerDeps(
  env: Readonly<Record<string, string | undefined>> = process.env,
): RunFailureHandlerDeps {
  const { db, clock, events, log, metrics, limits } = runApiDeps();
  return {
    db,
    clock,
    events,
    log,
    metrics,
    ecs: ecsOf(env),
    prices: limits,
    environment: environmentName(env),
  };
}

/** Dependencies of `run-cancel`. */
export function runCancelDeps(
  env: Readonly<Record<string, string | undefined>> = process.env,
): RunCancelDeps {
  return {
    ...runApiDeps(),
    ecs: ecsOf(env),
    stateMachineArn: required(env, 'RUN_STATE_MACHINE_ARN'),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    random: Math.random,
  };
}
