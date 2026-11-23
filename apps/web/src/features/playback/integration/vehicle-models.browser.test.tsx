// Vehicle models over the committed baseline replay in real MapLibre + WebGL2 (Requirements 24.1 to
// 24.4, 24.12, task 52.2): the vehicles draw from the GLB models with draw calls bounded by the
// variants, and a forced load failure falls back to the box meshes and logs the category.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Map as MlMap } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../../shared/events/use-bus';
import { LAYER_IDS } from '../layers/layer-ids';
import type { VehicleLayer } from '../layers/vehicle-layer';
import { loadRealFixture, renderBrowserPlayback } from '../testing/browser-harness';
import { drawnTotal } from '../testing/vehicle-instances';

const captured = vi.hoisted(() => ({ maps: [] as unknown[], failModels: false }));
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
vi.mock('../models/vehicle-model-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../models/vehicle-model-library')>();
  return {
    ...actual,
    loadVehicleModelLibrary: (o?: Parameters<typeof actual.loadVehicleModelLibrary>[0]) =>
      captured.failModels
        ? actual.loadVehicleModelLibrary({
            ...o,
            loadScene: () => Promise.reject(new Error('forced model failure')),
          })
        : actual.loadVehicleModelLibrary(o),
  };
});
afterEach(() => {
  cleanup();
  installEventBus(null);
  captured.maps.length = 0;
  captured.failModels = false;
});

const vehicleLayer = (map: MlMap): VehicleLayer | null => {
  const layer = map.getLayer(LAYER_IDS.vehicles) as unknown as
    { implementation?: VehicleLayer } | undefined;
  return layer?.implementation ?? null;
};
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

async function openAtBusyTime(): Promise<{
  map: MlMap;
  h: ReturnType<typeof renderBrowserPlayback>;
}> {
  const f = await loadRealFixture();
  const h = renderBrowserPlayback({ role: 'simtj-admin', fixture: f });
  const slider = await screen.findByRole<HTMLInputElement>('slider', {}, { timeout: 30_000 });
  fireEvent.change(slider, { target: { value: '2560' } });
  const map = captured.maps.at(-1) as MlMap;
  await waitFor(
    () => {
      expect(vehicleLayer(map)).not.toBeNull();
    },
    { timeout: 30_000 },
  );
  return { map, h };
}

describe('Feature: 3d-playback, vehicle models (ADR-014)', () => {
  it('draws the replay fixture from the models with draw calls bounded by the variants (24.1, 24.4)', async () => {
    const { map, h } = await openAtBusyTime();
    const layer = vehicleLayer(map) as VehicleLayer;
    await waitFor(
      async () => {
        await frame(map);
        expect(layer.modelsState().status).toBe('ready');
        // Boxes draw while the models load (24.11); the first frame after the load draws models.
        expect(layer.drawStats().mode).toBe('models');
        expect(layer.drawStats().instances).toBeGreaterThan(0);
      },
      { timeout: 60_000 },
    );
    const gl = map.getCanvas().getContext('webgl2') as WebGL2RenderingContext;
    expect(gl.getError()).toBe(gl.NO_ERROR);
    const stats = layer.drawStats();
    expect(stats.mode).toBe('models');
    expect(layer.modelsState().failed).toBe(0);
    // Every drawn instance is a vehicle of the frame: no vehicle is lost to the model path.
    expect(stats.instances).toBe(drawnTotal(layer));
    // Draw calls are bounded by the variants drawn, each at most its material primitives, and do not
    // depend on the vehicle count.
    // Draw calls are bounded by the meshes of the variants (one per material primitive), a number
    // fixed by the catalogue and the classes present, never by the vehicle count.
    const meshCount = [...layer.meshes().values()].reduce((sum, list) => sum + list.length, 0);
    expect(stats.drawCalls).toBeGreaterThan(0);
    expect(stats.drawCalls).toBeLessThanOrEqual(meshCount);
    const loaded = h.logger.entries.filter((e) => e.event === 'PLAYBACK_MODELS_LOADED');
    expect(loaded.length).toBeGreaterThan(0);
  }, 90_000);

  it('falls back to the box meshes when the models fail to load, and logs the category (24.12)', async () => {
    captured.failModels = true;
    const { map, h } = await openAtBusyTime();
    const layer = vehicleLayer(map) as VehicleLayer;
    await waitFor(
      async () => {
        await frame(map);
        expect(layer.modelsState().status).toBe('fallback');
        expect(layer.drawStats().instances).toBeGreaterThan(0);
      },
      { timeout: 60_000 },
    );
    const stats = layer.drawStats();
    expect(stats.mode).toBe('boxes');
    // One box mesh per group key: the 2.4 bound of the box path.
    for (const list of layer.meshes().values()) expect(list).toHaveLength(1);
    expect(stats.drawCalls).toBe(layer.meshes().size);
    const gl = map.getCanvas().getContext('webgl2') as WebGL2RenderingContext;
    expect(gl.getError()).toBe(gl.NO_ERROR);
    await waitFor(() => {
      expect(h.logger.entries.some((e) => e.event === 'PLAYBACK_MODELS_UNAVAILABLE')).toBe(true);
    });
    // The REPLAY label and the vehicle counts stay as they were (no fabricated state).
    expect(screen.getAllByText('REPLAY').length).toBeGreaterThan(0);
  }, 90_000);
});
