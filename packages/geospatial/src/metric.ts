// Local tangent-plane metric helpers (GP-13). Positions are WGS84 [longitude, latitude].
// Valid for distances shorter than 10 km; longer distances need a geodesic.

import { GeoValidationError } from './errors.js';

const WGS84_A = 6378137;
const WGS84_E2 = 0.0066943799901413165;
const DEG = Math.PI / 180;

export type LonLat = readonly [lon: number, lat: number];

export interface LocalFrame {
  readonly metersPerDegreeLon: number;
  readonly metersPerDegreeLat: number;
}

/** Metres per degree of longitude and latitude at `latDeg`, from the WGS84 radii of curvature. */
export function localFrame(latDeg: number): LocalFrame {
  if (typeof latDeg !== 'number' || !Number.isFinite(latDeg) || Math.abs(latDeg) > 90) {
    throw new GeoValidationError('latitude must be a finite number within [-90, 90]', '/lat');
  }
  const phi = latDeg * DEG;
  const s2 = Math.sin(phi) ** 2;
  const w = 1 - WGS84_E2 * s2;
  const meridional = (WGS84_A * (1 - WGS84_E2)) / w ** 1.5;
  const primeVertical = WGS84_A / Math.sqrt(w);
  return {
    metersPerDegreeLat: meridional * DEG,
    metersPerDegreeLon: primeVertical * Math.cos(phi) * DEG,
  };
}

function assertPoint(p: LonLat, path: string): void {
  if (
    !Array.isArray(p) ||
    typeof p[0] !== 'number' ||
    typeof p[1] !== 'number' ||
    !Number.isFinite(p[0]) ||
    !Number.isFinite(p[1])
  ) {
    throw new GeoValidationError('position must be [longitude, latitude] of finite numbers', path);
  }
}

/** Distance in metres between two points, in the local frame at their mean latitude. */
export function distanceMeters(a: LonLat, b: LonLat): number {
  assertPoint(a, '/a');
  assertPoint(b, '/b');
  const f = localFrame((a[1] + b[1]) / 2);
  return Math.hypot((b[0] - a[0]) * f.metersPerDegreeLon, (b[1] - a[1]) * f.metersPerDegreeLat);
}

/** Distance in metres from `p` to the segment `a`-`b`, in the local frame at `p`'s latitude. */
export function pointToSegmentDistanceMeters(p: LonLat, a: LonLat, b: LonLat): number {
  assertPoint(p, '/p');
  assertPoint(a, '/a');
  assertPoint(b, '/b');
  const f = localFrame(p[1]);
  const ax = (a[0] - p[0]) * f.metersPerDegreeLon;
  const ay = (a[1] - p[1]) * f.metersPerDegreeLat;
  const bx = (b[0] - p[0]) * f.metersPerDegreeLon;
  const by = (b[1] - p[1]) * f.metersPerDegreeLat;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  // Zero-length segment: distance to the single point.
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  return Math.hypot(ax + t * dx, ay + t * dy);
}
