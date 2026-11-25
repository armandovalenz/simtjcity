// Transit stop catalog (DC-48): a citywide, immutable, content-addressed set of SYNTHETIC
// stops placed every `spacingMeters` along the ORIGINAL hand-drawn WGS84 line of each route of
// one transit catalog version (DC-47). It is a separate catalog from the route catalog: the
// route catalog says where a route is drawn, the stop catalog says where this tool put stops
// on it. The source has no stop list, so every stop is an assumption and is labeled
// `SYNTHETIC_STOPS` (product.md truthfulness rule 1).
//
// Two documents:
// - `TransitStopCatalogManifest` (`manifest.json`): the version, the route catalog it was cut
//   from, the spacing, counts, a checksum per file, and the source attribution and license
//   status, so the license of the third-party drawn map travels with the stops.
// - `TransitStopCatalogStops` (`stops.geojson`): Point features, WGS84 `[longitude, latitude]`.
//
// Not enforced by the contract (the producer and reader check them): that a `stopId` embeds its
// own `routeId` and `sequence`, that `distanceAlongMeters` increases with `sequence` within a
// route, that exactly the first and last stop of a route are `terminal`, and that the manifest
// `counts` equal the features.
import { z } from 'zod';
import {
  CATALOG_ROUTE_ID_PATTERN,
  CATALOG_STOP_ID_PATTERN,
  TRANSIT_CATALOG_VERSION_PATTERN,
  TRANSIT_STOP_CATALOG_VERSION_PATTERN,
} from '../constants/transit-catalog.js';
import {
  boundedArray,
  boundedInt,
  boundedNumber,
  boundedSafeInt,
  boundedString,
} from '../primitives/bounded.js';
import { PositionSchema } from '../primitives/geo.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { Sha256ChecksumSchema } from '../primitives/checksum.js';
import { UtcTimestampSchema } from '../primitives/time.js';

/** The one placement method: stops are measured along the original drawn line. */
export const TRANSIT_STOP_METHODS = ['ALONG_ORIGINAL_LINE'] as const;
/** The label a UI shows beside catalog stops. */
export const SYNTHETIC_STOPS = 'SYNTHETIC_STOPS' as const;

/** Provenance of the drawn route map, as the transit catalog manifest records it (DC-47). */
const TransitStopCatalogSourceSchema = z.strictObject({
  name: boundedString('MAX_NAME_LENGTH', { min: 1 }),
  attribution: boundedString('MAX_TEXT_ITEM_LENGTH', { min: 1 }),
});
/**
 * License status of the inputs, the same three keys as `license` in the transit catalog
 * `manifest.json`: `drawnRoutes` (the publisher's statement), `osmDerived` and `redistribution`
 * (for example `NOT_CLEARED`). Free text: the status is recorded, never enforced here.
 */
const TransitStopCatalogLicenseSchema = z.strictObject({
  drawnRoutes: boundedString('MAX_TEXT_ITEM_LENGTH', { min: 1 }),
  osmDerived: boundedString('MAX_TEXT_ITEM_LENGTH', { min: 1 }),
  redistribution: boundedString('MAX_NAME_LENGTH', { min: 1 }),
});
const TransitStopCatalogFileSchema = z.strictObject({
  name: boundedString('MAX_NAME_LENGTH', { min: 1 }),
  checksum: Sha256ChecksumSchema,
  bytes: boundedInt(0, 'MAX_ARTIFACT_BYTES'),
});

export const TransitStopCatalogManifestSchema = z.strictObject({
  schemaVersion: schemaVersionField('TransitStopCatalogManifest'),
  stopCatalogVersion: boundedString('MAX_VERSION_STRING_LENGTH', {
    min: 1,
    pattern: TRANSIT_STOP_CATALOG_VERSION_PATTERN,
  }),
  /** The route catalog these stops were cut from (`transit-catalog-<12 hex>`). */
  routeCatalogVersion: boundedString('MAX_VERSION_STRING_LENGTH', {
    min: 1,
    pattern: TRANSIT_CATALOG_VERSION_PATTERN,
  }),
  spacingMeters: boundedInt('MIN_STOP_SPACING_METERS', 'MAX_STOP_SPACING_METERS'),
  method: z.enum(TRANSIT_STOP_METHODS),
  counts: z.strictObject({
    routes: boundedInt(0, 'MAX_STOP_CATALOG_ROUTES'),
    stops: boundedInt(0, 'MAX_STOP_CATALOG_STOPS'),
  }),
  files: boundedArray(TransitStopCatalogFileSchema, 'MAX_ARTIFACTS'),
  dataLabel: z.literal(SYNTHETIC_STOPS),
  source: TransitStopCatalogSourceSchema,
  license: TransitStopCatalogLicenseSchema,
  createdAt: UtcTimestampSchema,
});
export type TransitStopCatalogManifest = z.infer<typeof TransitStopCatalogManifestSchema>;

const StopPointSchema = z.strictObject({
  type: z.literal('Point'),
  coordinates: PositionSchema,
});
const StopPropertiesSchema = z.strictObject({
  /** `cstop-<routeKey>-<nnn>`; SUMO-id-safe. */
  stopId: boundedString('MAX_STOP_CATALOG_STOP_ID_LENGTH', {
    min: 1,
    pattern: CATALOG_STOP_ID_PATTERN,
  }),
  /** The catalog route (`catalogRouteId`) this stop belongs to. */
  routeId: boundedString('MAX_CATALOG_ROUTE_ID_LENGTH', {
    min: 1,
    pattern: CATALOG_ROUTE_ID_PATTERN,
  }),
  sequence: boundedSafeInt(0),
  /** Metres along the original drawn line from its first position; never negative. */
  distanceAlongMeters: boundedNumber(0, 'MAX_CATALOG_LINE_METERS'),
  /** True for the first and last stop of a route. */
  terminal: z.boolean(),
});
export const TransitStopCatalogStopFeatureSchema = z.strictObject({
  type: z.literal('Feature'),
  geometry: StopPointSchema,
  properties: StopPropertiesSchema,
});
export type TransitStopCatalogStopFeature = z.infer<typeof TransitStopCatalogStopFeatureSchema>;

export const TransitStopCatalogStopsSchema = z.strictObject({
  type: z.literal('FeatureCollection'),
  schemaVersion: schemaVersionField('TransitStopCatalogStops'),
  stopCatalogVersion: boundedString('MAX_VERSION_STRING_LENGTH', {
    min: 1,
    pattern: TRANSIT_STOP_CATALOG_VERSION_PATTERN,
  }),
  dataLabel: z.literal(SYNTHETIC_STOPS),
  features: boundedArray(TransitStopCatalogStopFeatureSchema, 'MAX_STOP_CATALOG_STOPS'),
});
export type TransitStopCatalogStops = z.infer<typeof TransitStopCatalogStopsSchema>;
