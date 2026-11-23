// Chunk_Loader example tests (task 15.3) with a fake fetch and a fake worker port. The chunk bytes
// are the FAKE baseline (see testing/fixtures/baseline-fake/README.md).
import { gunzipSync } from 'node:zlib';
import { createSimulationClock, decodeChunk } from '@simtj/playback';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApi, createFakeFetch, jsonResponse } from '../../../shared/api/testing';
import { createRecordingLogger } from '../../../shared/logging/testing';
import {
  CORRELATION_ID,
  FAKE_RUN_ID,
  PRESIGNED_URL,
  fakeChunkBytes,
  fakeResultsView,
  fakeRun,
} from '../testing/fixtures';
import { createChunkLoader } from './chunk-loader';
import type { ChunkWorkerPort } from './worker-port';
import type { WorkerFailureCategory } from './worker-protocol';

function decoded() {
  const json: unknown = JSON.parse(gunzipSync(Buffer.from(fakeChunkBytes())).toString('utf8'));
  const result = decodeChunk(json, FAKE_RUN_ID);
  if (!result.ok) throw new Error('fixture does not decode');
  return result;
}

function fakeWorker(fail?: WorkerFailureCategory): ChunkWorkerPort & { calls: number } {
  const port = {
    calls: 0,
    decode: vi.fn(() => {
      port.calls += 1;
      if (fail !== undefined) return Promise.resolve({ id: 1, ok: false as const, category: fail });
      const d = decoded();
      return Promise.resolve({
        id: 1,
        ok: true as const,
        chunk: d.chunk,
        unknownVehicleTypes: [...d.unknownVehicleTypes],
        decodeMs: 1,
      });
    }),
    decodeSignal: vi.fn(() =>
      Promise.resolve({
        id: 1,
        kind: 'signal' as const,
        ok: false as const,
        category: 'PLAYBACK_SIGNAL_CHUNK_INVALID' as const,
      }),
    ),
    terminate: vi.fn(),
  };
  return port;
}

function setup(opts: {
  worker?: ChunkWorkerPort;
  chunkResponder?: (call: number) => Response;
  resultsResponder?: (call: number) => Response;
  view?: ReturnType<typeof fakeResultsView>;
}) {
  let resultsCalls = 0;
  let chunkCalls = 0;
  const view = opts.view ?? fakeResultsView();
  const fake = createFakeFetch(() => {
    resultsCalls += 1;
    return opts.resultsResponder?.(resultsCalls) ?? jsonResponse(200, view);
  });
  const { client } = createTestApi({ fetchFn: fake.fetchFn });
  const chunkFetch = vi.fn(() => {
    chunkCalls += 1;
    return Promise.resolve(
      opts.chunkResponder?.(chunkCalls) ?? new Response(fakeChunkBytes(), { status: 200 }),
    );
  });
  const logger = createRecordingLogger();
  const clock = createSimulationClock({ durationSeconds: 120 });
  const loader = createChunkLoader({
    api: client,
    fetchFn: chunkFetch,
    worker: opts.worker ?? fakeWorker(),
    logger,
    nowMs: () => 0,
    run: fakeRun(),
    correlationId: CORRELATION_ID,
    clock,
  });
  return { loader, logger, clock, chunkFetch, fake, results: () => resultsCalls };
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0));
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Chunk_Loader', () => {
  it('opens, fetches with credentials omitted and no cache, decodes and unblocks the clock', async () => {
    const { loader, chunkFetch, clock, logger } = setup({});
    expect((await loader.open()).ok).toBe(true);
    loader.ensure(0);
    expect(clock.snapshot().blocked).toBe(true);
    expect(loader.status()).toEqual({ requiredReady: false, waitingChunkIndex: 1 });
    await settle();
    expect(chunkFetch).toHaveBeenCalledWith(
      PRESIGNED_URL,
      expect.objectContaining({
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      }),
    );
    expect(loader.status().requiredReady).toBe(true);
    expect(clock.snapshot().blocked).toBe(false);
    expect(loader.window()?.tracks.length).toBeGreaterThan(0);
    const loaded = logger.entries.find((e) => e.event === 'PLAYBACK_CHUNK_LOADED');
    expect(loaded).toMatchObject({
      chunkIndex: 1,
      runId: FAKE_RUN_ID,
      correlationId: CORRELATION_ID,
    });
  });

  it('a checksum mismatch stops playback with PLAYBACK_CHECKSUM_MISMATCH (8.5)', async () => {
    const { loader, logger, clock } = setup({ worker: fakeWorker('PLAYBACK_CHECKSUM_MISMATCH') });
    await loader.open();
    loader.ensure(0);
    await settle();
    expect(loader.failure()).toMatchObject({
      kind: 'replay',
      category: 'PLAYBACK_CHECKSUM_MISMATCH',
    });
    expect(loader.window()).toBeNull();
    expect(clock.snapshot().blocked).toBe(true);
    expect(logger.entries.map((e) => e.event)).toContain('PLAYBACK_CHECKSUM_MISMATCH');
  });

  it('a 403 then a 200 refreshes the URLs once (8.8)', async () => {
    const { loader, results, logger } = setup({
      chunkResponder: (n) =>
        n === 1 ? new Response(null, { status: 403 }) : new Response(fakeChunkBytes()),
    });
    await loader.open();
    loader.ensure(0);
    await settle();
    expect(results()).toBe(2);
    expect(loader.failure()).toBeNull();
    expect(loader.status().requiredReady).toBe(true);
    expect(logger.entries.map((e) => e.event)).toContain('PLAYBACK_RESULTS_REFRESHED');
  });

  it('two 403 responses fail with PLAYBACK_CHUNK_FETCH_FAILED and the status (8.8)', async () => {
    const { loader, logger } = setup({ chunkResponder: () => new Response(null, { status: 403 }) });
    await loader.open();
    loader.ensure(0);
    await settle();
    expect(loader.failure()).toMatchObject({
      kind: 'replay',
      category: 'PLAYBACK_CHUNK_FETCH_FAILED',
      httpStatus: 403,
    });
    expect(logger.entries.find((e) => e.event === 'PLAYBACK_CHUNK_FETCH_FAILED')).toMatchObject({
      httpStatus: 403,
    });
  });

  it('a refreshed manifest with different trajectory keys is invalid (8.8)', async () => {
    const otherKey =
      'projects/prj-fixture-zona-rio/runs/run-local-42-d6864ce0/outputs/trajectories-0002.json.gz';
    const { loader } = setup({
      chunkResponder: () => new Response(null, { status: 403 }),
      resultsResponder: (n) =>
        n === 1
          ? jsonResponse(200, fakeResultsView())
          : jsonResponse(
              200,
              fakeResultsView({
                manifest: {
                  trajectoryKeys: [otherKey],
                  artifactChecksums: fakeResultsView().manifest.artifactChecksums.map((c) =>
                    c.s3Key.endsWith('trajectories-0001.json.gz') ? { ...c, s3Key: otherKey } : c,
                  ),
                },
                urls: [{ s3Key: otherKey, url: PRESIGNED_URL, expiresAt: '2026-11-01T09:15:00Z' }],
              }),
            ),
    });
    await loader.open();
    loader.ensure(0);
    await settle();
    expect(loader.failure()).toMatchObject({ kind: 'replay', category: 'PLAYBACK_CHUNK_INVALID' });
  });

  it('manifest labels without SYNTHETIC_DEMAND make the replay invalid (9.6)', async () => {
    const { loader } = setup({
      resultsResponder: () =>
        jsonResponse(200, {
          ...fakeResultsView(),
          manifest: { ...fakeResultsView().manifest, labels: ['SIMULATED'] },
        }),
    });
    const opened = await loader.open();
    // The contract already rejects this manifest; either way the replay is not opened.
    expect(opened.ok).toBe(false);
  });

  it('a 404 from /results is reported as an API failure (9.5)', async () => {
    const { loader } = setup({
      resultsResponder: () =>
        jsonResponse(404, {
          code: 'NOT_FOUND',
          message: 'x',
          correlationId: CORRELATION_ID,
          retryable: false,
        }),
    });
    const opened = await loader.open();
    expect(opened).toMatchObject({ ok: false, failure: { kind: 'api' } });
  });

  it('keeps no more than 4 decoded chunks and exposes waitingChunkIndex', async () => {
    const keys = Array.from(
      { length: 8 },
      (_, i) => `projects/p/runs/r/outputs/trajectories-000${String(i + 1)}.json.gz`,
    );
    const base = fakeResultsView();
    const checksum = base.manifest.artifactChecksums[0]?.checksum ?? '';
    const view = {
      ...base,
      manifest: {
        ...base.manifest,
        trajectoryKeys: keys,
        artifactChecksums: [
          ...base.manifest.artifactChecksums,
          ...keys.map((s3Key) => ({ s3Key, checksum })),
        ],
      },
      urls: keys.map((s3Key) => ({ s3Key, url: PRESIGNED_URL, expiresAt: '2026-11-01T09:15:00Z' })),
    };
    const worker = fakeWorker();
    // Each fake answer claims a different chunk index and a different range.
    let next = 0;
    vi.mocked(worker.decode).mockImplementation(() => {
      next += 1;
      const d = decoded();
      return Promise.resolve({
        id: 1,
        ok: true as const,
        chunk: {
          ...d.chunk,
          chunkIndex: next,
          startSimTimeSeconds: (next - 1) * 15,
          endSimTimeSeconds: next * 15,
        },
        unknownVehicleTypes: [],
        decodeMs: 1,
      });
    });
    const { loader } = setup({ worker, view: view });
    await loader.open();
    for (const t of [0, 20, 40, 60, 80, 100]) {
      loader.ensure(t);
      await settle();
      const w = loader.window();
      expect(w === null || w.chunkIndexes.length <= 4).toBe(true);
    }
  });

  it('never exposes a presigned URL to storage, history or the logger (8.12)', async () => {
    const local = vi.spyOn(Storage.prototype, 'setItem');
    const push = vi.spyOn(history, 'pushState');
    const replace = vi.spyOn(history, 'replaceState');
    const { loader, logger } = setup({ chunkResponder: () => new Response(null, { status: 500 }) });
    await loader.open();
    loader.ensure(0);
    await settle();
    expect(local).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(JSON.stringify(logger.entries)).not.toMatch(/X-Amz|https:\/\/|fixture\.invalid/);
  });

  it('dispose clears the cache', async () => {
    const { loader } = setup({});
    await loader.open();
    loader.ensure(0);
    await settle();
    loader.dispose();
    expect(loader.window()).toBeNull();
  });
});

describe('Chunk_Loader byte progress (26.2)', () => {
  /** A body that delivers its bytes in `parts` reads, so a test can look between them. */
  function streamed(bytes: Uint8Array, parts: number, headers: Record<string, string>) {
    const size = Math.ceil(bytes.byteLength / parts);
    let offset = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.byteLength) {
          controller.close();
          return;
        }
        controller.enqueue(bytes.slice(offset, offset + size));
        offset += size;
      },
    });
    return new Response(body, { status: 200, headers });
  }

  it('counts the bytes actually read, takes the total from Content-Length, and ends equal to the body', async () => {
    const bytes = new Uint8Array(fakeChunkBytes());
    const { loader } = setup({
      chunkResponder: () => streamed(bytes, 4, { 'content-length': String(bytes.byteLength) }),
    });
    const seen: number[] = [];
    loader.onProgress(() => {
      seen.push(loader.progress().loadedBytes);
    });
    await loader.open();
    expect(loader.progress()).toEqual({ loadedBytes: 0, totalBytes: null });
    loader.ensure(0);
    await settle();
    expect(seen.length).toBeGreaterThan(2);
    expect([...seen]).toEqual([...seen].sort((a, b) => a - b));
    expect(Math.max(...seen)).toBe(bytes.byteLength);
    expect(loader.progress()).toEqual({
      loadedBytes: bytes.byteLength,
      totalBytes: bytes.byteLength,
    });
    expect(loader.status().requiredReady).toBe(true);
  });

  it('has no total (indeterminate) without Content-Length, and none for an encoded body', async () => {
    const bytes = new Uint8Array(fakeChunkBytes());
    for (const headers of [{}, { 'content-length': '10', 'content-encoding': 'gzip' }]) {
      const { loader } = setup({ chunkResponder: () => streamed(bytes, 3, headers) });
      let midTotal: number | null | undefined;
      loader.onProgress(() => {
        const p = loader.progress();
        if (p.loadedBytes > 0 && p.loadedBytes < bytes.byteLength) midTotal = p.totalBytes;
      });
      await loader.open();
      loader.ensure(0);
      await settle();
      expect(midTotal).toBeNull();
    }
  });

  it('keeps a failed fetch as a failure, with no progress claimed', async () => {
    const { loader } = setup({ chunkResponder: () => new Response(null, { status: 500 }) });
    await loader.open();
    loader.ensure(0);
    await settle();
    expect(loader.failure()).not.toBeNull();
    expect(loader.progress().loadedBytes).toBe(0);
  });
});
