// Hover through the real `mountCamera` over the fake map: the canvas cursor changes on pointer move
// and the hover id reaches the layer callback (Requirement 29.4). The brightness itself is a WebGL
// effect: see `layers/vehicle-layer.hover.browser.test.ts` (not run in this session).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TrackWindow } from '@simtj/playback';
import type { MlMap } from '../../../shared/map/maplibre';
import { FakeMap } from '../testing/fake-map';
import { mountCamera, type MountedCamera } from './camera-mount';
const center = { lng: -117.0175, lat: 32.525 };
/** Pixels to degrees in the fake map's projection (1e6 px per degree). */
const track = (id: string, type: string, dxPx: number) => ({
  vehicleId: id,
  vehicleType: type,
  times: Float64Array.of(0, 100),
  lon: Float64Array.of(center.lng + dxPx / 1e6, center.lng + dxPx / 1e6),
  lat: Float64Array.of(center.lat, center.lat),
  speedMps: Float64Array.of(5, 5),
  headingDeg: Float64Array.of(0, 0),
});
const window: TrackWindow = {
  tracks: [track('car-1', 'passenger', 100), track('bus-1', 'bus', 300)],
  startSimTimeSeconds: 0,
  endSimTimeSeconds: 100,
  chunkIndexes: [1],
};
let mounted: MountedCamera | null = null;
afterEach(() => {
  mounted?.dispose();
  mounted = null;
  FakeMap.instances = [];
});
function mount() {
  const map = new FakeMap({});
  const frames: Array<() => void> = [];
  const setHover = vi.fn();
  mounted = mountCamera({
    map: map as unknown as MlMap,
    clock: {
      snapshot: () =>
        ({
          timeSeconds: 10,
          timeTicks: 0,
          speed: 1,
          loop: false,
          playIntent: false,
          blocked: false,
          isPlaying: false,
          durationSeconds: 100,
        }) as never,
    },
    window: () => window,
    studyBounds: () => [-117.1, 32.4, -116.9, 32.6],
    reducedMotion: () => false,
    nowMs: () => 0,
    writeView: () => undefined,
    announce: () => undefined,
    setSelectedFeature: () => undefined,
    edgeMetrics: () => null,
    roads: () => [],
    groundHeight: () => 0,
    hover: { raf: (fn) => frames.push(fn), caf: () => undefined, setHover },
  });
  const move = (x: number, init: Record<string, unknown> = {}): void => {
    map.canvas.dispatchEvent(
      Object.assign(new Event('pointermove'), { clientX: x, clientY: 0, ...init }),
    );
    for (const fn of frames.splice(0)) fn();
  };
  return { map, setHover, move };
}
describe('hover over the real camera mount (29.4)', () => {
  it('sets a pointer cursor over a car and passes its id to the layer', () => {
    const { map, setHover, move } = mount();
    move(105);
    expect(map.canvas.style.cursor).toBe('pointer');
    expect(setHover).toHaveBeenLastCalledWith('car-1');
  });
  it('uses the default cursor over a bus and hovers nothing', () => {
    const { map, setHover, move } = mount();
    move(302);
    expect(map.canvas.style.cursor).toBe('default');
    expect(setHover).not.toHaveBeenCalled();
  });
  it('restores the map cursor on leave and on dispose', () => {
    const { map, setHover, move } = mount();
    move(100);
    map.canvas.dispatchEvent(new Event('pointerleave'));
    expect(map.canvas.style.cursor).toBe('');
    expect(setHover).toHaveBeenLastCalledWith(null);
    move(100);
    expect(map.canvas.style.cursor).toBe('pointer');
    mounted?.dispose();
    mounted = null;
    expect(map.canvas.style.cursor).toBe('');
  });
  it('does not change the cursor on a touch pointer', () => {
    const { map, move } = mount();
    move(100, { pointerType: 'touch' });
    expect(map.canvas.style.cursor).toBe('');
  });
});
