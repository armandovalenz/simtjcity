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
import { boundedArray, boundedSafeInt } from '../primitives/bounded.js';
import { ID_SCHEMAS, SumoIdSchema } from '../primitives/ids.js';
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

const MappedStopSchema = z.strictObject({
  stopId: SumoIdSchema,
  osmRefs: boundedArray(OsmRefSchema, 'MAX_OSM_IDS_PER_FEATURE'),
});

export const IdMappingSchema = z.strictObject({
  schemaVersion: schemaVersionField('IdMapping'),
  networkRevisionId: ID_SCHEMAS.net,
  edges: boundedArray(MappedEdgeSchema, 'MAX_INDEX_EDGES'),
  junctions: boundedArray(MappedJunctionSchema, 'MAX_INDEX_JUNCTIONS'),
  transitStops: boundedArray(MappedStopSchema, 'MAX_INDEX_TRANSIT_STOPS'),
});

export type IdMapping = z.infer<typeof IdMappingSchema>;
