// Network revision contracts (Requirements 1.1, 3.2, 3.7, 9.3, 9.4; design
// "Project, study area, network", RF-28, DC-11). A `NetworkRevisionManifest` is
// the authoritative record of one immutable OSM-derived network build; a
// `NetworkIdIndex` lists the stable IDs that exist in that exact revision, so an
// operation can only target an element the index names (Requirement 3). Both are
// documents, so they carry `schemaVersion`.
//
// `ArtifactEntry` is an embedded shape shared by every manifest that lists S3
// artifacts. Its `role` enum is closed per manifest: this file fixes the nine
// network roles of the design (plus the optional `sidewalks` of 1.1.0), and later manifests (`DemandRevisionManifest`,
// `ZoneSetManifest`) declare their own role sets.
//
// RF-28 (3.2, 9.4): `artifacts[].s3Key` is unique, so one role never points at
// the key of another and a reader can address every artifact by key. The
// `license` is fixed to `ODbL-1.0` (9.3): OSM-derived geography is ODbL, and a
// manifest that claims another license is rejected rather than mis-attributed.
// `idMappingS3Key` and `idMappingChecksum` point at the OSM-to-SUMO ID mapping
// with provenance for generated IDs (3.7, DC-11).

import { z } from 'zod';
import { boundedArray, boundedInt, boundedNumber, boundedString } from '../primitives/bounded.js';
import { Sha256ChecksumSchema } from '../primitives/checksum.js';
import { BboxWgs84Schema } from '../primitives/geo.js';
import { ID_SCHEMAS, SumoIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';

/**
 * The artifact roles of a `NetworkRevisionManifest`, as a closed enum (design).
 * One role per build output under the network revision prefix (DC-11).
 *
 * `sidewalks` is optional (manifest 1.1.0, DC-46): a 1.0.x manifest never lists it,
 * and a revision whose manifest has no `sidewalks` entry has no sidewalk data. The
 * other nine roles are the original set.
 */
export const NETWORK_ARTIFACT_ROLES = [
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

export type NetworkArtifactRole = (typeof NETWORK_ARTIFACT_ROLES)[number];

export const NetworkArtifactRoleSchema = z.enum(NETWORK_ARTIFACT_ROLES);

/**
 * One S3 artifact of a manifest: its `role`, `s3Key`, `checksum` and `bytes`.
 * `role` is a parameter so each manifest can supply its own closed role enum
 * (design "ArtifactEntry"); this helper builds the network variant.
 */
function artifactEntrySchema<T extends z.ZodType>(role: T) {
  return z.strictObject({
    role,
    s3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
    checksum: Sha256ChecksumSchema,
    bytes: boundedInt(0, 'MAX_ARTIFACT_BYTES'),
  });
}

/** An artifact entry whose role is one of the network manifest roles. */
export const ArtifactEntrySchema = artifactEntrySchema(NetworkArtifactRoleSchema);

export type ArtifactEntry = z.infer<typeof ArtifactEntrySchema>;

/** OSM extract date, `YYYY-MM-DD`. Portable regex; the calendar is not validated here. */
export const EXTRACT_DATE_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

/** The single ODbL license value OSM-derived geography carries (9.3). */
export const NETWORK_LICENSE = 'ODbL-1.0' as const;

/** Provenance of the OSM extract the network was built from. */
const NetworkSourceSchema = z.strictObject({
  provider: boundedString('MAX_NAME_LENGTH', { min: 1 }),
  extractDate: boundedString('MAX_VERSION_STRING_LENGTH', {
    min: 1,
    pattern: EXTRACT_DATE_PATTERN,
  }),
  /** Fixed to `ODbL-1.0` (9.3): any other value is rejected as a literal mismatch. */
  license: z.literal(NETWORK_LICENSE),
  attribution: boundedString('MAX_TEXT_ITEM_LENGTH', { min: 1 }),
});

/** The two netconvert options `geospatial-persistence` records (A-05, DC-11). */
const ExtractionOptionsSchema = z.strictObject({
  highwayTypes: boundedArray(boundedString('MAX_SUMO_ID_LENGTH', { min: 1 }), 'MAX_ARTIFACTS'),
  includeTransit: z.boolean(),
});

/**
 * Measured quality of the built network (DC-42), the numbers the settings 1.3.0 gates judged.
 * `nameCoverageStudy` is absent when no vehicle-permitted edge lies in the study area;
 * `nameCoverageAll` is the same share over every vehicle-permitted edge. `extentRatio` is the
 * network bbox diagonal over the buffered box diagonal; `edges` counts normal edges and
 * `lengthKm` is their total length.
 */
const NetworkQualitySchema = z.strictObject({
  vehicleComponents: boundedInt(0, 'MAX_QUALITY_COMPONENTS'),
  deadEndShare: boundedNumber(0, 'MAX_EDGE_SHARE'),
  nameCoverageAll: boundedNumber(0, 'MAX_EDGE_SHARE').optional(),
  nameCoverageStudy: boundedNumber(0, 'MAX_EDGE_SHARE').optional(),
  serviceEdgeShare: boundedNumber(0, 'MAX_EDGE_SHARE'),
  extentRatio: boundedNumber(0, 'MAX_QUALITY_RATIO'),
  edges: boundedInt(0, 'MAX_INDEX_EDGES'),
  lengthKm: boundedNumber(0, 'MAX_NETWORK_LENGTH_KM'),
});
const NetworkRevisionManifestBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('NetworkRevisionManifest'),
  networkRevisionId: ID_SCHEMAS.net,
  projectId: ID_SCHEMAS.prj,
  areaId: ID_SCHEMAS.area,
  source: NetworkSourceSchema,
  extractionOptions: ExtractionOptionsSchema,
  bufferMeters: boundedInt(0, 'MAX_BUFFER_METERS'),
  projection: boundedString('MAX_PROJECTION_LENGTH', { min: 1 }),
  netconvertVersion: boundedString('MAX_VERSION_STRING_LENGTH', { min: 1 }),
  edgeCount: boundedInt(0, 'MAX_INDEX_EDGES'),
  junctionCount: boundedInt(0, 'MAX_INDEX_JUNCTIONS'),
  bboxWgs84: BboxWgs84Schema,
  idMappingS3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  idMappingChecksum: Sha256ChecksumSchema,
  artifacts: boundedArray(ArtifactEntrySchema, 'MAX_ARTIFACTS'),
  /** Optional (DC-42): absent on revisions built before settings 1.3.0. */
  quality: NetworkQualitySchema.optional(),
  createdAt: UtcTimestampSchema,
});

/** Adds one `DUPLICATE` issue at each later artifact that repeats an earlier `s3Key` (RF-28). */
function refineUniqueArtifactS3Keys(
  artifacts: readonly { readonly s3Key: string }[],
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  artifacts.forEach((artifact, index) => {
    if (seen.has(artifact.s3Key)) {
      addRefinementIssue(
        ctx,
        ['artifacts', index, 's3Key'],
        { fieldCode: 'DUPLICATE' },
        'Each artifact must have a distinct S3 key.',
      );
    } else {
      seen.add(artifact.s3Key);
    }
  });
}

/**
 * RF-28: `artifacts[].s3Key` is unique across the list (3.2, 9.4). Reported at
 * `/artifacts/{k}/s3Key` of each repeat.
 */
export const NetworkRevisionManifestSchema = NetworkRevisionManifestBaseSchema.superRefine(
  (value, ctx) => {
    refineUniqueArtifactS3Keys(value.artifacts, ctx);
  },
);

export type NetworkRevisionManifest = z.infer<typeof NetworkRevisionManifestSchema>;

/** One signalized junction and the phase IDs of its traffic signal program (3.2). */
const SignalizedJunctionSchema = z.strictObject({
  junctionId: SumoIdSchema,
  phaseIds: boundedArray(SumoIdSchema, 'MAX_PHASES_PER_SIGNAL'),
});

export type SignalizedJunction = z.infer<typeof SignalizedJunctionSchema>;

/**
 * The stable IDs that exist in one network revision (3.2): every edge, junction,
 * signalized junction with its phases, transit stop and transit route. The
 * Reference_Checker resolves operation targets against this index, so an
 * operation can only name an element the index lists. Each list is bounded by
 * its own Contract_Constant.
 */
export const NetworkIdIndexSchema = z.strictObject({
  schemaVersion: schemaVersionField('NetworkIdIndex'),
  networkRevisionId: ID_SCHEMAS.net,
  edgeIds: boundedArray(SumoIdSchema, 'MAX_INDEX_EDGES'),
  junctionIds: boundedArray(SumoIdSchema, 'MAX_INDEX_JUNCTIONS'),
  signalizedJunctionIds: boundedArray(SignalizedJunctionSchema, 'MAX_INDEX_SIGNALS'),
  transitStopIds: boundedArray(SumoIdSchema, 'MAX_INDEX_TRANSIT_STOPS'),
  transitRouteIds: boundedArray(SumoIdSchema, 'MAX_INDEX_TRANSIT_ROUTES'),
});

export type NetworkIdIndex = z.infer<typeof NetworkIdIndexSchema>;
