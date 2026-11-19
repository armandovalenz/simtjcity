// Pure helpers of the read-only live network view. The points arrive as generic GeoJSON in WGS84
// `[longitude, latitude]` (the caller adapts its own source, this feature imports no realtime type).
// `livePointsSourceData` keeps every valid point, in a canonical order, so the source content does
// not depend on the order the points arrived in.
import type { LayerSpec } from '../map/map-port';
import { MAP_COLOR } from '../map/palette';

export const LIVE_SRC = 'ed-live-points';
export const LIVE_LAYER = 'ed-live-points';
export const LIVE_PROMOTE_ID = 'vehicleId';

/** Fill of passenger cars (and any class without its own color): the design primary. */
export const LIVE_COLOR = Object.freeze({
  passenger: '#1a73e8',
  truck: '#e37400',
  bus: '#188038',
} as const);

/**
 * Structural GeoJSON types (RFC 7946), so the feature needs no `@types/geojson`. A
 * `GeoJSON.FeatureCollection<GeoJSON.Point>` is assignable to `LivePoints`.
 */
export interface LivePoint {
  readonly type: 'Feature';
  readonly id?: string | number;
  readonly geometry: { readonly type: 'Point'; readonly coordinates: readonly number[] };
  readonly properties: Readonly<Record<string, unknown>> | null;
}
export interface LivePoints {
  readonly type: 'FeatureCollection';
  readonly features: readonly LivePoint[];
}
export type LiveSourceData = LivePoints;

export const EMPTY_LIVE: LiveSourceData = { type: 'FeatureCollection', features: [] };

function validPosition(c: readonly number[] | undefined): boolean {
  return (
    c !== undefined &&
    c.length >= 2 &&
    Number.isFinite(c[0]) &&
    Number.isFinite(c[1]) &&
    Math.abs(c[0] as number) <= 180 &&
    Math.abs(c[1] as number) <= 90
  );
}

const drawable = (f: LivePoint): boolean => validPosition(f.geometry.coordinates);

const keyOf = (f: LivePoint): string =>
  JSON.stringify([
    f.geometry.coordinates[0],
    f.geometry.coordinates[1],
    f.properties?.['vehicleId'] ?? '',
    f.properties?.['vehicleClass'] ?? '',
  ]);

/** Number of drawable points: Point features with finite WGS84 coordinates. */
export function countLivePoints(points: LivePoints | undefined): number {
  return points === undefined ? 0 : points.features.filter(drawable).length;
}

/**
 * The data of the live source: only drawable points, coordinates and properties unchanged, sorted
 * by (coordinates, vehicleId, vehicleClass). Sorting makes the result independent of input order.
 */
export function livePointsSourceData(points: LivePoints | undefined): LiveSourceData {
  if (points === undefined) return EMPTY_LIVE;
  const sorted = points.features
    .filter(drawable)
    .map((f) => ({ f, k: keyOf(f) }))
    .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0))
    .map(({ f }) => f);
  return { type: 'FeatureCollection', features: sorted };
}

/** The circle layer, drawn above every road layer. Truck and bus differ in color and in size. */
export function livePointsLayer(): LayerSpec {
  const cls = ['coalesce', ['get', 'vehicleClass'], 'passenger'] as const;
  return {
    id: LIVE_LAYER,
    type: 'circle',
    source: LIVE_SRC,
    paint: {
      'circle-radius': ['match', cls, ['truck', 'bus'], 6, 5],
      'circle-color': [
        'match',
        cls,
        'truck',
        LIVE_COLOR.truck,
        'bus',
        LIVE_COLOR.bus,
        LIVE_COLOR.passenger,
      ],
      'circle-stroke-color': MAP_COLOR.halo,
      'circle-stroke-width': 1.5,
    },
  };
}
