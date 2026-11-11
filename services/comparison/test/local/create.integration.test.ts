// Credential-free integration test (task 9.4): the real adapters and the real handler against
// DynamoDB Local and MinIO. Run fixtures are contract-valid `fixedSnapshot` documents (a
// labeled generator, not SUMO output): no run output exists for the Zona Río fixture yet.
import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { GetCommand, PutCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { comparisonResultKey, sha256Hex } from '@simtj/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { DynamoMetaStore } from '../../src/adapters/dynamodb.js';
import { S3BlobStore } from '../../src/adapters/s3.js';
import { createRequestScope } from '../../src/adapters/scope.js';
import { buildPointerItem } from '../../src/app/pointer.js';
import type { BlobStore } from '../../src/app/ports.js';
import { createHandler, type HandlerPorts } from '../../src/handler.js';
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

const PROJECT = 'prj-00000000000000000000000001';
const suffix = randomBytes(4).toString('hex');
const names = {
  projects: `cmp-projects-${suffix}`,
  simulations: `cmp-simulations-${suffix}`,
  bucket: `cmp-artifacts-${suffix}`,
};

const baseline = fixedSnapshot({ n: 1 });
const candidate = fixedSnapshot({
  n: 2,
  scenarioVersionId: 'v000002',
  metrics: { meanTravelTimeSeconds: 8 },
});
const BODY = {
  projectId: PROJECT,
  baselineRunId: baseline.run.runId,
  comparisonRunIds: [candidate.run.runId],
};

let clients: ReturnType<typeof rawClients>;
let ifNoneMatchHonoured = false;
let skipReason = '';

async function bytesOf(s3: S3Client, key: string): Promise<Uint8Array | null> {
  try {
    const out = await s3.send(new GetObjectCommand({ Bucket: names.bucket, Key: key }));
    return (await out.Body?.transformToByteArray()) ?? null;
  } catch {
    return null;
  }
}

/** Copies the in-memory world (a labeled fake used only as a fixture builder) into the emulators. */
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

function freshWorld(): World {
  const w = new World();
  w.seedProject(PROJECT);
  w.seedSnapshot(baseline);
  w.seedSnapshot(candidate);
  return w;
}

function realPorts(blobs?: (real: BlobStore) => BlobStore): {
  ports: HandlerPorts;
  logger: CollectingLogger;
} {
  const scope = createRequestScope();
  const logger = new CollectingLogger();
  const real = new S3BlobStore({ client: clients.s3, bucket: names.bucket, scope });
  return {
    logger,
    ports: {
      meta: new DynamoMetaStore({
        client: clients.doc,
        projectsTable: names.projects,
        simulationsTable: names.simulations,
        scope,
      }),
      blobs: blobs === undefined ? real : blobs(real),
      clock: new SequenceClock(),
      ids: new SequenceIds(),
      logger,
      scope,
    },
  };
}

const post = (sub: string = SUBS.admin, role: string = 'simtj-admin') =>
  eventFor('POST /comparisons', { sub, groups: [role], body: BODY });

function requireEndpoint(ctx: TestContext): void {
  if (!ifNoneMatchHonoured) ctx.skip(skipReason);
}

beforeAll(async () => {
  clients = rawClients(endpointsFromEnv(process.env));
  await createInfrastructure(clients, names);
  // R-09: the emulator must honour `If-None-Match: *`, otherwise the suite is skipped.
  const key = `selftest/${randomUUID()}`;
  const put = (): Promise<unknown> =>
    clients.s3.send(
      new PutObjectCommand({
        Bucket: names.bucket,
        Key: key,
        Body: new Uint8Array([1]),
        IfNoneMatch: '*',
      }),
    );
  await put();
  try {
    await put();
    skipReason =
      'S3 endpoint does not honour If-None-Match: * (R-09); conditional create cannot be tested';
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    ifNoneMatchHonoured = status === 412 || status === 409;
    skipReason = ifNoneMatchHonoured
      ? ''
      : 'S3 endpoint failed the If-None-Match self-test unexpectedly';
  }
});

afterAll(() => {
  clients.ddb.destroy();
  clients.s3.destroy();
});

describe('Feature: scenario-comparison (integration, DynamoDB Local + MinIO)', () => {
  it('6.3, 6.4: create writes the object, then the pointer; a duplicate returns 200 unchanged', async (ctx) => {
    requireEndpoint(ctx);
    await load(freshWorld(), clients.doc, clients.s3);
    const { ports } = realPorts();
    const h = createHandler(ports);
    const created = await h(post(), CONTEXT);
    expect(created.statusCode).toBe(201);
    const body = JSON.parse(created.body) as { comparisonId: string; comparable: boolean };
    expect(body.comparable).toBe(true);
    const key = comparisonResultKey({ projectId: PROJECT, comparisonId: body.comparisonId });
    const stored = await bytesOf(clients.s3, key);
    expect(stored).not.toBeNull();
    const pointer = await clients.doc.send(
      new GetCommand({
        TableName: names.projects,
        Key: { PK: `COMPARISON#${body.comparisonId}`, SK: 'META' },
        ConsistentRead: true,
      }),
    );
    expect(pointer.Item?.['resultChecksum']).toBe(
      `sha256:${sha256Hex(stored ?? new Uint8Array())}`,
    );
    expect(pointer.Item?.['ProjectItemsPK']).toBe(`PROJECTITEMS#${PROJECT}`);
    expect(pointer.Item?.['createdBy']).toBe(SUBS.admin);
    const dup = await h(post(SUBS.scenarioAdmin, 'simtj-scenario-admin'), CONTEXT);
    // A non-member Scenario Admin cannot see the project: 404, nothing changes.
    expect(dup.statusCode).toBe(404);
    const again = await h(post(), CONTEXT);
    expect(again.statusCode).toBe(200);
    expect(JSON.parse(again.body)).toEqual(body);
    expect(await bytesOf(clients.s3, key)).toEqual(stored);
  });

  it('6.6: an object without a pointer is adopted and the pointer completed (real 412)', async (ctx) => {
    requireEndpoint(ctx);
    const project = 'prj-00000000000000000000000031';
    const b = fixedSnapshot({ n: 31, projectId: project });
    const c = fixedSnapshot({ n: 32, projectId: project, scenarioVersionId: 'v000002' });
    const body = {
      projectId: project,
      baselineRunId: b.run.runId,
      comparisonRunIds: [c.run.runId],
    };
    const send = (ports: HandlerPorts) =>
      createHandler(ports)(
        eventFor('POST /comparisons', { sub: SUBS.admin, groups: ['simtj-admin'], body }),
        CONTEXT,
      );
    // Another request wrote the object and never wrote the pointer: build the bytes in a
    // throwaway in-memory world, then place them in the emulator with a real conditional put.
    const prior = new World();
    prior.seedProject(project);
    prior.seedSnapshot(b);
    prior.seedSnapshot(c);
    const made = JSON.parse((await send(prior.ports())).body) as { comparisonId: string };
    const key = comparisonResultKey({ projectId: project, comparisonId: made.comparisonId });
    const bytes = await prior.blobs.get(key);
    if (bytes === null) throw new Error('setup stored nothing');
    const w = new World();
    w.seedProject(project);
    w.seedSnapshot(b);
    w.seedSnapshot(c);
    await load(w, clients.doc, clients.s3);
    await clients.s3.send(
      new PutObjectCommand({ Bucket: names.bucket, Key: key, Body: bytes, IfNoneMatch: '*' }),
    );
    const res = await send(realPorts().ports);
    expect(res.statusCode).toBe(201);
    expect(JSON.parse(res.body)).toEqual(JSON.parse(new TextDecoder().decode(bytes)));
    const pointer = await clients.doc.send(
      new GetCommand({
        TableName: names.projects,
        Key: { PK: `COMPARISON#${made.comparisonId}`, SK: 'META' },
        ConsistentRead: true,
      }),
    );
    expect(pointer.Item?.['resultChecksum']).toBe(`sha256:${sha256Hex(bytes)}`);
    expect(await bytesOf(clients.s3, key)).toEqual(bytes);
  });

  it('6.4: the real ConditionCheck maps to the four putPointerIfProjectActive outcomes', async (ctx) => {
    requireEndpoint(ctx);
    const scope = createRequestScope();
    const meta = new DynamoMetaStore({
      client: clients.doc,
      projectsTable: names.projects,
      simulationsTable: names.simulations,
      scope,
    });
    const active = 'prj-00000000000000000000000007';
    const deleting = 'prj-00000000000000000000000008';
    const w = new World();
    w.seedProject(active);
    w.seedProject(deleting, { deleting: true });
    await load(w, clients.doc, clients.s3);
    const make = (projectId: string, hex: string) =>
      buildPointerItem({
        result: {
          comparisonId: `cmp-${hex}`,
          projectId,
          baselineRunId: baseline.run.runId,
          comparisonRunIds: [candidate.run.runId],
          comparisonKind: 'STREET_CHANGE',
          comparable: true,
          createdAt: '2026-11-12T18:00:00.000Z',
        },
        resultS3Key: 'k',
        resultChecksum: `sha256:${'a'.repeat(64)}`,
        createdBy: SUBS.admin,
      });
    const a = make(active, 'a'.repeat(26));
    expect(await meta.putPointerIfProjectActive(a, active)).toBe('written');
    expect(await meta.putPointerIfProjectActive(a, active)).toBe('exists');
    const b = make(deleting, 'b'.repeat(26));
    expect(await meta.putPointerIfProjectActive(b, deleting)).toBe('projectGone');
    // An existing pointer whose project is gone: seed it directly, then retry.
    await clients.doc.send(new PutCommand({ TableName: names.projects, Item: b }));
    expect(await meta.putPointerIfProjectActive(b, deleting)).toBe('existsAndProjectGone');
    const missingProject = 'prj-00000000000000000000000009';
    expect(
      await meta.putPointerIfProjectActive(make(missingProject, 'c'.repeat(26)), missingProject),
    ).toBe('projectGone');
  });

  it('SC-12: a project that starts deleting after the S3 write gets 404 and the object is removed', async (ctx) => {
    requireEndpoint(ctx);
    const project = 'prj-00000000000000000000000011';
    const b = fixedSnapshot({ n: 11, projectId: project });
    const c = fixedSnapshot({ n: 12, projectId: project, scenarioVersionId: 'v000002' });
    const w = new World();
    w.seedProject(project);
    w.seedSnapshot(b);
    w.seedSnapshot(c);
    await load(w, clients.doc, clients.s3);
    let written: string | undefined;
    const { ports } = realPorts((real) => ({
      get: (k) => real.get(k),
      deleteWritten: (k) => real.deleteWritten(k),
      putIfAbsent: async (k, bytes, meta) => {
        const out = await real.putIfAbsent(k, bytes, meta);
        written = k;
        const current = await clients.doc.send(
          new GetCommand({
            TableName: names.projects,
            Key: { PK: `PROJECT#${project}`, SK: 'META' },
          }),
        );
        await clients.doc.send(
          new PutCommand({ TableName: names.projects, Item: { ...current.Item, deleting: true } }),
        );
        return out;
      },
    }));
    const res = await createHandler(ports)(
      eventFor('POST /comparisons', {
        sub: SUBS.admin,
        groups: ['simtj-admin'],
        body: { projectId: project, baselineRunId: b.run.runId, comparisonRunIds: [c.run.runId] },
      }),
      CONTEXT,
    );
    expect(res.statusCode).toBe(404);
    expect((JSON.parse(res.body) as { message: string }).message).toBe('Not found.');
    expect(written).toBeDefined();
    expect(await bytesOf(clients.s3, written ?? '')).toBeNull();
  });

  it('13.1, 13.2: the real GSI1 lists newest first, ties by comparisonId ascending, in pages of 50', async (ctx) => {
    requireEndpoint(ctx);
    const project = 'prj-00000000000000000000000021';
    const w = new World();
    w.seedProject(project);
    await load(w, clients.doc, clients.s3);
    for (let k = 0; k < 55; k += 1) {
      const hex = k.toString(16).padStart(26, '0');
      await clients.doc.send(
        new PutCommand({
          TableName: names.projects,
          Item: buildPointerItem({
            result: {
              comparisonId: `cmp-${hex}`,
              projectId: project,
              baselineRunId: baseline.run.runId,
              comparisonRunIds: [candidate.run.runId],
              comparisonKind: 'STREET_CHANGE',
              comparable: true,
              createdAt: k < 5 ? '2026-11-12T18:00:01.000Z' : '2026-11-12T18:00:00.000Z',
            },
            resultS3Key: 'k',
            resultChecksum: `sha256:${'a'.repeat(64)}`,
            createdBy: SUBS.admin,
          }),
        }),
      );
    }
    const { ports } = realPorts();
    const h = createHandler(ports);
    const list = (nextToken?: string) =>
      h(
        eventFor('GET /projects/{projectId}/comparisons', {
          sub: SUBS.admin,
          groups: ['simtj-admin'],
          pathParameters: { projectId: project },
          ...(nextToken === undefined ? {} : { query: { nextToken } }),
        }),
        CONTEXT,
      );
    const page1 = JSON.parse((await list()).body) as {
      items: { comparisonId: string; createdAt: string }[];
      nextToken: string | null;
    };
    expect(page1.items).toHaveLength(50);
    expect(page1.nextToken).not.toBeNull();
    expect(page1.items.slice(0, 5).every((i) => i.createdAt === '2026-11-12T18:00:01.000Z')).toBe(
      true,
    );
    expect(page1.items.slice(0, 5).map((i) => i.comparisonId)).toEqual(
      [0, 1, 2, 3, 4].map((k) => `cmp-${k.toString(16).padStart(26, '0')}`),
    );
    const page2 = JSON.parse((await list(page1.nextToken ?? undefined)).body) as typeof page1;
    expect(page2.items).toHaveLength(5);
    expect(page2.nextToken).toBeNull();
    const ids = [...page1.items, ...page2.items].map((i) => i.comparisonId);
    expect(new Set(ids).size).toBe(55);
  });
});
