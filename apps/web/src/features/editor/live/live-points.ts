// Pure helpers of the read-only live network view. The points arrive as generic GeoJSON in WGS84
// `[longitude, latitude]` (the caller adapts its own source, this feature imports no realtime type).
// `livePointsSourceData` keeps every valid point, in a canonical order, so the source content does
// not depend on the order the points arrived in.
import type { LayerSpec } from '../map/map-port';
import { MAP_COLOR } from '../map/palette';
import {
  LIVE_ICON_CLASSES,
  LIVE_ICON_COLOR,
  LIVE_ICON_TYPES,
  liveIconId,
  type LiveIconClass,
} from './live-icons';

export const LIVE_SRC = 'ed-live-points';
export const LIVE_LAYER = 'ed-live-points';
export const LIVE_PROMOTE_ID = 'vehicleId';

/** Fill per vehicle class (icons and circles): the design palette. */
export const LIVE_COLOR = Object.freeze({
  passenger: LIVE_ICON_COLOR.car,
  motorcycle: LIVE_ICON_COLOR.motorcycle,
  truck: LIVE_ICON_COLOR.truck,
  bus: LIVE_ICON_COLOR.bus,
  generic: LIVE_ICON_COLOR.generic,
} as const);
/** Hypothesis, not measured: below this zoom thousands of icons are drawn as plain circles. */
export const LIVE_ICON_MIN_ZOOM = 15;
export const LIVE_ICON_LAYER = 'ed-live-icons';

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

/** Expression: the icon class of a feature, from `vehicleType`, else the older `vehicleClass`. */
function classExpression(): unknown[] {
  const type = [
    'downcase',
    ['to-string', ['coalesce', ['get', 'vehicleType'], ['get', 'vehicleClass'], '']],
  ];
  const arms = (['car', 'motorcycle', 'truck', 'bus'] as const).flatMap((c) => [
    [...LIVE_ICON_TYPES[c]],
    c,
  ]);
  return ['match', type, ...arms, 'generic'];
}
const byClass = (f: (c: LiveIconClass) => string): unknown[] => [
  'match',
  classExpression(),
  ...LIVE_ICON_CLASSES.filter((c) => c !== 'generic').flatMap((c) => [c, f(c)]),
  f('generic'),
];

/** The circle layer for low zoom, drawn above every road layer. Colored per class. */
export function livePointsLayer(): LayerSpec {
  return {
    id: LIVE_LAYER,
    type: 'circle',
    source: LIVE_SRC,
    maxzoom: LIVE_ICON_MIN_ZOOM,
    paint: {
      'circle-radius': ['match', classExpression(), ['truck', 'bus'], 6, 4],
      'circle-color': byClass((c) => LIVE_ICON_COLOR[c]),
      'circle-stroke-color': MAP_COLOR.halo,
      'circle-stroke-width': 1.5,
    },
  };
}

/** The oriented SDF icon layer from `LIVE_ICON_MIN_ZOOM` up. Rotated by `headingDeg` on the map. */
export function livePointsIconLayer(): LayerSpec {
  return {
    id: LIVE_ICON_LAYER,
    type: 'symbol',
    source: LIVE_SRC,
    minzoom: LIVE_ICON_MIN_ZOOM,
    layout: {
      'icon-image': byClass(liveIconId),
      'icon-rotate': ['coalesce', ['to-number', ['get', 'headingDeg']], 0],
      'icon-rotation-alignment': 'map',
      'icon-pitch-alignment': 'map',
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'icon-size': ['interpolate', ['linear'], ['zoom'], 15, 0.4, 18, 0.8, 21, 1.6],
    },
    paint: {
      'icon-color': byClass((c) => LIVE_ICON_COLOR[c]),
      'icon-halo-color': MAP_COLOR.halo,
      'icon-halo-width': 1.5,
    },
  };
}
