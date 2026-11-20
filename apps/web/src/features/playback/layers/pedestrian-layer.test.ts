// Pedestrian_Layer tests (task 31.5; Requirements 18.1, 18.2, 18.13, 18.21, 18.25, 18.26). The Three.js
// renderer is replaced by a recording stub because jsdom has no WebGL2; the real-WebGL check of the two
// renderers together is `integration/pedestrians.browser.test.tsx`.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeshLambertMaterial } from 'three';
import { planPedestrians } from '@simtj/playback';
import { LAYER_IDS, LAYER_ORDER } from './layer-ids';
import { createPedestrianLayer, type PedestrianLayer } from './pedestrian-layer';

const renderers = vi.hoisted(
  () =>
    [] as Array<{
      render: ReturnType<typeof vi.fn>;
      dispose: ReturnType<typeof vi.fn>;
      resetState: ReturnType<typeof vi.fn>;
    }>,
);
vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeRenderer {
    autoClear = true;
    render = vi.fn();
    dispose = vi.fn();
    resetState = vi.fn();
    constructor() {
      renderers.push(this);
    }
  }
  return { ...actual, WebGLRenderer: FakeRenderer };
});

beforeEach(() => {
  renderers.length = 0;
});

/** `n` straight 500 m edges: 12 per km gives 6 figures per edge, capped by `maxCount`. */
function planOf(runId: string, figures: number) {
  const edges = Array.from({ length: Math.ceil(figures / 6) + 1 }, (_, i) => ({
    id: `e${String(i)}`,
    coords: [
      [-117.03 + i * 0.0003, 32.51],
      [-117.03 + i * 0.0003, 32.51 + 500 / 111_320],
    ] as [number, number][],
  }));
  return planPedestrians({ runId, edges, maxCount: figures, perKilometer: 12 });
}

interface Setup {
  layer: PedestrianLayer;
  clock: { t: number; speed: number };
  zoom: { value: number };
  reduced: { value: boolean };
  errors: unknown[];
  mount: () => void;
  frame: () => void;
}
function setup(plan = planOf('run-local-42-d6864ce0', 10)): Setup {
  const clock = { t: 0, speed: 1 };
  const zoom = { value: 17 };
  const reduced = { value: false };
  const errors: unknown[] = [];
  const layer = createPedestrianLayer({
    id: LAYER_IDS.pedestrians,
    origin: [-117.02, 32.51],
    clock: { snapshot: () => ({ timeSeconds: clock.t, speed: clock.speed }) },
    elevation: () => null,
    reducedMotion: () => reduced.value,
    onError: (e) => errors.push(e),
  });
  const map = { getCanvas: () => document.createElement('canvas'), getZoom: () => zoom.value };
  const mount = (): void => {
    layer.onAdd?.(map as never, {} as WebGL2RenderingContext);
    layer.setPlan(plan);
  };
  const frame = (): void => {
    layer.prerender?.({} as never, {} as never);
    layer.render(
      {} as never,
      {
        modelViewProjectionMatrix: new Array(16).fill(0).map((_, i) => (i % 5 === 0 ? 1 : 0)),
      } as never,
    );
  };
  return { layer, clock, zoom, reduced, errors, mount, frame };
}

describe('layer order (18.1)', () => {
  it('draws the pedestrians between the buildings and the vehicles', () => {
    const order = [...LAYER_ORDER] as string[];
    expect(order.indexOf(LAYER_IDS.pedestrians)).toBe(order.indexOf(LAYER_IDS.buildings) + 1);
    expect(order.indexOf(LAYER_IDS.pedestrians)).toBe(order.indexOf(LAYER_IDS.vehicles) - 1);
  });
});

describe('Pedestrian_Layer', () => {
  it('has the layer id, the 3d rendering mode and exactly three InstancedMesh objects', () => {
    const s = setup();
    s.mount();
    expect(s.layer.id).toBe('simtj-pb-pedestrians');
    expect(s.layer.type).toBe('custom');
    expect(s.layer.renderingMode).toBe('3d');
    const m = s.layer.meshes();
    expect(m).not.toBeNull();
    expect(
      [m?.body, m?.legLeft, m?.legRight].every((x) => x !== undefined && 'instanceMatrix' in x),
    ).toBe(true);
    expect(renderers[0]).toBeDefined();
  });

  it.each([10, 300])(
    'keeps three meshes, count equal to the figure count, and one render call at %i figures',
    (n) => {
      const plan = planOf('run-local-42-d6864ce0', n);
      const s = setup(plan);
      s.mount();
      s.frame();
      const m = s.layer.meshes() as NonNullable<ReturnType<PedestrianLayer['meshes']>>;
      expect(plan.count).toBe(n);
      for (const mesh of [m.body, m.legLeft, m.legRight]) expect(mesh.count).toBe(n);
      expect(renderers[0]?.render).toHaveBeenCalledTimes(1);
      expect(renderers[0]?.resetState).toHaveBeenCalledTimes(1);
      expect(s.errors).toEqual([]);
    },
  );

  it('skips matrix updates and draw calls when the figures have faded out at overview zoom (18.26)', () => {
    const s = setup();
    s.mount();
    s.zoom.value = 12;
    s.frame();
    const m = s.layer.meshes() as NonNullable<ReturnType<PedestrianLayer['meshes']>>;
    expect(m.body.visible).toBe(false);
    expect(renderers[0]?.render).not.toHaveBeenCalled();
    s.zoom.value = 17;
    s.frame();
    expect(m.body.visible).toBe(true);
    expect((m.body.material as MeshLambertMaterial).opacity).toBe(1);
    expect(renderers[0]?.render).toHaveBeenCalledTimes(1);
    s.zoom.value = 15.25;
    s.frame();
    expect((m.body.material as MeshLambertMaterial).opacity).toBeCloseTo(0.5, 12);
  });

  it('advances Pedestrian_Time at the capped visual speed at 16x, freezes it when paused, and resyncs on a seek (18.25)', () => {
    const s = setup();
    s.mount();
    s.frame();
    const start = s.layer.time();
    s.clock.speed = 16;
    // 10 s of wall time at 60 fps: the clock advances 16x, Pedestrian_Time only 4x.
    for (let i = 0; i < 600; i += 1) {
      s.clock.t += 16 / 60;
      s.frame();
    }
    expect(s.layer.time() - start).toBeCloseTo(40, 4);
    const frozen = s.layer.time();
    for (let i = 0; i < 10; i += 1) s.frame();
    expect(s.layer.time()).toBe(frozen);
    s.clock.t = 33;
    s.layer.onSeek();
    s.frame();
    expect(s.layer.time()).toBe(33);
  });

  it('draws the time-zero state under reduced motion (18.13)', () => {
    const s = setup();
    s.mount();
    s.reduced.value = true;
    s.clock.t = 0;
    s.frame();
    const m = s.layer.meshes() as NonNullable<ReturnType<PedestrianLayer['meshes']>>;
    const at0 = Array.from(m.body.instanceMatrix.array as Float32Array);
    s.clock.t = 500;
    s.layer.onSeek();
    s.frame();
    expect(Array.from(m.body.instanceMatrix.array as Float32Array)).toEqual(at0);
  });

  it('disposes geometries, materials and the renderer across two replays (18.21)', () => {
    const geometryDispose: number[] = [];
    for (let replay = 0; replay < 2; replay += 1) {
      const s = setup();
      s.mount();
      s.frame();
      const m = s.layer.meshes() as NonNullable<ReturnType<PedestrianLayer['meshes']>>;
      const spies = [m.body, m.legLeft, m.legRight].map((mesh) => {
        const geometry = vi.spyOn(mesh.geometry, 'dispose');
        const material = vi.spyOn(mesh.material as MeshLambertMaterial, 'dispose');
        return { geometry, material, mesh: mesh };
      });
      s.layer.onRemove?.({} as never, {} as never);
      for (const sp of spies) {
        expect(sp.geometry).toHaveBeenCalled();
        expect(sp.material).toHaveBeenCalled();
      }
      expect(renderers.at(-1)?.dispose).toHaveBeenCalled();
      expect(s.layer.meshes()).toBeNull();
      geometryDispose.push(spies.length);
    }
    expect(geometryDispose).toEqual([3, 3]);
  });

  it('reports a render error through onError instead of throwing', () => {
    const s = setup();
    s.mount();
    renderers[0]?.render.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(() => {
      s.frame();
    }).not.toThrow();
    expect(s.errors).toHaveLength(1);
  });
});
