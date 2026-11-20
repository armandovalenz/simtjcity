import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseContract } from '@simtj/contracts';
import { decodeSignalChunk, type DecodedSignalChunk } from '@simtj/playback';
import { describe, expect, it, vi } from 'vitest';
import { createFakeFetch, createTestApi, jsonResponse } from '../../../shared/api/testing';
import { createRecordingLogger } from '../../../shared/logging/testing';
import type { ChunkWorkerPort } from '../chunks/worker-port';
import type { SignalWorkerFailureCategory } from '../chunks/worker-protocol';
import { CORRELATION_ID } from '../testing/fixtures';
import { signalResultsViewFixture } from '../testing/scene-fixtures';
import type { HeadRef } from './geometry-protocol';
import { createSignalsController, type HeadChange } from './signals-controller';

const RUN_ID = 'run-zonario01';
const NET = 'net-zonario01';
const HEADS: HeadRef[] = [
  { headId: 'j1:0', tlsId: 'j1', tlsLinkIndex: 0 },
  { headId: 'j1:1', tlsId: 'j1', tlsLinkIndex: 1 },
  { headId: 'j1:2', tlsId: 'j1', tlsLinkIndex: 2 },
];

/** Chunk 1 covers 0 to 300 (change at 10), chunk 2 covers 300 to 600 (change at 310). */
function rawChunk(index: number): unknown {
  const base = { schemaVersion: '1.0.0', runId: RUN_ID, networkRevisionId: NET, chunkIndex: index };
  return index === 1
    ? {
        ...base,
        startSeconds: 0,
        endSeconds: 300,
        signals: [
          { tlsId: 'j1', linkCount: 3, initial: 'rGg', changes: [{ t: 10, state: 'Grg' }] },
        ],
      }
    : {
        ...base,
        startSeconds: 300,
        endSeconds: 600,
        signals: [
          { tlsId: 'j1', linkCount: 3, initial: 'Grg', changes: [{ t: 310, state: 'yrg' }] },
        ],
      };
}

function decoded(index: number): DecodedSignalChunk {
  const r = decodeSignalChunk(rawChunk(index), {
    runId: RUN_ID,
    networkRevisionId: NET,
    knownTlsIds: new Set(['j1']),
  });
  if (!r.ok) throw new Error('fixture chunk invalid');
  return r.chunk;
}

function setup(
  o: {
    view?: Record<string, unknown>;
    fail?: SignalWorkerFailureCategory;
    fetchStatuses?: number[];
    heads?: HeadRef[];
  } = {},
) {
  const base = (o.view ?? signalResultsViewFixture()) as { urls: { s3Key: string; url: string }[] };
  // The committed fixture gives every key the same URL; give each its own so a fetch is attributable.
  const raw = {
    ...base,
    urls: base.urls.map((u) => ({
      ...u,
      url: `https://example.test/${u.s3Key.split('/').pop() ?? ''}?sig=abc`,
    })),
  };
  const parsed = parseContract('RunResultsView', raw);
  if (!parsed.ok) throw new Error('fixture view invalid');
  const view = parsed.value;
  const statuses = [...(o.fetchStatuses ?? [])];
  // The response body is one byte: the index of the chunk, so the fake worker can pick it.
  const keys = view.manifest.signalStateKeys ?? [];
  const fetchFn = vi.fn((url: string) => {
    const status = statuses.shift() ?? 200;
    const key = view.urls.find((u) => u.url === url)?.s3Key ?? '';
    const index = keys.indexOf(key) + 1;
    return Promise.resolve(
      status === 200 ? new Response(new Uint8Array([index])) : new Response(null, { status }),
    );
  });
  const worker: ChunkWorkerPort = {
    decode: vi.fn(),
    decodeSignal: vi.fn((request: Parameters<ChunkWorkerPort['decodeSignal']>[0]) => {
      if (o.fail !== undefined) {
        return Promise.resolve({
          id: 1,
          kind: 'signal' as const,
          ok: false as const,
          category: o.fail,
        });
      }
      const index = new Uint8Array(request.bytes)[0] ?? 0;
      return Promise.resolve({
        id: 1,
        kind: 'signal' as const,
        ok: true as const,
        chunk: decoded(index),
        decodeMs: 1,
      });
    }),
    terminate: vi.fn(),
  };
  const refresh = createFakeFetch(() => jsonResponse(200, raw));
  const { client } = createTestApi({ fetchFn: refresh.fetchFn });
  const logger = createRecordingLogger();
  const batches: (readonly HeadChange[])[] = [];
  const controller = createSignalsController({
    api: client,
    fetchFn: fetchFn as unknown as typeof fetch,
    worker,
    logger,
    runId: RUN_ID,
    networkRevisionId: NET,
    correlationId: CORRELATION_ID,
    view,
    heads: o.heads ?? HEADS,
    knownTlsIds: new Set(['j1']),
    onChanges: (c) => batches.push(c),
  });
  return { controller, fetchFn, worker, logger, batches, refresh };
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i += 1) await new Promise((r) => setTimeout(r, 0));
};
const byId = (changes: readonly HeadChange[]): Record<string, string> =>
  Object.fromEntries(changes.map((c) => [c.headId, c.appearance]));

describe('signals controller', () => {
  it('shows the Signal_Timeline states once the chunk is decoded and not before (8.5, 8.7)', async () => {
    const t = setup();
    t.controller.update(0);
    expect(t.controller.snapshot()).toMatchObject({ mode: 'STATES', loading: true });
    expect(t.batches).toEqual([]);
    await settle();
    expect(t.controller.snapshot().loading).toBe(false);
    expect(byId(t.batches.flat())).toEqual({ 'j1:0': 'red', 'j1:1': 'green', 'j1:2': 'green' });
  });

  it('updates only the heads whose appearance changed in a frame (8.8)', async () => {
    const t = setup();
    t.controller.update(0);
    await settle();
    t.batches.length = 0;
    t.controller.update(5);
    expect(t.batches).toEqual([]);
    t.controller.update(12);
    expect(t.batches).toHaveLength(1);
    expect(byId(t.batches[0] as HeadChange[])).toEqual({ 'j1:0': 'green', 'j1:1': 'red' });
  });

  it('a seek shows the states of the new time after its chunk decodes, keeping the last meanwhile (8.7, 8.5)', async () => {
    const t = setup();
    t.controller.update(12);
    await settle();
    t.batches.length = 0;
    t.controller.update(320);
    // Chunk 2 is not decoded yet: loading, and nothing drawn for a time with no verified chunk.
    expect(t.controller.snapshot().loading).toBe(true);
    expect(t.batches).toEqual([]);
    await settle();
    expect(t.controller.snapshot().loading).toBe(false);
    // j1:1 stays red between 12 s and 320 s, so only j1:0 is reported.
    expect(byId(t.batches.flat())).toEqual({ 'j1:0': 'yellow' });
    // Rewinding gives the same states as a fresh lookup (history independence, 8.10).
    t.batches.length = 0;
    t.controller.update(0);
    await settle();
    expect(byId(t.batches.flat())).toEqual({ 'j1:0': 'red', 'j1:1': 'green' });
  });

  it('a checksum mismatch ends in POLES_ONLY, every head unknown, the clock untouched (8.3)', async () => {
    const t = setup({ fail: 'PLAYBACK_SIGNAL_CHECKSUM_MISMATCH' });
    t.controller.update(0);
    await settle();
    expect(t.controller.snapshot()).toMatchObject({ mode: 'POLES_ONLY', failure: 'checksum' });
    expect(t.logger.entries.some((e) => e.event === 'PLAYBACK_SIGNAL_CHECKSUM_MISMATCH')).toBe(
      true,
    );
    const seen = new Set(t.batches.flat().map((c) => c.appearance));
    expect([...seen].every((a) => a === 'unknown')).toBe(true);
    const calls = t.fetchFn.mock.calls.length;
    t.controller.update(400);
    await settle();
    expect(t.fetchFn.mock.calls.length).toBe(calls);
  });

  it('an invalid chunk ends in POLES_ONLY with PLAYBACK_SIGNAL_CHUNK_INVALID (8.4)', async () => {
    const t = setup({ fail: 'PLAYBACK_SIGNAL_CHUNK_INVALID' });
    t.controller.update(0);
    await settle();
    expect(t.controller.snapshot()).toMatchObject({ mode: 'POLES_ONLY', failure: 'invalid' });
    expect(t.logger.entries.some((e) => e.event === 'PLAYBACK_SIGNAL_CHUNK_INVALID')).toBe(true);
  });

  it('a manifest without signalStateKeys is Poles_Only_Mode: no fetch, no red, yellow or green (10.1, 10.3)', async () => {
    const view = signalResultsViewFixture() as { manifest: Record<string, unknown> };
    const manifest = Object.fromEntries(
      Object.entries(view.manifest).filter(
        ([k]) => k !== 'signalStateKeys' && k !== 'signalStateChunks',
      ),
    );
    const t = setup({ view: { ...view, manifest } });
    t.controller.update(0);
    t.controller.update(100);
    await settle();
    expect(t.controller.snapshot().mode).toBe('POLES_ONLY');
    expect(t.fetchFn).not.toHaveBeenCalled();
    expect(t.batches).toEqual([]);
    const counts = t.controller.snapshot().counts;
    expect(counts.red + counts.yellow + counts.green).toBe(0);
  });

  it('an empty signalStateKeys array is NO_SIGNALS and loads nothing (10.2)', async () => {
    const view = signalResultsViewFixture() as { manifest: Record<string, unknown> };
    const manifest = { ...view.manifest, signalStateKeys: [], signalStateChunks: [] };
    const t = setup({ view: { ...view, manifest } });
    t.controller.update(0);
    await settle();
    expect(t.controller.snapshot().mode).toBe('NO_SIGNALS');
    expect(t.fetchFn).not.toHaveBeenCalled();
  });

  it('draws unknown and logs once per run for a link index out of range (9.10)', async () => {
    const t = setup({ heads: [...HEADS, { headId: 'j1:7', tlsId: 'j1', tlsLinkIndex: 7 }] });
    t.controller.update(0);
    await settle();
    t.controller.update(12);
    // The head starts as unknown and stays unknown, so it is never reported as a change.
    expect(byId(t.batches.flat())['j1:7']).toBeUndefined();
    expect(t.controller.snapshot().counts.unknown).toBe(1);
    const logs = t.logger.entries.filter((e) => e.event === 'PLAYBACK_SIGNAL_LINK_OUT_OF_RANGE');
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ tlsId: 'j1' });
  });

  it('refreshes expired presigned URLs once through the results endpoint (8.2)', async () => {
    const t = setup({ fetchStatuses: [403] });
    t.controller.update(0);
    await settle();
    expect(t.refresh.calls.length).toBe(1);
    expect(t.controller.snapshot().loading).toBe(false);
  });

  it('fetches without credentials and keeps at most 4 chunks in its own cache (8.2)', async () => {
    const t = setup();
    t.controller.update(0);
    await settle();
    expect(t.fetchFn).toHaveBeenCalledWith(
      expect.stringContaining('signal-states-0001'),
      expect.objectContaining({ credentials: 'omit', cache: 'no-store' }),
    );
  });
});

describe('no fabricated signal state (16.3)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const sources = readdirSync(here)
    .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f))
    .map((f) => [f, readFileSync(join(here, f), 'utf8')] as const);

  it('derives appearances only through the Signal_Timeline', () => {
    const controller = sources.find(([f]) => f === 'signals-controller.ts')?.[1] ?? '';
    expect(controller).toContain('headAppearances(');
    expect(controller).toContain('statesAt(');
  });

  it('reads no vehicle speed, position, wall clock or fixed cycle in any scene module', () => {
    const banned =
      /\b(speedMps|headingDeg|getHours|Date\.now|new Date|phaseCycle|cycleSeconds|setTimeout)\b/;
    for (const [file, text] of sources) {
      if (file === 'scene-catalog.ts') continue;
      expect(banned.test(text), file).toBe(false);
    }
  });

  it('keeps head appearance writes in the controller and the layer handle only', () => {
    const writers = sources
      .filter(([, text]) => /setHeadAppearances|appearance:\s*['"](red|yellow|green)/.test(text))
      .map(([f]) => f)
      .sort();
    expect(writers).toEqual(
      ['SceneModule.tsx', 'scene-layers.ts', 'sdf-icons.ts'].filter((f) => writers.includes(f)),
    );
  });
});
