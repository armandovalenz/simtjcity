// Loading_Overlay over the real replay fixture in real MapLibre + WebGL2 (Requirement 26; task 48.6):
// the dialog covers the map while the models load, byte progress is real, it disappears when the
// models finish and the vehicles render; a forced model failure closes it with the non-blocking
// message and the boxes; axe finds no serious or critical violation mid-load, in both locales.
import axe from 'axe-core';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Map as MlMap } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../../shared/events/use-bus';
import type { Locale } from '../../../shared/i18n/locale';
import '../../../shared/theme/theme.css';
import { LAYER_IDS } from '../layers/layer-ids';
import type { VehicleLayer } from '../layers/vehicle-layer';
import { holdModelFetches, type ModelFetchHold } from '../testing/hold-model-fetches';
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

let hold: ModelFetchHold | null = null;
afterEach(() => {
  hold?.release();
  hold?.restore();
  hold = null;
  cleanup();
  installEventBus(null);
  captured.maps.length = 0;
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

const dialogName = (locale: Locale): string =>
  locale === 'en-US' ? 'Loading the 3D replay' : 'Cargando la repetición en 3D';

/** Opens the replay and waits until the dialog shows the vehicles step mid-download. */
async function openMidLoad(locale: Locale = 'en-US'): Promise<{ dialog: HTMLElement; map: MlMap }> {
  const f = await loadRealFixture();
  renderBrowserPlayback({ role: 'simtj-admin', fixture: f, locale });
  const dialog = await screen.findByRole(
    'dialog',
    { name: dialogName(locale) },
    { timeout: 30_000 },
  );
  await waitFor(
    () => {
      expect(dialog.querySelector('[data-step="replay"]')?.getAttribute('data-status')).toBe(
        'done',
      );
      const vehicles = dialog.querySelector('[data-step="vehicles"]');
      expect(vehicles?.getAttribute('data-status')).toBe('active');
      // Real bytes have arrived: "x.x of y.y MB" with x above zero.
      expect(vehicles?.textContent).toMatch(
        /[1-9]\d*\.\d (of|de) \d+\.\d MB|0\.[1-9] (of|de) \d+\.\d MB/,
      );
    },
    { timeout: 60_000 },
  );
  return { dialog, map: captured.maps.at(-1) as MlMap };
}

describe('Feature: 3d-playback, Loading_Overlay (Requirement 26)', () => {
  it('covers the map mid-load with real byte progress, then uncovers it and the vehicles render (26.1, 26.2)', async () => {
    hold = holdModelFetches({ passFraction: 0.4 });
    const { dialog, map } = await openMidLoad();
    // The dialog is inside the replay frame (above the map), not modal, and the frame is busy.
    const region = dialog.closest('[data-testid="playback-frame"]') as HTMLElement;
    expect(region.contains(map.getContainer())).toBe(true);
    expect(dialog.getAttribute('aria-modal')).toBe('false');
    expect(region.getAttribute('aria-busy')).toBe('true');
    const bar = screen.getByRole('progressbar');
    const now = Number(bar.getAttribute('aria-valuenow'));
    expect(now).toBeGreaterThan(0);
    expect(now).toBeLessThan(100);
    // Replay data is done (the fixture chunk decoded); the vehicles are still downloading.
    expect(dialog.querySelector('[data-step="replay"]')?.getAttribute('data-status')).toBe('done');
    expect(vehicleLayer(map)?.modelsState().status).toBe('loading');
    // The scene is covered, not only dimmed: the scrim fills the map container.
    expect(dialog.parentElement?.getAttribute('data-testid')).toBe('loading-overlay');
    const overlay = dialog.parentElement as HTMLElement;
    const box = overlay.getBoundingClientRect();
    const mapBox = region.getBoundingClientRect();
    // Inside the 1 px border of the region on every side.
    expect(Math.abs(box.width - mapBox.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(box.height - mapBox.height)).toBeLessThanOrEqual(2);
    // LIVE / REPLAY stays visible above the scrim (product.md): the chip row is what is drawn on top.
    const chips = screen.getByTestId('status-chips');
    expect(chips.textContent).toMatch(/REPLAY/);
    const c = (chips.firstElementChild as HTMLElement).getBoundingClientRect();
    chips.style.pointerEvents = 'auto';
    const top = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
    chips.style.pointerEvents = '';
    expect(chips.contains(top)).toBe(true);
    // The progress never shows 100% while the models are held.
    expect(Number(screen.getByRole('progressbar').getAttribute('aria-valuenow'))).toBeLessThan(100);

    hold.release();
    await waitFor(
      () => {
        expect(screen.queryByRole('dialog')).toBeNull();
      },
      { timeout: 60_000 },
    );
    expect(region.getAttribute('aria-busy')).toBe('false');
    const slider = await screen.findByRole<HTMLInputElement>('slider');
    fireEvent.change(slider, { target: { value: '2560' } });
    const layer = vehicleLayer(map) as VehicleLayer;
    await waitFor(
      async () => {
        await frame(map);
        expect(layer.modelsState().status).toBe('ready');
        expect(layer.drawStats().mode).toBe('models');
        expect(layer.drawStats().instances).toBeGreaterThan(0);
      },
      { timeout: 60_000 },
    );
  }, 150_000);

  it('closes on a forced model failure, shows the non-blocking message and keeps drawing boxes (26.7)', async () => {
    hold = holdModelFetches({ fail: true });
    const f = await loadRealFixture();
    renderBrowserPlayback({ role: 'simtj-admin', fixture: f });
    const slider = await screen.findByRole<HTMLInputElement>('slider', {}, { timeout: 30_000 });
    fireEvent.change(slider, { target: { value: '2560' } });
    const map = captured.maps.at(-1) as MlMap;
    // One Snackbar line (silent: the gate already announced it through the Live_Region).
    const note = await screen.findByText(
      '3D models could not be loaded. Showing simple shapes.',
      {},
      { timeout: 60_000 },
    );
    expect(note.closest('[role="status"]')).not.toBeNull();
    // The failed models no longer hold the dialog; it closes once the replay data is decoded too.
    await waitFor(
      () => {
        expect(screen.queryByRole('dialog')).toBeNull();
      },
      { timeout: 60_000 },
    );
    const layer = vehicleLayer(map) as VehicleLayer;
    await waitFor(
      async () => {
        await frame(map);
        expect(layer.drawStats().mode).toBe('boxes');
        expect(layer.drawStats().instances).toBeGreaterThan(0);
      },
      { timeout: 60_000 },
    );
  }, 150_000);

  it.each<Locale>(['en-US', 'es-MX'])(
    'has no serious or critical axe violations mid-load, %s (26.9)',
    async (locale) => {
      hold = holdModelFetches({ passFraction: 0.4 });
      const { dialog } = await openMidLoad(locale);
      const results = await axe.run(dialog.parentElement as HTMLElement, {
        rules: { 'color-contrast': { enabled: true } },
      });
      const bad = results.violations.filter(
        (v) => v.impact === 'serious' || v.impact === 'critical',
      );
      expect(
        bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
      ).toEqual([]);
    },
    120_000,
  );
});
