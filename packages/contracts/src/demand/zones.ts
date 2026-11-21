// Zone contracts (Requirements 24.1, 24.5–24.13; design "Zones and demand
// (Requirement 24)", RF-16, RF-17, RF-18, RF-28, the TOO_MANY_ZONES field-code
// rule). A Zone is one SUMO traffic assignment zone (TAZ): a GeoJSON Feature
// with a Polygon geometry and `properties` holding its `zoneId`, `name`, `kind`
// and its source, sink and Gateway_Edge lists (D-14).
//
// `ZoneInput` is the client-supplied shape: a Zone without `sourceEdgeIds` and
// `sinkEdgeIds`, which the server derives (24.6). It is built with `.omit` of
// those two property lists, keeping every object strict.
//
// `ZoneSet` is the stored `zones.geojson` document — a FeatureCollection of Zone
// features — and `CreateZoneSetRequest` is the API body carrying a
// FeatureCollection of ZoneInput features (24.9, 24.10). `ZoneSetManifest` is the
// `manifest.json` document (24.12).
//
// Refinements:
// - RF-16 (24.7, 24.8): on each Zone/ZoneInput — an INTERNAL zone has an empty
//   `gatewayEdgeIds`; a SURROUNDING zone's source and sink edges are all gateway
//   edges; each of the three edge lists is unique.
// - RF-17 (24.11 wording aside): on ZoneSet and CreateZoneSetRequest — `zoneId`
//   and `name` are unique across the features, reported with field codes
//   `DUPLICATE_ZONE_ID` / `DUPLICATE_ZONE_NAME`.
// - RF-18 (24.13): on ZoneSetManifest — exactly one artifact per role
//   `zonesGeojson` and `zonesTaz`, and `zoneCount` in 1..MAX_ZONES.
// - RF-28 (shared): on ZoneSetManifest — `artifacts[].s3Key` unique.
// - The TOO_MANY_ZONES field-code rule (24.11) is wired in `errors/adapter.ts`
//   via FIELD_CODE_RULES; the schema here only sets the `MAX_ZONES` array bound
//   whose `maxItems` failure the rule maps to `TOO_MANY_ZONES`.

import { z } from 'zod';
import { boundedArray, boundedInt, boundedString } from '../primitives/bounded.js';
import { Sha256ChecksumSchema } from '../primitives/checksum.js';
import { PolygonSchema } from '../primitives/geo.js';
import { ID_SCHEMAS, SumoIdSchema, UuidSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { originFields, refineOrigin } from './default-demand.js';

/** A Zone `kind`: INTERNAL (inside the study area) or SURROUNDING (outside it) (24.5). */
export const ZONE_KINDS = ['INTERNAL', 'SURROUNDING'] as const;

export type ZoneKind = (typeof ZONE_KINDS)[number];

export const ZoneKindSchema = z.enum(ZONE_KINDS);

/** 0 to MAX_EDGES_PER_ZONE SUMO-native edge IDs (24.5). Uniqueness is RF-16. */
const EdgeIdListSchema = boundedArray(SumoIdSchema, 'MAX_EDGES_PER_ZONE');

/**
 * Zone `properties` as a Strict_Object (24.5): the identity, kind and the three
 * edge lists. `ZoneInput` omits `sourceEdgeIds` and `sinkEdgeIds` from this
 * object; RF-16 refines whichever shape it sees.
 */
export const ZonePropertiesSchema = z.strictObject({
  zoneId: SumoIdSchema,
  name: boundedString('MAX_NAME_LENGTH', { min: 1 }),
  kind: ZoneKindSchema,
  gatewayEdgeIds: EdgeIdListSchema,
  sourceEdgeIds: EdgeIdListSchema,
  sinkEdgeIds: EdgeIdListSchema,
});

export type ZoneProperties = z.infer<typeof ZonePropertiesSchema>;

/** The `properties` of a ZoneInput: a Zone's properties without the two derived lists (24.6). */
export const ZoneInputPropertiesSchema = ZonePropertiesSchema.omit({
  sourceEdgeIds: true,
  sinkEdgeIds: true,
});

export type ZoneInputProperties = z.infer<typeof ZoneInputPropertiesSchema>;

/** Reports a DUPLICATE issue at each repeated edge of one list, inside `/properties`. */
function refineUniqueEdgeList(
  edges: readonly string[],
  listName: 'gatewayEdgeIds' | 'sourceEdgeIds' | 'sinkEdgeIds',
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  edges.forEach((edge, index) => {
    if (seen.has(edge)) {
      addRefinementIssue(
        ctx,
        ['properties', listName, index],
        { fieldCode: 'DUPLICATE' },
        'This road segment duplicates an earlier entry.',
      );
    } else {
      seen.add(edge);
    }
  });
}

/**
 * RF-16 (24.7, 24.8). `value.properties` has already passed its base shape, so
 * each edge list is present (for a ZoneInput, `sourceEdgeIds`/`sinkEdgeIds` are
 * absent and treated as empty). Checks:
 *
 * - every edge list is unique (DUPLICATE at `/properties/<list>/{k}`);
 * - an INTERNAL zone has an empty `gatewayEdgeIds` (24.7), else one issue at
 *   `/properties/gatewayEdgeIds`;
 * - a SURROUNDING zone has each `sourceEdgeIds`/`sinkEdgeIds` entry in
 *   `gatewayEdgeIds` (24.8), else one issue at that entry naming the edge.
 *
 * The path prefix is relative to the Zone feature; when the feature sits inside
 * a FeatureCollection the adapter prefixes `/features/{k}`.
 */
function refineZoneProperties(
  properties: {
    readonly kind: string;
    readonly gatewayEdgeIds: readonly string[];
    readonly sourceEdgeIds?: readonly string[];
    readonly sinkEdgeIds?: readonly string[];
  },
  ctx: z.RefinementCtx,
): void {
  refineUniqueEdgeList(properties.gatewayEdgeIds, 'gatewayEdgeIds', ctx);
  if (properties.sourceEdgeIds !== undefined) {
    refineUniqueEdgeList(properties.sourceEdgeIds, 'sourceEdgeIds', ctx);
  }
  if (properties.sinkEdgeIds !== undefined) {
    refineUniqueEdgeList(properties.sinkEdgeIds, 'sinkEdgeIds', ctx);
  }

  if (properties.kind === 'INTERNAL') {
    if (properties.gatewayEdgeIds.length > 0) {
      addRefinementIssue(
        ctx,
        ['properties', 'gatewayEdgeIds'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'An internal zone has no gateway road segments.',
      );
    }
    return;
  }

  // SURROUNDING: every source and sink edge must be a gateway edge (24.8).
  const gateways = new Set(properties.gatewayEdgeIds);
  const checkSubset = (edges: readonly string[] | undefined, listName: 'sourceEdgeIds' | 'sinkEdgeIds'): void => {
    (edges ?? []).forEach((edge, index) => {
      if (!gateways.has(edge)) {
        addRefinementIssue(
          ctx,
          ['properties', listName, index],
          { fieldCode: 'INVARIANT_VIOLATED' },
          'A surrounding zone may only use its gateway road segments.',
        );
      }
    });
  };
  checkSubset(properties.sourceEdgeIds, 'sourceEdgeIds');
  checkSubset(properties.sinkEdgeIds, 'sinkEdgeIds');
}

const ZoneBaseSchema = z.strictObject({
  type: z.literal('Feature'),
  geometry: PolygonSchema,
  properties: ZonePropertiesSchema,
});

/** A Zone: a GeoJSON Feature with a Polygon geometry and zone `properties` (24.5), RF-16. */
export const ZoneSchema = ZoneBaseSchema.superRefine((value, ctx) => {
  refineZoneProperties(value.properties, ctx);
});

export type Zone = z.infer<typeof ZoneSchema>;

const ZoneInputBaseSchema = z.strictObject({
  type: z.literal('Feature'),
  geometry: PolygonSchema,
  properties: ZoneInputPropertiesSchema,
});

/** A ZoneInput: a Zone feature without the two derived edge lists (24.6), RF-16. */
export const ZoneInputSchema = ZoneInputBaseSchema.superRefine((value, ctx) => {
  refineZoneProperties(value.properties, ctx);
});

export type ZoneInput = z.infer<typeof ZoneInputSchema>;

/** Reports DUPLICATE_ZONE_ID / DUPLICATE_ZONE_NAME at each repeated feature (RF-17). */
function refineUniqueZoneIdentity(
  features: readonly { readonly properties: { readonly zoneId: string; readonly name: string } }[],
  ctx: z.RefinementCtx,
  basePath: readonly (string | number)[],
): void {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  features.forEach((feature, index) => {
    const { zoneId, name } = feature.properties;
    if (seenIds.has(zoneId)) {
      addRefinementIssue(
        ctx,
        [...basePath, index, 'properties', 'zoneId'],
        { fieldCode: 'DUPLICATE_ZONE_ID' },
        'This zone ID is already used.',
      );
    } else {
      seenIds.add(zoneId);
    }
    if (seenNames.has(name)) {
      addRefinementIssue(
        ctx,
        [...basePath, index, 'properties', 'name'],
        { fieldCode: 'DUPLICATE_ZONE_NAME' },
        'This zone name is already used.',
      );
    } else {
      seenNames.add(name);
    }
  });
}

const ZoneSetBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('ZoneSet'),
  zoneSetRevisionId: ID_SCHEMAS.zones,
  networkRevisionId: ID_SCHEMAS.net,
  type: z.literal('FeatureCollection'),
  features: boundedArray(ZoneSchema, 'MAX_ZONES'),
});

/**
 * The `zones.geojson` document: a FeatureCollection of Zone features carrying
 * `schemaVersion`, `zoneSetRevisionId` and `networkRevisionId` (24.10). RF-17
 * makes `zoneId` and `name` unique across the features. A `features` array over
 * MAX_ZONES fails `maxItems`, which the adapter maps to `TOO_MANY_ZONES` at
 * `/features` (24.11).
 */
export const ZoneSetSchema = ZoneSetBaseSchema.superRefine((value, ctx) => {
  refineUniqueZoneIdentity(value.features, ctx, ['features']);
});

export type ZoneSet = z.infer<typeof ZoneSetSchema>;

const ZonesFeatureCollectionSchema = z.strictObject({
  type: z.literal('FeatureCollection'),
  features: boundedArray(ZoneInputSchema, 'MAX_ZONES'),
});

const CreateZoneSetRequestBaseSchema = z.strictObject({
  zones: ZonesFeatureCollectionSchema,
  parentZoneSetRevisionId: ID_SCHEMAS.zones.nullable(),
});

/**
 * `POST` body: a FeatureCollection of ZoneInput features and an optional parent
 * revision (24.9). RF-17 runs over `zones.features`; a `zones.features` array
 * over MAX_ZONES maps to `TOO_MANY_ZONES` at `/zones/features` (24.11).
 */
export const CreateZoneSetRequestSchema = CreateZoneSetRequestBaseSchema.superRefine(
  (value, ctx) => {
    refineUniqueZoneIdentity(value.zones.features, ctx, ['zones', 'features']);
  },
);

export type CreateZoneSetRequest = z.infer<typeof CreateZoneSetRequestSchema>;

/** The two artifact roles of a ZoneSetManifest, as a closed enum (24.12). */
export const ZONE_SET_ARTIFACT_ROLES = ['zonesGeojson', 'zonesTaz'] as const;

export type ZoneSetArtifactRole = (typeof ZONE_SET_ARTIFACT_ROLES)[number];

export const ZoneSetArtifactRoleSchema = z.enum(ZONE_SET_ARTIFACT_ROLES);

/** One S3 artifact of a ZoneSetManifest (24.12), form of Requirement 9 criterion 4. */
export const ZoneSetArtifactEntrySchema = z.strictObject({
  role: ZoneSetArtifactRoleSchema,
  s3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  checksum: Sha256ChecksumSchema,
  bytes: boundedInt(0, 'MAX_ARTIFACT_BYTES'),
});

export type ZoneSetArtifactEntry = z.infer<typeof ZoneSetArtifactEntrySchema>;

const ZoneSetManifestBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('ZoneSetManifest'),
  zoneSetRevisionId: ID_SCHEMAS.zones,
  parentZoneSetRevisionId: ID_SCHEMAS.zones.nullable(),
  networkRevisionId: ID_SCHEMAS.net,
  areaId: ID_SCHEMAS.area,
  zoneCount: boundedInt(0, 'MAX_ZONES'),
  gatewayToleranceMeters: boundedInt(0, 'MAX_GATEWAY_TOLERANCE_METERS'),
  artifacts: boundedArray(ZoneSetArtifactEntrySchema, 'MAX_ARTIFACTS'),
  createdBy: UuidSchema,
  createdAt: UtcTimestampSchema,
  ...originFields,
});

/** Reports one issue at `/artifacts` for each role not present exactly once (RF-18). */
function refineZoneSetArtifactRoles(
  artifacts: readonly { readonly role: string }[],
  ctx: z.RefinementCtx,
): void {
  for (const role of ZONE_SET_ARTIFACT_ROLES) {
    if (artifacts.filter((artifact) => artifact.role === role).length !== 1) {
      addRefinementIssue(
        ctx,
        ['artifacts'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The manifest must have exactly one artifact per role.',
      );
    }
  }
}

/** Reports a DUPLICATE issue at each later artifact repeating an earlier `s3Key` (RF-28). */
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
 * The `manifest.json` document (24.12). RF-18: exactly one artifact per role
 * `zonesGeojson` and `zonesTaz`, and `zoneCount` in 1..MAX_ZONES (24.13). RF-28:
 * `artifacts[].s3Key` is unique. The checks run in field order: `zoneCount`
 * floor, then the roles, then the unique keys.
 */
export const ZoneSetManifestSchema = ZoneSetManifestBaseSchema.superRefine((value, ctx) => {
  // RF-18: zoneCount floor is 1 (the base bound already caps it at MAX_ZONES).
  if (value.zoneCount < 1) {
    addRefinementIssue(
      ctx,
      ['zoneCount'],
      { fieldCode: 'OUT_OF_RANGE' },
      'A zone set has at least one zone.',
    );
  }
  refineZoneSetArtifactRoles(value.artifacts, ctx);
  refineUniqueArtifactS3Keys(value.artifacts, ctx);
  // RF-37 (D-15): `assumptionsVersion` and the system actor follow `origin`.
  refineOrigin(value, ctx, true);
});

export type ZoneSetManifest = z.infer<typeof ZoneSetManifestSchema>;
