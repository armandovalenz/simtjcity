// Camera follow over the REAL SUMO baseline, with real MapLibre and real WebGL2 (task 43.4;
// Requirements 21.15, 22.3, 22.4). Starts a follow, plays and pauses the clock, and checks that the map
// center converges on a vehicle inside the Deadzone plus Look_Ahead bounds, and that the camera never
// changed the clock. Only the API and the presigned URLs are stubbed.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Map as MlMap } from 'maplibre-gl';
import { FOLLOW_DEADZONE_METERS, FOLLOW_LOOKAHEAD_MAX_METERS } from '@simtj/playback';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../../shared/events/use-bus';
import {
  loadRealFixture,
  offsetMeters,
  renderBrowserPlayback,
  type RawFrameChunk,
} from '../testing/browser-harness';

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

/** Position of every vehicle of the chunk at `t`, linear between its 1 s frames. */
function positionsAt(chunk: RawFrameChunk, t: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const v of chunk.vehicles) {
    const frames = v.frames;
    const i = frames.findIndex((f) => f[0] > t) - 1;
    const a = frames[i];
    const b = frames[i + 1];
    if (a === undefined || b === undefined) continue;
    const f = (t - a[0]) / (b[0] - a[0]);
    out.push([a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2])]);
  }
  return out;
}

const wait = (ms: number): Promise<void> =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

describe('Feature: 3d-playback, camera follow over the real baseline', () => {
  it('converges on a vehicle within the Deadzone and Look_Ahead bounds and leaves the clock alone (22.3, 22.4, 21.15)', async () => {
    const f = await loadRealFixture();
    renderBrowserPlayback({ role: 'simtj-admin', fixture: f });
    const slider = await screen.findByRole<HTMLInputElement>('slider', {}, { timeout: 30_000 });
    // The busiest minute of the real run (56 to 59 vehicles).
    fireEvent.change(slider, { target: { value: '2560' } });
    const follow = await screen.findByRole(
      'button',
      { name: 'Follow nearest vehicle' },
      { timeout: 30_000 },
    );
    // The style keeps loading while the scene adds its sources, which takes longer under the
    // parallel browser suite than the default 1 s.
    await waitFor(
      () => {
        expect((captured.maps.at(-1) as MlMap).isStyleLoaded()).toBe(true);
      },
      { timeout: 30_000 },
    );
    // The Loading_Overlay (Requirement 26) holds the clock until the replay data and the vehicle
    // models are ready; follow starts once it has closed, as a user would.
    await waitFor(
      () => {
        expect(screen.queryByTestId('loading-overlay')).toBeNull();
      },
      { timeout: 60_000 },
    );
    await waitFor(
      () => {
        fireEvent.click(follow);
        expect(screen.queryByRole('button', { name: 'Stop following' })).not.toBeNull();
      },
      { timeout: 30_000 },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await wait(1500);
    fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    // The loop keeps running while the follow converges; then it stops.
    await wait(2500);
    const map = captured.maps.at(-1) as MlMap;
    const time = Number(slider.value);
    expect(time).toBeGreaterThan(2560);
    const center: [number, number] = [map.getCenter().lng, map.getCenter().lat];
    const nearest = Math.min(
      ...positionsAt(f.chunk, time).map((p) => {
        const [e, n] = offsetMeters(center, p);
        return Math.max(Math.abs(e), Math.abs(n));
      }),
    );
    // Within Deadzone + Look_Ahead of the followed vehicle (plus the 4 Hz slider rounding of `time`).
    expect(nearest).toBeLessThanOrEqual(FOLLOW_DEADZONE_METERS + FOLLOW_LOOKAHEAD_MAX_METERS + 15);
    // The camera never moved the clock: paused, the time stays put while the camera worked.
    await wait(1000);
    expect(Number(slider.value)).toBe(time);
    expect(map.getPitch()).toBeCloseTo(55, 0);
  }, 90_000);
});
