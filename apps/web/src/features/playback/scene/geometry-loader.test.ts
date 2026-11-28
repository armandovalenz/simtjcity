import { MAX_NETWORK_GEOMETRY_BYTES } from '@simtj/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeFetch, createTestApi, jsonResponse } from '../../../shared/api/testing';
import { createRecordingLogger } from '../../../shared/logging/testing';
import { CORRELATION_ID } from '../testing/fixtures';
import { networkGeometryBytes } from '../testing/scene-fixtures';
import { processGeometry } from './geometry-core';
import { loadSceneGeometry } from './geometry-loader';
import type { GeometryWorkerPort } from './geometry-worker-port';

const PRESIGNED = 'https://fixture.invalid/network-geometry.json?X-Amz-Signature=secret0000';
const REQUEST = {
  projectId: 'prj-fixture-zona-rio',
  areaId: 'area-fixture01',
  runId: 'run-zonario01',
  networkRevisionId: 'net-zonario01',
  correlationId: CORRELATION_ID,
};

const realWorker = (): GeometryWorkerPort & { calls: number } => {
  const port = {
    calls: 0,
    process: vi.fn((request: { bytes: ArrayBuffer; networkRevisionId: string }) => {
      port.calls += 1;
      return Promise.resolve(processGeometry({ id: 1, ...request }, () => 0));
    }),
    terminate: vi.fn(),
  };
  return port;
};

function setup(o: {
  presign?: () => Response;
  body?: () => Response;
  worker?: GeometryWorkerPort & { calls: number };
}) {
  const fake = createFakeFetch(
    () =>
      o.presign?.() ??
      jsonResponse(200, {
        role: 'networkGeometry',
        url: PRESIGNED,
        expiresAt: '2026-11-01T09:15:00Z',
      }),
  );
  const { client } = createTestApi({ fetchFn: fake.fetchFn });
  const fetchFn = vi.fn(() => Promise.resolve(o.body?.() ?? new Response(networkGeometryBytes())));
  const logger = createRecordingLogger();
  const worker = o.worker ?? realWorker();
  const run = (req = REQUEST) => loadSceneGeometry({ api: client, fetchFn, worker, logger }, req);
  return { run, fake, fetchFn, logger, worker };
}

const notFound = (): Response =>
  jsonResponse(404, {
    code: 'NOT_FOUND',
    message: 'not found',
    correlationId: CORRELATION_ID,
    retryable: false,
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('geometry loader', () => {
  it('reads the networkGeometry role with a correlation id, fetches without credentials, builds the scene (4.1)', async () => {
    const t = setup({});
    const result = await t.run();
    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(t.fake.calls[0]?.url).toContain('/artifacts/networkGeometry');
    expect(t.fake.calls[0]?.headers['X-Correlation-Id']).toBe(CORRELATION_ID);
    expect(t.fetchFn).toHaveBeenCalledWith(
      PRESIGNED,
      expect.objectContaining({
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      }),
    );
    expect(result.geometry.counts.lanes).toBeGreaterThan(0);
    expect(result.geometry.knownTlsIds.has('j1')).toBe(true);
    expect(JSON.parse(result.geometry.surfaces)).toMatchObject({ type: 'FeatureCollection' });
    const loaded = t.logger.entries.find((e) => e.event === 'PLAYBACK_SCENE_GEOMETRY_LOADED');
    expect(loaded).toMatchObject({
      runId: REQUEST.runId,
      networkRevisionId: REQUEST.networkRevisionId,
    });
  });

  it('lists the traffic signals for the replay selection: id, controlled intersections, position, link count', async () => {
    const result = await setup({}).run();
    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    const signals = result.geometry.signals;
    expect([...result.geometry.knownTlsIds].sort()).toEqual(signals.map((s) => s.tlsId).sort());
    const j1 = signals.find((s) => s.tlsId === 'j1');
    expect(j1).toBeDefined();
    expect(j1?.junctionIds).toContain('j1');
    // WGS84 [longitude, latitude]: a Tijuana position, longitude first.
    expect(j1?.position[0]).toBeLessThan(-116);
    expect(j1?.position[1]).toBeGreaterThan(32);
    // One link count per head the scene draws for that signal.
    const heads = JSON.parse(result.geometry.heads) as {
      features: { properties: { tlsId: string } }[];
    };
    expect(j1?.linkCount).toBe(heads.features.filter((f) => f.properties.tlsId === 'j1').length);
  });
  it('NOT_FOUND from the presign gives absent (3.1)', async () => {
    const t = setup({ presign: notFound });
    expect(await t.run()).toEqual({ kind: 'absent' });
    expect(t.fetchFn).not.toHaveBeenCalled();
  });

  it('NOT_FOUND from the object read gives absent (3.1)', async () => {
    const t = setup({ body: () => new Response(null, { status: 404 }) });
    expect(await t.run()).toEqual({ kind: 'absent' });
  });

  it('an oversized body gives invalid without reaching the worker (4.1, 4.2)', async () => {
    const t = setup({
      body: () =>
        new Response('{}', {
          headers: { 'content-length': String(MAX_NETWORK_GEOMETRY_BYTES + 1) },
        }),
    });
    const result = await t.run();
    expect(result).toMatchObject({ kind: 'invalid', correlationId: CORRELATION_ID });
    expect(t.worker.calls).toBe(0);
    expect(t.logger.entries.some((e) => e.event === 'PLAYBACK_SCENE_GEOMETRY_INVALID')).toBe(true);
  });

  it('processGeometry rejects an oversized buffer before JSON.parse', () => {
    const parse = vi.spyOn(JSON, 'parse');
    const response = processGeometry(
      {
        id: 7,
        bytes: new ArrayBuffer(MAX_NETWORK_GEOMETRY_BYTES + 1),
        networkRevisionId: 'net-zonario01',
      },
      () => 0,
    );
    expect(response).toEqual({ id: 7, ok: false, reason: 'TOO_LARGE' });
    expect(parse).not.toHaveBeenCalled();
  });

  it('a revision mismatch gives invalid (4.3)', async () => {
    const t = setup({});
    const result = await t.run({ ...REQUEST, networkRevisionId: 'net-other00001' });
    expect(result.kind).toBe('invalid');
  });

  it('a contract failure and non-JSON give invalid (4.2)', async () => {
    const bad = setup({ body: () => new Response(networkGeometryBytes({ lanes: 'nope' })) });
    expect((await bad.run()).kind).toBe('invalid');
    const text = setup({ body: () => new Response('not json') });
    expect((await text.run()).kind).toBe('invalid');
  });

  it('a 500 from the presign gives failed with the error and logs the category (3.5)', async () => {
    const t = setup({
      presign: () =>
        jsonResponse(500, {
          code: 'INTERNAL_ERROR',
          message: 'boom',
          correlationId: CORRELATION_ID,
          retryable: false,
        }),
    });
    const result = await t.run();
    expect(result).toMatchObject({ kind: 'failed', correlationId: CORRELATION_ID });
    expect(t.logger.entries.some((e) => e.event === 'PLAYBACK_SCENE_GEOMETRY_FAILED')).toBe(true);
  });

  it('a network error on the object read gives failed', async () => {
    const t = setup({});
    t.fetchFn.mockRejectedValueOnce(new TypeError('network'));
    expect((await t.run()).kind).toBe('failed');
  });

  it('writes no presigned URL, query string or token to the log (4.6, 4.7)', async () => {
    const ok = setup({});
    await ok.run();
    const bad = setup({ body: () => new Response('not json') });
    await bad.run();
    const all = JSON.stringify([...ok.logger.entries, ...bad.logger.entries]);
    expect(all).not.toContain('X-Amz');
    expect(all).not.toContain('fixture.invalid');
    expect(all).not.toContain('secret0000');
  });
});
