// Component test harness (test use only): the real shell providers over a fake map, a fake chunk
// worker and a manual interval. The feature may not import `src/app`, so the providers are composed
// here from `src/shared`.
import { gunzipSync } from 'node:zlib';
import { render, type RenderResult } from '@testing-library/react';
import { decodeChunk } from '@simtj/playback';
import type { Role } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { LiveRegion } from '../../../shared/a11y/LiveRegion';
import { createApiClient } from '../../../shared/api/api-client';
import {
  createFakeFetch,
  jsonResponse,
  TEST_API_BASE_URL,
  type FetchCall,
} from '../../../shared/api/testing';
import { ApiClientProvider } from '../../../shared/api/use-api-client';
import { RuntimeConfigProvider, type RuntimeConfig } from '../../../shared/config/runtime-config';
import { createEventBus, type BusAdmin } from '../../../shared/events/event-bus';
import { installEventBus } from '../../../shared/events/use-bus';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import { createRecordingLogger, type RecordingLogger } from '../../../shared/logging/testing';
import { LoggerProvider } from '../../../shared/logging/use-logger';
import type { ChunkWorkerPort } from '../chunks/worker-port';
import type { PlaybackDeps } from '../deps';
import PlaybackView from '../PlaybackView';
import { FAKE_RUN_ID, PRESIGNED_URL, fakeChunkBytes, fakeResultsView, fakeRun } from './fixtures';

export const CONFIG: RuntimeConfig = {
  envName: 'dev',
  apiBaseUrl: TEST_API_BASE_URL,
  cognitoRegion: 'us-east-1',
  cognitoUserPoolId: 'us-east-1_AbCdEf123',
  cognitoClientId: 'publicclient123',
  cognitoDomain: 'https://auth.example.invalid',
  iotEndpoint: 'abc123-ats.iot.us-east-1.amazonaws.com',
  tileStyleUrl: 'https://tiles.example.invalid/style.json',
  tileApiKey: 'abcdefgh'.concat('12345678'),
  tileAttribution: 'OpenStreetMap contributors',
  fallbackMode: 'off',
  emailSandbox: false,
};

/** Chunk worker that decodes the FAKE baseline chunk without a real Worker (jsdom has none). */
export function fakeWorkerPort(): ChunkWorkerPort {
  return {
    decode: vi.fn(() => {
      const json: unknown = JSON.parse(gunzipSync(Buffer.from(fakeChunkBytes())).toString('utf8'));
      const decoded = decodeChunk(json, FAKE_RUN_ID);
      if (!decoded.ok) throw new Error('fixture does not decode');
      return Promise.resolve({
        id: 1,
        ok: true as const,
        chunk: decoded.chunk,
        unknownVehicleTypes: [...decoded.unknownVehicleTypes],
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
}

export interface ManualTimers {
  every: PlaybackDeps['every'];
  tick(): void;
}

export function manualTimers(): ManualTimers {
  const fns = new Set<() => void>();
  return {
    every: (fn) => {
      fns.add(fn);
      return () => {
        fns.delete(fn);
      };
    },
    tick: () => {
      for (const fn of [...fns]) fn();
    },
  };
}

export interface HarnessOptions {
  role: Role | null;
  locale?: Locale;
  /** Initial URL, for example `/projects/prj-fixture-zona-rio/playback?runId=run-...`. */
  url?: string;
  run?: Record<string, unknown>;
  api?: (call: FetchCall) => Response | undefined;
  chunkStatus?: number;
  /** Replaces `deps.matchMedia`, for the reduced-motion tests. */
  matchMedia?: PlaybackDeps['matchMedia'];
  /** Answers a fetch of a presigned object URL other than the fake chunk (the scene geometry). */
  objectFetch?: (url: string) => Response | undefined;
  /** Extra or replaced playback dependencies, for example `createGeometryWorker`. */
  deps?: Partial<PlaybackDeps>;
  /** Replaces the default routed 3D view, for example with the Replay 2D parts. */
  view?: (p: { projectId: string; role: Role | null; deps: PlaybackDeps }) => ReactElement;
  /**
   * The roads document the Road_Guard reads (Requirement 30). `'tiny'` (default): one edge under the
   * fake chunk's vehicle. `'missing'`: it answers 404 (the failure path). `'pending'`: it never
   * answers, so the roads stay "not loaded yet".
   */
  roads?: 'tiny' | 'missing' | 'pending';
  /** Wraps the view, for example in an error boundary. */
  boundary?: (children: ReactElement) => ReactElement;
}

export interface Harness extends RenderResult {
  bus: BusAdmin;
  logger: RecordingLogger;
  calls: FetchCall[];
  chunkFetch: ReturnType<typeof vi.fn>;
  timers: ManualTimers;
  worker: ChunkWorkerPort;
  now: { value: number };
}

const env = (language: Locale): LocaleEnvironment => ({
  storage: null,
  languages: [language],
  document: { documentElement: document.documentElement },
});

export { FakeMap, STYLE_WITH_BUILDINGS } from './fake-map';

export const PROJECT_ID = 'prj-fixture-zona-rio';
/** Replay needs the roads artifact for the Road_Guard (Requirement 30); this tiny one is a stand-in laid under the fake chunk's one vehicle (lat 32.5179, lon -117.0306 to -116.9533). */
export const ROADS_URL = 'https://fixture.invalid/roads.geojson?X-Amz-Signature=fake0000';
const TINY_ROADS = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'e1',
      properties: { kind: 'edge', laneCount: 2, allowsVehicles: true, allowsBus: true },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-117.032, 32.51789],
          [-116.95, 32.51789],
        ],
      },
    },
  ],
});
export const PLAYBACK_URL = `/projects/${PROJECT_ID}/playback?runId=${FAKE_RUN_ID}`;

/** Renders the playback view in the real providers. */
export function renderPlayback(o: HarnessOptions): Harness {
  const logger = createRecordingLogger();
  const bus = createEventBus(logger);
  installEventBus(bus);
  const run = fakeRun(o.run ?? {});
  const fake = createFakeFetch((call) => {
    const custom = o.api?.(call);
    if (custom !== undefined) return custom;
    if (call.url.includes('/results')) return jsonResponse(200, fakeResultsView());
    if (call.url.includes('/scenarios/')) {
      return jsonResponse(200, {
        schemaVersion: '1.0.0',
        scenarioId: 'scn-fixture-zona-rio',
        projectId: PROJECT_ID,
        areaId: 'area-fixture-zona-rio',
        networkRevisionId: run.networkRevisionId,
        name: 'Baseline',
        headVersionId: 'v000001',
        createdBy: '11111111-2222-3333-4444-555555555555',
        createdAt: '2026-11-11T09:00:00Z',
      });
    }
    if (call.url.includes('/artifacts/roads')) {
      return jsonResponse(200, {
        role: 'roads',
        url: ROADS_URL,
        expiresAt: '2099-01-01T00:00:00Z',
      });
    }
    if (call.url.includes('/runs/')) return jsonResponse(200, run);
    return jsonResponse(404, {
      code: 'NOT_FOUND',
      message: 'x',
      correlationId: '11111111-2222-3333-4444-555555555555',
      retryable: false,
    });
  });
  const client = createApiClient({
    config: { apiBaseUrl: TEST_API_BASE_URL },
    auth: { getAccessToken: () => Promise.resolve('token'), endSession: () => undefined },
    session: () => ({ role: o.role, claims: { userSub: '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b' } }),
    fetchFn: fake.fetchFn,
    sleep: () => Promise.resolve(),
    random: () => 0.5,
    logger,
  });
  const chunkFetch = vi.fn((url: string) =>
    url === ROADS_URL && o.roads === 'pending'
      ? new Promise<Response>(() => undefined)
      : Promise.resolve(
          o.objectFetch?.(url) ??
            (url === PRESIGNED_URL
              ? new Response(
                  o.chunkStatus === undefined || o.chunkStatus === 200 ? fakeChunkBytes() : null,
                  {
                    status: o.chunkStatus ?? 200,
                  },
                )
              : url === ROADS_URL && o.roads !== 'missing'
                ? new Response(TINY_ROADS, { status: 200 })
                : new Response(null, { status: 404 })),
        ),
  );
  const timers = manualTimers();
  const now = { value: 1_000 };
  const worker = fakeWorkerPort();
  const deps: PlaybackDeps = {
    fetchFn: chunkFetch as unknown as typeof fetch,
    createWorker: () => worker,
    raf: () => 0,
    caf: () => undefined,
    nowMs: () => now.value,
    every: timers.every,
    matchMedia: o.matchMedia,
    ...o.deps,
  };
  const ui: ReactElement = (
    <RuntimeConfigProvider config={CONFIG}>
      <I18nProvider environment={env(o.locale ?? 'en-US')}>
        <LoggerProvider logger={logger}>
          <ApiClientProvider client={client}>
            <MemoryRouter initialEntries={[o.url ?? PLAYBACK_URL]}>
              <LiveRegion />
              {(o.boundary ?? ((c: ReactElement) => c))(
                (o.view ?? ((p) => <PlaybackView {...p} />))({
                  projectId: PROJECT_ID,
                  role: o.role,
                  deps,
                }),
              )}
            </MemoryRouter>
          </ApiClientProvider>
        </LoggerProvider>
      </I18nProvider>
    </RuntimeConfigProvider>
  );
  const result = render(ui);
  return Object.assign(result, { bus, logger, calls: fake.calls, chunkFetch, timers, worker, now });
}
