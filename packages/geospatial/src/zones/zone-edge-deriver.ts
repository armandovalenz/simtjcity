// Zone_Edge_Deriver (Requirement 26.18, 26.31, A-26).
import type { Polygon, Position } from '@simtj/contracts';
import { cellRange, type FeatureIndex } from '../feature-index.js';
import { pointInPolygon, segmentCrossings } from './polygon-ops.js';

function outerRingBbox(polygon: Polygon): [number, number, number, number] | null {
  const outer = polygon.coordinates[0];
  if (outer === undefined || outer.length === 0) return null;
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of outer) {
    minLon = Math.min(minLon, lon);
    minLat = Math.min(minLat, lat);
    maxLon = Math.max(maxLon, lon);
    maxLat = Math.max(maxLat, lat);
  }
  return [minLon, minLat, maxLon, maxLat];
}

/**
 * The three membership rules of the design: every vertex inside or on the polygon, no segment
 * properly crossing any ring, and every piece of each segment (split at its touching points)
 * with its midpoint inside or on the polygon.
 */
function polylineWithin(coordinates: readonly Position[], polygon: Polygon): boolean {
  if (coordinates.length === 0) return false;
  for (const vertex of coordinates) {
    if (pointInPolygon(vertex, polygon) === 'OUTSIDE') return false;
  }
  for (let i = 0; i < coordinates.length - 1; i += 1) {
    const start = coordinates[i] as Position;
    const end = coordinates[i + 1] as Position;
    if (start[0] === end[0] && start[1] === end[1]) continue;
    const touches: { t: number; point: Position }[] = [];
    for (const ring of polygon.coordinates) {
      for (const crossing of segmentCrossings([start, end], ring)) {
        if (crossing.kind === 'PROPER') return false;
        touches.push({ t: crossing.t, point: crossing.point });
      }
    }
    touches.sort((a, b) => a.t - b.t);
    const points: Position[] = [start, ...touches.map((touch) => touch.point), end];
    for (let k = 0; k < points.length - 1; k += 1) {
      const a = points[k] as Position;
      const b = points[k + 1] as Position;
      if (a[0] === b[0] && a[1] === b[1]) continue;
      if (pointInPolygon([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], polygon) === 'OUTSIDE') {
        return false;
      }
    }
  }
  return true;
}

/** Sorted edgeIds of vehicle-permitted edges whose whole polyline lies inside or on the polygon. */
export function deriveZoneMemberEdges(polygon: Polygon, index: FeatureIndex): string[] {
  const box = outerRingBbox(polygon);
  if (box === null) return [];
  const range = cellRange(index.grid, box);
  if (range === null) return [];
  const candidates = new Set<number>();
  for (const cell of index.cells) {
    if (
      cell.col < range.colMin ||
      cell.col > range.colMax ||
      cell.row < range.rowMin ||
      cell.row > range.rowMax
    ) {
      continue;
    }
    for (const edgeIndex of cell.edges) candidates.add(edgeIndex);
  }
  const members: string[] = [];
  for (const edgeIndex of candidates) {
    const edge = index.edges[edgeIndex];
    if (edge === undefined || !edge.allowsVehicles) continue;
    const [minLon, minLat, maxLon, maxLat] = edge.bbox;
    if (minLon < box[0] || minLat < box[1] || maxLon > box[2] || maxLat > box[3]) continue;
    if (polylineWithin(edge.coordinates, polygon)) members.push(edge.edgeId);
  }
  return members.sort();
}
