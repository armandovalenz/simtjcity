import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { DecodedTrack } from './decoder.js';
import {
  interpolateSpeeds,
  nearestByScreen,
  pickBusiestArea,
  rankFocusTargets,
  reasonKey,
  type EdgeMetricRow,
  type RoadEdge,
} from './focus-targets.js';
import type { VehicleState } from './interpolator.js';

const repo = (p: string): string => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const metricsDoc = JSON.parse(
  readFileSync(
    repo(
      'services/simulation/fixtures/outputs/baseline-real/projects/prj-fixture-zona-rio/runs/run-local-42-d6864ce0/outputs/edge-metrics.json',
    ),
    'utf8',
  ),
) as { items: EdgeMetricRow[] };
const roadsDoc = JSON.parse(
  readFileSync(repo('fixtures/zona-rio/reference/roads.geojson'), 'utf8'),
) as {
  features: {
    id: string;
    geometry: { type: string; coordinates: [number, number][] };
    properties: { kind: string; name?: string };
  }[];
};
const roads: RoadEdge[] = roadsDoc.features
  .filter((f) => f.properties.kind === 'edge' && f.geometry.type === 'LineString')
  .map((f) => ({ id: f.id, name: f.properties.name ?? null, coords: f.geometry.coordinates }));

const M_LAT = 111_320;
const vehicle = (id: string, lon: number, lat: number): VehicleState => ({
  vehicleId: id,
  vehicleType: 'passenger',
  lon,
  lat,
  headingDeg: 0,
  trackIndex: 0,
});
const stoppedSpeeds = (ids: string[]): Map<string, number> => new Map(ids.map((id) => [id, 0]));
const road: RoadEdge = {
  id: 'road1',
  name: 'Avenida Test',
  coords: [
    [-117.02, 32.52],
    [-117.02, 32.522],
  ],
};
const origin = { lon: -117.02, lat: 32.5201 };
const metersNorth = (m: number): number => m / M_LAT;
const noRanking = (
  vehicles: VehicleState[],
  speeds: Map<string, number>,
  edgeMetrics: EdgeMetricRow[] | null = null,
  roadList: RoadEdge[] = [road],
): ReturnType<typeof rankFocusTargets> =>
  rankFocusTargets({ edgeMetrics, roads: roadList, vehicles, speeds });

describe('rankFocusTargets over the baseline-real edge metrics', () => {
  const ranking = rankFocusTargets({
    edgeMetrics: metricsDoc.items,
    roads,
    vehicles: [],
    speeds: new Map(),
  });
  const known = new Set(roads.map((r) => r.id));
  const usable = metricsDoc.items.filter((r) => known.has(r.edgeId));

  it('puts the maximum occupancyPercent first and the minimum meanSpeedMps first', () => {
    expect(usable.length).toBeGreaterThan(0);
    const maxOcc = Math.max(...usable.map((r) => r.occupancyPercent));
    const minSpeed = Math.min(...usable.map((r) => r.meanSpeedMps));
    expect(ranking.busiestEdge[0]?.value).toBe(maxOcc);
    expect(ranking.slowestEdge[0]?.value).toBe(minSpeed);
    expect(ranking.busiestEdge.length).toBeLessThanOrEqual(5);
  });

  it('breaks ties by edgeId ascending', () => {
    const l = ranking.slowestEdge;
    for (let i = 1; i < l.length; i += 1) {
      const a = l[i - 1];
      const b = l[i];
      if (a !== undefined && b !== undefined && a.value === b.value) expect(a.id < b.id).toBe(true);
    }
  });
});

describe('stopped clusters', () => {
  it('finds one cluster of 3, drops one of 2, and chains 5 into one cluster', () => {
    const three = ['a1', 'a2', 'a3'].map((id, i) =>
      vehicle(id, origin.lon + i * 0.00002, origin.lat),
    );
    const two = ['b1', 'b2'].map((id, i) =>
      vehicle(id, origin.lon + 0.01 + i * 0.00002, origin.lat),
    );
    const chain = ['c1', 'c2', 'c3', 'c4', 'c5'].map((id, i) =>
      vehicle(id, origin.lon - 0.02, origin.lat + metersNorth(15 * i)),
    );
    const all = [...three, ...two, ...chain];
    const r = noRanking(all, stoppedSpeeds(all.map((v) => v.vehicleId)));
    expect(r.stoppedCluster.map((c) => [c.id, c.value])).toEqual([
      ['cluster:c1', 5],
      ['cluster:a1', 3],
    ]);
  });

  it('labels a cluster 6 m from an edge as near and one 40 m away as none', () => {
    const near = ['n1', 'n2', 'n3'].map((id, i) =>
      vehicle(
        id,
        -117.02 + 6 / (M_LAT * Math.cos((32.52 * Math.PI) / 180)),
        32.5205 + metersNorth(i),
      ),
    );
    const far = ['f1', 'f2', 'f3'].map((id, i) =>
      vehicle(
        id,
        -117.02 + 40 / (M_LAT * Math.cos((32.52 * Math.PI) / 180)),
        32.5205 + metersNorth(i),
      ),
    );
    const nearRanking = noRanking(near, stoppedSpeeds(['n1', 'n2', 'n3']));
    expect(nearRanking.stoppedCluster[0]).toMatchObject({
      edgeRelation: 'near',
      edgeId: 'road1',
      edgeName: 'Avenida Test',
    });
    const farRanking = noRanking(far, stoppedSpeeds(['f1', 'f2', 'f3']));
    expect(farRanking.stoppedCluster[0]).toMatchObject({ edgeRelation: 'none', edgeId: null });
  });

  it('ignores vehicles that are moving', () => {
    const vs = ['a', 'b', 'c'].map((id) => vehicle(id, origin.lon, origin.lat));
    const r = noRanking(
      vs,
      new Map([
        ['a', 0],
        ['b', 0],
        ['c', 3],
      ]),
    );
    expect(r.stoppedCluster).toEqual([]);
  });
});

describe('edge inputs', () => {
  it('gives empty edge lists for null metrics and skips edges missing from the roads', () => {
    expect(noRanking([], new Map(), null)).toEqual({
      busiestEdge: [],
      slowestEdge: [],
      stoppedCluster: [],
    });
    const rows: EdgeMetricRow[] = [
      { edgeId: 'road1', meanSpeedMps: 3, meanWaitingTimeSeconds: 1, occupancyPercent: 10 },
      { edgeId: 'ghost', meanSpeedMps: 0, meanWaitingTimeSeconds: 1, occupancyPercent: 99 },
    ];
    const r = noRanking([], new Map(), rows);
    expect(r.busiestEdge.map((t) => t.id)).toEqual(['road1']);
    expect(r.slowestEdge.map((t) => t.id)).toEqual(['road1']);
    expect(r.busiestEdge[0]).toMatchObject({ edgeRelation: 'is', scope: 'wholeRun', value: 10 });
  });
});

describe('nearestByScreen', () => {
  const pts = [
    { id: 'b', x: 10, y: 0 },
    { id: 'a', x: -10, y: 0 },
    { id: 'far', x: 100, y: 0 },
  ];
  it('returns null outside the radius and the lower id on a tie', () => {
    expect(nearestByScreen(pts, { x: 0, y: 50 }, 24)).toBeNull();
    expect(nearestByScreen(pts, { x: 0, y: 0 }, 24)).toBe('a');
    expect(nearestByScreen(pts, { x: 11, y: 0 }, 24)).toBe('b');
  });
});

describe('pickBusiestArea and reasonKey', () => {
  const rows: EdgeMetricRow[] = [
    { edgeId: 'road1', meanSpeedMps: 3, meanWaitingTimeSeconds: 1, occupancyPercent: 10 },
  ];
  const stoppedThree = ['a', 'b', 'c'].map((id) => vehicle(id, origin.lon, origin.lat));
  it('picks a cluster first, the slowest edge next, the busiest edge last, else null', () => {
    const withCluster = noRanking(stoppedThree, stoppedSpeeds(['a', 'b', 'c']), rows);
    expect(pickBusiestArea(withCluster)?.kind).toBe('stoppedCluster');
    expect(reasonKey(pickBusiestArea(withCluster) as never)).toBe('focus.reason.cluster');
    const edgeOnly = noRanking([], new Map(), rows);
    expect(pickBusiestArea(edgeOnly)?.kind).toBe('slowestEdge');
    expect(reasonKey(pickBusiestArea(edgeOnly) as never)).toBe('focus.reason.slowest');
    const busiestOnly = { ...edgeOnly, slowestEdge: [] };
    expect(pickBusiestArea(busiestOnly)?.kind).toBe('busiestEdge');
    expect(reasonKey(pickBusiestArea(busiestOnly) as never)).toBe('focus.reason.busiest');
    expect(pickBusiestArea(noRanking([], new Map()))).toBeNull();
  });
});

describe('interpolateSpeeds', () => {
  const track: DecodedTrack = {
    vehicleId: 'v',
    vehicleType: 'passenger',
    times: Float64Array.from([0, 2]),
    lon: Float64Array.from([0, 0]),
    lat: Float64Array.from([0, 0]),
    speedMps: Float64Array.from([2, 6]),
    headingDeg: Float64Array.from([0, 0]),
  };
  const w = { tracks: [track], startSimTimeSeconds: 0, endSimTimeSeconds: 2, chunkIndexes: [1] };
  it('is linear between frames, exact at frames, and omits outside the track', () => {
    expect(interpolateSpeeds(w, 1).get('v')).toBe(4);
    expect(interpolateSpeeds(w, 0).get('v')).toBe(2);
    expect(interpolateSpeeds(w, 2).get('v')).toBe(6);
    expect(interpolateSpeeds(w, 3).has('v')).toBe(false);
    expect(interpolateSpeeds(w, -1).has('v')).toBe(false);
  });
});
