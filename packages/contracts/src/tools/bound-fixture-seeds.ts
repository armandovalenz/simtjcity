// Seed documents for the bound fixture generator (Requirement 20.5). Each seed
// is a valid document of its Contract. `tools/bound-fixtures.ts` takes the
// first seed field that carries a bound and pushes it one element, character or
// unit past the bound. Every registered Contract that uses a bound needs seeds
// that reach each of its bounded fields; generation fails otherwise.
//
// Contract families add their seeds here as they land. A seed reaches a field
// inside an array only when the array holds at least one item, and a field of
// an optional or nullable property only when the seed sets it.

import type { Growth } from './growth-rules.js';
import type { JsonValue } from './json-schema.js';

export interface BoundFixtureSeed {
  readonly document: JsonValue;
  /**
   * Builds item `index` when an array at `pointer` is grown past its bound.
   * Defaults to a copy of the last seed item; set it when the items must stay
   * distinct, so the bound is the only defect (for example unique IDs).
   */
  readonly arrayItem?: (pointer: string, index: number, template: JsonValue) => JsonValue;
  /**
   * Growth rule (`tools/growth-rules.ts`) per JSON Pointer of a bounded field.
   * When set, the fixture for that field is built by the rule, whether it is
   * committed as a document or as a recipe. A fixture over
   * `MAX_COMMITTED_FIXTURE_BYTES` without an entry uses `pad-ascii` for
   * strings and `repeat-last-item` for arrays (design DC-23). `arrayItem` is
   * not serializable, so a recipe never uses it: give a growth rule instead.
   */
  readonly growth?: Readonly<Record<string, Growth>>;
}

const CORRELATION_ID = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';

/** A valid Cognito `sub` (lowercase UUID). */
const USER_SUB = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';
const ADDED_BY = '1c7f2d4f-7b5f-4e3c-8a2b-3d4e5f6a7b8c';
const ADDED_AT = '2026-01-02T03:04:05.000Z';
/** A member view whose nullable fields are present, so a seed reaches their bounds. */
const MEMBER_VIEW = {
  userSub: USER_SUB,
  email: 'member@example.com',
  displayName: 'Member One',
  role: 'simtj-player',
  addedBy: ADDED_BY,
  addedAt: ADDED_AT,
};

/**
 * A small Axis_Aligned_Box well inside SERVICE_REGION_BBOX_WGS84, with room to
 * spare on every side. The ring is closed and its extent equals the bbox below.
 * The box sits far enough from the service-region edges that growing a longitude
 * or latitude one unit past its bound (181 / 91) leaves it outside the region,
 * so the position bound is the only defect the generator can reach there.
 */
const STUDY_AREA_RING = [
  [-117.0, 32.4],
  [-116.9, 32.4],
  [-116.9, 32.5],
  [-117.0, 32.5],
  [-117.0, 32.4],
];
const STUDY_AREA_BBOX = [-117.0, 32.4, -116.9, 32.5];

export const BOUND_FIXTURE_SEEDS: Readonly<Record<string, readonly BoundFixtureSeed[]>> =
  Object.freeze({
    ErrorEnvelope: [
      {
        document: {
          code: 'VALIDATION_ERROR',
          message: 'The request failed validation.',
          correlationId: CORRELATION_ID,
          retryable: false,
          fieldErrors: [{ path: '/name', code: 'REQUIRED', message: 'This field is required.' }],
        },
      },
    ],
    // schemaVersion ends in a non-zero digit so that padding the bound fixture by
    // repeating the last character keeps the reader pattern matching (the only
    // defect is TOO_LONG, not a format failure).
    ProjectMembership: [
      {
        document: {
          schemaVersion: '1.0.1',
          projectId: 'prj-001',
          userSub: USER_SUB,
          addedBy: ADDED_BY,
          addedAt: ADDED_AT,
        },
      },
    ],
    AllowlistUser: [
      {
        document: {
          userSub: USER_SUB,
          email: 'user@example.com',
          role: 'simtj-scenario-admin',
          enabled: true,
          createdAt: ADDED_AT,
          lastSignInAt: ADDED_AT,
        },
      },
    ],
    CreateAllowlistUserRequest: [
      {
        document: {
          email: 'user@example.com',
          role: 'simtj-scenario-runner',
        },
      },
    ],
    ProjectMemberView: [{ document: { ...MEMBER_VIEW } }],
    ProjectMemberListResponse: [
      {
        document: {
          items: [{ ...MEMBER_VIEW }],
          nextCursor: 'cursor-0',
        },
      },
    ],
    // schemaVersion ends in a non-zero digit so padding the fixture keeps the
    // reader pattern matching; TOO_LONG is then the only defect.
    Project: [
      {
        document: {
          schemaVersion: '1.0.1',
          projectId: 'prj-001',
          createdBy: USER_SUB,
          name: 'Zona Rio study',
          createdAt: ADDED_AT,
          deleting: false,
        },
      },
    ],
    CreateProjectRequest: [
      {
        document: {
          name: 'Zona Rio study',
        },
      },
    ],
    // A FAILED study area, so `failure` is present and the generator reaches the
    // bounds inside it. The box is well inside the service region (see
    // STUDY_AREA_RING), so growing a coordinate past its bound is the only
    // defect at that position.
    StudyArea: [
      {
        document: {
          schemaVersion: '1.0.1',
          areaId: 'area-001',
          projectId: 'prj-001',
          name: 'Zona Rio study',
          boundary: { type: 'Polygon', coordinates: [STUDY_AREA_RING] },
          bboxWgs84: STUDY_AREA_BBOX,
          boundaryS3Key: 'projects/prj-001/areas/area-001/boundary.geojson',
          status: 'FAILED',
          failure: {
            code: 'NETWORK_PARSE_FAILED',
            reasons: [{ reason: 'netconvert could not parse the extract', ids: ['e1'], count: 1 }],
          },
        },
      },
    ],
  });
