// Arbitraries for the Road_Guard properties (Requirement 30): a small grid road network in local
// metres around a fixed origin, and tracks whose frames are on the roads, near them or far away.
import fc from 'fast-check';
import { DEFAULT_LANE_WIDTH_METERS } from '../congestion-flow.js';
import { metersPerDegree, type RoadGuardInput } from '../road-guard.js';
import type { DecodedChunk, DecodedTrack } from '../decoder.js';

export const GUARD_ORIGIN = { lng: -117.02, lat: 32.53 } as const;
const mpd = metersPerDegree(GUARD_ORIGIN.lat);
export const metersToLngLat = (x: number, y: number): [number, number] => [
  GUARD_ORIGIN.lng + x / mpd.lng,
  GUARD_ORIGIN.lat + y / mpd.lat,
];
/** Grid spacing and extent of the generated network, in metres. */
export const GRID_SPACING_METERS = 60;
export const GRID_LINES = 3;
const EXTENT = GRID_SPACING_METERS * (GRID_LINES - 1);

export interface GridSpec {
  readonly lanes: readonly number[]; // per line, horizontal lines first then vertical
}

export const arbGridSpec: fc.Arbitrary<GridSpec> = fc.record({
  lanes: fc.array(fc.integer({ min: 1, max: 4 }), {
    minLength: 2 * GRID_LINES,
    maxLength: 2 * GRID_LINES,
  }),
});

/** Horizontal and vertical edges over the grid, junctions at the crossings (explicit radius). */
/** `inflate` widens every carriageway by that many metres and every junction by half of it. */
export function gridNetwork(spec: GridSpec, inflate = 0, junctionRadius = 8): RoadGuardInput {
  const width = (lanes: number): { widthMeters?: number } =>
    inflate === 0 ? {} : { widthMeters: lanes * DEFAULT_LANE_WIDTH_METERS + inflate };
  const edges: RoadGuardInput['edges'][number][] = [];
  for (let k = 0; k < GRID_LINES; k += 1) {
    const c = k * GRID_SPACING_METERS;
    edges.push({
      id: `h${String(k)}`,
      coordinates: [metersToLngLat(0, c), metersToLngLat(EXTENT, c)],
      laneCount: spec.lanes[k] as number,
      ...width(spec.lanes[k] as number),
    });
    edges.push({
      id: `v${String(k)}`,
      coordinates: [metersToLngLat(c, 0), metersToLngLat(c, EXTENT)],
      laneCount: spec.lanes[GRID_LINES + k] as number,
      ...width(spec.lanes[GRID_LINES + k] as number),
    });
  }
  const junctions: RoadGuardInput['junctions'][number][] = [];
  for (let i = 0; i < GRID_LINES; i += 1) {
    for (let j = 0; j < GRID_LINES; j += 1) {
      junctions.push({
        id: `j${String(i)}-${String(j)}`,
        coordinates: metersToLngLat(i * GRID_SPACING_METERS, j * GRID_SPACING_METERS),
        radiusMeters: junctionRadius + inflate / 2,
      });
    }
  }
  return { edges, junctions };
}

/** A frame position: mostly on or near a road, sometimes anywhere in or around the grid. */
const arbPointMeters: fc.Arbitrary<[number, number]> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc
      .tuple(
        fc.double({ min: 0, max: EXTENT, noNaN: true }),
        fc.integer({ min: 0, max: GRID_LINES - 1 }),
        fc.double({ min: -2, max: 2, noNaN: true }),
      )
      .map(([u, k, d]): [number, number] => [u, k * GRID_SPACING_METERS + d]),
  },
  {
    weight: 4,
    arbitrary: fc
      .tuple(
        fc.double({ min: 0, max: EXTENT, noNaN: true }),
        fc.integer({ min: 0, max: GRID_LINES - 1 }),
        fc.double({ min: -2, max: 2, noNaN: true }),
      )
      .map(([u, k, d]): [number, number] => [k * GRID_SPACING_METERS + d, u]),
  },
  {
    weight: 2,
    arbitrary: fc.tuple(
      fc.double({ min: -30, max: EXTENT + 30, noNaN: true }),
      fc.double({ min: -30, max: EXTENT + 30, noNaN: true }),
    ),
  },
);

/** Sample interval of the generated tracks; the gap threshold is 1.5 times it (decoder rule). */
export const GUARD_INTERVAL_SECONDS = 1;

export const arbGuardTracks: fc.Arbitrary<DecodedTrack[]> = fc
  .array(
    fc.record({
      start: fc.integer({ min: 0, max: 3 }),
      points: fc.array(arbPointMeters, { minLength: 1, maxLength: 10 }),
      skip: fc.array(fc.constantFrom(1, 1, 1, 2), { minLength: 10, maxLength: 10 }),
    }),
    { minLength: 1, maxLength: 5 },
  )
  .map((specs) =>
    specs.map((spec, v): DecodedTrack => {
      const times: number[] = [];
      let t = spec.start * GUARD_INTERVAL_SECONDS;
      spec.points.forEach((_, i) => {
        times.push(t);
        t += (spec.skip[i] as number) * GUARD_INTERVAL_SECONDS;
      });
      const ll = spec.points.map(([x, y]) => metersToLngLat(x, y));
      return {
        vehicleId: `veh${String(v)}`,
        vehicleType: 'passenger',
        times: Float64Array.from(times),
        lon: Float64Array.from(ll, (p) => p[0]),
        lat: Float64Array.from(ll, (p) => p[1]),
        speedMps: new Float64Array(times.length),
        headingDeg: new Float64Array(times.length),
        maxGapSeconds: 1.5 * GUARD_INTERVAL_SECONDS,
      };
    }),
  );

export function guardChunk(tracks: DecodedTrack[]): DecodedChunk {
  return {
    runId: 'run-guard',
    chunkIndex: 1,
    startSimTimeSeconds: 0,
    endSimTimeSeconds: 60,
    sampleIntervalSeconds: GUARD_INTERVAL_SECONDS,
    frameCount: tracks.reduce((n, t) => n + t.times.length, 0),
    tracks,
  };
}
