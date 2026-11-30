// Patch set operation schemas (Requirements 7, 8; design "Scenario, patch set,
// version", RF-03). The seven operation shapes a patch set and a planning
// candidate carry, as a discriminated union on `type`:
//
// - `REVERSE_DIRECTION` (7.1): invert the traffic direction of `edgeId`.
// - `SET_EDGE_DIRECTION` (7.2): set `edgeId` to ONE_WAY_FORWARD, ONE_WAY_REVERSE
//   or TWO_WAY, relative to the digitized direction in the base revision.
// - `SET_SIGNAL_PHASE` (7.3): set the duration of one signal phase of a junction.
// - `UPSERT_TRANSIT_ROUTE` (8.1): create or replace a bus route.
// - `REMOVE_TRANSIT_ROUTE` (8.5): remove a transit route.
// - `ADD_TRAFFIC_SIGNAL` (DC-54): add a traffic signal at a junction that has none
//   in the base network revision; it takes SUMO's default tlLogic program.
// - `REMOVE_TRAFFIC_SIGNAL` (DC-54): remove the traffic signal of a junction.
//
// `expectedEdgeRevision` (7.4, where present) is a `sha256:<64 hex>` checksum.
// Signal phase duration (7.3, 7.5) and headway (8.4) use the named bounds. The
// union discriminates on `type`, so the JSON Schema generator emits
// `discriminator: { propertyName: "type" }` and the Python R-02 guard applies.

import { z } from 'zod';
import { boundedArray, boundedInt, boundedString } from '../primitives/bounded.js';
import { Sha256ChecksumSchema } from '../primitives/checksum.js';
import { ID_SCHEMAS, SumoIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';

/** The seven operation discriminator values (4.7, DC-54). */
export const OPERATION_TYPES = [
  'REVERSE_DIRECTION',
  'SET_EDGE_DIRECTION',
  'SET_SIGNAL_PHASE',
  'UPSERT_TRANSIT_ROUTE',
  'REMOVE_TRANSIT_ROUTE',
  'ADD_TRAFFIC_SIGNAL',
  'REMOVE_TRAFFIC_SIGNAL',
] as const;

export type OperationType = (typeof OPERATION_TYPES)[number];

/** The direction an edge is set to, relative to its digitized direction (7.2). */
export const EDGE_DIRECTIONS = ['ONE_WAY_FORWARD', 'ONE_WAY_REVERSE', 'TWO_WAY'] as const;

export type EdgeDirection = (typeof EDGE_DIRECTIONS)[number];

export const EdgeDirectionSchema = z.enum(EDGE_DIRECTIONS);

/** The transit mode of a route (8.1); only BUS in MVP. */
export const TRANSIT_MODES = ['BUS'] as const;

export type TransitMode = (typeof TRANSIT_MODES)[number];

export const TransitModeSchema = z.enum(TRANSIT_MODES);

/** The `opId` of an operation: an `op-` prefixed ID (19.1). */
const OpIdSchema = ID_SCHEMAS.op;

/**
 * `REVERSE_DIRECTION` (7.1): invert the traffic direction of `edgeId`. The
 * optional `expectedEdgeRevision` is a `sha256:<64 hex>` checksum (7.4).
 */
export const ReverseDirectionSchema = z.strictObject({
  opId: OpIdSchema,
  type: z.literal('REVERSE_DIRECTION'),
  edgeId: SumoIdSchema,
  expectedEdgeRevision: Sha256ChecksumSchema.optional(),
});

export type ReverseDirectionOperation = z.infer<typeof ReverseDirectionSchema>;

/**
 * `SET_EDGE_DIRECTION` (7.2): set `edgeId` to one of the three directions,
 * relative to its digitized direction in the base network revision.
 */
export const SetEdgeDirectionSchema = z.strictObject({
  opId: OpIdSchema,
  type: z.literal('SET_EDGE_DIRECTION'),
  edgeId: SumoIdSchema,
  direction: EdgeDirectionSchema,
  expectedEdgeRevision: Sha256ChecksumSchema.optional(),
});

export type SetEdgeDirectionOperation = z.infer<typeof SetEdgeDirectionSchema>;

/**
 * `SET_SIGNAL_PHASE` (7.3): set the duration of phase `phaseId` of junction
 * `junctionId`. `durationSeconds` is an integer in
 * [MIN_SIGNAL_PHASE_SECONDS, MAX_SIGNAL_PHASE_SECONDS] = [1, 300] (7.3, 7.5).
 */
export const SetSignalPhaseSchema = z.strictObject({
  opId: OpIdSchema,
  type: z.literal('SET_SIGNAL_PHASE'),
  junctionId: SumoIdSchema,
  phaseId: SumoIdSchema,
  durationSeconds: boundedInt('MIN_SIGNAL_PHASE_SECONDS', 'MAX_SIGNAL_PHASE_SECONDS'),
});

export type SetSignalPhaseOperation = z.infer<typeof SetSignalPhaseSchema>;

/**
 * `UPSERT_TRANSIT_ROUTE` (8.1, 8.2, 8.4): create or replace a bus route. `mode`
 * is fixed to BUS. `stopIds` holds 2 to MAX_STOPS_PER_ROUTE stop IDs in travel
 * order, which RF-03 requires to be unique (8.3). `headwayMinutes` is an integer
 * in [1, MAX_HEADWAY_MINUTES] = [1, 120] (8.4). `name` is optional.
 */
const UpsertTransitRouteBaseSchema = z.strictObject({
  opId: OpIdSchema,
  type: z.literal('UPSERT_TRANSIT_ROUTE'),
  routeId: SumoIdSchema,
  name: boundedString('MAX_NAME_LENGTH', { min: 1 }).optional(),
  mode: TransitModeSchema,
  stopIds: boundedArray(SumoIdSchema, 'MAX_STOPS_PER_ROUTE', 2),
  headwayMinutes: boundedInt(1, 'MAX_HEADWAY_MINUTES'),
});

/**
 * RF-03 (8.3): `stopIds` holds unique IDs. Reports a DUPLICATE issue at
 * `/stopIds/{k}` of each stop that repeats an earlier one.
 */
export const UpsertTransitRouteSchema = UpsertTransitRouteBaseSchema.superRefine((value, ctx) => {
  const seen = new Set<string>();
  value.stopIds.forEach((stopId, index) => {
    if (seen.has(stopId)) {
      addRefinementIssue(
        ctx,
        ['stopIds', index],
        { fieldCode: 'DUPLICATE' },
        'This stop duplicates an earlier stop on the route.',
      );
    } else {
      seen.add(stopId);
    }
  });
});

export type UpsertTransitRouteOperation = z.infer<typeof UpsertTransitRouteSchema>;

/** `REMOVE_TRANSIT_ROUTE` (8.5): remove transit route `routeId`. */
export const RemoveTransitRouteSchema = z.strictObject({
  opId: OpIdSchema,
  type: z.literal('REMOVE_TRANSIT_ROUTE'),
  routeId: SumoIdSchema,
});

export type RemoveTransitRouteOperation = z.infer<typeof RemoveTransitRouteSchema>;

/**
 * `ADD_TRAFFIC_SIGNAL` (DC-54): add a traffic signal at junction `junctionId`,
 * using SUMO's default tlLogic program for that junction. Phase durations are
 * edited afterward with `SET_SIGNAL_PHASE`. That the junction has no signal in
 * the base network revision is checked by scenario-engine, not by this schema.
 */
export const AddTrafficSignalSchema = z.strictObject({
  opId: OpIdSchema,
  type: z.literal('ADD_TRAFFIC_SIGNAL'),
  junctionId: SumoIdSchema,
});
export type AddTrafficSignalOperation = z.infer<typeof AddTrafficSignalSchema>;
/**
 * `REMOVE_TRAFFIC_SIGNAL` (DC-54): remove the traffic signal (the tlLogic) of
 * junction `junctionId`. A `SET_SIGNAL_PHASE` operation for the same junction is
 * then invalid; scenario-engine rejects it.
 */
export const RemoveTrafficSignalSchema = z.strictObject({
  opId: OpIdSchema,
  type: z.literal('REMOVE_TRAFFIC_SIGNAL'),
  junctionId: SumoIdSchema,
});
export type RemoveTrafficSignalOperation = z.infer<typeof RemoveTrafficSignalSchema>;
/**
 * The operation union (4.7), discriminated on `type`. An unknown `type` fails the
 * discriminator and the adapter reports INVALID_ENUM at `<element>/type`, naming
 * the operation index. The generator emits `discriminator: { propertyName }`.
 */
export const OperationSchema = z.discriminatedUnion('type', [
  ReverseDirectionSchema,
  SetEdgeDirectionSchema,
  SetSignalPhaseSchema,
  UpsertTransitRouteSchema,
  RemoveTransitRouteSchema,
  AddTrafficSignalSchema,
  RemoveTrafficSignalSchema,
]);

export type Operation = z.infer<typeof OperationSchema>;
