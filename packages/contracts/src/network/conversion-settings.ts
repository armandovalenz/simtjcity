// ConversionSettings (geospatial-persistence gap X-06, DC-25): the
// `conversion-settings.json` document recorded verbatim for one network
// revision (10.1). It states exactly how the network was built — projection,
// buffer, highway filter, netconvert options and version, and how each base
// transit route got its headway — so a network can be rebuilt and a trajectory
// replayed with the projection that produced it.
//
// `vehiclePermittedClass` is fixed to `passenger`: the class whose permissions
// decide `allowsVehicles` on an edge. `transitRouteTypes` holds the OSM
// `route=*` values read; the MVP reads `bus` only. `defaultHeadwayMinutes` is an
// assumption, not an observation, and `transitRouteHeadwaySources` says per route
// whether its headway came from the OSM `interval` tag or from that default
// (10.10). `excludedTransitRoutes` names OSM relations dropped, with the reason
// (10.11). Both lists are written sorted; the order is a producer property, not
// a contract rule.

import { z } from 'zod';
import {
  boundedArray,
  boundedInt,
  boundedNumber,
  boundedPositiveNumber,
  boundedSafeInt,
  boundedString,
} from '../primitives/bounded.js';
import {
  CATALOG_BASE_ROUTE_ID_PATTERN,
  CATALOG_ROUTE_ID_PATTERN,
  TRANSIT_CATALOG_VERSION_PATTERN,
  TRANSIT_STOP_CATALOG_VERSION_PATTERN,
} from '../constants/transit-catalog.js';
import { SEMVER_PATTERN, schemaVersionField } from '../primitives/schema-version.js';

/**
 * `CATALOG_DEFAULT` (1.1.0, DC-48): the route came from the citywide transit catalog, which has
 * no headway, so `defaultHeadwayMinutes` applies. It is an assumption, like `DEFAULT`.
 */
export const HEADWAY_SOURCES = ['OSM_INTERVAL', 'DEFAULT', 'CATALOG_DEFAULT'] as const;

export const HeadwaySourceSchema = z.enum(HEADWAY_SOURCES);

export const EXCLUDED_TRANSIT_ROUTE_REASONS = [
  'TOO_FEW_MAPPED_STOPS',
  'TOO_MANY_MAPPED_STOPS',
] as const;

export const ExcludedTransitRouteReasonSchema = z.enum(EXCLUDED_TRANSIT_ROUTE_REASONS);

/**
 * Why a catalog route was not injected into the network (1.1.0, DC-48). Kept apart from
 * `EXCLUDED_TRANSIT_ROUTE_REASONS` so each exclusion list has one key type and one reason set.
 */
export const CATALOG_EXCLUDED_ROUTE_REASONS = [
  'CATALOG_ROUTE_UNROUTABLE',
  'CATALOG_ROUTE_TOO_FEW_STOPS',
  'CATALOG_ROUTE_TOO_MANY_STOPS',
  'CATALOG_STOP_UNSNAPPABLE',
] as const;
export const CatalogExcludedRouteReasonSchema = z.enum(CATALOG_EXCLUDED_ROUTE_REASONS);
export const TRANSIT_ROUTE_TYPES = ['bus'] as const;

/** `routeId` of a base transit route: `osm-route-<relationId>`. */
export const OSM_ROUTE_ID_PATTERN = /^osm-route-[0-9]{1,18}$/;

const NetconvertOptionSchema = z.strictObject({
  name: boundedString('MAX_NAME_LENGTH', { min: 1 }),
  value: boundedString('MAX_PROJECTION_LENGTH'),
});

/**
 * `routeId` of a base transit route: `osm-route-<relationId>` or, for a route injected from the
 * transit catalog, `catalog-route-<catalogRouteId>` (1.1.0, DC-48).
 */
export const BASE_ROUTE_ID_PATTERN = new RegExp(
  `^(${OSM_ROUTE_ID_PATTERN.source.slice(1, -1)}|${CATALOG_BASE_ROUTE_ID_PATTERN.source.slice(1, -1)})$`,
);
const TransitRouteHeadwaySourceSchema = z.strictObject({
  routeId: boundedString('MAX_SUMO_ID_LENGTH', { min: 1, pattern: BASE_ROUTE_ID_PATTERN }),
  source: HeadwaySourceSchema,
});

const ExcludedTransitRouteSchema = z.strictObject({
  osmRelationId: boundedSafeInt(0),
  reason: ExcludedTransitRouteReasonSchema,
});

const ExcludedCatalogRouteSchema = z.strictObject({
  catalogRouteId: boundedString('MAX_CATALOG_ROUTE_ID_LENGTH', {
    min: 1,
    pattern: CATALOG_ROUTE_ID_PATTERN,
  }),
  reason: CatalogExcludedRouteReasonSchema,
});
/**
 * Provenance of the citywide transit catalog injected into this network (1.1.0, DC-48): which
 * route catalog and stop catalog were used, and the stop spacing. Present exactly when the
 * preparation injected catalog routes; the producer decides, the contract does not couple it.
 */
const TransitCatalogProvenanceSchema = z.strictObject({
  catalogVersion: boundedString('MAX_VERSION_STRING_LENGTH', {
    min: 1,
    pattern: TRANSIT_CATALOG_VERSION_PATTERN,
  }),
  stopCatalogVersion: boundedString('MAX_VERSION_STRING_LENGTH', {
    min: 1,
    pattern: TRANSIT_STOP_CATALOG_VERSION_PATTERN,
  }),
  spacingMeters: boundedInt('MIN_STOP_SPACING_METERS', 'MAX_STOP_SPACING_METERS'),
});
/**
 * Network quality gates of settings 1.3.0 (DC-42). Each threshold is optional: an absent field
 * means that gate is off. `maxDeadEndShare`, `minNameCoverage` and `maxServiceEdgeShare` are
 * shares in [0, 1]; `maxExtentToBoxDiagonalRatio` is the network bbox diagonal over the buffered
 * box diagonal; `maxVehicleComponents` is the allowed count of vehicle weak components.
 */
const QualityGatesSchema = z.strictObject({
  maxVehicleComponents: boundedInt(1, 'MAX_QUALITY_COMPONENTS').optional(),
  maxDeadEndShare: boundedNumber(0, 'MAX_EDGE_SHARE').optional(),
  minNameCoverage: boundedNumber(0, 'MAX_EDGE_SHARE').optional(),
  maxServiceEdgeShare: boundedNumber(0, 'MAX_EDGE_SHARE').optional(),
  maxExtentToBoxDiagonalRatio: boundedPositiveNumber('MAX_QUALITY_RATIO').optional(),
});
/**
 * Extract rules of settings 1.3.0 (DC-42). `clipWaysToBufferPlusNodes`: keep, of each way, only
 * the nodes inside the buffer plus one node on each side. `excludedServiceValues`: `highway=service`
 * ways with one of these `service=*` values are not extracted. `roadGapBoundMeters`: a roads.geojson
 * edge polyline is extended to its junction when the gap is at most this many metres; absent means
 * the SUMO shape is drawn as is.
 */
const ExtractRulesSchema = z.strictObject({
  clipWaysToBufferPlusNodes: z.boolean(),
  excludedServiceValues: boundedArray(
    boundedString('MAX_SUMO_ID_LENGTH', { min: 1 }),
    'MAX_ARTIFACTS',
  ),
  roadGapBoundMeters: boundedNumber(0, 'MAX_ROAD_GAP_METERS').optional(),
});
export const ConversionSettingsSchema = z.strictObject({
  schemaVersion: schemaVersionField('ConversionSettings'),
  /** The producer's own settings version (`MAJOR.MINOR.PATCH`), not the contract version. */
  settingsVersion: boundedString('MAX_VERSION_STRING_LENGTH', {
    min: 1,
    pattern: SEMVER_PATTERN,
  }),
  projection: boundedString('MAX_PROJECTION_LENGTH', { min: 1 }),
  bufferMeters: boundedInt(0, 'MAX_BUFFER_METERS'),
  highwayTypes: boundedArray(boundedString('MAX_SUMO_ID_LENGTH', { min: 1 }), 'MAX_ARTIFACTS'),
  includeTransit: z.boolean(),
  /** Share of edges that may be unreachable, in [0, 1]; the MVP gate is 0 (9.3). */
  maxUnreachableEdgeShare: boundedNumber(0, 'MAX_EDGE_SHARE'),
  vehiclePermittedClass: z.literal('passenger'),
  netconvertVersion: boundedString('MAX_VERSION_STRING_LENGTH', { min: 1 }),
  netconvertOptions: boundedArray(NetconvertOptionSchema, 'MAX_NETCONVERT_OPTIONS'),
  transitRouteTypes: boundedArray(z.enum(TRANSIT_ROUTE_TYPES), 'MAX_TRANSIT_ROUTE_TYPES'),
  defaultHeadwayMinutes: boundedInt(1, 'MAX_HEADWAY_MINUTES'),
  transitRouteHeadwaySources: boundedArray(
    TransitRouteHeadwaySourceSchema,
    'MAX_INDEX_TRANSIT_ROUTES',
  ),
  excludedTransitRoutes: boundedArray(ExcludedTransitRouteSchema, 'MAX_INDEX_TRANSIT_ROUTES'),
  /** Optional (1.1.0, DC-48): catalog routes dropped at preparation; absent on older revisions. */
  excludedCatalogRoutes: boundedArray(
    ExcludedCatalogRouteSchema,
    'MAX_INDEX_TRANSIT_ROUTES',
  ).optional(),
  /** Optional (1.1.0, DC-48): present when catalog routes were injected as base routes. */
  transitCatalog: TransitCatalogProvenanceSchema.optional(),
  /** Optional (DC-42): absent on revisions built before settings 1.3.0. */
  qualityGates: QualityGatesSchema.optional(),
  /** Optional (DC-42): absent on revisions built before settings 1.3.0. */
  extractRules: ExtractRulesSchema.optional(),
});

export type ConversionSettings = z.infer<typeof ConversionSettingsSchema>;
