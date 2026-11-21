// Camera_Controller tests over a spy map (21.9, 21.12, 21.15, 21.17 to 21.22, 22.1 to 22.12, 22.17
// to 22.22). The clock is a read-only stub, so a test that touches anything else would not compile.
import { describe, expect, it, vi } from 'vitest';
import {
  createInterpolator,
  type ClockSnapshot,
  type DecodedTrack,
  type EdgeMetricRow,
  type RigLimits,
  type RoadEdge,
  type TrackWindow,
} from '@simtj/playback';
import {
  createCameraController,
  type CameraController,
  type CameraControllerDeps,
  type CameraMapPort,
} from './camera-controller';

const BOUNDS: RigLimits['bounds'] = [-117.03, 32.51, -117.01, 32.53];
const LIMITS: RigLimits = { minZoom: 10, maxZoom: 20, pitchMin: 0, pitchMax: 70, bounds: BOUNDS };

function track(
  id: string,
  lon: number,
  lat: number,
  o: { from?: number; to?: number; speed?: number; heading?: number; type?: string } = {},
): DecodedTrack {
  const from = o.from ?? 0;
  const to = o.to ?? 100;
  return {
    vehicleId: id,
    vehicleType: o.type ?? 'passenger',
    times: Float64Array.from([from, to]),
    lon: Float64Array.from([lon, lon]),
    lat: Float64Array.from([lat, lat]),
    speedMps: Float64Array.from([o.speed ?? 5, o.speed ?? 5]),
    headingDeg: Float64Array.from([o.heading ?? 90, o.heading ?? 90]),
  };
}
const windowOf = (tracks: DecodedTrack[]): TrackWindow => ({
  tracks,
  startSimTimeSeconds: 0,
  endSimTimeSeconds: 100,
  chunkIndexes: [1],
});

interface Spy extends CameraMapPort {
  calls: string[];
  view: { center: [number, number]; zoom: number; bearing: number; pitch: number };
  moveend: (() => void) | null;
}
function spyMap(): Spy {
  const view = { center: [-117.02, 32.52] as [number, number], zoom: 15, bearing: 0, pitch: 60 };
  const spy: Spy = {
    calls: [],
    view,
    moveend: null,
    jumpTo(o) {
      spy.calls.push('jumpTo');
      Object.assign(view, { ...o, center: o.center ?? view.center });
    },
    easeTo(o) {
      spy.calls.push('easeTo');
      Object.assign(view, { ...o, center: o.center ?? view.center });
    },
    panBy() {
      spy.calls.push('panBy');
    },
    getCenter: () => ({ lng: view.center[0], lat: view.center[1] }),
    getZoom: () => view.zoom,
    getBearing: () => view.bearing,
    getPitch: () => view.pitch,
    project: (p) => ({ x: (p[0] + 117.02) * 1e6, y: (32.52 - p[1]) * 1e6 }),
    cameraForBounds: (b) => ({ center: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], zoom: 17 }),
    setMinPitch: vi.fn(),
    setMaxPitch: vi.fn(),
    on(_type, fn) {
      spy.moveend = fn;
    },
    off() {
      spy.moveend = null;
    },
  };
  return spy;
}

interface Harness {
  controller: CameraController;
  map: Spy;
  clock: { time: number; speed: number; calls: string[] };
  announced: string[];
  written: unknown[];
  selected: unknown[];
  reduced: { value: boolean };
  now: { value: number };
}
function harness(
  tracks: DecodedTrack[],
  o: {
    reduced?: boolean;
    edgeMetrics?: EdgeMetricRow[] | null;
    roads?: RoadEdge[];
  } = {},
): Harness {
  const map = spyMap();
  const window = windowOf(tracks);
  const interpolator = createInterpolator(window);
  const clock = { time: 10, speed: 1, calls: [] as string[] };
  const reduced = { value: o.reduced ?? false };
  const now = { value: 0 };
  const announced: string[] = [];
  const written: unknown[] = [];
  const selected: unknown[] = [];
  const deps: CameraControllerDeps = {
    map,
    clock: {
      snapshot: () => {
        clock.calls.push('snapshot');
        return {
          timeTicks: clock.time * 1e6,
          timeSeconds: clock.time,
          speed: clock.speed,
          playIntent: false,
          blocked: false,
          isPlaying: false,
          durationSeconds: 100,
        } as ClockSnapshot;
      },
    },
    interpolator,
    window: () => window,
    limits: () => LIMITS,
    viewport: () => ({ w: 1000, h: 800 }),
    reducedMotion: () => reduced.value,
    nowMs: () => now.value,
    writeView: (v) => written.push(v),
    announce: (key) => announced.push(key),
    setSelectedFeature: (f) => selected.push(f),
    edgeMetrics: () => o.edgeMetrics ?? null,
    roads: () => o.roads ?? [],
  };
  return {
    controller: createCameraController(deps),
    map,
    clock,
    announced,
    written,
    selected,
    reduced,
    now,
  };
}

const NEAR = track('veh-near', -117.0201, 32.5201);
const FAR = track('veh-far', -117.025, 32.525);
const ROAD: RoadEdge = {
  id: 'road1',
  name: 'Avenida Test',
  coords: [
    [-117.02, 32.52],
    [-117.02, 32.522],
  ],
};
const ROW: EdgeMetricRow = {
  edgeId: 'road1',
  meanSpeedMps: 2,
  meanWaitingTimeSeconds: 10,
  occupancyPercent: 40,
};

describe('Camera_Controller: mount and dispose', () => {
  it('sets the pitch limits at mount and writes the view on moveend and on dispose (21.12)', () => {
    const h = harness([NEAR]);
    expect(h.map.setMinPitch).toHaveBeenCalledWith(0);
    expect(h.map.setMaxPitch).toHaveBeenCalledWith(70);
    h.map.moveend?.();
    expect(h.written).toHaveLength(1);
    h.controller.dispose();
    expect(h.written).toHaveLength(2);
    expect(h.map.moveend).toBeNull();
  });

  it('brings a pointer pan that left the bounds back to them on moveend (21.3)', () => {
    const h = harness([NEAR]);
    h.map.view.center = [-116.5, 33];
    h.map.moveend?.();
    expect(h.map.view.center).toEqual([BOUNDS[2], BOUNDS[3]]);
    expect(h.written).toHaveLength(0);
  });

  it('starts free with nothing to resume (21.13)', () => {
    expect(harness([NEAR]).controller.state()).toEqual({ mode: 'free', resumeVehicleId: null });
  });
});

describe('Camera_Controller: reduced motion (21.9)', () => {
  it('never calls easeTo for any public method, and calls only jumpTo or panBy', () => {
    const h = harness([NEAR, FAR], { reduced: true, edgeMetrics: [ROW], roads: [ROAD] });
    const c = h.controller;
    c.perform({ kind: 'rotate', degrees: 15 });
    c.perform({ kind: 'pan', dxViewport: 0.2, dyViewport: 0 });
    c.perform({ kind: 'zoom', delta: 0.5 });
    c.perform({ kind: 'reset' });
    c.applyPreset('overview');
    c.applyPreset('streetLevel');
    c.applyPreset('topDown');
    c.centerOn([-117.02, 32.52]);
    c.startFollowNearest();
    c.onFrame(0.016, 1);
    c.resumeFollow();
    c.showBusiestArea();
    c.orbitBy(10, 10);
    c.panByPixels(5, 5);
    h.map.view.center = [-116.5, 33];
    h.map.moveend?.();
    expect(h.map.calls.length).toBeGreaterThan(5);
    expect(h.map.calls.filter((x) => x === 'easeTo')).toEqual([]);
    expect(new Set(h.map.calls)).toEqual(new Set(['jumpTo', 'panBy']));
  });

  it('eases (at most the ease duration) when motion is not reduced', () => {
    const h = harness([NEAR]);
    h.controller.perform({ kind: 'rotate', degrees: 15 });
    expect(h.map.calls).toEqual(['easeTo']);
  });
});

describe('Camera_Controller: clock and label isolation (21.15)', () => {
  it('only ever calls snapshot on the clock across a scripted session', () => {
    const h = harness([NEAR, FAR], { edgeMetrics: [ROW], roads: [ROAD] });
    const c = h.controller;
    c.startFollowNearest();
    c.onFrame(0.016, 4);
    c.onSeek();
    c.perform({ kind: 'zoom', delta: 1 });
    c.applyPreset('topDown');
    c.showBusiestArea();
    expect(new Set(h.clock.calls)).toEqual(new Set(['snapshot']));
    expect(h.clock.time).toBe(10);
  });
});

describe('Camera_Controller: follow (22.1 to 22.12)', () => {
  it('follows the nearest vehicle to the map center, ties by ascending vehicleId', () => {
    const a = track('veh-b', -117.02, 32.5205);
    const b = track('veh-a', -117.02, 32.5205);
    const h = harness([a, b, FAR]);
    h.controller.startFollowNearest();
    expect(h.controller.state()).toEqual({ mode: 'follow', vehicleId: 'veh-a' });
  });

  it('places the camera behind and above: bearing = heading, follow pitch, zoom unchanged', () => {
    const h = harness([track('v1', -117.02, 32.52, { heading: 135 })]);
    h.controller.startFollow('v1');
    expect(h.map.view.bearing).toBeCloseTo(135, 6);
    expect(h.map.view.pitch).toBe(55);
    expect(h.map.view.zoom).toBe(15);
    expect(h.announced).toEqual(['playback.announce.camera.followStarted']);
  });

  it('a pan ends follow and shows Resume follow; zoom, rotate and tilt keep following', () => {
    const h = harness([NEAR]);
    h.controller.startFollow('veh-near');
    h.controller.perform({ kind: 'zoom', delta: 1 });
    h.controller.perform({ kind: 'rotate', degrees: 15 });
    h.controller.perform({ kind: 'tilt', degrees: 5 });
    expect(h.controller.state().mode).toBe('follow');
    h.controller.perform({ kind: 'pan', dxViewport: 0.2, dyViewport: 0 });
    expect(h.controller.state()).toEqual({ mode: 'free', resumeVehicleId: 'veh-near' });
    h.controller.resumeFollow();
    expect(h.controller.state()).toEqual({ mode: 'follow', vehicleId: 'veh-near' });
  });

  it('a pointer drag ends follow too', () => {
    const h = harness([NEAR]);
    h.controller.startFollow('veh-near');
    h.controller.notifyDragStart();
    h.controller.orbitBy(10, 0);
    expect(h.controller.state()).toEqual({ mode: 'free', resumeVehicleId: 'veh-near' });
  });

  it('Resume follow with the vehicle gone hides the button and announces the loss', () => {
    const gone = track('veh-gone', -117.02, 32.52, { from: 0, to: 20 });
    const h = harness([gone]);
    h.controller.startFollow('veh-gone');
    h.controller.perform({ kind: 'pan', dxViewport: 0.2, dyViewport: 0 });
    h.clock.time = 50;
    h.controller.resumeFollow();
    expect(h.controller.state()).toEqual({ mode: 'free', resumeVehicleId: null });
    expect(h.announced).toContain('playback.announce.camera.targetLost');
  });

  it('a seek cuts with jumpTo and a seek that removes the target ends follow', () => {
    const gone = track('veh-gone', -117.02, 32.52, { from: 0, to: 20 });
    const h = harness([gone, NEAR]);
    h.controller.startFollow('veh-gone');
    h.map.calls.length = 0;
    h.clock.time = 12;
    h.controller.onSeek();
    h.controller.onFrame(0.016, 1);
    expect(h.map.calls).toEqual(['jumpTo']);
    h.clock.time = 60;
    h.controller.onSeek();
    expect(h.controller.state()).toEqual({ mode: 'free', resumeVehicleId: null });
    expect(h.announced.filter((a) => a === 'playback.announce.camera.targetLost')).toHaveLength(1);
  });

  it('a target leaving the scene returns to free, keeps the camera and announces once', () => {
    const leaves = track('veh-x', -117.02, 32.52, { from: 0, to: 20 });
    const h = harness([leaves]);
    h.controller.startFollow('veh-x');
    h.map.calls.length = 0;
    h.clock.time = 30;
    h.controller.onFrame(0.016, 1);
    h.controller.onFrame(0.016, 1);
    expect(h.map.calls).toEqual([]);
    expect(h.controller.state().mode).toBe('free');
    expect(h.announced.filter((a) => a === 'playback.announce.camera.targetLost')).toHaveLength(1);
  });

  it('under reduced motion re-centers at most once per wall second', () => {
    const h = harness([NEAR], { reduced: true });
    h.controller.startFollow('veh-near');
    h.map.calls.length = 0;
    // Nothing moves while the target stays inside the Deadzone.
    h.controller.onFrame(0.016, 1);
    expect(h.map.calls.every((c) => c === 'jumpTo')).toBe(true);
    h.map.view.center = [-117.0201 + 0.0005, 32.5201];
    h.now.value = 10_000;
    h.map.calls.length = 0;
    h.controller.onFrame(0.016, 1);
    const firstRecenter = h.map.calls.length;
    h.map.view.center = [-117.0201 + 0.0005, 32.5201];
    h.now.value = 10_500;
    h.map.calls.length = 0;
    h.controller.onFrame(0.016, 1);
    expect(h.map.calls.length).toBeLessThanOrEqual(firstRecenter);
    expect(h.map.calls.every((c) => c === 'jumpTo')).toBe(true);
  });

  it('starts follow only from an explicit user call: frames alone move nothing (22.12)', () => {
    const h = harness([NEAR]);
    h.controller.onFrame(0.016, 1);
    h.controller.onSeek();
    h.controller.refreshRanking();
    expect(h.map.calls).toEqual([]);
    expect(h.controller.state().mode).toBe('free');
  });

  it('takes the same wall step at 16x as at 1x: the speed only picks the rate (21.18)', () => {
    const moving = track('veh-m', -117.02, 32.52, { speed: 12 });
    const run = (speed: number): [number, number] => {
      const h = harness([moving]);
      h.controller.startFollow('veh-m');
      h.map.calls.length = 0;
      h.controller.onFrame(0.016, speed);
      return [h.map.view.center[0], h.map.view.center[1]];
    };
    // A scaled delta would be 0.256 s at 16x and, with the 0.1 s cap, a visible jump; the wall
    // delta leaves both within the Deadzone of the start.
    expect(run(16)[0]).toBeCloseTo(run(1)[0], 5);
  });
});

describe('Camera_Controller: presets (21.20)', () => {
  it('sets the documented pitch, zoom and bearing and announces once per preset', () => {
    const h = harness([NEAR]);
    h.controller.applyPreset('topDown');
    expect(h.map.view).toMatchObject({ pitch: 0, bearing: 0 });
    h.controller.applyPreset('streetLevel');
    expect(h.map.view).toMatchObject({ pitch: 70, zoom: 18 });
    h.controller.applyPreset('overview');
    expect(h.map.view).toMatchObject({ pitch: 30, bearing: 0 });
    expect(h.announced).toEqual([
      'playback.announce.camera.preset',
      'playback.announce.camera.preset',
      'playback.announce.camera.preset',
    ]);
  });

  it('reports no visible vehicle when none is active at the clock time', () => {
    const h = harness([track('v', -117.02, 32.52, { from: 0, to: 5 })]);
    expect(h.controller.hasVisibleVehicle()).toBe(false);
    h.clock.time = 2;
    expect(h.controller.hasVisibleVehicle()).toBe(true);
  });
});

describe('Camera_Controller: show busiest area (22.17 to 22.22)', () => {
  const stoppedTrio = ['s1', 's2', 's3'].map((id, i) =>
    track(id, -117.019 + i * 0.00002, 32.5215, { speed: 0 }),
  );

  it('picks a stopped cluster at a time with stopped vehicles and leaves selectedFeature alone', () => {
    const h = harness(stoppedTrio, { edgeMetrics: [ROW], roads: [ROAD] });
    h.controller.showBusiestArea();
    expect(h.controller.state()).toEqual({ mode: 'focus', targetId: 'cluster:s1' });
    expect(h.controller.reason()?.key).toBe('focus.reason.cluster');
    expect(h.selected).toEqual([]);
    expect(h.map.calls).toEqual(['easeTo']);
  });

  it('falls back to the slowest edge with the edge reason and sets selectedFeature', () => {
    const h = harness([NEAR], { edgeMetrics: [ROW], roads: [ROAD] });
    h.controller.showBusiestArea();
    expect(h.controller.reason()?.key).toBe('focus.reason.slowest');
    expect(h.controller.reason()?.target.value).toBe(ROW.meanSpeedMps);
    expect(h.selected).toEqual([{ kind: 'edge', id: 'road1' }]);
  });

  it('does nothing, and reports it unavailable, with no metrics and no cluster', () => {
    const h = harness([NEAR]);
    expect(h.controller.canShowBusiest()).toBe(false);
    h.controller.showBusiestArea();
    expect(h.map.calls).toEqual([]);
    expect(h.controller.state().mode).toBe('free');
  });

  it('ends follow, keeps bearing and pitch, and clears the reason when the user moves', () => {
    const h = harness([NEAR], { edgeMetrics: [ROW], roads: [ROAD] });
    h.controller.startFollow('veh-near');
    h.controller.showBusiestArea();
    expect(h.controller.state().mode).toBe('focus');
    expect(h.map.view.pitch).toBe(55);
    h.controller.perform({ kind: 'zoom', delta: 1 });
    expect(h.controller.state().mode).toBe('free');
    expect(h.controller.reason()).toBeNull();
  });

  it('moves nothing until the button is used (22.12)', () => {
    const h = harness(stoppedTrio, { edgeMetrics: [ROW], roads: [ROAD] });
    h.controller.refreshRanking();
    expect(h.controller.canShowBusiest()).toBe(true);
    expect(h.map.calls).toEqual([]);
  });
});

describe('Camera_Controller: follow waits for the start ease to end (22.7)', () => {
  it('does not jumpTo over a running ease after its nominal duration, and follows once moveend fires', () => {
    const h = harness([NEAR]);
    h.controller.startFollow('veh-near');
    expect(h.map.calls).toEqual(['easeTo']);
    // Past the nominal ease duration, but the map has not reported the end of the ease yet.
    h.now.value = 1600;
    h.controller.onFrame(0.016, 1);
    expect(h.map.calls).toEqual(['easeTo']);
    h.map.moveend?.();
    h.now.value = 1700;
    h.controller.onFrame(0.016, 1);
    h.controller.onFrame(0.016, 1);
    expect(h.map.calls).toContain('jumpTo');
  });

  it('stops waiting after the safety deadline when moveend never arrives', () => {
    const h = harness([NEAR]);
    h.controller.startFollow('veh-near');
    h.now.value = 10_000;
    h.controller.onFrame(0.016, 1);
    h.controller.onFrame(0.016, 1);
    expect(h.map.calls).toContain('jumpTo');
  });
});

describe('Camera_Controller: pointer helpers (21.17)', () => {
  it('orbit changes bearing and pitch within the limits; pan uses panBy without animation', () => {
    const h = harness([NEAR]);
    h.controller.orbitBy(20, 10);
    expect(h.map.view.bearing).toBe(10);
    expect(h.map.view.pitch).toBe(55);
    h.controller.orbitBy(0, -1000);
    expect(h.map.view.pitch).toBe(70);
    h.controller.panByPixels(5, 5);
    expect(h.map.calls).toEqual(['jumpTo', 'jumpTo', 'panBy']);
  });
});
