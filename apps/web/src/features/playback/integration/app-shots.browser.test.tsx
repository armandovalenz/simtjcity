// Real-app screenshots of the ADR-014 models (task 52.4). Opt-in: runs only with
// `VITE_SIMTJ_APP_SHOTS=1`, because it writes PNG files outside the repository. It renders the real
// PlaybackView over the committed baseline replay fixture (no AWS, blank base map) in Chromium with
// WebGL2 and captures 1600 x 900 views to apps/web/test-results/app-shots/. The images are
// supporting material, not evidence: the assertions of the other browser tests are the evidence.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Map as MlMap } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { pedestrianStateAt, type PedestrianState } from '@simtj/playback';
import { installEventBus } from '../../../shared/events/use-bus';
// The real stylesheet: the Loading_Overlay is styled with Tailwind utilities, which the harness does not load.
import '../../../shared/theme/theme.css';
import { LAYER_IDS } from '../layers/layer-ids';
import type { PedestrianLayer } from '../layers/pedestrian-layer';
import type { VehicleLayer } from '../layers/vehicle-layer';
import { loadRealFixture, renderBrowserPlayback } from '../testing/browser-harness';
import { holdModelFetches } from '../testing/hold-model-fetches';

// Relative to this file and git-ignored (`test-results/`); Vite may not write outside the project, so
// the run copies the files to /tmp/simtj-models/app-shots/ afterwards.
const OUT = '../../../../test-results/app-shots';
const enabled =
  (import.meta.env as Record<string, string | undefined>)['VITE_SIMTJ_APP_SHOTS'] === '1';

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

function layerOf(map: MlMap, id: typeof LAYER_IDS.vehicles): VehicleLayer | null;
function layerOf(map: MlMap, id: typeof LAYER_IDS.pedestrians): PedestrianLayer | null;
function layerOf(map: MlMap, id: string): unknown {
  const layer = map.getLayer(id) as unknown as { implementation?: unknown } | undefined;
  return layer?.implementation ?? null;
}
const settle = async (map: MlMap, frames = 6): Promise<void> => {
  for (let i = 0; i < frames; i += 1) {
    await act(
      () =>
        new Promise<void>((resolve) => {
          map.once('idle', () => {
            resolve();
          });
          map.triggerRepaint();
        }),
    );
  }
};

describe.runIf(enabled)('app screenshots of the 3D models (supporting material)', () => {
  it('captures traffic at the entry pitch and a street-level view with people and a dog walker', async () => {
    await page.viewport(1600, 900);
    const f = await loadRealFixture();
    renderBrowserPlayback({ role: 'simtj-admin', fixture: f, withSidewalks: true });
    const slider = await screen.findByRole<HTMLInputElement>('slider', {}, { timeout: 30_000 });
    fireEvent.change(slider, { target: { value: '2600' } });
    const map = captured.maps.at(-1) as MlMap;
    await waitFor(
      () => {
        const vehicles = layerOf(map, LAYER_IDS.vehicles);
        expect(vehicles?.modelsState().status).toBe('ready');
      },
      { timeout: 60_000 },
    );
    const vehicles = layerOf(map, LAYER_IDS.vehicles) as VehicleLayer;
    // The harness renders without the app layout, so give the map the full 1600 x 900 frame and
    // capture only the map element.
    const container = map.getContainer();
    Object.assign(container.style, {
      position: 'fixed',
      inset: '0',
      width: '1600px',
      height: '900px',
      zIndex: '10',
    });
    map.resize();
    await settle(map, 2);
    const t = vehicles.drawStats();
    expect(t.mode).toBe('models');
    act(() => {
      map.jumpTo({ zoom: 18.3, pitch: 60, bearing: -20 });
    });
    await settle(map);
    await page.screenshot({ path: `${OUT}/a-traffic-entry-pitch.png`, element: container });

    const toggle = await screen.findByRole('button', { name: 'Ambient pedestrians (decorative)' });
    await waitFor(
      () => {
        expect((toggle as HTMLButtonElement).disabled).toBe(false);
      },
      { timeout: 30_000 },
    );
    fireEvent.click(toggle);
    await waitFor(
      () => {
        const layer = layerOf(map, LAYER_IDS.pedestrians);
        expect(layer?.modelsState().status).toBe('ready');
      },
      { timeout: 60_000 },
    );
    const pedestrians = layerOf(map, LAYER_IDS.pedestrians) as PedestrianLayer;
    const plan = pedestrians.plan();
    expect(plan).not.toBeNull();
    if (plan === null) return;
    const states: PedestrianState[] = [];
    pedestrianStateAt(plan, pedestrians.time(), false, states);
    const walker = plan.paths.findIndex((p) => p.appearance?.dogWalker === true);
    const target = states[walker >= 0 ? walker : 0] as PedestrianState;
    act(() => {
      map.jumpTo({
        center: [target.lon, target.lat],
        // Street level: close enough to read the figures (the map allows up to zoom 22).
        zoom: 21.4,
        pitch: 60,
        bearing: (target.headingDeg + 120) % 360,
      });
    });
    await settle(map, 8);
    expect(pedestrians.drawStats().people).toBeGreaterThan(0);
    await page.screenshot({
      path: `${OUT}/b-street-level-pedestrians-dog.png`,
      element: container,
    });
  }, 180_000);

  it('captures the Loading_Overlay mid-load, with the model downloads held part way, then the scene right after it closes', async () => {
    await page.viewport(1600, 900);
    const hold = holdModelFetches({ passFraction: 0.55 });
    try {
      const f = await loadRealFixture();
      renderBrowserPlayback({ role: 'simtj-admin', fixture: f });
      const dialog = await screen.findByRole('dialog', {}, { timeout: 30_000 });
      await waitFor(
        () => {
          const step = (id: string): Element | null => dialog.querySelector(`[data-step="${id}"]`);
          expect(step('replay')?.getAttribute('data-status')).toBe('done');
          expect(step('vehicles')?.getAttribute('data-status')).toBe('active');
          expect(step('vehicles')?.textContent).toMatch(/[1-9]\d*\.\d of \d+\.\d MB/);
        },
        { timeout: 60_000 },
      );
      const map = captured.maps.at(-1) as MlMap;
      // The whole replay frame: the dialog covers the map and the floating controls (PR #185).
      const region = dialog.closest('[data-testid="playback-frame"]') as HTMLElement;
      Object.assign(region.style, {
        position: 'fixed',
        inset: '0',
        width: '1600px',
        height: '900px',
        zIndex: '10',
      });
      map.resize();
      await settle(map, 2);
      await page.screenshot({ path: `${OUT}/c-loading-dialog.png`, element: region });
      // Right after it closes: the same frame with the floating panels, chips and player bar.
      hold.release();
      await waitFor(
        () => {
          expect(screen.queryByTestId('loading-overlay')).toBeNull();
        },
        { timeout: 60_000 },
      );
      // The busiest minute of the run, as in the other Loading_Overlay browser test.
      const slider = await screen.findByRole<HTMLInputElement>('slider');
      fireEvent.change(slider, { target: { value: '2560' } });
      const layer = layerOf(map, LAYER_IDS.vehicles) as VehicleLayer;
      await waitFor(
        async () => {
          await settle(map, 1);
          expect(layer.modelsState().status).toBe('ready');
          expect(layer.drawStats().mode).not.toBe('boxes');
          expect(layer.drawStats().instances).toBeGreaterThan(0);
        },
        { timeout: 60_000 },
      );
      expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
      await settle(map, 4);
      await page.screenshot({ path: `${OUT}/d-after-load.png`, element: region });
    } finally {
      hold.release();
      hold.restore();
    }
  }, 120_000);
});
