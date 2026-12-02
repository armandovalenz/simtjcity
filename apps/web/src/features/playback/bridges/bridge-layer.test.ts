// Bridge_Layer lifecycle against a recording renderer stub (jsdom has no WebGL2): shared-context
// custom layer in 3D mode, upload on prerender, `resetState()` before each render, nothing drawn
// below the deck zoom or while the context is lost, rebuild from the retained CPU buffers after a
// restore, and full disposal on `onRemove`.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBridgeMeshes } from './bridge-mesh';
import { buildBridgeModel, chainBaseline } from './bridge-model';
import { BRIDGE_LAYER_ID, BRIDGE_MIN_ZOOM, createBridgeLayer, markingFade } from './bridge-layer';
import { bridgeFeature, FRAME } from './testing';

const renderers = vi.hoisted(
  () =>
    [] as Array<{
      autoClear: boolean;
      render: ReturnType<typeof vi.fn>;
      dispose: ReturnType<typeof vi.fn>;
      resetState: ReturnType<typeof vi.fn>;
    }>,
);
vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeRenderer {
    autoClear = true;
    info = { render: { calls: 3 } };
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

const model = buildBridgeModel({
  features: [
    bridgeFeature([
      [0, 0],
      [300, 0],
    ]),
  ],
  edges: [],
  frame: FRAME,
  zoom: 16,
});
const meshes = buildBridgeMeshes({
  frame: FRAME,
  decks: model.decks,
  profiles: model.profiles,
  lifts: [],
  baseline: chainBaseline(model, null),
  chainIndex: [0],
  ground: () => 0,
  isWater: () => false,
  step: 4,
  sun: [-0.29, -0.5, 0.82],
});
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function setup() {
  const errors: unknown[] = [];
  const zoom = { value: 16 };
  const canvas = document.createElement('canvas');
  const map = {
    getCanvas: () => canvas,
    getZoom: () => zoom.value,
    triggerRepaint: vi.fn(),
  };
  const layer = createBridgeLayer({
    origin: [FRAME.lng0, FRAME.lat0],
    onError: (e) => errors.push(e),
  });
  const gl = {} as WebGL2RenderingContext;
  const frame = (): void => {
    layer.prerender?.(gl, { defaultProjectionData: { mainMatrix: IDENTITY } } as never);
    layer.render(gl, { defaultProjectionData: { mainMatrix: IDENTITY } } as never);
  };
  return { layer, map, gl, canvas, zoom, errors, frame };
}

describe('createBridgeLayer', () => {
  it('is a 3D custom layer sharing the map context, drawing after resetState', () => {
    const s = setup();
    expect(s.layer.id).toBe(BRIDGE_LAYER_ID);
    expect(s.layer.type).toBe('custom');
    expect(s.layer.renderingMode).toBe('3d');
    s.layer.onAdd?.(s.map as never, s.gl);
    expect(renderers).toHaveLength(1);
    expect(renderers[0]?.autoClear).toBe(false);
    s.layer.setMeshes(meshes);
    s.frame();
    const r = renderers[0];
    expect(r?.resetState).toHaveBeenCalledTimes(1);
    expect(r?.render).toHaveBeenCalledTimes(1);
    expect(s.layer.state().builds).toBe(1);
    expect(s.layer.state().triangles).toBe(meshes.stats.triangles);
    // A second frame uploads nothing new.
    s.frame();
    expect(s.layer.state().builds).toBe(1);
    expect(s.errors).toEqual([]);
  });

  it('draws nothing below the deck zoom or without meshes', () => {
    const s = setup();
    s.layer.onAdd?.(s.map as never, s.gl);
    s.frame();
    expect(renderers[0]?.render).not.toHaveBeenCalled();
    s.layer.setMeshes(meshes);
    s.zoom.value = BRIDGE_MIN_ZOOM - 0.5;
    s.frame();
    expect(renderers[0]?.render).not.toHaveBeenCalled();
  });

  it('stops on context loss and rebuilds from the retained buffers on restore', () => {
    const s = setup();
    s.layer.onAdd?.(s.map as never, s.gl);
    s.layer.setMeshes(meshes);
    s.frame();
    s.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(s.layer.state().contextLost).toBe(true);
    s.frame();
    expect(renderers[0]?.render).toHaveBeenCalledTimes(1);
    // jsdom's canvas has no WebGL2: the restore path still disposes the dead renderer.
    vi.spyOn(s.canvas, 'getContext').mockReturnValue({} as never);
    s.canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(renderers[0]?.dispose).toHaveBeenCalled();
    expect(renderers).toHaveLength(2);
    s.frame();
    expect(renderers[1]?.render).toHaveBeenCalledTimes(1);
    expect(s.layer.state().builds).toBe(2);
    expect(s.layer.state().triangles).toBe(meshes.stats.triangles);
  });

  it('disposes the renderer and drops its listeners on remove', () => {
    const s = setup();
    s.layer.onAdd?.(s.map as never, s.gl);
    s.layer.setMeshes(meshes);
    s.frame();
    s.layer.onRemove?.(s.map as never, s.gl);
    expect(renderers[0]?.dispose).toHaveBeenCalled();
    expect(s.layer.renderer()).toBeNull();
    expect(s.layer.state().disposed).toBe(true);
    s.canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(renderers).toHaveLength(1);
  });

  it('fades the deck markings in with the ground scene zoom', () => {
    expect(markingFade(15)).toBe(0);
    expect(markingFade(17)).toBe(1);
    expect(markingFade(16.25)).toBeCloseTo(0.5, 6);
  });
});
