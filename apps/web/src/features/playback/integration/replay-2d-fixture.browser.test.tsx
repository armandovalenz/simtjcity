// Replay 2D over the REAL SUMO baseline (task 32.2, requirements 4.4, 7.8, 16.4, 16.6, 18.3, 18.4).
// services/simulation/fixtures/outputs/baseline-real is one real SUMO run over the committed Zona Río
// fixture (synthetic demand, SIMULATED). Real MapLibre and WebGL2 (software rendering), the real chunk
// Worker. Only the API and the presigned chunk URL are stubbed.
// LABELED: the base map is a blank style, not the editor network, so this does not check the layer
// order over `SumoNetworkView`; that belongs to the composed page (tasks 33.3 and 35.1).
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import type { Map as MlMap } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MapProvider } from '../../../shared';
import { installEventBus } from '../../../shared/events/use-bus';
import { Replay2DLayer } from '../layers2d/Replay2DLayer';
import { ReplayDisclosure } from '../layers2d/ReplayDisclosure';
import { LAYER_IDS_2D } from '../layers2d/layer-ids-2d';
import { ReplayControls } from '../replay/ReplayControls';
import { ReplaySessionProvider, useReplaySessionInternal } from '../replay/ReplaySessionProvider';
import { loadRealFixture, renderBrowserPlayback, REAL_RUN_ID } from '../testing/browser-harness';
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
type Clock = ReturnType<typeof useReplaySessionInternal>['clock'];
const probe: { clock: Clock } = { clock: null };
function ClockProbe(): null {
  probe.clock = useReplaySessionInternal().clock;
  return null;
}
afterEach(() => {
  cleanup();
  installEventBus(null);
  captured.maps.length = 0;
  probe.clock = null;
});
interface Feature {
  properties: { vehicleId: string; iconClass: string; headingDeg: number };
  geometry: { coordinates: [number, number] };
}
async function features(): Promise<Feature[]> {
  const map = captured.maps.at(-1) as MlMap | undefined;
  const source = map?.getSource(LAYER_IDS_2D.source) as
    { getData(): Promise<{ features: Feature[] }> } | undefined;
  return (await source?.getData())?.features ?? [];
}
const clock = (): NonNullable<Clock> => {
  if (probe.clock === null) throw new Error('the Replay_Session clock is not ready');
  return probe.clock;
};
describe('Feature: 3d-playback, Replay 2D over the real SUMO baseline', () => {
  it('draws the decoded positions, labels REPLAY, and loops or pauses at the end (4.4, 7.8, 16.4, 16.6, 18.3, 18.4)', async () => {
    const f = await loadRealFixture();
    expect(String(f.manifest['sumoVersion'])).not.toContain('fake');
    const h = renderBrowserPlayback({
      role: 'simtj-admin',
      fixture: f,
      view: (p) => (
        <ReplaySessionProvider
          projectId={p.projectId}
          runId={REAL_RUN_ID}
          role={p.role}
          deps={p.deps}
        >
          <ClockProbe />
          <div className="h-[480px] w-full">
            <MapProvider>
              <Replay2DLayer />
            </MapProvider>
          </div>
          <ReplayDisclosure />
          <ReplayControls />
        </ReplaySessionProvider>
      ),
    });
    await screen.findByRole('slider', { name: 'Simulation time' }, { timeout: 30_000 });
    expect(h.bus.get('labels.dataMode').playback).toBe('REPLAY');
    expect(
      screen.getByText('Simulated vehicles over synthetic demand, not observed traffic.'),
    ).toBeTruthy();
    const active = (t: number): number =>
      f.chunk.vehicles.filter((v) => {
        const first = (v.frames[0] as number[])[0] as number;
        const last = (v.frames.at(-1) as number[])[0] as number;
        return first <= t && t <= last;
      }).length;
    // First frames: each starting vehicle is drawn at its decoded first-frame position (16.6).
    const starts = [...new Set(f.chunk.vehicles.map((v) => (v.frames[0] as number[])[0] as number))]
      .sort((a, b) => a - b)
      .slice(0, 3);
    for (const t0 of starts) {
      await act(async () => {
        clock().seek(t0);
        await Promise.resolve();
      });
      await waitFor(
        async () => {
          const drawn = await features();
          expect(drawn.length).toBe(active(t0));
        },
        { timeout: 30_000, interval: 200 },
      );
      const drawn = await features();
      for (const v of f.chunk.vehicles.filter((x) => (x.frames[0] as number[])[0] === t0)) {
        const frame = v.frames[0] as number[];
        const feature = drawn.find((d) => d.properties.vehicleId === v.vehicleId);
        expect(feature, `${v.vehicleId} at ${String(t0)} s`).toBeDefined();
        // GeoJSON keeps float64; tile encoding is not involved for `getData()`.
        expect(feature?.geometry.coordinates[0]).toBeCloseTo(frame[1] as number, 6);
        expect(feature?.geometry.coordinates[1]).toBeCloseTo(frame[2] as number, 6);
        expect(feature?.properties.headingDeg).toBeCloseTo(frame[4] as number, 3);
      }
    }
    // The count follows the data at several clock times, not frame time (16.4).
    for (const t of [100, 600, 1800]) {
      await act(async () => {
        clock().seek(t);
        await Promise.resolve();
      });
      await waitFor(
        async () => {
          expect((await features()).length).toBe(active(t));
        },
        {
          timeout: 30_000,
          interval: 200,
        },
      );
    }
    // Loop on: playing past the end wraps to the carried time and keeps playing (18.3).
    const duration = clock().snapshot().durationSeconds;
    await act(async () => {
      clock().seek(duration - 0.5);
      clock().setLoop(true);
      clock().play();
      clock().advance(1);
      await Promise.resolve();
    });
    const wrapped = clock().snapshot();
    expect(wrapped.playIntent).toBe(true);
    expect(wrapped.timeSeconds).toBeCloseTo(0.5, 1);
    // Loop off: the same step pauses at the end (4.4, 18.4).
    await act(async () => {
      clock().setLoop(false);
      clock().seek(duration - 0.5);
      clock().play();
      clock().advance(1);
      await Promise.resolve();
    });
    const ended = clock().snapshot();
    expect(ended.timeSeconds).toBeCloseTo(duration, 1);
    expect(ended.playIntent).toBe(false);
  }, 180_000);
});
