// MQTT run events and telemetry samples (Requirements 1.1, 11.1–11.9; design
// "Run, results, events, trajectories", RF-09). A `RunEvent` is the ordered,
// bounded message the SUMO runner publishes over MQTT so the browser can drop
// stale messages and MQTT never carries bulk data. The union discriminates on
// `type` over the five members, each carrying the common envelope fields.
//
// Refinements (RF-09):
// - `run.stage`: `(fromStatus, toStatus)` must be an allowed run transition
//   (11.4). Reported at `/toStatus` with field code INVARIANT_VIOLATED.
// - `run.completed`: `resultManifestS3Key` is present exactly when `status` is
//   SUCCEEDED, and `failureCategory` exactly when `status` is FAILED (11.6).
//   Reported at `/resultManifestS3Key` and `/failureCategory`.
//
// `isNewerEvent(lastSequence, event)` (11.9) drops a stale event: it returns
// true only when `event.sequence` is greater than `lastSequence`, and true when
// `lastSequence` is null (no event seen yet).

import { z } from 'zod';
import {
  boundedArray,
  boundedInt,
  boundedSafeInt,
  boundedNumber,
  boundedNumberExclusiveMax,
  boundedString,
} from '../primitives/bounded.js';
import { ID_SCHEMAS, SumoIdSchema, UuidSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { PositionSchema } from '../primitives/geo.js';
import { isAllowedTransition } from './lifecycle.js';
import { FailureCategorySchema, RunStatusSchema } from './run.js';
import { VehicleTypeSchema } from './trajectory.js';

// ---------------------------------------------------------------------------
// TelemetrySample (11.7)
// ---------------------------------------------------------------------------

/**
 * One telemetry vehicle (11.7): a SUMO-native `vehicleId`, a `[lon, lat]`
 * position, a speed in [0, MAX_SPEED_MPS], a heading in [0, 360) and an optional
 * open `vehicleType` (the same `^[a-z][a-z0-9_]{0,31}$` pattern as
 * `TrajectoryChunk`, DC-45). `vehicleType` is optional so a message published by
 * a runner built before DC-45 still parses and the browser falls back to a
 * generic marker; the runner that emits it always sets it.
 */
export const TelemetryVehicleSchema = z.strictObject({
  vehicleId: SumoIdSchema,
  position: PositionSchema,
  speedMps: boundedNumber(0, 'MAX_SPEED_MPS'),
  headingDeg: boundedNumberExclusiveMax(0, 'MAX_HEADING_DEGREES'),
  vehicleType: VehicleTypeSchema.optional(),
});
export type TelemetryVehicle = z.infer<typeof TelemetryVehicleSchema>;
/**
 * A `TelemetrySample` (11.7, DC-45): the simulation time and at most
 * MAX_TELEMETRY_VEHICLES_PER_PART vehicles. One sample taken at a simulation
 * time may be split into `partCount` parts that share the event `sequence` and
 * `simTimeSeconds`; `part` is 1-based. RF-41: `part` <= `partCount`, reported at
 * `/part`. The per-part cap keeps a `run.telemetry` event inside
 * MAX_MQTT_PAYLOAD_BYTES (11.8); MAX_TELEMETRY_PARTS is a safety ceiling.
 */
const TelemetrySampleBaseSchema = z.strictObject({
  simTimeSeconds: boundedNumber(0, 'MAX_SIM_TIME_SECONDS'),
  part: boundedInt(1, 'MAX_TELEMETRY_PARTS'),
  partCount: boundedInt(1, 'MAX_TELEMETRY_PARTS'),
  vehicles: boundedArray(TelemetryVehicleSchema, 'MAX_TELEMETRY_VEHICLES_PER_PART'),
});
export const TelemetrySampleSchema = TelemetrySampleBaseSchema.superRefine((value, ctx) => {
  if (value.part > value.partCount) {
    addRefinementIssue(
      ctx,
      ['part'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'The telemetry part number must not exceed the part count.',
    );
  }
});
export type TelemetrySample = z.infer<typeof TelemetrySampleSchema>;

// ---------------------------------------------------------------------------
// RunEvent (11.1–11.6)
// ---------------------------------------------------------------------------

/** The five `RunEvent` discriminator values (11.1). */
export const RUN_EVENT_TYPES = [
  'run.progress',
  'run.stage',
  'run.warning',
  'run.completed',
  'run.telemetry',
] as const;

export type RunEventType = (typeof RUN_EVENT_TYPES)[number];

/** The envelope fields every `RunEvent` member carries (11.1, 11.2). */
const RUN_EVENT_COMMON = {
  schemaVersion: schemaVersionField('RunEvent'),
  eventId: ID_SCHEMAS.ev,
  runId: ID_SCHEMAS.run,
  sequence: boundedSafeInt(0),
  occurredAt: UtcTimestampSchema,
  correlationId: UuidSchema,
} as const;

/** `run.progress` (11.3): a lifecycle `status`, a percentage and an optional sim time. */
export const RunProgressEventSchema = z.strictObject({
  ...RUN_EVENT_COMMON,
  type: z.literal('run.progress'),
  status: RunStatusSchema,
  progressPercent: boundedInt(0, 'MAX_PROGRESS_PERCENT'),
  simTimeSeconds: boundedNumber(0, 'MAX_SIM_TIME_SECONDS').optional(),
});

export type RunProgressEvent = z.infer<typeof RunProgressEventSchema>;

const RunStageEventBaseSchema = z.strictObject({
  ...RUN_EVENT_COMMON,
  type: z.literal('run.stage'),
  fromStatus: RunStatusSchema,
  toStatus: RunStatusSchema,
});

/**
 * `run.stage` (11.4), RF-09: `(fromStatus, toStatus)` must be in `RUN_TRANSITIONS`.
 * A pair that is not an allowed transition is one INVARIANT_VIOLATED at
 * `/toStatus`. The base enum covers an unknown status first, so the refinement
 * sees only valid statuses.
 */
export const RunStageEventSchema = RunStageEventBaseSchema.superRefine((value, ctx) => {
  if (!isAllowedTransition(value.fromStatus, value.toStatus)) {
    addRefinementIssue(
      ctx,
      ['toStatus'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'The stage transition is not allowed by the run lifecycle.',
    );
  }
});

export type RunStageEvent = z.infer<typeof RunStageEventSchema>;

/** `run.warning` (11.5): a bounded `code` and a bounded `message`. */
export const RunWarningEventSchema = z.strictObject({
  ...RUN_EVENT_COMMON,
  type: z.literal('run.warning'),
  code: boundedString('MAX_CODE_LENGTH', { min: 1 }),
  message: boundedString('MAX_MESSAGE_LENGTH'),
});

export type RunWarningEvent = z.infer<typeof RunWarningEventSchema>;

/** The three terminal states a `run.completed` event reports (11.6). */
export const RUN_COMPLETED_STATUSES = ['SUCCEEDED', 'FAILED', 'CANCELLED'] as const;

export const RunCompletedStatusSchema = z.enum(RUN_COMPLETED_STATUSES);

const RunCompletedEventBaseSchema = z.strictObject({
  ...RUN_EVENT_COMMON,
  type: z.literal('run.completed'),
  status: RunCompletedStatusSchema,
  resultManifestS3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }).optional(),
  failureCategory: FailureCategorySchema.optional(),
});

/**
 * `run.completed` (11.6), RF-09: `resultManifestS3Key` is present exactly when
 * `status` is SUCCEEDED, and `failureCategory` exactly when `status` is FAILED.
 * Reported at `/resultManifestS3Key` then `/failureCategory`, in field order.
 */
export const RunCompletedEventSchema = RunCompletedEventBaseSchema.superRefine((value, ctx) => {
  if ((value.status === 'SUCCEEDED') !== (value.resultManifestS3Key !== undefined)) {
    addRefinementIssue(
      ctx,
      ['resultManifestS3Key'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A result manifest key is present exactly when the run succeeded.',
    );
  }
  if ((value.status === 'FAILED') !== (value.failureCategory !== undefined)) {
    addRefinementIssue(
      ctx,
      ['failureCategory'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A failure category is present exactly when the run failed.',
    );
  }
});

export type RunCompletedEvent = z.infer<typeof RunCompletedEventSchema>;

/** `run.telemetry` (11.7): a bounded `TelemetrySample`. */
export const RunTelemetryEventSchema = z.strictObject({
  ...RUN_EVENT_COMMON,
  type: z.literal('run.telemetry'),
  sample: TelemetrySampleSchema,
});

export type RunTelemetryEvent = z.infer<typeof RunTelemetryEventSchema>;

/**
 * The `RunEvent` union (11.1), discriminated on `type`. An unknown `type` fails
 * the discriminator and the adapter reports INVALID_ENUM at `/type`. The
 * generator emits `discriminator: { propertyName: "type" }`.
 */
export const RunEventSchema = z.discriminatedUnion('type', [
  RunProgressEventSchema,
  RunStageEventSchema,
  RunWarningEventSchema,
  RunCompletedEventSchema,
  RunTelemetryEventSchema,
]);

export type RunEvent = z.infer<typeof RunEventSchema>;

/**
 * Whether `event` is newer than the last sequence the browser saw (11.9).
 * Returns true only when `event.sequence` is strictly greater than
 * `lastSequence`; a null `lastSequence` (no event seen yet) returns true. Pure:
 * it reads only the two arguments.
 */
export function isNewerEvent(lastSequence: number | null, event: RunEvent): boolean {
  if (lastSequence === null) return true;
  return event.sequence > lastSequence;
}
