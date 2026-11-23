// Hover ring and hover brightness tests (Requirement 29.4) in real Chromium with a real WebGL2 context.
// NOT RUN in the agent session that wrote them: no browser is available there. They run with the
// other `*.browser.test.ts` files under the browser project. The pure rules (cursor, which id is
// hovered, the brightening maths) are covered by Properties 51 and 52 in `packages/playback`.
// This file runs the box meshes, which have no per-instance paint, so it checks the ring only; the
// paint brightening of glTF models (`hoverState().brightened`) needs the models rig of
// `vehicle-layer.models.browser.test.ts` and is NOT covered here.
import type { Map as MlMap } from 'maplibre-gl';
import type { DecodedChunk, DecodedTrack, SimulationClock } from '@simtj/playback';
import { HOVER_RING_OPACITY, buildTrackWindow } from '@simtj/playback';
import { afterEach, describe, expect, it } from 'vitest';
import { createVehicleLayer, type VehicleLayer } from './vehicle-layer';
import { LAYER_IDS } from './layer-ids';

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

describe('Vehicle_Layer hover (29.4)', () => {
  it('has no hover ring until a vehicle is hovered, and removes it when the hover ends', () => {
    const r = mount();
    r.frame();
    expect(r.layer.hoverState().visible).toBe(false);
    r.layer.setHover('a');
    r.frame();
    expect(r.layer.hoverState()).toMatchObject({ id: 'a', visible: true });
    r.layer.setHover(null);
    r.frame();
    expect(r.layer.hoverState().visible).toBe(false);
  });
  it('draws the hover ring fainter than the selection ring, and not animated', () => {
    const r = mount();
    r.layer.setHover('a');
    r.layer.setSelection({ vehicleId: 'b', following: false });
    r.frame();
    const first = r.layer.hoverState().opacity;
    r.setNow(1200);
    r.layer.setHover('a');
    r.frame();
    expect(r.layer.hoverState().opacity).toBe(first);
    expect(first).toBeCloseTo(HOVER_RING_OPACITY, 6);
    expect(first).toBeLessThan(r.layer.ringState().ringOpacity);
  });
  it('shows hover for one vehicle at a time and never on the selected vehicle', () => {
    const r = mount();
    r.layer.setSelection({ vehicleId: 'a', following: false });
    r.layer.setHover('a');
    r.frame();
    expect(r.layer.hoverState().visible).toBe(false);
    expect(r.layer.ringState().visible).toBe(true);
    r.layer.setHover('b');
    r.frame();
    expect(r.layer.hoverState()).toMatchObject({ id: 'b', visible: true });
  });
  it('asks for a repaint only when the hovered id changes', () => {
    const r = mount();
    const before = r.repaints();
    r.layer.setHover('a');
    const after = r.repaints();
    r.layer.setHover('a');
    expect(after).toBeGreaterThan(before);
    expect(r.repaints()).toBe(after);
  });
});
