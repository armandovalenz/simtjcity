// Ambient pedestrians beside the Vehicle_Layer over the REAL baseline, with real MapLibre and real
// WebGL2 (task 43.4; Requirements 23.1, 23.8, 23.21, R-14): two Three.js renderers on one context draw
// without a GL error, the vehicle instance matrices are unchanged by the pedestrians, and the renderer
// memory returns to its pre-mount values after two replays.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Map as MlMap } from 'maplibre-gl';
import { Matrix4, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../../shared/events/use-bus';
import enUS from '../../../shared/i18n/en-US.json';
import { LAYER_IDS } from '../layers/layer-ids';
import type { PedestrianLayer } from '../layers/pedestrian-layer';
import type { VehicleLayer } from '../layers/vehicle-layer';
import { loadRealFixture, renderBrowserPlayback } from '../testing/browser-harness';
import { drawnMatrices } from '../testing/vehicle-instances';

// Read from the shared catalog so the test follows copy changes.
const PEDESTRIAN_LABEL = (enUS.playback as Record<string, string>)['pedestrians.label'] as string;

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
/** Draws frames until the people models have loaded and figures are drawn (the load is async). */
const untilFiguresDrawn = async (layer: PedestrianLayer, map: MlMap): Promise<void> => {
  for (let n = 0; n < 200 && layer.drawStats().people === 0; n += 1) {
    await frame(map);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};
const vehicleMatrices = (layer: VehicleLayer): number[] => {
  const out: number[] = [];
  for (const key of layer.meshes().keys()) {
    for (const m of drawnMatrices(layer, key)) out.push(...m);
  }
  return out;
};

describe('Feature: 3d-playback, ambient pedestrians with the vehicles', () => {
  it('draws both layers without a GL error and leaves the vehicle matrices unchanged (23.1, 23.8, R-14)', async () => {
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

    // They are on by default once the roads are in; zoom in so the figures are not faded out.
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    act(() => {
      map.jumpTo({ zoom: 17 });
    });
    await waitFor(() => {
      expect(implementation(map, LAYER_IDS.pedestrians)).not.toBeNull();
    });
    const pedestrians = implementation(map, LAYER_IDS.pedestrians) as PedestrianLayer;
    await untilFiguresDrawn(pedestrians, map);
    const gl = map.getCanvas().getContext('webgl2') as WebGL2RenderingContext;
    expect(gl.getError()).toBe(gl.NO_ERROR);
    expect(pedestrians.modelsState().status).toBe('ready');
    expect(pedestrians.drawStats().mode).toBe('models');
    expect(pedestrians.drawStats().people).toBeGreaterThan(0);
    // The label over the map and the Scene_Summary line both carry the text (23.9).
    expect(screen.getAllByText(PEDESTRIAN_LABEL).length).toBeGreaterThanOrEqual(2);
    // The pedestrians read no traffic: the vehicles are drawn exactly as before.
    expect(vehicleMatrices(vehicles)).toEqual(without);
  }, 90_000);

  it('returns renderer memory to its pre-mount values after two replays (23.21)', async () => {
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
    // The toggle can enable before the map is ready. Zoom only once the scene is mounted: on ready,
    // SceneLayers applies the entry camera (1.1), which would undo an earlier zoom and leave the
    // figures faded out at the entry zoom (23.26).
    await waitFor(
      () => {
        expect(implementation(map, LAYER_IDS.vehicles)).not.toBeNull();
      },
      { timeout: 30_000 },
    );
    act(() => {
      map.jumpTo({ zoom: 17 });
    });
    for (let replay = 0; replay < 2; replay += 1) {
      // The first pass starts with the default (on); later passes turn them on again.
      if (replay > 0) fireEvent.click(toggle);
      await waitFor(() => {
        expect(implementation(map, LAYER_IDS.pedestrians)).not.toBeNull();
      });
      const layer = implementation(map, LAYER_IDS.pedestrians) as PedestrianLayer;
      // The layer mounts after the sidewalks request settles and loads its models, so the first
      // draw can come later: draw until figures exist instead of assuming one frame is enough.
      await untilFiguresDrawn(layer, map);
      const renderer = layer.renderer();
      expect(renderer?.info.memory.geometries).toBeGreaterThan(0);
      expect(renderer?.info.memory.textures).toBeGreaterThan(0);
      fireEvent.click(toggle);
      await waitFor(() => {
        expect(implementation(map, LAYER_IDS.pedestrians)).toBeNull();
      });
      expect(renderer?.info.memory.geometries).toBe(0);
      expect(renderer?.info.memory.textures).toBe(0);
    }
  }, 90_000);
  // Sidewalk geometry (P-1; Requirements 23.5, 23.28, 23.29): the same two-renderer scene with the
  // committed reference sidewalks, and with a revision that has none.
  it.each([
    [true, 'Sidewalk positions are approximate.'],
    [false, 'No sidewalk data for this network revision.'],
  ] as const)(
    'sidewalks served: %s, the layer mounts and the note says "%s" (23.5, 23.28, 23.29)',
    async (withSidewalks, note) => {
      const f = await loadRealFixture();
      const h = renderBrowserPlayback({ role: 'simtj-admin', fixture: f, withSidewalks });
      await screen.findByRole('slider', {}, { timeout: 30_000 });
      const toggle = await screen.findByRole('button', {
        name: 'Ambient pedestrians (decorative)',
      });
      await waitFor(
        () => {
          expect((toggle as HTMLButtonElement).disabled).toBe(false);
        },
        { timeout: 30_000 },
      );
      const map = captured.maps.at(-1) as MlMap;
      // The toggle can enable before the map is ready. On ready, SceneLayers applies the entry camera
      // (1.1), which would undo an earlier zoom and leave the figures faded out (23.26). The vehicle
      // layer exists only after that effect, so zoom once it is mounted.
      await waitFor(
        () => {
          expect(implementation(map, LAYER_IDS.vehicles)).not.toBeNull();
        },
        { timeout: 30_000 },
      );
      act(() => {
        map.jumpTo({ zoom: 17 });
      });
      expect(map.getZoom()).toBe(17);
      expect(toggle.getAttribute('aria-pressed')).toBe('true');
      await waitFor(
        () => {
          expect(implementation(map, LAYER_IDS.pedestrians)).not.toBeNull();
        },
        { timeout: 30_000 },
      );
      expect(h.calls.filter((c) => c.url.includes('/artifacts/sidewalks'))).toHaveLength(1);
      expect(screen.getByTestId('pedestrian-note').textContent).toContain(note);
      expect(screen.getByTestId('pedestrian-summary-note').textContent).toContain(note);
      expect(screen.getAllByText(PEDESTRIAN_LABEL).length).toBeGreaterThan(0);
      const mounted = implementation(map, LAYER_IDS.pedestrians) as PedestrianLayer;
      await untilFiguresDrawn(mounted, map);
      const gl = map.getCanvas().getContext('webgl2') as WebGL2RenderingContext;
      expect(gl.getError()).toBe(gl.NO_ERROR);
      // At zoom 17 the figures have opacity > 0, so at least one instance must project inside the
      // viewport through the camera the layer really uses (a wrong projection matrix collapses them).
      if (withSidewalks) {
        const layer = implementation(map, LAYER_IDS.pedestrians) as PedestrianLayer;
        const renderer = layer.renderer() as NonNullable<ReturnType<PedestrianLayer['renderer']>>;
        const original = renderer.render.bind(renderer);
        let projection: Matrix4 | null = null;
        renderer.render = (scene, camera) => {
          projection = camera.projectionMatrix.clone();
          original(scene, camera);
        };
        await frame(map);
        await frame(map);
        renderer.render = original;
        expect(layer.opacity()).toBeGreaterThan(0);
        expect(projection).not.toBeNull();
        const m = new Matrix4();
        const p = new Vector3();
        let inside = 0;
        const drawn = layer.personMatrices();
        expect(drawn.length).toBeGreaterThan(0);
        for (const elements of drawn) {
          m.fromArray(elements);
          p.setFromMatrixPosition(m).applyMatrix4(projection as unknown as Matrix4);
          if (Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && p.z >= -1 && p.z <= 1) inside += 1;
        }
        expect(inside).toBeGreaterThan(0);
      }
      expect(h.logger.entries.some((e) => e.event === 'PLAYBACK_SIDEWALKS_UNAVAILABLE')).toBe(
        !withSidewalks,
      );
    },
    90_000,
  );
});
