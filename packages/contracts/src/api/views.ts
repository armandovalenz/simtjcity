// API response views required by geospatial-persistence (gap X-03, DC-25). None
// carries `schemaVersion` (DC-9).
//
// - `FixtureBoundaryResponse` (1.14): the fixed Zona Río Fixture_Boundary, the
//   study area cap in km² read per request, and the area method name.
// - `DemandPointerView` (4.5): what a client sees of a demand revision pointer.
//   `synthetic` and `dataLabel` are literals, so no view can describe demand as
//   observed (product truthfulness rule 1).
// - `PresignedArtifact` (15.5): a short-lived download URL for one artifact
//   `role`. `role` is a camelCase identifier because each artifact family has
//   its own closed role set (network, zone set, demand, scenario version).

import { z } from 'zod';
import { SYNTHETIC_DEMAND } from '../constants/labels.js';
import { boundedPositiveNumber, boundedString } from '../primitives/bounded.js';
import { AxisAlignedBoxSchema } from '../primitives/geo.js';
import { ID_SCHEMAS } from '../primitives/ids.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { originFields, refineOrigin } from '../demand/default-demand.js';

/** The only area method: geodesic area on the WGS84 ellipsoid. */
export const AREA_METHOD_WGS84 = 'WGS84_ELLIPSOID_GEODESIC' as const;

export const FixtureBoundaryResponseSchema = z.strictObject({
  fixtureBoundary: AxisAlignedBoxSchema,
  maxStudyAreaKm2: boundedPositiveNumber('MAX_STUDY_AREA_KM2'),
  areaMethod: z.literal(AREA_METHOD_WGS84),
});

export type FixtureBoundaryResponse = z.infer<typeof FixtureBoundaryResponseSchema>;

// `origin` is optional, absent means `USER`, and `assumptionsVersion` is present exactly when `origin`
// is `DEFAULT` (D-15, DC-43, RF-37).
export const DemandPointerViewSchema = z
  .strictObject({
    demandRevisionId: ID_SCHEMAS.demand,
    networkRevisionId: ID_SCHEMAS.net,
    zoneSetRevisionId: ID_SCHEMAS.zones,
    synthetic: z.literal(true),
    dataLabel: z.literal(SYNTHETIC_DEMAND),
    createdAt: UtcTimestampSchema,
    ...originFields,
  })
  .superRefine((value, ctx) => {
    refineOrigin(value, ctx, false);
  });

export type DemandPointerView = z.infer<typeof DemandPointerViewSchema>;

/** An artifact role name: letters and digits, starting with a lowercase letter. */
export const ARTIFACT_ROLE_PATTERN = /^[a-z][A-Za-z0-9]{0,63}$/;

export const PresignedArtifactSchema = z.strictObject({
  role: boundedString('MAX_CODE_LENGTH', { min: 1, pattern: ARTIFACT_ROLE_PATTERN }),
  url: boundedString('MAX_PRESIGNED_URL_LENGTH', { min: 1 }),
  expiresAt: UtcTimestampSchema,
});

export type PresignedArtifact = z.infer<typeof PresignedArtifactSchema>;
