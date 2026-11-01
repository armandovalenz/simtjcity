// WGS84 geometry primitives (Requirements 2.1–2.4, 2.6, 2.7). Positions are
// `[longitude, latitude]`; no schema carries SUMO local x/y.
//
// Refinements run only after the base shape parsed, so each check below can
// assume well-formed positions.

import { z } from 'zod';
import { MAX_POLYGON_VERTICES } from '../constants/bounds.js';
import { boundedArray, boundedNumber } from './bounded.js';
import { addRefinementIssue } from './refinement.js';

/** Exactly two finite numbers: longitude in [-180, 180], latitude in [-90, 90]. */
export const PositionSchema = z.tuple([
  boundedNumber('MIN_LONGITUDE', 'MAX_LONGITUDE'),
  boundedNumber('MIN_LATITUDE', 'MAX_LATITUDE'),
]);

export type Position = z.infer<typeof PositionSchema>;

/** Smallest closed ring: a triangle plus the repeated first position (RF-11). */
const MIN_RING_POSITIONS = 4;
/** An Axis_Aligned_Box ring: 4 corners plus the repeated first corner (RF-11b). */
const BOX_RING_POSITIONS = 5;
const BOX_CORNERS = 4;

const PolygonBaseSchema = z.strictObject({
  type: z.literal('Polygon'),
  coordinates: boundedArray(
    boundedArray(PositionSchema, 'MAX_POLYGON_VERTICES'),
    'MAX_POLYGON_RINGS',
    1,
  ),
});

type PolygonValue = z.infer<typeof PolygonBaseSchema>;

function samePosition(a: Position, b: Position): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

/**
 * True when every position of the polygon is a well-formed WGS84 position (two
 * finite numbers in range). When a position failed its base check — for example
 * a longitude past MAX_LONGITUDE — Zod has already reported it, and the ring and
 * box refinements below would only add a second, misleading issue. They assume
 * well-formed positions, so the caller skips them in that case.
 */
function allPositionsWellFormed(value: PolygonValue): boolean {
  return value.coordinates.every((ring) =>
    ring.every((position) => PositionSchema.safeParse(position).success),
  );
}

/** RF-11. Returns true when it reported an issue. */
function refinePolygon(value: PolygonValue, ctx: z.RefinementCtx): boolean {
  if (!allPositionsWellFormed(value)) return true;
  let failed = false;
  let total = 0;
  value.coordinates.forEach((ring, r) => {
    total += ring.length;
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (ring.length < MIN_RING_POSITIONS) {
      addRefinementIssue(
        ctx,
        ['coordinates', r],
        { fieldCode: 'TOO_FEW_ITEMS' },
        'A ring needs at least 4 positions.',
      );
      failed = true;
    } else if (first === undefined || last === undefined || !samePosition(first, last)) {
      addRefinementIssue(
        ctx,
        ['coordinates', r],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A ring must end at its first position.',
      );
      failed = true;
    }
  });
  if (total > MAX_POLYGON_VERTICES) {
    addRefinementIssue(
      ctx,
      ['coordinates'],
      { fieldCode: 'TOO_MANY_ITEMS' },
      'The polygon has too many positions.',
    );
    failed = true;
  }
  return failed;
}

/** GeoJSON Polygon with closed rings and at most MAX_POLYGON_VERTICES positions (RF-11). */
export const PolygonSchema = PolygonBaseSchema.superRefine((value, ctx) => {
  refinePolygon(value, ctx);
});

export type Polygon = z.infer<typeof PolygonSchema>;

/** RF-11b on a polygon that already passed RF-11. */
function isAxisAlignedBox(value: PolygonValue): boolean {
  const ring = value.coordinates[0];
  if (value.coordinates.length !== 1 || ring?.length !== BOX_RING_POSITIONS) return false;
  const corners = ring.slice(0, BOX_CORNERS);
  for (let i = 0; i < BOX_CORNERS; i += 1) {
    for (let j = i + 1; j < BOX_CORNERS; j += 1) {
      const a = corners[i];
      const b = corners[j];
      if (a === undefined || b === undefined || samePosition(a, b)) return false;
    }
  }
  for (let i = 0; i < BOX_CORNERS; i += 1) {
    const a = ring[i];
    const b = ring[i + 1];
    if (a === undefined || b === undefined) return false;
    const lonChanges = a[0] !== b[0];
    const latChanges = a[1] !== b[1];
    if (lonChanges === latChanges) return false; // exactly one axis per edge
  }
  const lons = corners.map((p) => p[0]);
  const lats = corners.map((p) => p[1]);
  return Math.max(...lons) - Math.min(...lons) > 0 && Math.max(...lats) - Math.min(...lats) > 0;
}

/**
 * Axis_Aligned_Box: one closed ring of exactly 5 positions with 4 distinct
 * corners, each edge changing exactly one axis, and positive width and height
 * (RF-11b). A failure is one issue at `coordinates/0` with field code `NOT_A_BOX`.
 */
export const AxisAlignedBoxSchema = PolygonBaseSchema.superRefine((value, ctx) => {
  if (refinePolygon(value, ctx)) return;
  if (!isAxisAlignedBox(value)) {
    addRefinementIssue(
      ctx,
      ['coordinates', 0],
      { fieldCode: 'NOT_A_BOX' },
      'The boundary must be an axis-aligned rectangle.',
    );
  }
});

export type AxisAlignedBox = z.infer<typeof AxisAlignedBoxSchema>;

/**
 * `[minLon, minLat, maxLon, maxLat]` of four finite numbers with `minLon < maxLon`
 * and `minLat < maxLat` (RF-11c). Per design Property 7 the only rule is the
 * ordering; containment in the service region is RF-12 on `StudyArea`.
 */
export const BboxWgs84Schema = z
  .tuple([z.number(), z.number(), z.number(), z.number()])
  .superRefine(([minLon, minLat, maxLon, maxLat], ctx) => {
    if (!(minLon < maxLon && minLat < maxLat)) {
      addRefinementIssue(
        ctx,
        [],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The bbox minimum must be lower than its maximum on both axes.',
      );
    }
  });

export type BboxWgs84 = z.infer<typeof BboxWgs84Schema>;
