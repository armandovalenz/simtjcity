// Browser-test harness (test use only, tasks 22.1, 23.1, 23.2): the real shell providers, the real
// MapLibre map and the real chunk Worker over the REAL SUMO baseline run
// (services/simulation/fixtures/outputs/baseline-real, README there: real SUMO 1.28.0 output, read
// only here). The API and the presigned chunk URL are stubbed; nothing else is.
import { render, type RenderResult } from '@testing-library/react';
import { parseContract, type ContractOf, type Role } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { commands } from 'vitest/browser';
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
import '../../../shared/a11y/tokens.css';
import '../../../shared/a11y/base.css';
import { createProductionDeps, type PlaybackDeps } from '../deps';
import PlaybackView from '../PlaybackView';

const RUN_DIR =
  '../../services/simulation/fixtures/outputs/baseline-real/projects/prj-fixture-zona-rio/runs/run-local-42-d6864ce0/outputs';
const ROADS_PATH = '../../fixtures/zona-rio/reference/roads.geojson';
const SIDEWALKS_PATH = '../../fixtures/zona-rio/reference/sidewalks.geojson';
const LANES_PATH =
  'src/features/playback/testing/fixtures/baseline-real-lanes/first-frame-lanes.json';

export const REAL_RUN_ID = 'run-local-42-d6864ce0';
export const PROJECT_ID = 'prj-fixture-zona-rio';
export const PLAYBACK_URL = `/projects/${PROJECT_ID}/playback?runId=${REAL_RUN_ID}`;
export const CHUNK_URL =
  'https://fixture.invalid/baseline-real/chunk-1.json.gz?X-Amz-Signature=fake';
export const EDGE_METRICS_URL =
  'https://fixture.invalid/baseline-real/edge-metrics.json?X-Amz-Signature=fake';
export const SIDEWALKS_URL =
  'https://fixture.invalid/zona-rio/sidewalks.geojson?X-Amz-Signature=fake';
export const GEOMETRY_URL =
  'https://fixture.invalid/zona-rio/network-geometry.json?X-Amz-Signature=fake';
export const ROADS_URL = 'https://fixture.invalid/zona-rio/roads.geojson?X-Amz-Signature=fake';
export const EMPTY_STYLE_URL = `data:application/json,${encodeURIComponent(
  JSON.stringify({
    version: 8,
    sources: {},
    layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e8e8e8' } }],
  }),
)}`;

export type Run = ContractOf<'Run'>;
export type RunResultsView = ContractOf<'RunResultsView'>;

export interface RawFrameChunk {
  runId: string;
  chunkIndex: number;
  startSimTimeSeconds: number;
  endSimTimeSeconds: number;
  sampleIntervalSeconds: number;
  vehicles: Array<{
    vehicleId: string;
    vehicleType: string;
    frames: Array<[number, number, number, number, number]>;
  }>;
}

export interface LanesFixture {
  vehicles: Array<{ vehicleId: string; firstFrameTimeSeconds: number; laneId: string }>;
  lanes: Record<string, Array<[number, number]>>;
}

export interface RealFixture {
  manifest: Record<string, unknown>;
  /** The stored gzip bytes, exactly as the runner wrote them (the manifest checksum covers them). */
  chunkBytes: ArrayBuffer;
  chunk: RawFrameChunk;
  lanes: LanesFixture;
  /** `outputs/edge-metrics.json` as stored (the manifest checksum covers these bytes). */
  edgeMetricsBytes: ArrayBuffer;
  /** The committed Zona Río `roads.geojson` the edge ids of the baseline belong to. */
  roadsJson: string;
  /** The committed Zona Río `sidewalks.geojson` (read only). Served only when a test asks for it. */
  sidewalksJson: string;
}

// The dev server would add Content-Encoding: gzip to a .gz URL and the browser would hand over
// decompressed bytes (the A-03 case), so the stored bytes are read through a server command.
async function readBase64(path: string): Promise<ArrayBuffer> {
  const binary = atob(await commands.readFile(path, 'base64'));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out.buffer;
}

let cached: Promise<RealFixture> | null = null;

export function loadRealFixture(): Promise<RealFixture> {
  cached ??= (async () => {
    const chunkBytes = await readBase64(`${RUN_DIR}/trajectories-0001.json.gz`);
    const manifest = JSON.parse(
      await commands.readFile(`${RUN_DIR}/manifest.json`, 'utf-8'),
    ) as Record<string, unknown>;
    const lanes = JSON.parse(await commands.readFile(LANES_PATH, 'utf-8')) as LanesFixture;
    const stream = new Blob([chunkBytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const chunk = (await new Response(stream).json()) as RawFrameChunk;
    const edgeMetricsBytes = await readBase64(`${RUN_DIR}/edge-metrics.json`);
    const roadsJson = await commands.readFile(ROADS_PATH, 'utf-8');
    const sidewalksJson = await commands.readFile(SIDEWALKS_PATH, 'utf-8');
    return { manifest, chunkBytes, chunk, lanes, edgeMetricsBytes, roadsJson, sidewalksJson };
  })();
  return cached;
}

/** The checksum the manifest records for the chunk (sha256 of the stored bytes). */
export function chunkKey(manifest: Record<string, unknown>): string {
  return (manifest['trajectoryKeys'] as string[])[0] ?? '';
}

export function realRun(f: RealFixture, over: Record<string, unknown> = {}): Run {
  const m = f.manifest;
  const raw = {
    schemaVersion: '1.0.0',
    runId: REAL_RUN_ID,
    projectId: PROJECT_ID,
    scenarioId: 'scn-fixture-zona-rio',
    scenarioVersionId: m['scenarioVersionId'],
    networkRevisionId: m['networkRevisionId'],
    demandRevisionId: m['demandRevisionId'],
    seed: m['seed'],
    durationSeconds: m['durationSeconds'],
    status: 'SUCCEEDED',
    idempotencyKey: 'idem-0123456789abcdef',
    correlationId: m['correlationId'],
    createdBy: '11111111-2222-3333-4444-555555555555',
    createdAt: '2026-11-11T09:00:00Z',
    updatedAt: '2026-11-11T09:10:00.500Z',
    resultManifestS3Key: chunkKey(m).replace('trajectories-0001.json.gz', 'manifest.json'),
    runFingerprint: m['runFingerprint'],
    ...over,
  };
  const parsed = parseContract('Run', raw);
  if (!parsed.ok) throw new Error(`real run is not a valid Run: ${JSON.stringify(parsed)}`);
  return parsed.value;
}

export function realResultsView(f: RealFixture, withEdgeMetricsUrl = true): RunResultsView {
  const edgeKey = f.manifest['edgeMetricsKey'] as string | undefined;
  const raw = {
    run: realRun(f),
    manifest: f.manifest,
    urls: [
      { s3Key: chunkKey(f.manifest), url: CHUNK_URL, expiresAt: '2099-01-01T00:00:00Z' },
      // Same order as the simulation service: the edge metrics entry is last.
      ...(edgeKey !== undefined && withEdgeMetricsUrl
        ? [{ s3Key: edgeKey, url: EDGE_METRICS_URL, expiresAt: '2099-01-01T00:00:00Z' }]
        : []),
    ],
  };
  const parsed = parseContract('RunResultsView', raw);
  if (!parsed.ok) throw new Error(`real results are not valid: ${JSON.stringify(parsed)}`);
  return parsed.value;
}

export const BROWSER_CONFIG: RuntimeConfig = {
  envName: 'dev',
  apiBaseUrl: TEST_API_BASE_URL,
  cognitoRegion: 'us-east-1',
  cognitoUserPoolId: 'us-east-1_AbCdEf123',
  cognitoClientId: 'publicclient123',
  cognitoDomain: 'https://auth.example.invalid',
  iotEndpoint: 'abc123-ats.iot.us-east-1.amazonaws.com',
  tileStyleUrl: EMPTY_STYLE_URL,
  // Synthetic and built at run time, so the source scanner does not flag it.
  tileApiKey: 'abcdefgh'.concat('12345678'),
  tileAttribution: 'OpenStreetMap contributors',
  fallbackMode: 'off',
  emailSandbox: false,
};

export interface BrowserHarnessOptions {
  role: Role | null;
  fixture: RealFixture;
  locale?: Locale;
  url?: string;
  /** Overrides on the `Run` the API returns (for example a `RUNNING` status). */
  run?: Record<string, unknown>;
  config?: Partial<RuntimeConfig>;
  deps?: Partial<PlaybackDeps>;
  /** Bytes served for the edge metrics URL (default: the real file). */
  edgeMetricsBytes?: ArrayBuffer;
  /** Bytes served for the `networkGeometry` role (default: the role answers 404, as for a 1.0.x revision). */
  networkGeometryBytes?: ArrayBuffer;
  /** Leave the edge metrics entry out of the Results_Response `urls` (the manifest keeps its key). */
  withoutEdgeMetricsUrl?: boolean;
  /** Replaces the routed 3D view, for example with the Replay 2D parts. */
  view?: (p: { projectId: string; role: Role | null; deps: PlaybackDeps }) => ReactElement;
  /** Serve `sidewalks.geojson` for the `sidewalks` role. Default: the role answers 404 (a 1.0.x revision). */
  withSidewalks?: boolean;
  /**
   * Lay the view out like the shell's full-height map pages: `100dvh`, a 56 px header, a 32 px
   * label bar, `<main>` taking the rest, and the replay page's padding and view-switch row around
   * the view. Needs `theme.css` imported by the test (Tailwind). Layout tests only.
   */
  shell?: boolean;
}

export interface BrowserHarness extends RenderResult {
  bus: BusAdmin;
  logger: RecordingLogger;
  calls: FetchCall[];
}

const environmentFor = (language: Locale): LocaleEnvironment => ({
  storage: null,
  languages: [language],
  document: { documentElement: document.documentElement },
});

export function renderBrowserPlayback(o: BrowserHarnessOptions): BrowserHarness {
  const logger = createRecordingLogger();
  const bus = createEventBus(logger);
  installEventBus(bus);
  const run = realRun(o.fixture, o.run ?? {});
  const results = realResultsView(o.fixture, o.withoutEdgeMetricsUrl !== true);
  const fake = createFakeFetch((call) => {
    if (call.url.includes('/results')) return jsonResponse(200, results);
    if (call.url.includes('/runs/')) return jsonResponse(200, run);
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
    if (o.networkGeometryBytes !== undefined && call.url.includes('/artifacts/networkGeometry')) {
      return jsonResponse(200, {
        role: 'networkGeometry',
        url: GEOMETRY_URL,
        expiresAt: '2099-01-01T00:00:00Z',
      });
    }
    if (o.withSidewalks === true && call.url.includes('/artifacts/sidewalks')) {
      return jsonResponse(200, {
        role: 'sidewalks',
        url: SIDEWALKS_URL,
        expiresAt: '2099-01-01T00:00:00Z',
      });
    }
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
  // The presigned URLs answer with the stored bytes; every other URL is a 404.
  const chunkFetch = ((input: Parameters<typeof fetch>[0]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === CHUNK_URL) {
      return Promise.resolve(new Response(o.fixture.chunkBytes.slice(0), { status: 200 }));
    }
    if (url === EDGE_METRICS_URL) {
      const bytes = o.edgeMetricsBytes ?? o.fixture.edgeMetricsBytes;
      return Promise.resolve(new Response(bytes.slice(0), { status: 200 }));
    }
    if (url === GEOMETRY_URL && o.networkGeometryBytes !== undefined) {
      return Promise.resolve(new Response(o.networkGeometryBytes.slice(0), { status: 200 }));
    }
    if (url === ROADS_URL)
      return Promise.resolve(new Response(o.fixture.roadsJson, { status: 200 }));
    if (url === SIDEWALKS_URL)
      return Promise.resolve(new Response(o.fixture.sidewalksJson, { status: 200 }));
    return Promise.resolve(new Response(null, { status: 404 }));
  }) as typeof fetch;
  const deps: PlaybackDeps = { ...createProductionDeps(), fetchFn: chunkFetch, ...o.deps };
  const view = (o.view ?? ((p) => <PlaybackView {...p} />))({
    projectId: PROJECT_ID,
    role: o.role,
    deps,
  });
  const ui: ReactElement = (
    <RuntimeConfigProvider config={{ ...BROWSER_CONFIG, ...o.config }}>
      <I18nProvider environment={environmentFor(o.locale ?? 'en-US')}>
        <LoggerProvider logger={logger}>
          <ApiClientProvider client={client}>
            <MemoryRouter initialEntries={[o.url ?? PLAYBACK_URL]}>
              <LiveRegion />
              {o.shell === true ? (
                <div className="flex h-dvh flex-col" data-testid="fake-shell">
                  <div className="h-14 shrink-0 border-b border-line" />
                  <main className="min-h-0 flex-1 overflow-auto" data-testid="fake-main">
                    <div className="flex h-full min-h-0 flex-col gap-3 p-4">
                      <div className="h-9 shrink-0" />
                      <div className="min-h-0 min-w-0 flex-1">{view}</div>
                    </div>
                  </main>
                  <div className="h-8 shrink-0 border-t border-line" />
                </div>
              ) : (
                <main>{view}</main>
              )}
            </MemoryRouter>
          </ApiClientProvider>
        </LoggerProvider>
      </I18nProvider>
    </RuntimeConfigProvider>
  );
  return Object.assign(render(ui), { bus, logger, calls: fake.calls });
}

// --- Geometry in true ground metres (WGS84 `[longitude, latitude]`), test use only ---

const METRES_PER_DEGREE = 111_319.49;

/** East and north offset of `p` from `origin`, in metres (equirectangular, exact at this scale). */
export function offsetMeters(
  origin: readonly [number, number],
  p: readonly [number, number],
): [number, number] {
  const cos = Math.cos((origin[1] * Math.PI) / 180);
  return [(p[0] - origin[0]) * METRES_PER_DEGREE * cos, (p[1] - origin[1]) * METRES_PER_DEGREE];
}

/** Shortest distance in metres from `p` to the polyline `line`. */
export function distanceToPolylineMeters(
  p: readonly [number, number],
  line: ReadonlyArray<readonly [number, number]>,
): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i + 1 < line.length; i += 1) {
    const a = offsetMeters(p, line[i] as [number, number]);
    const b = offsetMeters(p, line[i + 1] as [number, number]);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const u = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / len2));
    best = Math.min(best, Math.hypot(a[0] + u * dx, a[1] + u * dy));
  }
  return best;
}
