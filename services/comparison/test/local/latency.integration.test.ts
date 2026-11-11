// Latency harness (task 17.1, R-08). At least 20 `POST /comparisons` with 1 baseline and
// MAX_COMPARISON_RUNS candidates each, through the real handler and the real adapters against
// DynamoDB Local and MinIO. It measures the handler only: no API Gateway, no Lambda cold start, no
// network to AWS. It prints the sample count, p50 and p95 for EVIDENCE.md; it asserts nothing about
// the 2,000 ms target, which stays a hypothesis until a `dev` measurement exists.
//
// A create needs a fresh Input_Set per sample, so each sample uses its own project, with runs built
// by the generator that also produced `fixtures/runs/` (parameterized by project ID).
import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { PutCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { MAX_COMPARISON_RUNS } from '@simtj/contracts';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DynamoMetaStore } from '../../src/adapters/dynamodb.js';
import { S3BlobStore } from '../../src/adapters/s3.js';
import { createRequestScope } from '../../src/adapters/scope.js';
import { createHandler } from '../../src/handler.js';
import { fixedSnapshot } from '../../src/testing/fixed-snapshots.js';
import {
  CollectingLogger,
  CONTEXT,
  eventFor,
  SequenceClock,
  SequenceIds,
  SUBS,
  World,
} from '../../src/testing/world.js';
import { createInfrastructure, endpointsFromEnv, rawClients } from './tables.js';

const SAMPLES = Math.max(20, Number(process.env['LATENCY_SAMPLES'] ?? '20'));
const suffix = randomBytes(4).toString('hex');
const names = {
  projects: `lat-projects-${suffix}`,
  simulations: `lat-simulations-${suffix}`,
  bucket: `lat-artifacts-${suffix}`,
};
let clients: ReturnType<typeof rawClients>;

const projectOf = (i: number): string => `prj-${String(i + 1).padStart(26, '0')}`;

function worldFor(i: number): { world: World; body: Record<string, unknown> } {
  const projectId = projectOf(i);
  const base = { projectId, networkRevisionId: 'net-fixture-zona-rio-v1' };
  const baseline = fixedSnapshot({ ...base, n: 1 });
  const candidates = Array.from({ length: MAX_COMPARISON_RUNS }, (_v, k) =>
    fixedSnapshot({
      ...base,
      n: k + 2,
      scenarioVersionId: 'v000002',
      metrics: { meanTravelTimeSeconds: 10 + k },
    }),
  );
  const world = new World();
  world.seedProject(projectId);
  world.seedSnapshot(baseline);
  for (const c of candidates) world.seedSnapshot(c);
  return {
    world,
    body: {
      projectId,
      baselineRunId: baseline.run.runId,
      comparisonRunIds: candidates.map((c) => c.run.runId),
    },
  };
}

async function load(world: World, doc: DynamoDBDocumentClient, s3: S3Client): Promise<void> {
  const tables = JSON.parse(world.meta.snapshot()) as {
    projects: [string, Record<string, unknown>][];
    simulations: [string, Record<string, unknown>][];
  };
  for (const [, item] of tables.projects) {
    await doc.send(new PutCommand({ TableName: names.projects, Item: item }));
  }
  for (const [, item] of tables.simulations) {
    await doc.send(new PutCommand({ TableName: names.simulations, Item: item }));
  }
  const blobs = JSON.parse(world.blobs.snapshot()) as [string, string][];
  for (const [key, b64] of blobs) {
    await s3.send(
      new PutObjectCommand({ Bucket: names.bucket, Key: key, Body: Buffer.from(b64, 'base64') }),
    );
  }
}

const percentile = (sorted: readonly number[], p: number): number => {
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))] ?? Number.NaN;
};

beforeAll(async () => {
  clients = rawClients(endpointsFromEnv(process.env));
  await createInfrastructure(clients, names);
});
afterAll(() => {
  clients.ddb.destroy();
  clients.s3.destroy();
});

describe('Feature: scenario-comparison (latency harness, local emulators)', () => {
  it(`measures ${String(SAMPLES)} creates of 1 baseline and ${String(MAX_COMPARISON_RUNS)} candidates`, async () => {
    const scope = createRequestScope();
    const logger = new CollectingLogger();
    const handler = createHandler({
      meta: new DynamoMetaStore({
        client: clients.doc,
        projectsTable: names.projects,
        simulationsTable: names.simulations,
        scope,
      }),
      blobs: new S3BlobStore({ client: clients.s3, bucket: names.bucket, scope }),
      clock: new SequenceClock(),
      ids: new SequenceIds(),
      logger,
      scope,
    });
    const millis: number[] = [];
    for (let i = 0; i < SAMPLES; i += 1) {
      const { world, body } = worldFor(i);
      await load(world, clients.doc, clients.s3);
      const event = eventFor('POST /comparisons', {
        sub: SUBS.admin,
        groups: ['simtj-admin'],
        body,
      });
      const started = performance.now();
      const res = await handler(event, CONTEXT);
      millis.push(performance.now() - started);
      expect(res.statusCode).toBe(201);
    }
    const sorted = [...millis].sort((a, b) => a - b);
    const line = {
      samples: sorted.length,
      p50Ms: Number(percentile(sorted, 50).toFixed(1)),
      p95Ms: Number(percentile(sorted, 95).toFixed(1)),
      maxMs: Number((sorted[sorted.length - 1] ?? Number.NaN).toFixed(1)),
      environment: 'local: DynamoDB Local + MinIO, handler only, in-process',
    };
    // The numbers go to the run output so a human can copy them into EVIDENCE.md.
    process.stdout.write(`LATENCY ${JSON.stringify(line)}\n`);
    expect(line.samples).toBeGreaterThanOrEqual(20);
  });
});
