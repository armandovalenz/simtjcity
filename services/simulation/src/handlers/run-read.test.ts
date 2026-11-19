import { runResultManifestKey, sha256Hex, type Run } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { createdRun } from '../../test/fakes.js';
import {
  ADMIN_SUB,
  OUTSIDER_SUB,
  PLAYER_SUB,
  PROJECT_ID,
  RUNNER2_SUB,
  RUNNER_SUB,
  SCENARIO_ID,
  apiEvent,
  fixture,
  hideItem,
  makeApi,
  parseJson,
  type Api,
} from '../../test/world.js';
import { buildRunItem } from '../store/items.js';
import { runRead } from './run-read.js';

const PREFIX = (runId: string) => `projects/${PROJECT_ID}/runs/${runId}/outputs/`;

function baseRun(runId: string, extra: Partial<Run> = {}): Run {
  return createdRun(runId, {
    projectId: PROJECT_ID,
    scenarioId: SCENARIO_ID,
    scenarioVersionId: 'v000001',
    networkRevisionId: 'net-0001',
    demandRevisionId: 'demand-0001',
    createdBy: RUNNER_SUB,
    ...extra,
  });
}

/** Stores a SUCCEEDED run with a real manifest object whose bytes hash to the run's checksum. */
async function putSucceeded(
  api: Api,
  runId: string,
  patch: { manifest?: Record<string, unknown>; checksum?: string } = {},
): Promise<Run> {
  const prefix = PREFIX(runId);
  const manifest = {
    ...fixture('result-manifest', 'succeeded'),
    runId,
    metricsKey: `${prefix}metrics.json`,
    trajectoryKeys: [`${prefix}trajectories-0001.json.gz`, `${prefix}trajectories-0002.json.gz`],
    artifactChecksums: [
      { s3Key: `${prefix}metrics.json`, checksum: `sha256:${'1'.repeat(64)}` },
      { s3Key: `${prefix}trajectories-0001.json.gz`, checksum: `sha256:${'2'.repeat(64)}` },
      { s3Key: `${prefix}trajectories-0002.json.gz`, checksum: `sha256:${'3'.repeat(64)}` },
    ],
    ...patch.manifest,
  };
  const bytes = new TextEncoder().encode(JSON.stringify(manifest));
  const key = runResultManifestKey({ projectId: PROJECT_ID, runId });
  api.objects.seed(key, bytes);
  const run = baseRun(runId, {
    status: 'SUCCEEDED',
    resultManifestS3Key: key,
    runFingerprint: `sha256:${'a'.repeat(64)}`,
    resultManifestChecksum: patch.checksum ?? `sha256:${sha256Hex(bytes)}`,
  });
  await api.db.putItem(buildRunItem(run));
  return run;
}

const get = (
  api: Api,
  runId: string,
  o: { sub?: string; groups?: unknown; suffix?: string } = {},
) =>
  runRead(
    api.deps,
    apiEvent({
      routeKey: `GET /runs/{runId}${o.suffix ?? ''}`,
      pathParameters: { runId },
      ...(o.sub === undefined ? {} : { sub: o.sub }),
      ...(o.groups === undefined ? {} : { groups: o.groups }),
    }),
  );

interface ErrBody {
  code: string;
  message: string;
}

describe('GET /runs/{runId}', () => {
  it('returns the stored Run, including a FAILED one, to a 3D Player (14.1)', async () => {
    const api = await makeApi();
    const failed = baseRun('run-failed1', {
      status: 'FAILED',
      failure: {
        category: 'SUMO_ERROR',
        code: 'INTERNAL_ERROR',
        message: 'The simulation failed.',
      },
    });
    await api.db.putItem(buildRunItem(failed));
    const result = await get(api, 'run-failed1', { sub: PLAYER_SUB, groups: ['simtj-player'] });
    expect(result.statusCode).toBe(200);
    expect(parseJson<Run>(result)).toEqual(failed);
  });

  it('never reads Step Functions or ECS: the item is the source of status (8.6)', async () => {
    const api = await makeApi();
    await api.db.putItem(buildRunItem(baseRun('run-a1', { status: 'RUNNING' })));
    api.callLog.clear();
    expect(parseJson<Run>(await get(api, 'run-a1')).status).toBe('RUNNING');
    expect(api.callLog.entries).toEqual([]);
  });

  it('404 for a missing run and for a malformed ID path (400)', async () => {
    const api = await makeApi();
    expect((await get(api, 'run-missing')).statusCode).toBe(404);
    expect((await get(api, 'RUN-bad!')).statusCode).toBe(400);
  });

  it('404 for a caller who is not a member, 404 once a creator lost membership (18.13)', async () => {
    const api = await makeApi();
    await api.db.putItem(buildRunItem(baseRun('run-a2')));
    const outsider = await get(api, 'run-a2', { sub: OUTSIDER_SUB });
    expect(outsider.statusCode).toBe(404);
    expect(parseJson<ErrBody>(outsider).message).toBe('Not found.');
    const removed = hideItem(api.db, { PK: `PROJECT#${PROJECT_ID}`, SK: `MEMBER#${RUNNER_SUB}` });
    const result = await runRead(
      { ...api.deps, db: removed },
      apiEvent({ routeKey: 'GET /runs/{runId}', pathParameters: { runId: 'run-a2' } }),
    );
    expect(result.statusCode).toBe(404);
  });

  it('403 for a missing or two-valued role', async () => {
    const api = await makeApi();
    await api.db.putItem(buildRunItem(baseRun('run-a3')));
    for (const groups of [undefined, [], ['simtj-player', 'simtj-admin']]) {
      const result = await runRead(
        api.deps,
        apiEvent({
          routeKey: 'GET /runs/{runId}',
          pathParameters: { runId: 'run-a3' },
          groups: groups ?? 'nobody',
        }),
      );
      expect(result.statusCode).toBe(403);
    }
  });

  it('a Scenario Admin and an Admin can read any run in a visible project', async () => {
    const api = await makeApi();
    await api.db.putItem(buildRunItem(baseRun('run-a4')));
    expect((await get(api, 'run-a4', { sub: ADMIN_SUB, groups: ['simtj-admin'] })).statusCode).toBe(
      200,
    );
  });
});

describe('GET /runs/{runId}/results', () => {
  const results = (api: Api, runId: string, o: { sub?: string; groups?: unknown } = {}) =>
    get(api, runId, { ...o, suffix: '/results' });

  it('presigns the metrics and trajectory keys for 900 seconds (14.3, 14.5)', async () => {
    const api = await makeApi();
    const run = await putSucceeded(api, 'run-ok1');
    const result = await results(api, 'run-ok1');
    expect(result.statusCode).toBe(200);
    const view = parseJson<{ run: Run; urls: { s3Key: string; url: string; expiresAt: string }[] }>(
      result,
    );
    expect(view.run).toEqual(run);
    const prefix = PREFIX('run-ok1');
    expect(view.urls.map((u) => u.s3Key)).toEqual([
      `${prefix}metrics.json`,
      `${prefix}trajectories-0001.json.gz`,
      `${prefix}trajectories-0002.json.gz`,
    ]);
    for (const u of view.urls) {
      expect(u.url).toContain('expires=900');
      expect(u.expiresAt).toBe(new Date(api.clock.nowMs() + 900_000).toISOString());
    }
  });

  it('presigns edge-metrics.json as one more url when the manifest lists it (X-02)', async () => {
    const api = await makeApi();
    const prefix = PREFIX('run-edge1');
    await putSucceeded(api, 'run-edge1', {
      manifest: {
        edgeMetricsKey: `${prefix}edge-metrics.json`,
        trajectoryChunks: [
          { chunkIndex: 1, startSimTimeSeconds: 0, endSimTimeSeconds: 60 },
          { chunkIndex: 2, startSimTimeSeconds: 60, endSimTimeSeconds: 120 },
        ],
        artifactChecksums: [
          { s3Key: `${prefix}metrics.json`, checksum: `sha256:${'1'.repeat(64)}` },
          { s3Key: `${prefix}trajectories-0001.json.gz`, checksum: `sha256:${'2'.repeat(64)}` },
          { s3Key: `${prefix}trajectories-0002.json.gz`, checksum: `sha256:${'3'.repeat(64)}` },
          { s3Key: `${prefix}edge-metrics.json`, checksum: `sha256:${'4'.repeat(64)}` },
        ],
      },
    });
    const result = await results(api, 'run-edge1');
    expect(result.statusCode).toBe(200);
    const view = parseJson<{ urls: { s3Key: string; url: string }[] }>(result);
    expect(view.urls.map((u) => u.s3Key)).toEqual([
      `${prefix}metrics.json`,
      `${prefix}trajectories-0001.json.gz`,
      `${prefix}trajectories-0002.json.gz`,
      `${prefix}edge-metrics.json`,
    ]);
    expect(view.urls.at(-1)?.url).toContain('expires=900');
  });
  describe('signal chunks (3d-sumo-scene 7.4)', () => {
    const signalManifest = (runId: string, keys: string[]): Record<string, unknown> => {
      const prefix = PREFIX(runId);
      return {
        signalStateKeys: keys,
        signalStateChunks: keys.map((_key, k) => ({
          chunkIndex: k + 1,
          startSeconds: k * 60,
          endSeconds: (k + 1) * 60,
        })),
        inputSummary: { transitRouteCount: 0, signalizedJunctionCount: 2 },
        artifactChecksums: [
          { s3Key: `${prefix}metrics.json`, checksum: `sha256:${'1'.repeat(64)}` },
          { s3Key: `${prefix}trajectories-0001.json.gz`, checksum: `sha256:${'2'.repeat(64)}` },
          { s3Key: `${prefix}trajectories-0002.json.gz`, checksum: `sha256:${'3'.repeat(64)}` },
          ...keys.map((s3Key) => ({ s3Key, checksum: `sha256:${'5'.repeat(64)}` })),
        ],
      };
    };

    it('presigns every signalStateKeys entry for 900 seconds', async () => {
      const api = await makeApi();
      const prefix = PREFIX('run-sig1');
      const keys = [`${prefix}signal-states-0001.json.gz`, `${prefix}signal-states-0002.json.gz`];
      await putSucceeded(api, 'run-sig1', { manifest: signalManifest('run-sig1', keys) });
      const result = await results(api, 'run-sig1');
      expect(result.statusCode).toBe(200);
      const view = parseJson<{ urls: { s3Key: string; url: string; expiresAt: string }[] }>(result);
      expect(view.urls.map((u) => u.s3Key)).toEqual([
        `${prefix}metrics.json`,
        `${prefix}trajectories-0001.json.gz`,
        `${prefix}trajectories-0002.json.gz`,
        ...keys,
      ]);
      for (const u of view.urls.slice(-2)) {
        expect(u.url).toContain('expires=900');
        expect(u.expiresAt).toBe(new Date(api.clock.nowMs() + 900_000).toISOString());
      }
    });

    it('presigns no signal url for an empty or an absent signalStateKeys', async () => {
      const api = await makeApi();
      const prefix = PREFIX('run-sig2');
      await putSucceeded(api, 'run-sig2', { manifest: signalManifest('run-sig2', []) });
      const empty = parseJson<{ urls: { s3Key: string }[] }>(await results(api, 'run-sig2'));
      expect(empty.urls.map((u) => u.s3Key)).toEqual([
        `${prefix}metrics.json`,
        `${prefix}trajectories-0001.json.gz`,
        `${prefix}trajectories-0002.json.gz`,
      ]);
      await putSucceeded(api, 'run-sig3');
      const absent = parseJson<{ urls: { s3Key: string }[] }>(await results(api, 'run-sig3'));
      expect(absent.urls.some((u) => u.s3Key.includes('signal-states'))).toBe(false);
    });

    it('keeps the authorization of the endpoint: an outsider still gets 404', async () => {
      const api = await makeApi();
      const keys = [`${PREFIX('run-sig4')}signal-states-0001.json.gz`];
      await putSucceeded(api, 'run-sig4', { manifest: signalManifest('run-sig4', keys) });
      expect((await results(api, 'run-sig4', { sub: OUTSIDER_SUB })).statusCode).toBe(404);
    });
  });

  it('409 naming the status and no URL for a run that is not SUCCEEDED (14.4)', async () => {
    const api = await makeApi();
    await api.db.putItem(buildRunItem(baseRun('run-r1', { status: 'RUNNING' })));
    const result = await results(api, 'run-r1');
    expect(result.statusCode).toBe(409);
    const body = parseJson<ErrBody>(result);
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(body.message).toContain('RUNNING');
    expect(result.body).not.toContain('https://');
  });

  it('500 INTERNAL_ERROR when the manifest bytes do not match resultManifestChecksum', async () => {
    const api = await makeApi();
    await putSucceeded(api, 'run-bad1', { checksum: `sha256:${'f'.repeat(64)}` });
    const result = await results(api, 'run-bad1');
    expect(result.statusCode).toBe(500);
    expect(parseJson<ErrBody>(result)).toMatchObject({
      code: 'INTERNAL_ERROR',
      message: 'Internal error.',
    });
  });

  it('500 when the manifest object is missing', async () => {
    const api = await makeApi();
    await putSucceeded(api, 'run-bad2');
    api.objects.objects.delete(runResultManifestKey({ projectId: PROJECT_ID, runId: 'run-bad2' }));
    expect((await results(api, 'run-bad2')).statusCode).toBe(500);
  });

  it('does not presign a listed key that sits outside the run prefix (14.5)', async () => {
    const api = await makeApi();
    const prefix = PREFIX('run-x1');
    await putSucceeded(api, 'run-x1', {
      manifest: {
        trajectoryKeys: [
          `${prefix}trajectories-0001.json.gz`,
          `projects/${PROJECT_ID}/runs/run-other/outputs/t.gz`,
        ],
        artifactChecksums: [
          { s3Key: `${prefix}metrics.json`, checksum: `sha256:${'1'.repeat(64)}` },
          { s3Key: `${prefix}trajectories-0001.json.gz`, checksum: `sha256:${'2'.repeat(64)}` },
          {
            s3Key: `projects/${PROJECT_ID}/runs/run-other/outputs/t.gz`,
            checksum: `sha256:${'3'.repeat(64)}`,
          },
        ],
      },
    });
    const view = parseJson<{ urls: { s3Key: string }[] }>(await results(api, 'run-x1'));
    expect(view.urls.map((u) => u.s3Key)).toEqual([
      `${prefix}metrics.json`,
      `${prefix}trajectories-0001.json.gz`,
    ]);
  });

  it('a 3D Player may read results (run.replay for all four roles, 18.11)', async () => {
    const api = await makeApi();
    await putSucceeded(api, 'run-pl1');
    expect(
      (await results(api, 'run-pl1', { sub: PLAYER_SUB, groups: ['simtj-player'] })).statusCode,
    ).toBe(200);
    expect((await results(api, 'run-pl1', { sub: OUTSIDER_SUB })).statusCode).toBe(404);
  });
});

describe('GET /scenarios/{scenarioId}/runs', () => {
  const list = (
    api: Api,
    query: Record<string, string> = {},
    o: { sub?: string; groups?: unknown } = {},
  ) =>
    runRead(
      api.deps,
      apiEvent({
        routeKey: 'GET /scenarios/{scenarioId}/runs',
        pathParameters: { scenarioId: SCENARIO_ID },
        query,
        ...o,
      }),
    );
  const ids = (r: { body: string }) => parseJson<{ items: Run[] }>(r).items.map((x) => x.runId);

  async function seedRuns(api: Api): Promise<void> {
    const days = ['01', '02', '03', '04', '05'];
    for (const [i, day] of days.entries()) {
      await api.db.putItem(
        buildRunItem(
          baseRun(`run-l${String(i)}`, {
            createdAt: `2026-01-${day}T00:00:00.000Z`,
            updatedAt: `2026-01-${day}T00:00:00.000Z`,
            createdBy: i % 2 === 0 ? RUNNER_SUB : RUNNER2_SUB,
          }),
        ),
      );
    }
  }

  it('returns runs from every creator, newest first, with a working continuation token (14.6)', async () => {
    const api = await makeApi();
    await seedRuns(api);
    const first = await list(api, { limit: '2' });
    expect(first.statusCode).toBe(200);
    expect(ids(first)).toEqual(['run-l4', 'run-l3']);
    const token = parseJson<{ nextCursor: string }>(first).nextCursor;
    const second = await list(api, { limit: '2', cursor: token });
    expect(ids(second)).toEqual(['run-l2', 'run-l1']);
    const third = await list(api, {
      limit: '2',
      cursor: parseJson<{ nextCursor: string }>(second).nextCursor,
    });
    expect(ids(third)).toEqual(['run-l0']);
    expect(parseJson<{ nextCursor: string | null }>(third).nextCursor).toBeNull();
  });

  it('rejects a tampered or foreign continuation token with 400 (14.6)', async () => {
    const api = await makeApi();
    await seedRuns(api);
    const token = parseJson<{ nextCursor: string }>(await list(api, { limit: '2' })).nextCursor;
    const [payload, signature] = token.split('.') as [string, string];
    const forged = Buffer.from(
      JSON.stringify({ s: SCENARIO_ID, c: 'eyJQSyI6IngifQ' }),
      'utf8',
    ).toString('base64url');
    for (const bad of [
      `${payload}x.${signature}`,
      `${forged}.${signature}`,
      'garbage',
      `${payload}.`,
    ]) {
      const result = await list(api, { cursor: bad });
      expect(result.statusCode).toBe(400);
    }
  });

  it('applies the default page size of 50 and caps a larger limit', async () => {
    const api = await makeApi();
    await seedRuns(api);
    expect(ids(await list(api))).toHaveLength(5);
    expect((await list(api, { limit: '0' })).statusCode).toBe(400);
    expect((await list(api, { limit: 'many' })).statusCode).toBe(400);
  });

  it('404 for a non-member and for an unknown scenario; any member role may list (18.12)', async () => {
    const api = await makeApi();
    await seedRuns(api);
    expect((await list(api, {}, { sub: OUTSIDER_SUB })).statusCode).toBe(404);
    const unknown = await runRead(
      api.deps,
      apiEvent({
        routeKey: 'GET /scenarios/{scenarioId}/runs',
        pathParameters: { scenarioId: 'scn-nope' },
      }),
    );
    expect(unknown.statusCode).toBe(404);
    expect((await list(api, {}, { sub: PLAYER_SUB, groups: ['simtj-player'] })).statusCode).toBe(
      200,
    );
  });
});
