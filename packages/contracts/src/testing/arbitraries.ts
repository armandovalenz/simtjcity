// fast-check arbitraries per Contract (design "Testing strategy"; testing.md).
// Each arbitrary builds only documents its Contract accepts, so a property never
// spends a run on a payload rejected for shape alone. Arbitraries are bounded by
// Contract_Constants and, for corpus use, cap arrays at 3 items and free strings
// at 32 characters. fast-check is a peer dependency of the "./testing" subpath,
// imported only from test and corpus code.
//
// Contract families add their arbitraries here as they land.

import fc from 'fast-check';
import { USER_STATUSES } from '../access/allowlist.js';
import { ROLES, type Role } from '../access/roles.js';
import { PLANNING_GOALS, PLANNING_LOCALES } from '../constants/planning.js';
import {
  PROJECT_DELETION_STATUSES,
  projectDeletionExpiresAt,
} from '../project/project-deletion.js';
import { VEHICLE_CLASSES } from '../demand/vehicle-class.js';
import {
  CONNECTION_DIRECTIONS,
  CONNECTION_STATES,
  NETWORK_JUNCTION_TYPES,
  SUMO_VEHICLE_CLASSES,
} from '../network/network-geometry.js';
import { CURRENT_SCHEMA_VERSION } from '../primitives/schema-version.js';
import { ERROR_CODES, ERROR_CODE_TABLE } from '../errors/codes.js';
import { DATA_LABELS, SYNTHETIC_DEMAND, SYNTHETIC_DEMAND_LIMITATION } from '../constants/labels.js';
import { D02_METRICS } from '../constants/metrics.js';
import { MAX_TELEMETRY_PARTS } from '../constants/bounds.js';
import { SYSTEM_ACTOR_ID } from '../constants/default-demand.js';
import { DEFAULT_DEMAND_STATUSES, GATEWAY_DIRECTIONS } from '../demand/default-demand.js';
import { FAILURE_CATEGORIES, RUN_TRANSITIONS } from '../run/lifecycle.js';

// --- Default synthetic demand origin (D-15, DC-43) -------------------------
/** An `assumptionsVersion` matching `ASSUMPTIONS_VERSION_PATTERN`. */
export const assumptionsVersionArbitrary: fc.Arbitrary<string> = fc
  .tuple(fc.nat(9), fc.nat(9), fc.nat(9))
  .map(
    ([major, minor, patch]) => `default-demand-${String(major)}.${String(minor)}.${String(patch)}`,
  );
interface OriginVariant {
  readonly isDefault: boolean;
  readonly fields: { readonly origin?: 'DEFAULT' | 'USER'; readonly assumptionsVersion?: string };
}
/**
 * The origin fields of a D-15 carrier: no `origin` (a document written before D-15), `USER`, or
 * `DEFAULT` with its `assumptionsVersion`. A carrier with a `createdBy` also takes the system actor
 * when the variant is `DEFAULT` (RF-37); `withOrigin` does both.
 */
export const originVariantArbitrary: fc.Arbitrary<OriginVariant> = fc.oneof(
  fc.constant<OriginVariant>({ isDefault: false, fields: {} }),
  fc.constant<OriginVariant>({ isDefault: false, fields: { origin: 'USER' } }),
  assumptionsVersionArbitrary.map<OriginVariant>((assumptionsVersion) => ({
    isDefault: true,
    fields: { origin: 'DEFAULT', assumptionsVersion },
  })),
);
/** Adds the origin fields of `variant` to `doc`, and the system actor as `createdBy` when it is a default. */
function withOrigin<T extends object>(
  doc: T,
  variant: OriginVariant,
  hasCreatedBy: boolean,
): T & { origin?: 'DEFAULT' | 'USER'; assumptionsVersion?: string; createdBy?: string } {
  return {
    ...doc,
    ...(hasCreatedBy && variant.isDefault ? { createdBy: SYSTEM_ACTOR_ID } : {}),
    ...variant.fields,
  };
}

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
    userStatus: fc.constantFrom(...USER_STATUSES),
    createdAt: utcTimestampArbitrary,
    lastSignInAt: utcTimestampArbitrary,
  },
  { requiredKeys: ['userSub', 'email', 'role', 'enabled', 'userStatus', 'createdAt'] },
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
    fc
      .array(fc.constantFrom('a', 'b', 'c', '0', '1', '2', '-', '_'), {
        maxLength: MAX_CORPUS_STRING,
      })
      .map((chars) => chars.join('')),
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
export const s3KeyArbitrary: fc.Arbitrary<string> = fc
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
 * `ProjectDeletionRecord` documents (26.1) obeying RF-33, RF-34 and RF-15. The
 * `status` drives which fields are present: a DELETING record has none of the
 * finished fields; a DELETED record carries `finishedAt` (at or after
 * `startedAt`), the two counts and `expiresAt` = `projectDeletionExpiresAt`; a
 * FAILED record carries `finishedAt` and a `failure` with a table-correct
 * `retryable`. `finishedAt` is always drawn at or after `startedAt`.
 */
export const projectDeletionRecordArbitrary = fc
  .tuple(
    fc.record({
      schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.ProjectDeletionRecord),
      projectId: projectIdArbitrary,
      requestedBy: uuidArbitrary,
      correlationId: uuidArbitrary,
    }),
    fc.constantFrom(...PROJECT_DELETION_STATUSES),
    // A started time and a non-negative elapsed millisecond offset, so finishedAt
    // is always at or after startedAt (RF-34).
    fc
      .date({
        min: new Date('1970-01-01T00:00:00.000Z'),
        max: new Date('9990-12-31T23:59:59.999Z'),
        noInvalidDate: true,
      })
      .map((date) => date.getTime()),
    fc.integer({ min: 0, max: 86_400_000 }),
    fc.integer({ min: 0, max: 1_000_000 }),
    fc.integer({ min: 0, max: 1_000_000 }),
    fc.constantFrom(...ERROR_CODES),
  )
  .map(([base, status, startedMillis, elapsedMillis, objectCount, itemCount, failureCode]) => {
    const startedAt = new Date(startedMillis).toISOString();
    const finishedAt = new Date(startedMillis + elapsedMillis).toISOString();
    const common = { ...base, status, startedAt };
    if (status === 'DELETING') return common;
    if (status === 'DELETED') {
      return {
        ...common,
        finishedAt,
        deletedObjectCount: objectCount,
        deletedItemCount: itemCount,
        expiresAt: projectDeletionExpiresAt(finishedAt),
      };
    }
    return {
      ...common,
      finishedAt,
      failure: { code: failureCode, retryable: ERROR_CODE_TABLE[failureCode].retryable },
    };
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

/**
 * `DefaultDemand` objects (RF-40): READY carries both revision IDs, FAILED a failure whose
 * `retryable` matches the code table, PENDING and BUILDING carry at most the zone set revision ID.
 */
export const defaultDemandArbitrary = fc
  .tuple(
    fc.constantFrom(...DEFAULT_DEMAND_STATUSES),
    assumptionsVersionArbitrary,
    fc.stringMatching(/^[a-z0-9]{1,12}$/).map((suffix) => `zones-${suffix}`),
    fc.stringMatching(/^[a-z0-9]{1,12}$/).map((suffix) => `demand-${suffix}`),
    fc.constantFrom(...ERROR_CODES),
    fc.boolean(),
  )
  .map(([status, assumptionsVersion, zoneSetRevisionId, demandRevisionId, code, withZoneSet]) => {
    const common = { status, assumptionsVersion };
    if (status === 'READY') return { ...common, zoneSetRevisionId, demandRevisionId };
    if (status === 'FAILED') {
      return {
        ...common,
        ...(withZoneSet ? { zoneSetRevisionId } : {}),
        failure: { code, retryable: ERROR_CODE_TABLE[code].retryable },
      };
    }
    return withZoneSet ? { ...common, zoneSetRevisionId } : common;
  });

/** `DefaultDemandInputs` documents (RF-39): unique gateway edges, none in the internal zone. */
export const defaultDemandInputsArbitrary = fc
  .tuple(
    fc.stringMatching(/^[a-z0-9]{1,12}$/).map((suffix) => `net-${suffix}`),
    fc.stringMatching(/^[a-z0-9]{1,12}$/).map((suffix) => `zones-${suffix}`),
    assumptionsVersionArbitrary,
    fc.uniqueArray(
      fc.record({
        edgeId: fc.stringMatching(/^[a-z0-9]{1,16}$/).map((id) => `e${id}`),
        direction: fc.constantFrom(...GATEWAY_DIRECTIONS),
      }),
      { maxLength: MAX_CORPUS_ARRAY, selector: (gateway) => gateway.edgeId },
    ),
  )
  .map(([networkRevisionId, zoneSetRevisionId, assumptionsVersion, gateways]) => ({
    schemaVersion: CURRENT_SCHEMA_VERSION.DefaultDemandInputs,
    networkRevisionId,
    zoneSetRevisionId,
    assumptionsVersion,
    internalZoneId: 'zone-internal',
    gatewayEdges: gateways.map((gateway, index) => ({
      ...gateway,
      zoneId: `zone-gw-${String(index)}`,
    })),
  }));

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
    fc.option(defaultDemandArbitrary, { nil: undefined }),
  )
  .map(([base, geo, status, defaultDemand]) => {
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
      return {
        ...common,
        networkRevisionId: base.networkRevisionId,
        ...(defaultDemand === undefined ? {} : { defaultDemand }),
      };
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

// --- Network revision (Requirements 3, 9) ----------------------------------

/** A SUMO-native ID of 1 to MAX_CORPUS_STRING printable characters, matching `SumoIdSchema`. */
export const sumoIdArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', '1', '2', '-', '#', '_', ':'), {
    minLength: 1,
    maxLength: MAX_CORPUS_STRING,
  })
  .map((chars) => `e${chars.join('')}`);

/** A `sha256:<64 hex>` checksum, matching `Sha256ChecksumSchema` (4.4). */
export const sha256ChecksumArbitrary: fc.Arbitrary<string> = fc
  .array(
    fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f'),
    {
      minLength: 64,
      maxLength: 64,
    },
  )
  .map((chars) => `sha256:${chars.join('')}`);

/** A bbox inside SERVICE_REGION_BBOX_WGS84 with min < max on both axes, matching `BboxWgs84Schema`. */
const serviceRegionBboxArbitrary: fc.Arbitrary<[number, number, number, number]> =
  boundaryAndBboxArbitrary.map(({ bbox }) => bbox);

/** A `YYYY-MM-DD` extract date, matching `EXTRACT_DATE_PATTERN`. */
const extractDateArbitrary: fc.Arbitrary<string> = fc
  .tuple(
    fc.integer({ min: 2000, max: 2099 }),
    fc.integer({ min: 1, max: 12 }),
    fc.integer({ min: 1, max: 28 }),
  )
  .map(([y, m, d]) => `${String(y)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);

/** The ten network artifact roles, in design order (RF-28); `sidewalks` is the optional 1.1.0 role (DC-46). */
const NETWORK_ARTIFACT_ROLE_VALUES = [
  'boundary',
  'sourceOsm',
  'roads',
  'network',
  'conversionSettings',
  'idMapping',
  'networkIdIndex',
  'featureIndex',
  'networkGeometry',
  'sidewalks',
] as const;

/** An optional `quality` block of a `NetworkRevisionManifest` (DC-42); `undefined` when absent. */
const shareArbitrary = fc.double({ min: 0, max: 1, noNaN: true });
const networkQualityArbitrary = fc.option(
  fc.record(
    {
      vehicleComponents: fc.integer({ min: 0, max: 1_000 }),
      deadEndShare: shareArbitrary,
      nameCoverageAll: shareArbitrary,
      nameCoverageStudy: shareArbitrary,
      serviceEdgeShare: shareArbitrary,
      extentRatio: fc.double({ min: 0, max: 1_000, noNaN: true }),
      edges: fc.integer({ min: 0, max: 50_000 }),
      lengthKm: fc.double({ min: 0, max: 100_000, noNaN: true }),
    },
    {
      requiredKeys: [
        'vehicleComponents',
        'deadEndShare',
        'serviceEdgeShare',
        'extentRatio',
        'edges',
        'lengthKm',
      ],
    },
  ),
  { nil: undefined },
);
/**
 * `NetworkRevisionManifest` documents (9.3) obeying RF-28: the artifacts carry
 * distinct roles and distinct S3 keys, so `s3Key` uniqueness holds. The corpus
 * caps the artifact list at MAX_CORPUS_ARRAY distinct roles.
 */
export const networkRevisionManifestArbitrary = fc
  .tuple(
    fc.record({
      schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.NetworkRevisionManifest),
      networkRevisionId: networkRevisionIdArbitrary,
      projectId: projectIdArbitrary,
      areaId: areaIdArbitrary,
      provider: nameArbitrary,
      extractDate: extractDateArbitrary,
      attribution: nameArbitrary,
      includeTransit: fc.boolean(),
      bufferMeters: fc.integer({ min: 0, max: 5_000 }),
      netconvertVersion: fc.constantFrom('1.19.0', '1.20.0', '1.21.0'),
      edgeCount: fc.integer({ min: 0, max: 1_000 }),
      junctionCount: fc.integer({ min: 0, max: 1_000 }),
      idMappingChecksum: sha256ChecksumArbitrary,
      createdAt: utcTimestampArbitrary,
    }),
    serviceRegionBboxArbitrary,
    networkQualityArbitrary,
    // A unique, non-empty subset of the ten roles, in design order.
    fc
      .subarray([...NETWORK_ARTIFACT_ROLE_VALUES], { minLength: 1, maxLength: MAX_CORPUS_ARRAY })
      .map((roles) =>
        roles.map((role, index) => ({
          role,
          s3Key: `projects/${role}-${String(index)}.bin`,
          checksum: `sha256:${'0'.repeat(63)}${String(index % 10)}`,
          bytes: index,
        })),
      ),
  )
  .map(([base, bbox, quality, artifacts]) => ({
    schemaVersion: base.schemaVersion,
    networkRevisionId: base.networkRevisionId,
    projectId: base.projectId,
    areaId: base.areaId,
    source: {
      provider: base.provider,
      extractDate: base.extractDate,
      license: 'ODbL-1.0' as const,
      attribution: base.attribution,
    },
    extractionOptions: {
      highwayTypes: ['primary', 'secondary'],
      includeTransit: base.includeTransit,
    },
    bufferMeters: base.bufferMeters,
    projection: '+proj=utm +zone=11 +datum=WGS84',
    netconvertVersion: base.netconvertVersion,
    edgeCount: base.edgeCount,
    junctionCount: base.junctionCount,
    bboxWgs84: bbox,
    idMappingS3Key: `projects/${base.networkRevisionId}/id-mapping.json`,
    idMappingChecksum: base.idMappingChecksum,
    artifacts,
    ...(quality === undefined ? {} : { quality }),
    createdAt: base.createdAt,
  }));

/** `NetworkIdIndex` documents (3.2); every ID list is capped at MAX_CORPUS_ARRAY. */
export const networkIdIndexArbitrary = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.NetworkIdIndex),
  networkRevisionId: networkRevisionIdArbitrary,
  edgeIds: fc.array(sumoIdArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
  junctionIds: fc.array(sumoIdArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
  signalizedJunctionIds: fc.array(
    fc.record({
      junctionId: sumoIdArbitrary,
      phaseIds: fc.array(sumoIdArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
    }),
    { maxLength: MAX_CORPUS_ARRAY },
  ),
  transitStopIds: fc.array(sumoIdArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
  transitRouteIds: fc.array(sumoIdArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
});

// --- Zones (Requirement 24) ------------------------------------------------

/** A `zones-` zone set revision ID, matching `ID_SCHEMAS.zones` (19.1). */
export const zoneSetRevisionIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `zones-${suffix}`);

/** A small closed Polygon ring (RF-11): a rectangle in WGS84, first position repeated. */
const polygonRingArbitrary: fc.Arbitrary<number[][]> = fc
  .tuple(
    fc.double({ min: -117.1, max: -117.0, noNaN: true }),
    fc.double({ min: 32.3, max: 32.4, noNaN: true }),
    fc.double({ min: 0.01, max: 0.05, noNaN: true }),
    fc.double({ min: 0.01, max: 0.05, noNaN: true }),
  )
  .map(([minLon, minLat, width, height]) => {
    const round = (n: number): number => Math.round(n * 1e6) / 1e6;
    const a = round(minLon);
    const b = round(minLat);
    const c = round(minLon + width);
    const d = round(minLat + height);
    return [
      [a, b],
      [c, b],
      [c, d],
      [a, d],
      [a, b],
    ];
  });

const zonePolygonArbitrary = polygonRingArbitrary.map((ring) => ({
  type: 'Polygon' as const,
  coordinates: [ring],
}));

/** A unique list of 0 to MAX_CORPUS_ARRAY SUMO-native edge IDs. */
const edgeIdListArbitrary: fc.Arbitrary<string[]> = fc.uniqueArray(sumoIdArbitrary, {
  maxLength: MAX_CORPUS_ARRAY,
});

/**
 * A Zone feature (24.5) obeying RF-16. An INTERNAL zone has empty
 * `gatewayEdgeIds`; a SURROUNDING zone draws gateways and takes its source and
 * sink edges from them, so the subset rule holds.
 */
export const zoneArbitrary = fc
  .tuple(
    zonePolygonArbitrary,
    sumoIdArbitrary,
    nameArbitrary,
    fc.constantFrom('INTERNAL', 'SURROUNDING'),
    fc.uniqueArray(sumoIdArbitrary, { minLength: 1, maxLength: MAX_CORPUS_ARRAY }),
    edgeIdListArbitrary,
  )
  .map(([geometry, zoneId, name, kind, gateways, internalEdges]) => {
    if (kind === 'INTERNAL') {
      return {
        type: 'Feature' as const,
        geometry,
        properties: {
          zoneId,
          name,
          kind,
          gatewayEdgeIds: [] as string[],
          sourceEdgeIds: internalEdges,
          sinkEdgeIds: internalEdges,
        },
      };
    }
    return {
      type: 'Feature' as const,
      geometry,
      properties: {
        zoneId,
        name,
        kind,
        gatewayEdgeIds: gateways,
        sourceEdgeIds: gateways.slice(0, 1),
        sinkEdgeIds: gateways.slice(-1),
      },
    };
  });

/** A ZoneInput feature (24.6): a Zone feature without the two derived edge lists. */
export const zoneInputArbitrary = zoneArbitrary.map((zone) => ({
  type: zone.type,
  geometry: zone.geometry,
  properties: {
    zoneId: zone.properties.zoneId,
    name: zone.properties.name,
    kind: zone.properties.kind,
    gatewayEdgeIds: zone.properties.gatewayEdgeIds,
  },
}));

/** A list of features with distinct `zoneId` and `name`, built from a base arbitrary (RF-17). */
function distinctFeatures<T extends { properties: { zoneId: string; name: string } }>(
  base: fc.Arbitrary<T>,
): fc.Arbitrary<T[]> {
  return fc.array(base, { maxLength: MAX_CORPUS_ARRAY }).map((features) =>
    features.map((feature, index) => ({
      ...feature,
      properties: {
        ...feature.properties,
        zoneId: `z${String(index)}-${feature.properties.zoneId}`.slice(0, 32),
        name: `${String(index)} ${feature.properties.name}`.slice(0, 32),
      },
    })),
  );
}

/** `ZoneSet` documents (24.10) obeying RF-17. */
export const zoneSetArbitrary = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.ZoneSet),
  zoneSetRevisionId: zoneSetRevisionIdArbitrary,
  networkRevisionId: networkRevisionIdArbitrary,
  type: fc.constant('FeatureCollection' as const),
  features: distinctFeatures(zoneArbitrary),
});

/** `CreateZoneSetRequest` bodies (24.9) obeying RF-17. */
export const createZoneSetRequestArbitrary = fc.record({
  zones: fc.record({
    type: fc.constant('FeatureCollection' as const),
    features: distinctFeatures(zoneInputArbitrary),
  }),
  parentZoneSetRevisionId: fc.option(zoneSetRevisionIdArbitrary, { nil: null }),
});

/** `ZoneSetManifest` documents (24.12) obeying RF-18 and RF-28. */
export const zoneSetManifestArbitrary = fc
  .tuple(zoneSetManifestBaseArbitrary(), originVariantArbitrary)
  .map(([doc, variant]) => withOrigin(doc, variant, true));
function zoneSetManifestBaseArbitrary() {
  return fc.record({
    schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.ZoneSetManifest),
    zoneSetRevisionId: zoneSetRevisionIdArbitrary,
    parentZoneSetRevisionId: fc.option(zoneSetRevisionIdArbitrary, { nil: null }),
    networkRevisionId: networkRevisionIdArbitrary,
    areaId: areaIdArbitrary,
    zoneCount: fc.integer({ min: 1, max: 40 }),
    gatewayToleranceMeters: fc.integer({ min: 0, max: 100 }),
    artifacts: fc.constant([
      {
        role: 'zonesGeojson',
        s3Key: 'projects/p/zones/zones-1/zones.geojson',
        checksum: `sha256:${'0'.repeat(64)}`,
        bytes: 2048,
      },
      {
        role: 'zonesTaz',
        s3Key: 'projects/p/zones/zones-1/zones.taz.xml',
        checksum: `sha256:${'1'.repeat(64)}`,
        bytes: 1024,
      },
    ]),
    createdBy: uuidArbitrary,
    createdAt: utcTimestampArbitrary,
  });
}

// --- Demand inputs (Requirement 24) ----------------------------------------

/** A `demand-` demand revision ID, matching `ID_SCHEMAS.demand` (19.1). */
export const demandRevisionIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `demand-${suffix}`);

/** A `v` plus 6-digit scenario version ID in v000001..v999999, matching `VersionIdSchema`. */
export const versionIdArbitrary: fc.Arbitrary<string> = fc
  .integer({ min: 1, max: 999_999 })
  .map((n) => `v${String(n).padStart(6, '0')}`);

/** A Vehicle_Class value (24.2); never `bus`. */
export const vehicleClassArbitrary = fc.constantFrom(...VEHICLE_CLASSES);

/** A `TrafficInput` (24.14). */
export const trafficInputArbitrary = fc.record({
  edgeId: sumoIdArbitrary,
  zoneId: sumoIdArbitrary,
  direction: fc.constantFrom('SOURCE', 'SINK', 'BOTH'),
});

/** An `OdCell` (24.15); `vehicleClass` is never `bus`. */
export const odCellArbitrary = fc.record({
  originZoneId: sumoIdArbitrary,
  destinationZoneId: sumoIdArbitrary,
  vehicleClass: vehicleClassArbitrary,
  vehiclesPerHour: fc.integer({ min: 0, max: 10_000 }),
});

/**
 * An `OdMatrix` (24.16) with pairwise-distinct OD_Keys (RF-19). Each cell gets a
 * distinct origin ID by index, so no two cells can share an OD_Key.
 */
export const odMatrixArbitrary: fc.Arbitrary<unknown[]> = fc
  .array(odCellArbitrary, { maxLength: MAX_CORPUS_ARRAY })
  .map((cells) =>
    cells.map((cell, index) => ({
      ...cell,
      originZoneId: `o${String(index)}-${cell.originZoneId}`,
    })),
  );

/** A `TimeProfile` (24.19) obeying RF-21: `endSeconds > startSeconds`. */
export const timeProfileArbitrary = fc
  .tuple(
    fc.integer({ min: 0, max: 40_000 }),
    fc.integer({ min: 1, max: 40_000 }),
    fc.integer({ min: 1, max: 3_600 }),
    fc.array(fc.double({ min: 0, max: 1, noNaN: true }), {
      minLength: 1,
      maxLength: MAX_CORPUS_ARRAY,
    }),
  )
  .map(([start, span, sliceSeconds, shares]) => ({
    timeWindow: { startSeconds: start, endSeconds: start + span },
    sliceSeconds,
    sliceShares: shares,
  }));

/**
 * The demand-draft fields shared by `CreateDemandBuildRequest` and
 * `DemandRequest` (24.20), obeying RF-19 and RF-20. Traffic inputs get a distinct
 * `edgeId` by index so the uniqueness rule holds; `timeProfile` is sometimes
 * omitted.
 */
const demandDraftArbitrary = fc.record(
  {
    zoneSetRevisionId: zoneSetRevisionIdArbitrary,
    trafficInputs: fc
      .array(trafficInputArbitrary, { maxLength: MAX_CORPUS_ARRAY })
      .map((inputs) =>
        inputs.map((input, index) => ({ ...input, edgeId: `e${String(index)}-${input.edgeId}` })),
      ),
    odMatrix: odMatrixArbitrary,
    timeProfile: timeProfileArbitrary,
    seed: fc.integer({ min: 0, max: 2_147_483_647 }),
  },
  { requiredKeys: ['zoneSetRevisionId', 'trafficInputs', 'odMatrix', 'seed'] },
);

/** `CreateDemandBuildRequest` bodies (24.20), the Demand_Draft. */
export const createDemandBuildRequestArbitrary = demandDraftArbitrary;

/** `DemandRequest` documents (24.22, DC-9): the draft plus server-set fields. */
export const demandRequestArbitrary = fc
  .tuple(
    demandDraftArbitrary,
    projectIdArbitrary,
    networkRevisionIdArbitrary,
    fc.option(uuidArbitrary, { nil: undefined }),
  )
  .map(([draft, projectId, networkRevisionId, correlationId]) => ({
    schemaVersion: CURRENT_SCHEMA_VERSION.DemandRequest,
    ...draft,
    projectId,
    networkRevisionId,
    ...(correlationId === undefined ? {} : { correlationId }),
  }));

/**
 * `DemandOdInputs` documents (X-01): the draft's traffic inputs and OD matrix
 * (RF-19, RF-20 hold by construction) plus a required, RF-21-valid time profile.
 */
export const demandOdInputsArbitrary = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.DemandOdInputs),
  trafficInputs: fc
    .array(trafficInputArbitrary, { maxLength: MAX_CORPUS_ARRAY })
    .map((inputs) =>
      inputs.map((input, index) => ({ ...input, edgeId: `e${String(index)}-${input.edgeId}` })),
    ),
  odMatrix: odMatrixArbitrary,
  timeProfile: timeProfileArbitrary,
});
/** `DemandSwitch` records (24.29) obeying RF-23: the two revisions differ. */
export const demandSwitchArbitrary = fc
  .tuple(
    fc.stringMatching(/^[a-z0-9]{1,10}$/),
    fc.stringMatching(/^[a-z0-9]{1,10}$/),
    uuidArbitrary,
    utcTimestampArbitrary,
  )
  .map(([from, to, selectedBy, selectedAt]) => ({
    fromDemandRevisionId: `demand-from-${from}`,
    toDemandRevisionId: `demand-to-${to}`,
    selectedBy,
    selectedAt,
  }));

/** `DemandSwitchRequest` bodies (24.31). */
export const demandSwitchRequestArbitrary = fc.record({
  expectedHeadVersionId: versionIdArbitrary,
  demandRevisionId: demandRevisionIdArbitrary,
});

// --- Demand builds and manifest (Requirement 24) ---------------------------

/** A `dbuild-` demand build ID, matching `ID_SCHEMAS.dbuild` (24.41). */
export const demandBuildIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `dbuild-${suffix}`);

/** A `DemandBuild.failure`, with `retryable` always matching the code table (RF-15). */
const demandBuildFailureArbitrary = fc
  .record(
    {
      code: fc.constantFrom(...ERROR_CODES),
      message: fc
        .array(fc.constantFrom('a', 'b', 'c', ' ', '1'), {
          minLength: 0,
          maxLength: MAX_CORPUS_STRING,
        })
        .map((chars) => chars.join('')),
      details: fc.option(
        fc.record(
          {
            totalTrips: fc.integer({ min: 0, max: 1_000 }),
            byVehicleClass: fc.constant(
              Object.fromEntries(VEHICLE_CLASSES.map((c) => [c, 0])) as Record<string, number>,
            ),
            tool: nameArbitrary,
          },
          { requiredKeys: [] },
        ),
        { nil: undefined },
      ),
    },
    { requiredKeys: ['code', 'message'] },
  )
  .map((failure) => {
    const retryable = ERROR_CODE_TABLE[failure.code].retryable;
    const { details, ...rest } = failure;
    return details === undefined ? { ...rest, retryable } : { ...rest, retryable, details };
  });

/**
 * `DemandBuild` documents (24.25) obeying RF-22 and RF-15. A READY build carries
 * a `demandRevisionId` and no `failure`; a FAILED build carries a `failure` with
 * a table-correct `retryable` and no `demandRevisionId`; a PENDING or BUILDING
 * build carries neither.
 */
export const demandBuildArbitrary = fc
  .tuple(
    fc.record({
      schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.DemandBuild),
      demandBuildId: demandBuildIdArbitrary,
      projectId: projectIdArbitrary,
      zoneSetRevisionId: zoneSetRevisionIdArbitrary,
      networkRevisionId: networkRevisionIdArbitrary,
      inputsS3Key: s3KeyArbitrary,
      createdBy: uuidArbitrary,
      correlationId: uuidArbitrary,
      createdAt: utcTimestampArbitrary,
    }),
    fc.constantFrom('PENDING', 'BUILDING', 'READY', 'FAILED'),
    demandRevisionIdArbitrary,
    demandBuildFailureArbitrary,
    originVariantArbitrary,
  )
  .map(([base, status, demandRevisionId, failure, variant]) => {
    const common = withOrigin(
      { ...base, status, synthetic: true as const, dataLabel: SYNTHETIC_DEMAND },
      variant,
      true,
    );
    if (status === 'READY') return { ...common, demandRevisionId };
    if (status === 'FAILED') return { ...common, failure };
    return common;
  });

/** `PerClassCounts` (X-01): one non-negative trip count per `VehicleClass`, no other key. */
export const perClassCountsArbitrary: fc.Arbitrary<Record<string, number>> = fc
  .array(fc.integer({ min: 0, max: 1_000_000 }), {
    minLength: VEHICLE_CLASSES.length,
    maxLength: VEHICLE_CLASSES.length,
  })
  .map((counts) => Object.fromEntries(VEHICLE_CLASSES.map((c, i) => [c, counts[i] ?? 0])));

/**
 * `DemandPointer` documents (X-01) obeying the status coupling: a READY pointer
 * carries `manifestS3Key` and `manifestChecksum` and no `failure`; a FAILED
 * pointer carries only `failure` (a bare error code).
 */
export const demandPointerArbitrary = fc
  .tuple(
    fc.record({
      schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.DemandPointer),
      demandRevisionId: demandRevisionIdArbitrary,
      projectId: projectIdArbitrary,
      networkRevisionId: networkRevisionIdArbitrary,
      zoneSetRevisionId: zoneSetRevisionIdArbitrary,
      demandBuildId: demandBuildIdArbitrary,
      inputFingerprint: sha256ChecksumArbitrary,
      correlationId: uuidArbitrary,
      createdAt: utcTimestampArbitrary,
    }),
    fc.constantFrom('READY', 'FAILED'),
    s3KeyArbitrary,
    sha256ChecksumArbitrary,
    fc.constantFrom(...ERROR_CODES),
    originVariantArbitrary,
  )
  .map(([base, status, manifestS3Key, manifestChecksum, code, variant]) => {
    const common = withOrigin(
      { ...base, synthetic: true as const, dataLabel: SYNTHETIC_DEMAND },
      variant,
      false,
    );
    return status === 'READY'
      ? { ...common, status, manifestS3Key, manifestChecksum }
      : { ...common, status, failure: { code } };
  });

/** Per-class counts: one non-negative integer per VehicleClass, no other key (PerClassCounts). */
function perClassCounts(value: number): Record<string, number> {
  return Object.fromEntries(VEHICLE_CLASSES.map((c) => [c, value]));
}

/** A `defaultProfile` (RF-38): the split sums to 1 and used plus excluded edges equal the count. */
export const defaultProfileArbitrary = fc
  .tuple(
    fc.tuple(
      fc.integer({ min: 0, max: 10_000 }),
      fc.integer({ min: 0, max: 10_000 }),
      fc.integer({ min: 0, max: 10_000 }),
      fc.integer({ min: 0, max: 10_000 }),
    ),
    fc.integer({ min: 0, max: 10_000 }),
    fc.integer({ min: 0, max: 100 }),
    fc.double({ min: 0, max: 1, noNaN: true }),
    fc.double({ min: 0, max: 1, noNaN: true }),
    fc.integer({ min: 1, max: 10_000_000 }),
    fc.integer({ min: 0, max: 3 }),
    fc.double({ min: 0.001, max: 1, noNaN: true }),
    fc.uniqueArray(sumoIdArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
    fc.array(fc.integer({ min: 0, max: 10_000 }), {
      minLength: MAX_CORPUS_ARRAY,
      maxLength: MAX_CORPUS_ARRAY,
    }),
  )
  .map(
    ([
      [primary, secondary, tertiary, other],
      cap,
      passengerPercent,
      through,
      intrazonal,
      tripBudget,
      excluded,
      budgetScale,
      edgeIds,
      capacities,
    ]) => ({
      ratePerLaneVehiclesPerHour: { primary, secondary, tertiary, other },
      gatewayEdgeCapVehiclesPerHour: cap,
      vehicleClassSplit: {
        passenger: passengerPercent / 100,
        truck: (100 - passengerPercent) / 100,
      },
      throughTrafficShare: through,
      intrazonalShare: intrazonal,
      tripBudget,
      gatewayEdgeCount: edgeIds.length + excluded,
      excludedGatewayEdges: excluded,
      budgetScale,
      gatewayCapacities: edgeIds.map((edgeId, index) => ({
        edgeId,
        capacityVehiclesPerHour: capacities[index] ?? 0,
      })),
    }),
  );

/**
 * `DemandRevisionManifest` documents (24.33) obeying RF-25 and RF-28. The
 * per-class routability blocks balance (`requested = routed + unroutable`), the
 * totals equal the sum over classes, `tripCount` equals the total routed trips,
 * `assumptions.zoneSetRevisionId` equals the manifest `zoneSetRevisionId`, and
 * the four artifact roles are each present once with distinct S3 keys.
 */
export const demandRevisionManifestArbitrary = fc
  .tuple(
    fc.record({
      schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.DemandRevisionManifest),
      demandRevisionId: demandRevisionIdArbitrary,
      networkRevisionId: networkRevisionIdArbitrary,
      zoneSetRevisionId: zoneSetRevisionIdArbitrary,
      generatorName: nameArbitrary,
      seed: fc.integer({ min: 0, max: 2_147_483_647 }),
      correlationId: uuidArbitrary,
      inputFingerprint: sha256ChecksumArbitrary,
      createdAt: utcTimestampArbitrary,
    }),
    // Per-class (routed, unroutable); requested derived so each block balances.
    fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: 100 }),
    timeProfileArbitrary,
    originVariantArbitrary,
    defaultProfileArbitrary,
  )
  .map(([base, routedPer, unroutablePer, timeProfile, variant, defaultProfile]) => {
    const classCount = VEHICLE_CLASSES.length;
    const requestedPer = routedPer + unroutablePer;
    const byVehicleClass = Object.fromEntries(
      VEHICLE_CLASSES.map((c) => [
        c,
        { requestedTrips: requestedPer, routedTrips: routedPer, unroutableTrips: unroutablePer },
      ]),
    );
    const routedTotal = routedPer * classCount;
    const unroutableTotal = unroutablePer * classCount;
    return withOrigin(
      {
        schemaVersion: base.schemaVersion,
        demandRevisionId: base.demandRevisionId,
        networkRevisionId: base.networkRevisionId,
        zoneSetRevisionId: base.zoneSetRevisionId,
        generator: { name: base.generatorName, version: '1.0.0' },
        seed: base.seed,
        timeWindow: timeProfile.timeWindow,
        tripCount: routedTotal,
        assumptions: {
          method: 'ZONES_OD2TRIPS_DUAROUTER' as const,
          zoneSetRevisionId: base.zoneSetRevisionId,
          odTotalsByVehicleClass: perClassCounts(requestedPer),
          vTypeDefaultsVersion: '1.0.0',
          timeProfile,
          sumoVersion: '1.20.0',
          ...(variant.isDefault ? { defaultProfile } : {}),
        },
        routability: {
          requestedTrips: requestedPer * classCount,
          routedTrips: routedTotal,
          unroutableTrips: unroutableTotal,
          byVehicleClass,
          unroutableTripIds: [],
        },
        dataLabel: SYNTHETIC_DEMAND,
        provenance: { correlationId: base.correlationId, inputFingerprint: base.inputFingerprint },
        synthetic: true as const,
        artifacts: [
          {
            role: 'odInputs',
            s3Key: `projects/${base.demandRevisionId}/od-inputs.json`,
            checksum: `sha256:${'0'.repeat(64)}`,
            bytes: 1,
          },
          {
            role: 'vtypes',
            s3Key: `projects/${base.demandRevisionId}/vtypes.add.xml`,
            checksum: `sha256:${'1'.repeat(64)}`,
            bytes: 2,
          },
          {
            role: 'trips',
            s3Key: `projects/${base.demandRevisionId}/trips.trips.xml`,
            checksum: `sha256:${'2'.repeat(64)}`,
            bytes: 3,
          },
          {
            role: 'routes',
            s3Key: `projects/${base.demandRevisionId}/routes.rou.xml`,
            checksum: `sha256:${'3'.repeat(64)}`,
            bytes: 4,
          },
        ],
        createdAt: base.createdAt,
      },
      variant,
      false,
    );
  });

// --- Scenario operations and patch set (Requirements 4, 7, 8, 25) ----------

/** An `op-` operation ID, matching `ID_SCHEMAS.op` (19.1). */
export const opIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `op-${suffix}`);

/** A `sha256:<64 hex>` edge revision, matching `Sha256ChecksumSchema` (7.4). */
const edgeRevisionArbitrary: fc.Arbitrary<string> = sha256ChecksumArbitrary;

/** A short free name of 1 to MAX_CORPUS_STRING characters, for transit route names. */
const routeNameArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', 'd', 'e', ' ', '1', '2'), {
    minLength: 1,
    maxLength: MAX_CORPUS_STRING,
  })
  .map((chars) => chars.join(''));

/** A `REVERSE_DIRECTION` operation (7.1); `expectedEdgeRevision` is sometimes present. */
export const reverseDirectionOperationArbitrary = fc.record(
  {
    opId: opIdArbitrary,
    type: fc.constant('REVERSE_DIRECTION' as const),
    edgeId: sumoIdArbitrary,
    expectedEdgeRevision: fc.option(edgeRevisionArbitrary, { nil: undefined }),
  },
  { requiredKeys: ['opId', 'type', 'edgeId'] },
);

/** A `SET_EDGE_DIRECTION` operation (7.2). */
export const setEdgeDirectionOperationArbitrary = fc.record(
  {
    opId: opIdArbitrary,
    type: fc.constant('SET_EDGE_DIRECTION' as const),
    edgeId: sumoIdArbitrary,
    direction: fc.constantFrom('ONE_WAY_FORWARD', 'ONE_WAY_REVERSE', 'TWO_WAY'),
    expectedEdgeRevision: fc.option(edgeRevisionArbitrary, { nil: undefined }),
  },
  { requiredKeys: ['opId', 'type', 'edgeId', 'direction'] },
);

/** A `SET_SIGNAL_PHASE` operation (7.3): `durationSeconds` in [1, 300]. */
export const setSignalPhaseOperationArbitrary = fc.record({
  opId: opIdArbitrary,
  type: fc.constant('SET_SIGNAL_PHASE' as const),
  junctionId: sumoIdArbitrary,
  phaseId: sumoIdArbitrary,
  durationSeconds: fc.integer({ min: 1, max: 300 }),
});

/**
 * An `UPSERT_TRANSIT_ROUTE` operation (8.1): `mode` fixed to BUS, 2 to
 * MAX_CORPUS_ARRAY+2 unique stop IDs (RF-03), `headwayMinutes` in [1, 120],
 * `name` sometimes present.
 */
export const upsertTransitRouteOperationArbitrary = fc.record(
  {
    opId: opIdArbitrary,
    type: fc.constant('UPSERT_TRANSIT_ROUTE' as const),
    routeId: sumoIdArbitrary,
    name: fc.option(routeNameArbitrary, { nil: undefined }),
    mode: fc.constant('BUS' as const),
    stopIds: fc
      .uniqueArray(sumoIdArbitrary, { minLength: 2, maxLength: MAX_CORPUS_ARRAY + 2 })
      .map((ids) => ids.map((id, index) => `s${String(index)}-${id}`.slice(0, 32))),
    headwayMinutes: fc.integer({ min: 1, max: 120 }),
  },
  { requiredKeys: ['opId', 'type', 'routeId', 'mode', 'stopIds', 'headwayMinutes'] },
);

/** A `REMOVE_TRANSIT_ROUTE` operation (8.5). */
export const removeTransitRouteOperationArbitrary = fc.record({
  opId: opIdArbitrary,
  type: fc.constant('REMOVE_TRANSIT_ROUTE' as const),
  routeId: sumoIdArbitrary,
});

/** An `ADD_TRAFFIC_SIGNAL` operation (DC-54). */
export const addTrafficSignalOperationArbitrary = fc.record({
  opId: opIdArbitrary,
  type: fc.constant('ADD_TRAFFIC_SIGNAL' as const),
  junctionId: sumoIdArbitrary,
});
/** A `REMOVE_TRAFFIC_SIGNAL` operation (DC-54). */
export const removeTrafficSignalOperationArbitrary = fc.record({
  opId: opIdArbitrary,
  type: fc.constant('REMOVE_TRAFFIC_SIGNAL' as const),
  junctionId: sumoIdArbitrary,
});
/** Any operation of the seven-member union (4.7, DC-54). */
export const operationArbitrary = fc.oneof(
  reverseDirectionOperationArbitrary,
  setEdgeDirectionOperationArbitrary,
  setSignalPhaseOperationArbitrary,
  upsertTransitRouteOperationArbitrary,
  removeTransitRouteOperationArbitrary,
  addTrafficSignalOperationArbitrary,
  removeTrafficSignalOperationArbitrary,
);

/**
 * A list of operations with distinct `opId` (RF-01) and distinct
 * Operation_Target_Keys (RF-02). Each operation's `opId` and its target ID
 * (`edgeId`, `junctionId`+`phaseId`, or `routeId`) are made distinct by index,
 * so neither the duplicate-opId nor the conflicting-target rule fires.
 */
const distinctOperationsArbitrary: fc.Arbitrary<unknown[]> = fc
  .array(operationArbitrary, { maxLength: MAX_CORPUS_ARRAY })
  .map((ops) =>
    ops.map((op, index) => {
      const source = op as Record<string, unknown>;
      const base = { ...source, opId: `op-${String(index)}x` };
      const type = source['type'];
      if (type === 'REVERSE_DIRECTION' || type === 'SET_EDGE_DIRECTION') {
        return { ...base, edgeId: `e${String(index)}` };
      }
      if (type === 'SET_SIGNAL_PHASE') {
        return { ...base, junctionId: `j${String(index)}`, phaseId: `p${String(index)}` };
      }
      if (type === 'ADD_TRAFFIC_SIGNAL' || type === 'REMOVE_TRAFFIC_SIGNAL') {
        return { ...base, junctionId: `j${String(index)}` };
      }
      return { ...base, routeId: `r${String(index)}` };
    }),
  );

/** `PatchSet` documents (4.5) obeying RF-01 and RF-02. */
export const patchSetArbitrary = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.PatchSet),
  baseNetworkRevisionId: networkRevisionIdArbitrary,
  operations: distinctOperationsArbitrary,
});

// --- Scenario, scenario version, version request (Requirements 4, 24.32) ----

/** A `scn-` scenario ID, matching `ID_SCHEMAS.scn` (19.1). */
export const scenarioIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `scn-${suffix}`);

/** A `prop-` proposal ID, matching `ID_SCHEMAS.prop` (19.1). */
export const proposalIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `prop-${suffix}`);

/** A `candidateId`, matching `CandidateIdSchema` (DC-12): no prefix, scoped to its proposal. */
export const candidateIdArbitrary: fc.Arbitrary<string> = fc.stringMatching(/^[a-z0-9]{1,12}$/);

/** A `createdBy` union value (4.3): a `USER` or an `AI_APPROVED` origin. */
export const createdByArbitrary = fc.oneof(
  fc.record({ kind: fc.constant('USER' as const), userId: uuidArbitrary }),
  fc.record({
    kind: fc.constant('AI_APPROVED' as const),
    userId: uuidArbitrary,
    proposalId: proposalIdArbitrary,
    candidateId: candidateIdArbitrary,
  }),
);

/** A `Scenario` document (design): a named line of versions over one study area. */
export const scenarioArbitrary = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.Scenario),
  scenarioId: scenarioIdArbitrary,
  projectId: projectIdArbitrary,
  areaId: areaIdArbitrary,
  networkRevisionId: networkRevisionIdArbitrary,
  name: nameArbitrary,
  headVersionId: versionIdArbitrary,
  createdBy: uuidArbitrary,
  createdAt: utcTimestampArbitrary,
});

/**
 * A `(versionId, parentVersionId)` pair obeying RF-04: `v000001` with a null
 * parent, or a later version whose parent is numerically lower.
 */
const versionAndParentArbitrary: fc.Arbitrary<{
  versionId: string;
  parentVersionId: string | null;
}> = fc.oneof(
  fc.constant({ versionId: 'v000001', parentVersionId: null }),
  fc
    .tuple(fc.integer({ min: 2, max: 999_999 }), fc.integer({ min: 1, max: 999_998 }))
    .map(([versionNumber, offset]) => {
      const parentNumber = ((offset - 1) % (versionNumber - 1)) + 1; // in [1, versionNumber - 1]
      const pad = (n: number): string => `v${String(n).padStart(6, '0')}`;
      return { versionId: pad(versionNumber), parentVersionId: pad(parentNumber) };
    }),
);

/**
 * `ScenarioVersion` documents (4.1) obeying RF-04 and RF-24. `demandSwitch` is
 * sometimes present; when it is, its `toDemandRevisionId` equals the version's
 * `demandRevisionId`, and its `fromDemandRevisionId` differs (RF-23, RF-24).
 */
export const scenarioVersionArbitrary = fc
  .tuple(
    fc.record({
      schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.ScenarioVersion),
      scenarioId: scenarioIdArbitrary,
      projectId: projectIdArbitrary,
      networkRevisionId: networkRevisionIdArbitrary,
      demandRevisionId: demandRevisionIdArbitrary,
      interventionsS3Key: s3KeyArbitrary,
      interventionsChecksum: sha256ChecksumArbitrary,
      operationCount: fc.integer({ min: 0, max: 200 }),
      createdBy: createdByArbitrary,
      createdAt: utcTimestampArbitrary,
    }),
    versionAndParentArbitrary,
    fc.option(fc.tuple(demandRevisionIdArbitrary, uuidArbitrary, utcTimestampArbitrary), {
      nil: undefined,
    }),
  )
  .map(([base, version, demandSwitch]) => {
    const common = {
      schemaVersion: base.schemaVersion,
      versionId: version.versionId,
      scenarioId: base.scenarioId,
      projectId: base.projectId,
      parentVersionId: version.parentVersionId,
      networkRevisionId: base.networkRevisionId,
      demandRevisionId: base.demandRevisionId,
      interventionsS3Key: base.interventionsS3Key,
      interventionsChecksum: base.interventionsChecksum,
      operationCount: base.operationCount,
      createdBy: base.createdBy,
      createdAt: base.createdAt,
      status: 'READY' as const,
    };
    if (demandSwitch === undefined) return common;
    const [fromDemandRevisionId, selectedBy, selectedAt] = demandSwitch;
    return {
      ...common,
      // RF-24: the switch target equals this version's demand revision; RF-23: from differs.
      demandSwitch: {
        fromDemandRevisionId: `${fromDemandRevisionId}-prev`,
        toDemandRevisionId: base.demandRevisionId,
        selectedBy,
        selectedAt,
      },
    };
  });

/**
 * `CreateScenarioVersionRequest` bodies (geospatial-persistence Req 4 crit 1):
 * `parentVersionId`, `expectedHeadVersionId`, `demandRevisionId` and a patch set,
 * and no server-set field (1.8).
 */
export const createScenarioVersionRequestArbitrary = fc.record({
  parentVersionId: versionIdArbitrary,
  expectedHeadVersionId: versionIdArbitrary,
  demandRevisionId: demandRevisionIdArbitrary,
  patchSet: patchSetArbitrary,
});

// --- Run, results, events, trajectories (Requirements 10, 11, 12) ----------

/** A `run-` run ID, matching `ID_SCHEMAS.run` (19.1). */
export const runIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `run-${suffix}`);

/** An `ev-` event ID, matching `ID_SCHEMAS.ev` (19.1). */
export const eventIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `ev-${suffix}`);

/** An idempotency key of 16 to 32 `[A-Za-z0-9_-]` characters (19.5). */
const idempotencyKeyArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'B', '0', '9', '_', '-'), { minLength: 16, maxLength: 32 })
  .map((chars) => chars.join(''));

/** An ARN-shaped string within MAX_CORPUS_STRING. */
const arnArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', '0', '1', ':', '/', '-'), {
    minLength: 1,
    maxLength: MAX_CORPUS_STRING,
  })
  .map((chars) => `arn:${chars.join('')}`);

/** A `sumoVersion` matching `^[0-9]+\.[0-9]+\.[0-9]+` within the length bound. */
export const sumoVersionArbitrary: fc.Arbitrary<string> = fc
  .tuple(
    fc.integer({ min: 1, max: 9 }),
    fc.integer({ min: 0, max: 30 }),
    fc.integer({ min: 0, max: 9 }),
  )
  .map(([a, b, c]) => `${String(a)}.${String(b)}.${String(c)}`);

/** A seed in [0, MAX_SEED]. */
const seedArbitrary: fc.Arbitrary<number> = fc.integer({ min: 0, max: 2_147_483_647 });

/** A run duration in [60, 7200]. */
const durationSecondsArbitrary: fc.Arbitrary<number> = fc.integer({ min: 60, max: 7_200 });

/** A `Run.failure` (10.5): a category, an ErrorEnvelope code and a bounded message. */
const runFailureArbitrary = fc.record({
  category: fc.constantFrom(...FAILURE_CATEGORIES),
  code: fc.constantFrom(...ERROR_CODES),
  message: fc
    .array(fc.constantFrom('a', 'b', 'c', ' ', '1'), { minLength: 0, maxLength: MAX_CORPUS_STRING })
    .map((chars) => chars.join('')),
});

/** `Run.measurements`: non-negative seconds, an optional estimated cost, `costIsEstimate: true`. */
const runMeasurementsArbitrary = fc.record(
  {
    wallClockSeconds: fc.double({ min: 0, max: 86_400, noNaN: true, noDefaultInfinity: true }),
    queueSeconds: fc.double({ min: 0, max: 86_400, noNaN: true, noDefaultInfinity: true }),
    estimatedCostUsd: fc.double({ min: 0, max: 1_000, noNaN: true, noDefaultInfinity: true }),
    costIsEstimate: fc.constant(true as const),
  },
  { requiredKeys: ['wallClockSeconds', 'queueSeconds', 'costIsEstimate'] },
);
/**
 * A balanced `ResultManifest.routability` (A-13): per-class routed and unroutable counts,
 * `requested = routed + unroutable` in every block, totals equal to the class sums.
 */
const runRoutabilityArbitrary = fc
  .array(
    fc.record({
      routed: fc.integer({ min: 0, max: 1_000 }),
      unroutable: fc.integer({ min: 0, max: 1_000 }),
    }),
    { minLength: VEHICLE_CLASSES.length, maxLength: VEHICLE_CLASSES.length },
  )
  .map((blocks) => {
    const byVehicleClass = Object.fromEntries(
      VEHICLE_CLASSES.map((vehicleClass, i) => {
        const block = blocks[i] ?? { routed: 0, unroutable: 0 };
        return [
          vehicleClass,
          {
            requestedTrips: block.routed + block.unroutable,
            routedTrips: block.routed,
            unroutableTrips: block.unroutable,
          },
        ];
      }),
    );
    const routedTrips = blocks.reduce((acc, b) => acc + b.routed, 0);
    const unroutableTrips = blocks.reduce((acc, b) => acc + b.unroutable, 0);
    return {
      requestedTrips: routedTrips + unroutableTrips,
      routedTrips,
      unroutableTrips,
      byVehicleClass,
    };
  });
/** The A-03 additions every `ResultManifest` carries. */
const manifestRunDetailsArbitrary = fc.record({
  sumoConfigChecksum: sha256ChecksumArbitrary,
  routability: runRoutabilityArbitrary,
  teleportCount: fc.integer({ min: 0, max: 1_000 }),
  vehicleCounts: fc.record({
    inserted: fc.integer({ min: 0, max: 100_000 }),
    arrived: fc.integer({ min: 0, max: 100_000 }),
    running: fc.integer({ min: 0, max: 100_000 }),
    waiting: fc.integer({ min: 0, max: 100_000 }),
    arrivedTransitBuses: fc.integer({ min: 0, max: 1_000 }),
  }),
  stageTimings: fc.record({
    patchApplySeconds: fc.double({ min: 0, max: 3_600, noNaN: true, noDefaultInfinity: true }),
    rerouteSeconds: fc.double({ min: 0, max: 3_600, noNaN: true, noDefaultInfinity: true }),
    simulationSeconds: fc.double({ min: 0, max: 3_600, noNaN: true, noDefaultInfinity: true }),
    uploadSeconds: fc.double({ min: 0, max: 3_600, noNaN: true, noDefaultInfinity: true }),
  }),
  candidateIdMapKey: s3KeyArbitrary,
});
/**
 * `Run` documents (10.1) obeying RF-07. A SUCCEEDED run carries a
 * `resultManifestS3Key` and a `runFingerprint` and no `failure`; a FAILED run
 * carries a `failure` and no manifest key; any other status carries none of them.
 */
export const runArbitrary = fc
  .tuple(
    fc.record({
      schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.Run),
      runId: runIdArbitrary,
      projectId: projectIdArbitrary,
      scenarioId: scenarioIdArbitrary,
      scenarioVersionId: versionIdArbitrary,
      networkRevisionId: networkRevisionIdArbitrary,
      demandRevisionId: demandRevisionIdArbitrary,
      seed: seedArbitrary,
      durationSeconds: durationSecondsArbitrary,
      idempotencyKey: idempotencyKeyArbitrary,
      correlationId: uuidArbitrary,
      createdBy: uuidArbitrary,
      createdAt: utcTimestampArbitrary,
      updatedAt: utcTimestampArbitrary,
    }),
    fc.constantFrom(
      'CREATED',
      'VALIDATING',
      'QUEUED',
      'PREPARING',
      'RUNNING',
      'FINALIZING',
      'SUCCEEDED',
      'FAILED',
      'CANCELLED',
    ),
    sha256ChecksumArbitrary,
    runFailureArbitrary,
    fc.option(arnArbitrary, { nil: undefined }),
    fc.option(arnArbitrary, { nil: undefined }),
    fc.option(runMeasurementsArbitrary, { nil: undefined }),
    fc.option(sha256ChecksumArbitrary, { nil: undefined }),
    fc.option(utcTimestampArbitrary, { nil: undefined }),
  )
  .map(
    ([
      base,
      status,
      fingerprint,
      failure,
      executionArn,
      ecsTaskArn,
      measurements,
      resultManifestChecksum,
      cancelRequestedAt,
    ]) => {
      const optional: Record<string, unknown> = {};
      if (executionArn !== undefined) optional['executionArn'] = executionArn;
      if (ecsTaskArn !== undefined) optional['ecsTaskArn'] = ecsTaskArn;
      if (measurements !== undefined) optional['measurements'] = measurements;
      if (resultManifestChecksum !== undefined) {
        optional['resultManifestChecksum'] = resultManifestChecksum;
      }
      if (cancelRequestedAt !== undefined) optional['cancelRequestedAt'] = cancelRequestedAt;
      const common = { ...base, status, ...optional };
      if (status === 'SUCCEEDED') {
        return {
          ...common,
          resultManifestS3Key: `projects/${base.projectId}/runs/${base.runId}/result-manifest.json`,
          runFingerprint: fingerprint,
        };
      }
      if (status === 'FAILED') return { ...common, failure };
      return common;
    },
  );

/** `CreateRunRequest` bodies (1.8): the version to run plus optional seed/duration. */
export const createRunRequestArbitrary = fc.record(
  {
    projectId: projectIdArbitrary,
    scenarioId: scenarioIdArbitrary,
    scenarioVersionId: versionIdArbitrary,
    seed: seedArbitrary,
    durationSeconds: durationSecondsArbitrary,
    telemetry: fc.boolean(),
  },
  { requiredKeys: ['projectId', 'scenarioId', 'scenarioVersionId'] },
);

/**
 * `ResultManifest` documents (10.7) obeying RF-08. A SUCCEEDED manifest carries a
 * `metricsKey`, at least one unique trajectory key, and an `artifactChecksums`
 * entry for the metrics key and each trajectory key; a FAILED or CANCELLED
 * manifest carries no required keys beyond the base shape. `labels` always holds
 * both data labels.
 */
export const resultManifestArbitrary = fc
  .tuple(
    fc.record({
      schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.ResultManifest),
      runId: runIdArbitrary,
      sumoVersion: sumoVersionArbitrary,
      scenarioVersionId: versionIdArbitrary,
      networkRevisionId: networkRevisionIdArbitrary,
      demandRevisionId: demandRevisionIdArbitrary,
      seed: seedArbitrary,
      durationSeconds: durationSecondsArbitrary,
      runFingerprint: sha256ChecksumArbitrary,
      correlationId: uuidArbitrary,
    }),
    fc.constantFrom('SUCCEEDED', 'FAILED', 'CANCELLED'),
    fc.integer({ min: 1, max: MAX_CORPUS_ARRAY }),
    manifestRunDetailsArbitrary,
    fc.option(s3KeyArbitrary, { nil: undefined }),
  )
  .map(([base0, status, keyCount, details, unroutableTripsKey]) => {
    const base = {
      ...base0,
      ...details,
      ...(unroutableTripsKey === undefined ? {} : { unroutableTripsKey }),
    };
    const labels = [...DATA_LABELS];
    if (status !== 'SUCCEEDED') {
      return {
        ...base,
        status,
        labels,
        trajectoryKeys: [],
        artifactChecksums: [],
      };
    }
    const metricsKey = `projects/${base.runId}/metrics.json`;
    const trajectoryKeys = Array.from(
      { length: keyCount },
      (_v, i) => `projects/${base.runId}/trajectory-${String(i)}.json`,
    );
    const checks = [metricsKey, ...trajectoryKeys].map((s3Key, i) => ({
      s3Key,
      checksum: `sha256:${'0'.repeat(63)}${String(i % 10)}`,
    }));
    return {
      ...base,
      status,
      labels,
      metricsKey,
      trajectoryKeys,
      artifactChecksums: checks,
    };
  });

/**
 * `ResultManifest` documents that also carry the DC-32 fields: `trajectoryChunks` (one
 * contiguous window per trajectory key, within `durationSeconds`, when each fits in a whole
 * second) and, on every other SUCCEEDED manifest, a checksummed `edgeMetricsKey`, plus the DC-44
 * signal fields: absent, `signalStateKeys: []`, or one or two keys with aligned `signalStateChunks`
 * (checksummed when SUCCEEDED), and an optional `inputSummary`. Kept
 * separate from `resultManifestArbitrary` so consumers that mutate that arbitrary's
 * `durationSeconds`, `trajectoryKeys` or `artifactChecksums` keep producing valid documents.
 */
export const resultManifestWithChunksArbitrary = fc
  .tuple(
    resultManifestArbitrary,
    // 0: no signal fields; 1: `signalStateKeys: []` (exported, no signalized junction);
    // 2 and 3: one or two chunks. Plus an optional `inputSummary` (DC-44).
    fc.integer({ min: 0, max: 3 }),
    fc.option(
      fc.record({
        transitRouteCount: fc.integer({ min: 0, max: 200 }),
        signalizedJunctionCount: fc.integer({ min: 0, max: 10_000 }),
      }),
      { nil: undefined },
    ),
  )
  .map(([manifest, signalMode, inputSummary]) => {
    const keys = manifest.trajectoryKeys;
    const duration = manifest.durationSeconds;
    const trajectoryChunks =
      keys.length > 0 && keys.length <= duration
        ? keys.map((_key, i) => ({
            chunkIndex: i + 1,
            startSimTimeSeconds: Math.floor((i * duration) / keys.length),
            endSimTimeSeconds: Math.floor(((i + 1) * duration) / keys.length),
          }))
        : undefined;
    let result: Record<string, unknown> & {
      artifactChecksums: { s3Key: string; checksum: string }[];
    } = trajectoryChunks === undefined ? { ...manifest } : { ...manifest, trajectoryChunks };
    if (manifest.status === 'SUCCEEDED' && keys.length % 2 === 0) {
      const edgeMetricsKey = `projects/${manifest.runId}/edge-metrics.json`;
      result = {
        ...result,
        edgeMetricsKey,
        artifactChecksums: [
          ...manifest.artifactChecksums,
          { s3Key: edgeMetricsKey, checksum: `sha256:${'0'.repeat(64)}` },
        ],
      };
    }
    if (signalMode >= 1) {
      const count = signalMode - 1; // 0, 1 or 2 chunks
      const signalStateKeys = Array.from(
        { length: count },
        (_v, i) => `projects/${manifest.runId}/signal-states-${String(i + 1)}.json.gz`,
      );
      result = { ...result, signalStateKeys };
      if (count > 0) {
        result = {
          ...result,
          signalStateChunks: signalStateKeys.map((_key, i) => ({
            chunkIndex: i + 1,
            startSeconds: Math.floor((i * duration) / count),
            endSeconds: Math.floor(((i + 1) * duration) / count),
          })),
        };
      }
      if (manifest.status === 'SUCCEEDED') {
        result = {
          ...result,
          artifactChecksums: [
            ...result.artifactChecksums,
            ...signalStateKeys.map((s3Key) => ({ s3Key, checksum: `sha256:${'0'.repeat(64)}` })),
          ],
        };
      }
    }
    return inputSummary === undefined ? result : { ...result, inputSummary };
  });
/** `RunMetrics` documents (10.11): one non-negative finite number per D-02 metric. */
export const runMetricsArbitrary = fc
  .tuple(
    runIdArbitrary,
    fc.array(fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true }), {
      minLength: D02_METRICS.length,
      maxLength: D02_METRICS.length,
    }),
  )
  .map(([runId, values]) => ({
    schemaVersion: CURRENT_SCHEMA_VERSION.RunMetrics,
    runId,
    ...Object.fromEntries(D02_METRICS.map((metric, i) => [metric, values[i]])),
  }));

// --- RunEvent union and TelemetrySample (Requirement 11) -------------------

/** A heading in [0, 360). */
const headingArbitrary: fc.Arbitrary<number> = fc.double({
  min: 0,
  max: 359.999,
  noNaN: true,
  noDefaultInfinity: true,
});

/** A speed in [0, MAX_SPEED_MPS]. */
const speedArbitrary: fc.Arbitrary<number> = fc.double({
  min: 0,
  max: 100,
  noNaN: true,
  noDefaultInfinity: true,
});

/** A `[lon, lat]` position inside the service region. */
const positionArbitrary: fc.Arbitrary<[number, number]> = fc
  .tuple(
    fc.double({ min: -117.1, max: -116.6, noNaN: true }),
    fc.double({ min: 32.3, max: 32.55, noNaN: true }),
  )
  .map(([lon, lat]) => [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5]);

/**
 * A `TelemetrySample` (11.7, DC-45): a sim time, `1 <= part <= partCount <=
 * MAX_TELEMETRY_PARTS` (RF-41) and up to MAX_CORPUS_ARRAY vehicles, each with an
 * optional open `vehicleType`.
 */
export const telemetrySampleArbitrary = fc
  .integer({ min: 1, max: MAX_TELEMETRY_PARTS })
  .chain((partCount) =>
    fc.record({
      simTimeSeconds: fc.double({ min: 0, max: 86_400, noNaN: true, noDefaultInfinity: true }),
      part: fc.integer({ min: 1, max: partCount }),
      partCount: fc.constant(partCount),
      vehicles: fc.array(
        fc.record(
          {
            vehicleId: sumoIdArbitrary,
            position: positionArbitrary,
            speedMps: speedArbitrary,
            headingDeg: headingArbitrary,
            vehicleType: fc.stringMatching(/^[a-z][a-z0-9_]{0,15}$/),
          },
          { requiredKeys: ['vehicleId', 'position', 'speedMps', 'headingDeg'] },
        ),
        { maxLength: MAX_CORPUS_ARRAY },
      ),
    }),
  );
/** The envelope fields of every `RunEvent` member (11.1, 11.2). */
const runEventCommonArbitrary = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.RunEvent),
  eventId: eventIdArbitrary,
  runId: runIdArbitrary,
  sequence: fc.integer({ min: 0, max: 1_000_000 }),
  occurredAt: utcTimestampArbitrary,
  correlationId: uuidArbitrary,
});

/** A `run.progress` event (11.3). */
export const runProgressEventArbitrary = fc
  .tuple(
    runEventCommonArbitrary,
    fc.constantFrom(
      'CREATED',
      'VALIDATING',
      'QUEUED',
      'PREPARING',
      'RUNNING',
      'FINALIZING',
      'SUCCEEDED',
      'FAILED',
      'CANCELLED',
    ),
    fc.integer({ min: 0, max: 100 }),
    fc.option(fc.double({ min: 0, max: 86_400, noNaN: true, noDefaultInfinity: true }), {
      nil: undefined,
    }),
  )
  .map(([common, status, progressPercent, simTimeSeconds]) => {
    const event = { ...common, type: 'run.progress' as const, status, progressPercent };
    return simTimeSeconds === undefined ? event : { ...event, simTimeSeconds };
  });

/** A `run.stage` event (11.4) obeying RF-09: the pair is an allowed transition. */
export const runStageEventArbitrary = fc
  .tuple(runEventCommonArbitrary, fc.constantFrom(...RUN_TRANSITIONS))
  .map(([common, [fromStatus, toStatus]]) => ({
    ...common,
    type: 'run.stage' as const,
    fromStatus,
    toStatus,
  }));

/** A `run.warning` event (11.5). */
export const runWarningEventArbitrary = fc
  .tuple(
    runEventCommonArbitrary,
    fc.array(fc.constantFrom('A', 'B', 'C', '_', '1'), {
      minLength: 1,
      maxLength: MAX_CORPUS_STRING,
    }),
    fc.array(fc.constantFrom('a', 'b', ' ', '1'), { minLength: 0, maxLength: MAX_CORPUS_STRING }),
  )
  .map(([common, code, message]) => ({
    ...common,
    type: 'run.warning' as const,
    code: code.join(''),
    message: message.join(''),
  }));

/** A `run.completed` event (11.6) obeying RF-09: manifest key iff SUCCEEDED, category iff FAILED. */
export const runCompletedEventArbitrary = fc
  .tuple(runEventCommonArbitrary, fc.constantFrom('SUCCEEDED', 'FAILED', 'CANCELLED'))
  .map(([common, status]) => {
    const event = { ...common, type: 'run.completed' as const, status };
    if (status === 'SUCCEEDED') {
      return { ...event, resultManifestS3Key: `projects/${common.runId}/result-manifest.json` };
    }
    if (status === 'FAILED') return { ...event, failureCategory: 'SUMO_ERROR' as const };
    return event;
  });

/** A `run.telemetry` event (11.7). */
export const runTelemetryEventArbitrary = fc
  .tuple(runEventCommonArbitrary, telemetrySampleArbitrary)
  .map(([common, sample]) => ({ ...common, type: 'run.telemetry' as const, sample }));

/** Any of the five `RunEvent` members (11.1). */
export const runEventArbitrary = fc.oneof(
  runProgressEventArbitrary,
  runStageEventArbitrary,
  runWarningEventArbitrary,
  runCompletedEventArbitrary,
  runTelemetryEventArbitrary,
);

// --- TrajectoryChunk (Requirement 12) --------------------------------------

/** An open `vehicleType` matching `^[a-z][a-z0-9_]{0,31}$`, often absent from RENDERED_VEHICLE_TYPES. */
export const vehicleTypeArbitrary: fc.Arbitrary<string> =
  fc.stringMatching(/^[a-z][a-z0-9_]{0,15}$/);

/**
 * A `TrajectoryChunk` (12.1) obeying RF-10: `start < end`, every frame time
 * within `[start, end]`, frame times strictly increasing per vehicle, unique
 * `vehicleId`, and a total frame count within the corpus caps.
 */
export const trajectoryChunkArbitrary = fc
  .tuple(
    fc.record({
      schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.TrajectoryChunk),
      runId: runIdArbitrary,
      chunkIndex: fc.integer({ min: 1, max: 9_999 }),
      start: fc.integer({ min: 0, max: 40_000 }),
      span: fc.integer({ min: 1, max: 3_600 }),
      sampleIntervalSeconds: fc.double({ min: 0.1, max: 60, noNaN: true, noDefaultInfinity: true }),
    }),
    fc.array(
      fc.record({
        vehicleType: vehicleTypeArbitrary,
        frameCount: fc.integer({ min: 0, max: MAX_CORPUS_ARRAY }),
        position: positionArbitrary,
        speedMps: speedArbitrary,
        headingDeg: headingArbitrary,
      }),
      { maxLength: MAX_CORPUS_ARRAY },
    ),
  )
  .map(([base, rawVehicles]) => {
    const start = base.start;
    const end = base.start + base.span;
    const vehicles = rawVehicles.map((v, index) => {
      // Strictly increasing times within [start, end]: spread the frames across
      // the window by index, capped so the last frame stays within the window.
      const frames = Array.from({ length: v.frameCount }, (_f, f) => {
        const time = Math.min(start + f + 1, end);
        return [time, v.position[0], v.position[1], v.speedMps, v.headingDeg] as [
          number,
          number,
          number,
          number,
          number,
        ];
      }).filter((frame, f, all) => f === 0 || frame[0] > (all[f - 1]?.[0] ?? -1));
      return { vehicleId: `v${String(index)}-x`, vehicleType: v.vehicleType, frames };
    });
    return {
      schemaVersion: base.schemaVersion,
      runId: base.runId,
      chunkIndex: base.chunkIndex,
      startSimTimeSeconds: start,
      endSimTimeSeconds: end,
      sampleIntervalSeconds: Math.round(base.sampleIntervalSeconds * 100) / 100,
      vehicles,
    };
  });

// --- Comparison (Requirements 5, 13) ---------------------------------------

/** A `cmp-` comparison ID, matching `ID_SCHEMAS.cmp` (19.1). */
export const comparisonIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `cmp-${suffix}`);

/** The better direction of each D-02 metric (13.7), mirrored for the arbitrary. */
const BETTER_DIRECTION_BY_METRIC: Readonly<Record<string, 'LOWER' | 'HIGHER'>> = {
  meanTravelTimeSeconds: 'LOWER',
  meanWaitingTimeSeconds: 'LOWER',
  totalDelaySeconds: 'LOWER',
  throughputVehicles: 'HIGHER',
  meanStopCount: 'LOWER',
};

/** The unit of each D-02 metric (10.11), mirrored for the arbitrary. */
const METRIC_UNIT_BY_METRIC: Readonly<Record<string, 'seconds' | 'vehicles' | 'stops'>> = {
  meanTravelTimeSeconds: 'seconds',
  meanWaitingTimeSeconds: 'seconds',
  totalDelaySeconds: 'seconds',
  throughputVehicles: 'vehicles',
  meanStopCount: 'stops',
};

/** Round to 6 decimals so `delta` equals `candidate - baseline` well within the tolerance. */
function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/** The outcome for a delta and its better direction (13.9, `-0` counts as 0). */
function outcomeFor(delta: number, direction: 'LOWER' | 'HIGHER'): string {
  const d = delta === 0 ? 0 : delta;
  if (d === 0) return 'UNCHANGED';
  if ((d < 0 && direction === 'LOWER') || (d > 0 && direction === 'HIGHER')) return 'IMPROVED';
  return 'REGRESSED';
}

/** A per-class OD totals map: one non-negative integer per VehicleClass, no `bus` key. */
function odTotalsByVehicleClass(value: number): Record<string, number> {
  return Object.fromEntries(VEHICLE_CLASSES.map((c) => [c, value]));
}

/**
 * A valid `DeltaEntry` for a candidate run and a D-02 metric: `delta` equals
 * `candidate - baseline`, `deltaPercent` is null when baseline is 0 else
 * delta/baseline×100, `unit` and `betterDirection` match the metric, and
 * `outcome` follows the exact sign of `delta` (RF-06, RF-32).
 */
function deltaEntry(
  candidateRunId: string,
  metric: string,
  baseline: number,
  candidate: number,
): Record<string, unknown> {
  const delta = round6(candidate - baseline);
  const direction = BETTER_DIRECTION_BY_METRIC[metric] ?? 'LOWER';
  return {
    candidateRunId,
    metric,
    unit: METRIC_UNIT_BY_METRIC[metric] ?? 'seconds',
    baseline,
    candidate,
    delta,
    deltaPercent: baseline === 0 ? null : round6((delta / baseline) * 100),
    betterDirection: direction,
    outcome: outcomeFor(delta, direction),
  };
}

/** A `ComparisonProvenanceEntry` for a run in a given role. */
function provenanceEntry(runId: string, role: 'BASELINE' | 'CANDIDATE', index: number) {
  return {
    runId,
    role,
    scenarioId: `scn-${String(index)}x`,
    scenarioVersionId: 'v000002',
    resultManifestS3Key: `projects/p/runs/${runId}/result-manifest.json`,
    metricsKey: `projects/p/runs/${runId}/metrics.json`,
    metricsChecksum: `sha256:${'0'.repeat(63)}${String(index % 10)}`,
    runFingerprint: `sha256:${'1'.repeat(63)}${String(index % 10)}`,
    networkRevisionId: 'net-zonario01',
    demandRevisionId: 'demand-rush01',
    seed: 42,
    durationSeconds: 600,
    sumoVersion: '1.20.0',
  };
}

/** A `DemandTotalsEntry` for a run. */
function demandTotalsEntry(runId: string, index: number) {
  return {
    runId,
    demandRevisionId: 'demand-rush01',
    zoneSetRevisionId: 'zones-zonario01',
    manifestS3Key: `projects/p/demand/${runId}/manifest.json`,
    manifestChecksum: `sha256:${'2'.repeat(63)}${String(index % 10)}`,
    odTotalsByVehicleClass: odTotalsByVehicleClass(index),
  };
}

/**
 * `ComparisonResult` documents (5.2) obeying RF-05, RF-06, RF-29 to RF-32. The
 * baseline and candidate run IDs are distinct, provenance holds exactly the
 * baseline and one entry per candidate, a comparable result carries deltas and no
 * mismatches while an incomparable one carries at least one mismatch and no
 * deltas, disclosures reference candidates, and `demandTotals` is present exactly
 * for a DEMAND comparison with one entry per provenance run.
 */
export const comparisonResultArbitrary = fc
  .tuple(
    comparisonIdArbitrary,
    projectIdArbitrary,
    fc.constantFrom('STREET_CHANGE', 'DEMAND'),
    fc.boolean(),
    fc.integer({ min: 1, max: 4 }),
    uuidArbitrary,
    utcTimestampArbitrary,
    fc.array(fc.constantFrom(...D02_METRICS), { minLength: 1, maxLength: MAX_CORPUS_ARRAY }),
    fc.array(fc.double({ min: 0, max: 1_000, noNaN: true, noDefaultInfinity: true }), {
      minLength: MAX_CORPUS_ARRAY + 4,
      maxLength: MAX_CORPUS_ARRAY + 4,
    }),
  )
  .map(
    ([
      comparisonId,
      projectId,
      comparisonKind,
      comparable,
      candidateCount,
      correlationId,
      createdAt,
      metrics,
      rawValues,
    ]) => {
      const baselineRunId = 'run-baseline0';
      const comparisonRunIds = Array.from(
        { length: candidateCount },
        (_v, i) => `run-cand${String(i)}`,
      );
      const values = rawValues.map((v) => round6(v));

      // provenance: baseline first, then one entry per candidate.
      const provenance = [
        provenanceEntry(baselineRunId, 'BASELINE', 0),
        ...comparisonRunIds.map((runId, i) => provenanceEntry(runId, 'CANDIDATE', i + 1)),
      ];

      // deltas (only for a comparable result), one per candidate on its metric.
      const deltas = comparable
        ? comparisonRunIds.map((runId, i) => {
            const metric = metrics[i % metrics.length] ?? 'meanTravelTimeSeconds';
            const baseline = values[i] ?? 0;
            const candidate = values[i + 1] ?? baseline;
            return deltaEntry(runId, metric, baseline, candidate);
          })
        : [];

      // mismatches (at least one for an incomparable result), on a candidate run.
      const mismatches = comparable
        ? []
        : [
            {
              runId: comparisonRunIds[0] ?? baselineRunId,
              field: 'seed' as const,
              baselineValue: 42,
              candidateValue: 7,
            },
          ];

      const disclosures =
        comparisonRunIds.length > 0
          ? [{ code: 'SAME_SCENARIO_VERSION' as const, runId: comparisonRunIds[0] as string }]
          : [];

      const base = {
        schemaVersion: CURRENT_SCHEMA_VERSION.ComparisonResult,
        comparisonId,
        projectId,
        comparisonKind,
        baselineRunId,
        comparisonRunIds,
        comparable,
        mismatches,
        deltas,
        disclosures,
        limitations: [{ code: 'SINGLE_SEED' as const, seed: 42 }],
        provenance,
        labels: [...DATA_LABELS],
        correlationId,
        createdAt,
      };

      if (comparisonKind === 'DEMAND') {
        const provenanceRunIds = [baselineRunId, ...comparisonRunIds];
        return {
          ...base,
          demandTotals: provenanceRunIds.map((runId, i) => demandTotalsEntry(runId, i)),
        };
      }
      return base;
    },
  );

/** A `DeltaEntry` (13.1) obeying RF-06 and RF-32, over a candidate run and a metric. */
export const deltaEntryArbitrary = fc
  .tuple(
    runIdArbitrary,
    fc.constantFrom(...D02_METRICS),
    fc.double({ min: 0, max: 1_000, noNaN: true, noDefaultInfinity: true }),
    fc.double({ min: 0, max: 1_000, noNaN: true, noDefaultInfinity: true }),
  )
  .map(([candidateRunId, metric, baseline, candidate]) =>
    deltaEntry(candidateRunId, metric, round6(baseline), round6(candidate)),
  );

/** A `ComparisonDisclosure` (5.9): one of the two union members. */
export const comparisonDisclosureArbitrary = fc.oneof(
  fc.record({ code: fc.constant('SAME_SCENARIO_VERSION' as const), runId: runIdArbitrary }),
  fc.record({
    code: fc.constant('UNROUTABLE_TRIPS_DIFFER' as const),
    runId: runIdArbitrary,
    baseline: fc.record({
      requestedTrips: fc.integer({ min: 0, max: 1_000 }),
      routedTrips: fc.integer({ min: 0, max: 1_000 }),
      unroutableTrips: fc.integer({ min: 0, max: 1_000 }),
    }),
    candidate: fc.record({
      requestedTrips: fc.integer({ min: 0, max: 1_000 }),
      routedTrips: fc.integer({ min: 0, max: 1_000 }),
      unroutableTrips: fc.integer({ min: 0, max: 1_000 }),
    }),
  }),
);

/** A `ComparisonLimitation` (5.11): `{ code: "SINGLE_SEED", seed }`. */
export const comparisonLimitationArbitrary = fc.record({
  code: fc.constant('SINGLE_SEED' as const),
  seed: fc.integer({ min: 0, max: 2_147_483_647 }),
});

/** A `ComparisonProvenanceEntry` (5.12). */
export const comparisonProvenanceEntryArbitrary = fc
  .tuple(runIdArbitrary, fc.constantFrom('BASELINE', 'CANDIDATE'), fc.integer({ min: 0, max: 9 }))
  .map(([runId, role, index]) => provenanceEntry(runId, role, index));

/** A `DemandTotalsEntry` (5.14). */
export const demandTotalsEntryArbitrary = fc
  .tuple(runIdArbitrary, fc.integer({ min: 0, max: 9 }))
  .map(([runId, index]) => demandTotalsEntry(runId, index));

// --- Planning (Requirement 14) ---------------------------------------------

/** A Planning_Goal value (14.2). */
export const planningGoalArbitrary = fc.constantFrom(...PLANNING_GOALS);

/** A Planning_Locale value (14.7). */
export const planningLocaleArbitrary = fc.constantFrom(...PLANNING_LOCALES);

/** A free-text assumption of 1 to MAX_CORPUS_STRING characters. */
const assumptionArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', 'd', 'e', ' ', '1', '2'), {
    minLength: 1,
    maxLength: MAX_CORPUS_STRING,
  })
  .map((chars) => chars.join(''));

/** A rationale of 0 to MAX_CORPUS_STRING characters. */
const rationaleArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', 'd', 'e', ' ', '1', '2'), {
    minLength: 0,
    maxLength: MAX_CORPUS_STRING,
  })
  .map((chars) => chars.join(''));

/**
 * A list of operations with distinct `opId` (RF-01) and distinct
 * Operation_Target_Keys (RF-02), scoped to a candidate by `candidateSeed` so
 * two candidates of one proposal never collide on an `opId`. Each operation's
 * `opId` and its target ID are made distinct by index.
 */
function candidateOperationsArbitrary(candidateSeed: number): fc.Arbitrary<unknown[]> {
  return fc.array(operationArbitrary, { maxLength: MAX_CORPUS_ARRAY }).map((ops) =>
    ops.map((op, index) => {
      const source = op as Record<string, unknown>;
      const tag = `${String(candidateSeed)}x${String(index)}`;
      const base = { ...source, opId: `op-${tag}` };
      const type = source['type'];
      if (type === 'REVERSE_DIRECTION' || type === 'SET_EDGE_DIRECTION') {
        return { ...base, edgeId: `e${tag}` };
      }
      if (type === 'SET_SIGNAL_PHASE') {
        return { ...base, junctionId: `j${tag}`, phaseId: `p${tag}` };
      }
      if (type === 'ADD_TRAFFIC_SIGNAL' || type === 'REMOVE_TRAFFIC_SIGNAL') {
        return { ...base, junctionId: `j${tag}` };
      }
      return { ...base, routeId: `r${tag}` };
    }),
  );
}

/** A `PlanningCandidate` (14.4) obeying RF-01 and RF-02; `candidateSeed` scopes its IDs. */
function planningCandidateArbitrary(candidateSeed: number): fc.Arbitrary<unknown> {
  return fc
    .tuple(
      candidateOperationsArbitrary(candidateSeed),
      rationaleArbitrary,
      fc.array(assumptionArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
      fc.boolean(),
    )
    .map(([operations, rationale, assumptions, validated]) => ({
      candidateId: `c${String(candidateSeed)}`,
      operations,
      rationale,
      assumptions,
      validated,
    }));
}

/** A standalone `PlanningCandidate` (14.4) for the embedded contract. */
export const planningCandidateArbitraryStandalone = planningCandidateArbitrary(0);

/**
 * `PlanningProposal` documents (14.1) obeying RF-14. 1 to MAX_CORPUS_ARRAY+1
 * candidates, each with a distinct `candidateId` and internally valid
 * operations (distinct `opId`, distinct target keys), and `requiresUserApproval`
 * fixed to the literal `true` (14.3).
 */
const planningRequestProposalArbitrary = fc
  .tuple(
    proposalIdArbitrary,
    projectIdArbitrary,
    versionIdArbitrary,
    networkRevisionIdArbitrary,
    planningGoalArbitrary,
    fc.integer({ min: 1, max: MAX_CORPUS_ARRAY + 1 }),
    uuidArbitrary,
    utcTimestampArbitrary,
  )
  .chain(
    ([
      proposalId,
      projectId,
      sourceScenarioVersionId,
      baseNetworkRevisionId,
      goal,
      candidateCount,
      correlationId,
      createdAt,
    ]) =>
      fc
        .tuple(...Array.from({ length: candidateCount }, (_v, i) => planningCandidateArbitrary(i)))
        .map((candidates) => ({
          schemaVersion: CURRENT_SCHEMA_VERSION.PlanningProposal,
          proposalId,
          projectId,
          sourceScenarioVersionId,
          baseNetworkRevisionId,
          goal,
          candidates,
          requiresUserApproval: true as const,
          correlationId,
          createdAt,
        })),
  );
/**
 * A Helper proposal (DC-55): `origin` `HELPER_CHAT`, no `goal`, exactly one validated
 * candidate (RF-14b).
 */
const helperChatProposalArbitrary = fc
  .tuple(
    proposalIdArbitrary,
    projectIdArbitrary,
    versionIdArbitrary,
    networkRevisionIdArbitrary,
    uuidArbitrary,
    utcTimestampArbitrary,
    planningCandidateArbitrary(0),
  )
  .map(
    ([
      proposalId,
      projectId,
      sourceScenarioVersionId,
      baseNetworkRevisionId,
      correlationId,
      createdAt,
      candidate,
    ]) => ({
      schemaVersion: CURRENT_SCHEMA_VERSION.PlanningProposal,
      proposalId,
      projectId,
      sourceScenarioVersionId,
      baseNetworkRevisionId,
      origin: 'HELPER_CHAT' as const,
      candidates: [{ ...(candidate as Record<string, unknown>), validated: true }],
      requiresUserApproval: true as const,
      correlationId,
      createdAt,
    }),
  );
/**
 * `PlanningProposal` documents: a planning-request proposal (RF-14, with or without an
 * explicit `origin: PLANNING_REQUEST`) or a Helper proposal (RF-14b).
 */
export const planningProposalArbitrary = fc.oneof(
  planningRequestProposalArbitrary,
  planningRequestProposalArbitrary.map((proposal) => ({
    ...proposal,
    origin: 'PLANNING_REQUEST' as const,
  })),
  helperChatProposalArbitrary,
);

/**
 * `CreatePlanningRequest` bodies (14.7): the version to plan from plus the goal
 * and locale, and no server-set field (14.9). `note` is sometimes present.
 */
export const createPlanningRequestArbitrary = fc.record(
  {
    scenarioId: scenarioIdArbitrary,
    areaId: areaIdArbitrary,
    sourceScenarioVersionId: versionIdArbitrary,
    goal: planningGoalArbitrary,
    locale: planningLocaleArbitrary,
    note: fc.option(rationaleArbitrary, { nil: undefined }),
  },
  { requiredKeys: ['scenarioId', 'areaId', 'sourceScenarioVersionId', 'goal', 'locale'] },
);

// --- AI evaluation report (Requirement 15) ---------------------------------

/** A `rep-` report ID, matching `ID_SCHEMAS.rep` (19.1). */
export const reportIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `rep-${suffix}`);

/** A narrative of 0 to MAX_CORPUS_STRING characters. */
const narrativeArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', 'd', 'e', ' ', '1', '2'), {
    minLength: 0,
    maxLength: MAX_CORPUS_STRING,
  })
  .map((chars) => chars.join(''));

/**
 * One `EvaluationFinding` (15.2) obeying RF-06 and RF-13: `delta` equals
 * `candidate - baseline`, `unit` matches the metric, and `evidenceRunIds`
 * holds the baseline and candidate runs. `baselineRunId` and `candidateRunId`
 * are fixed by the caller so the evidence relation holds.
 */
function evaluationFinding(
  baselineRunId: string,
  candidateRunId: string,
  metric: string,
  baseline: number,
  candidate: number,
): Record<string, unknown> {
  const delta = round6(candidate - baseline);
  return {
    metric,
    candidateRunId,
    baseline,
    candidate,
    delta,
    unit: METRIC_UNIT_BY_METRIC[metric] ?? 'seconds',
    evidenceRunIds: [baselineRunId, candidateRunId],
  };
}

/**
 * A standalone `EvaluationFinding` (15.2): the embedded contract. The baseline
 * and candidate run IDs differ, so `evidenceRunIds` is unique, and `delta`,
 * `unit` obey RF-06 (checked on the enclosing report, but kept valid here so a
 * standalone finding parses).
 */
export const evaluationFindingArbitrary = fc
  .tuple(
    runIdArbitrary,
    runIdArbitrary,
    fc.constantFrom(...D02_METRICS),
    fc.double({ min: 0, max: 1_000, noNaN: true, noDefaultInfinity: true }),
    fc.double({ min: 0, max: 1_000, noNaN: true, noDefaultInfinity: true }),
  )
  .map(([baselineRunId, candidateRunId, metric, baseline, candidate]) =>
    evaluationFinding(
      `${baselineRunId}base`,
      `${candidateRunId}cand`,
      metric,
      round6(baseline),
      round6(candidate),
    ),
  );

/**
 * `EvaluationReport` documents (15.1) obeying RF-06 on findings and RF-13. A
 * comparable report copies one finding per candidate on its metric; an
 * incomparable report has no findings. Each finding's `candidateRunId` is a
 * candidate and its `evidenceRunIds` holds the baseline and candidate runs, and
 * the first `limitations` entry starts with `SYNTHETIC_DEMAND_LIMITATION`.
 * `numericDeltasSource` is the literal `computed-tool` (15.7).
 */
export const evaluationReportArbitrary = fc
  .tuple(
    reportIdArbitrary,
    projectIdArbitrary,
    comparisonIdArbitrary,
    fc.constantFrom('STREET_CHANGE', 'DEMAND'),
    fc.boolean(),
    fc.integer({ min: 1, max: 4 }),
    narrativeArbitrary,
    uuidArbitrary,
    utcTimestampArbitrary,
    fc.array(fc.constantFrom(...D02_METRICS), { minLength: 1, maxLength: MAX_CORPUS_ARRAY }),
    fc.array(fc.double({ min: 0, max: 1_000, noNaN: true, noDefaultInfinity: true }), {
      minLength: MAX_CORPUS_ARRAY + 4,
      maxLength: MAX_CORPUS_ARRAY + 4,
    }),
  )
  .map(
    ([
      reportId,
      projectId,
      comparisonId,
      comparisonKind,
      comparable,
      candidateCount,
      narrative,
      correlationId,
      createdAt,
      metrics,
      rawValues,
    ]) => {
      const baselineRunId = 'run-baseline0';
      const comparisonRunIds = Array.from(
        { length: candidateCount },
        (_v, i) => `run-cand${String(i)}`,
      );
      const values = rawValues.map((v) => round6(v));

      // findings (only for a comparable report), one per candidate on its metric.
      const findings = comparable
        ? comparisonRunIds.map((runId, i) => {
            const metric = metrics[i % metrics.length] ?? 'meanTravelTimeSeconds';
            const baseline = values[i] ?? 0;
            const candidate = values[i + 1] ?? baseline;
            return evaluationFinding(baselineRunId, runId, metric, baseline, candidate);
          })
        : [];

      return {
        schemaVersion: CURRENT_SCHEMA_VERSION.EvaluationReport,
        reportId,
        projectId,
        comparisonId,
        comparisonKind,
        baselineRunId,
        comparisonRunIds,
        comparable,
        findings,
        numericDeltasSource: 'computed-tool' as const,
        narrative,
        limitations: [SYNTHETIC_DEMAND_LIMITATION],
        correlationId,
        createdAt,
      };
    },
  );

// --- AI evaluation report list (Requirement 27) ----------------------------

/** A `req-` evaluation request ID, matching `ID_SCHEMAS.req` (19.1). */
export const evaluationRequestIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `req-${suffix}`);

/**
 * An `EvaluationReportSummary` (27.2): the request and report IDs, the requested
 * `goal` (a Planning_Goal or `null`, a required nullable key), the `locale` and
 * `createdAt`. `goal` is present and may be `null`, never absent.
 */
export const evaluationReportSummaryArbitrary = fc.record({
  requestId: evaluationRequestIdArbitrary,
  reportId: reportIdArbitrary,
  goal: fc.option(planningGoalArbitrary, { nil: null }),
  locale: planningLocaleArbitrary,
  createdAt: utcTimestampArbitrary,
});

/**
 * `EvaluationReportList` pages (27.4) obeying RF-35: 0 to MAX_CORPUS_ARRAY
 * summaries with pairwise-distinct `requestId` values, so the uniqueness rule
 * holds. Each item's `requestId` is made distinct by index.
 */
export const evaluationReportListArbitrary = fc
  .array(evaluationReportSummaryArbitrary, { maxLength: MAX_CORPUS_ARRAY })
  .map((items) => ({
    items: items.map((item, index) => ({
      ...item,
      requestId: `req-${String(index)}${item.requestId.slice(4)}`.slice(0, 16),
    })),
  }));

// --- geospatial-persistence gaps X-03 and X-06 (DC-25) -----------------------

/** `CreateStudyAreaRequest` bodies: a name and a rectangular Polygon. */
export const createStudyAreaRequestArbitrary = fc.record({
  name: nameArbitrary,
  boundary: boundaryAndBboxArbitrary.map(({ boundary }) => boundary),
});

/** `CreateScenarioRequest` bodies. */
export const createScenarioRequestArbitrary = fc.record({
  name: nameArbitrary,
  areaId: areaIdArbitrary,
  demandRevisionId: demandRevisionIdArbitrary,
});

/** `CreateMembershipRequest` bodies: exactly one of `userSub` or `email`. */
export const createMembershipRequestArbitrary = fc.oneof(
  fc.record({ userSub: uuidArbitrary }),
  fc.record({ email: emailArbitrary }),
);

/** `ApproveCandidateRequest` bodies. */
export const approveCandidateRequestArbitrary = fc.record({
  expectedHeadVersionId: versionIdArbitrary,
});

/** `FixtureBoundaryResponse` views. */
export const fixtureBoundaryResponseArbitrary = fc.record({
  fixtureBoundary: boundaryAndBboxArbitrary.map(({ boundary }) => boundary),
  maxStudyAreaKm2: fc.double({ min: 0.1, max: 10, noNaN: true }),
  areaMethod: fc.constant('WGS84_ELLIPSOID_GEODESIC' as const),
});

/** `ZoneSetPointer` documents. */
export const zoneSetPointerArbitrary = fc
  .tuple(zoneSetPointerBaseArbitrary(), originVariantArbitrary)
  .map(([doc, variant]) => withOrigin(doc, variant, true));
function zoneSetPointerBaseArbitrary() {
  return fc.record({
    schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.ZoneSetPointer),
    projectId: projectIdArbitrary,
    areaId: areaIdArbitrary,
    zoneSetRevisionId: zoneSetRevisionIdArbitrary,
    parentZoneSetRevisionId: fc.option(zoneSetRevisionIdArbitrary, { nil: null }),
    networkRevisionId: networkRevisionIdArbitrary,
    manifestS3Key: s3KeyArbitrary,
    manifestChecksum: sha256ChecksumArbitrary,
    status: fc.constant('READY' as const),
    createdBy: uuidArbitrary,
    createdAt: utcTimestampArbitrary,
  });
}

/** `DemandPointerView` views: always synthetic. */
export const demandPointerViewArbitrary = fc
  .tuple(
    fc.record({
      demandRevisionId: demandRevisionIdArbitrary,
      networkRevisionId: networkRevisionIdArbitrary,
      zoneSetRevisionId: zoneSetRevisionIdArbitrary,
      synthetic: fc.constant(true as const),
      dataLabel: fc.constant(SYNTHETIC_DEMAND),
      createdAt: utcTimestampArbitrary,
    }),
    originVariantArbitrary,
  )
  .map(([doc, variant]) => withOrigin(doc, variant, false));

/** `PresignedArtifact` views. */
export const presignedArtifactArbitrary = fc.record({
  role: fc.constantFrom('boundary', 'roads', 'network', 'featureIndex', 'zonesGeojson'),
  url: fc.stringMatching(/^[a-z0-9]{1,16}$/).map((path) => `https://example.test/${path}`),
  expiresAt: utcTimestampArbitrary,
});

const cursorArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', '0', '1', '2', '-', '_'), { maxLength: MAX_CORPUS_STRING })
  .map((chars) => chars.join(''));

/** `PageQuery` objects; both keys optional. */
export const pageQueryArbitrary = fc.record(
  { limit: fc.integer({ min: 1, max: 100 }), cursor: cursorArbitrary },
  { requiredKeys: [] },
);

/** `ZoneSetQuery` objects; every key optional. */
export const zoneSetQueryArbitrary = fc.record(
  {
    limit: fc.integer({ min: 1, max: 100 }),
    cursor: cursorArbitrary,
    zoneSetRevisionId: zoneSetRevisionIdArbitrary,
  },
  { requiredKeys: [] },
);

const osmIdArbitrary: fc.Arbitrary<number> = fc.integer({ min: 0, max: 2_000_000_000 });
const generatedReasonArbitrary = fc.constantFrom(
  'JOINED_CLUSTER',
  'EDGE_SPLIT',
  'RAMP_GUESS',
  'TLS_JOIN',
  'OTHER_NETCONVERT',
);

const hex12Arbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...'0123456789abcdef'.split('')), { minLength: 12, maxLength: 12 })
  .map((chars) => chars.join(''));
/** `transit-stops-<12 hex>` (DC-48). */
export const stopCatalogVersionArbitrary: fc.Arbitrary<string> = hex12Arbitrary.map(
  (h) => `transit-stops-${h}`,
);
/** `transit-catalog-<12 hex>` (DC-47). */
export const routeCatalogVersionArbitrary: fc.Arbitrary<string> = hex12Arbitrary.map(
  (h) => `transit-catalog-${h}`,
);
/** A catalog route id (DC-48): letters, digits, `_` and `-`. */
export const catalogRouteIdArbitrary: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')),
    fc.array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789_-'.split('')), {
      maxLength: 12,
    }),
  )
  .map(([first, rest]) => `${first}${rest.join('')}`);
/** `cstop-<routeKey>-<nnn>` (DC-48). */
export const catalogStopIdArbitrary: fc.Arbitrary<string> = fc
  .tuple(catalogRouteIdArbitrary, fc.integer({ min: 0, max: 999 }))
  .map(([route, n]) => `cstop-${route}-${String(n).padStart(3, '0')}`);
/** `ConversionSettings` documents. */
export const conversionSettingsArbitrary = fc
  .tuple(
    fc.option(
      fc.record(
        {
          maxVehicleComponents: fc.integer({ min: 1, max: 1_000 }),
          maxDeadEndShare: fc.double({ min: 0, max: 1, noNaN: true }),
          minNameCoverage: fc.double({ min: 0, max: 1, noNaN: true }),
          maxServiceEdgeShare: fc.double({ min: 0, max: 1, noNaN: true }),
          maxExtentToBoxDiagonalRatio: fc.double({ min: 0.001, max: 1_000, noNaN: true }),
        },
        { requiredKeys: [] },
      ),
      { nil: undefined },
    ),
    fc.option(
      fc.record(
        {
          clipWaysToBufferPlusNodes: fc.boolean(),
          excludedServiceValues: fc.array(fc.constantFrom('parking_aisle', 'driveway'), {
            maxLength: MAX_CORPUS_ARRAY,
          }),
          roadGapBoundMeters: fc.double({ min: 0, max: 1_000, noNaN: true }),
        },
        { requiredKeys: ['clipWaysToBufferPlusNodes', 'excludedServiceValues'] },
      ),
      { nil: undefined },
    ),
    conversionSettingsBaseArbitrary(),
  )
  .chain(([qualityGates, extractRules, base]) =>
    fc
      .record(
        {
          transitCatalog: fc.record({
            catalogVersion: routeCatalogVersionArbitrary,
            stopCatalogVersion: stopCatalogVersionArbitrary,
            spacingMeters: fc.integer({ min: 100, max: 2_000 }),
          }),
          excludedCatalogRoutes: fc.array(
            fc.record({
              catalogRouteId: catalogRouteIdArbitrary,
              reason: fc.constantFrom(
                'CATALOG_ROUTE_UNROUTABLE' as const,
                'CATALOG_ROUTE_TOO_FEW_STOPS' as const,
                'CATALOG_ROUTE_TOO_MANY_STOPS' as const,
                'CATALOG_STOP_UNSNAPPABLE' as const,
              ),
            }),
            { maxLength: MAX_CORPUS_ARRAY },
          ),
        },
        { requiredKeys: [] },
      )
      .map((catalog) => ({
        ...base,
        ...(qualityGates === undefined ? {} : { qualityGates }),
        ...(extractRules === undefined ? {} : { extractRules }),
        ...catalog,
      })),
  );
function conversionSettingsBaseArbitrary() {
  return fc.record({
    schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.ConversionSettings),
    settingsVersion: fc.constantFrom('1.0.0', '1.2.3'),
    projection: fc.constant('+proj=utm +zone=11 +datum=WGS84 +units=m +no_defs'),
    bufferMeters: fc.integer({ min: 0, max: 1000 }),
    highwayTypes: fc.array(fc.constantFrom('primary', 'secondary', 'residential'), {
      maxLength: MAX_CORPUS_ARRAY,
    }),
    includeTransit: fc.boolean(),
    maxUnreachableEdgeShare: fc.double({ min: 0, max: 1, noNaN: true }),
    vehiclePermittedClass: fc.constant('passenger' as const),
    netconvertVersion: fc.constantFrom('1.20.0', '1.21.0'),
    netconvertOptions: fc.array(
      fc.record({
        name: fc.constantFrom('--proj', '--junctions.join'),
        value: fc.constantFrom('true', 'x'),
      }),
      { maxLength: MAX_CORPUS_ARRAY },
    ),
    transitRouteTypes: fc.constantFrom([] as 'bus'[], ['bus'] as 'bus'[]),
    defaultHeadwayMinutes: fc.integer({ min: 1, max: 120 }),
    transitRouteHeadwaySources: fc.array(
      fc.record({
        routeId: fc.nat(999_999).map((n) => `osm-route-${String(n)}`),
        source: fc.constantFrom('OSM_INTERVAL' as const, 'DEFAULT' as const),
      }),
      { maxLength: MAX_CORPUS_ARRAY },
    ),
    excludedTransitRoutes: fc.array(
      fc.record({
        osmRelationId: osmIdArbitrary,
        reason: fc.constantFrom('TOO_FEW_MAPPED_STOPS' as const, 'TOO_MANY_MAPPED_STOPS' as const),
      }),
      { maxLength: MAX_CORPUS_ARRAY },
    ),
  });
}

/** `IdMapping` documents; INHERITED entries list at least one OSM id. */
export const idMappingArbitrary = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.IdMapping),
  networkRevisionId: networkRevisionIdArbitrary,
  edges: fc.array(
    fc.oneof(
      fc.record({
        edgeId: sumoIdArbitrary,
        provenance: fc.constant('INHERITED' as const),
        osmWayIds: fc.array(osmIdArbitrary, { minLength: 1, maxLength: MAX_CORPUS_ARRAY }),
      }),
      fc.record({
        edgeId: sumoIdArbitrary,
        provenance: fc.constant('GENERATED' as const),
        reason: generatedReasonArbitrary,
        osmWayIds: fc.array(osmIdArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
      }),
    ),
    { maxLength: MAX_CORPUS_ARRAY },
  ),
  junctions: fc.array(
    fc.oneof(
      fc.record({
        junctionId: sumoIdArbitrary,
        provenance: fc.constant('INHERITED' as const),
        osmNodeIds: fc.array(osmIdArbitrary, { minLength: 1, maxLength: MAX_CORPUS_ARRAY }),
      }),
      fc.record({
        junctionId: sumoIdArbitrary,
        provenance: fc.constant('GENERATED' as const),
        reason: generatedReasonArbitrary,
        osmNodeIds: fc.array(osmIdArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
      }),
    ),
    { maxLength: MAX_CORPUS_ARRAY },
  ),
  transitStops: fc.array(
    fc.oneof(
      fc.record({
        stopId: sumoIdArbitrary,
        osmRefs: fc.array(
          fc.record({ type: fc.constantFrom('node' as const, 'way' as const), id: osmIdArbitrary }),
          { minLength: 1, maxLength: MAX_CORPUS_ARRAY },
        ),
      }),
      // DC-48: a catalog stop has a `catalogRef`, and then `osmRefs` may be empty.
      fc.record({
        stopId: sumoIdArbitrary,
        osmRefs: fc.array(
          fc.record({ type: fc.constantFrom('node' as const, 'way' as const), id: osmIdArbitrary }),
          { maxLength: MAX_CORPUS_ARRAY },
        ),
        catalogRef: fc.record({
          stopCatalogVersion: stopCatalogVersionArbitrary,
          stopId: catalogStopIdArbitrary,
        }),
      }),
    ),
    { maxLength: MAX_CORPUS_ARRAY },
  ),
});

const indexPositionArbitrary: fc.Arbitrary<[number, number]> = fc.tuple(
  fc.integer({ min: -117_130_000, max: -116_550_000 }).map((n) => n / 1e6),
  fc.integer({ min: 32_270_000, max: 32_580_000 }).map((n) => n / 1e6),
);

/** `FeatureIndex` documents (bbox ordering and cell ranges are not contract rules). */
export const featureIndexArbitrary = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.FeatureIndex),
  networkRevisionId: networkRevisionIdArbitrary,
  bboxWgs84: fc.constant([-117.0, 32.4, -116.9, 32.5] as [number, number, number, number]),
  grid: fc.record({
    originLon: fc.constant(-117.0),
    originLat: fc.constant(32.4),
    cellLonDeg: fc.double({ min: 0.0001, max: 0.01, noNaN: true }),
    cellLatDeg: fc.double({ min: 0.0001, max: 0.01, noNaN: true }),
    cols: fc.integer({ min: 1, max: 200 }),
    rows: fc.integer({ min: 1, max: 200 }),
    cellSizeMeters: fc.constant(50 as const),
  }),
  edges: fc.array(
    fc.record({
      edgeId: sumoIdArbitrary,
      allowsVehicles: fc.boolean(),
      bbox: fc.constant([-117.0, 32.4, -116.9, 32.5] as [number, number, number, number]),
      coordinates: fc.array(indexPositionArbitrary, { minLength: 2, maxLength: MAX_CORPUS_ARRAY }),
    }),
    { maxLength: MAX_CORPUS_ARRAY },
  ),
  junctions: fc.array(
    fc.record({ junctionId: sumoIdArbitrary, position: indexPositionArbitrary }),
    { maxLength: MAX_CORPUS_ARRAY },
  ),
  cells: fc.array(
    fc.record({
      col: fc.integer({ min: 0, max: 199 }),
      row: fc.integer({ min: 0, max: 199 }),
      edges: fc.array(fc.integer({ min: 0, max: 2 }), { maxLength: MAX_CORPUS_ARRAY }),
      junctions: fc.array(fc.integer({ min: 0, max: 2 }), { maxLength: MAX_CORPUS_ARRAY }),
    }),
    { maxLength: MAX_CORPUS_ARRAY },
  ),
});
/** OSM element IDs are positive; `osmIdArbitrary` above also draws 0. */
const positiveOsmIdArbitrary: fc.Arbitrary<number> = fc.integer({ min: 1, max: 2_000_000_000 });
const sidewalkLineArbitrary = fc.record({
  type: fc.constant('LineString' as const),
  coordinates: fc.array(indexPositionArbitrary, { minLength: 2, maxLength: MAX_CORPUS_ARRAY }),
});
const osmTagValueArbitrary = fc.stringMatching(/^[a-z][a-z_]{0,15}$/);
/** A sidewalk line offset from a host edge; the ID embeds the host edge and the side. */
const hostedSidewalkArbitrary = fc
  .record({
    hostEdgeId: sumoIdArbitrary,
    side: fc.constantFrom('LEFT' as const, 'RIGHT' as const),
    source: fc.constantFrom('DERIVED_OFFSET' as const, 'OSM_SIDEWALK_TAG' as const),
    osmWayIds: fc.array(positiveOsmIdArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
    offsetMeters: fc.double({ min: 0.5, max: 20, noNaN: true }),
    highwayClass: fc.option(osmTagValueArbitrary, { nil: undefined }),
    geometry: sidewalkLineArbitrary,
  })
  .map(({ geometry, highwayClass, hostEdgeId, side, ...rest }) => ({
    type: 'Feature' as const,
    id: `sw:${hostEdgeId}:${side === 'LEFT' ? 'L' : 'R'}`,
    geometry,
    properties: {
      kind: 'sidewalk' as const,
      side,
      hostEdgeId,
      ...rest,
      ...(highwayClass === undefined ? {} : { highwayClass }),
    },
  }));
const footwaySidewalkArbitrary = fc
  .record({
    wayId: positiveOsmIdArbitrary,
    seq: fc.nat(999_999),
    osmWayIds: fc.array(positiveOsmIdArbitrary, { minLength: 1, maxLength: MAX_CORPUS_ARRAY }),
    highwayClass: fc.option(osmTagValueArbitrary, { nil: undefined }),
    geometry: sidewalkLineArbitrary,
  })
  .map(({ geometry, highwayClass, osmWayIds, seq, wayId }) => ({
    type: 'Feature' as const,
    id: `fw:${String(wayId)}:${String(seq)}`,
    geometry,
    properties: {
      kind: 'sidewalk' as const,
      source: 'OSM_FOOTWAY' as const,
      osmWayIds,
      ...(highwayClass === undefined ? {} : { highwayClass }),
    },
  }));
const crossingFeatureArbitrary = fc
  .record({
    osmNodeId: positiveOsmIdArbitrary,
    crossing: fc.option(osmTagValueArbitrary, { nil: undefined }),
    position: indexPositionArbitrary,
  })
  .map(({ crossing, osmNodeId, position }) => ({
    type: 'Feature' as const,
    id: `cr:${String(osmNodeId)}`,
    geometry: { type: 'Point' as const, coordinates: position },
    properties: {
      kind: 'crossing' as const,
      source: 'OSM_NODE' as const,
      osmNodeId,
      ...(crossing === undefined ? {} : { crossing }),
    },
  }));
/** `SidewalksFeatureCollection` documents (DC-46). Feature ID uniqueness is not a contract rule. */
export const sidewalksFeatureCollectionArbitrary = fc.record({
  type: fc.constant('FeatureCollection' as const),
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.SidewalksFeatureCollection),
  networkRevisionId: networkRevisionIdArbitrary,
  visualOnly: fc.constant(true as const),
  dataLabel: fc.constant('DECORATIVE_SIDEWALKS' as const),
  features: fc.array(
    fc.oneof(hostedSidewalkArbitrary, footwaySidewalkArbitrary, crossingFeatureArbitrary),
    { maxLength: MAX_CORPUS_ARRAY },
  ),
});

/** A LineString of 2 to MAX_CORPUS_ARRAY positions. */
const lineStringArbitrary = fc.record({
  type: fc.constant('LineString' as const),
  coordinates: fc.array(indexPositionArbitrary, { minLength: 2, maxLength: MAX_CORPUS_ARRAY }),
});
/** A closed single-ring Polygon of at least 4 positions. */
const closedPolygonArbitrary = fc
  .array(indexPositionArbitrary, { minLength: 3, maxLength: MAX_CORPUS_ARRAY })
  .map((ring) => ({
    type: 'Polygon' as const,
    coordinates: [[...ring, ring[0] as [number, number]]],
  }));
/** `tlsLinkIndex` and `tlsId`, both null or both set (the connection coupling rule). */
const tlsLinkArbitrary = fc.oneof(
  fc.constant({ tlsLinkIndex: null, tlsId: null }),
  fc.record({ tlsLinkIndex: fc.integer({ min: 0, max: 1_023 }), tlsId: sumoIdArbitrary }),
);
/**
 * `NetworkGeometry` documents: unique lane, connection and junction ids, connections with both or
 * neither of `tlsLinkIndex` and `tlsId`, `signalized` equal to `tlsId !== null`. `counts`, lane ids
 * and references are not contract rules, so they are free here.
 */
// Declared `Arbitrary<unknown>` on purpose: the inferred record type is large, and the contract-keyed
// maps in the property tests would make ESLint's type-aware pass run out of heap.
export const networkGeometryArbitrary: fc.Arbitrary<unknown> = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.NetworkGeometry),
  networkRevisionId: networkRevisionIdArbitrary,
  sumoVersion: sumoVersionArbitrary,
  generatedFrom: sha256ChecksumArbitrary,
  counts: fc.record({
    edges: fc.integer({ min: 0, max: 1_000 }),
    lanes: fc.integer({ min: 0, max: 1_000 }),
    connections: fc.integer({ min: 0, max: 1_000 }),
    junctions: fc.integer({ min: 0, max: 1_000 }),
  }),
  bboxWgs84: fc.constant([-117.0, 32.4, -116.9, 32.5] as [number, number, number, number]),
  lanes: fc.uniqueArray(
    fc.record({
      laneId: sumoIdArbitrary,
      edgeId: sumoIdArbitrary,
      index: fc.integer({ min: 0, max: 31 }),
      shape: lineStringArbitrary,
      widthMeters: fc.double({ min: 0.1, max: 50, noNaN: true }),
      speedMps: fc.double({ min: 0.1, max: 60, noNaN: true }),
      allow: fc.uniqueArray(fc.constantFrom(...SUMO_VEHICLE_CLASSES), { maxLength: 6 }),
      lengthMeters: fc.double({ min: 0.1, max: 5_000, noNaN: true }),
    }),
    { selector: (lane) => lane.laneId, maxLength: MAX_CORPUS_ARRAY },
  ),
  connections: fc.uniqueArray(
    fc
      .record({
        id: sumoIdArbitrary,
        fromLaneId: sumoIdArbitrary,
        toLaneId: sumoIdArbitrary,
        viaLaneId: sumoIdArbitrary,
        junctionId: sumoIdArbitrary,
        shape: lineStringArbitrary,
        direction: fc.constantFrom(...CONNECTION_DIRECTIONS),
        state: fc.constantFrom(...CONNECTION_STATES),
        tls: tlsLinkArbitrary,
      })
      .map(({ tls, ...rest }) => ({ ...rest, ...tls })),
    { selector: (connection) => connection.id, maxLength: MAX_CORPUS_ARRAY },
  ),
  junctions: fc.uniqueArray(
    fc
      .record({
        junctionId: sumoIdArbitrary,
        type: fc.constantFrom(...NETWORK_JUNCTION_TYPES),
        position: indexPositionArbitrary,
        shape: fc.oneof(fc.constant(null), closedPolygonArbitrary),
        tlsId: fc.oneof(fc.constant(null), sumoIdArbitrary),
      })
      .map((junction) => ({ ...junction, signalized: junction.tlsId !== null })),
    { selector: (junction) => junction.junctionId, maxLength: MAX_CORPUS_ARRAY },
  ),
});
/** `ProjectPage` pages (G-1): 0 to MAX_CORPUS_ARRAY projects and a cursor or `null`. */
export const projectPageArbitrary = fc.record({
  items: fc.array(projectArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
  nextCursor: fc.option(cursorArbitrary, { nil: null }),
});

/** `AllowlistUserPage` pages (G-1): 0 to MAX_CORPUS_ARRAY users and a cursor or `null`. */
export const allowlistUserPageArbitrary = fc.record({
  items: fc.array(allowlistUserArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
  nextCursor: fc.option(cursorArbitrary, { nil: null }),
});

// --- Playback and comparison gaps (DC-31) ----------------------------------

/**
 * A `BboxWgs84` (`[minLon, minLat, maxLon, maxLat]`) inside `SERVICE_REGION_BBOX_WGS84`
 * with min < max on both axes, accepted by `BboxWgs84Schema` (3d-playback A-16, X-07).
 */
export const bboxWgs84Arbitrary: fc.Arbitrary<[number, number, number, number]> =
  serviceRegionBboxArbitrary;

/** `CreateComparisonRequest` bodies (CR-03): 1 to MAX_COMPARISON_RUNS candidates, optional keys. */
export const createComparisonRequestArbitrary = fc.record(
  {
    projectId: projectIdArbitrary,
    baselineRunId: runIdArbitrary,
    comparisonRunIds: fc.array(runIdArbitrary, { minLength: 1, maxLength: MAX_CORPUS_ARRAY }),
    requireComparable: fc.boolean(),
    comparisonKind: fc.constantFrom('STREET_CHANGE' as const, 'DEMAND' as const),
  },
  { requiredKeys: ['projectId', 'baselineRunId', 'comparisonRunIds'] },
);

/** `ComparisonSummary` views (CR-06). */
export const comparisonSummaryArbitrary = fc.record({
  comparisonId: comparisonIdArbitrary,
  baselineRunId: runIdArbitrary,
  comparisonRunIds: fc.array(runIdArbitrary, { minLength: 1, maxLength: MAX_CORPUS_ARRAY }),
  comparisonKind: fc.constantFrom('STREET_CHANGE' as const, 'DEMAND' as const),
  comparable: fc.boolean(),
  createdAt: utcTimestampArbitrary,
});

/** `ComparisonListResponse` pages (CR-06): 0 to MAX_CORPUS_ARRAY summaries and a token or `null`. */
export const comparisonListResponseArbitrary = fc.record({
  items: fc.array(comparisonSummaryArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
  nextToken: fc.option(cursorArbitrary, { nil: null }),
});

/**
 * A `DeltaEntry` whose percentage is not representable (CR-04): a tiny non-zero
 * baseline makes `delta / baseline * 100` exceed `MAX_DELTA_PERCENT`, so
 * `deltaPercent` is null and `deltaPercentReason` is `OUT_OF_RANGE`.
 */
export const outOfRangeDeltaEntryArbitrary = fc
  .tuple(runIdArbitrary, fc.constantFrom(...D02_METRICS), fc.integer({ min: 1, max: 1_000 }))
  .map(([candidateRunId, metric, candidate]) => ({
    ...deltaEntry(candidateRunId, metric, 1e-20, candidate),
    deltaPercent: null,
    deltaPercentReason: 'OUT_OF_RANGE' as const,
  }));

/** An `EdgeMetricItem` (3d-playback A-01): all four figures inside their bounds. */
export const edgeMetricItemArbitrary = fc.record({
  edgeId: sumoIdArbitrary,
  meanSpeedMps: fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true }),
  meanWaitingTimeSeconds: fc.double({
    min: 0,
    max: 1_000_000,
    noNaN: true,
    noDefaultInfinity: true,
  }),
  occupancyPercent: fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true }),
});

/** `EdgeMetrics` documents: 0 to MAX_CORPUS_ARRAY items with unique `edgeId` (the index is appended). */
export const edgeMetricsArbitrary = fc
  .tuple(
    networkRevisionIdArbitrary,
    fc.array(edgeMetricItemArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
  )
  .map(([networkRevisionId, items]) => ({
    schemaVersion: CURRENT_SCHEMA_VERSION.EdgeMetrics,
    networkRevisionId,
    // Distinct edge IDs: a short unique prefix keeps the 128-character limit (RF: unique edgeId).
    items: items.map((item, index) => ({
      ...item,
      edgeId: `e${String(index)}-${item.edgeId.slice(0, 100)}`,
    })),
  }));
// --- SignalStateChunk (3d-sumo-scene Requirement 5, DC-44) -----------------
/** A link-state string of exactly `length` characters from `CONNECTION_STATES`. */
const signalStateOfLength = (length: number): fc.Arbitrary<string> =>
  fc
    .array(fc.constantFrom(...CONNECTION_STATES), { minLength: length, maxLength: length })
    .map((chars) => chars.join(''));
/** A string different from `previous` and of the same length: its first character is advanced. */
function differentState(candidate: string, previous: string): string {
  if (candidate !== previous) return candidate;
  const first = candidate.charAt(0);
  const next =
    CONNECTION_STATES[(CONNECTION_STATES.indexOf(first as never) + 1) % CONNECTION_STATES.length];
  return `${next ?? 'G'}${candidate.slice(1)}`;
}
/**
 * One Signal_Change_List inside the window `(start, end]`: `linkCount` of 1 to 12, an `initial`
 * state of that length, and 0 to `MAX_CORPUS_ARRAY` changes at distinct integer times, ascending,
 * each state of that length and different from the one before it.
 */
const signalChangeListArbitrary = (
  start: number,
  end: number,
): fc.Arbitrary<{
  tlsId: string;
  linkCount: number;
  initial: string;
  changes: { t: number; state: string }[];
}> =>
  fc.integer({ min: 1, max: 12 }).chain((linkCount) =>
    fc
      .tuple(
        sumoIdArbitrary,
        signalStateOfLength(linkCount),
        fc.uniqueArray(fc.integer({ min: start + 1, max: end }), { maxLength: MAX_CORPUS_ARRAY }),
        fc.array(signalStateOfLength(linkCount), {
          minLength: MAX_CORPUS_ARRAY,
          maxLength: MAX_CORPUS_ARRAY,
        }),
      )
      .map(([tlsId, initial, times, states]) => {
        let previous = initial;
        const changes = [...times]
          .sort((a, b) => a - b)
          .map((t, i) => {
            const state = differentState(states[i] ?? initial, previous);
            previous = state;
            return { t, state };
          });
        return { tlsId, linkCount, initial, changes };
      }),
  );
/**
 * A `SignalStateChunk` obeying Requirements 5.2 and 5.3: `start < end`, 0 to `MAX_CORPUS_ARRAY`
 * signals with distinct `tlsId`, and the Signal_Change_List rules above.
 */
export const signalStateChunkArbitrary = fc
  .record({
    runId: runIdArbitrary,
    networkRevisionId: networkRevisionIdArbitrary,
    chunkIndex: fc.integer({ min: 1, max: 100 }),
    start: fc.integer({ min: 0, max: 40_000 }),
    span: fc.integer({ min: 1, max: 600 }),
  })
  .chain(({ runId, networkRevisionId, chunkIndex, start, span }) =>
    fc
      .array(signalChangeListArbitrary(start, start + span), { maxLength: MAX_CORPUS_ARRAY })
      .map((lists) => ({
        schemaVersion: CURRENT_SCHEMA_VERSION.SignalStateChunk,
        runId,
        networkRevisionId,
        chunkIndex,
        startSeconds: start,
        endSeconds: start + span,
        // Distinct tlsIds: a short unique prefix keeps the 128-character limit.
        signals: lists.map((list, index) => ({
          ...list,
          tlsId: `t${String(index)}-${list.tlsId.slice(0, 100)}`,
        })),
      })),
  );

/** `TransitStopCatalogManifest` documents (DC-48). Counts are not contract rules, so they are free. */
export const transitStopCatalogManifestArbitrary = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.TransitStopCatalogManifest),
  stopCatalogVersion: stopCatalogVersionArbitrary,
  routeCatalogVersion: routeCatalogVersionArbitrary,
  spacingMeters: fc.integer({ min: 100, max: 2_000 }),
  method: fc.constant('ALONG_ORIGINAL_LINE' as const),
  counts: fc.record({
    routes: fc.integer({ min: 0, max: 1_000 }),
    stops: fc.integer({ min: 0, max: 20_000 }),
  }),
  files: fc.array(
    fc.record({
      name: fc.constantFrom('stops.geojson', 'original/routes.geojson'),
      checksum: sha256ChecksumArbitrary,
      bytes: fc.integer({ min: 0, max: 1_000_000 }),
    }),
    { maxLength: MAX_CORPUS_ARRAY },
  ),
  dataLabel: fc.constant('SYNTHETIC_STOPS' as const),
  source: fc.record({
    name: fc.constantFrom('Ruta 664', 'x'),
    attribution: fc.constantFrom('Ruta 664 drawn map', 'x'),
  }),
  license: fc.record({
    drawnRoutes: fc.constantFrom('publisher statement', 'x'),
    osmDerived: fc.constantFrom('ODbL', 'x'),
    redistribution: fc.constantFrom('NOT_CLEARED', 'CLEARED'),
  }),
  createdAt: utcTimestampArbitrary,
});
/** `TransitStopCatalogStops` documents (DC-48). */
export const transitStopCatalogStopsArbitrary = fc.record({
  type: fc.constant('FeatureCollection' as const),
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.TransitStopCatalogStops),
  stopCatalogVersion: stopCatalogVersionArbitrary,
  dataLabel: fc.constant('SYNTHETIC_STOPS' as const),
  features: fc.array(
    fc.record({
      type: fc.constant('Feature' as const),
      geometry: fc.record({
        type: fc.constant('Point' as const),
        coordinates: indexPositionArbitrary,
      }),
      properties: fc.record({
        stopId: catalogStopIdArbitrary,
        routeId: catalogRouteIdArbitrary,
        sequence: fc.integer({ min: 0, max: 999 }),
        distanceAlongMeters: fc.integer({ min: 0, max: 100_000 }),
        terminal: fc.boolean(),
      }),
    }),
    { maxLength: MAX_CORPUS_ARRAY },
  ),
});
