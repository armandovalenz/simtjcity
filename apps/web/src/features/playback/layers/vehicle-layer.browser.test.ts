// Vehicle_Layer tests (task 16.5) in real Chromium with a real WebGL2 context (software rendering),
// a fake map object and a deterministic clock. Draw calls come from three.js `renderer.info`.
import type { Map as MlMap } from 'maplibre-gl';
import type { DecodedChunk, DecodedTrack, SimulationClock, TrackWindow } from '@simtj/playback';
import { buildTrackWindow } from '@simtj/playback';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createVehicleLayer, type VehicleLayer } from './vehicle-layer';
import { LAYER_IDS } from './layer-ids';

const ORIGIN = [-117.0175, 32.525] as const;
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function track(id: string, type: string, i: number): DecodedTrack {
  const lon = ORIGIN[0] + (i % 20) * 0.0001;
  const lat = ORIGIN[1] + Math.floor(i / 20) * 0.0001;
  return {
    vehicleId: id,
    vehicleType: type,
    times: Float64Array.of(0, 10),
    lon: Float64Array.of(lon, lon + 0.0002),
    lat: Float64Array.of(lat, lat),
    speedMps: Float64Array.of(8, 8),
    headingDeg: Float64Array.of(90, 90),
  };
}

function windowOf(types: string[]): TrackWindow {
  const chunk: DecodedChunk = {
    runId: 'run-test',
    chunkIndex: 1,
    startSimTimeSeconds: 0,
    endSimTimeSeconds: 10,
    sampleIntervalSeconds: 1,
    frameCount: types.length * 2,
    tracks: types.map((type, i) => track(`v${String(i)}`, type, i)),
  };
  return buildTrackWindow([chunk]);
}

interface Harness {
  layer: VehicleLayer;
  gl: WebGL2RenderingContext;
  canvas: HTMLCanvasElement;
  errors: unknown[];
  setTime: (t: number) => void;
  frame: () => void;
}

const live: Harness[] = [];

function mount(
  opts: { elevation?: () => ((p: readonly [number, number]) => number | undefined) | null } = {},
): Harness {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const gl = canvas.getContext('webgl2');
  if (gl === null) throw new Error('WebGL2 is required for this test');
  let t = 5;
  const clock = { snapshot: () => ({ timeSeconds: t }) } as unknown as Pick<
    SimulationClock,
    'snapshot'
  >;
  const errors: unknown[] = [];
  const layer = createVehicleLayer({
    id: LAYER_IDS.vehicles,
    origin: ORIGIN,
    clock,
    elevation: opts.elevation ?? (() => null),
    onError: (e) => errors.push(e),
    onUnknownTypes: () => undefined,
    onFrameStats: () => undefined,
    nowMs: () => 0,
  });
  layer.onAdd?.({ getCanvas: () => canvas } as unknown as MlMap, gl);
  const frame = (): void => {
    layer.prerender?.(gl, { defaultProjectionData: { mainMatrix: IDENTITY } } as never);
    layer.render(gl, { defaultProjectionData: { mainMatrix: IDENTITY } } as never);
  };
  const h: Harness = {
    layer,
    gl,
    canvas,
    errors,
    setTime: (v) => {
      t = v;
    },
    frame,
  };
  live.push(h);
  return h;
}

afterEach(() => {
  for (const h of live.splice(0)) h.layer.onRemove?.({} as MlMap, h.gl);
});

describe('Vehicle_Layer', () => {
  it('creates one InstancedMesh per present key and none for an absent key (2.7)', () => {
    const h = mount();
    h.layer.setTrackWindow(windowOf(['passenger', 'passenger', 'truck', 'xyz_unknown']));
    const keys = [...h.layer.meshes().keys()].sort();
    expect(keys).toEqual(['__generic', 'passenger', 'truck']);
    expect(h.layer.meshes().has('bus')).toBe(false);
  });

  it.each([10, 300])('draws one call per group key at %i vehicles (2.4)', (n) => {
    const h = mount();
    const types = Array.from(
      { length: n },
      (_, i) => (['passenger', 'taxi', 'truck'] as const)[i % 3] as string,
    );
    h.layer.setTrackWindow(windowOf(types));
    h.frame();
    expect(h.layer.renderer()?.info.render.calls).toBe(3);
    const counts = [...h.layer.meshes().values()].map((m) => m.count).reduce((a, b) => a + b, 0);
    expect(counts).toBe(n);
  });

  it('sets mesh.count to the visible counts per key', () => {
    const h = mount();
    h.layer.setTrackWindow(windowOf(['passenger', 'passenger', 'passenger', 'bus']));
    h.frame();
    expect(h.layer.meshes().get('passenger')?.count).toBe(3);
    expect(h.layer.meshes().get('bus')?.count).toBe(1);
    h.layer.setShownLimit(2);
    h.layer.invalidate();
    h.frame();
    const shown = [...h.layer.meshes().values()].reduce((a, m) => a + m.count, 0);
    expect(shown).toBe(2);
  });

  it('puts instance heights at the placed terrain height, and 0 with terrain off (14.10, 14.11)', () => {
    const sampler = (): number => 100;
    const h = mount({ elevation: () => sampler });
    h.layer.setTrackWindow(windowOf(['passenger']));
    const z = (): number => {
      const mesh = h.layer.meshes().get('passenger');
      return mesh?.instanceMatrix.array[14] ?? Number.NaN;
    };
    h.frame();
    expect(z()).toBe(0);
    h.layer.setTerrainOn(true);
    h.frame();
    expect(Math.abs(z() - 100)).toBeLessThan(0.01);
    h.layer.setTerrainOn(false);
    h.frame();
    expect(z()).toBe(0);
  });

  it('releases geometries across two consecutive replays (disposal)', () => {
    const h = mount();
    const memory = h.layer.renderer()?.info.memory;
    const before = { geometries: memory?.geometries ?? -1, textures: memory?.textures ?? -1 };
    for (let replay = 0; replay < 2; replay += 1) {
      h.layer.setTrackWindow(windowOf(['passenger', 'truck', 'bus']));
      h.frame();
      expect(h.layer.renderer()?.info.memory.geometries).toBeGreaterThan(0);
      h.layer.setTrackWindow(null);
      h.frame();
    }
    // three.js frees GPU buffers when the geometry is disposed; the next render drops the entries.
    expect(h.layer.renderer()?.info.memory.geometries).toBe(before.geometries);
    expect(h.layer.renderer()?.info.memory.textures).toBe(before.textures);
  });

  it('reads positions from the clock snapshot: the same t gives identical matrices', () => {
    const h = mount();
    h.layer.setTrackWindow(windowOf(['passenger', 'passenger']));
    h.setTime(3);
    h.frame();
    const first = Array.from(h.layer.meshes().get('passenger')?.instanceMatrix.array ?? []).slice(
      0,
      32,
    );
    h.setTime(8);
    h.frame();
    const moved = Array.from(h.layer.meshes().get('passenger')?.instanceMatrix.array ?? []).slice(
      0,
      32,
    );
    expect(moved).not.toEqual(first);
    h.setTime(3);
    h.frame();
    const again = Array.from(h.layer.meshes().get('passenger')?.instanceMatrix.array ?? []).slice(
      0,
      32,
    );
    expect(again).toEqual(first);
  });

  it('forwards a throw in prerender or render to onError (11.4)', () => {
    const h = mount();
    h.layer.setTrackWindow(windowOf(['passenger']));
    h.layer.render(h.gl, undefined as never);
    expect(h.errors.length).toBe(1);
    const spy = vi
      .spyOn(h.layer.renderer() as NonNullable<ReturnType<VehicleLayer['renderer']>>, 'render')
      .mockImplementation(() => {
        throw new Error('boom');
      });
    h.frame();
    expect(h.errors.length).toBe(2);
    spy.mockRestore();
  });
});
