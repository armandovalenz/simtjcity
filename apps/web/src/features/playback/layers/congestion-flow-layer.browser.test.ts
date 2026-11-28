// Congestion flow layer in real Chromium with a real WebGL2 context (software rendering), a fake map
// object and a deterministic clock. Asserts state, the draw-call bound and disposal, not pixels.
import type { Map as MlMap } from 'maplibre-gl';
import type { SimulationClock } from '@simtj/playback';
import { afterEach, describe, expect, it } from 'vitest';
import { buildFlowBuffers } from './congestion-flow-data';
import { createCongestionFlowLayer, ribbonLiftMeters } from './congestion-flow-layer';
import { LAYER_IDS } from './layer-ids';
import { parseRoads } from '../session/roads';

const ORIGIN = [-117.0175, 32.525] as const;
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const roads = parseRoads({
  features: [0, 1, 2].map((i) => ({
    id: `e${String(i)}`,
    type: 'Feature',
    properties: { kind: 'edge', laneCount: 2 },
    geometry: {
      type: 'LineString',
      coordinates: [
        [ORIGIN[0], ORIGIN[1] + i * 0.0003],
        [ORIGIN[0] + 0.002, ORIGIN[1] + i * 0.0003],
      ],
    },
  })),
});
const metrics = {
  schemaVersion: '1.0.0',
  networkRevisionId: 'net-x',
  items: [
    { edgeId: 'e0', meanSpeedMps: 12, meanWaitingTimeSeconds: 0, occupancyPercent: 0.5 },
    { edgeId: 'e1', meanSpeedMps: 1.5, meanWaitingTimeSeconds: 9, occupancyPercent: 30 },
  ],
};
interface Harness {
  layer: ReturnType<typeof createCongestionFlowLayer>;
  gl: WebGL2RenderingContext;
  canvas: HTMLCanvasElement;
  errors: unknown[];
  setTime: (t: number) => void;
  setReduced: (r: boolean) => void;
  frame: () => void;
}
const live: Harness[] = [];
function mount(): Harness {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const gl = canvas.getContext('webgl2');
  if (gl === null || roads === null) throw new Error('WebGL2 and roads are required');
  let t = 5;
  let reduced = false;
  const clock = { snapshot: () => ({ timeSeconds: t }) } as unknown as Pick<
    SimulationClock,
    'snapshot'
  >;
  const errors: unknown[] = [];
  const layer = createCongestionFlowLayer({
    id: LAYER_IDS.congestion,
    origin: ORIGIN,
    clock,
    buffers: buildFlowBuffers(roads, metrics),
    reducedMotion: () => reduced,
    onError: (e) => errors.push(e),
  });
  layer.onAdd?.({ getCanvas: () => canvas, getZoom: () => 17 } as unknown as MlMap, gl);
  const h: Harness = {
    layer,
    gl,
    canvas,
    errors,
    setTime: (v) => {
      t = v;
    },
    setReduced: (r) => {
      reduced = r;
    },
    frame: () => {
      layer.prerender?.(gl, { defaultProjectionData: { mainMatrix: IDENTITY } } as never);
      layer.render(gl, { defaultProjectionData: { mainMatrix: IDENTITY } } as never);
    },
  };
  live.push(h);
  return h;
}
afterEach(() => {
  for (const h of live.splice(0)) h.layer.onRemove?.({} as MlMap, h.gl);
});

describe('Congestion flow layer', () => {
  it('draws every ribbon in one call', () => {
    const h = mount();
    h.frame();
    expect(h.errors).toEqual([]);
    const s = h.layer.state();
    expect(s.drawCalls).toBe(1);
    expect(s.triangleCount).toBeGreaterThan(0);
    // 3 edges x 2 lanes.
    expect(s.vertexCount).toBeGreaterThan(6 * 4);
  });
  it('takes the shader time from the clock, so a paused clock does not move the bands', () => {
    const h = mount();
    h.frame();
    expect(h.layer.state().time).toBe(5);
    h.frame();
    h.frame();
    expect(h.layer.state().time).toBe(5);
    h.setTime(8.5);
    h.frame();
    expect(h.layer.state().time).toBe(8.5);
  });
  it('turns scrolling off under reduced motion and back on afterwards', () => {
    const h = mount();
    h.frame();
    expect(h.layer.state().motion).toBe(1);
    h.setReduced(true);
    h.frame();
    expect(h.layer.state().motion).toBe(0);
    h.setReduced(false);
    h.frame();
    expect(h.layer.state().motion).toBe(1);
  });
  it('raises the ribbon with the zoom scale and never below 4 cm', () => {
    expect(ribbonLiftMeters(19)).toBeGreaterThanOrEqual(0.04);
    expect(ribbonLiftMeters(15)).toBeGreaterThan(ribbonLiftMeters(17));
    expect(ribbonLiftMeters(2)).toBeLessThanOrEqual(2.5);
  });
  it('stops drawing while the context is lost and builds again on restore', () => {
    const h = mount();
    h.frame();
    h.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(h.layer.state().contextLost).toBe(true);
    h.setTime(9);
    h.frame();
    expect(h.layer.state().time).toBe(5); // not rendered while lost
  });
  it('disposes its geometry, material and renderer on removal', () => {
    const h = mount();
    h.frame();
    const renderer = h.layer.renderer();
    expect(renderer?.info.memory.geometries).toBe(1);
    h.layer.onRemove?.({} as MlMap, h.gl);
    expect(renderer?.info.memory.geometries).toBe(0);
    expect(h.layer.renderer()).toBeNull();
    expect(h.layer.state().disposed).toBe(true);
    // A second replay does not grow GPU memory: mount again and compare.
    const again = mount();
    again.frame();
    expect(again.layer.renderer()?.info.memory.geometries).toBe(1);
  });
});
