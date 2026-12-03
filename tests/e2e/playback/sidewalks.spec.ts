/// <reference lib="dom" />
// Ambient pedestrians with and without sidewalk data, in the 3D playback view (sidewalk-geometry E-1;
// 3d-playback Requirements 23.5, 23.9, 23.16, 23.17, 23.28, 23.29).
//
// REAL: the apps/web TEST build in Chromium (real MapLibre, real WebGL through SwiftShader, the real
// chunk Worker with SHA-256 verification), the production CSP from `buildCsp`, the committed
// `services/simulation/fixtures/outputs/baseline-real` run (one real SUMO 1.28.0 run, synthetic demand,
// SIMULATED) and the committed `fixtures/zona-rio/reference` roads and sidewalks (read only).
// SUBSTITUTED (labeled): the API Gateway and the S3 presigned URLs. Both are answered by `page.route`
// on two `.invalid` origins, with the bytes of the files above. Cognito is the test build's
// Session_Hook with unsigned tokens. No AWS call is made and none is claimed.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, Route } from '@playwright/test';
import { expect, test } from '../src/base-test.js';
import { makeTokens, E2E_CLIENT_ID, USER_POOL_ID } from '../src/local/default-demand-stack.js';
import { loadLocalConfig } from '../src/local/local-stack.js';
import { makeTls, startWebServer, WEB_DIST_TEST, type WebServer } from '../src/local/http-hosts.js';
import { REPO_ROOT } from '../src/local/synth.js';
import {
  PLAYBACK_PATH,
  playbackPage,
} from '../../../apps/web/src/features/playback/testing/page-objects.js';

const API_ORIGIN = 'https://api.e2e.invalid';
const ARTIFACT_ORIGIN = 'https://artifacts.e2e.invalid';
const PROJECT_ID = 'prj-fixture-zona-rio';
const RUN_ID = 'run-local-42-d6864ce0';
const REFERENCE = join(REPO_ROOT, 'fixtures', 'zona-rio', 'reference');
const RUN_DIR = join(
  REPO_ROOT,
  'services/simulation/fixtures/outputs/baseline-real/projects',
  PROJECT_ID,
  'runs',
  RUN_ID,
  'outputs',
);
const ADMIN = {
  sub: '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b',
  role: 'simtj-admin',
  name: 'E2E Admin',
  email: 'admin@e2e.test',
};

const label = 'Ambient pedestrians, not simulated';
const approximate = 'Sidewalk positions are approximate.';
const noSidewalks = 'No sidewalk data for this network revision';
const failedLoad = 'Sidewalk data could not be loaded';

const json = (name: string): unknown => JSON.parse(readFileSync(join(REFERENCE, name), 'utf8'));
const runManifest = JSON.parse(readFileSync(join(RUN_DIR, 'manifest.json'), 'utf8')) as Record<
  string,
  unknown
>;
const chunkKey = (runManifest['trajectoryKeys'] as string[])[0] as string;

type SidewalksMode = 'served' | 'role-absent' | 'fetch-fails';

interface Stub {
  readonly requests: string[];
}

/** Answers the API and artifact origins from committed files. Counts the sidewalks requests. */
async function stubBackend(page: Page, mode: SidewalksMode): Promise<Stub> {
  const requests: string[] = [];
  const cors = {
    'access-control-allow-origin': webServer().origin,
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET,OPTIONS',
  };
  const reply = (route: Route, status: number, body: string | Buffer, type = 'application/json') =>
    route.fulfill({ status, body, headers: { ...cors, 'content-type': type } });
  const link = (role: string, file: string) => ({
    role,
    url: `${ARTIFACT_ORIGIN}/${file}`,
    expiresAt: '2099-01-01T00:00:00Z',
  });
  const notFound = {
    code: 'NOT_FOUND',
    message: 'not found',
    correlationId: '11111111-2222-3333-4444-555555555555',
    retryable: false,
  };
  const run = {
    schemaVersion: '1.0.0',
    runId: RUN_ID,
    projectId: PROJECT_ID,
    scenarioId: 'scn-fixture-zona-rio',
    scenarioVersionId: runManifest['scenarioVersionId'],
    networkRevisionId: runManifest['networkRevisionId'],
    demandRevisionId: runManifest['demandRevisionId'],
    seed: runManifest['seed'],
    durationSeconds: runManifest['durationSeconds'],
    status: 'SUCCEEDED',
    idempotencyKey: 'idem-0123456789abcdef',
    correlationId: runManifest['correlationId'],
    createdBy: '11111111-2222-3333-4444-555555555555',
    createdAt: '2026-11-11T09:00:00Z',
    updatedAt: '2026-11-11T09:10:00.500Z',
    resultManifestS3Key: chunkKey.replace('trajectories-0001.json.gz', 'manifest.json'),
    runFingerprint: runManifest['runFingerprint'],
  };
  const project = {
    schemaVersion: '1.0.0',
    projectId: PROJECT_ID,
    createdBy: ADMIN.sub,
    name: 'Zona Río fixture',
    createdAt: '2026-11-11T09:00:00Z',
  };
  const edgeKey = runManifest['edgeMetricsKey'] as string | undefined;
  const results = {
    run,
    manifest: runManifest,
    urls: [
      {
        s3Key: chunkKey,
        url: `${ARTIFACT_ORIGIN}/chunk-1.json.gz`,
        expiresAt: '2099-01-01T00:00:00Z',
      },
      ...(edgeKey === undefined
        ? []
        : [
            {
              s3Key: edgeKey,
              url: `${ARTIFACT_ORIGIN}/edge-metrics.json`,
              expiresAt: '2099-01-01T00:00:00Z',
            },
          ]),
    ],
  };
  const scenario = {
    schemaVersion: '1.0.0',
    scenarioId: 'scn-fixture-zona-rio',
    projectId: PROJECT_ID,
    areaId: 'area-fixture-zona-rio',
    networkRevisionId: run.networkRevisionId,
    name: 'Baseline',
    headVersionId: 'v000001',
    createdBy: '11111111-2222-3333-4444-555555555555',
    createdAt: '2026-11-11T09:00:00Z',
  };

  await page.route(`${API_ORIGIN}/**`, (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return reply(route, 204, '');
    const path = new URL(req.url()).pathname;
    if (path === `/projects/${PROJECT_ID}`) return reply(route, 200, JSON.stringify(project));
    if (path.endsWith('/results')) return reply(route, 200, JSON.stringify(results));
    if (path.startsWith('/runs/')) return reply(route, 200, JSON.stringify(run));
    if (path.includes('/scenarios/')) return reply(route, 200, JSON.stringify(scenario));
    if (path.endsWith('/artifacts/roads'))
      return reply(route, 200, JSON.stringify(link('roads', 'roads.geojson')));
    if (path.endsWith('/artifacts/sidewalks')) {
      requests.push(path);
      return mode === 'role-absent'
        ? reply(route, 404, JSON.stringify(notFound))
        : reply(route, 200, JSON.stringify(link('sidewalks', 'sidewalks.geojson')));
    }
    return reply(route, 404, JSON.stringify(notFound));
  });
  await page.route(`${ARTIFACT_ORIGIN}/**`, (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return reply(route, 204, '');
    const name = new URL(req.url()).pathname.slice(1);
    // The stored gzip bytes, unchanged: the manifest checksum covers them.
    if (name === 'chunk-1.json.gz')
      return reply(
        route,
        200,
        readFileSync(join(RUN_DIR, 'trajectories-0001.json.gz')),
        'application/gzip',
      );
    if (name === 'edge-metrics.json')
      return reply(route, 200, readFileSync(join(RUN_DIR, 'edge-metrics.json')));
    if (name === 'roads.geojson')
      return reply(route, 200, readFileSync(join(REFERENCE, 'roads.geojson')));
    if (name === 'sidewalks.geojson') {
      requests.push(name);
      return mode === 'fetch-fails'
        ? reply(route, 500, 'upstream failure', 'text/plain')
        : reply(route, 200, readFileSync(join(REFERENCE, 'sidewalks.geojson')));
    }
    return reply(route, 404, '');
  });
  return { requests };
}

/** Signs in through the test build's Session_Hook and opens the 3D view client-side. */
async function openPlayback(page: Page, web: WebServer): Promise<void> {
  await page.goto(`${web.origin}/`);
  await page.waitForFunction(
    () => (window as unknown as { __simtjSessionHook?: unknown }).__simtjSessionHook !== undefined,
  );
  const established = await page.evaluate(
    (t) =>
      (
        window as unknown as { __simtjSessionHook: { establish(t: object): unknown } }
      ).__simtjSessionHook.establish(t),
    makeTokens(ADMIN),
  );
  expect(established).toEqual({ ok: true });
  await page.evaluate(
    (u) => {
      history.pushState({}, '', u);
      window.dispatchEvent(new PopStateEvent('popstate'));
    },
    PLAYBACK_PATH(PROJECT_ID, RUN_ID),
  );
}

let started: WebServer | undefined;
const webServer = (): WebServer => {
  if (started === undefined) throw new Error('the web server is not running');
  return started;
};

test.beforeAll(async () => {
  test.skip(
    !existsSync(join(WEB_DIST_TEST, 'index.html')),
    'apps/web/dist-test is missing: run `SIMTJ_E2E_CLIENT_ID=e2elocalclient pnpm --filter @simtj/web build:test` first',
  );
  const cfg = loadLocalConfig();
  started = await startWebServer({
    port: cfg.ports['web'] as number,
    tls: makeTls(join(REPO_ROOT, 'tests', 'e2e', '.output', 'tls')),
    distDir: WEB_DIST_TEST,
    apiOrigin: API_ORIGIN,
    artifactOrigin: ARTIFACT_ORIGIN,
    config: {
      envName: 'dev',
      apiBaseUrl: API_ORIGIN,
      cognitoRegion: 'us-west-2',
      cognitoUserPoolId: USER_POOL_ID,
      cognitoClientId: E2E_CLIENT_ID,
      cognitoDomain: 'https://auth.e2e-local.invalid/',
      iotEndpoint: 'e2elocal.iot.us-west-2.amazonaws.com',
      tileStyleUrl: `https://127.0.0.1:${String(cfg.ports['web'])}/tiles/style.json`,
      tileApiKey: 'E2ELOCALKEY1234',
      tileAttribution: 'E2E local stub style (no basemap tiles)',
      fallbackMode: 'off',
      emailSandbox: true,
    },
    styleJson: {
      version: 8,
      name: 'e2e-local-stub',
      sources: {},
      layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e8e6df' } }],
    },
  });
});

test.afterAll(async () => {
  await started?.stop();
});

/** Opens the replay and waits until the toggle can be used (roads loaded, a figure fits). */
async function openReplay(page: Page, mode: SidewalksMode) {
  const stub = await stubBackend(page, mode);
  await openPlayback(page, webServer());
  const view = playbackPage(page);
  const slider = view.timeSlider() as ReturnType<Page['getByRole']>;
  await expect(slider).toBeVisible({ timeout: 60_000 });
  const toggle = page.getByRole('button', { name: 'Ambient pedestrians (decorative)' });
  await expect(toggle).toBeEnabled({ timeout: 60_000 });
  return { stub, view, slider, toggle };
}

/** The vehicle part of the scene summary, as text. Ambient pedestrians have their own entry. */
async function vehicleSummary(page: Page): Promise<{ shown: string; byClass: string }> {
  const dl = page.locator('dl', { has: page.getByText('Vehicles shown', { exact: true }) });
  const shown = await dl
    .locator('dt', { hasText: 'Vehicles shown' })
    .locator('xpath=following-sibling::dd[1]')
    .innerText();
  const byClass = await dl
    .locator('dt', { hasText: 'Vehicles by class' })
    .locator('xpath=following-sibling::dd[1]')
    .innerText();
  return { shown, byClass };
}

test.describe('ambient pedestrians and sidewalk data', () => {
  test('precondition: the reference revision carries the sidewalks role at manifest 1.1.0 and no OSM_FOOTWAY feature', () => {
    const manifest = json('manifest.json') as {
      schemaVersion: string;
      artifacts: Array<{ role: string }>;
    };
    expect(manifest.schemaVersion).toBe('1.1.0');
    expect(manifest.artifacts.map((a) => a.role)).toContain('sidewalks');
    const sources = new Set(
      (
        json('sidewalks.geojson') as { features: Array<{ properties: { source: string } }> }
      ).features.map((f) => f.properties.source),
    );
    expect(sources.has('OSM_FOOTWAY')).toBe(false);
  });

  test('revision WITH the sidewalks role: label and approximate note show, nothing is requested before the toggle, and no pedestrian count reaches the vehicle summary', async ({
    page,
  }) => {
    const { stub, toggle } = await openReplay(page, 'served');
    await expect(page.getByText('REPLAY', { exact: true }).first()).toBeVisible();
    expect(stub.requests).toEqual([]);
    const before = await vehicleSummary(page);

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(approximate).first()).toBeVisible();
    await expect(page.getByText(noSidewalks)).toHaveCount(0);
    await expect(page.getByText(failedLoad)).toHaveCount(0);
    // The artifact path and its presigned document were each requested once, after the toggle.
    expect(stub.requests.filter((r) => r.endsWith('/artifacts/sidewalks'))).toHaveLength(1);
    expect(stub.requests.filter((r) => r === 'sidewalks.geojson')).toHaveLength(1);

    // The ambient count has its own entry; the vehicle entries are the same as before the toggle.
    await expect(page.getByText(/^Ambient pedestrians, not simulated: \d+$/)).toBeVisible();
    const after = await vehicleSummary(page);
    expect(after).toEqual(before);
    expect(after.byClass.toLowerCase()).not.toContain('pedestrian');
    expect(after.shown.toLowerCase()).not.toContain('pedestrian');
  });

  test('revision WITHOUT the role (artifact answers 404, as a 1.0.x manifest does): figures fall back to centerlines and the no-sidewalk-data note shows', async ({
    page,
  }) => {
    const { stub, toggle } = await openReplay(page, 'role-absent');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(noSidewalks).first()).toBeVisible();
    await expect(page.getByText(approximate)).toHaveCount(0);
    await expect(page.getByText(failedLoad)).toHaveCount(0);
    expect(stub.requests).toEqual([
      '/projects/prj-fixture-zona-rio/areas/area-fixture-zona-rio/revisions/net-fixture-zona-rio-v1/artifacts/sidewalks',
    ]);
    // The centerline fallback still draws figures: the layer is on and counted.
    await expect(page.getByText(/^Ambient pedestrians, not simulated: [1-9]\d*$/)).toBeVisible();
  });

  test('FAULT INJECTION, sidewalks document answers 500: the failed-load note shows and the replay keeps playing', async ({
    page,
  }) => {
    const { stub, view, slider, toggle } = await openReplay(page, 'fetch-fails');
    await toggle.click();
    await expect(page.getByText(failedLoad).first()).toBeVisible();
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(approximate)).toHaveCount(0);
    expect(stub.requests).toContain('sidewalks.geojson');

    // The replay is not affected: it still plays and the simulation time advances.
    const start = Number(await slider.inputValue());
    await (view.play() as ReturnType<Page['getByRole']>).click();
    await expect(view.pause() as ReturnType<Page['getByRole']>).toBeVisible();
    await expect
      .poll(async () => Number(await slider.inputValue()), { timeout: 30_000 })
      .toBeGreaterThan(start);
    await expect(page.getByText('REPLAY', { exact: true }).first()).toBeVisible();
  });
});
