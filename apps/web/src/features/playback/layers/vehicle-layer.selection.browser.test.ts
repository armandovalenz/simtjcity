// Selection ring tests (Requirement 27.2, 27.6) in real Chromium with a real WebGL2 context.
// NOT RUN in the agent session that wrote them: no browser is available there. They run with the
// other `*.browser.test.ts` files under the browser project. The pure ring math (radius, pulse,
// opacities) is covered by Property 46 in `packages/playback`, which does run.
import type { Map as MlMap } from 'maplibre-gl';
import type { DecodedChunk, DecodedTrack, SimulationClock } from '@simtj/playback';
import { buildTrackWindow, ringAppearance, ringRadiusMeters } from '@simtj/playback';
import { afterEach, describe, expect, it } from 'vitest';
import { createVehicleLayer, type VehicleLayer } from './vehicle-layer';
import { LAYER_IDS } from './layer-ids';
import { drawnMatrices } from '../testing/vehicle-instances';

const ORIGIN = [-117.0175, 32.525] as const;
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function track(id: string, i: number): DecodedTrack {
  const lon = ORIGIN[0] + i * 0.0002;
  return {
    vehicleId: id,
    vehicleType: 'passenger',
    times: Float64Array.of(0, 10),
    lon: Float64Array.of(lon, lon),
    lat: Float64Array.of(ORIGIN[1], ORIGIN[1]),
    speedMps: Float64Array.of(8, 8),
    headingDeg: Float64Array.of(90, 90),
  };
}

interface Rig {
  layer: VehicleLayer;
  gl: WebGL2RenderingContext;
  setNow: (ms: number) => void;
  setReduced: (on: boolean) => void;
  frame: () => void;
  repaints: () => number;
}
const live: Rig[] = [];

function mount(): Rig {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const gl = canvas.getContext('webgl2');
  if (gl === null) throw new Error('WebGL2 is required for this test');
  let now = 0;
  let reduced = false;
  let repaints = 0;
  const clock = { snapshot: () => ({ timeSeconds: 5 }) } as unknown as Pick<
    SimulationClock,
    'snapshot'
  >;
  const layer = createVehicleLayer({
    id: LAYER_IDS.vehicles,
    origin: ORIGIN,
    clock,
    elevation: () => null,
    onError: (e) => {
      throw e instanceof Error ? e : new Error(String(e));
    },
    onUnknownTypes: () => undefined,
    onFrameStats: () => undefined,
    nowMs: () => now,
    reducedMotion: () => reduced,
    useModels: false,
  });
  layer.onAdd?.(
    {
      getCanvas: () => canvas,
      triggerRepaint: () => {
        repaints += 1;
      },
    } as unknown as MlMap,
    gl,
  );
  const chunk: DecodedChunk = {
    runId: 'run-test',
    chunkIndex: 1,
    startSimTimeSeconds: 0,
    endSimTimeSeconds: 10,
    sampleIntervalSeconds: 1,
    frameCount: 4,
    tracks: [track('a', 0), track('b', 1)],
  };
  layer.setTrackWindow(buildTrackWindow([chunk]));
  const args = { defaultProjectionData: { mainMatrix: IDENTITY } } as never;
  const rig: Rig = {
    layer,
    gl,
    setNow: (ms) => {
      now = ms;
    },
    setReduced: (on) => {
      reduced = on;
    },
    frame: () => {
      layer.prerender?.(gl, args);
      layer.render(gl, args);
    },
    repaints: () => repaints,
  };
  live.push(rig);
  return rig;
}

afterEach(() => {
  for (const r of live.splice(0)) r.layer.onRemove?.({} as MlMap, r.gl);
});

describe('Vehicle_Layer selection ring', () => {
  it('has no ring until a vehicle is selected, and removes it when the selection ends', () => {
    const r = mount();
    r.frame();
    expect(r.layer.ringState().visible).toBe(false);
    r.layer.setSelection({ vehicleId: 'a', following: false });
    r.frame();
    expect(r.layer.ringState().visible).toBe(true);
    r.layer.setSelection(null);
    r.frame();
    expect(r.layer.ringState().visible).toBe(false);
  });

  it('asks for a repaint when the selection changes, so the ring never waits for the next frame', () => {
    const r = mount();
    const before = r.repaints();
    r.layer.setSelection({ vehicleId: 'a', following: false });
    expect(r.repaints()).toBeGreaterThan(before);
  });

  it('sits under the vehicle in the same frame: its centre is the selected instance centre', () => {
    const r = mount();
    r.layer.setSelection({ vehicleId: 'b', following: false });
    r.frame();
    const ring = r.layer.ringState();
    const instances = drawnMatrices(r.layer, 'passenger');
    expect(instances).toHaveLength(2);
    // Column-major: the translation is elements 12 and 13. One of the two instances is vehicle b.
    const hit = instances.some(
      (m) =>
        Math.abs((m[12] as number) - ring.position[0]) < 1e-6 &&
        Math.abs((m[13] as number) - ring.position[1]) < 1e-6,
    );
    expect(hit).toBe(true);
  });

  it('is sized from the vehicle length, and a selected vehicle gets only a ring while following adds a disc', () => {
    const r = mount();
    r.layer.setSelection({ vehicleId: 'a', following: false });
    r.frame();
    expect(r.layer.ringState().discVisible).toBe(false);
    expect(r.layer.ringState().ringOpacity).toBeCloseTo(
      ringAppearance(false, 0, false).ringOpacity,
      6,
    );
    r.layer.setSelection({ vehicleId: 'a', following: true });
    r.frame();
    const s = r.layer.ringState();
    expect(s.discVisible).toBe(true);
    expect(s.discOpacity).toBeGreaterThan(0);
    // Scene units are metres times the Mercator scale (about 1 at this latitude), so the radius is
    // close to the metre value, within the pulse's 3 %.
    expect(s.radius).toBeGreaterThan(ringRadiusMeters(4.5) * 0.9);
    expect(s.radius).toBeLessThan(ringRadiusMeters(4.5) * 1.5);
  });

  it('pulses with the wall time, and holds still under Reduced_Motion', () => {
    const r = mount();
    r.layer.setSelection({ vehicleId: 'a', following: false });
    r.setNow(0);
    r.frame();
    const a = r.layer.ringState().ringOpacity;
    r.setNow(1200);
    r.frame();
    const b = r.layer.ringState().ringOpacity;
    expect(Math.abs(a - b)).toBeGreaterThan(0.01);
    r.setReduced(true);
    r.setNow(0);
    r.frame();
    const c = r.layer.ringState();
    r.setNow(1200);
    r.frame();
    const d = r.layer.ringState();
    expect(d.ringOpacity).toBe(c.ringOpacity);
    expect(d.radius).toBe(c.radius);
  });

  it('hides the ring while the selected vehicle is not in the scene', () => {
    const r = mount();
    r.layer.setSelection({ vehicleId: 'not-there', following: false });
    r.frame();
    expect(r.layer.ringState().visible).toBe(false);
  });

  it('disposes the ring geometry and materials with the layer (onRemove)', () => {
    const r = mount();
    const memory = r.layer.renderer()?.info.memory;
    expect(memory?.geometries).toBeGreaterThan(0);
    r.layer.onRemove?.({} as MlMap, r.gl);
    expect(r.layer.renderer()).toBeNull();
    expect(r.layer.ringState().visible).toBe(false);
  });
});
