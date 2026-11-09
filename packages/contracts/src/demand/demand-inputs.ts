// Demand input contracts (Requirements 24.1, 24.14–24.22, 24.29–24.31; design
// "Zones and demand (Requirement 24)", RF-19, RF-20, RF-21, RF-23, DC-9, the
// OD_BUS_NOT_ALLOWED field-code rule). These are the shapes the OD table editor,
// the demand inputs API and the Python Demand_Builder share (D-14).
//
// Contracts:
// - `TrafficInput` (24.14): a Gateway_Edge marked SOURCE/SINK/BOTH, linked to a
//   zone.
// - `OdCell` (24.15): one OD_Matrix entry. `vehicleClass` uses VEHICLE_CLASSES,
//   which has no `bus`; a `bus` cell fails the enum and the adapter maps it to
//   OD_BUS_NOT_ALLOWED at `/odMatrix/{k}/vehicleClass` (24.18, FIELD_CODE_RULES).
// - `OdMatrix` (24.16): a standalone array of 0..MAX_OD_CELLS OdCells (RF-19).
// - `TimeProfile` (24.19): the simulation window and its slice split (RF-21).
// - `CreateDemandBuildRequest` (24.20): the demand draft the editor sends. It
//   holds only the draft fields; `projectId`, `networkRevisionId`,
//   `demandRevisionId`, `status`, `synthetic` and `vTypes` are set by the server
//   and are rejected here as undeclared properties (RF-19 nested, RF-20).
// - `DemandRequest` (24.22, DC-9): the Demand_Builder input. It is stored as
//   `inputs.json`, so it carries `schemaVersion`; it adds `projectId`,
//   `networkRevisionId` and an optional `correlationId` to the draft fields.
// - `DemandSwitch` (24.29): the record of a demand-revision switch (RF-23).
// - `DemandSwitchRequest` (24.31): the switch request body.
//
// Refinements:
// - RF-19 (24.17): unique OD_Key (originZoneId, destinationZoneId, vehicleClass)
//   across an OdMatrix. Reported at the second occurrence: `/{k}` for a
//   standalone OdMatrix, `/odMatrix/{k}` when nested in a request.
// - RF-20 (24.21): unique `trafficInputs[].edgeId`, reported at `/trafficInputs/{k}`.
// - RF-21 (24.19): `endSeconds > startSeconds`, reported at `/timeWindow/endSeconds`.
// - RF-23 (24.30): `fromDemandRevisionId !== toDemandRevisionId`, reported at
//   `/toDemandRevisionId` with field code DEMAND_REVISION_UNCHANGED.

import { z } from 'zod';
import { BOUNDS } from '../constants/bounds.js';
import { boundedArray, boundedInt, boundedNumber } from '../primitives/bounded.js';
import { ID_SCHEMAS, SumoIdSchema, UuidSchema, VersionIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { VEHICLE_CLASSES } from './vehicle-class.js';

/** The flow direction a Traffic_Input marks on a Gateway_Edge (24.14). */
export const TRAFFIC_INPUT_DIRECTIONS = ['SOURCE', 'SINK', 'BOTH'] as const;

export type TrafficInputDirection = (typeof TRAFFIC_INPUT_DIRECTIONS)[number];

export const TrafficInputDirectionSchema = z.enum(TRAFFIC_INPUT_DIRECTIONS);

/**
 * A Traffic_Input (24.14): a Gateway_Edge marked SOURCE, SINK or BOTH and linked
 * to one zone. `edgeId` and `zoneId` are SUMO-native IDs (19.4). Uniqueness of
 * `edgeId` across a request is RF-20, applied by the request schemas.
 */
export const TrafficInputSchema = z.strictObject({
  edgeId: SumoIdSchema,
  zoneId: SumoIdSchema,
  direction: TrafficInputDirectionSchema,
});

export type TrafficInput = z.infer<typeof TrafficInputSchema>;

/** The `VehicleClass` enum (24.2). `bus` is deliberately absent (24.18, 24.55). */
export const VehicleClassSchema = z.enum(VEHICLE_CLASSES);

/**
 * An OD_Cell (24.15): a flow of `vehiclesPerHour` vehicles of one Vehicle_Class
 * from `originZoneId` to `destinationZoneId`. A `vehicleClass` of `bus` fails the
 * enum; `errors/adapter.ts` then maps it to OD_BUS_NOT_ALLOWED at
 * `…/vehicleClass` (24.18). Zone IDs are SUMO-native.
 */
export const OdCellSchema = z.strictObject({
  originZoneId: SumoIdSchema,
  destinationZoneId: SumoIdSchema,
  vehicleClass: VehicleClassSchema,
  vehiclesPerHour: boundedInt(0, 'MAX_VEHICLES_PER_HOUR_PER_CELL'),
});

export type OdCell = z.infer<typeof OdCellSchema>;

/** The OD_Key (originZoneId, destinationZoneId, vehicleClass) of an OdCell, joined into a key. */
function odKey(cell: {
  readonly originZoneId: string;
  readonly destinationZoneId: string;
  readonly vehicleClass: string;
}): string {
  // U+0000 cannot appear in a SUMO ID or a Vehicle_Class, so the join is unambiguous.
  return `${cell.originZoneId}\u0000${cell.destinationZoneId}\u0000${cell.vehicleClass}`;
}

/**
 * RF-19 (24.17): reports a DUPLICATE issue at the second OdCell of each repeated
 * OD_Key. `prefix` is the path of the matrix array: `[]` for a standalone
 * OdMatrix (so the pointer is `/{k}`), `['odMatrix']` when nested in a request
 * (so the pointer is `/odMatrix/{k}`).
 */
function refineUniqueOdKeys(
  cells: readonly {
    readonly originZoneId: string;
    readonly destinationZoneId: string;
    readonly vehicleClass: string;
  }[],
  ctx: z.RefinementCtx,
  prefix: readonly (string | number)[],
): void {
  const seen = new Set<string>();
  cells.forEach((cell, index) => {
    const key = odKey(cell);
    if (seen.has(key)) {
      addRefinementIssue(
        ctx,
        [...prefix, index],
        { fieldCode: 'DUPLICATE' },
        'This OD cell duplicates an earlier origin, destination and vehicle class.',
      );
    } else {
      seen.add(key);
    }
  });
}

const OdMatrixBaseSchema = boundedArray(OdCellSchema, 'MAX_OD_CELLS');

/**
 * An OD_Matrix (24.16): 0 to MAX_OD_CELLS OdCells, with pairwise-distinct OD_Keys
 * (RF-19). As a standalone contract its refinement reports at `/{k}`.
 */
export const OdMatrixSchema = OdMatrixBaseSchema.superRefine((value, ctx) => {
  refineUniqueOdKeys(value, ctx, []);
});

export type OdMatrix = z.infer<typeof OdMatrixSchema>;

/**
 * A Time_Profile (24.19): the simulation window `timeWindow` and its split into
 * slices. `startSeconds` has a type floor of 0; `endSeconds` and `sliceSeconds`
 * have a type floor of 1. `endSeconds > startSeconds` is RF-21. `sliceShares`
 * holds 1 to MAX_TIME_SLICES shares, each in [0, MAX_SLICE_SHARE] = [0, 1].
 */
export const TimeWindowSchema = z.strictObject({
  startSeconds: boundedInt(0, 'MAX_SIM_TIME_SECONDS'),
  endSeconds: boundedInt(1, 'MAX_SIM_TIME_SECONDS'),
});

export type TimeWindow = z.infer<typeof TimeWindowSchema>;

const TimeProfileBaseSchema = z.strictObject({
  timeWindow: TimeWindowSchema,
  sliceSeconds: boundedInt(1, 'MAX_SIM_TIME_SECONDS'),
  sliceShares: boundedArray(boundedNumber(0, 'MAX_SLICE_SHARE'), 'MAX_TIME_SLICES', 1),
});

/**
 * RF-21 predicate: the window end is not after its start, checked only when both
 * seconds are within the window's own numeric bounds. When a second value is
 * itself out of range the base `boundedInt` already reports it, so the
 * refinement stays silent and the only defect is the base one (R-01).
 */
function windowOrderViolated(timeWindow: { startSeconds: number; endSeconds: number }): boolean {
  const { startSeconds, endSeconds } = timeWindow;
  const inRange = (n: number): boolean =>
    Number.isInteger(n) && n >= 0 && n <= BOUNDS.MAX_SIM_TIME_SECONDS;
  if (!inRange(startSeconds) || !inRange(endSeconds)) return false;
  return endSeconds <= startSeconds;
}

/** A Time_Profile (24.19), RF-21: `endSeconds` must be greater than `startSeconds`. */
export const TimeProfileSchema = TimeProfileBaseSchema.superRefine((value, ctx) => {
  if (windowOrderViolated(value.timeWindow)) {
    addRefinementIssue(
      ctx,
      ['timeWindow', 'endSeconds'],
      { fieldCode: 'OUT_OF_RANGE' },
      'The window end must be after its start.',
    );
  }
});

export type TimeProfile = z.infer<typeof TimeProfileSchema>;

/** The demand-draft fields shared by `CreateDemandBuildRequest` and `DemandRequest` (24.20). */
const DEMAND_DRAFT_SHAPE = {
  zoneSetRevisionId: ID_SCHEMAS.zones,
  trafficInputs: boundedArray(TrafficInputSchema, 'MAX_TRAFFIC_INPUTS'),
  odMatrix: OdMatrixBaseSchema,
  timeProfile: TimeProfileBaseSchema.optional(),
  seed: boundedInt(0, 'MAX_SEED'),
} as const;

/**
 * Applies RF-19 (nested, at `/odMatrix/{k}`), RF-20 (unique `trafficInputs`
 * edgeId at `/trafficInputs/{k}`) and RF-21 (at `/timeProfile/timeWindow/...`)
 * to a demand-draft value. Shared by the request and the stored request.
 */
function refineDemandDraft(
  value: {
    readonly trafficInputs: readonly { readonly edgeId: string }[];
    readonly odMatrix: readonly {
      readonly originZoneId: string;
      readonly destinationZoneId: string;
      readonly vehicleClass: string;
    }[];
    readonly timeProfile?:
      | { readonly timeWindow: { startSeconds: number; endSeconds: number } }
      | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  // RF-20: unique trafficInputs[].edgeId.
  const seenEdges = new Set<string>();
  value.trafficInputs.forEach((input, index) => {
    if (seenEdges.has(input.edgeId)) {
      addRefinementIssue(
        ctx,
        ['trafficInputs', index],
        { fieldCode: 'DUPLICATE' },
        'This traffic input duplicates the road segment of an earlier entry.',
      );
    } else {
      seenEdges.add(input.edgeId);
    }
  });
  // RF-19 nested: unique OD_Keys in odMatrix.
  refineUniqueOdKeys(value.odMatrix, ctx, ['odMatrix']);
  // RF-21: endSeconds > startSeconds, when a timeProfile is present.
  if (value.timeProfile !== undefined && windowOrderViolated(value.timeProfile.timeWindow)) {
    addRefinementIssue(
      ctx,
      ['timeProfile', 'timeWindow', 'endSeconds'],
      { fieldCode: 'OUT_OF_RANGE' },
      'The window end must be after its start.',
    );
  }
}

const CreateDemandBuildRequestBaseSchema = z.strictObject(DEMAND_DRAFT_SHAPE);

/**
 * The Demand_Inputs_Request (24.20): the body of
 * `POST /projects/{projectId}/demand-builds`, equal to the Demand_Draft. It is
 * strict, so `projectId`, `networkRevisionId`, `demandRevisionId`, `status`,
 * `synthetic` and `vTypes` — which the server sets — are rejected as undeclared
 * properties. RF-19, RF-20 and RF-21 run over the draft.
 */
export const CreateDemandBuildRequestSchema = CreateDemandBuildRequestBaseSchema.superRefine(
  refineDemandDraft,
);

export type CreateDemandBuildRequest = z.infer<typeof CreateDemandBuildRequestSchema>;

const DemandRequestBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('DemandRequest'),
  ...DEMAND_DRAFT_SHAPE,
  projectId: ID_SCHEMAS.prj,
  networkRevisionId: ID_SCHEMAS.net,
  correlationId: UuidSchema.optional(),
});

/**
 * The Demand_Request (24.22, DC-9): the Demand_Builder input, stored as
 * `inputs.json`, so it carries `schemaVersion`. It is the draft plus the
 * server-set `projectId`, `networkRevisionId` and an optional `correlationId`.
 * RF-19, RF-20 and RF-21 run over the draft fields.
 */
export const DemandRequestSchema = DemandRequestBaseSchema.superRefine(refineDemandDraft);

export type DemandRequest = z.infer<typeof DemandRequestSchema>;

const DemandOdInputsBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('DemandOdInputs'),
  trafficInputs: DEMAND_DRAFT_SHAPE.trafficInputs,
  odMatrix: DEMAND_DRAFT_SHAPE.odMatrix,
  // Required, unlike the draft: `od-inputs.json` records the *applied* Time_Profile,
  // so a reader never has to know the builder's default (synthetic-demand design,
  // "Input_Fingerprint and odInputs").
  timeProfile: TimeProfileBaseSchema,
});

/**
 * The `od-inputs.json` artifact of a demand revision (data-contracts gap X-01;
 * the `odInputs` role of `DemandRevisionManifest`): exactly the OD content the
 * trips were drawn from — Traffic_Inputs, OD_Matrix and the applied Time_Profile —
 * and no identifiers or seed (those live in the manifest). It is a stored
 * document, so it carries `schemaVersion`. RF-20, RF-19 (nested) and RF-21 run
 * with the same paths as for a `DemandRequest`.
 */
export const DemandOdInputsSchema = DemandOdInputsBaseSchema.superRefine(refineDemandDraft);

export type DemandOdInputs = z.infer<typeof DemandOdInputsSchema>;

const DemandSwitchBaseSchema = z.strictObject({
  fromDemandRevisionId: ID_SCHEMAS.demand,
  toDemandRevisionId: ID_SCHEMAS.demand,
  selectedBy: UuidSchema,
  selectedAt: UtcTimestampSchema,
});

/**
 * A Demand_Switch (24.29): the record that a scenario version replaced its
 * parent's demand revision. RF-23: `fromDemandRevisionId` must differ from
 * `toDemandRevisionId`, reported at `/toDemandRevisionId` with field code
 * DEMAND_REVISION_UNCHANGED (24.30).
 */
export const DemandSwitchSchema = DemandSwitchBaseSchema.superRefine((value, ctx) => {
  if (value.fromDemandRevisionId === value.toDemandRevisionId) {
    addRefinementIssue(
      ctx,
      ['toDemandRevisionId'],
      { fieldCode: 'DEMAND_REVISION_UNCHANGED' },
      'The demand revision is unchanged.',
    );
  }
});

export type DemandSwitch = z.infer<typeof DemandSwitchSchema>;

/** A Demand_Switch_Request (24.31): exactly `expectedHeadVersionId` and `demandRevisionId`. */
export const DemandSwitchRequestSchema = z.strictObject({
  expectedHeadVersionId: VersionIdSchema,
  demandRevisionId: ID_SCHEMAS.demand,
});

export type DemandSwitchRequest = z.infer<typeof DemandSwitchRequestSchema>;
