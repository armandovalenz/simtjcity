// Map click handling (Requirements 8.1 to 8.3). A click is resolved against the Feature_Index:
// a click inside a junction (within JUNCTION_HIT_METERS of its center) selects the junction;
// otherwise the nearest edge within the hit tolerance wins over a nearby junction, so a thin lane
// next to an intersection is selectable; a junction within the tolerance is the last resort. A miss
// clears the selection, a match from another network revision is rejected, and an edge match is
// normalized to its canonical edge by the reducer (ED-1).
import { lookupFeature, type FeatureIndex } from '@simtj/geospatial';
import type { EditorEvent } from '../session/events';
export const CLICK_TOLERANCE_METERS = 15;
/** A click this close to a junction center is a click on the junction. */
export const JUNCTION_HIT_METERS = 4;
/** Smallest hit tolerance: a thin lane at high zoom is still easy to hit. */
export const MIN_TOLERANCE_METERS = 5;
const EARTH_METERS_PER_DEGREE = 111_320;
type Position = readonly number[];
/** Pure: about `pixels` on screen in meters at `zoom` and `latitude`, clamped to 5 to 15 m. */
export function hitToleranceMeters(zoom: number, latitude: number, pixels = 10): number {
  const metersPerPixel = (156_543.03392 * Math.cos((latitude * Math.PI) / 180)) / Math.pow(2, zoom);
  return Math.min(CLICK_TOLERANCE_METERS, Math.max(MIN_TOLERANCE_METERS, pixels * metersPerPixel));
}
function distanceToPolylineMeters(point: Position, line: readonly Position[]): number {
  const lat0 = point[1] ?? 0;
  const kx = EARTH_METERS_PER_DEGREE * Math.cos((lat0 * Math.PI) / 180);
  const ky = EARTH_METERS_PER_DEGREE;
  const px = (point[0] ?? 0) * kx;
  const py = (point[1] ?? 0) * ky;
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i + 1 < line.length; i += 1) {
    const a = line[i] as Position;
    const b = line[i + 1] as Position;
    const ax = (a[0] ?? 0) * kx;
    const ay = (a[1] ?? 0) * ky;
    const dx = (b[0] ?? 0) * kx - ax;
    const dy = (b[1] ?? 0) * ky - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
    best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
  }
  return best;
}
/** Nearest edge within `toleranceMeters`, ties broken by edge ID. */
export function nearestEdge(
  index: FeatureIndex,
  point: readonly [number, number],
  toleranceMeters: number,
): string | null {
  const dLon = toleranceMeters / (EARTH_METERS_PER_DEGREE * Math.cos((point[1] * Math.PI) / 180));
  const dLat = toleranceMeters / EARTH_METERS_PER_DEGREE;
  let best: { id: string; d: number } | null = null;
  for (const edge of index.edges) {
    const [minLon, minLat, maxLon, maxLat] = edge.bbox;
    if (
      point[0] < minLon - dLon ||
      point[0] > maxLon + dLon ||
      point[1] < minLat - dLat ||
      point[1] > maxLat + dLat
    ) {
      continue;
    }
    const d = distanceToPolylineMeters(point, edge.coordinates);
    if (d > toleranceMeters) continue;
    if (best === null || d < best.d || (d === best.d && edge.edgeId < best.id)) {
      best = { id: edge.edgeId, d };
    }
  }
  return best === null ? null : best.id;
}
export function clickToEvent(
  featureIndex: FeatureIndex,
  expectedNetworkRevisionId: string,
  lngLat: { readonly lng: number; readonly lat: number },
  toleranceMeters: number = CLICK_TOLERANCE_METERS,
): EditorEvent | null {
  const point: [number, number] = [lngLat.lng, lngLat.lat];
  // Validates the point and the index, and finds a junction the click is inside of.
  const inside = lookupFeature(featureIndex, point, JUNCTION_HIT_METERS);
  if (!inside.ok) return null;
  if (featureIndex.networkRevisionId !== expectedNetworkRevisionId) {
    return inside.match === null && nearestEdge(featureIndex, point, toleranceMeters) === null
      ? { type: 'selectionCleared', announce: 'noFeature' }
      : { type: 'networkMismatchOnClick' };
  }
  if (inside.match?.kind === 'junction') {
    return { type: 'select', selection: { kind: 'junction', id: inside.match.junctionId } };
  }
  const edgeId = nearestEdge(featureIndex, point, toleranceMeters);
  if (edgeId !== null) return { type: 'select', selection: { kind: 'edge', id: edgeId } };
  const near = lookupFeature(featureIndex, point, Math.max(1, Math.min(50, toleranceMeters)));
  if (!near.ok || near.match === null) return { type: 'selectionCleared', announce: 'noFeature' };
  return near.match.kind === 'junction'
    ? { type: 'select', selection: { kind: 'junction', id: near.match.junctionId } }
    : { type: 'select', selection: { kind: 'edge', id: near.match.edgeId } };
}

/**
 * The intersection under a point for the Signals tool: the nearest junction within the larger of
 * the junction hit radius and `toleranceMeters`. Clicks and hover share it, so the cursor says
 * what a click does.
 */
export function junctionAt(
  featureIndex: FeatureIndex,
  point: readonly [number, number],
  toleranceMeters: number,
): string | null {
  const hit = lookupFeature(
    featureIndex,
    [point[0], point[1]],
    Math.max(JUNCTION_HIT_METERS, toleranceMeters),
  );
  return hit.ok && hit.match?.kind === 'junction' ? hit.match.junctionId : null;
}
