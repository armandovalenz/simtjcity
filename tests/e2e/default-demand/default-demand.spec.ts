/// <reference lib="dom" />
// Default-demand path, end to end on the Local_Stack (see src/local/default-demand-stack.ts for what is
// real and what is substituted):
//   new study area -> NetworkPrep -> default-demand-trigger -> DemandBuild -> defaultDemand READY
//   -> "Preparación del área" panel -> "Crear escenario base".
// Guards the class of failures that only showed up after deploy: a Lambda missing an environment
// variable, a mis-wired state machine payload, an artifact the browser cannot fetch (presign/CSP/CORS),
// and an editor panel that shows the wrong next step.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { APIRequestContext, Page } from '@playwright/test';
import {
  DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
  SYSTEM_ACTOR_ID,
  demandBuildInputsKey,
  demandManifestKey,
  networkGeometryKey,
  networkManifestKey,
  parseContract,
  zoneSetManifestKey,
} from '@simtj/contracts';
import { expect, test } from './fixtures.js';
import { s3Request } from '../src/local/s3-lite.js';
import type { DefaultDemandStack } from '../src/local/default-demand-stack.js';
import { E2E_CLIENT_ID, makeTokens } from '../src/local/default-demand-stack.js';
import {
  BOX_INSIDE_ZONA_RIO,
  BOX_WITHOUT_ROADS,
  boxPolygon,
  s3Bytes,
  s3Json,
  verifyArtifacts,
  waitForChain,
  type StateSample,
} from '../src/local/dd-helpers.js';
import { CDK_OUT, REPO_ROOT } from '../src/local/synth.js';

const CHAIN_BOUND_MS = 900_000; // config/local.json demandBuildBoundSeconds.local

test.describe.configure({ mode: 'serial' });

const ADMIN = {
  sub: randomUUID(),
  role: 'simtj-admin',
  name: 'E2E Admin',
  email: 'admin@e2e.test',
} as const;
const idem = (): Record<string, string> => ({ 'idempotency-key': `e2e-dd-${randomUUID()}` });

interface Created {
  readonly projectId: string;
  readonly areaId: string;
  readonly correlationId: string;
  readonly samples: StateSample[];
}
let happy: Created | undefined;

async function adminApi(
  playwright: { request: { newContext(o: object): Promise<APIRequestContext> } },
  base: string,
): Promise<APIRequestContext> {
  const t = makeTokens(ADMIN);
  return playwright.request.newContext({
    baseURL: base,
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: { authorization: `Bearer ${t.idToken}` },
  });
}

async function createProject(api: APIRequestContext, name: string): Promise<string> {
  const r = await api.post('/projects', { data: { name }, headers: idem() });
  expect(r.status(), await r.text()).toBe(201);
  return ((await r.json()) as { projectId: string }).projectId;
}

test.describe('default demand: new study area to a ready "Preparación del área" panel', () => {
  // @req REQ-GEOSPATIAL-PERSISTENCE-30
  // @req REQ-SYNTHETIC-DEMAND-16
  // @req REQ-3D-SUMO-SCENE-14
  test('backend chain: area handler, network prep, default-demand-trigger and demand build leave defaultDemand READY', async ({
    dd,
    playwright,
  }) => {
    const api = await adminApi(playwright, dd.api.endpoint);
    const projectId = await createProject(api, 'Default demand e2e');

    await test.step('the box is inside the committed Zona Río fixture boundary', () => {
      const fixture = JSON.parse(
        readFileSync(join(REPO_ROOT, 'fixtures', 'zona-rio', 'boundary.geojson'), 'utf8'),
      ) as { coordinates: number[][][] };
      const ring = fixture.coordinates[0] as number[][];
      const [w, s, e, n] = [
        Math.min(...ring.map((p) => p[0] as number)),
        Math.min(...ring.map((p) => p[1] as number)),
        Math.max(...ring.map((p) => p[0] as number)),
        Math.max(...ring.map((p) => p[1] as number)),
      ];
      for (const [lon, lat] of BOX_INSIDE_ZONA_RIO) {
        expect(lon).toBeGreaterThanOrEqual(w);
        expect(lon).toBeLessThanOrEqual(e);
        expect(lat).toBeGreaterThanOrEqual(s);
        expect(lat).toBeLessThanOrEqual(n);
      }
    });

    const created = await api.post(`/projects/${projectId}/areas`, {
      data: { name: 'Zona Río e2e', boundary: boxPolygon(BOX_INSIDE_ZONA_RIO) },
      headers: idem(),
    });
    expect(created.status(), await created.text()).toBe(202);
    const pending = (await created.json()) as { areaId: string; status: string };
    expect(pending.status).toBe('PENDING');
    const correlationId = created.headers()['x-correlation-id'] as string;
    const areaPath = `/projects/${projectId}/areas/${pending.areaId}`;
    const samples = await waitForChain(dd, api, areaPath, CHAIN_BOUND_MS);
    happy = { projectId, areaId: pending.areaId, correlationId, samples };

    await test.step('state machines ran the synthesized definitions and every state succeeded', () => {
      const prep = dd.sfn.executions.filter((e) => e.machine === 'SimTJ-Dev-NetworkPrep');
      const build = dd.sfn.executions.filter((e) => e.machine === 'SimTJ-Dev-DemandBuild');
      expect(prep).toHaveLength(1);
      const triggerLogs = dd.sfn.calls
        .filter((c) => c.target === 'default-demand-trigger')
        .map((c) => c.logs.slice(-600));
      expect(
        build,
        `DemandBuild was not started. default-demand-trigger logs: ${triggerLogs.join(' | ')}`,
      ).toHaveLength(1);
      expect(prep[0]?.result?.status).toBe('SUCCEEDED');
      expect(prep[0]?.result?.visits.map((v) => `${v.state}:${v.outcome}`)).toEqual([
        'PrepTask:OK',
        'DefaultDemandTrigger:OK',
        'Done:OK',
      ]);
      expect(build[0]?.result?.status).toBe('SUCCEEDED');
      expect(build[0]?.result?.visits.map((v) => `${v.state}:${v.outcome}`)).toEqual([
        'BuildTask:OK',
        'Done:OK',
      ]);
    });

    await test.step('the correlationId survives API -> NetworkPrep -> trigger -> DemandBuild', () => {
      const prep = dd.sfn.executions.find((e) => e.machine === 'SimTJ-Dev-NetworkPrep');
      const build = dd.sfn.executions.find((e) => e.machine === 'SimTJ-Dev-DemandBuild');
      const trigger = dd.sfn.calls.find(
        (c) => c.kind === 'lambda' && c.target === 'default-demand-trigger',
      );
      expect(correlationId).toMatch(/^[0-9a-f-]{36}$/);
      expect((prep?.input as { correlationId: string }).correlationId).toBe(correlationId);
      expect(trigger?.input).toEqual({ projectId, jobId: pending.areaId, correlationId });
      expect((build?.input as { correlationId: string }).correlationId).toBe(correlationId);
    });

    await test.step('study area is READY and defaultDemand went PENDING/BUILDING to READY', async () => {
      const r = await api.get(areaPath);
      expect(r.status()).toBe(200);
      const area = (await r.json()) as {
        status: string;
        networkRevisionId: string;
        defaultDemand: {
          status: string;
          demandRevisionId: string;
          zoneSetRevisionId: string;
          assumptionsVersion: string;
        };
      };
      expect(area.status).toBe('READY');
      expect(area.networkRevisionId).toMatch(/^net-/);
      expect(area.defaultDemand.status).toBe('READY');
      expect(area.defaultDemand.demandRevisionId).toMatch(/^demand-/);
      expect(area.defaultDemand.zoneSetRevisionId).toMatch(/^zones-def-/);
      expect(area.defaultDemand.assumptionsVersion).toBe(DEFAULT_DEMAND_ASSUMPTIONS_VERSION);
      // New default builds use 1.1.0 (87/5/8 with motorcycles); 1.0.0 documents stay valid but are not built.
      expect(DEFAULT_DEMAND_ASSUMPTIONS_VERSION).toBe('default-demand-1.1.0');
      // Observed sequence: the area is never FAILED and defaultDemand only moves forward.
      const order = ['none', 'PENDING', 'BUILDING', 'READY'];
      const seen = samples.map((x) => (x.defaultDemand === null ? 'none' : x.defaultDemand));
      expect(samples.every((x) => x.area !== 'FAILED')).toBe(true);
      expect(seen.map((x) => order.indexOf(x))).toEqual(
        [...seen.map((x) => order.indexOf(x))].sort((a, b) => a - b),
      );
      expect(seen).toContain('BUILDING');
      expect(seen[seen.length - 1]).toBe('READY');
    });

    const area = (await (await api.get(areaPath)).json()) as {
      networkRevisionId: string;
      defaultDemand: { demandRevisionId: string; zoneSetRevisionId: string };
    };
    const { demandRevisionId, zoneSetRevisionId } = area.defaultDemand;

    await test.step('default zone set: origin DEFAULT, created by SYSTEM_ACTOR_ID, READY, manifest artifacts intact', async () => {
      const list = (await (
        await api.get(`/projects/${projectId}/areas/${pending.areaId}/zone-sets`)
      ).json()) as { items: Record<string, unknown>[] };
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({
        zoneSetRevisionId,
        origin: 'DEFAULT',
        createdBy: SYSTEM_ACTOR_ID,
        status: 'READY',
        assumptionsVersion: DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
      });
      const manifest = parseContract(
        'ZoneSetManifest',
        await s3Json(
          dd,
          zoneSetManifestKey({ projectId, areaId: pending.areaId, zoneSetRevisionId }),
        ),
      );
      expect(manifest.ok, JSON.stringify(manifest)).toBe(true);
      if (!manifest.ok) return;
      expect(manifest.value.origin).toBe('DEFAULT');
      expect(manifest.value.createdBy).toBe(SYSTEM_ACTOR_ID);
      expect(manifest.value.artifacts.length).toBeGreaterThan(0);
      expect(await verifyArtifacts(dd, manifest.value.artifacts)).toEqual([]);
    });

    await test.step('demand manifest: synthetic, default assumptions version, defaultProfile, trips > 0, artifacts match checksums', async () => {
      const parsed = parseContract(
        'DemandRevisionManifest',
        await s3Json(dd, demandManifestKey({ projectId, demandRevisionId })),
      );
      expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
      if (!parsed.ok) return;
      const m = parsed.value;
      expect(m.origin).toBe('DEFAULT');
      expect(m.assumptionsVersion).toBe(DEFAULT_DEMAND_ASSUMPTIONS_VERSION);
      expect(m.synthetic).toBe(true);
      expect(m.assumptions.defaultProfile).toBeDefined();
      expect(m.zoneSetRevisionId).toBe(zoneSetRevisionId);
      expect(m.networkRevisionId).toBe(area.networkRevisionId);
      expect((m.artifacts as { role: string }[]).map((a) => a.role).sort()).toEqual([
        'odInputs',
        'routes',
        'trips',
        'vtypes',
      ]);
      expect(await verifyArtifacts(dd, m.artifacts)).toEqual([]);
      const tripsXml = (await s3Bytes(
        dd,
        (m.artifacts as { role: string; s3Key: string }[]).find((a) => a.role === 'trips')?.s3Key ??
          '',
      )) as Buffer;
      const tripCount = (tripsXml.toString('utf8').match(/<trip\b/g) ?? []).length;
      expect(tripCount).toBeGreaterThan(0);
      // REQ-3D-SUMO-SCENE-14: the default build records the 87/5/8 split and emits motorcycle trips.
      // Buses come only from transit lines, so none appear in a default build.
      expect(m.assumptions.defaultProfile?.vehicleClassSplit).toEqual({
        passenger: 0.87,
        motorcycle: 0.05,
        truck: 0.08,
      });
      const tripsText = tripsXml.toString('utf8');
      expect(tripsText).toMatch(/\btype="motorcycle"/);
      expect(tripsText).not.toMatch(/\btype="(bus|taxi|delivery|trailer|coach|bicycle)"/);
    });

    await test.step('demand pointer carries the synthetic label and origin DEFAULT', async () => {
      const r = await api.get(`/projects/${projectId}/demand-revisions/${demandRevisionId}`);
      expect(r.status()).toBe(200);
      expect(await r.json()).toMatchObject({
        demandRevisionId,
        zoneSetRevisionId,
        synthetic: true,
        dataLabel: 'SYNTHETIC_DEMAND',
        origin: 'DEFAULT',
        assumptionsVersion: DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
      });
      const buildId = (
        dd.sfn.executions.find((e) => e.machine === 'SimTJ-Dev-DemandBuild')?.input as {
          jobId: string;
        }
      ).jobId;
      const build = await api.get(`/projects/${projectId}/demand-builds/${buildId}`);
      expect(build.status()).toBe(200);
      expect(await build.json()).toMatchObject({
        status: 'READY',
        origin: 'DEFAULT',
        createdBy: SYSTEM_ACTOR_ID,
        synthetic: true,
        correlationId,
      });
      expect(
        await s3Bytes(dd, demandBuildInputsKey({ projectId, demandBuildId: buildId })),
      ).not.toBeNull();
    });

    await test.step('network manifest lists network-geometry.json and every artifact matches its checksum', async () => {
      const net = { projectId, areaId: pending.areaId, networkRevisionId: area.networkRevisionId };
      const manifest = parseContract(
        'NetworkRevisionManifest',
        await s3Json(dd, networkManifestKey(net)),
      );
      expect(manifest.ok, JSON.stringify(manifest)).toBe(true);
      if (!manifest.ok) return;
      expect((manifest.value.artifacts as { role: string }[]).map((a) => a.role)).toContain(
        'networkGeometry',
      );
      expect(await verifyArtifacts(dd, manifest.value.artifacts)).toEqual([]);
      const geometry = parseContract('NetworkGeometry', await s3Json(dd, networkGeometryKey(net)));
      expect(geometry.ok, JSON.stringify(geometry)).toBe(true);
    });

    await test.step('a repeated start is idempotent: EXISTING, no second job', async () => {
      const again = await api.post(`${areaPath}/default-demand`, { headers: idem() });
      expect(again.status(), await again.text()).toBe(200);
      expect(await again.json()).toMatchObject({ status: 'READY', demandRevisionId });
      expect(dd.sfn.executions.filter((e) => e.machine === 'SimTJ-Dev-DemandBuild')).toHaveLength(
        1,
      );
    });

    await test.step('artifact download as the browser does it: presigned URL, CORS from the web origin, CSP connect-src allows it', async () => {
      const r = await api.get(
        `${areaPath}/revisions/${area.networkRevisionId}/artifacts/networkGeometry`,
      );
      expect(r.status(), await r.text()).toBe(200);
      const { url } = (await r.json()) as { url: string };
      expect(dd.web.csp).toContain(`connect-src`);
      expect(dd.web.csp.split('; ').find((d) => d.startsWith('connect-src'))).toContain(
        new URL(url).origin,
      );
      const res = await fetch(url, { headers: { origin: dd.web.origin } });
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toMatch(
        /^(\*|https:\/\/127\.0\.0\.1:\d+)$/,
      );
      // MinIO answers CORS permissively, so the deployed bucket's own rule is checked on the synthesized template.
      const storage = JSON.parse(
        readFileSync(join(CDK_OUT, 'SimTJ-Dev-Storage.template.json'), 'utf8'),
      ) as {
        Resources: Record<
          string,
          {
            Type: string;
            Properties: {
              CorsConfiguration?: {
                CorsRules: { AllowedMethods: string[]; AllowedOrigins: string[] }[];
              };
            };
          }
        >;
      };
      const rules = Object.values(storage.Resources).flatMap((r) =>
        r.Type === 'AWS::S3::Bucket' ? (r.Properties.CorsConfiguration?.CorsRules ?? []) : [],
      );
      expect(
        rules.some(
          (r) =>
            r.AllowedMethods.includes('GET') &&
            r.AllowedOrigins.some((o) => o.startsWith('https://dev.')),
        ),
      ).toBe(true);
      const body = Buffer.from(await res.arrayBuffer());
      expect(
        body.equals(
          (await s3Bytes(
            dd,
            networkGeometryKey(net(projectId, pending.areaId, area.networkRevisionId)),
          )) as Buffer,
        ),
      ).toBe(true);
    });
  });
});

/** Signs the Admin in through the test build's Session_Hook, then opens the editor client-side (tokens live in memory only). */
async function openEditor(
  page: Page,
  webOrigin: string,
  projectId: string,
  areaId: string,
): Promise<{ problems: string[] }> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || /content security policy|refused to/i.test(m.text()))
      problems.push(`console ${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) =>
    problems.push(`requestfailed: ${r.url()} ${r.failure()?.errorText ?? ''}`),
  );
  await page.goto(`${webOrigin}/`);
  await page.waitForFunction(
    () => (window as unknown as { __simtjSessionHook?: unknown }).__simtjSessionHook !== undefined,
  );
  const tokens = makeTokens(ADMIN);
  const established = await page.evaluate(
    (t) =>
      (
        window as unknown as { __simtjSessionHook: { establish(t: object): unknown } }
      ).__simtjSessionHook.establish(t),
    tokens,
  );
  expect(established).toEqual({ ok: true });
  await page.evaluate((u) => {
    (window as unknown as { __e2eNoReload: boolean }).__e2eNoReload = true;
    history.pushState({}, '', u);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, `/projects/${projectId}/editor?areaId=${areaId}`);
  return { problems };
}

test.describe('default demand: editor panel', () => {
  // @req REQ-2D-EDITOR-27
  // @req REQ-2D-EDITOR-29
  test('"Preparación del área" shows network and default demand ready, accessible, and "Crear escenario base" opens version v000001', async ({
    dd,
    page,
    playwright,
  }) => {
    test.skip(happy === undefined, 'depends on the backend chain test, which failed');
    const chain = happy as Created;
    const api = await adminApi(playwright, dd.api.endpoint);
    const { problems } = await openEditor(page, dd.web.origin, chain.projectId, chain.areaId);

    const panel = page.getByRole('region', { name: 'Preparación del área' });
    await expect(panel).toBeVisible({ timeout: 60_000 });
    const steps = panel.getByRole('list', { name: 'Preparación del área' }).getByRole('listitem');

    await test.step('Red vial: lista', async () => {
      await expect(steps.nth(0)).toHaveText('✓Red vial: lista');
    });

    await test.step('Demanda sintética por defecto: Lista, with zones and trips from the stored od-inputs', async () => {
      await expect(steps.nth(1)).toContainText('✓Demanda sintética por defecto: Lista');
      const area = (await (
        await api.get(`/projects/${chain.projectId}/areas/${chain.areaId}`)
      ).json()) as { defaultDemand: { demandRevisionId: string } };
      const manifest = parseContract(
        'DemandRevisionManifest',
        await s3Json(
          dd,
          demandManifestKey({
            projectId: chain.projectId,
            demandRevisionId: area.defaultDemand.demandRevisionId,
          }),
        ),
      );
      if (!manifest.ok) throw new Error('demand manifest invalid');
      const odKey =
        (manifest.value.artifacts as { role: string; s3Key: string }[]).find(
          (x) => x.role === 'odInputs',
        )?.s3Key ?? '';
      const od = (await s3Json(dd, odKey)) as {
        odMatrix: { originZoneId: string; destinationZoneId: string; vehiclesPerHour: number }[];
      };
      const zones = new Set(od.odMatrix.flatMap((c) => [c.originZoneId, c.destinationZoneId]));
      const trips = od.odMatrix.reduce((n, c) => n + c.vehiclesPerHour, 0);
      expect(trips).toBeGreaterThan(0);
      await expect(steps.nth(1)).toContainText(
        `${String(zones.size)} zonas · ${String(trips)} viajes por hora (supuestos) · supuestos ${DEFAULT_DEMAND_ASSUMPTIONS_VERSION}`,
      );
      await expect(panel.getByRole('note')).toContainText('DEMANDA SINTÉTICA');
    });

    await test.step('Crear escenario base is enabled; no failure alert', async () => {
      await expect(panel.getByRole('button', { name: 'Crear escenario base' })).toBeEnabled();
      await expect(panel.getByRole('alert')).toHaveCount(0);
    });

    await test.step('axe finds no violation in the panel', async () => {
      await page.evaluate(() => {
        document.querySelectorAll('section').forEach((el) => {
          if (el.querySelector(':scope > h3')?.textContent === 'Preparación del área')
            el.setAttribute('data-e2e-axe', 'prep');
        });
      });
      const result = await new AxeBuilder({ page }).include('[data-e2e-axe="prep"]').analyze();
      expect(
        result.violations.map((v) => `${v.id}: ${v.help} (${String(v.nodes.length)})`),
      ).toEqual([]);
    });

    await test.step('click Crear escenario base: URL gets scenarioId and versionId=v000001 without a reload; Simular is visible', async () => {
      await panel.getByRole('button', { name: 'Crear escenario base' }).click();
      await expect(page).toHaveURL(/[?&]scenarioId=scn-[a-z0-9]+&versionId=v000001(&|$)/, {
        timeout: 60_000,
      });
      expect(
        await page.evaluate(() => (window as unknown as { __e2eNoReload?: boolean }).__e2eNoReload),
      ).toBe(true);
      await expect(page.getByRole('button', { name: 'Simular' })).toBeVisible();
      const scenarioId = new URL(page.url()).searchParams.get('scenarioId') as string;
      const version = await api.get(
        `/projects/${chain.projectId}/scenarios/${scenarioId}/versions/v000001`,
      );
      expect(version.status()).toBe(200);
      const area = (await (
        await api.get(`/projects/${chain.projectId}/areas/${chain.areaId}`)
      ).json()) as { networkRevisionId: string; defaultDemand: { demandRevisionId: string } };
      expect(await version.json()).toMatchObject({
        versionId: 'v000001',
        networkRevisionId: area.networkRevisionId,
        demandRevisionId: area.defaultDemand.demandRevisionId,
      });
    });

    await test.step('no CSP violation, no failed request, no console error, no 4xx/5xx from the API', () => {
      expect(problems).toEqual([]);
      expect(dd.api.requests.filter((r) => r.status >= 400)).toEqual([]);
    });
  });
});

let noGateways: Created | undefined;
let noRoads: Created | undefined;
let startDenied: Created | undefined;

interface AreaView {
  status: string;
  networkRevisionId?: string;
  failure?: { code: string };
  defaultDemand?: {
    status: string;
    failure?: { code: string; retryable: boolean };
    demandRevisionId?: string;
  };
}

/** Creates a project and a study area on the happy box and waits for every state machine to finish. */
async function createAreaAndWait(
  dd: DefaultDemandStack,
  api: APIRequestContext,
  name: string,
  box: readonly (readonly [number, number])[] = BOX_INSIDE_ZONA_RIO,
): Promise<Created> {
  const projectId = await createProject(api, name);
  const created = await api.post(`/projects/${projectId}/areas`, {
    data: { name, boundary: boxPolygon(box) },
    headers: idem(),
  });
  expect(created.status(), await created.text()).toBe(202);
  const areaId = ((await created.json()) as { areaId: string }).areaId;
  const samples = await waitForChain(
    dd,
    api,
    `/projects/${projectId}/areas/${areaId}`,
    CHAIN_BOUND_MS,
  );
  return {
    projectId,
    areaId,
    correlationId: created.headers()['x-correlation-id'] as string,
    samples,
  };
}
const readArea = async (api: APIRequestContext, c: Created): Promise<AreaView> =>
  (await (await api.get(`/projects/${c.projectId}/areas/${c.areaId}`)).json()) as AreaView;

test.describe('default demand: failure paths', () => {
  // @req REQ-GEOSPATIAL-PERSISTENCE-30
  test('box without roads or gateways (real input, no fault): area READY, defaultDemand FAILED DEFAULT_ZONE_SET_INVALID, no demand build started', async ({
    dd,
    playwright,
  }) => {
    const api = await adminApi(playwright, dd.api.endpoint);
    const before = dd.sfn.executions.filter((e) => e.machine === 'SimTJ-Dev-DemandBuild').length;
    noRoads = await createAreaAndWait(
      dd,
      api,
      'Default demand box without roads',
      BOX_WITHOUT_ROADS,
    );
    const area = await readArea(api, noRoads);
    expect(area.status).toBe('READY');
    expect(area.networkRevisionId).toMatch(/^net-/);
    expect(area.defaultDemand?.status).toBe('FAILED');
    // FINDINGS.md F-6: the spec says DEFAULT_DEMAND_NO_GATEWAYS (30 / synthetic-demand 16.12), but the
    // Zone_Validator rejects the Internal_Zone-only set first (ZONE_HAS_NO_EDGES), so the stored code is this one.
    expect(area.defaultDemand?.failure).toEqual({
      code: 'DEFAULT_ZONE_SET_INVALID',
      retryable: false,
    });
    expect(noRoads.samples.every((x) => x.area !== 'FAILED')).toBe(true);
    expect(dd.sfn.executions.filter((e) => e.machine === 'SimTJ-Dev-DemandBuild')).toHaveLength(
      before,
    );
  });

  // @req REQ-GEOSPATIAL-PERSISTENCE-30
  // @req REQ-SYNTHETIC-DEMAND-16
  test('FAULT INJECTION (no gateways in the builder input): defaultDemand FAILED DEFAULT_DEMAND_NO_GATEWAYS, study area stays READY', async ({
    dd,
    playwright,
  }) => {
    const api = await adminApi(playwright, dd.api.endpoint);
    // No box inside the Zona Río fixture yields a READY network without gateways (FINDINGS.md F-6), so the
    // Default_Demand_Inputs object is emptied of gateway edges just before the real builder reads it.
    // Everything else (prep, trigger, builder, failure write, API, UI) is real.
    dd.sfn.beforeEcsTask = async (info) => {
      if (info.command[0] !== 'build-demand') return {};
      const key = info.env['INPUT_KEY'] as string;
      const inputs = (await s3Json(dd, key)) as { gatewayEdges: unknown[] };
      expect(inputs.gatewayEdges.length).toBeGreaterThan(0);
      const put = await s3Request(
        dd.stack.minioEndpoint,
        dd.region,
        'PUT',
        `/${dd.artifactBucket}/${key}`,
        {
          body: JSON.stringify({ ...inputs, gatewayEdges: [] }),
          headers: { 'content-type': 'application/json' },
        },
      );
      expect(put.status).toBe(200);
      return {};
    };
    try {
      noGateways = await createAreaAndWait(dd, api, 'Default demand no gateways');
    } finally {
      dd.sfn.beforeEcsTask = undefined;
    }
    const area = await readArea(api, noGateways);
    expect(area.status).toBe('READY');
    expect(area.networkRevisionId).toMatch(/^net-/);
    expect(area.defaultDemand?.status).toBe('FAILED');
    expect(area.defaultDemand?.failure?.code).toBe('DEFAULT_DEMAND_NO_GATEWAYS');
    expect(area.defaultDemand?.demandRevisionId).toBeUndefined();
    expect(noGateways.samples.every((x) => x.area !== 'FAILED')).toBe(true);
    expect(
      dd.sfn.executions.filter(
        (e) =>
          e.machine === 'SimTJ-Dev-DemandBuild' &&
          (e.input as { projectId: string }).projectId === noGateways?.projectId,
      ),
    ).toHaveLength(1);
  });

  // @req REQ-2D-EDITOR-27
  // @req REQ-2D-EDITOR-29
  test('editor panel for the box without roads: shown as failed, no Reintentar (failure is not retryable), no Crear escenario base', async ({
    dd,
    page,
  }) => {
    test.skip(noRoads === undefined, 'depends on the box-without-roads test, which failed');
    const target = noRoads as Created;
    const { problems } = await openEditor(page, dd.web.origin, target.projectId, target.areaId);
    const panel = page.getByRole('region', { name: 'Preparación del área' });
    await expect(panel).toBeVisible({ timeout: 60_000 });
    const steps = panel.getByRole('list', { name: 'Preparación del área' }).getByRole('listitem');
    await expect(steps.nth(0)).toHaveText('✓Red vial: lista');
    await expect(steps.nth(1)).toContainText('○Demanda sintética por defecto: Falló');
    await expect(panel.getByRole('alert')).toContainText(
      'No se pudo generar la demanda sintética por defecto',
    );
    await expect(panel.getByText(/Referencia/i).first()).toBeVisible();
    // ERROR_CODE_TABLE.DEFAULT_DEMAND_NO_GATEWAYS.retryable is false and 2d-editor 27.6 shows Retry only for a
    // retryable failure, so there is no retry button and the user has no next step. FINDINGS.md F-7.
    await expect(panel.getByRole('button', { name: 'Reintentar' })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Crear escenario base' })).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  // @req REQ-GEOSPATIAL-PERSISTENCE-30
  test('FAULT INJECTION (demand-build task cannot reach its table): Catch runs demand-build-failure, defaultDemand FAILED, area READY', async ({
    dd,
    playwright,
  }) => {
    const api = await adminApi(playwright, dd.api.endpoint);
    dd.sfn.beforeEcsTask = (info) =>
      Promise.resolve(
        info.command[0] === 'build-demand' ? { PROJECTS_TABLE: 'simtj-e2e-does-not-exist' } : {},
      );
    let crashed: Created;
    try {
      crashed = await createAreaAndWait(dd, api, 'Default demand task crash');
    } finally {
      dd.sfn.beforeEcsTask = undefined;
    }
    const exec = dd.sfn.executions.find(
      (e) =>
        e.machine === 'SimTJ-Dev-DemandBuild' &&
        (e.input as { projectId: string }).projectId === crashed.projectId,
    );
    expect(exec?.result?.status).toBe('FAILED');
    expect(exec?.result?.visits.map((v) => `${v.state}:${v.outcome}`)).toEqual([
      'BuildTask:CAUGHT',
      'JobFailed:OK',
      'Failed:FAILED',
    ]);
    expect(
      dd.sfn.calls.filter((c) => c.kind === 'lambda' && c.target === 'demand-build-failure').pop()
        ?.ok,
    ).toBe(true);
    const area = await readArea(api, crashed);
    expect(area.status).toBe('READY');
    expect(area.defaultDemand?.status).toBe('FAILED');
    expect(area.defaultDemand?.failure?.code).toBe('INTERNAL_ERROR');
  });

  // @req REQ-GEOSPATIAL-PERSISTENCE-30
  test('FAULT INJECTION (StartExecution denied for DemandBuild): defaultDemand FAILED SERVICE_UNAVAILABLE, retryable, area READY', async ({
    dd,
    playwright,
  }) => {
    const api = await adminApi(playwright, dd.api.endpoint);
    dd.sfn.denyStart = (machine) => machine === 'SimTJ-Dev-DemandBuild';
    try {
      startDenied = await createAreaAndWait(dd, api, 'Default demand start denied');
    } finally {
      dd.sfn.denyStart = undefined;
    }
    const area = await readArea(api, startDenied);
    expect(area.status).toBe('READY');
    expect(area.defaultDemand?.status).toBe('FAILED');
    expect(area.defaultDemand?.failure).toEqual({ code: 'SERVICE_UNAVAILABLE', retryable: true });
    expect(
      dd.sfn.executions.filter(
        (e) =>
          e.machine === 'SimTJ-Dev-DemandBuild' &&
          (e.input as { projectId: string }).projectId === startDenied?.projectId,
      ),
    ).toHaveLength(0);
  });

  // @req REQ-2D-EDITOR-27
  // @req REQ-2D-EDITOR-29
  test('editor panel after a retryable failure: failure + Reintentar; retry (fault cleared) turns the step to Lista and enables Crear escenario base', async ({
    dd,
    page,
  }) => {
    test.skip(startDenied === undefined, 'depends on the start-denied test, which failed');
    const target = startDenied as Created;
    const { problems } = await openEditor(page, dd.web.origin, target.projectId, target.areaId);
    const panel = page.getByRole('region', { name: 'Preparación del área' });
    await expect(panel).toBeVisible({ timeout: 60_000 });
    const steps = panel.getByRole('list', { name: 'Preparación del área' }).getByRole('listitem');
    await expect(steps.nth(1)).toContainText('○Demanda sintética por defecto: Falló');
    await expect(panel.getByRole('alert')).toContainText('Vuelve a intentarlo');
    await expect(panel.getByRole('button', { name: 'Crear escenario base' })).toHaveCount(0);
    const retry = panel.getByRole('button', { name: 'Reintentar' });
    await expect(retry).toBeEnabled();
    await retry.click();
    await expect(steps.nth(1)).toContainText('✓Demanda sintética por defecto: Lista', {
      timeout: 300_000,
    });
    await expect(panel.getByRole('button', { name: 'Crear escenario base' })).toBeEnabled();
    await dd.sfn.idle();
    expect(
      dd.sfn.executions.filter(
        (e) =>
          e.machine === 'SimTJ-Dev-DemandBuild' &&
          (e.input as { projectId: string }).projectId === target.projectId,
      ),
    ).toHaveLength(1);
    expect(problems.filter((p) => !/status of (4|5)\d\d/.test(p))).toEqual([]);
  });

  // @req REQ-GEOSPATIAL-PERSISTENCE-30
  test('prep failure (box without roads): area FAILED with a topology code, the network-prep-failure handler ran, no default demand is started', async ({
    dd,
    playwright,
  }) => {
    const api = await adminApi(playwright, dd.api.endpoint);
    const projectId = await createProject(api, 'Default demand empty box');
    const box = [
      [-117.0122, 32.5267],
      [-117.0112, 32.5267],
      [-117.0112, 32.5275],
      [-117.0122, 32.5275],
      [-117.0122, 32.5267],
    ] as const;
    const before = dd.sfn.executions.length;
    const created = await api.post(`/projects/${projectId}/areas`, {
      data: { name: 'Manzana sin calles', boundary: boxPolygon(box) },
      headers: idem(),
    });
    expect(created.status(), await created.text()).toBe(202);
    const areaId = ((await created.json()) as { areaId: string }).areaId;
    const path = `/projects/${projectId}/areas/${areaId}`;
    await waitForChain(dd, api, path, CHAIN_BOUND_MS);
    const area = (await (await api.get(path)).json()) as {
      status: string;
      failure?: { code: string };
      defaultDemand?: unknown;
    };
    expect(area.status).toBe('FAILED');
    expect(area.failure?.code).toBe('TOPOLOGY_INVALID');
    expect(area.defaultDemand).toBeUndefined();
    const mine = dd.sfn.executions.slice(before);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.result?.status).toBe('FAILED');
    expect(mine[0]?.result?.visits.map((v) => `${v.state}:${v.outcome}`)).toEqual([
      'PrepTask:CAUGHT',
      'JobFailed:OK',
      'Failed:FAILED',
    ]);
    const handler = dd.sfn.calls
      .filter((c) => c.kind === 'lambda' && c.target === 'network-prep-failure')
      .pop();
    expect(handler?.ok).toBe(true);
    // The retry route refuses an area that is not READY.
    const retry = await api.post(`${path}/default-demand`, { headers: idem() });
    expect(retry.status()).toBe(409);
    expect(await retry.json()).toMatchObject({ code: 'NETWORK_NOT_READY' });
  });
});

function net(
  projectId: string,
  areaId: string,
  networkRevisionId: string,
): { projectId: string; areaId: string; networkRevisionId: string } {
  return { projectId, areaId, networkRevisionId };
}
export type { Page };
export { E2E_CLIENT_ID };
