import { describe, expect, it } from 'vitest';
import {
  buildRibbon,
  DEFAULT_LANE_WIDTH_METERS,
  FLOW_MAX_RATE_MPS,
  FLOW_MIN_RATE_MPS,
  flowOffsetMeters,
  flowRateForSpeed,
  flowStyleFor,
  hexToRgb01,
  laneStrips,
  RIBBON_INSET_METERS,
  FLOW_EMPHASIS_FAR_ZOOM,
  FLOW_EMPHASIS_NEAR_ZOOM,
  flowZoomEmphasis,
  VEHICLE_FAR_OPACITY,
  vehicleOpacityForZoom,
} from './congestion-flow.js';
import fc from 'fast-check';
import { DEFAULT_CONGESTION_RAMP, colorForValue } from './congestion-ramp.js';
import { localFrame, toLocal, type Pos } from './scene/local-meters.js';

// 120 m due east from a point in Zona Río (about 0.0012879 degrees of longitude per 120 m).
const ORIGIN: Pos = [-117.0, 32.53];
const eastEnd = (meters: number): Pos => {
  const f = localFrame(ORIGIN[0], ORIGIN[1]);
  return [ORIGIN[0] + meters / f.metersPerDegLon, ORIGIN[1]];
};
const EAST: Pos[] = [ORIGIN, eastEnd(120)];

function localOf(
  mesh: NonNullable<ReturnType<typeof buildRibbon>>,
): Array<readonly [number, number]> {
  const f = localFrame(ORIGIN[0], ORIGIN[1]);
  return mesh.positions.map((p) => toLocal(f, p));
}

const must = <T>(x: T | null | undefined): T => {
  if (x === null || x === undefined) throw new Error('expected a value');
  return x;
};

describe('lane strips', () => {
  it('has lanes x lane width in total, each strip inset from its lane edges', () => {
    const strips = laneStrips(3);
    expect(strips).toHaveLength(3);
    for (const s of strips) {
      expect(s.widthMeters).toBeCloseTo(DEFAULT_LANE_WIDTH_METERS - 2 * RIBBON_INSET_METERS, 9);
    }
    // Centred on the edge shape, lane 0 rightmost (negative offset = right of travel).
    expect(strips.map((s) => s.offsetMeters)).toEqual([-3.2, 0, 3.2]);
    const outerLeft = must(strips[2]).offsetMeters + must(strips[2]).widthMeters / 2;
    expect(outerLeft).toBeCloseTo((3 * DEFAULT_LANE_WIDTH_METERS) / 2 - RIBBON_INSET_METERS, 9);
  });
  it('treats a missing or invalid lane count as one lane', () => {
    expect(laneStrips(0)).toHaveLength(1);
    expect(laneStrips(Number.NaN)).toHaveLength(1);
  });
});

describe('buildRibbon', () => {
  it('is a flat ribbon of the requested width along the line', () => {
    const mesh = buildRibbon(EAST, 2.7);
    expect(mesh).not.toBeNull();
    const pts = localOf(must(mesh));
    const ys = pts.map((p) => p[1]);
    // Due east: the lateral extent is the width, centred on the line.
    expect(Math.max(...ys)).toBeCloseTo(1.35, 2);
    expect(Math.min(...ys)).toBeCloseTo(-1.35, 2);
  });
  it('shifts to the left of travel for a positive offset and to the right for a negative one', () => {
    const left = localOf(must(buildRibbon(EAST, 2, 3)));
    const right = localOf(must(buildRibbon(EAST, 2, -3)));
    expect(Math.min(...left.map((p) => p[1]))).toBeGreaterThan(1.9);
    expect(Math.max(...right.map((p) => p[1]))).toBeLessThan(-1.9);
  });
  it('increases u in the direction of travel and keeps v within [-1, 1]', () => {
    const mesh = must(buildRibbon(EAST, 2.7));
    const f = localFrame(ORIGIN[0], ORIGIN[1]);
    const pts = mesh.positions.map((p) => toLocal(f, p));
    // u grows with eastward x on every vertex.
    const order = pts
      .map((p, i) => [p[0], mesh.u[i] as number] as const)
      .sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < order.length; i += 1) {
      expect(must(order[i])[1]).toBeGreaterThanOrEqual(must(order[i - 1])[1] - 1e-6);
    }
    for (const v of mesh.v) expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });
  it('reverses u when the line is reversed, so the direction comes from the network', () => {
    const forward = must(buildRibbon(EAST, 2));
    const backward = must(buildRibbon([...EAST].reverse(), 2));
    const fx = localOf(forward);
    const bx = localOf(backward);
    const bodyIndex = (m: typeof forward, pts: typeof fx, pick: 'min' | 'max'): number => {
      const xs = pts.map((p) => p[0]);
      const x = pick === 'min' ? Math.min(...xs) : Math.max(...xs);
      return xs.indexOf(x);
    };
    expect(forward.u[bodyIndex(forward, fx, 'min')]).toBeLessThan(
      forward.u[bodyIndex(forward, fx, 'max')] as number,
    );
    expect(backward.u[bodyIndex(backward, bx, 'min')]).toBeGreaterThan(
      backward.u[bodyIndex(backward, bx, 'max')] as number,
    );
  });
  it('stays inside the line: rounded ends never pass the end points', () => {
    const mesh = must(buildRibbon(EAST, 2.7));
    const xs = localOf(mesh).map((p) => p[0]);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(-1e-6);
    expect(Math.max(...xs)).toBeLessThanOrEqual(120 + 1e-6);
    // The ends are rounded: the extreme x belongs to a tip (v = 0), not to a square corner.
    const tip = mesh.v[xs.indexOf(Math.max(...xs))] as number;
    expect(Math.abs(tip)).toBeLessThan(1e-6);
  });
  it('winds every triangle counter-clockwise seen from above', () => {
    const mesh = must(
      buildRibbon([ORIGIN, eastEnd(60), [eastEnd(60)[0], ORIGIN[1] + 0.0005]], 2.7),
    );
    const pts = localOf(mesh);
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map(
        (k) => pts[mesh.indices[i + k] as number] as readonly [number, number],
      );
      const [pa, pb, pc] = [must(a), must(b), must(c)];
      const area = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
      expect(area).toBeGreaterThanOrEqual(-1e-9);
    }
  });
  it('gives no ribbon for a degenerate or very short line', () => {
    expect(buildRibbon([], 2)).toBeNull();
    expect(buildRibbon([ORIGIN, ORIGIN], 2)).toBeNull();
    expect(buildRibbon([ORIGIN, eastEnd(1.2)], 2)).toBeNull();
  });
});

describe('flow motion', () => {
  it('maps speed to a clamped, proportional rate', () => {
    expect(flowRateForSpeed(0)).toBe(FLOW_MIN_RATE_MPS);
    expect(flowRateForSpeed(5)).toBe(5);
    expect(flowRateForSpeed(11)).toBe(11);
    expect(flowRateForSpeed(500)).toBe(FLOW_MAX_RATE_MPS);
    expect(flowRateForSpeed(undefined)).toBe(FLOW_MIN_RATE_MPS);
  });
  it('is dense, slow and pulsing at the congested end and sparse, fast and steady when free', () => {
    const free = flowStyleFor(0, 4, 13);
    const congested = flowStyleFor(3, 4, 1.8);
    expect(free.rateMps).toBeGreaterThan(congested.rateMps);
    expect(free.spacingMeters).toBeGreaterThan(congested.spacingMeters);
    expect(free.pulse).toBe(0);
    expect(congested.pulse).toBe(1);
  });
  it('does not animate an edge without data', () => {
    expect(flowStyleFor(undefined, 4, 10)).toEqual({
      animated: false,
      rateMps: 0,
      spacingMeters: 0,
      pulse: 0,
    });
  });
  it('holds still when the clock holds still and is zero with reduced motion', () => {
    const style = flowStyleFor(1, 4, 8);
    expect(flowOffsetMeters(style, 120, false)).toBe(flowOffsetMeters(style, 120, false));
    expect(flowOffsetMeters(style, 121, false)).toBeGreaterThan(
      flowOffsetMeters(style, 120, false),
    );
    expect(flowOffsetMeters(style, 120, true)).toBe(0);
    expect(flowOffsetMeters(flowStyleFor(undefined, 4, 8), 120, false)).toBe(0);
  });
});

describe('legend colors are unchanged', () => {
  it('keeps the class to color mapping and thresholds of the ramp', () => {
    expect(DEFAULT_CONGESTION_RAMP.levels.map((l) => [l.from, l.color])).toEqual([
      [0, '#6EF0A0'],
      [2, '#F5C542'],
      [10, '#FF8A3D'],
      [25, '#FF4D5E'],
    ]);
    expect(colorForValue(DEFAULT_CONGESTION_RAMP, undefined)).toBe('#9E9E9E');
  });
  it('converts a legend hex to the exact sRGB components', () => {
    expect(hexToRgb01('#FF4D5E')).toEqual([255 / 255, 77 / 255, 94 / 255]);
  });
});

describe('zoom emphasis', () => {
  it('is 0 close up, 1 zoomed out, and the vehicle opacity mirrors it', () => {
    expect(flowZoomEmphasis(FLOW_EMPHASIS_NEAR_ZOOM)).toBe(0);
    expect(flowZoomEmphasis(22)).toBe(0);
    expect(flowZoomEmphasis(FLOW_EMPHASIS_FAR_ZOOM)).toBe(1);
    expect(flowZoomEmphasis(12)).toBe(1);
    expect(vehicleOpacityForZoom(22)).toBe(1);
    expect(vehicleOpacityForZoom(12)).toBeCloseTo(VEHICLE_FAR_OPACITY, 12);
  });
  it('treats a non-finite zoom as the close-up look, except -Infinity', () => {
    expect(flowZoomEmphasis(Number.NaN)).toBe(0);
    expect(flowZoomEmphasis(Number.POSITIVE_INFINITY)).toBe(0);
    expect(flowZoomEmphasis(Number.NEGATIVE_INFINITY)).toBe(1);
    expect(vehicleOpacityForZoom(Number.NaN)).toBe(1);
  });
  it('Property: emphasis is in [0, 1] and non-increasing in zoom; vehicle opacity the reverse', () => {
    const zoom = fc.double({ min: 0, max: 24, noNaN: true, noDefaultInfinity: true });
    fc.assert(
      fc.property(zoom, zoom, (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const eLo = flowZoomEmphasis(lo);
        const eHi = flowZoomEmphasis(hi);
        expect(eLo).toBeGreaterThanOrEqual(0);
        expect(eLo).toBeLessThanOrEqual(1);
        expect(eHi).toBeLessThanOrEqual(eLo);
        const vLo = vehicleOpacityForZoom(lo);
        const vHi = vehicleOpacityForZoom(hi);
        expect(vLo).toBeGreaterThanOrEqual(VEHICLE_FAR_OPACITY - 1e-12);
        expect(vHi).toBeLessThanOrEqual(1);
        expect(vHi).toBeGreaterThanOrEqual(vLo);
      }),
    );
  });
});

describe('ribbon spread (zoom widening)', () => {
  it('moves body vertices outward along the normal by one metre per metre of growth', () => {
    const mesh = must(buildRibbon(EAST, 2, 0));
    expect(mesh.spread).toHaveLength(2 * mesh.positions.length);
    // Due east, the left (v = +1) body vertex spreads north and the right one south.
    const left = mesh.v.indexOf(1);
    const right = mesh.v.indexOf(-1);
    expect(mesh.spread[2 * left]).toBeCloseTo(0, 6);
    expect(mesh.spread[2 * left + 1]).toBeCloseTo(1, 6);
    expect(mesh.spread[2 * right + 1]).toBeCloseTo(-1, 6);
    // Every vertex moves at most a little over one metre per metre (miters are limited).
    for (let i = 0; i < mesh.positions.length; i += 1) {
      const s = Math.hypot(mesh.spread[2 * i] as number, mesh.spread[2 * i + 1] as number);
      expect(s).toBeLessThanOrEqual(2 + 1e-9);
    }
  });
});
