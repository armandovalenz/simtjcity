// Terrain surface test (task 23.2, requirements 14.10, 14.11, 14.13): the real SUMO baseline with a
// local, SYNTHETIC raster-dem fixture served through a MapLibre protocol (no network). With terrain
// on every rendered vehicle base height matches `queryTerrainElevation` at its position, divided by
// the active exaggeration and multiplied by TERRAIN_EXAGGERATION; with terrain off every height is 0.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { TERRAIN_EXAGGERATION } from '@simtj/playback';
import type { Map as MlMap } from 'maplibre-gl';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { VehicleLayer } from '../layers/vehicle-layer';
import { createPlacement, localToLngLat, scaleAt, type LngLat } from '../layers/placement';
import { DEM_TILEJSON_URL, registerDemProtocol, syntheticElevation } from '../testing/dem-protocol';
import { loadRealFixture, renderBrowserPlayback } from '../testing/browser-harness';
import { installEventBus } from '../../../shared/events/use-bus';

const captured = vi.hoisted(() => ({
  maps: [] as unknown[],
  layers: [] as Array<{ layer: unknown; origin: readonly [number, number] }>,
}));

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
vi.mock('../layers/vehicle-layer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../layers/vehicle-layer')>();
  return {
    ...actual,
    createVehicleLayer: (o: Parameters<typeof actual.createVehicleLayer>[0]) => {
      const layer = actual.createVehicleLayer(o);
      captured.layers.push({ layer, origin: o.origin });
      return layer;
    },
  };
});

let removeProtocol: () => void = () => undefined;
beforeAll(() => {
  removeProtocol = registerDemProtocol();
});
afterAll(() => {
  removeProtocol();
});
afterEach(() => {
  cleanup();
  installEventBus(null);
  captured.maps.length = 0;
  captured.layers.length = 0;
});

interface Rendered {
  lngLat: LngLat;
  /** True metres above the ground (the matrix z undone from the mercator scale). */
  heightMeters: number;
}

function renderedVehicles(layer: VehicleLayer, origin: readonly [number, number]): Rendered[] {
  const placement = createPlacement([origin[0], origin[1]]);
  const out: Rendered[] = [];
  for (const mesh of layer.meshes().values()) {
    const m = mesh.instanceMatrix.array;
    for (let k = 0; k < mesh.count; k += 1) {
      const lngLat = localToLngLat(placement, [m[k * 16 + 12] as number, m[k * 16 + 13] as number]);
      out.push({ lngLat, heightMeters: (m[k * 16 + 14] as number) / scaleAt(placement, lngLat) });
    }
  }
  return out;
}

describe('Feature: 3d-playback, terrain surface over the real SUMO baseline', () => {
  it('places vehicles on the terrain surface and returns to 0 with terrain off (14.10, 14.11, 14.13)', async () => {
    const f = await loadRealFixture();
    renderBrowserPlayback({
      role: 'simtj-admin',
      fixture: f,
      config: { terrainSourceUrl: DEM_TILEJSON_URL },
    });
    const slider = await screen.findByRole(
      'slider',
      { name: 'Simulation time' },
      { timeout: 30_000 },
    );
    const toggle = await screen.findByRole('button', { name: 'Terrain' }, { timeout: 30_000 });
    await waitFor(() => {
      expect(captured.layers.length).toBeGreaterThan(0);
    });
    const { layer, origin } = captured.layers.at(-1) as {
      layer: VehicleLayer;
      origin: readonly [number, number];
    };
    const map = captured.maps.at(-1) as MlMap;
    const gl = layer.renderer()?.getContext() as WebGL2RenderingContext;

    // Frame every vehicle from straight above so each position lies in a loaded DEM tile.
    const lons = f.chunk.vehicles.flatMap((v) => v.frames.map((fr) => fr[1]));
    const lats = f.chunk.vehicles.flatMap((v) => v.frames.map((fr) => fr[2]));
    map.jumpTo({ pitch: 0, bearing: 0 });
    map.fitBounds(
      [
        [lons.reduce((a, b) => Math.min(a, b)), lats.reduce((a, b) => Math.min(a, b))],
        [lons.reduce((a, b) => Math.max(a, b)), lats.reduce((a, b) => Math.max(a, b))],
      ],
      { animate: false, padding: 20 },
    );

    const seekAndRender = (t: number): Rendered[] => {
      fireEvent.change(slider, { target: { value: String(t) } });
      layer.invalidate();
      layer.prerender?.(gl, {} as never);
      return renderedVehicles(layer, origin);
    };

    // Terrain off (default): every base height is 0 (14.11).
    // Bounded wait on the observable condition (the baseline chunk decoded and instances written);
    // the 1 s default is too short on a loaded CI runner.
    await waitFor(
      () => {
        expect(seekAndRender(1000).length).toBeGreaterThan(20);
      },
      { timeout: 30_000, interval: 250 },
    );
    expect(seekAndRender(1000).every((v) => v.heightMeters === 0)).toBe(true);

    // Terrain on.
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    await act(async () => {
      fireEvent.click(toggle);
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Terrain' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    await waitFor(
      () => {
        expect(map.getTerrain()).not.toBeNull();
        const vehicles = seekAndRender(1000);
        expect(vehicles.length).toBeGreaterThan(20);
        // The DEM tiles are loaded once the sampler returns real heights, not the fallback 0.
        expect(vehicles.every((v) => v.heightMeters !== 0)).toBe(true);
      },
      { timeout: 30_000, interval: 250 },
    );
    const exaggeration = map.getTerrain()?.exaggeration ?? 1;
    const onTerrain = seekAndRender(1000);
    let worstSurface = 0;
    let worstSynthetic = 0;
    for (const v of onTerrain) {
      const queried = map.queryTerrainElevation(v.lngLat as [number, number]);
      expect(queried).not.toBeNull();
      const expected = ((queried as number) / exaggeration) * TERRAIN_EXAGGERATION;
      worstSurface = Math.max(worstSurface, Math.abs(v.heightMeters - expected));
      worstSynthetic = Math.max(
        worstSynthetic,
        Math.abs(v.heightMeters - syntheticElevation(v.lngLat[0], v.lngLat[1])),
      );
    }
    expect(worstSurface).toBeLessThanOrEqual(0.5);
    // The fixture surface itself, to prove the heights are the DEM and not a constant.
    expect(worstSynthetic).toBeLessThanOrEqual(1.0);
    const heights = onTerrain.map((v) => v.heightMeters);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(5);
    // Evidence line for the G4 record.
    // eslint-disable-next-line no-console
    console.info(
      `terrain: ${String(onTerrain.length)} vehicles, max |height - queryTerrainElevation| ` +
        `${worstSurface.toFixed(4)} m, max |height - synthetic surface| ${worstSynthetic.toFixed(4)} m`,
    );

    // Toggle off returns every height to 0 (14.11).
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Terrain' }));
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Terrain' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    const off = seekAndRender(1000);
    expect(off.length).toBeGreaterThan(20);
    expect(off.every((v) => v.heightMeters === 0)).toBe(true);
  }, 120_000);
});
