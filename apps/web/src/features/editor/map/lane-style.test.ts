// Requirement 26.3: the lane width expression makes a lane's drawn width match its meters.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  LANE_MIN_ZOOM,
  laneWidthExpression,
  METERS_PER_PIXEL_Z0,
  pixelsPerMeter,
} from './lane-style';

type Stop = ['*', ['get', string], number] | ['+', ['*', ['get', string], number], number];
const stopValue = (stop: Stop, meters: number): number =>
  stop[0] === '+' ? meters * stop[1][2] + stop[2] : meters * stop[2];

/** MapLibre's `interpolate` with `['exponential', base]` between two stops, evaluated by hand. */
function evaluate(expr: unknown[], meters: number, zoom: number): number {
  const [name, curve, input, z0, o0, z1, o1] = expr as [
    string,
    ['exponential', number],
    ['zoom'],
    number,
    Stop,
    number,
    Stop,
  ];
  expect(name).toBe('interpolate');
  expect(curve).toEqual(['exponential', 2]);
  expect(input).toEqual(['zoom']);
  const base = curve[1];
  const t = (base ** (zoom - z0) - 1) / (base ** (z1 - z0) - 1);
  const a = stopValue(o0, meters);
  const b = stopValue(o1, meters);
  return a + (b - a) * t;
}

describe('Feature: 2d-editor lane width in meters (Requirement 26.3)', () => {
  it('happy path: a 3.2 m lane at Tijuana latitude is about 3 px at zoom 16 and doubles per zoom', () => {
    const lat = 32.5;
    const at16 = evaluate(laneWidthExpression(lat), 3.2, 16);
    expect(at16).toBeCloseTo(
      3.2 / ((METERS_PER_PIXEL_Z0 * Math.cos((lat * Math.PI) / 180)) / 2 ** 16),
      9,
    );
    expect(at16).toBeGreaterThan(2.9);
    expect(at16).toBeLessThan(3.4);
    expect(evaluate(laneWidthExpression(lat), 3.2, 17) / at16).toBeCloseTo(2, 9);
  });

  it('extraPx adds the same pixels at every zoom (casing and glow keep a constant margin)', () => {
    const lat = 32.5;
    for (const zoom of [LANE_MIN_ZOOM, 18.5, 21]) {
      const plain = evaluate(laneWidthExpression(lat), 3.2, zoom);
      const cased = evaluate(laneWidthExpression(lat, { extraPx: 2 }), 3.2, zoom);
      expect(cased - plain).toBeCloseTo(2, 9);
    }
  });

  it('factor -0.5 gives the offset of a lane boundary: half the width, to the left', () => {
    const lat = 32.5;
    expect(evaluate(laneWidthExpression(lat, { factor: -0.5 }), 3.2, 18)).toBeCloseTo(
      -0.5 * evaluate(laneWidthExpression(lat), 3.2, 18),
      9,
    );
  });

  it('`when` gates the width inside the stop outputs, so zoom stays at the top level', () => {
    const expr = laneWidthExpression(32.5, { extraPx: 8, when: ['any', true] });
    expect(expr.slice(0, 3)).toEqual(['interpolate', ['exponential', 2], ['zoom']]);
    expect(JSON.stringify(expr[4])).toContain('"case"');
    expect(JSON.stringify(expr[6])).toContain('"case"');
  });

  it('reads the width from the feature property `widthMeters` and uses the base-2 curve', () => {
    const expr = laneWidthExpression(32.5);
    expect(JSON.stringify(expr)).toContain('["get","widthMeters"]');
    expect(expr.slice(0, 3)).toEqual(['interpolate', ['exponential', 2], ['zoom']]);
  });

  // Validates: Requirements 26.3
  it('FOR ALL latitude, zoom and lane width, the drawn pixels span the lane meters on the ground', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -60, max: 60, noNaN: true }),
        fc.double({ min: 14, max: 22, noNaN: true }),
        fc.double({ min: 0.5, max: 12, noNaN: true }),
        (lat, zoom, meters) => {
          const px = evaluate(laneWidthExpression(lat), meters, zoom);
          const groundMetersPerPixel =
            (METERS_PER_PIXEL_Z0 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
          expect(px * groundMetersPerPixel).toBeCloseTo(meters, 6);
          expect(px).toBeCloseTo(meters * pixelsPerMeter(zoom, lat), 6);
        },
      ),
    );
  });
});
