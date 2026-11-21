// Browser suite for steps 2 to 6 over the REAL session and a REAL MapLibre map (software WebGL):
//  - axe (WCAG 2.2 AA tags) on every step in en-US and es-MX, with real content in every step;
//  - overlay measurements on the committed Zona Río fixture (labels, overlaps, frame time), recorded
//    as MEASURED annotations, never asserted against a threshold.
// Scripted and labeled as fakes in testing/render.tsx: the Api_Client answers (zone set save, demand
// build, demand revision). The Zona Río network, zones and OD inputs are the committed fixture files.
import axe from 'axe-core';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactElement } from 'react';
import { commands } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../../../shared/a11y/base.css';
import '../../../shared/a11y/tokens.css';
import { useMap } from '../../../shared';
import en from '../../../shared/i18n/en-US.json';
import es from '../../../shared/i18n/es-MX.json';
import { zoneLayerStats } from '../map/ZoneLayer';
import { useDispatch, useGetState } from '../session/store';
import { AREA_ID, CORRELATION, PROJECT_ID, studyArea } from '../testing/fixtures';
import { captureAnnouncements, okResult, renderEditor } from '../testing/render';
import { labelRect } from '../map/zone-sources';
import { overlaps } from './labels/label-budget';

const STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef1f4' } }],
};
const STYLE_URL = `data:application/json,${encodeURIComponent(JSON.stringify(STYLE))}`;

interface MapLike {
  getStyle(): { layers: Array<{ id: string; layout?: Record<string, unknown> }> };
  getSource(id: string): { serialize?: () => { data?: { features?: unknown[] } } } | undefined;
  project(at: [number, number]): { x: number; y: number };
  jumpTo(o: { center: [number, number]; zoom: number }): void;
  fitBounds(
    b: [[number, number], [number, number]],
    o?: { padding?: number; animate?: boolean },
  ): void;
  setLayoutProperty(layer: string, name: string, value: unknown): void;
  getZoom(): number;
}
let probed: MapLike | null = null;
function MapProbe(): ReactElement | null {
  const { map, status } = useMap();
  useEffect(() => {
    probed = status === 'ready' ? map : null;
  }, [map, status]);
  return null;
}

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  probed = null;
  capture = captureAnnouncements({ stubCanvas: false, syncFrames: false });
});
afterEach(() => {
  cleanup();
  capture.restore();
});

const POINTER = (zoneSetRevisionId: string, netId: string) => ({
  schemaVersion: '1.0.0',
  projectId: PROJECT_ID,
  areaId: AREA_ID,
  zoneSetRevisionId,
  parentZoneSetRevisionId: null,
  networkRevisionId: netId,
  manifestS3Key: 'k',
  manifestChecksum: `sha256:${'a'.repeat(64)}`,
  status: 'READY',
  createdBy: '11111111-1111-4111-8111-111111111111',
  createdAt: '2026-10-30T20:00:00Z',
});
const BUILD = {
  schemaVersion: '1.0.0',
  demandBuildId: 'dbuild-0001',
  projectId: PROJECT_ID,
  zoneSetRevisionId: 'zones-0001',
  networkRevisionId: 'net-unit-0001',
  inputsS3Key: 'k',
  status: 'READY',
  demandRevisionId: 'demand-0001',
  synthetic: true,
  dataLabel: 'SYNTHETIC DEMAND',
  createdBy: '11111111-1111-4111-8111-111111111111',
  correlationId: CORRELATION,
  createdAt: '2026-10-30T20:00:00Z',
};
const REVISION = {
  demandRevisionId: 'demand-0001',
  networkRevisionId: 'net-unit-0001',
  zoneSetRevisionId: 'zones-0001',
  synthetic: true,
  dataLabel: 'SYNTHETIC DEMAND',
  createdAt: '2026-10-30T20:01:00Z',
};

type Locale = 'en-US' | 'es-MX';
const CATALOG = { 'en-US': en.editor, 'es-MX': es.editor } as Record<
  Locale,
  Record<string, string>
>;
/** The catalog text of an `editor.*` key, with `{name}` placeholders filled. */
function text(locale: Locale, key: string, params: Record<string, string> = {}): string {
  const raw = CATALOG[locale][key] ?? key;
  return raw.replace(/\{(\w+)\}/g, (_, name: string) => params[name] ?? `{${name}}`);
}

function SelectRoad(): ReactElement {
  const dispatch = useDispatch();
  return (
    <button
      type="button"
      onClick={() => {
        dispatch({ type: 'select', selection: { kind: 'edge', id: 'L' } });
      }}
    >
      probe select road
    </button>
  );
}

async function expectNoViolations(label: string): Promise<void> {
  const root = document.querySelector('section[aria-labelledby="ed-title"]') ?? document.body;
  const results = await axe.run(root, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
  });
  const message = results.violations
    .map(
      (v) =>
        `${v.id}: ${v.nodes
          .slice(0, 3)
          .map((n) => n.target.join(' '))
          .join(' | ')}`,
    )
    .join('\n');
  expect(results.violations, `${label}\n${message}`).toEqual([]);
}

async function openArea(locale: Locale) {
  const view = renderEditor(
    {
      query: `areaId=${AREA_ID}`,
      role: 'simtj-admin',
      locale,
      config: { tileStyleUrl: STYLE_URL },
      polyfillDialog: false,
      mapChildren: (
        <>
          <MapProbe />
          <SelectRoad />
        </>
      ),
      scene: {
        override: {
          'zoneSets.create': () => okResult(POINTER('zones-0001', 'net-unit-0001'), 201),
          'demandBuilds.create': () => okResult(BUILD, 202),
          'demandRevisions.get': () => okResult(REVISION),
        },
      },
    },
    capture.spoken,
  );
  await waitFor(
    () => {
      expect(probed).not.toBeNull();
    },
    { timeout: 20_000 },
  );
  return view;
}

describe.each(['en-US', 'es-MX'] as const)(
  'steps 2 to 6 over the real session and real map, axe, %s',
  (locale) => {
    it('has no violations on any step, with real content in each', async () => {
      await openArea(locale);
      const user = userEvent.setup();
      const T = (key: string, params?: Record<string, string>): string => text(locale, key, params);
      await screen.findByRole('button', { name: T('setup.places.empty') });
      await expectNoViolations('Places, empty');

      await user.click(screen.getByRole('button', { name: T('setup.places.empty') }));
      await user.click(await screen.findByRole('button', { name: T('setup.places.addCenter') }));
      // Open the corner editor of the first place, so its inputs are checked too.
      const summaries = Array.from(document.querySelectorAll('summary')).filter(
        (el) => el.textContent === T('setup.places.corners'),
      );
      expect(summaries).toHaveLength(2);
      await user.click(summaries[0] as HTMLElement);
      await expectNoViolations('Places, two places, corners open');

      await user.click(screen.getByRole('button', { name: 'probe select road' }));
      const linkName = T('setup.places.linkRoad', { name: T('setup.places.newName', { n: '2' }) });
      const link = await screen.findByRole<HTMLButtonElement>('button', { name: linkName });
      await waitFor(() => {
        expect(link.disabled).toBe(false);
      });
      await user.click(link);
      await user.click(screen.getByRole('button', { name: T('setup.places.save') }));
      await waitFor(() => {
        expect(
          screen.queryByRole('button', { name: T('setup.places.save') })?.hasAttribute('disabled'),
        ).toBe(true);
      });
      await expectNoViolations('Places, saved');

      // Step 3
      await user.click(
        await screen.findByRole('button', {
          name: T('setup.step.continue', { step: T('setup.step.entrances.title') }),
        }),
      );
      const group = await screen.findByRole('region', {
        name: T('setup.places.newName', { n: '2' }),
      });
      await expectNoViolations('Entrances, one road');
      await user.click(within(group).getByRole('radio', { name: T('setup.entrances.both') }));
      await expectNoViolations('Entrances, marked');

      // Step 4
      await user.click(
        await screen.findByRole('button', {
          name: T('setup.step.continue', { step: T('setup.step.trips.title') }),
        }),
      );
      await expectNoViolations('Trips, empty');
      await user.click(await screen.findByRole('button', { name: T('setup.trips.startStarter') }));
      const timeSummary = Array.from(document.querySelectorAll('summary')).find(
        (el) => el.textContent === T('setup.trips.timeSection'),
      );
      expect(timeSummary).toBeDefined();
      await user.click(timeSummary as HTMLElement);
      await expectNoViolations('Trips, starter values, time section open');
      await user.click(screen.getByRole('button', { name: T('setup.trips.advanced') }));
      await expectNoViolations('Trips, advanced table');

      // Step 5
      await user.click(
        await screen.findByRole('button', {
          name: T('setup.step.continue', { step: T('setup.step.build.title') }),
        }),
      );
      await expectNoViolations('Build, ready to build');
      await user.click(await screen.findByRole('button', { name: T('setup.build.action') }));
      await waitFor(() => {
        expect(document.body.textContent).toContain(T('setup.build.ready'));
      });
      await expectNoViolations('Build, built');

      // Step 6
      await user.click(
        await screen.findByRole('button', {
          name: T('setup.step.continue', { step: T('setup.step.create.title') }),
        }),
      );
      await user.type(await screen.findByLabelText(T('setup.create.name')), 'Centro');
      await expectNoViolations('Create, blocked with its reason');
    }, 180_000);
  },
);

// --- Zona Río overlay measurements -----------------------------------------------------------

interface ZonesFixture {
  features: {
    geometry: { coordinates: number[][][] };
    properties: {
      zoneId: string;
      name: string;
      kind: 'INTERNAL' | 'SURROUNDING';
      gatewayEdgeIds: string[];
    };
  }[];
}
interface OdFixture {
  trafficInputs: { edgeId: string; zoneId: string; direction: 'SOURCE' | 'SINK' | 'BOTH' }[];
  odMatrix: {
    originZoneId: string;
    destinationZoneId: string;
    vehicleClass: 'passenger';
    vehiclesPerHour: number;
  }[];
}

/** Test-only stand-in for a loaded zone set: replays the committed Zona Río zones and OD inputs. */
function LoadFixture(props: { zones: ZonesFixture; od: OdFixture }): ReactElement {
  const dispatch = useDispatch();
  const getState = useGetState();
  return (
    <button
      type="button"
      onClick={() => {
        for (const f of props.zones.features) {
          dispatch({
            type: 'zoneAdd',
            name: f.properties.name,
            kind: f.properties.kind,
            vertices: (f.geometry.coordinates[0] ?? [])
              .slice(0, -1)
              .map((p): [number, number] => [p[0] ?? 0, p[1] ?? 0]),
          });
        }
        const z = getState().zones;
        if (z.kind !== 'ready') return;
        const ids = new Map(
          props.zones.features.map((f, i) => [f.properties.zoneId, z.draft.zones[i]?.zoneId ?? '']),
        );
        for (const f of props.zones.features) {
          for (const edgeId of f.properties.gatewayEdgeIds) {
            dispatch({
              type: 'zoneLinkGateway',
              zoneId: ids.get(f.properties.zoneId) ?? '',
              edgeId,
            });
          }
        }
        for (const i of props.od.trafficInputs) {
          dispatch({
            type: 'demandTrafficInput',
            edgeId: i.edgeId,
            zoneId: ids.get(i.zoneId) ?? '',
            source: i.direction !== 'SINK',
            sink: i.direction !== 'SOURCE',
          });
        }
        dispatch({
          type: 'demandCells',
          odMatrix: props.od.odMatrix.map((c) => ({
            ...c,
            originZoneId: ids.get(c.originZoneId) ?? '',
            destinationZoneId: ids.get(c.destinationZoneId) ?? '',
          })),
          edited: [],
        });
      }}
    >
      probe load zona rio fixture
    </button>
  );
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function featureCount(m: MapLike, source: string): number {
  return m.getSource(source)?.serialize?.().data?.features?.length ?? 0;
}

/** Frame intervals (ms) while the camera moves across the area, one `jumpTo` per frame. */
async function frameTimes(
  m: MapLike,
  bounds: [[number, number], [number, number]],
  frames: number,
): Promise<number[]> {
  const [[w, s], [e, n]] = bounds;
  const out: number[] = [];
  let last = performance.now();
  for (let i = 0; i < frames; i += 1) {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        const t = i / (frames - 1);
        m.jumpTo({
          center: [
            w + (e - w) * (0.3 + 0.4 * t),
            s + (n - s) * (0.3 + 0.4 * Math.abs(Math.sin(t * Math.PI))),
          ],
          zoom: 12.4 + 1.2 * Math.sin(t * Math.PI * 2),
        });
        const now = performance.now();
        out.push(now - last);
        last = now;
        resolve();
      });
    });
  }
  return out;
}

const stat = (xs: number[]): string => {
  const sorted = [...xs].sort((a, b) => a - b);
  const q = (p: number): number =>
    sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
  return `median ${q(0.5).toFixed(1)} ms, p95 ${q(0.95).toFixed(1)} ms, max ${(sorted.at(-1) ?? 0).toFixed(1)} ms over ${String(xs.length)} frames`;
};

describe('overlay on the Zona Río fixture (measured, not asserted)', () => {
  it('records labels, overlaps and frame time', async ({ annotate }) => {
    const read = async <T,>(path: string): Promise<T> =>
      JSON.parse(await commands.readFile(`../../fixtures/zona-rio/${path}`)) as T;
    const roads = await read<{
      networkRevisionId: string;
      features: { geometry: { type: string; coordinates: number[][] } }[];
    }>('reference/roads.geojson');
    const zones = await read<ZonesFixture>('zones/zones.geojson');
    const od = await read<OdFixture>('demand/od-inputs.json');
    const networkIdIndex = await read<unknown>('reference/network-id-index.json');
    const featureIndex = await read<unknown>('reference/feature-index.json');
    const net = roads.networkRevisionId;
    const bbox: [number, number, number, number] = [
      -117.0404006, 32.4951766, -116.9425838, 32.542215,
    ];
    renderEditor(
      {
        query: `areaId=${AREA_ID}`,
        role: 'simtj-admin',
        config: { tileStyleUrl: STYLE_URL },
        polyfillDialog: false,
        mapChildren: (
          <>
            <MapProbe />
            <LoadFixture zones={zones} od={od} />
          </>
        ),
        scene: {
          fetchBodies: { roads, networkIdIndex, featureIndex },
          override: {
            'areas.get': () => okResult(studyArea({ networkRevisionId: net, bboxWgs84: bbox })),
          },
        },
      },
      capture.spoken,
    );
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole(
        'button',
        { name: 'probe load zona rio fixture' },
        { timeout: 30_000 },
      ),
    );
    await waitFor(
      () => {
        expect(probed).not.toBeNull();
        expect(featureCount(probed as MapLike, 'ed-zone-badges')).toBeGreaterThan(0);
      },
      { timeout: 30_000 },
    );
    const m = probed as MapLike;
    const bounds: [[number, number], [number, number]] = [
      [bbox[0], bbox[1]],
      [bbox[2], bbox[3]],
    ];
    const report: string[] = [];
    for (const [name, zoom] of [
      ['whole area', null],
      ['zoomed in 1.5 levels', 1.5],
      ['zoomed in 3 levels', 3],
    ] as const) {
      m.fitBounds(bounds, { padding: 24, animate: false });
      if (zoom !== null) m.jumpTo({ center: [-117.0, 32.53], zoom: m.getZoom() + zoom });
      await sleep(400);
      const feats = (m.getSource('ed-zone-badges')?.serialize?.().data?.features ?? []) as {
        geometry: { coordinates: [number, number] };
        properties: { text: string };
      }[];
      const rects = feats.map((f) =>
        labelRect(m.project(f.geometry.coordinates), f.properties.text),
      );
      let overlapPairs = 0;
      for (let i = 0; i < rects.length; i += 1) {
        for (let j = i + 1; j < rects.length; j += 1) {
          if (overlaps(rects[i] as never, rects[j] as never)) overlapPairs += 1;
        }
      }
      const plan = zoneLayerStats.plan;
      report.push(
        `${name} (zoom ${m.getZoom().toFixed(2)}): ${String(feats.length)} zone labels drawn ` +
          `(candidates ${String(plan?.candidates ?? 0)}, dropped ${String(plan?.dropped ?? 0)}), ` +
          `${String(overlapPairs)} overlapping label pairs`,
      );
    }
    const gateways = featureCount(m, 'ed-gateways');
    const gatewayTextLayers = m
      .getStyle()
      .layers.filter(
        (l) => l.id.startsWith('ed-gateways') && l.layout?.['text-field'] !== undefined,
      );
    m.fitBounds(bounds, { padding: 24, animate: false });
    await sleep(300);
    const shown = await frameTimes(m, bounds, 90);
    const zoneLayers = m
      .getStyle()
      .layers.filter((l) => /^ed-(zone|gateways|desire)/.test(l.id))
      .map((l) => l.id);
    for (const id of zoneLayers) m.setLayoutProperty(id, 'visibility', 'none');
    await sleep(200);
    const hidden = await frameTimes(m, bounds, 90);
    await annotate(
      `MEASURED Zona Río fixture (3,027 edges, ${String(zones.features.length)} places, ${String(gateways)} gateway icons, ` +
        `${String(od.odMatrix.length)} OD cells): ${report.join('; ')}. Gateway text label layers: ` +
        `${String(gatewayTextLayers.length)}. Frame interval while the camera moves (real MapLibre, SwiftShader, headless ` +
        `Chromium 1,280 x 800): overlay layers shown ${stat(shown)}; the ${String(zoneLayers.length)} zone, gateway and desire ` +
        `layers hidden (label recompute still runs) ${stat(hidden)}. One run each.`,
    );
    expect(shown.length).toBe(90);
  }, 180_000);
});
