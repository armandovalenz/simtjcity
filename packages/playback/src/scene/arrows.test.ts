import { describe, expect, it } from 'vitest';
import { laneOf } from '../testing/scene-arbitraries.js';
import { arrowVariant, laneArrow, pointAlong } from './arrows.js';
import type { NetworkConnection } from './geometry-types.js';
import { localFrame, polylineLengthMeters, toLocal, type Pos } from './local-meters.js';

const f = localFrame(-117, 32.5);
const at = (east: number, north: number): Pos => [
  -117 + east / f.metersPerDegLon,
  32.5 + north / f.metersPerDegLat,
];
const conn = (direction: NetworkConnection['direction']): NetworkConnection => ({
  id: `c-${direction}`,
  fromLaneId: 'E1_0',
  toLaneId: 'E2_0',
  viaLaneId: `c-${direction}`,
  junctionId: 'j',
  shape: {
    type: 'LineString',
    coordinates: [
      [-117, 32.5],
      [-117, 32.5001],
    ],
  },
  direction,
  state: 'M',
  tlsLinkIndex: null,
  tlsId: null,
});

describe('Arrow_Builder', () => {
  it('puts the arrow at 70 % of a 100 m lane (2.3)', () => {
    const lane = laneOf('E1', 0, [at(0, 0), at(0, 100)], 3.2);
    const a = laneArrow(lane, []);
    expect(toLocal(f, a.position)[1]).toBeCloseTo(70, 3);
    expect(a.bearingDeg).toBeCloseTo(0, 6);
    expect(a.variant).toBe('straight');
  });

  it('puts the arrow at the midpoint of a 15 m lane (2.3)', () => {
    const lane = laneOf('E1', 0, [at(0, 0), at(15, 0)], 3.2);
    const a = laneArrow(lane, []);
    expect(toLocal(f, a.position)[0]).toBeCloseTo(7.5, 3);
    expect(a.bearingDeg).toBeCloseTo(90, 6);
  });

  it('maps connection directions to variants (2.4)', () => {
    expect(arrowVariant(['s'])).toBe('straight');
    expect(arrowVariant(['l', 's'])).toBe('mixed');
    expect(arrowVariant(['t'])).toBe('left');
    expect(arrowVariant(['L', 'l'])).toBe('left');
    expect(arrowVariant(['R', 'r'])).toBe('right');
    expect(arrowVariant([])).toBe('straight');
  });

  it('takes the bearing of the segment that holds the position', () => {
    const line = [at(0, 0), at(0, 40), at(40, 40)];
    expect(polylineLengthMeters(line)).toBeCloseTo(80, 3);
    const lane = laneOf('E1', 0, line, 3.2);
    const a = laneArrow(lane, [conn('s')]);
    // 70 % of 80 m is 56 m: 16 m into the eastbound segment.
    expect(a.bearingDeg).toBeCloseTo(90, 6);
    expect(pointAlong(line, 56).segment).toBe(1);
  });
});
