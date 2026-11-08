// WGS84 <-> SUMO local x/y (Requirement 20). No default projection exists: the caller
// passes the exact string recorded in the network manifest.

import proj4 from 'proj4';
import { GeoValidationError } from './errors.js';

/** UTM zone 11N on WGS84, the Zona Río network projection. */
export const EPSG_32611_PROJ = '+proj=utm +zone=11 +datum=WGS84 +units=m +no_defs';

export interface Projection {
  /** The manifest string, unchanged. */
  readonly projection: string;
  toLocal(p: readonly [lon: number, lat: number]): [x: number, y: number];
  toWgs84(p: readonly [x: number, y: number]): [lon: number, lat: number];
}

function assertFinitePair(p: unknown, path: string): asserts p is readonly [number, number] {
  if (
    !Array.isArray(p) ||
    p.length < 2 ||
    typeof p[0] !== 'number' ||
    typeof p[1] !== 'number' ||
    !Number.isFinite(p[0]) ||
    !Number.isFinite(p[1])
  ) {
    throw new GeoValidationError('coordinates must be a pair of finite numbers', path);
  }
}

/** Throws GeoValidationError for an empty or unparsable string. */
export function createProjection(projection: string): Projection {
  if (typeof projection !== 'string' || projection.trim() === '') {
    throw new GeoValidationError('projection string is required', '/projection');
  }
  let converter: proj4.Converter;
  try {
    converter = proj4('+proj=longlat +datum=WGS84 +no_defs', projection);
  } catch {
    throw new GeoValidationError('projection string cannot be parsed', '/projection');
  }
  // proj4 silently accepts some garbage; reject a definition that cannot convert a probe point.
  try {
    const probe = converter.forward([0, 0]);
    if (!probe.every(Number.isFinite)) throw new Error('non-finite');
  } catch {
    throw new GeoValidationError('projection string cannot be parsed', '/projection');
  }

  return {
    projection,
    toLocal(p) {
      assertFinitePair(p, '/point');
      const [x, y] = converter.forward([p[0], p[1]]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        throw new GeoValidationError('point cannot be projected', '/point');
      }
      return [x, y];
    },
    toWgs84(p) {
      assertFinitePair(p, '/point');
      const [lon, lat] = converter.inverse([p[0], p[1]]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
        throw new GeoValidationError('point cannot be converted to WGS84', '/point');
      }
      return [lon, lat];
    },
  };
}
