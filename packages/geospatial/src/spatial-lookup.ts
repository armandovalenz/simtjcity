// Spatial_Lookup over a Feature_Index grid (Requirement 7). Pure: no I/O, no database.

import type { Position } from '@simtj/contracts';
import { cellRange, type FeatureIndex, type FeatureIndexCell } from './feature-index.js';
import { localFrame, pointToSegmentDistanceMeters, type LonLat } from './metric.js';

export const DEFAULT_TOLERANCE_METERS = 15;
export const MIN_TOLERANCE_METERS = 1;
export const MAX_TOLERANCE_METERS = 50;

export type LookupMatch =
  | {
      kind: 'junction';
      junctionId: string;
      networkRevisionId: string;
      geometry: { type: 'Point'; coordinates: Position };
      distanceMeters: number;
    }
  | {
      kind: 'edge';
      edgeId: string;
      networkRevisionId: string;
      geometry: { type: 'LineString'; coordinates: Position[] };
      distanceMeters: number;
    };

export type LookupResult =
  | { ok: true; match: LookupMatch | null }
  | { ok: false; code: 'VALIDATION_ERROR'; path: '/point' | '/toleranceMeters' };

function isFinitePoint(point: unknown): point is readonly [number, number] {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    typeof point[0] === 'number' &&
    typeof point[1] === 'number' &&
    Number.isFinite(point[0]) &&
    Number.isFinite(point[1])
  );
}

/** Steps 1 of the design: returns the error result, or null when the inputs are valid. */
function validate(
  index: FeatureIndex,
  point: readonly [number, number],
  toleranceMeters: number,
): LookupResult | null {
  if (
    typeof toleranceMeters !== 'number' ||
    !Number.isFinite(toleranceMeters) ||
    toleranceMeters < MIN_TOLERANCE_METERS ||
    toleranceMeters > MAX_TOLERANCE_METERS
  ) {
    return { ok: false, code: 'VALIDATION_ERROR', path: '/toleranceMeters' };
  }
  const [minLon, minLat, maxLon, maxLat] = index.bboxWgs84;
  if (
    !isFinitePoint(point) ||
    point[0] < minLon ||
    point[0] > maxLon ||
    point[1] < minLat ||
    point[1] > maxLat
  ) {
    return { ok: false, code: 'VALIDATION_ERROR', path: '/point' };
  }
  return null;
}

function edgeDistance(coordinates: readonly Position[], p: LonLat): number {
  const first = coordinates[0];
  if (first === undefined) return Number.POSITIVE_INFINITY;
  if (coordinates.length === 1) return pointToSegmentDistanceMeters(p, first, first);
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i + 1 < coordinates.length; i += 1) {
    const d = pointToSegmentDistanceMeters(
      p,
      coordinates[i] as Position,
      coordinates[i + 1] as Position,
    );
    if (d < best) best = d;
  }
  return best;
}

/**
 * Step 5, shared by `lookupFeature` and `bruteForceLookup`: the nearest junction within the
 * tolerance, otherwise the nearest edge within the tolerance, otherwise null. Ties go to the
 * lexicographically smaller ID, so the result does not depend on candidate order.
 */
export function selectNearest(
  index: FeatureIndex,
  point: readonly [number, number],
  toleranceMeters: number,
  junctionIndices: Iterable<number>,
  edgeIndices: Iterable<number>,
): LookupMatch | null {
  let junction: { i: number; d: number } | null = null;
  for (const i of junctionIndices) {
    const j = index.junctions[i];
    if (j === undefined) continue;
    const d = pointToSegmentDistanceMeters(point, j.position, j.position);
    if (d > toleranceMeters) continue;
    const best = junction === null ? null : index.junctions[junction.i];
    if (
      junction === null ||
      d < junction.d ||
      (d === junction.d && best !== null && best !== undefined && j.junctionId < best.junctionId)
    ) {
      junction = { i, d };
    }
  }
  if (junction !== null) {
    const j = index.junctions[junction.i];
    if (j !== undefined) {
      return {
        kind: 'junction',
        junctionId: j.junctionId,
        networkRevisionId: index.networkRevisionId,
        geometry: { type: 'Point', coordinates: [j.position[0], j.position[1]] },
        distanceMeters: junction.d,
      };
    }
  }

  let edge: { i: number; d: number } | null = null;
  for (const i of edgeIndices) {
    const e = index.edges[i];
    if (e === undefined) continue;
    const d = edgeDistance(e.coordinates, point);
    if (d > toleranceMeters) continue;
    const best = edge === null ? null : index.edges[edge.i];
    if (
      edge === null ||
      d < edge.d ||
      (d === edge.d && best !== null && best !== undefined && e.edgeId < best.edgeId)
    ) {
      edge = { i, d };
    }
  }
  if (edge !== null) {
    const e = index.edges[edge.i];
    if (e !== undefined) {
      return {
        kind: 'edge',
        edgeId: e.edgeId,
        networkRevisionId: index.networkRevisionId,
        geometry: { type: 'LineString', coordinates: e.coordinates.map((c): Position => [c[0], c[1]]) },
        distanceMeters: edge.d,
      };
    }
  }
  return null;
}

const cellMaps = new WeakMap<FeatureIndex, Map<number, FeatureIndexCell>>();

function cellMap(index: FeatureIndex): Map<number, FeatureIndexCell> {
  let map = cellMaps.get(index);
  if (map === undefined) {
    map = new Map();
    for (const cell of index.cells) map.set(cell.row * index.grid.cols + cell.col, cell);
    cellMaps.set(index, map);
  }
  return map;
}

/**
 * Resolve a clicked WGS84 `[longitude, latitude]` point to the nearest junction, else the
 * nearest edge, within `toleranceMeters` (default 15, allowed 1 to 50). Only the grid cells that
 * intersect the tolerance circle are searched (7.5).
 */
export function lookupFeature(
  index: FeatureIndex,
  point: readonly [number, number],
  toleranceMeters: number = DEFAULT_TOLERANCE_METERS,
): LookupResult {
  const invalid = validate(index, point, toleranceMeters);
  if (invalid !== null) return invalid;

  const frame = localFrame(point[1]);
  const dLon = toleranceMeters / frame.metersPerDegreeLon;
  const dLat = toleranceMeters / frame.metersPerDegreeLat;
  const range = cellRange(index.grid, [point[0] - dLon, point[1] - dLat, point[0] + dLon, point[1] + dLat]);
  if (range === null) return { ok: true, match: null };

  const junctions = new Set<number>();
  const edges = new Set<number>();
  const cells = cellMap(index);
  for (let row = range.rowMin; row <= range.rowMax; row += 1) {
    for (let col = range.colMin; col <= range.colMax; col += 1) {
      const cell = cells.get(row * index.grid.cols + col);
      if (cell === undefined) continue;
      for (const i of cell.junctions) junctions.add(i);
      for (const i of cell.edges) edges.add(i);
    }
  }
  return { ok: true, match: selectNearest(index, point, toleranceMeters, junctions, edges) };
}

/** Test oracle: step 5 over every junction and edge, no grid. Exported from `./testing` only. */
export function bruteForceLookup(
  index: FeatureIndex,
  point: readonly [number, number],
  toleranceMeters: number = DEFAULT_TOLERANCE_METERS,
): LookupResult {
  const invalid = validate(index, point, toleranceMeters);
  if (invalid !== null) return invalid;
  return {
    ok: true,
    match: selectNearest(
      index,
      point,
      toleranceMeters,
      index.junctions.keys(),
      index.edges.keys(),
    ),
  };
}
