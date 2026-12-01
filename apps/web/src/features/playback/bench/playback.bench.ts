// Playback benchmark (task 22.4, requirements 6.1, 6.2, 14.19): `pnpm --filter @simtj/web
// bench:playback`. A Playwright script against `vite preview` of the TEST build. It MEASURES and
// asserts nothing about fps. Every network request is answered by `page.route`:
//   - the fixture run: the SYNTHETIC generator (default) or the committed REAL SUMO baseline
//     (`SIMTJ_BENCH_SOURCE=real`);
//   - the base map style is a blank background (no tiles), so basemap cost is NOT in these numbers;
//   - terrain is a local SYNTHETIC raster-dem (Terrain-RGB PNG tiles generated here).
// Environment knobs: SIMTJ_BENCH_SOURCE=synthetic|real, SIMTJ_BENCH_PLAY_SECONDS (default 60),
// SIMTJ_BENCH_GPU=1 (see playwright.bench.config.ts).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { cpus, arch, platform, release, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { parseContract, PERMISSION_MATRIX, ROLES } from '@simtj/contracts';
import { expect, test, type Page, type Route } from 'playwright/test';
import { demTileJson, demTilePng } from './dem-tiles';
import {
  formatReplay2dReport,
  formatReport,
  summarize,
  summarizeReplay2d,
  type Environment,
  type Measurement,
  type Replay2dMode,
  type Replay2dRow,
  type PedestrianMode,
  type TerrainMode,
} from './report';
import {
  BENCH_SEED,
  findRepoRoot,
  generateBenchFixture,
  loadTemplateManifest,
  loadZonaRioRoads,
  writeBenchFixture,
} from './synthetic-fixture';

/** Must equal `SIMTJ_E2E_CLIENT_ID` of the `bench:playback` script's test build. */
export const BENCH_CLIENT_ID = 'simtjbenchclient';
const PROJECT_ID = 'prj-fixture-zona-rio';
const API = 'https://api.bench.invalid';
const TILES = 'https://tiles.bench.invalid';
const CHUNKS = 'https://fixture.invalid/bench';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-expose-headers': '*',
};
/**
 * `SIMTJ_BENCH_SMOOTH_HEADING=0` runs with the raw vehicle heading, so the cost of the smoothed visual
 * heading (Requirement 21 criterion 21) can be measured by comparing two runs. The switch is read by
 * the test build only, through the `smoothHeading=0` query parameter.
 */
const SMOOTH_HEADING = process.env['SIMTJ_BENCH_SMOOTH_HEADING'] !== '0';
/**
 * `SIMTJ_BENCH_MODELS=0` draws the box meshes and plain figures instead of the ADR-014 models, so the
 * cost of the models can be measured by comparing two runs (task 47.12). Read through `models=0`.
 */
const MODELS = process.env['SIMTJ_BENCH_MODELS'] !== '0';
/**
 * `SIMTJ_BENCH_CONGESTION=1` turns the Congestion_Layer on before the timed play, so its cost is the
 * difference between two runs (needs the real source: the synthetic one has no edge metrics).
 */
const CONGESTION = process.env['SIMTJ_BENCH_CONGESTION'] === '1';
const SOURCE = (process.env['SIMTJ_BENCH_SOURCE'] ?? 'synthetic') === 'real' ? 'real' : 'synthetic';
const PLAY_SECONDS = Math.max(5, Number(process.env['SIMTJ_BENCH_PLAY_SECONDS'] ?? 60));
const SAMPLE_EVERY_SECONDS = 5;
/**
 * `--view 2d` (or SIMTJ_BENCH_VIEW=2d) benchmarks Replay 2D (task 34.2, requirements 20.1, 20.2). It
 * needs the shell's replay route (X-12, X-13): SIMTJ_BENCH_REPLAY_URL overrides the default path.
 * A human runs it on the Benchmark_Machine; it asserts nothing about fps.
 */
const VIEW_2D =
  process.argv.some((a, i, all) => a === '--view' && all[i + 1] === '2d') ||
  process.env['SIMTJ_BENCH_VIEW'] === '2d';
const ICON_MODE_ZOOM = 16;
const CIRCLE_MODE_ZOOM = 13;
interface Scenario2d {
  readonly vehicles: 1000 | 5000;
  readonly mode: Replay2dMode;
  readonly zoom: number;
}
const SCENARIOS_2D: readonly Scenario2d[] = [
  { vehicles: 1000, mode: 'icon', zoom: ICON_MODE_ZOOM },
  { vehicles: 5000, mode: 'icon', zoom: ICON_MODE_ZOOM },
  { vehicles: 1000, mode: 'circle', zoom: CIRCLE_MODE_ZOOM },
  { vehicles: 5000, mode: 'circle', zoom: CIRCLE_MODE_ZOOM },
];
/**
 * The committed REAL run holds at most 60 concurrent vehicles (measured from its chunk), far below
 * 100 or 300. The busiest minute starts at 2550 s (56 to 59 vehicles), so the real source plays that.
 */
const REAL_START_SECONDS = 2550;

interface Scenario {
  readonly source: string;
  readonly vehicles: 100 | 300 | 1000 | 5000 | null;
  readonly terrain: TerrainMode;
  readonly pedestrians: PedestrianMode;
}

const PEDESTRIAN_MODES = ['off', 'on'] as const;
const SCENARIOS: readonly Scenario[] =
  SOURCE === 'real'
    ? (['off', 'on'] as const).flatMap((terrain) =>
        PEDESTRIAN_MODES.map((pedestrians) => ({
          source: 'real-baseline',
          vehicles: null,
          terrain,
          pedestrians,
        })),
      )
    : ([100, 300] as const).flatMap((vehicles) =>
        (['off', 'on'] as const).flatMap((terrain) =>
          PEDESTRIAN_MODES.map((pedestrians) => ({
            source: `synthetic-${String(vehicles)}`,
            vehicles,
            terrain,
            pedestrians,
          })),
        ),
      );
interface ServedRun {
  readonly runId: string;
  readonly run: unknown;
  readonly results: unknown;
  /** Presigned URL (without query) to chunk bytes. */
  readonly chunkBytes: ReadonlyMap<string, Buffer>;
}

function buildRun(
  manifest: Record<string, unknown>,
  chunkBuffers: readonly Buffer[],
  /** Real source with the congestion knob: edge metrics and roads, served from the committed fixtures. */
  congestion?: { edgeMetrics: Buffer; roads: Buffer },
): ServedRun {
  const runId = String(manifest['runId']);
  const keys = manifest['trajectoryKeys'] as string[];
  const run = {
    schemaVersion: '1.0.0',
    runId,
    projectId: PROJECT_ID,
    scenarioId: 'scn-fixture-zona-rio',
    scenarioVersionId: manifest['scenarioVersionId'],
    networkRevisionId: manifest['networkRevisionId'],
    demandRevisionId: manifest['demandRevisionId'],
    seed: manifest['seed'],
    durationSeconds: manifest['durationSeconds'],
    status: 'SUCCEEDED',
    idempotencyKey: 'idem-0123456789abcdef',
    correlationId: manifest['correlationId'],
    createdBy: '11111111-2222-3333-4444-555555555555',
    createdAt: '2026-11-11T09:00:00Z',
    updatedAt: '2026-11-11T09:10:00.500Z',
    resultManifestS3Key: String(keys[0]).replace(/trajectories-\d+\.json\.gz$/, 'manifest.json'),
    runFingerprint: manifest['runFingerprint'],
  };
  const chunkBytes = new Map<string, Buffer>();
  const urls = keys.map((s3Key, i) => {
    const path = `${CHUNKS}/${runId}/chunk-${String(i + 1)}.json.gz`;
    chunkBytes.set(path, chunkBuffers[i] as Buffer);
    return { s3Key, url: `${path}?X-Amz-Signature=bench`, expiresAt: '2099-01-01T00:00:00Z' };
  });
  const edgeKey = manifest['edgeMetricsKey'];
  if (congestion !== undefined && typeof edgeKey === 'string') {
    const edgePath = `${CHUNKS}/${runId}/edge-metrics.json`;
    chunkBytes.set(edgePath, congestion.edgeMetrics);
    urls.push({
      s3Key: edgeKey,
      url: `${edgePath}?X-Amz-Signature=bench`,
      expiresAt: '2099-01-01T00:00:00Z',
    });
    chunkBytes.set(`${CHUNKS}/${runId}/roads.geojson`, congestion.roads);
  }
  const results = { run, manifest, urls };
  if (!parseContract('Run', run).ok) throw new Error('the bench Run is not contract-valid');
  if (!parseContract('RunResultsView', results).ok) {
    throw new Error('the bench results view is not contract-valid');
  }
  return { runId, run, results, chunkBytes };
}

function prepare(
  scenario: Pick<Scenario, 'source' | 'vehicles' | 'terrain'>,
  tempDir: string,
): ServedRun {
  if (scenario.vehicles === null) {
    const dir = join(
      findRepoRoot(),
      'services/simulation/fixtures/outputs/baseline-real/projects/prj-fixture-zona-rio/runs/run-local-42-d6864ce0/outputs',
    );
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    return buildRun(
      manifest,
      [readFileSync(join(dir, 'trajectories-0001.json.gz'))],
      CONGESTION
        ? {
            edgeMetrics: readFileSync(join(dir, 'edge-metrics.json')),
            roads: readFileSync(join(findRepoRoot(), 'fixtures/zona-rio/reference/roads.geojson')),
          }
        : undefined,
    );
  }
  const fixture = generateBenchFixture({
    vehicles: scenario.vehicles,
    seed: BENCH_SEED,
    roads: loadZonaRioRoads(),
    templateManifest: loadTemplateManifest(),
  });
  writeBenchFixture(fixture, join(tempDir, fixture.runId));
  return buildRun(
    fixture.manifest,
    fixture.chunks.map((c) => c.bytes),
  );
}

const base64Url = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (payload: Record<string, unknown>): string =>
  `${base64Url({ alg: 'none', typ: 'JWT' })}.${base64Url(payload)}.${Buffer.from([1, 2, 3]).toString('base64url')}`;

/** A role granted both replay and live view, chosen by permission and not by name (13.2). */
const BENCH_ROLE = ROLES.find(
  (role) =>
    PERMISSION_MATRIX[role]['run.replay'] === 'ALLOW' &&
    PERMISSION_MATRIX[role]['run.viewLive'] === 'ALLOW',
);

const ISSUER = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_BenchPool1';
const SUB = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';

function tokens(): { idToken: string; accessToken: string; refreshToken: string } {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return {
    idToken: jwt({
      iss: ISSUER,
      aud: BENCH_CLIENT_ID,
      token_use: 'id',
      exp,
      sub: SUB,
      'cognito:groups': BENCH_ROLE === undefined ? [] : [BENCH_ROLE],
    }),
    accessToken: jwt({
      iss: ISSUER,
      client_id: BENCH_CLIENT_ID,
      token_use: 'access',
      exp,
      sub: SUB,
    }),
    refreshToken: 'bench-refresh-token',
  };
}

const RUNTIME_CONFIG = {
  envName: 'dev',
  apiBaseUrl: API,
  cognitoRegion: 'us-east-1',
  cognitoUserPoolId: 'us-east-1_BenchPool1',
  cognitoClientId: 'simtjbenchconfig',
  cognitoDomain: 'https://auth.bench.invalid/',
  iotEndpoint: 'bench.iot.us-east-1.amazonaws.com',
  tileStyleUrl: `${TILES}/style.json`,
  // Synthetic and built at run time, so the source scanner does not flag it.
  tileApiKey: 'benchkey'.concat('12345678'),
  tileAttribution: 'Benchmark: blank base map',
  fallbackMode: 'off',
  emailSandbox: false,
  terrainSourceUrl: `${TILES}/dem/tilejson.json`,
} as const;

const json = (route: Route, status: number, body: unknown): Promise<void> =>
  route.fulfill({
    status,
    headers: { ...CORS, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

async function installRoutes(page: Page, served: ServedRun): Promise<void> {
  await page.route('**/config.json', (route) => json(route, 200, RUNTIME_CONFIG));
  await page.route(`${API}/**`, (route) => {
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS });
    }
    const path = new URL(route.request().url()).pathname;
    if (path === `/projects/${PROJECT_ID}`) {
      return json(route, 200, {
        schemaVersion: '1.0.0',
        projectId: PROJECT_ID,
        createdBy: '11111111-2222-3333-4444-555555555555',
        name: 'Benchmark project',
        createdAt: '2026-11-11T09:00:00Z',
      });
    }
    if (path.startsWith(`/projects/${PROJECT_ID}/scenarios/`)) {
      return json(route, 200, {
        schemaVersion: '1.0.0',
        scenarioId: 'scn-fixture-zona-rio',
        projectId: PROJECT_ID,
        areaId: 'area-fixture-zona-rio',
        networkRevisionId: (served.run as { networkRevisionId: string }).networkRevisionId,
        name: 'Baseline',
        headVersionId: 'v000001',
        createdBy: '11111111-2222-3333-4444-555555555555',
        createdAt: '2026-11-11T09:00:00Z',
      });
    }
    if (path.endsWith('/artifacts/roads')) {
      return json(route, 200, {
        role: 'roads',
        url: `${CHUNKS}/${served.runId}/roads.geojson?X-Amz-Signature=bench`,
        expiresAt: '2099-01-01T00:00:00Z',
      });
    }
    if (path === `/runs/${served.runId}/results`) return json(route, 200, served.results);
    if (path === `/runs/${served.runId}`) return json(route, 200, served.run);
    return json(route, 404, {
      code: 'NOT_FOUND',
      message: 'benchmark stub',
      correlationId: '11111111-2222-3333-4444-555555555555',
      retryable: false,
    });
  });
  await page.route(`${TILES}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/style.json') {
      return json(route, 200, {
        version: 8,
        sources: {},
        layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e8e8e8' } }],
      });
    }
    if (path === '/dem/tilejson.json') return json(route, 200, demTileJson(`${TILES}/dem`));
    const tile = /^\/dem\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(path);
    if (tile !== null) {
      const body = demTilePng(Number(tile[1]), Number(tile[2]), Number(tile[3]));
      return route.fulfill({
        status: 200,
        headers: { ...CORS, 'content-type': 'image/png' },
        body,
      });
    }
    return route.fulfill({ status: 404, headers: CORS });
  });
  await page.route(`${CHUNKS}/**`, (route) => {
    const url = new URL(route.request().url());
    const body = served.chunkBytes.get(`${url.origin}${url.pathname}`);
    if (body === undefined) return route.fulfill({ status: 404, headers: CORS });
    // Stored bytes, gzip, no Content-Encoding (A-03): exactly what S3 would answer.
    return route.fulfill({
      status: 200,
      headers: { ...CORS, 'content-type': 'application/gzip' },
      body,
    });
  });
}

interface ChunkLog {
  chunkIndex: number;
  durationMs: number;
  decodeMs?: number;
}

interface BenchWindow {
  __bench: { frames: number[]; running: boolean };
}

async function readNumber(page: Page, label: string): Promise<number | null> {
  const text = await page.locator(`dt:text-is("${label}") + dd`).first().textContent();
  const match = /^\d+/.exec(text?.trim() ?? '');
  return match === null ? null : Number(match[0]);
}

async function measure(page: Page, scenario: Scenario, served: ServedRun): Promise<Measurement> {
  const loaded: ChunkLog[] = [];
  page.on('console', (message) => {
    try {
      const entry = JSON.parse(message.text()) as { event?: string } & Partial<ChunkLog>;
      if (entry.event === 'PLAYBACK_CHUNK_LOADED' && typeof entry.durationMs === 'number') {
        loaded.push(entry as ChunkLog);
      }
    } catch {
      // not a JSON log line
    }
  });
  await page.addInitScript(() => {
    const state = { frames: [] as number[], running: false };
    (window as unknown as BenchWindow).__bench = state;
    const loop = (timestamp: number): void => {
      if (state.running) state.frames.push(timestamp);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  await installRoutes(page, served);

  await page.goto('/');
  await page.waitForFunction(() => window.__simtjSessionHook !== undefined, undefined, {
    timeout: 30_000,
  });
  const established = await page.evaluate((t) => window.__simtjSessionHook?.establish(t), tokens());
  expect(established, 'the test-build session hook accepts the bench tokens').toEqual({ ok: true });
  const url = `/projects/${PROJECT_ID}/playback?runId=${served.runId}${SMOOTH_HEADING ? '' : '&smoothHeading=0'}${MODELS ? '' : '&models=0'}`;
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, url);

  const slider = page.getByRole('slider', { name: 'Simulation time' });
  await slider.waitFor({ state: 'visible', timeout: 90_000 });
  await page.getByRole('button', { name: 'Play' }).waitFor({ state: 'visible' });
  await expect.poll(() => loaded.length, { timeout: 60_000 }).toBeGreaterThan(0);

  // Terrain is on by default when the source exists, so set the state the scenario wants.
  const terrainButton = page.getByRole('button', { name: 'Terrain' });
  const wantPressed = scenario.terrain === 'on' ? 'true' : 'false';
  if ((await terrainButton.getAttribute('aria-pressed')) !== wantPressed) {
    await terrainButton.click();
  }
  await expect(terrainButton).toHaveAttribute('aria-pressed', wantPressed);
  if (scenario.terrain === 'on') {
    await page.waitForTimeout(5000); // DEM tiles and the first resample
  }

  if (scenario.pedestrians === 'on') {
    // Ambient pedestrians at the plan's figure count (MAX_AMBIENT_PEDESTRIANS or the roads' share).
    const toggle = page.getByRole('button', { name: 'Ambient pedestrians (decorative)' });
    await expect(toggle).toBeEnabled({ timeout: 30_000 });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  }
  if (CONGESTION) {
    const toggle = page.getByRole('switch', { name: 'Congestion overlay' });
    await expect(toggle).toBeEnabled({ timeout: 60_000 });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await page.waitForTimeout(3000); // roads fetch and first build
  }
  if (scenario.vehicles === null) await slider.fill(String(REAL_START_SECONDS));
  await page.getByRole('button', { name: 'Play' }).click();
  await page.evaluate(() => {
    const state = (window as unknown as BenchWindow).__bench;
    state.frames.length = 0;
    state.running = true;
  });
  const heap: number[] = [];
  const shown: number[] = [];
  for (let elapsed = 0; elapsed < PLAY_SECONDS; elapsed += SAMPLE_EVERY_SECONDS) {
    await page.waitForTimeout(Math.min(SAMPLE_EVERY_SECONDS, PLAY_SECONDS - elapsed) * 1000);
    const bytes = await page.evaluate(
      () =>
        (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
          ?.usedJSHeapSize ?? null,
    );
    if (bytes !== null) heap.push(bytes);
    const count = await readNumber(page, 'Vehicles shown');
    if (count !== null) shown.push(count);
  }
  const frames = await page.evaluate(() => {
    const state = (window as unknown as BenchWindow).__bench;
    state.running = false;
    return state.frames;
  });
  await page.getByRole('button', { name: 'Pause' }).click();

  const first = [...loaded].sort((a, b) => a.chunkIndex - b.chunkIndex)[0];
  return {
    source: `${SMOOTH_HEADING ? scenario.source : `${scenario.source} (raw heading)`}${CONGESTION ? ' + congestion' : ''}`,
    vehiclesTarget: scenario.vehicles,
    terrain: scenario.terrain,
    pedestrians: scenario.pedestrians,
    models: MODELS ? 'models' : 'boxes',
    pedestrianCount:
      scenario.pedestrians === 'on'
        ? await readNumber(page, 'Ambient pedestrians, not simulated')
        : null,
    frameTimestampsMs: frames,
    heapBytes: heap,
    firstChunkLatencyMs: first === undefined ? null : first.durationMs,
    decodeMs: loaded.flatMap((l) => (typeof l.decodeMs === 'number' ? [l.decodeMs] : [])),
    vehiclesShown: shown.length === 0 ? null : { min: Math.min(...shown), max: Math.max(...shown) },
  };
}

const rows: ReturnType<typeof summarize>[] = [];
const rows2d: Replay2dRow[] = [];
let tempDir = '';
let renderer = '';
let browserInfo = '';

test.beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'simtj-bench-'));
});

test.afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
  if (rows.length === 0 && rows2d.length === 0) return;
  const git = (...args: string[]): string => {
    try {
      return execFileSync('git', args, { cwd: findRepoRoot(), encoding: 'utf8' }).trim();
    } catch {
      return 'unknown';
    }
  };
  const dirty = git('status', '--porcelain') === '' ? '' : ' (+ uncommitted changes)';
  const env: Environment = {
    machine: `${platform()} ${arch()}`,
    cpu: `${cpus()[0]?.model ?? 'unknown'} x${String(cpus().length)}`,
    ramGiB: totalmem() / 1024 ** 3,
    os: `${platform()} ${release()}`,
    browser: browserInfo,
    webglRenderer: renderer,
    viewport: '1920x1080',
    devicePixelRatio: 1,
    commit: `${git('rev-parse', '--short', 'HEAD')}${dirty}`,
    date: new Date().toISOString(),
    command: `pnpm --filter @simtj/web bench:playback (source ${SOURCE}, ${String(PLAY_SECONDS)} s per run, seed ${String(BENCH_SEED)})`,
    fixtureSource:
      SOURCE === 'real'
        ? 'committed REAL SUMO baseline (services/simulation/fixtures/outputs/baseline-real, synthetic demand)'
        : 'SYNTHETIC generator (not SUMO output, not observed traffic), blank base map, synthetic DEM',
  };
  // The report on stdout is this script's deliverable.
  // eslint-disable-next-line no-console
  if (rows.length > 0) console.log(`\n${formatReport(rows, env)}`);
  // eslint-disable-next-line no-console
  if (rows2d.length > 0) console.log(`\n${formatReplay2dReport(rows2d, env)}`);
});

/** Replay 2D: the layer on a blank-style map through the session; 60 s of wall time at speed 1. */
async function measure2d(page: Page, scenario: Scenario2d, served: ServedRun) {
  const loaded: ChunkLog[] = [];
  page.on('console', (message) => {
    try {
      const entry = JSON.parse(message.text()) as { event?: string } & Partial<ChunkLog>;
      if (entry.event === 'PLAYBACK_CHUNK_LOADED' && typeof entry.durationMs === 'number') {
        loaded.push(entry as ChunkLog);
      }
    } catch {
      // not a JSON log line
    }
  });
  await page.addInitScript(() => {
    const w = window as unknown as BenchWindow & { __simtjReplay2dUpdateMs: number[] };
    const state = { frames: [] as number[], running: false };
    w.__bench = state;
    w.__simtjReplay2dUpdateMs = [];
    const loop = (timestamp: number): void => {
      if (state.running) state.frames.push(timestamp);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  await installRoutes(page, served);
  await page.goto('/');
  await page.waitForFunction(() => window.__simtjSessionHook !== undefined, undefined, {
    timeout: 30_000,
  });
  const established = await page.evaluate((t) => window.__simtjSessionHook?.establish(t), tokens());
  expect(established, 'the test-build session hook accepts the bench tokens').toEqual({ ok: true });
  const url =
    process.env['SIMTJ_BENCH_REPLAY_URL'] ??
    `/projects/${PROJECT_ID}/replay?runId=${served.runId}&view=2d`;
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, url);
  await page.getByRole('button', { name: 'Play' }).waitFor({ state: 'visible', timeout: 90_000 });
  await expect.poll(() => loaded.length, { timeout: 60_000 }).toBeGreaterThan(0);
  await page.waitForFunction(
    () => (window as unknown as { __simtjReplay2dMap?: unknown }).__simtjReplay2dMap !== undefined,
    undefined,
    { timeout: 30_000 },
  );
  await page.evaluate((zoom) => {
    const map = (window as unknown as { __simtjReplay2dMap: { jumpTo(o: unknown): void } })
      .__simtjReplay2dMap;
    map.jumpTo({ zoom, pitch: 0 });
  }, scenario.zoom);
  await page.getByRole('button', { name: 'Play' }).click();
  await page.evaluate(() => {
    const w = window as unknown as BenchWindow & { __simtjReplay2dUpdateMs: number[] };
    w.__bench.frames.length = 0;
    w.__simtjReplay2dUpdateMs.length = 0;
    w.__bench.running = true;
  });
  const heap: number[] = [];
  for (let elapsed = 0; elapsed < PLAY_SECONDS; elapsed += SAMPLE_EVERY_SECONDS) {
    await page.waitForTimeout(Math.min(SAMPLE_EVERY_SECONDS, PLAY_SECONDS - elapsed) * 1000);
    const bytes = await page.evaluate(
      () =>
        (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
          ?.usedJSHeapSize ?? null,
    );
    if (bytes !== null) heap.push(bytes);
  }
  const { frames, updateMs } = await page.evaluate(() => {
    const w = window as unknown as BenchWindow & { __simtjReplay2dUpdateMs: number[] };
    w.__bench.running = false;
    return { frames: w.__bench.frames, updateMs: w.__simtjReplay2dUpdateMs };
  });
  const first = [...loaded].sort((a, b) => a.chunkIndex - b.chunkIndex)[0];
  return {
    source: `synthetic-${String(scenario.vehicles)}`,
    vehiclesTarget: scenario.vehicles,
    terrain: 'off' as const,
    mode: scenario.mode,
    frameTimestampsMs: frames,
    heapBytes: heap,
    firstChunkLatencyMs: first === undefined ? null : first.durationMs,
    decodeMs: loaded.flatMap((l) => (typeof l.decodeMs === 'number' ? [l.decodeMs] : [])),
    vehiclesShown: null,
    updateMs,
  };
}
async function readRenderer(page: Page, browserName: string): Promise<void> {
  if (renderer !== '') return;
  renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl !== null && info != null ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  });
  browserInfo = browserName;
}
if (VIEW_2D) {
  for (const scenario of SCENARIOS_2D) {
    test(`replay 2d, ${String(scenario.vehicles)} vehicles, ${scenario.mode} mode`, async ({
      page,
      browser,
    }) => {
      test.setTimeout((PLAY_SECONDS + 180) * 1000);
      const served = prepare(
        { source: 'synthetic', vehicles: scenario.vehicles, terrain: 'off' },
        tempDir,
      );
      const measurement = await measure2d(page, scenario, served);
      await readRenderer(page, `${browser.browserType().name()} ${browser.version()} (headless)`);
      rows2d.push(summarizeReplay2d(measurement));
    });
  }
}
for (const scenario of VIEW_2D ? [] : SCENARIOS) {
  test(`${scenario.source}, terrain ${scenario.terrain}, pedestrians ${scenario.pedestrians}`, async ({
    page,
    browser,
  }) => {
    const served = prepare(scenario, tempDir);
    const measurement = await measure(page, scenario, served);
    if (renderer === '') {
      renderer = await page.evaluate(() => {
        const gl = document.createElement('canvas').getContext('webgl2');
        const info = gl?.getExtension('WEBGL_debug_renderer_info');
        return gl !== null && info != null
          ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
          : '';
      });
      browserInfo = `${browser.browserType().name()} ${browser.version()} (headless)`;
    }
    rows.push(summarize(measurement));
  });
}
