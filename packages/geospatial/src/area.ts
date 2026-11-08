import type { Polygon } from '@simtj/contracts';
import geographiclib from 'geographiclib-geodesic';
import { GeoValidationError } from './errors.js';

// geographiclib-geodesic is CommonJS without detectable named exports, so bare Node ESM needs the default import.
const { Geodesic } = geographiclib;

export const AREA_METHOD = 'WGS84_ELLIPSOID_GEODESIC' as const;

const SQUARE_METERS_PER_KM2 = 1_000_000;
const MIN_RING_POSITIONS = 4;

function isFinitePosition(position: unknown): position is readonly [number, number] {
  return (
    Array.isArray(position) &&
    position.length === 2 &&
    typeof position[0] === 'number' &&
    typeof position[1] === 'number' &&
    Number.isFinite(position[0]) &&
    Number.isFinite(position[1]) &&
    Math.abs(position[1]) <= 90
  );
}

/** Absolute geodesic area of one closed ring, in square metres. Positions are [lon, lat]. */
function ringAreaSquareMeters(ring: unknown, path: string): number {
  if (!Array.isArray(ring) || ring.length < MIN_RING_POSITIONS) {
    throw new GeoValidationError('A ring needs at least 4 positions.', path);
  }
  if (!ring.every(isFinitePosition)) {
    throw new GeoValidationError('A ring position must be a finite [longitude, latitude].', path);
  }
  const first = ring[0] as readonly [number, number];
  const last = ring[ring.length - 1] as readonly [number, number];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    throw new GeoValidationError('A ring must end at its first position.', path);
  }
  const area = Geodesic.WGS84.Polygon(false);
  // The closing position repeats the first one, so it is not added twice.
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [lon, lat] = ring[i] as readonly [number, number];
    area.AddPoint(lat, lon);
  }
  return Math.abs(area.Compute(false, true).area as number);
}

/** |outer| − Σ|holes| in km², via geographiclib Geodesic.WGS84.Polygon. Throws GeoValidationError on bad rings. */
export function geodesicAreaKm2(polygon: Polygon): number {
  const rings: unknown = (polygon as { coordinates?: unknown } | null | undefined)?.coordinates;
  if (!Array.isArray(rings) || rings.length === 0) {
    throw new GeoValidationError('A polygon needs at least one ring.', '/coordinates');
  }
  let squareMeters = 0;
  rings.forEach((ring: unknown, index: number) => {
    const area = ringAreaSquareMeters(ring, `/coordinates/${String(index)}`);
    squareMeters += index === 0 ? area : -area;
  });
  return squareMeters / SQUARE_METERS_PER_KM2;
}
