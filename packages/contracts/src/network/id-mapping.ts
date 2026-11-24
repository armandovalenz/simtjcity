// IdMapping (geospatial-persistence gap X-06, DC-25): the `id-mapping.json`
// document that maps every SUMO edge, junction and transit stop of one network
// revision back to the OSM ways and nodes it came from (3.7, DC-11). Without it
// a saved operation cannot be reapplied to a rebuilt network.
//
// Provenance is a discriminated union on `provenance`:
// - `INHERITED`: netconvert kept the OSM identity, so at least one OSM id is
//   listed (`osmWayIds` for an edge, `osmNodeIds` for a junction);
// - `GENERATED`: netconvert invented the id (a split, a cluster, a ramp), so a
//   `reason` is required and the OSM id list may be empty.
//
// IDs are scoped to `networkRevisionId` (glossary). The generator emits
// `discriminator: { propertyName: "provenance" }`.

import { z } from 'zod';
import {
  CATALOG_STOP_ID_PATTERN,
  TRANSIT_STOP_CATALOG_VERSION_PATTERN,
} from '../constants/transit-catalog.js';
import { boundedArray, boundedSafeInt, boundedString } from '../primitives/bounded.js';
import { ID_SCHEMAS, SumoIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';

export const GENERATED_ID_REASONS = [
  'JOINED_CLUSTER',
  'EDGE_SPLIT',
  'RAMP_GUESS',
  'TLS_JOIN',
  'OTHER_NETCONVERT',
] as const;

export type GeneratedIdReason = (typeof GENERATED_ID_REASONS)[number];

export const GeneratedIdReasonSchema = z.enum(GENERATED_ID_REASONS);

/** A non-negative OSM element id. */
const OsmIdSchema = boundedSafeInt(0);

const OsmIdListSchema = boundedArray(OsmIdSchema, 'MAX_OSM_IDS_PER_FEATURE');
const NonEmptyOsmIdListSchema = boundedArray(OsmIdSchema, 'MAX_OSM_IDS_PER_FEATURE', 1);

const MappedEdgeSchema = z.discriminatedUnion('provenance', [
  z.strictObject({
    edgeId: SumoIdSchema,
    provenance: z.literal('INHERITED'),
    osmWayIds: NonEmptyOsmIdListSchema,
  }),
  z.strictObject({
    edgeId: SumoIdSchema,
    provenance: z.literal('GENERATED'),
    reason: GeneratedIdReasonSchema,
    osmWayIds: OsmIdListSchema,
  }),
]);

const MappedJunctionSchema = z.discriminatedUnion('provenance', [
  z.strictObject({
    junctionId: SumoIdSchema,
    provenance: z.literal('INHERITED'),
    osmNodeIds: NonEmptyOsmIdListSchema,
  }),
  z.strictObject({
    junctionId: SumoIdSchema,
    provenance: z.literal('GENERATED'),
    reason: GeneratedIdReasonSchema,
    osmNodeIds: OsmIdListSchema,
  }),
]);

export const OSM_REF_TYPES = ['node', 'way'] as const;

const OsmRefSchema = z.strictObject({
  type: z.enum(OSM_REF_TYPES),
  id: OsmIdSchema,
});

/**
 * A stop that comes from the transit stop catalog rather than from OSM (1.1.0, DC-48): the
 * catalog version and the catalog stop id, so the stop can be traced to its synthetic origin.
 */
const CatalogRefSchema = z.strictObject({
  stopCatalogVersion: boundedString('MAX_VERSION_STRING_LENGTH', {
    min: 1,
    pattern: TRANSIT_STOP_CATALOG_VERSION_PATTERN,
  }),
  stopId: boundedString('MAX_STOP_CATALOG_STOP_ID_LENGTH', {
    min: 1,
    pattern: CATALOG_STOP_ID_PATTERN,
  }),
});
const MappedStopSchema = z.strictObject({
  stopId: SumoIdSchema,
  osmRefs: boundedArray(OsmRefSchema, 'MAX_OSM_IDS_PER_FEATURE'),
  /** Optional (1.1.0, DC-48): set when the stop comes from the transit stop catalog. */
  catalogRef: CatalogRefSchema.optional(),
});

/** First schemaVersion at which an empty `osmRefs` needs a `catalogRef` (DC-48). */
const EMPTY_OSM_REFS_RULE_MINOR = 1;
/** The minor number of a `1.x.y` schemaVersion; `null` when it is not `1.x.y`. */
function minorOf(schemaVersion: string): number | null {
  const match = /^1\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.exec(schemaVersion);
  return match === null ? null : Number(match[1]);
}
/**
 * RF (DC-48): in a document at schemaVersion 1.1.0 or later, a stop with no OSM reference must
 * carry a `catalogRef`; an empty `osmRefs` with no origin at all is rejected. A 1.0.x document
 * is exempt, because 1.0.x writers emitted `osmRefs: []` for a stop whose id is not an OSM id,
 * and tightening that would make stored documents unreadable.
 */
export function checkIdMappingStops(
  schemaVersion: string,
  stops: readonly { readonly osmRefs: readonly unknown[]; readonly catalogRef?: unknown }[],
): { readonly path: (string | number)[] }[] {
  const minor = minorOf(schemaVersion);
  if (minor === null || minor < EMPTY_OSM_REFS_RULE_MINOR) return [];
  const issues: { path: (string | number)[] }[] = [];
  stops.forEach((stop, index) => {
    if (stop.osmRefs.length === 0 && stop.catalogRef === undefined) {
      issues.push({ path: ['transitStops', index, 'catalogRef'] });
    }
  });
  return issues;
}

export const IdMappingSchema = z
  .strictObject({
    schemaVersion: schemaVersionField('IdMapping'),
    networkRevisionId: ID_SCHEMAS.net,
    edges: boundedArray(MappedEdgeSchema, 'MAX_INDEX_EDGES'),
    junctions: boundedArray(MappedJunctionSchema, 'MAX_INDEX_JUNCTIONS'),
    transitStops: boundedArray(MappedStopSchema, 'MAX_INDEX_TRANSIT_STOPS'),
  })
  .superRefine((value, ctx) => {
    for (const issue of checkIdMappingStops(value.schemaVersion, value.transitStops)) {
      addRefinementIssue(
        ctx,
        issue.path,
        { fieldCode: 'REQUIRED' },
        'A stop with no OSM reference needs a catalogRef.',
      );
    }
  });

export type IdMapping = z.infer<typeof IdMappingSchema>;
