// Property 8 (design "Correctness Properties", RF-12; Requirement 2.5):
// Swapped Tijuana coordinates are rejected. A `StudyArea` built from genuine
// Tijuana coordinates in `[longitude, latitude]` order, inside
// SERVICE_REGION_BBOX_WGS84, is accepted; the same study area with every
// position written `[latitude, longitude]` instead (the classic axis swap) is
// rejected with code VALIDATION_ERROR.
//
// What actually catches the swap, and why it is not RF-12's region check:
// a valid Tijuana position has longitude in [-117.13, -116.55] and latitude in
// [32.27, 32.58]. After the swap the SECOND number (now read as "latitude")
// holds the old longitude, about -117, which is outside the valid WGS84 latitude
// range [-90, 90]. So the base PositionSchema rejects every swapped boundary
// position with OUT_OF_RANGE before RF-12 runs — RF-12 skips the region check
// when a coordinate is ill-formed (study-area.ts `geometryWellFormed`). This is
// inherent to Tijuana's geography: a Tijuana longitude is never a valid latitude,
// so a genuine axis swap can never stay in range long enough to reach RF-12's
// OUTSIDE_SERVICE_REGION. The committed `outside-service-region.json` fixture
// therefore uses an equator/prime-meridian box, not swapped Tijuana coordinates,
// to exercise RF-12 directly. The swap is still caught, which is exactly what
// Requirement 2.5 promises ("a `[latitude, longitude]` swap is caught for
// Tijuana coordinates"); the top-level code is VALIDATION_ERROR either way.
//
// The property asserts the invariant that holds for all Tijuana boxes: the
// control is accepted and the swap is rejected with VALIDATION_ERROR, with every
// field error located on the swapped geometry (`/boundary...` or `/bboxWgs84`).
// A separate deterministic case drives RF-12's OUTSIDE_SERVICE_REGION path with
// an in-range-but-outside-region box, so the OUTSIDE_SERVICE_REGION field code
// and its `/boundary` and `/bboxWgs84` paths — derived from RF-12 as implemented
// and from `outside-service-region.expected.json` — are still asserted.
//
// The control uses the simplest valid base: status PENDING, which needs neither
// `networkRevisionId` (present iff READY) nor `failure` (present iff FAILED), so
// RF-12's status couplings hold with no extra fields, and the bbox is exactly the
// boundary's unswapped extent so RF-12's extent check passes.
//
// Validates: Requirements 2.5

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SERVICE_REGION_BBOX_WGS84 } from '../constants/service-region.js';
import type { Position } from '../primitives/geo.js';
import { parseContract } from '../validate.js';

const [SR_MIN_LON, SR_MIN_LAT, SR_MAX_LON, SR_MAX_LAT] = SERVICE_REGION_BBOX_WGS84;

/** A finite WGS84 degree value snapped to 6 decimals so it is JSON-stable. */
function snap(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/**
 * An axis-aligned box as `{ ring, bbox }`. The ring has the 5 closed positions
 * and 4 distinct corners of an Axis_Aligned_Box: consecutive corners differ in
 * exactly one axis, and width and height are positive. `bbox` is the unswapped
 * extent `[minLon, minLat, maxLon, maxLat]`.
 */
interface Box {
  readonly ring: readonly Position[];
  readonly bbox: readonly [number, number, number, number];
}

/** Builds a closed, axis-aligned rectangle ring and its extent bbox. */
function box(minLon: number, minLat: number, maxLon: number, maxLat: number): Box {
  const ring: Position[] = [
    [minLon, minLat],
    [maxLon, minLat],
    [maxLon, maxLat],
    [minLon, maxLat],
    [minLon, minLat],
  ];
  return { ring, bbox: [minLon, minLat, maxLon, maxLat] as const };
}

/**
 * Draws an axis-aligned box strictly inside the service region. The origin corner
 * is drawn with a margin so a positive width/height still fits; after clamping
 * the far corner inside the box, the filter drops any degenerate result.
 */
const tijuanaBoxArb: fc.Arbitrary<Box> = fc
  .record({
    minLon: fc.double({
      min: SR_MIN_LON,
      max: SR_MAX_LON - 0.01,
      noNaN: true,
      noDefaultInfinity: true,
    }),
    minLat: fc.double({
      min: SR_MIN_LAT,
      max: SR_MAX_LAT - 0.01,
      noNaN: true,
      noDefaultInfinity: true,
    }),
    width: fc.double({ min: 0.001, max: 0.1, noNaN: true, noDefaultInfinity: true }),
    height: fc.double({ min: 0.001, max: 0.1, noNaN: true, noDefaultInfinity: true }),
  })
  .map(({ minLon, minLat, width, height }) => {
    const lo = snap(minLon);
    const la = snap(minLat);
    return {
      lo,
      la,
      maxLon: snap(Math.min(lo + width, SR_MAX_LON)),
      maxLat: snap(Math.min(la + height, SR_MAX_LAT)),
    };
  })
  .filter(({ lo, la, maxLon, maxLat }) => maxLon > lo && maxLat > la)
  .map(({ lo, la, maxLon, maxLat }) => box(lo, la, maxLon, maxLat));

/** The simplest valid StudyArea around a box: status PENDING, no conditional fields. */
function studyAreaFrom(b: Box): Record<string, unknown> {
  return {
    schemaVersion: '1.0.0',
    areaId: 'area-zona-rio',
    projectId: 'prj-zona-rio',
    name: 'Zona Rio',
    boundary: { type: 'Polygon', coordinates: [b.ring.map((p) => [p[0], p[1]])] },
    bboxWgs84: [b.bbox[0], b.bbox[1], b.bbox[2], b.bbox[3]],
    boundaryS3Key: 'projects/prj-zona-rio/areas/area-zona-rio/boundary.geojson',
    status: 'PENDING',
  };
}

/** Swap every ring position and the bbox from `[lon, lat]` to `[lat, lon]`. */
function swapStudyArea(area: Record<string, unknown>, b: Box): Record<string, unknown> {
  const swappedRing = b.ring.map((p) => [p[1], p[0]]);
  // bbox `[minLon, minLat, maxLon, maxLat]` → `[minLat, minLon, maxLat, maxLon]`.
  const [minLon, minLat, maxLon, maxLat] = b.bbox;
  return {
    ...area,
    boundary: { type: 'Polygon', coordinates: [swappedRing] },
    bboxWgs84: [minLat, minLon, maxLat, maxLon],
  };
}

describe('Feature: data-contracts', () => {
  it('Property 8: Swapped Tijuana coordinates are rejected (Validates: Requirements 2.5)', () => {
    fc.assert(
      fc.property(tijuanaBoxArb, (b) => {
        // The control: a valid Tijuana study area is accepted.
        const control = studyAreaFrom(b);
        expect(parseContract('StudyArea', control).ok).toBe(true);

        // The swap: every position flipped to [lat, lon] is rejected.
        const swapped = swapStudyArea(control, b);
        const result = parseContract('StudyArea', swapped);
        expect(result.ok).toBe(false);
        if (result.ok) return;

        // Requirement 2.5: the swap is caught with VALIDATION_ERROR.
        expect(result.issues.code).toBe('VALIDATION_ERROR');

        // Every reported field error is on the swapped geometry: either the
        // boundary (the swapped latitude ≈ -117 is OUT_OF_RANGE, or RF-12's
        // OUTSIDE_SERVICE_REGION) or the bbox. No other part of the document
        // changed, so nothing else may be flagged.
        expect(result.issues.fieldErrors.length).toBeGreaterThan(0);
        for (const error of result.issues.fieldErrors) {
          expect(error.path === '/bboxWgs84' || error.path.startsWith('/boundary')).toBe(true);
        }
      }),
    );
  });

  // RF-12's OUTSIDE_SERVICE_REGION path, driven directly with an in-range box
  // that sits entirely outside the Tijuana service region (as the committed
  // `outside-service-region.json` fixture does). This pins the exact field code
  // and the `/boundary` + `/bboxWgs84` paths that RF-12 reports (2.5, DC-5).
  it('Property 8: an in-range box outside the service region is rejected by RF-12 (Validates: Requirements 2.5)', () => {
    const outside = box(0, 0, 0.02, 0.01);
    const area = studyAreaFrom(outside);

    const result = parseContract('StudyArea', area);
    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.issues.code).toBe('VALIDATION_ERROR');
    const byPath = new Map(result.issues.fieldErrors.map((e) => [e.path, e.code]));
    expect(byPath.get('/boundary')).toBe('OUTSIDE_SERVICE_REGION');
    expect(byPath.get('/bboxWgs84')).toBe('OUTSIDE_SERVICE_REGION');
  });
});
