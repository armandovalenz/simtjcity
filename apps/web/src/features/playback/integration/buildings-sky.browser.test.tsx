// 3D buildings and sky in the real map (browser). The basemap is a local MapTiler-shaped style whose
// vector tiles come from a protocol that serves empty tiles: no network and no paid tiles. Checks that
// the building extrusion mounts by default with the height-interpolate colour, that the Buildings
// switch removes and restores it, and that the sky is applied after load and at maximum pitch.
// The pixel output of the sky is not asserted: the harness reads map state, not GPU pixels.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Map as MlMap } from 'maplibre-gl';
import { addProtocol, removeProtocol } from 'maplibre-gl';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../../shared/events/use-bus';
import { LAYER_IDS } from '../layers/layer-ids';
import { HAZE_COLOR, SKY_SPEC } from '../terrain/atmosphere';
import { loadRealFixture, renderBrowserPlayback } from '../testing/browser-harness';
const captured = vi.hoisted(() => ({ maps: [] as unknown[] }));
vi.mock('../../../shared/map/maplibre', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/map/maplibre')>();
  return {
    ...actual,
    createMap: (o: Parameters<typeof actual.createMap>[0]) => {
      const map = actual.createMap(o);
      captured.maps.push(map);
      return map;
    },
  };
});
const PROTOCOL = 'simtj-empty-mvt';
/** Tiles served through this protocol wait for `gate.open()`: the scene stays "loading" on demand. */
const GATED = 'simtj-gated-mvt';
const gate = { open: (): void => undefined, wait: Promise.resolve() };
function closeGate(): void {
  gate.wait = new Promise<void>((resolve) => {
    gate.open = resolve;
  });
}
const styleUrl = (protocol: string): string =>
  `data:application/json,${encodeURIComponent(
    JSON.stringify({
      version: 8,
      sources: {
        maptiler_planet: { type: 'vector', tiles: [`${protocol}://{z}/{x}/{y}`], maxzoom: 14 },
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#e8e8e8' } },
        {
          id: 'Building',
          type: 'fill',
          source: 'maptiler_planet',
          'source-layer': 'building',
          minzoom: 13,
        },
        {
          id: 'Building 3D',
          type: 'fill-extrusion',
          source: 'maptiler_planet',
          'source-layer': 'building',
          minzoom: 15,
          filter: ['!has', 'hide_3d'],
          layout: { visibility: 'visible' },
          paint: {
            'fill-extrusion-base': { property: 'render_min_height', type: 'identity' },
            'fill-extrusion-color': 'hsl(44,14%,79%)',
            'fill-extrusion-height': { property: 'render_height', type: 'identity' },
            'fill-extrusion-opacity': 0.4,
          },
        },
      ],
    }),
  )}`;
const STYLE_URL = styleUrl(PROTOCOL);
beforeAll(() => {
  // An empty body is a valid, empty vector tile.
  addProtocol(PROTOCOL, () => Promise.resolve({ data: new ArrayBuffer(0) }));
  addProtocol(GATED, async () => {
    await gate.wait;
    return { data: new ArrayBuffer(0) };
  });
});
afterAll(() => {
  removeProtocol(PROTOCOL);
  removeProtocol(GATED);
});
afterEach(() => {
  cleanup();
  installEventBus(null);
  captured.maps.length = 0;
});
describe('Feature: 3d-playback, buildings and sky', () => {
  it('mounts the building extrusion by default, toggles it, and applies the sky (2.1, 14.x)', async () => {
    const f = await loadRealFixture();
    renderBrowserPlayback({ role: 'simtj-admin', fixture: f, config: { tileStyleUrl: STYLE_URL } });
    const map = captured.maps.at(-1) as MlMap;
    const errors: unknown[] = [];
    map.on('error', (e) => {
      errors.push(e.error);
    });
    const toggle = await screen.findByRole<HTMLInputElement>(
      'switch',
      { name: 'Buildings' },
      { timeout: 30_000 },
    );
    // On by default: our extrusion exists, the style's own 3D layer is hidden.
    await waitFor(() => {
      expect(map.getLayer(LAYER_IDS.buildings)).toBeDefined();
    });
    expect(toggle.checked).toBe(true);
    expect(map.getLayoutProperty('Building 3D', 'visibility')).toBe('none');
    const layer = map.getLayer(LAYER_IDS.buildings);
    expect(layer?.type).toBe('fill-extrusion');
    const color = map.getPaintProperty(LAYER_IDS.buildings, 'fill-extrusion-color') as unknown[];
    expect(color.slice(0, 2)).toEqual(['interpolate', ['linear']]);
    expect(color[2]).toEqual(['to-number', ['coalesce', ['get', 'render_height'], 0], 0]);
    expect(map.getPaintProperty(LAYER_IDS.buildings, 'fill-extrusion-height')).toEqual([
      'coalesce',
      ['get', 'render_height'],
      0,
    ]);
    expect(map.getPaintProperty(LAYER_IDS.buildings, 'fill-extrusion-vertical-gradient')).toBe(
      true,
    );
    expect(map.getFilter(LAYER_IDS.buildings)).toEqual(['!has', 'hide_3d']);
    expect(errors).toEqual([]);
    expect(map.getPaintProperty(LAYER_IDS.buildings, 'fill-extrusion-opacity')).toBe(0.85);
    expect(map.getLayer(LAYER_IDS.buildings)?.minzoom).toBe(14);
    // Off and on again.
    await act(async () => {
      fireEvent.click(toggle);
      await Promise.resolve();
    });
    expect(map.getLayer(LAYER_IDS.buildings)).toBeUndefined();
    expect(map.getLayoutProperty('Building 3D', 'visibility')).toBe('visible');
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Buildings' }));
      await Promise.resolve();
    });
    expect(map.getLayer(LAYER_IDS.buildings)).toBeDefined();
    // Sky: applied after load, still there at the maximum pitch.
    expect(map.getSky()).toMatchObject(SKY_SPEC);
    map.jumpTo({ pitch: map.getMaxPitch() });
    expect(map.getPitch()).toBe(map.getMaxPitch());
    expect(map.getSky()).toMatchObject(SKY_SPEC);
  }, 120_000);

  it('applies fog and haze at the default pitch, again after a style reload', async () => {
    const f = await loadRealFixture();
    renderBrowserPlayback({ role: 'simtj-admin', fixture: f, config: { tileStyleUrl: STYLE_URL } });
    const map = captured.maps.at(-1) as MlMap;
    await screen.findByRole('switch', { name: 'Buildings' }, { timeout: 30_000 });
    // Default pitch: the fog values and the haze overlay are there without touching the camera.
    expect(map.getPitch()).toBeGreaterThanOrEqual(45);
    await waitFor(() => {
      expect(map.getSky()).toMatchObject({
        'fog-color': HAZE_COLOR,
        'horizon-color': HAZE_COLOR,
        'fog-ground-blend': SKY_SPEC['fog-ground-blend'],
        'horizon-fog-blend': SKY_SPEC['horizon-fog-blend'],
      });
    });
    expect(screen.getByTestId('scene-haze').getAttribute('aria-hidden')).toBe('true');
    // The style's own land-colour background is left alone.
    expect(map.getPaintProperty('bg', 'background-color')).toBe('#e8e8e8');
    // A style reload resets the sky to the style's own; the fog comes back.
    await act(async () => {
      map.setStyle(STYLE_URL, { diff: false });
      await new Promise<void>((resolve) => {
        map.once('style.load', () => {
          resolve();
        });
      });
    });
    await waitFor(() => {
      expect(map.getSky()).toMatchObject({ 'fog-color': HAZE_COLOR });
      expect(map.getPaintProperty('bg', 'background-color')).toBe('#e8e8e8');
    });
  }, 120_000);

  it('shows the scene loading chip while tiles are in flight and removes it when the map settles', async () => {
    closeGate();
    const f = await loadRealFixture();
    renderBrowserPlayback({
      role: 'simtj-admin',
      fixture: f,
      config: { tileStyleUrl: styleUrl(GATED) },
    });
    const map = captured.maps.at(-1) as MlMap;
    const pill = await screen.findByTestId('scene-loading-pill', {}, { timeout: 60_000 });
    expect(pill.textContent).toBe('Loading the 3D scene…');
    expect(pill.closest('[role="status"]')?.getAttribute('aria-live')).toBe('polite');
    expect(map.loaded()).toBe(false);
    gate.open();
    await waitFor(
      () => {
        expect(screen.queryByTestId('scene-loading-pill')).toBeNull();
        expect(map.loaded()).toBe(true);
      },
      { timeout: 60_000 },
    );
  }, 180_000);
});
