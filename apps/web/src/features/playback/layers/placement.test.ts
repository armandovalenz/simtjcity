import { describe, expect, it } from 'vitest';
import {
  createPlacement,
  headingToRotationZ,
  localToLngLat,
  lngLatToLocal,
  offsetToFrontBumper,
  scaleAt,
} from './placement';

const ORIGIN = [-117.0175, 32.525] as const;

describe('placement', () => {
  it('puts the origin at local zero', () => {
    const p = createPlacement(ORIGIN);
    const out = new Float64Array(3);
    lngLatToLocal(p, ORIGIN, 0, out);
    expect([...out].map((v) => Math.abs(v) < 1e-6)).toEqual([true, true, true]);
  });

  it('north is +y and east is +x, in metres close to true metres near the origin', () => {
    const p = createPlacement(ORIGIN);
    const out = new Float64Array(3);
    lngLatToLocal(p, [ORIGIN[0], ORIGIN[1] + 0.001], 0, out);
    expect(out[1]).toBeGreaterThan(100);
    expect(Math.abs(out[0] as number)).toBeLessThan(1e-6);
    lngLatToLocal(p, [ORIGIN[0] + 0.001, ORIGIN[1]], 0, out);
    expect(out[0]).toBeGreaterThan(90);
    // 0.001 degree of longitude at 32.5 N is about 93.6 m.
    expect(out[0]).toBeCloseTo(93.6, 0);
  });

  it('scales height like the footprint and scaleAt is 1 at the origin', () => {
    const p = createPlacement(ORIGIN);
    expect(scaleAt(p, ORIGIN)).toBeCloseTo(1, 12);
    const out = new Float64Array(3);
    lngLatToLocal(p, ORIGIN, 10, out);
    expect(out[2]).toBeCloseTo(10, 6);
  });

  it('round trips one point', () => {
    const p = createPlacement(ORIGIN);
    const out = new Float64Array(3);
    lngLatToLocal(p, [-117.02, 32.52], 0, out);
    const [lng, lat] = localToLngLat(p, out);
    expect(lng).toBeCloseTo(-117.02, 9);
    expect(lat).toBeCloseTo(32.52, 9);
  });

  it('turns clockwise headings into negative rotation about z (3.3)', () => {
    expect(headingToRotationZ(90)).toBeCloseTo(-Math.PI / 2, 12);
    expect(headingToRotationZ(0)).toBe(-0);
  });
});

describe('offsetToFrontBumper (3d-sumo-scene 11.3)', () => {
  it('moves the mesh centre length / 2 south for a northbound vehicle', () => {
    const local = new Float64Array([10, 20, 0]);
    offsetToFrontBumper(local, 0, 4.5);
    expect(local[0]).toBeCloseTo(10, 9);
    expect(local[1]).toBeCloseTo(20 - 2.25, 9);
  });

  it('moves west for an eastbound vehicle and scales with each class length', () => {
    for (const length of [2.2, 7.1, 12.0]) {
      const local = new Float64Array([0, 0, 5]);
      offsetToFrontBumper(local, 90, length);
      expect(local[0]).toBeCloseTo(-length / 2, 9);
      expect(local[1]).toBeCloseTo(0, 9);
      expect(local[2]).toBe(5);
    }
  });
});
