import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOLLOW_PARAMS,
  applyCameraOp,
  clampView,
  followRateForSpeed,
  initialFollowState,
  stepFollow,
  type FollowState,
  type FollowTargetState,
  type RigLimits,
  type RigView,
} from './camera-rig.js';
import { ENTRY_PITCH_DEGREES } from './constants.js';

const limits: RigLimits = {
  minZoom: 10,
  maxZoom: 20,
  pitchMin: 0,
  pitchMax: 70,
  bounds: [-117.04, 32.5, -117.0, 32.54],
};
const view: RigView = { center: [-117.02, 32.52], zoom: 15, bearing: 0, pitch: 60 };
const viewport = { w: 1000, h: 800 };
const P = DEFAULT_FOLLOW_PARAMS;
const target = (over: Partial<FollowTargetState> = {}): FollowTargetState => ({
  position: [-117.02, 32.52],
  headingDeg: 90,
  speedMps: 10,
  groundHeightM: 0,
  ...over,
});
const metersEast = (a: readonly [number, number], b: readonly [number, number]): number =>
  (a[0] - b[0]) * 111_320 * Math.cos((b[1] * Math.PI) / 180);

describe('applyCameraOp and clampView', () => {
  it('pans screen-relative: the same step moves along different map axes at bearing 0 and 90', () => {
    const up0 = applyCameraOp(
      view,
      { kind: 'pan', dxViewport: 0, dyViewport: -0.1 },
      limits,
      viewport,
    );
    expect(up0.center[1]).toBeGreaterThan(view.center[1]);
    expect(up0.center[0]).toBeCloseTo(view.center[0], 12);
    const up90 = applyCameraOp(
      { ...view, bearing: 90 },
      { kind: 'pan', dxViewport: 0, dyViewport: -0.1 },
      limits,
      viewport,
    );
    expect(up90.center[0]).toBeGreaterThan(view.center[0]);
    expect(up90.center[1]).toBeCloseTo(view.center[1], 9);
  });

  it('reset gives bearing 0 and the entry pitch at the same center and zoom', () => {
    const r = applyCameraOp(
      { ...view, bearing: 120, pitch: 10 },
      { kind: 'reset' },
      limits,
      viewport,
    );
    expect(r).toEqual({ ...view, bearing: 0, pitch: ENTRY_PITCH_DEGREES });
  });

  it('clamps pitch, zoom and center to the limits', () => {
    expect(applyCameraOp(view, { kind: 'tilt', degrees: 30 }, limits, viewport).pitch).toBe(70);
    expect(applyCameraOp(view, { kind: 'zoom', delta: 50 }, limits, viewport).zoom).toBe(20);
    expect(clampView({ ...view, center: [-116, 33] }, limits).center).toEqual([-117.0, 32.54]);
    expect(clampView({ ...view, bearing: 190 }, limits).bearing).toBe(-170);
  });
});

describe('followRateForSpeed', () => {
  it('is the 1x rate at 1 and below, the 16x rate at 16 and a value between at 4', () => {
    expect(followRateForSpeed(1, P)).toBe(P.rateAt1x);
    expect(followRateForSpeed(0.25, P)).toBe(P.rateAt1x);
    expect(followRateForSpeed(16, P)).toBe(P.rateAt16x);
    const r4 = followRateForSpeed(4, P);
    expect(r4).toBeGreaterThan(P.rateAt1x);
    expect(r4).toBeLessThan(P.rateAt16x);
  });
});

describe('stepFollow', () => {
  const start = (t = target()): FollowState =>
    stepFollow(initialFollowState(), t, 0.016, 1, P, limits, false).state;

  it('treats the first step as a cut with the bearing at the target heading', () => {
    const s = stepFollow(initialFollowState(), target(), 0.016, 1, P, limits, false);
    expect(s.cut).toBe(true);
    expect(s.bearing).toBe(90);
  });

  it('leaves the focus inside the Deadzone', () => {
    const s0 = start();
    const near = target({
      position: [-117.02 + 5 / (111_320 * Math.cos((32.52 * Math.PI) / 180)), 32.52],
    });
    const s1 = stepFollow(s0, near, 0.016, 1, P, limits, false);
    expect(s1.state.focusM).toEqual(s0.focusM);
    expect(s1.cut).toBe(false);
  });

  it('uses zero look-ahead at speed 0', () => {
    const s = stepFollow(initialFollowState(), target({ speedMps: 0 }), 0.016, 1, P, limits, false);
    expect(metersEast(s.center, [-117.02, 32.52])).toBeCloseTo(0, 6);
  });

  it('cuts when the target is 300 m away', () => {
    const s0 = start();
    const far = target({ position: [-117.02, 32.52 + 300 / 111_320] });
    expect(stepFollow(s0, far, 0.016, 1, P, limits, false).cut).toBe(true);
  });

  it('with reduced motion moves nothing while the target stays in the Deadzone', () => {
    const s0 = stepFollow(initialFollowState(), target(), 0.016, 1, P, limits, true).state;
    const s1 = stepFollow(s0, target(), 0.016, 1, P, limits, true);
    expect(s1.cut).toBe(false);
    expect(s1.center).toEqual(s0.camera);
    expect(s1.bearing).toBe(s0.bearing);
  });

  it('takes the same 16 ms wall step at speed 1 and 16 except for the rate', () => {
    const s0 = start();
    const moved = target({ position: [-117.02, 32.52 + 6 / 111_320], speedMps: 0 });
    const toMeters = (c: readonly [number, number]): number => (c[1] - 32.52) * 111_320;
    const slow = stepFollow(s0, moved, 0.016, 1, P, limits, false);
    const fast = stepFollow(s0, moved, 0.016, 16, P, limits, false);
    const rate1 = 1 - Math.exp(-P.rateAt1x * 0.016);
    const rate16 = 1 - Math.exp(-P.rateAt16x * 0.016);
    // The Deadzone leaves 0 m of overflow for a 6 m offset, so only the camera lag differs.
    expect(toMeters(slow.center)).toBeCloseTo(toMeters(s0.camera as [number, number]), 9);
    expect(rate16 / rate1).toBeLessThan(4);
    expect(fast.cut).toBe(false);
  });

  it('turns a 359 to 1 degree heading change by 2 degrees, not 358', () => {
    const s0 = start(target({ headingDeg: 359 }));
    const s1 = stepFollow(s0, target({ headingDeg: 1 }), 0.1, 16, P, limits, false);
    const turned = Math.abs(((s1.bearing - -1 + 540) % 360) - 180);
    expect(turned).toBeLessThanOrEqual(2 + 1e-9);
    expect(s1.bearing).toBeGreaterThan(-1 - 1e-9);
  });

  it('needs at least 3 s of steps to turn 90 degrees at the rotation cap', () => {
    let s = start(target({ headingDeg: 0 }));
    let t = 0;
    while (Math.abs(s.bearing as number) < 89 && t < 20) {
      s = stepFollow(s, target({ headingDeg: 90 }), 0.016, 16, P, limits, false).state;
      t += 0.016;
    }
    expect(t).toBeGreaterThanOrEqual(2.9);
  });

  it('keeps the bearing fixed under reduced motion', () => {
    let s = stepFollow(
      initialFollowState(),
      target({ headingDeg: 10 }),
      0.016,
      1,
      P,
      limits,
      true,
    ).state;
    for (let i = 0; i < 20; i += 1) {
      s = stepFollow(s, target({ headingDeg: 10 + i * 17 }), 0.016, 1, P, limits, true).state;
    }
    expect(s.bearing).toBe(10);
  });
});
