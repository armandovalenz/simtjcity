// fast-check arbitraries per Contract (design "Testing strategy"; testing.md).
// Each arbitrary builds only documents its Contract accepts, so a property never
// spends a run on a payload rejected for shape alone. Arbitraries are bounded by
// Contract_Constants and, for corpus use, cap arrays at 3 items and free strings
// at 32 characters. fast-check is a peer dependency of the "./testing" subpath,
// imported only from test and corpus code.
//
// Contract families add their arbitraries here as they land.

import fc from 'fast-check';
import { ROLES, type Role } from '../access/roles.js';
import { CURRENT_SCHEMA_VERSION } from '../primitives/schema-version.js';

/** Corpus cap on free-string length (testing.md). */
const MAX_CORPUS_STRING = 32;
/** Corpus cap on array length (testing.md). */
const MAX_CORPUS_ARRAY = 3;

/** A lowercase UUID (any version), matching `UuidSchema` (19.5). */
export const uuidArbitrary: fc.Arbitrary<string> = fc.uuid().map((value) => value.toLowerCase());

/** A UTC timestamp with millisecond precision, matching `UtcTimestampSchema`. */
export const utcTimestampArbitrary: fc.Arbitrary<string> = fc
  .date({
    min: new Date('1970-01-01T00:00:00.000Z'),
    max: new Date('9999-12-31T23:59:59.999Z'),
    noInvalidDate: true,
  })
  .map((date) => date.toISOString());

/** A lowercase email within the RFC 5321 length limits, matching `EmailSchema` (23.27). */
export const emailArbitrary: fc.Arbitrary<string> = fc
  .tuple(
    fc.stringMatching(/^[a-z0-9]{1,16}$/),
    fc.stringMatching(/^[a-z0-9]{1,12}$/),
    fc.constantFrom('com', 'org', 'net', 'mx'),
  )
  .map(([local, domain, tld]) => `${local}@${domain}.${tld}`);

/** A Role value (23.1). */
export const roleArbitrary: fc.Arbitrary<Role> = fc.constantFrom(...ROLES);

/** A display name of 1 to MAX_CORPUS_STRING characters (23.30). */
export const displayNameArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', 'd', 'e', ' ', '1', '2'), {
    minLength: 1,
    maxLength: MAX_CORPUS_STRING,
  })
  .map((chars) => chars.join(''));

/** A `prj-` project ID, matching `ID_SCHEMAS.prj` (19.1). */
export const projectIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `prj-${suffix}`);

/** `ProjectMembership` documents (23.8). */
export const projectMembershipArbitrary = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.ProjectMembership),
  projectId: projectIdArbitrary,
  userSub: uuidArbitrary,
  addedBy: uuidArbitrary,
  addedAt: utcTimestampArbitrary,
});

/** `AllowlistUser` views (23.24). */
export const allowlistUserArbitrary = fc.record(
  {
    userSub: uuidArbitrary,
    email: emailArbitrary,
    role: roleArbitrary,
    enabled: fc.boolean(),
    createdAt: utcTimestampArbitrary,
    lastSignInAt: utcTimestampArbitrary,
  },
  { requiredKeys: ['userSub', 'email', 'role', 'enabled', 'createdAt'] },
);

/** `CreateAllowlistUserRequest` bodies (23.25). */
export const createAllowlistUserRequestArbitrary = fc.record({
  email: emailArbitrary,
  role: roleArbitrary,
});

/** `ChangeRoleRequest` bodies (23.26). */
export const changeRoleRequestArbitrary = fc.record({
  role: roleArbitrary,
});

/** `ProjectMemberView` items; nullable keys are present and may be `null` (23.31). */
export const projectMemberViewArbitrary = fc.record({
  userSub: uuidArbitrary,
  email: fc.option(emailArbitrary, { nil: null }),
  displayName: fc.option(displayNameArbitrary, { nil: null }),
  role: fc.option(roleArbitrary, { nil: null }),
  addedBy: uuidArbitrary,
  addedAt: utcTimestampArbitrary,
});

/** `ProjectMemberListResponse` pages (23.32). */
export const projectMemberListResponseArbitrary = fc.record({
  items: fc.array(projectMemberViewArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
  nextCursor: fc.option(
    fc.array(fc.constantFrom('a', 'b', 'c', '0', '1', '2', '-', '_'), {
      maxLength: MAX_CORPUS_STRING,
    }).map((chars) => chars.join('')),
    { nil: null },
  ),
});

// --- Project, study area, network (Requirement 9) --------------------------

/** A project name of 1 to MAX_CORPUS_STRING characters (9.1). */
const nameArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', 'd', 'e', ' ', '1', '2'), {
    minLength: 1,
    maxLength: MAX_CORPUS_STRING,
  })
  .map((chars) => chars.join(''));

/** A `net-` network revision ID, matching `ID_SCHEMAS.net` (19.1). */
export const networkRevisionIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `net-${suffix}`);

/** An `area-` study area ID, matching `ID_SCHEMAS.area` (19.1). */
export const areaIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `area-${suffix}`);

/** An opaque S3 key of 1 to MAX_CORPUS_STRING characters. */
const s3KeyArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', '0', '1', '/', '-', '.'), {
    minLength: 1,
    maxLength: MAX_CORPUS_STRING,
  })
  .map((chars) => `projects/${chars.join('')}`);

/** `Project` documents (9.1); `deleting` is present only when `true` (26.12, DC-18). */
export const projectArbitrary = fc.record(
  {
    schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.Project),
    projectId: projectIdArbitrary,
    createdBy: uuidArbitrary,
    name: nameArbitrary,
    createdAt: utcTimestampArbitrary,
    deleting: fc.constant(true),
  },
  { requiredKeys: ['schemaVersion', 'projectId', 'createdBy', 'name', 'createdAt'] },
);

/** `CreateProjectRequest` bodies: only `name` (1.8, 26.13). */
export const createProjectRequestArbitrary = fc.record({
  name: nameArbitrary,
});

/**
 * An Axis_Aligned_Box inside SERVICE_REGION_BBOX_WGS84, paired with its matching
 * bbox, both accepted by `AxisAlignedBoxSchema` / `BboxWgs84Schema` and RF-12.
 */
const SERVICE_REGION = { minLon: -117.13, minLat: 32.27, maxLon: -116.55, maxLat: 32.58 };

const boundaryAndBboxArbitrary: fc.Arbitrary<{
  boundary: { type: 'Polygon'; coordinates: number[][][] };
  bbox: [number, number, number, number];
}> = fc
  .tuple(
    fc.double({ min: 0, max: 0.4, noNaN: true }),
    fc.double({ min: 0, max: 0.2, noNaN: true }),
    fc.double({ min: 0.01, max: 0.1, noNaN: true }),
    fc.double({ min: 0.01, max: 0.1, noNaN: true }),
  )
  .map(([offLon, offLat, width, height]) => {
    // Round so the extent of the ring equals the bbox exactly (RF-12).
    const round = (n: number): number => Math.round(n * 1e6) / 1e6;
    const minLon = round(SERVICE_REGION.minLon + offLon);
    const minLat = round(SERVICE_REGION.minLat + offLat);
    const maxLon = round(Math.min(minLon + width, SERVICE_REGION.maxLon));
    const maxLat = round(Math.min(minLat + height, SERVICE_REGION.maxLat));
    const ring = [
      [minLon, minLat],
      [maxLon, minLat],
      [maxLon, maxLat],
      [minLon, maxLat],
      [minLon, minLat],
    ];
    return {
      boundary: { type: 'Polygon' as const, coordinates: [ring] },
      bbox: [minLon, minLat, maxLon, maxLat] as [number, number, number, number],
    };
  })
  // Guard against a degenerate box when the clamp collapses width or height.
  .filter(({ bbox }) => bbox[0] < bbox[2] && bbox[1] < bbox[3]);

/** `StudyArea` documents (9.2) obeying DC-4, DC-5 and RF-12. */
export const studyAreaArbitrary = fc
  .tuple(
    fc.record({
      schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.StudyArea),
      areaId: areaIdArbitrary,
      projectId: projectIdArbitrary,
      name: nameArbitrary,
      boundaryS3Key: s3KeyArbitrary,
      networkRevisionId: networkRevisionIdArbitrary,
    }),
    boundaryAndBboxArbitrary,
    fc.constantFrom('PENDING', 'PREPARING', 'VALIDATING', 'READY', 'FAILED'),
  )
  .map(([base, geo, status]) => {
    const common = {
      schemaVersion: base.schemaVersion,
      areaId: base.areaId,
      projectId: base.projectId,
      name: base.name,
      boundary: geo.boundary,
      bboxWgs84: geo.bbox,
      boundaryS3Key: base.boundaryS3Key,
      status,
    };
    if (status === 'READY') {
      return { ...common, networkRevisionId: base.networkRevisionId };
    }
    if (status === 'FAILED') {
      return {
        ...common,
        failure: {
          code: 'NETWORK_PARSE_FAILED',
          reasons: [{ reason: 'parse error', ids: [], count: 0 }],
        },
      };
    }
    return common;
  });
