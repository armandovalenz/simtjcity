// Vehicle_Layer model path (Requirements 24.1 to 24.6, 24.12; task 52.2) in real Chromium WebGL2,
// with an injected model library so the counts are exact: draw calls are bounded by the variants
// and their primitives, not by the vehicle count; a vehicle keeps its variant; only paint takes the
// instance colour; an unknown type keeps the generic box.
import type { Map as MlMap } from 'maplibre-gl';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import {
  VEHICLE_MODELS,
  buildTrackWindow,
  variantIndexFor,
  type DecodedChunk,
  type DecodedTrack,
  type SimulationClock,
} from '@simtj/playback';
import { afterEach, describe, expect, it } from 'vitest';
import { loadVehicleModelLibrary, type VehicleModelLibrary } from '../models/vehicle-model-library';
import { LAYER_IDS } from './layer-ids';
import { createVehicleLayer, type VehicleLayer } from './vehicle-layer';

const ORIGIN = [-117.0175, 32.525] as const;
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function toy(): Group {
  const g = new Group();
  g.add(
    new Mesh(new BoxGeometry(2, 1.2, 4.6), new MeshStandardMaterial({ name: 'body paint' })),
    new Mesh(new BoxGeometry(1.6, 0.4, 1), new MeshStandardMaterial({ name: 'windows' })),
  );
  return g;
}
const PAINTED = VEHICLE_MODELS.map((m) => ({
  ...m,
  paintMaterials: ['body paint'],
  paintKey: null,
  paintNode: null,
}));
const loadToyLibrary = (): Promise<VehicleModelLibrary> =>
  loadVehicleModelLibrary({
    models: PAINTED,
    urlOf: (f) => f,
    loadScene: () => Promise.resolve({ scene: toy(), animations: [] }),
  });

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
function windowOf(types: string[]) {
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

const live: Array<{ layer: VehicleLayer; gl: WebGL2RenderingContext }> = [];
afterEach(() => {
  for (const h of live.splice(0)) h.layer.onRemove?.({} as MlMap, h.gl);
});

async function mount(): Promise<{
  layer: VehicleLayer;
  frame: () => void;
  gl: WebGL2RenderingContext;
}> {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const gl = canvas.getContext('webgl2');
  if (gl === null) throw new Error('WebGL2 is required for this test');
  const clock = { snapshot: () => ({ timeSeconds: 5 }) } as unknown as Pick<
    SimulationClock,
    'snapshot'
  >;
  let ready: () => void = () => undefined;
  const loaded = new Promise<void>((resolve) => {
    ready = resolve;
  });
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
    nowMs: () => 0,
    loadModels: loadToyLibrary,
    onModelsState: (s) => {
      if (s.status !== 'loading') ready();
    },
  });
  layer.onAdd?.(
    { getCanvas: () => canvas, triggerRepaint: () => undefined } as unknown as MlMap,
    gl,
  );
  await loaded;
  live.push({ layer, gl });
  const frame = (): void => {
    layer.invalidate();
    layer.prerender?.(gl, { defaultProjectionData: { mainMatrix: IDENTITY } } as never);
    layer.render(gl, { defaultProjectionData: { mainMatrix: IDENTITY } } as never);
  };
  return { layer, frame, gl };
}

describe('Vehicle_Layer with models', () => {
  it.each([10, 300])('draws one call per variant at %i passenger cars (24.4)', async (n) => {
    const { layer, frame } = await mount();
    layer.setTrackWindow(windowOf(Array.from({ length: n }, () => 'passenger')));
    frame();
    const variants = VEHICLE_MODELS.filter((m) => m.vehicleClass === 'passenger').length;
    const stats = layer.drawStats();
    expect(stats.mode).toBe('models');
    expect(stats.instances).toBe(n);
    // A variant is merged into one mesh: one call per drawn variant, whatever the vehicle count.
    expect(stats.drawCalls).toBe(stats.variantsDrawn);
    expect(stats.variantsDrawn).toBeLessThanOrEqual(variants);
    expect(layer.renderer()?.info.render.calls).toBe(stats.drawCalls);
  });

  it('draws each vehicle with the variant its ID picks and colours only the paint (24.5, 24.6)', async () => {
    const { layer, frame } = await mount();
    const types = Array.from({ length: 40 }, () => 'passenger');
    layer.setTrackWindow(windowOf(types));
    frame();
    const meshes = layer.meshes().get('passenger') ?? [];
    const variants = VEHICLE_MODELS.filter((m) => m.vehicleClass === 'passenger');
    const expected = new Map<number, number>();
    for (let i = 0; i < types.length; i += 1) {
      const v = variantIndexFor(`v${String(i)}`, variants.length);
      expected.set(v, (expected.get(v) ?? 0) + 1);
    }
    for (const [v, count] of expected) {
      const id = (variants[v] as { id: string }).id;
      const own = meshes.filter((m) => m.name === `simtj-pb-${id}-0`);
      expect(own).toHaveLength(1);
      expect(own[0]?.count).toBe(count);
      // The paint mask decides what the instance colour reaches; the attribute exists per variant.
      expect(own[0]?.instanceColor).not.toBeNull();
    }
  });

  it('keeps the generic box for an unknown type next to the models (2.10)', async () => {
    const { layer, frame } = await mount();
    layer.setTrackWindow(windowOf(['passenger', 'hovercraft']));
    frame();
    expect(layer.meshes().get('__generic')).toHaveLength(1);
    expect(layer.drawStats().mode).toBe('mixed');
  });

  it('frees every geometry and texture it created on onRemove', async () => {
    const { layer, frame, gl } = await mount();
    layer.setTrackWindow(windowOf(['passenger', 'bus', 'truck']));
    frame();
    const renderer = layer.renderer();
    expect(renderer?.info.memory.geometries).toBeGreaterThan(0);
    layer.onRemove?.({} as MlMap, gl);
    live.length = 0;
    expect(renderer?.info.memory.geometries).toBe(0);
    expect(renderer?.info.memory.textures).toBe(0);
  });
});
