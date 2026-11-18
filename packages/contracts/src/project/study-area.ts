// StudyArea contract (Requirements 1.1, 2.5, 9.2; design "Project, study area,
// network", DC-4, DC-5, RF-12). The stored metadata item for one study area; it
// is a document, so it carries `schemaVersion`.
//
// `boundary` is an Axis_Aligned_Box (DC-4): a GeoJSON Polygon with one closed
// ring of exactly 5 positions, so the boundary fits in the 32 KB metadata limit
// of 1.9. `status` is one of the producer's values (DC-5), and the two
// conditional fields follow it: `networkRevisionId` is present exactly when the
// status is READY, and `failure` exactly when the status is FAILED.
//
// RF-12 (2.5, DC-5): the boundary and the bbox both lie inside
// SERVICE_REGION_BBOX_WGS84, the bbox equals the boundary's extent, and the two
// conditional fields match the status. A `[latitude, longitude]` swap of a
// Tijuana position puts "longitude" near 32.5, outside the service box, so the
// swapped study area is rejected with code VALIDATION_ERROR (2.5).

import { z } from 'zod';
import { SERVICE_REGION_BBOX_WGS84 } from '../constants/service-region.js';
import { boundedArray, boundedInt, boundedString } from '../primitives/bounded.js';
import { AxisAlignedBoxSchema, BboxWgs84Schema, type Position } from '../primitives/geo.js';
import { ID_SCHEMAS, SumoIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { DefaultDemandSchema } from '../demand/default-demand.js';

/** Study area status values, in the producer's order (DC-5). READY and FAILED are terminal. */
export const STUDY_AREA_STATUSES = ['PENDING', 'PREPARING', 'VALIDATING', 'READY', 'FAILED'] as const;

export type StudyAreaStatus = (typeof STUDY_AREA_STATUSES)[number];

export const StudyAreaStatusSchema = z.enum(STUDY_AREA_STATUSES);

/** A geography failure code: `^[A-Z][A-Z0-9_]*$`, at most MAX_CODE_LENGTH characters. */
export const FAILURE_CODE_PATTERN = /^[A-Z][A-Z0-9_]*$/;

const FailureReasonSchema = z.strictObject({
  reason: boundedString('MAX_FAILURE_REASON_LENGTH', { min: 1 }),
  ids: boundedArray(SumoIdSchema, 'MAX_REASON_IDS'),
  count: boundedInt(0, 'MAX_TRIP_COUNT'),
});

/** Why a study area failed: a geography code and the reasons behind it (DC-5). */
export const StudyAreaFailureSchema = z.strictObject({
  code: boundedString('MAX_CODE_LENGTH', { min: 1, pattern: FAILURE_CODE_PATTERN }),
  reasons: boundedArray(FailureReasonSchema, 'MAX_FAILURE_REASONS'),
});

const StudyAreaBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('StudyArea'),
  areaId: ID_SCHEMAS.area,
  projectId: ID_SCHEMAS.prj,
  name: boundedString('MAX_NAME_LENGTH', { min: 1 }),
  boundary: AxisAlignedBoxSchema,
  bboxWgs84: BboxWgs84Schema,
  /** Present exactly when `status` is READY (RF-12). */
  networkRevisionId: ID_SCHEMAS.net.optional(),
  boundaryS3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  status: StudyAreaStatusSchema,
  /** Present exactly when `status` is FAILED (RF-12). */
  failure: StudyAreaFailureSchema.optional(),
  /**
   * The state of the default synthetic demand (D-15, DC-43). Optional: absent for a study area whose
   * default demand job never started, including every study area that became READY before D-15.
   * Present only when `status` is READY (RF-12).
   */
  defaultDemand: DefaultDemandSchema.optional(),
});

type StudyAreaValue = z.infer<typeof StudyAreaBaseSchema>;

const [SR_MIN_LON, SR_MIN_LAT, SR_MAX_LON, SR_MAX_LAT] = SERVICE_REGION_BBOX_WGS84;

/** True when `[lon, lat]` is inside (or on the edge of) the service region box. */
function positionInServiceRegion(position: Position): boolean {
  const [lon, lat] = position;
  return lon >= SR_MIN_LON && lon <= SR_MAX_LON && lat >= SR_MIN_LAT && lat <= SR_MAX_LAT;
}

interface Extent {
  readonly minLon: number;
  readonly minLat: number;
  readonly maxLon: number;
  readonly maxLat: number;
}

/** Extent of the boundary's single ring; the ring is closed, so the last point repeats. */
function boundaryExtent(boundary: StudyAreaValue['boundary']): Extent {
  const ring = boundary.coordinates[0] ?? [];
  const lons = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  return {
    minLon: Math.min(...lons),
    minLat: Math.min(...lats),
    maxLon: Math.max(...lons),
    maxLat: Math.max(...lats),
  };
}

/**
 * RF-12. `boundary` has already passed the Axis_Aligned_Box checks, so every
 * position is well-formed and the ring is closed. The checks run in field order:
 * boundary inside the region, bbox inside the region, bbox equals the extent,
 * then the two status couplings.
 */
export const StudyAreaSchema = StudyAreaBaseSchema.superRefine((value, ctx) => {
  // A coordinate or bbox that failed its own base check (for example a longitude
  // past MAX_LONGITUDE) leaves the geometry ill-formed. RF-12's region, extent
  // and bbox checks are meaningless then, so skip them and let the base issue
  // stand alone. The status couplings do not touch the geometry, so they run
  // regardless.
  const geometryWellFormed =
    AxisAlignedBoxSchema.safeParse(value.boundary).success &&
    BboxWgs84Schema.safeParse(value.bboxWgs84).success;

  if (geometryWellFormed) {
    const ring = value.boundary.coordinates[0] ?? [];
    if (!ring.every((position) => positionInServiceRegion(position))) {
      addRefinementIssue(
        ctx,
        ['boundary'],
        { fieldCode: 'OUTSIDE_SERVICE_REGION' },
        'The boundary lies outside the service region.',
      );
    }

    const [minLon, minLat, maxLon, maxLat] = value.bboxWgs84;
    const bboxInside =
      minLon >= SR_MIN_LON && minLat >= SR_MIN_LAT && maxLon <= SR_MAX_LON && maxLat <= SR_MAX_LAT;
    if (!bboxInside) {
      addRefinementIssue(
        ctx,
        ['bboxWgs84'],
        { fieldCode: 'OUTSIDE_SERVICE_REGION' },
        'The bounding box lies outside the service region.',
      );
    }

    const extent = boundaryExtent(value.boundary);
    const bboxMatchesExtent =
      minLon === extent.minLon &&
      minLat === extent.minLat &&
      maxLon === extent.maxLon &&
      maxLat === extent.maxLat;
    if (!bboxMatchesExtent) {
      addRefinementIssue(
        ctx,
        ['bboxWgs84'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The bounding box must equal the boundary extent.',
      );
    }
  }

  const isReady = value.status === 'READY';
  if (isReady !== (value.networkRevisionId !== undefined)) {
    addRefinementIssue(
      ctx,
      ['networkRevisionId'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A network revision is present exactly when the study area is READY.',
    );
  }

  const isFailed = value.status === 'FAILED';
  if (isFailed !== (value.failure !== undefined)) {
    addRefinementIssue(
      ctx,
      ['failure'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A failure is present exactly when the study area is FAILED.',
    );
  }
  if (value.defaultDemand !== undefined && !isReady) {
    addRefinementIssue(
      ctx,
      ['defaultDemand'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A default demand is present only when the study area is READY.',
    );
  }
});

export type StudyArea = z.infer<typeof StudyAreaSchema>;
export type StudyAreaFailure = z.infer<typeof StudyAreaFailureSchema>;
