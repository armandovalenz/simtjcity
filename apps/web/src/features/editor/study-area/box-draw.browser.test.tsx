// Browser suite for the study area rectangle tool (scenario-setup-ux R13.1 to R13.5, R13.10, R13.16)
// on a real MapLibre map: crosshair cursor, drawing by drag, eight handles, Escape, the Pan map tool.
// Real: MapLibre (WebGL2 through SwiftShader) and real pointer events. Scripted: the Api_Client
// (a labeled fake in testing/render.tsx).
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../../../shared/theme/theme.css';
import { useMap } from '../../../shared';
import { AUX_SRC } from '../map/layer-ids';
import { must } from '../testing/fixtures';
import { captureAnnouncements, okResult, renderEditor } from '../testing/render';
import { ZONA_RIO_BOUNDARY_COPY } from './zona-rio-boundary';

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

interface MapLike {
  getCenter(): { lng: number; lat: number };
  project(lngLat: [number, number]): { x: number; y: number };
  getCanvas(): HTMLCanvasElement;
  getCanvasContainer(): HTMLElement;
  querySourceFeatures(
    source: string,
    options: { filter: unknown },
  ): Array<{ properties: Record<string, unknown> }>;
}
let probed: MapLike | null = null;
function MapProbe(): ReactElement | null {
  const { map, status } = useMap();
  useEffect(() => {
    probed = status === 'ready' ? (map as unknown as MapLike) : null;
  }, [map, status]);
  return null;
}
const map = (): MapLike => must(probed, 'map');
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  probed = null;
  capture = captureAnnouncements({ stubCanvas: false, syncFrames: false });
});
afterEach(() => {
  cleanup();
  capture.restore();
});

async function openSelector(): Promise<void> {
  renderEditor(
    {
      role: 'simtj-admin',
      config: { tileStyleUrl: STYLE_URL },
      polyfillDialog: false,
      mapChildren: <MapProbe />,
      query: 'view=studyArea',
      scene: {
        override: {
          'fixtureBoundary.get': () =>
            okResult({
              fixtureBoundary: ZONA_RIO_BOUNDARY_COPY,
              maxStudyAreaKm2: 4,
              areaMethod: 'WGS84_ELLIPSOID_GEODESIC',
            }),
        },
      },
    },
    capture.spoken,
  );
  await waitFor(
    () => {
      expect(probed).not.toBeNull();
    },
    { timeout: 15_000 },
  );
  await screen.findByRole('group', { name: 'Study area box' }, { timeout: 15_000 });
  // Let the first camera fit finish: pointer positions below depend on the projection.
  let last = map().getCenter();
  await waitFor(
    async () => {
      await new Promise((r) => setTimeout(r, 250));
      const now = map().getCenter();
      const settled = now.lng === last.lng && now.lat === last.lat;
      last = now;
      expect(settled).toBe(true);
    },
    { timeout: 8000, interval: 50 },
  );
}

const corner = (name: string): number =>
  Number(screen.getByLabelText<HTMLInputElement>(name).value);
const west = (): number => corner('West longitude (degrees)');
const east = (): number => corner('East longitude (degrees)');
const south = (): number => corner('South latitude (degrees)');
const north = (): number => corner('North latitude (degrees)');

/** Client coordinates of a map position. */
function at(lng: number, lat: number): { clientX: number; clientY: number } {
  const p = map().project([lng, lat]);
  const r = map().getCanvas().getBoundingClientRect();
  return { clientX: r.left + p.x, clientY: r.top + p.y };
}

describe('Feature: scenario-setup-ux study area rectangle tool on a real map (R13)', () => {
  it('shows a crosshair outside the box, `move` inside it and never a grab cursor (R13.1, R13.3, R13.4)', async () => {
    await openSelector();
    const user = userEvent.setup();
    const canvas = map().getCanvas();
    const container = map().getCanvasContainer();
    await user.pointer({
      target: canvas,
      coords: at(-117.0245, 32.5205),
    });
    await waitFor(() => {
      expect(container.style.cursor).toBe('crosshair');
    });
    // What the user sees is the computed cursor of the canvas, after MapLibre's own stylesheet.
    expect(getComputedStyle(canvas).cursor).toBe('crosshair');
    const cx = (west() + east()) / 2;
    const cy = (south() + north()) / 2;
    await user.pointer({ target: canvas, coords: at(cx, cy) });
    await waitFor(() => {
      expect(container.style.cursor).toBe('move');
    });
    await user.pointer({ target: canvas, coords: at(west(), north()) });
    await waitFor(() => {
      expect(container.style.cursor).toBe('nwse-resize');
    });
    expect(getComputedStyle(canvas).cursor).toBe('nwse-resize');
    expect(container.style.cursor).not.toMatch(/grab/);
  });

  it('draws a new rectangle by dragging, clamps it to Zona Río, and sends it through the same corner fields (R13.2, R13.5, R13.10)', async () => {
    await openSelector();
    const user = userEvent.setup();
    const canvas = map().getCanvas();
    const centerBefore = map().getCenter();
    // A press outside the current box (its default is the middle quarter) draws a new one.
    await user.pointer([
      { keys: '[MouseLeft>]', target: canvas, coords: at(-117.0245, 32.5205) },
      { target: canvas, coords: at(-117.0185, 32.5245) },
      { target: canvas, coords: at(-117.0135, 32.5285) },
      { keys: '[/MouseLeft]', target: canvas, coords: at(-117.0135, 32.5285) },
    ]);
    await waitFor(() => {
      expect(west()).toBeCloseTo(-117.0245, 3);
      expect(east()).toBeCloseTo(-117.0135, 3);
      expect(south()).toBeCloseTo(32.5205, 3);
      expect(north()).toBeCloseTo(32.5285, 3);
    });
    expect(screen.getByText('Box is valid.')).toBeTruthy();
    // The drag drew; it did not pan the map.
    expect(map().getCenter().lng).toBeCloseTo(centerBefore.lng, 7);
    expect(map().getCenter().lat).toBeCloseTo(centerBefore.lat, 7);
    // A drag past the rectangle edge stops at the edge.
    await user.pointer([
      { keys: '[MouseLeft>]', target: canvas, coords: at(-117.0245, 32.5205) },
      { target: canvas, coords: at(-117.0, 32.5305) },
      { keys: '[/MouseLeft]', target: canvas, coords: at(-117.0, 32.5305) },
    ]);
    await waitFor(() => {
      expect(east()).toBeLessThanOrEqual(-117.01 + 1e-9);
      expect(north()).toBeLessThanOrEqual(32.53 + 1e-9);
    });
  });

  it('draws eight handles on the box, resizes from a handle, and Undo returns the previous box (R13.4, R13.5, R13.6)', async () => {
    await openSelector();
    const user = userEvent.setup();
    const canvas = map().getCanvas();
    await waitFor(() => {
      const handles = map().querySourceFeatures(AUX_SRC.box, {
        filter: ['==', ['get', 'kind'], 'handle'],
      });
      expect(new Set(handles.map((h) => h.properties['handle'])).size).toBe(8);
    });
    const eastBefore = east();
    const northBefore = north();
    await user.pointer([
      { keys: '[MouseLeft>]', target: canvas, coords: at(east(), north()) },
      { target: canvas, coords: at(east() + 0.001, north() + 0.0006) },
      { keys: '[/MouseLeft]', target: canvas, coords: at(east() + 0.001, north() + 0.0006) },
    ]);
    await waitFor(() => {
      expect(east()).toBeGreaterThan(eastBefore);
      expect(north()).toBeGreaterThan(northBefore);
    });
    await user.click(screen.getByRole('button', { name: 'Undo box change' }));
    await waitFor(() => {
      expect(east()).toBeCloseTo(eastBefore, 6);
      expect(north()).toBeCloseTo(northBefore, 6);
    });
  });

  it('Escape during a drag restores the previous box (R13.16)', async () => {
    await openSelector();
    const user = userEvent.setup();
    const canvas = map().getCanvas();
    const before = [west(), south(), east(), north()];
    await user.pointer([
      { keys: '[MouseLeft>]', target: canvas, coords: at(-117.0245, 32.5205) },
      { target: canvas, coords: at(-117.0185, 32.5245) },
    ]);
    await user.keyboard('{Escape}');
    await user.pointer({ keys: '[/MouseLeft]', target: canvas, coords: at(-117.0185, 32.5245) });
    await waitFor(() => {
      expect([west(), south(), east(), north()]).toEqual(before);
    });
  });

  it('the Pan map tool gives the pointer back to the map: a drag pans and the box stays (R13)', async () => {
    await openSelector();
    const user = userEvent.setup();
    const canvas = map().getCanvas();
    await user.click(screen.getByRole('button', { name: 'Pan map' }));
    const before = [west(), south(), east(), north()];
    const center = map().getCenter();
    await user.pointer([
      { keys: '[MouseLeft>]', target: canvas, coords: at(-117.0245, 32.5205) },
      { target: canvas, coords: at(-117.0215, 32.5225) },
      { target: canvas, coords: at(-117.0185, 32.5245) },
      { keys: '[/MouseLeft]', target: canvas, coords: at(-117.0185, 32.5245) },
    ]);
    await waitFor(() => {
      expect(Math.abs(map().getCenter().lng - center.lng)).toBeGreaterThan(1e-5);
    });
    expect([west(), south(), east(), north()]).toEqual(before);
    expect(map().getCanvasContainer().style.cursor).not.toBe('crosshair');
  });
});
