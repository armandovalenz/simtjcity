import { describe, expect, it } from 'vitest';
import { laneOf } from '../testing/scene-arbitraries.js';
import {
  connectionSurface,
  isMotorLane,
  junctionSurface,
  laneSurface,
  offsetPolyline,
} from './lane-surface.js';
import { localFrame, toLocal, type Pos } from './local-meters.js';

const origin: Pos = [-117.0, 32.5];
/** A point `east` and `north` meters from the origin, as WGS84. */
const at = (east: number, north: number): Pos => {
  const f = localFrame(origin[0], origin[1]);
  return [origin[0] + east / f.metersPerDegLon, origin[1] + north / f.metersPerDegLat];
};

describe('Lane_Surface_Builder', () => {
  it('builds a 3.2 m wide rectangle for a straight 3.2 m lane (1.2)', () => {
    const lane = laneOf('E1', 0, [at(0, 0), at(0, 50)], 3.2);
    const s = laneSurface(lane);
    expect(s.kind).toBe('lane');
    expect(s.motor).toBe(true);
    expect(s.ring[0]).toEqual(s.ring[s.ring.length - 1]);
    const f = localFrame(origin[0], origin[1]);
    const xs = s.ring.map((p) => toLocal(f, p)[0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(3.2, 2);
    const ys = s.ring.map((p) => toLocal(f, p)[1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(50, 2);
  });

  it('flags a lane with an empty allow list or non-motor classes as not motor (1.5)', () => {
    expect(isMotorLane([])).toBe(false);
    expect(isMotorLane(['pedestrian', 'bicycle'])).toBe(false);
    expect(isMotorLane(['bicycle', 'bus'])).toBe(true);
    expect(laneSurface(laneOf('E1', 0, [at(0, 0), at(0, 10)], 3, [])).motor).toBe(false);
  });

  it('returns null for a junction with a null shape (1.4) and a ring otherwise (1.3)', () => {
    const base = {
      junctionId: 'j1',
      type: 'priority' as const,
      position: [-117, 32.5] as [number, number],
      signalized: false,
      tlsId: null,
    };
    expect(junctionSurface({ ...base, shape: null })).toBeNull();
    const ring: [number, number][] = [
      [-117, 32.5],
      [-116.9999, 32.5],
      [-116.9999, 32.5001],
      [-117, 32.5],
    ];
    const s = junctionSurface({ ...base, shape: { type: 'Polygon', coordinates: [ring] } });
    expect(s?.kind).toBe('junction');
    expect(s?.ring).toEqual(ring);
  });

  it('takes the width of the from-lane for a connection surface (1.3)', () => {
    const lane = laneOf('E1', 0, [at(0, 0), at(0, 10)], 4);
    const s = connectionSurface(
      {
        id: ':j_0_0',
        fromLaneId: lane.laneId,
        toLaneId: lane.laneId,
        viaLaneId: ':j_0_0',
        junctionId: 'j',
        shape: { type: 'LineString', coordinates: [[...at(0, 10)], [...at(0, 20)]] },
        direction: 's',
        state: 'M',
        tlsLinkIndex: null,
        tlsId: null,
      },
      lane,
    );
    const f = localFrame(origin[0], origin[1]);
    const xs = s.ring.map((p) => toLocal(f, p)[0]);
    expect(s.kind).toBe('connection');
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(4, 2);
  });

  it('does not spike beyond the mitre limit on a 90 degree bend', () => {
    const line = [at(0, 0), at(0, 30), at(30, 30)];
    const out = offsetPolyline(line, 1.6);
    const f = localFrame(origin[0], origin[1]);
    const local = out.map((p) => toLocal(f, p));
    // The mitre point of a 90 degree turn lies 1.6 * sqrt(2) from the corner (30 m north).
    const corner = local.reduce((best, p) =>
      Math.hypot(p[0], p[1] - 30) < Math.hypot(best[0], best[1] - 30) ? p : best,
    );
    expect(Math.hypot(corner[0], corner[1] - 30)).toBeLessThanOrEqual(1.6 * 2 + 1e-6);
  });

  it('bevels a hairpin instead of spiking', () => {
    const line = [at(0, 0), at(0, 30), at(1, 0)];
    const out = offsetPolyline(line, 1.6);
    const f = localFrame(origin[0], origin[1]);
    for (const p of out) {
      const [x, y] = toLocal(f, p);
      // Skip the two end points, 30 m from the corner by construction.
      if (y > 10) expect(Math.hypot(x, y - 30)).toBeLessThan(1.6 * 4);
    }
  });
});
