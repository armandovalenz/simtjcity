// Small planar geometry helpers for zones (2d-editor design "Demand": `zoneCentroid`). Pure.
// Zones are a few kilometres across, so a local equirectangular projection is accurate enough for a
// label anchor and a size ranking. Nothing here is used for validation: the server does that.
import type { Position } from './zone-draft';

const EARTH_RADIUS_M = 6_371_008.8;
const RAD = Math.PI / 180;

/** Area-weighted centroid of an open ring. Falls back to the vertex mean for a degenerate ring. */
export function zoneCentroid(vertices: readonly Position[]): Position {
  const n = vertices.length;
  if (n === 0) return [0, 0];
  const meanLon = vertices.reduce((a, p) => a + p[0], 0) / n;
  const meanLat = vertices.reduce((a, p) => a + p[1], 0) / n;
  // Work relative to the mean so large longitudes do not lose precision.
  let a2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i += 1) {
    const p = vertices[i] as Position;
    const q = vertices[(i + 1) % n] as Position;
    const x0 = p[0] - meanLon;
    const y0 = p[1] - meanLat;
    const x1 = q[0] - meanLon;
    const y1 = q[1] - meanLat;
    const cross = x0 * y1 - x1 * y0;
    a2 += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  if (Math.abs(a2) < 1e-18) return [meanLon, meanLat];
  return [meanLon + cx / (3 * a2), meanLat + cy / (3 * a2)];
}

/** Ring area in square metres (absolute value), local equirectangular approximation. */
export function ringAreaM2(vertices: readonly Position[]): number {
  const n = vertices.length;
  if (n < 3) return 0;
  const lat0 = vertices.reduce((a, p) => a + p[1], 0) / n;
  const kx = EARTH_RADIUS_M * RAD * Math.cos(lat0 * RAD);
  const ky = EARTH_RADIUS_M * RAD;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const p = vertices[i] as Position;
    const q = vertices[(i + 1) % n] as Position;
    sum += p[0] * kx * (q[1] * ky) - q[0] * kx * (p[1] * ky);
  }
  return Math.abs(sum) / 2;
}

/** True when `point` is inside the ring (even-odd rule). */
export function pointInRing(point: Position, vertices: readonly Position[]): boolean {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i, i += 1) {
    const a = vertices[i] as Position;
    const b = vertices[j] as Position;
    if (
      a[1] > point[1] !== b[1] > point[1] &&
      point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]
    ) {
      inside = !inside;
    }
  }
  return inside;
}
