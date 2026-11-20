// Ambient pedestrians beside the Vehicle_Layer over the REAL baseline, with real MapLibre and real
// WebGL2 (task 32.4; Requirements 18.1, 18.8, 18.21, R-14): two Three.js renderers on one context draw
// without a GL error, the vehicle instance matrices are unchanged by the pedestrians, and the renderer
// memory returns to its pre-mount values after two replays.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Map as MlMap } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../../shared/events/use-bus';
import { LAYER_IDS } from '../layers/layer-ids';
import type { PedestrianLayer } from '../layers/pedestrian-layer';
import type { VehicleLayer } from '../layers/vehicle-layer';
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
afterEach(() => {
  cleanup();
  installEventBus(null);
  captured.maps.length = 0;
});

function implementation(map: MlMap, id: typeof LAYER_IDS.vehicles): VehicleLayer | null;
function implementation(map: MlMap, id: typeof LAYER_IDS.pedestrians): PedestrianLayer | null;
function implementation(map: MlMap, id: string): unknown {
  const layer = map.getLayer(id) as unknown as { implementation?: unknown } | undefined;
  return layer?.implementation ?? null;
}
const frame = (map: MlMap): Promise<void> =>
  act(
    () =>
      new Promise<void>((resolve) => {
        map.once('render', () => {
          resolve();
        });
        map.triggerRepaint();
      }),
  );
const vehicleMatrices = (layer: VehicleLayer): number[] => {
  const out: number[] = [];
  for (const mesh of layer.meshes().values()) {
    out.push(...Array.from(mesh.instanceMatrix.array.slice(0, mesh.count * 16)));
  }
  return out;
};

describe('Feature: 3d-playback, ambient pedestrians with the vehicles', () => {
  it('draws both layers without a GL error and leaves the vehicle matrices unchanged (18.1, 18.8, R-14)', async () => {
    const f = await loadRealFixture();
    renderBrowserPlayback({ role: 'simtj-admin', fixture: f });
    const slider = await screen.findByRole<HTMLInputElement>('slider', {}, { timeout: 30_000 });
    fireEvent.change(slider, { target: { value: '2560' } });
    const toggle = await screen.findByRole('button', { name: 'Ambient pedestrians (decorative)' });
    await waitFor(
      () => {
        expect((toggle as HTMLButtonElement).disabled).toBe(false);
      },
      { timeout: 30_000 },
    );
    const map = captured.maps.at(-1) as MlMap;
    await waitFor(() => {
      expect(implementation(map, LAYER_IDS.vehicles)).not.toBeNull();
    });
    await waitFor(
      async () => {
        await frame(map);
        const vehicles = implementation(map, LAYER_IDS.vehicles) as VehicleLayer;
        expect(vehicleMatrices(vehicles).length).toBeGreaterThan(0);
      },
      { timeout: 30_000 },
    );
    const vehicles = implementation(map, LAYER_IDS.vehicles) as VehicleLayer;
    const without = vehicleMatrices(vehicles);

    // Zoom in so the figures are not faded out, then turn them on.
    act(() => {
      map.jumpTo({ zoom: 17 });
    });
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(implementation(map, LAYER_IDS.pedestrians)).not.toBeNull();
    });
    await frame(map);
    await frame(map);
    const gl = map.getCanvas().getContext('webgl2') as WebGL2RenderingContext;
    expect(gl.getError()).toBe(gl.NO_ERROR);
    const pedestrians = implementation(map, LAYER_IDS.pedestrians) as PedestrianLayer;
    const meshes = pedestrians.meshes();
    expect(meshes?.body.count).toBeGreaterThan(0);
    // The label over the map and the Scene_Summary line both carry the text (18.9).
    expect(screen.getAllByText('Ambient pedestrians, not simulated').length).toBeGreaterThanOrEqual(
      2,
    );
    // The pedestrians read no traffic: the vehicles are drawn exactly as before.
    expect(vehicleMatrices(vehicles)).toEqual(without);
  }, 90_000);

  it('returns renderer memory to its pre-mount values after two replays (18.21)', async () => {
    const f = await loadRealFixture();
    renderBrowserPlayback({ role: 'simtj-admin', fixture: f });
    await screen.findByRole('slider', {}, { timeout: 30_000 });
    const toggle = await screen.findByRole('button', { name: 'Ambient pedestrians (decorative)' });
    await waitFor(
      () => {
        expect((toggle as HTMLButtonElement).disabled).toBe(false);
      },
      { timeout: 30_000 },
    );
    const map = captured.maps.at(-1) as MlMap;
    act(() => {
      map.jumpTo({ zoom: 17 });
    });
    for (let replay = 0; replay < 2; replay += 1) {
      fireEvent.click(toggle);
      await waitFor(() => {
        expect(implementation(map, LAYER_IDS.pedestrians)).not.toBeNull();
      });
      await frame(map);
      const layer = implementation(map, LAYER_IDS.pedestrians) as PedestrianLayer;
      const renderer = layer.renderer();
      expect(renderer?.info.memory.geometries).toBe(3);
      fireEvent.click(toggle);
      await waitFor(() => {
        expect(implementation(map, LAYER_IDS.pedestrians)).toBeNull();
      });
      expect(renderer?.info.memory.geometries).toBe(0);
      expect(renderer?.info.memory.textures).toBe(0);
    }
  }, 90_000);
});
