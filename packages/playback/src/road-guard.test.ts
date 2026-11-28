// Road_Guard example, boundary and fixture tests (Requirement 30). The timing printed by the
// fixture test is an observation on the machine that ran it, not an assertion of a target.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LANE_WIDTH_METERS } from './congestion-flow.js';
import type { DecodedTrack } from './decoder.js';
import { createInterpolator, interpolateAt, type VehicleState } from './interpolator.js';
import {
  computeTrackGuard,
  createRoadIndex,
  edgeToleranceMeters,
  MAX_INDEXED_SEGMENTS,
  MAX_PLAUSIBLE_SPEED_MPS,
  metersPerDegree,
  ROAD_MARGIN_METERS,
  type RoadGuardEdge,
  type RoadGuardInput,
  type RoadGuardJunction,
} from './road-guard.js';
import { buildTrackWindow } from './track-window.js';
import {
  GUARD_INTERVAL_SECONDS,
  guardChunk,
  metersToLngLat,
} from './testing/road-guard-arbitraries.js';

const road = (
  id: string,
  pts: [number, number][],
  extra: Partial<RoadGuardEdge> = {},
): RoadGuardEdge => ({
  id,
  coordinates: pts.map(([x, y]) => metersToLngLat(x, y)),
  ...extra,
});

function track(id: string, frames: [number, number, number][]): DecodedTrack {
  return {
    vehicleId: id,
    vehicleType: 'passenger',
    times: Float64Array.from(frames, (f) => f[0]),
    lon: Float64Array.from(frames, (f) => metersToLngLat(f[1], f[2])[0]),
    lat: Float64Array.from(frames, (f) => metersToLngLat(f[1], f[2])[1]),
    speedMps: new Float64Array(frames.length),
    headingDeg: new Float64Array(frames.length),
    maxGapSeconds: 1.5 * GUARD_INTERVAL_SECONDS,
  };
}

const straight: RoadGuardInput = {
  edges: [
    road('e', [
      [0, 0],
      [200, 0],
    ]),
  ],
  junctions: [],
};

describe('createRoadIndex tolerance', () => {
  it('uses half the carriageway width plus the margin (1 lane: 1.6 + 1.5 m)', () => {
    expect(edgeToleranceMeters({})).toBeCloseTo(DEFAULT_LANE_WIDTH_METERS / 2 + ROAD_MARGIN_METERS);
    expect(edgeToleranceMeters({ laneCount: 3 })).toBeCloseTo(4.8 + 1.5);
    expect(edgeToleranceMeters({ widthMeters: 10, laneCount: 1 })).toBeCloseTo(6.5);
    const idx = createRoadIndex(straight);
    const at = (y: number): boolean => idx.onRoad(...metersToLngLat(100, y));
    expect(at(3.0)).toBe(true);
    expect(at(3.2)).toBe(false);
    expect(at(-3.0)).toBe(true);
    // Beyond the end of the polyline by more than the tolerance.
    expect(idx.onRoad(...metersToLngLat(205, 0))).toBe(false);
    expect(idx.onRoad(...metersToLngLat(202, 0))).toBe(true);
  });

  it('measures in metres, not degrees (longitude shrinks with latitude)', () => {
    const m = metersPerDegree(32.53);
    expect(m.lat).toBeGreaterThan(110_000);
    expect(m.lng / m.lat).toBeCloseTo(Math.cos((32.53 * Math.PI) / 180), 2);
  });

  it('rejects non-finite queries and an empty network', () => {
    expect(createRoadIndex({ edges: [], junctions: [] }).onRoad(-117, 32.5)).toBe(false);
    const idx = createRoadIndex(straight);
    expect(idx.onRoad(Number.NaN, 32.5)).toBe(false);
    expect(idx.onRoad(-117, Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('excludes edges marked not drivable and junctions only they meet', () => {
    const edges = [
      road(
        'walk',
        [
          [0, 50],
          [200, 50],
        ],
        { drivable: false, fromJunctionId: 'jw' },
      ),
      road(
        'car',
        [
          [0, 0],
          [200, 0],
        ],
        { fromJunctionId: 'jc' },
      ),
    ];
    const junctions: RoadGuardJunction[] = [
      { id: 'jw', coordinates: metersToLngLat(0, 50) },
      { id: 'jc', coordinates: metersToLngLat(0, 0) },
    ];
    const idx = createRoadIndex({ edges, junctions });
    expect(idx.onRoad(...metersToLngLat(100, 50))).toBe(false);
    expect(idx.onRoad(...metersToLngLat(100, 0))).toBe(true);
    expect(idx.stats.junctionAreas).toBe(1);
  });

  it('accepts a vehicle turning inside a junction area but not far from it', () => {
    const edges = [
      road(
        'in',
        [
          [-100, 0],
          [-8, 0],
        ],
        { toJunctionId: 'j' },
      ),
      road(
        'out',
        [
          [0, 8],
          [0, 100],
        ],
        { fromJunctionId: 'j' },
      ),
    ];
    const idx = createRoadIndex({
      edges,
      junctions: [{ id: 'j', coordinates: metersToLngLat(0, 0) }],
    });
    // The corner point between the two edge ends is on neither edge, only in the junction area.
    expect(idx.onRoad(...metersToLngLat(-3, 3))).toBe(true);
    expect(idx.onRoad(...metersToLngLat(30, 30))).toBe(false);
  });

  it('throws RangeError when the segment bound is exceeded instead of truncating', () => {
    const coordinates = Array.from({ length: MAX_INDEXED_SEGMENTS + 2 }, (_, i): [number, number] =>
      metersToLngLat(i * 0.001, 0),
    );
    expect(() => createRoadIndex({ edges: [{ id: 'huge', coordinates }], junctions: [] })).toThrow(
      RangeError,
    );
  });
});

describe('computeTrackGuard', () => {
  const idx = createRoadIndex(straight);
  it('keeps a vehicle driving along the road', () => {
    const t = track('a', [
      [0, 0, 0.5],
      [1, 10, 0.5],
      [2, 20, 0.5],
    ]);
    const g = computeTrackGuard(t, idx);
    expect([...g.pointOk]).toEqual([1, 1, 1]);
    expect([...g.segmentOk]).toEqual([1, 1]);
  });

  it('hides only the off-road stretch and shows the vehicle again after it', () => {
    const t = track('a', [
      [0, 0, 0],
      [1, 10, 0],
      [2, 20, 40],
      [3, 30, 0],
      [4, 40, 0],
    ]);
    const w = buildTrackWindow([guardChunk([t])], { roadIndex: idx });
    const drawn = (time: number): boolean => interpolateAt(w, time).length === 1;
    expect(drawn(0.5)).toBe(true);
    expect(drawn(1.5)).toBe(false); // heads to an off-road point
    expect(drawn(2)).toBe(false); // that frame itself is off-road
    expect(drawn(2.5)).toBe(false);
    expect(drawn(3)).toBe(true); // back on the road
    expect(drawn(3.5)).toBe(true);
  });

  it('hides a stretch whose chord leaves the road even when both ends are on it', () => {
    const bent: RoadGuardInput = {
      edges: [
        road('a', [
          [0, 0],
          [100, 0],
        ]),
        road('b', [
          [0, 60],
          [100, 60],
        ]),
      ],
      junctions: [],
    };
    const t = track('a', [
      [0, 50, 0],
      [1, 50, 60],
    ]); // 60 m in 1 s is also over the speed cap
    const g = computeTrackGuard(t, createRoadIndex(bent));
    expect([...g.pointOk]).toEqual([1, 1]);
    expect(g.segmentOk[0]).toBe(0);
    // Slow enough for the speed cap, still invalid because the midpoint is between the roads.
    const slow = track('s', [
      [0, 50, 0],
      [4, 50, 60],
    ]);
    const gs = computeTrackGuard({ ...slow, maxGapSeconds: 10 }, createRoadIndex(bent));
    expect(60 / 4).toBeLessThan(MAX_PLAUSIBLE_SPEED_MPS);
    expect(gs.segmentOk[0]).toBe(0);
  });

  it('hides a stretch above the plausible speed even along a road', () => {
    const t = track('fast', [
      [0, 0, 0],
      [1, 45, 0],
    ]); // 45 m/s
    expect(computeTrackGuard(t, idx).segmentOk[0]).toBe(0);
    const ok = track('ok', [
      [0, 0, 0],
      [1, 39, 0],
    ]);
    expect(computeTrackGuard(ok, idx).segmentOk[0]).toBe(1);
  });

  it('leaves the time-gap rule in charge of gap segments (not double counted)', () => {
    const t = track('gap', [
      [0, 0, 0],
      [5, 100, 0],
    ]);
    const w = buildTrackWindow([guardChunk([t])], { roadIndex: idx });
    expect(computeTrackGuard(t, idx).segmentOk[0]).toBe(1);
    const out: VehicleState[] = [];
    const s = createInterpolator(w);
    expect(s.sample(2, out)).toBe(0);
    expect(s.hiddenByRoadGuard()).toBe(0);
  });

  it('counts a hidden vehicle and reports it', () => {
    const t = track('off', [
      [0, 0, 40],
      [1, 5, 40],
    ]);
    const w = buildTrackWindow([guardChunk([t])], { roadIndex: idx });
    const s = createInterpolator(w);
    const out: VehicleState[] = [];
    expect(s.sample(0.5, out)).toBe(0);
    expect(s.hiddenByRoadGuard()).toBe(1);
    expect(s.sample(5, out)).toBe(0); // outside its life: not hidden, just absent
    expect(s.hiddenByRoadGuard()).toBe(0);
  });
});

describe('Zona Río roads fixture (fixtures/zona-rio/reference/roads.geojson)', () => {
  interface Feature {
    id: string;
    geometry: { type: string; coordinates: unknown };
    properties: Record<string, unknown>;
  }
  const url = new URL('../../../fixtures/zona-rio/reference/roads.geojson', import.meta.url);
  const doc = JSON.parse(readFileSync(fileURLToPath(url), 'utf8')) as { features: Feature[] };
  const edges: RoadGuardEdge[] = [];
  const junctions: RoadGuardJunction[] = [];
  for (const f of doc.features) {
    if (f.properties['kind'] === 'edge') {
      edges.push({
        id: f.id,
        coordinates: f.geometry.coordinates as [number, number][],
        laneCount: f.properties['laneCount'] as number,
        drivable: !(f.properties['allowsVehicles'] === false && f.properties['allowsBus'] !== true),
        fromJunctionId: f.properties['fromJunctionId'] as string,
        toJunctionId: f.properties['toJunctionId'] as string,
      });
    } else if (f.properties['kind'] === 'junction') {
      junctions.push({ id: f.id, coordinates: f.geometry.coordinates as [number, number] });
    }
  }

  it('indexes the drivable network, and every drivable vertex is on-road', () => {
    const drivable = edges.filter((e) => e.drivable);
    expect(drivable.length).toBe(1464);
    expect(edges.length - drivable.length).toBe(1563);
    const idx = createRoadIndex({ edges, junctions });
    for (const e of drivable)
      for (const p of e.coordinates) expect(idx.onRoad(p[0], p[1])).toBe(true);
    // Footway vertices are not all on-road: the pedestrian network is not drivable space.
    let off = 0;
    for (const e of edges.filter((x) => !x.drivable)) {
      for (const p of e.coordinates) if (!idx.onRoad(p[0], p[1])) off += 1;
    }
    expect(off).toBeGreaterThan(0);
  });

  it('measures the precompute cost (observation, not a target)', () => {
    const t0 = performance.now();
    const idx = createRoadIndex({ edges, junctions });
    const buildMs = performance.now() - t0;
    // 200 vehicles x 400 frames (the chunk bounds), driving 1 s apart along drivable polylines.
    const drivable = edges.filter((e) => e.drivable && e.coordinates.length >= 2);
    const tracks: DecodedTrack[] = [];
    for (let v = 0; v < 200; v += 1) {
      const e = drivable[(v * 7) % drivable.length] as RoadGuardEdge;
      const a = e.coordinates[0] as [number, number];
      const b = e.coordinates[e.coordinates.length - 1] as [number, number];
      const n = 400;
      const times = Float64Array.from({ length: n }, (_, i) => i);
      tracks.push({
        vehicleId: `v${String(v)}`,
        vehicleType: 'passenger',
        times,
        lon: Float64Array.from(times, (_, i) => a[0] + ((b[0] - a[0]) * (i % 40)) / 40),
        lat: Float64Array.from(times, (_, i) => a[1] + ((b[1] - a[1]) * (i % 40)) / 40),
        speedMps: new Float64Array(n),
        headingDeg: new Float64Array(n),
        maxGapSeconds: 1.5,
      });
    }
    const t1 = performance.now();
    for (const tr of tracks) computeTrackGuard(tr, idx);
    const guardMs = performance.now() - t1;
    console.log(
      `road-guard precompute (observed): index ${buildMs.toFixed(1)} ms for ${String(idx.stats.edgeSegments)} segments, ` +
        `${String(idx.stats.junctionAreas)} junction areas, ${String(idx.stats.cellEntries)} cell entries; ` +
        `guard ${guardMs.toFixed(1)} ms for ${String(tracks.length * 400)} frames (${process.platform}/${process.arch}, node ${process.version})`,
    );
    expect(buildMs).toBeGreaterThanOrEqual(0);
    expect(idx.stats.edgeSegments).toBeGreaterThan(1000);
  });
});
