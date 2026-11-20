// Replay integration over the REAL SUMO baseline (task 23.1, requirements 3.5, 7.1, 7.2, 7.4, 7.7,
// 8.4, 8.6): services/simulation/fixtures/outputs/baseline-real is one real SUMO 1.28.0 run over the
// committed Zona Río fixture (synthetic demand, SIMULATED). Real MapLibre, real WebGL2 (software
// rendering), the real chunk Worker with SHA-256 verification and DecompressionStream. Only the API
// and the presigned chunk URL are stubbed.
//
// Alignment (3.5): the chunk carries no lane id per vehicle, so the FCD lane of each first frame is
// DERIVED (testing/fixtures/baseline-real-lanes/README.md). The rendered position is checked against
// that lane's centerline AND against the raw frame, in metres.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { groupKeyFor, VEHICLE_MESH_SPECS } from '@simtj/playback';
import type { Map as MlMap } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VehicleLayer } from '../layers/vehicle-layer';
import { createPlacement, localToLngLat, type LngLat } from '../layers/placement';
import {
  distanceToPolylineMeters,
  loadRealFixture,
  offsetMeters,
  renderBrowserPlayback,
} from '../testing/browser-harness';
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

afterEach(() => {
  cleanup();
  installEventBus(null);
  captured.maps.length = 0;
  captured.layers.length = 0;
});

const lastLayer = (): { layer: VehicleLayer; origin: readonly [number, number] } => {
  const entry = captured.layers.at(-1);
  if (entry === undefined) throw new Error('the Vehicle_Layer was not created');
  return entry as { layer: VehicleLayer; origin: readonly [number, number] };
};

/** Rendered instances as lon/lat per group key, read from the instance matrices (origin metres). */
function renderedPositions(
  layer: VehicleLayer,
  origin: readonly [number, number],
): Map<string, LngLat[]> {
  const placement = createPlacement([origin[0], origin[1]]);
  const out = new Map<string, LngLat[]>();
  for (const [key, mesh] of layer.meshes()) {
    const list: LngLat[] = [];
    for (let k = 0; k < mesh.count; k += 1) {
      const m = mesh.instanceMatrix.array;
      list.push(localToLngLat(placement, [m[k * 16 + 12] as number, m[k * 16 + 13] as number]));
    }
    out.set(key, list);
  }
  return out;
}

describe('Feature: 3d-playback, replay over the real SUMO baseline', () => {
  it('replays the real run with REPLAY, aligned to the lane centerlines, then shows LIVE dots (3.5, 7.1, 7.2, 7.4, 7.7, 8.4, 8.6)', async () => {
    const f = await loadRealFixture();
    expect(String(f.manifest['sumoVersion'])).not.toContain('fake');
    const h = renderBrowserPlayback({ role: 'simtj-admin', fixture: f });

    // The chunk passes checksum and decode, the label reads REPLAY, vehicles render.
    const slider = await screen.findByRole(
      'slider',
      { name: 'Simulation time' },
      { timeout: 30_000 },
    );
    await waitFor(
      () => {
        expect(captured.layers.length).toBeGreaterThan(0);
        const { layer } = lastLayer();
        fireEvent.change(slider, { target: { value: '100' } });
        layer.prerender?.(layer.renderer()?.getContext() as WebGL2RenderingContext, {} as never);
        const total = [...layer.meshes().values()].reduce((a, m) => a + m.count, 0);
        expect(total).toBeGreaterThan(0);
      },
      { timeout: 30_000, interval: 200 },
    );
    expect(h.bus.get('labels.dataMode').playback).toBe('REPLAY');
    expect(h.bus.get('labels.simulated')).toEqual(['playback']);
    expect(
      screen.getByText('Simulated vehicles over synthetic demand, not observed traffic.'),
    ).toBeTruthy();
    expect(h.logger.entries.some((e) => JSON.stringify(e).includes('CHECKSUM_MISMATCH'))).toBe(
      false,
    );

    // Alignment at every vehicle's first frame (3.5).
    const { layer, origin } = lastLayer();
    const gl = layer.renderer()?.getContext() as WebGL2RenderingContext;
    const laneOf = new Map(f.lanes.vehicles.map((v) => [v.vehicleId, v.laneId]));
    const byFirstTime = new Map<number, typeof f.chunk.vehicles>();
    for (const v of f.chunk.vehicles) {
      const t0 = (v.frames[0] as number[])[0] as number;
      byFirstTime.set(t0, [...(byFirstTime.get(t0) ?? []), v]);
    }
    expect(f.chunk.vehicles).toHaveLength(300);
    let checked = 0;
    let maxFrameOffset = 0;
    let maxLaneDistance = 0;
    for (const [t0, starting] of [...byFirstTime].sort((a, b) => a[0] - b[0])) {
      fireEvent.change(slider, { target: { value: String(t0) } });
      layer.prerender?.(gl, {} as never);
      const rendered = renderedPositions(layer, origin);
      const active = f.chunk.vehicles.filter((v) => {
        const first = (v.frames[0] as number[])[0] as number;
        const last = (v.frames.at(-1) as number[])[0] as number;
        return first <= t0 && t0 <= last;
      });
      const renderedCount = [...rendered.values()].reduce((a, l) => a + l.length, 0);
      expect(renderedCount, `instances at t=${String(t0)}`).toBe(active.length);
      for (const v of starting) {
        const frame = v.frames[0] as number[];
        const raw: LngLat = [frame[1] as number, frame[2] as number];
        const candidates = rendered.get(groupKeyFor(v.vehicleType)) ?? [];
        // Front-bumper reference (3d-sumo-scene 11.3): the frame is the FRONT of the vehicle, so the
        // mesh centre sits length / 2 behind it along the heading.
        const headingRad = (((frame[4] as number) % 360) * Math.PI) / 180;
        const half = VEHICLE_MESH_SPECS[groupKeyFor(v.vehicleType)].lengthMeters / 2;
        const expected: [number, number] = [
          -Math.sin(headingRad) * half,
          -Math.cos(headingRad) * half,
        ];
        let best: LngLat | null = null;
        let bestOffset = Number.POSITIVE_INFINITY;
        for (const c of candidates) {
          const [dx, dy] = offsetMeters(raw, c);
          const d = Math.hypot(dx - expected[0], dy - expected[1]);
          if (d < bestOffset) {
            bestOffset = d;
            best = c;
          }
        }
        expect(best, `${v.vehicleId} rendered at its first frame`).not.toBeNull();
        // Float32 instance matrices in origin metres: a centimetre at most from the expected centre.
        expect(bestOffset, `${v.vehicleId} offset from its expected centre`).toBeLessThan(0.05);
        const laneId = laneOf.get(v.vehicleId) ?? '';
        const lane = f.lanes.lanes[laneId];
        expect(lane, `lane of ${v.vehicleId}`).toBeDefined();
        // The lane check is on the front-bumper reference point (the raw frame): the body extends
        // backwards, so at a lane's first point the mesh centre lies on the previous lane.
        const distance = distanceToPolylineMeters(raw, lane ?? []);
        expect(distance, `${v.vehicleId} from lane ${laneId}`).toBeLessThanOrEqual(2.0);
        maxFrameOffset = Math.max(maxFrameOffset, bestOffset);
        maxLaneDistance = Math.max(maxLaneDistance, distance);
        checked += 1;
      }
    }
    expect(checked).toBe(300);
    // Recorded for the G4 evidence (swiftshader, Chromium headless).
    // Evidence line for the G4 record.
    // eslint-disable-next-line no-console
    console.info(
      `alignment: ${String(checked)} vehicles, max offset from the front-bumper centre ${maxFrameOffset.toFixed(4)} m, ` +
        `max front-bumper distance to lane centerline ${maxLaneDistance.toFixed(4)} m`,
    );
    cleanup();
    installEventBus(null);

    // LIVE: the same run as RUNNING, telemetry samples from the fixture on a stubbed bus (7.2, 7.4).
    captured.layers.length = 0;
    captured.maps.length = 0;
    const live = renderBrowserPlayback({
      role: 'simtj-admin',
      fixture: f,
      run: { status: 'RUNNING', resultManifestS3Key: undefined, runFingerprint: undefined },
    });
    const sampleTime = 600;
    const vehicles = f.chunk.vehicles
      .map((v) => v.frames.find((fr) => fr[0] === sampleTime))
      .map((fr, i) =>
        fr === undefined
          ? null
          : {
              vehicleId: (f.chunk.vehicles[i] as { vehicleId: string }).vehicleId,
              position: [fr[1], fr[2]],
              speedMps: fr[3],
              headingDeg: fr[4],
            },
      )
      .filter((v) => v !== null)
      .slice(0, 40);
    expect(vehicles.length).toBeGreaterThan(0);
    await screen.findByText('Waiting for live samples.', {}, { timeout: 15_000 });
    await waitFor(
      () => {
        expect(captured.maps.length).toBeGreaterThan(0);
        expect((captured.maps.at(-1) as MlMap).isStyleLoaded()).toBe(true);
      },
      { timeout: 30_000 },
    );
    await waitFor(
      () => {
        live.bus.emit('realtime.telemetrySample', {
          runId: f.chunk.runId,
          simTimeSeconds: sampleTime,
          part: 1,
          partCount: 1,
          vehicles,
        } as never);
        expect(live.bus.get('labels.dataMode').playback).toBe('LIVE');
      },
      { timeout: 30_000, interval: 500 },
    );
    const map = captured.maps.at(-1) as MlMap;
    await waitFor(
      async () => {
        const source = map.getSource('simtj-pb-telemetry') as
          { getData(): Promise<{ features: unknown[] }> } | undefined;
        expect(source).toBeDefined();
        expect((await source?.getData())?.features).toHaveLength(vehicles.length);
      },
      { timeout: 15_000 },
    );
    expect(map.getLayer('simtj-pb-telemetry')).toBeDefined();
    // No vehicle mesh renders in LIVE: the Vehicle_Layer is never created (7.2, 7.4).
    expect(captured.layers).toHaveLength(0);
    expect(map.getLayer('simtj-pb-vehicles')).toBeUndefined();
    expect(live.bus.get('labels.simulated')).toEqual(['playback']);
  }, 180_000);
});
