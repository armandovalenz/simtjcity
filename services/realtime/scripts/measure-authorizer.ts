// Local measurements for services/realtime/MEASUREMENTS.md. Runs the REAL authorizer handler
// in-process with the local JWKS and memory lookups. This is local handler timing on the machine
// that runs it. It is NOT the dev authorizer latency of criterion 1.11, which needs a deployed
// Lambda and IoT Core. It also sizes the largest telemetry payload from Requirement 6.1.
import { arch, cpus, platform, release, totalmem } from 'node:os';
import {
  CURRENT_SCHEMA_VERSION,
  MAX_MQTT_PAYLOAD_BYTES,
  MAX_TELEMETRY_VEHICLES_PER_PART,
} from '@simtj/contracts';
import { createMemoryLookups } from '../src/authorizer/memory-lookups.js';
import { loadAuthorizerConfig } from '../src/authorizer/config.js';
import { createAuthorizerHandler } from '../src/authorizer/handler.js';
import { createTokenVerifier } from '../src/authorizer/token.js';
import { preparePublish } from '../src/publisher/prepare.js';
import { createLocalJwks } from '../src/testing/local-jwks.js';

const RUNS = 50;
const SUB = '123e4567-e89b-12d3-a456-426614174000';
const PROJECT = 'prj-measure';
const RUN = 'run-measure';
const CONTEXT = { invokedFunctionArn: 'arn:aws:lambda:us-west-2:123456789012:function:authorizer' };

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.max(0, rank - 1)] ?? Number.NaN;
}
const fmt = (n: number): string => n.toFixed(3);

async function timeHandler(): Promise<{ cold: number[]; warm: number[] }> {
  const jwks = createLocalJwks();
  const token = jwks.signAccessToken({ sub: SUB, 'cognito:groups': ['simtj-scenario-runner'] });
  const config = loadAuthorizerConfig({
    USER_POOL_ID: jwks.userPoolId,
    ACCEPTED_CLIENT_IDS: jwks.clientId,
    SIMULATIONS_TABLE: 'sim',
    PROJECTS_TABLE: 'prj',
    TOPIC_PREFIX: 'simtj/dev/',
    AWS_REGION: 'us-west-2',
  });
  const lookups = createMemoryLookups({
    runs: { [RUN]: PROJECT },
    projects: { [PROJECT]: 'active' },
    members: { [PROJECT]: [SUB] },
  });
  const event = {
    protocolData: {
      http: {
        queryString: `x-amz-customauthorizer-name=simtj-dev-authorizer&runId=${RUN}&token=${encodeURIComponent(token)}`,
      },
    },
  };
  const make = () =>
    createAuthorizerHandler({
      config,
      verifier: createTokenVerifier(
        { userPoolId: jwks.userPoolId, clientIds: [jwks.clientId] },
        {
          onVerifier: (v) => {
            jwks.preload(v);
          },
        },
      ),
      runs: lookups.runs,
      projects: lookups.projects,
      members: lookups.members,
      clock: { nowMs: () => Date.now() },
      log: () => undefined,
    });
  const once = async (handler: ReturnType<typeof make>): Promise<number> => {
    const start = performance.now();
    const response = await handler(event, CONTEXT);
    const ms = performance.now() - start;
    if (!response.isAuthenticated) throw new Error('measurement setup: the handler denied');
    return ms;
  };
  // Cold: a new handler (new verifier, nothing cached) per run, as a new container would have.
  const cold: number[] = [];
  for (let i = 0; i < RUNS; i += 1) cold.push(await once(make()));
  // Warm: one handler, repeated.
  const warmHandler = make();
  await once(warmHandler);
  const warm: number[] = [];
  for (let i = 0; i < RUNS; i += 1) warm.push(await once(warmHandler));
  return { cold, warm };
}

function telemetryBytes(idLength: number): { bytes: number; limit: number } {
  const vehicles = Array.from({ length: MAX_TELEMETRY_VEHICLES_PER_PART }, (_, i) => ({
    vehicleId: `v${String(i).padStart(3, '0')}`.padEnd(idLength, 'x'),
    position: [-117.0123456789012 - i * 1e-9, 32.5123456789012 + i * 1e-9],
    speedMps: 13.12345678901234,
    headingDeg: 359.123456789012,
    vehicleType: 'passenger_car',
  }));
  const event = {
    schemaVersion: CURRENT_SCHEMA_VERSION.RunEvent,
    eventId: 'ev-measure',
    runId: RUN,
    sequence: 4_000_001,
    occurredAt: '2026-11-01T09:00:00Z',
    correlationId: '11111111-2222-4333-8444-555555555555',
    type: 'run.telemetry',
    sample: { simTimeSeconds: 123.456, part: 1, partCount: 1, vehicles },
  };
  const prepared = preparePublish(
    event,
    { env: 'dev', projectId: PROJECT },
    () => '11111111-2222-4333-8444-555555555555',
  );
  if (!prepared.ok) throw new Error(`telemetry sizing: ${prepared.error.code}`);
  return { bytes: prepared.payload.length, limit: MAX_MQTT_PAYLOAD_BYTES };
}

const { cold, warm } = await timeHandler();
const stats = (v: number[]) =>
  `p50=${fmt(percentile(v, 50))} p95=${fmt(percentile(v, 95))} max=${fmt(Math.max(...v))}`;
const out = {
  when: new Date().toISOString(),
  node: process.version,
  machine: `${cpus()[0]?.model ?? 'unknown cpu'} x${String(cpus().length)}, ${(totalmem() / 2 ** 30).toFixed(0)} GiB, ${platform()} ${release()} ${arch()}`,
};
console.log(JSON.stringify(out));
console.log(`handler cold (new handler per run, n=${String(RUNS)}) ms: ${stats(cold)}`);
console.log(`handler warm (one handler, n=${String(RUNS)}) ms: ${stats(warm)}`);
for (const id of [8, 128]) {
  const t = telemetryBytes(id);
  console.log(
    `telemetry payload (one part), ${String(MAX_TELEMETRY_VEHICLES_PER_PART)} vehicles, vehicleId length ${String(id)}: ${String(t.bytes)} bytes (limit ${String(t.limit)})`,
  );
}
