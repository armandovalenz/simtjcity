// Requirement 26 in a real browser (headless Chromium, WebGL2 through SwiftShader, dev build):
// the lane, connection and junction layers draw and are queryable at zoom 18, selection marks
// every lane of the road segment, the hover tooltip shows lane index, width, speed and allowed
// classes, and, over the producer sample when it exists, parse and first-render times are logged
// as `PERF {...}` for PERFORMANCE.md. Scripted Api_Client and fetch (labeled fakes); the sample
// is geo-agent's real `network-geometry.json` (copy of /tmp/simtj-netdiag/after into
// node_modules/.cache/simtj-geometry-sample), and its test is skipped when the files are absent.
import { CURRENT_SCHEMA_VERSION } from '@simtj/contracts';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../../shared/theme/theme.css';
import { useMap } from '../../shared';
import { LAYER, SRC } from './map/layer-ids';
import { must, scenario, scenarioVersion, studyArea } from './testing/fixtures';
import { smallGeometry } from './testing/geometry';
import {
  captureAnnouncements,
  errorResult,
  okResult,
  renderEditor,
  type EditorRender,
} from './testing/render';

const STYLE = {
  version: 8,
  sources: {
    'basemap-points': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
  },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#eef1f4' } },
    { id: 'basemap-labels', type: 'symbol', source: 'basemap-points', layout: {} },
  ],
};
const STYLE_URL = `data:application/json,${encodeURIComponent(JSON.stringify(STYLE))}`;

interface Rendered {
  properties: Record<string, unknown>;
  layer: { id: string };
}
interface MapLike {
  getStyle(): { layers: Array<{ id: string }> };
  fire(type: string, event: unknown): void;
  jumpTo(options: { center: [number, number]; zoom: number }): void;
  project(lngLat: [number, number]): { x: number; y: number };
  queryRenderedFeatures(geometry: unknown, options: { layers: string[] }): Rendered[];
  querySourceFeatures(source: string): unknown[];
  getFeatureState(feature: { source: string; id: string }): Record<string, unknown>;
  getLayoutProperty(layer: string, name: string): unknown;
  isMoving(): boolean;
  loaded(): boolean;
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

function perfEntries(view: EditorRender): Array<{ event: string; durationMs: number }> {
  return (view.logger.entries as unknown as Array<Record<string, unknown>>)
    .filter((e) => typeof e['event'] === 'string' && e['event'].startsWith('editor.perf.'))
    .map((e) => ({ event: e['event'] as string, durationMs: e['durationMs'] as number }));
}

async function waitForLanes(zoomCenter: [number, number]): Promise<MapLike> {
  await screen.findByRole('listbox', {}, { timeout: 15_000 });
  await waitFor(
    () => {
      expect(probed?.getStyle().layers.some((l) => l.id === LAYER.lanesFill)).toBe(true);
    },
    { timeout: 15_000 },
  );
  const map = must(probed);
  map.jumpTo({ center: zoomCenter, zoom: 18 });
  await waitFor(
    () => {
      expect(map.loaded()).toBe(true);
      expect(
        map.queryRenderedFeatures(undefined, { layers: [LAYER.lanesFill] }).length,
      ).toBeGreaterThan(0);
    },
    { timeout: 20_000 },
  );
  return map;
}

describe('Feature: 2d-editor lanes in a real map (Requirements 26.2 to 26.5)', () => {
  it('draws lanes, connections and junction polygons at zoom 18 and keeps bus lanes distinct', async () => {
    renderEditor(
      {
        config: { tileStyleUrl: STYLE_URL },
        polyfillDialog: false,
        mapChildren: <MapProbe />,
        scene: { fetchBodies: { networkGeometry: smallGeometry() } },
      },
      capture.spoken,
    );
    const map = await waitForLanes([-116.9995, 32.5]);
    // MapLibre drops a layer whose expression it rejects, so every layer id must be in the style.
    const inStyle = new Set(map.getStyle().layers.map((l) => l.id));
    for (const id of Object.values(LAYER)) expect(inStyle.has(id), id).toBe(true);
    const lanes = map.queryRenderedFeatures(undefined, { layers: [LAYER.lanesFill] });
    const ids = new Set(lanes.map((f) => String(f.properties['fid'])));
    expect(ids.has('E_0')).toBe(true);
    expect(ids.has('E_1')).toBe(true);
    // Closed (F_0) and pedestrian-only (P_0) lanes are in the aux layer, hidden by default.
    expect(ids.has('F_0')).toBe(false);
    expect(map.getLayoutProperty(LAYER.lanesAux, 'visibility')).toBe('none');
    expect(map.querySourceFeatures(SRC.lanes).length).toBeGreaterThan(0);
    // The one-line edge layer no longer draws at this zoom.
    expect(map.queryRenderedFeatures(undefined, { layers: [LAYER.edges] })).toHaveLength(0);
  });

  it('selecting a road segment marks every lane of it, and the tooltip names the lane under the pointer', async () => {
    const user = userEvent.setup();
    renderEditor(
      {
        config: { tileStyleUrl: STYLE_URL },
        polyfillDialog: false,
        mapChildren: <MapProbe />,
        scene: { fetchBodies: { networkGeometry: smallGeometry() } },
      },
      capture.spoken,
    );
    const map = await waitForLanes([-116.9995, 32.5]);
    await user.click(screen.getByRole('option', { name: /^Road segment: Avenida Revolución/ }));
    await waitFor(() => {
      expect(map.getFeatureState({ source: SRC.lanes, id: 'E_0' })['selected']).toBe(true);
      expect(map.getFeatureState({ source: SRC.lanes, id: 'E_1' })['selected']).toBe(true);
    });
    expect(map.getFeatureState({ source: SRC.lanes, id: 'L_0' })['selected']).toBeUndefined();
    // Hover the middle of lane E_1 (the bus lane).
    const geometry = smallGeometry();
    const e1 = must(geometry.lanes.find((l) => l.laneId === 'E_1'));
    const [a, b] = e1.shape.coordinates as [[number, number], [number, number]];
    const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // Root cause of the flake: the 1 s default of waitFor/findBy is shorter than SwiftShader needs
    // to build the zoom-19 tiles. Wait for the map to render lane E_1 there (bounded, as in
    // waitForLanes) before hovering, instead of hovering at a fixed point in time.
    map.jumpTo({ center: mid, zoom: 19 });
    await waitFor(
      () => {
        expect(map.loaded()).toBe(true);
        expect(
          map
            .queryRenderedFeatures(undefined, { layers: [LAYER.lanesFill] })
            .some((f) => f.properties['fid'] === 'E_1'),
        ).toBe(true);
      },
      { timeout: 20_000 },
    );
    const point = map.project(mid);
    map.fire('mousemove', { lngLat: { lng: mid[0], lat: mid[1] }, point });
    const tip = await screen.findByTestId('lane-tooltip', {}, { timeout: 10_000 });
    expect(tip.textContent).toMatch(/^Lane \d: [\d.]+ m wide, [\d.]+ km\/h, allows /);
    expect(tip.getAttribute('aria-hidden')).toBe('true');
  });
});

// Copied there by hand from /tmp/simtj-netdiag/after (Vite does not serve /tmp); not committed.
const SAMPLE = '/node_modules/.cache/simtj-geometry-sample';
async function sample(name: string): Promise<unknown> {
  const response = await fetch(`${SAMPLE}/${name}`);
  if (!response.ok || (response.headers.get('content-type') ?? '').includes('html')) return null;
  return (await response.json()) as unknown;
}

describe('Feature: 2d-editor producer sample (Requirement 26.8)', () => {
  it('parses and renders the real network-geometry.json and logs the times', async (ctx) => {
    const [geometry, roads, index, featureIndex] = await Promise.all([
      sample('network-geometry.json'),
      sample('roads.geojson'),
      sample('network-id-index.json'),
      sample('feature-index.json'),
    ]);
    if (geometry === null || roads === null || index === null || featureIndex === null) {
      ctx.skip();
      return;
    }
    const net = (roads as { networkRevisionId: string }).networkRevisionId;
    const g = geometry as {
      counts: Record<string, number>;
      connections: Array<{ junctionId: string }>;
      junctions: Array<{ junctionId: string; position: [number, number] }>;
    };
    // Zoom in on the intersection with the most turn movements, so lanes and connections show.
    const turns = new Map<string, number>();
    for (const c of g.connections) turns.set(c.junctionId, (turns.get(c.junctionId) ?? 0) + 1);
    const busiest = must(
      [...g.junctions].sort(
        (a, b) => (turns.get(b.junctionId) ?? 0) - (turns.get(a.junctionId) ?? 0),
      )[0],
    );
    const center = busiest.position;
    const t0 = performance.now();
    const view = renderEditor(
      {
        config: { tileStyleUrl: STYLE_URL },
        polyfillDialog: false,
        mapChildren: <MapProbe />,
        scene: {
          patchSet: {
            schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
            baseNetworkRevisionId: net,
            operations: [],
          },
          override: {
            'scenarios.get': () => okResult(scenario('v000001', net)),
            'versions.get': () => okResult(scenarioVersion('v000001', 0, net)),
            'areas.get': () => okResult(studyArea({ networkRevisionId: net })),
            'zoneSets.list': () => okResult({ items: [], nextCursor: null }),
            'demandRevisions.get': () => errorResult('NOT_FOUND', { status: 404 }),
          },
          fetchBodies: {
            roads,
            networkIdIndex: index,
            featureIndex,
            networkGeometry: geometry,
          },
        },
      },
      capture.spoken,
    );
    const map = await waitForLanes(center);
    const entries = perfEntries(view);
    const parse = must(entries.find((e) => e.event === 'editor.perf.parse.networkGeometry'));
    const first = must(entries.find((e) => e.event === 'editor.perf.firstOverlay'));
    // A click on the busiest intersection selects it and marks its polygon and its turn movements.
    map.fire('click', { lngLat: { lng: center[0], lat: center[1] } });
    await waitFor(() => {
      expect(perfEntries(view).some((e) => e.event === 'editor.perf.clickToHighlight')).toBe(true);
    });
    const click = must(perfEntries(view).find((e) => e.event === 'editor.perf.clickToHighlight'));
    const rendered = map.queryRenderedFeatures(undefined, { layers: [LAYER.lanesFill] }).length;
    const connections = map.queryRenderedFeatures(undefined, {
      layers: [LAYER.connectionsFill],
    }).length;
    // eslint-disable-next-line no-console -- the measurement is the output (PERFORMANCE.md).
    console.log(
      `PERF ${JSON.stringify({
        counts: g.counts,
        parseMs: parse.durationMs,
        firstOverlayMs: first.durationMs,
        loadToLanesDrawnMs: Math.round(performance.now() - t0),
        clickToHighlightMs: click.durationMs,
        renderedLanes: rendered,
        renderedConnections: connections,
      })}`,
    );
    expect(Number.isFinite(parse.durationMs)).toBe(true);
    expect(rendered).toBeGreaterThan(0);
    expect(connections).toBeGreaterThan(0);
  });
});
