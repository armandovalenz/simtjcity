import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PEDESTRIAN_FADE_ZOOM_END,
  PEDESTRIAN_FADE_ZOOM_START,
  PEDESTRIAN_MAX_VISUAL_SPEED,
} from './constants.js';
import {
  advancePedestrianTime,
  pedestrianOpacity,
  pedestrianSeed,
  pedestrianStateAt,
  planPedestrians,
  seededRandom,
  type PedestrianEdge,
  type PedestrianState,
} from './pedestrians.js';

const roadsDoc = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../fixtures/zona-rio/reference/roads.geojson', import.meta.url)),
    'utf8',
  ),
) as {
  features: {
    id: string;
    geometry: { type: string; coordinates: [number, number][] };
    properties: { kind: string };
  }[];
};
const zonaRioEdges: PedestrianEdge[] = roadsDoc.features
  .filter((f) => f.properties.kind === 'edge' && f.geometry.type === 'LineString')
  .map((f) => ({ id: f.id, coords: f.geometry.coordinates }));

/** One straight edge of about `meters` metres, running north. */
const straight = (meters: number, id = 'e1'): PedestrianEdge => ({
  id,
  coords: [
    [-117.02, 32.52],
    [-117.02, 32.52 + meters / 111_320],
  ],
});

describe('planPedestrians', () => {
  it('gives the same plan twice for a run, and another plan for another run', () => {
    const a = planPedestrians({ runId: 'run-fixture-1', edges: zonaRioEdges });
    const b = planPedestrians({ runId: 'run-fixture-1', edges: zonaRioEdges });
    const c = planPedestrians({ runId: 'run-fixture-2', edges: zonaRioEdges });
    expect(a.count).toBeGreaterThan(0);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(c.paths.map((p) => [p.edgeId, p.startMeters]))).not.toBe(
      JSON.stringify(a.paths.map((p) => [p.edgeId, p.startMeters])),
    );
  });

  it('caps the count at 100 and yields 60 for 5 km of roads at 12 per km', () => {
    const many = planPedestrians({ runId: 'run-x', edges: zonaRioEdges, maxCount: 100 });
    expect(many.count).toBeLessThanOrEqual(100);
    const fiveKm = Array.from({ length: 10 }, (_, i) => straight(500, `e${String(i)}`));
    const plan = planPedestrians({
      runId: 'run-x',
      edges: fiveKm,
      maxCount: 100,
      perKilometer: 12,
    });
    // Offsetting a straight edge keeps its length, so no path collapses.
    expect(plan.count).toBe(60);
  });

  it('has no figure on an edge shorter than 20 m, and count 0 for no eligible edge', () => {
    const short = planPedestrians({ runId: 'run-x', edges: [straight(15)], perKilometer: 100000 });
    expect(short.count).toBe(0);
    expect(planPedestrians({ runId: 'run-x', edges: [] }).count).toBe(0);
  });

  it('seeds from the UTF-8 bytes and gives a stream in [0, 1)', () => {
    expect(pedestrianSeed('run-a')).not.toBe(pedestrianSeed('run-b'));
    const r = seededRandom(pedestrianSeed('run-a'), 3);
    for (let i = 0; i < 50; i += 1) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('pedestrianStateAt', () => {
  const plan = planPedestrians({
    runId: 'run-walk',
    edges: [straight(200)],
    perKilometer: 50,
    maxCount: 3,
  });
  const read = (t: number, reduced = false): PedestrianState[] => {
    const out: PedestrianState[] = [];
    pedestrianStateAt(plan, t, reduced, out);
    return out;
  };

  it('repeats after a full forward-and-back walk', () => {
    const first = plan.paths[0];
    expect(first).toBeDefined();
    const period = (2 * (first?.lengthMeters ?? 1)) / (first?.walkSpeedMps ?? 1);
    const a = read(10)[0] as PedestrianState;
    const b = read(10 + period)[0] as PedestrianState;
    expect(b.lon).toBeCloseTo(a.lon, 9);
    expect(b.lat).toBeCloseTo(a.lat, 9);
  });

  it('draws the time-zero state under reduced motion', () => {
    expect(read(500, true)).toEqual(read(0, false));
  });

  it('keeps cycle in [0, 1) and the heading in [0, 360)', () => {
    for (const s of read(77)) {
      expect(s.cycle).toBeGreaterThanOrEqual(0);
      expect(s.cycle).toBeLessThan(1);
      expect(s.headingDeg).toBeGreaterThanOrEqual(0);
      expect(s.headingDeg).toBeLessThan(360);
    }
  });
});

describe('advancePedestrianTime', () => {
  const run = (speed: number, wallSeconds: number): number => {
    let tau = 0;
    const frames = Math.round(wallSeconds * 60);
    for (let i = 0; i < frames; i += 1) {
      tau = advancePedestrianTime(tau, (speed * 1) / 60, speed, PEDESTRIAN_MAX_VISUAL_SPEED);
    }
    return tau;
  };

  it('advances by 40 s for 10 s of wall time at 16x with a cap of 4, and 10 s at 1x', () => {
    expect(run(16, 10)).toBeCloseTo(40, 6);
    expect(run(1, 10)).toBeCloseTo(10, 6);
  });
  it('does not advance when paused and always advances while playing', () => {
    expect(advancePedestrianTime(5, 0, 8, 4)).toBe(5);
    for (const speed of [0.25, 0.5, 1, 2, 4, 8, 16]) {
      expect(advancePedestrianTime(5, speed / 60, speed, 4)).toBeGreaterThan(5);
    }
  });
});

describe('pedestrianOpacity', () => {
  it('is 0 at 14.5 and below, 1 at 16 and above and 0.5 at 15.25', () => {
    const o = (z: number): number =>
      pedestrianOpacity(z, PEDESTRIAN_FADE_ZOOM_START, PEDESTRIAN_FADE_ZOOM_END);
    expect(o(14.5)).toBe(0);
    expect(o(10)).toBe(0);
    expect(o(16)).toBe(1);
    expect(o(20)).toBe(1);
    expect(o(15.25)).toBeCloseTo(0.5, 12);
    expect(o(Number.NaN)).toBe(0);
  });
});
