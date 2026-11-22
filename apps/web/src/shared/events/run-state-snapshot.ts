// `realtime.runState` payload schema (gap X-13, realtime-mqtt "Run_State_Channel payload").
// Supplied by realtime-agent (schema owner, G-11); lives in `shared` because shared code may not
// import Feature_Modules. Strict everywhere, built only from contract schemas, so a token, URL,
// client ID, result-manifest key, email or Caller_Subject cannot ride along (4.7).
import {
  ErrorCodeSchema,
  FailureCategorySchema,
  ID_SCHEMAS,
  MAX_CODE_LENGTH,
  MAX_EVENT_SEQUENCE,
  MAX_MESSAGE_LENGTH,
  MAX_SIM_TIME_SECONDS,
  MAX_TELEMETRY_PARTS,
  MAX_TELEMETRY_VEHICLES_PER_PART,
  RunStatusSchema,
  TelemetryVehicleSchema,
  UuidSchema,
} from '@simtj/contracts';
import { z } from 'zod';

export const MAX_DISPLAYED_WARNINGS = 100;

// The assembled live sample (ADR-013, DC-45): every vehicle of one simulation time, merged from
// `part` of `partCount` event parts. `part` is the number of parts merged, so `part < partCount`
// marks a partial sample. The per-part vehicle cap does not apply to the merged list.
const AssembledTelemetrySampleSchema = z.strictObject({
  simTimeSeconds: z.number().min(0).max(MAX_SIM_TIME_SECONDS),
  part: z.number().int().min(1).max(MAX_TELEMETRY_PARTS),
  partCount: z.number().int().min(1).max(MAX_TELEMETRY_PARTS),
  vehicles: z
    .array(TelemetryVehicleSchema)
    .max(MAX_TELEMETRY_PARTS * MAX_TELEMETRY_VEHICLES_PER_PART),
});
const SequenceSchema = z.number().int().min(0).max(MAX_EVENT_SEQUENCE);

export const DisplayedStateWireSchema = z.strictObject({
  status: RunStatusSchema.nullable(),
  progressPercent: z.number().min(0).max(100).nullable(),
  warnings: z
    .array(
      z.strictObject({
        sequence: SequenceSchema,
        code: z.string().min(1).max(MAX_CODE_LENGTH),
        message: z.string().max(MAX_MESSAGE_LENGTH),
      }),
    )
    .max(MAX_DISPLAYED_WARNINGS),
  lastEventsSequence: SequenceSchema.nullable(),
  lastTelemetrySequence: SequenceSchema.nullable(),
  latestTelemetry: AssembledTelemetrySampleSchema.nullable(),
  /** Monotonic milliseconds in this page. */
  lastEventAt: z.number().nonnegative().nullable(),
  phase: z.enum(['loading', 'loadFailed', 'connecting', 'live', 'verifying', 'final']),
  stale: z.boolean(),
  outcome: z
    .discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('replayReady'), projectId: ID_SCHEMAS.prj }),
      z.strictObject({
        kind: z.literal('failed'),
        failureCategory: FailureCategorySchema,
        correlationId: UuidSchema,
      }),
      z.strictObject({ kind: z.literal('cancelled') }),
    ])
    .nullable(),
  error: z
    .strictObject({ code: ErrorCodeSchema, correlationId: UuidSchema, retryable: z.boolean() })
    .nullable(),
});

/** `null` before the first connect. */
export const ConnectionWireSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('connected') }),
    z.strictObject({ kind: z.literal('reconnecting'), attempt: z.number().int().min(1).max(10) }),
    z.strictObject({ kind: z.literal('offline') }),
  ])
  .nullable();

export const RunStateSnapshotSchema = z.strictObject({
  runId: ID_SCHEMAS.run,
  displayedState: DisplayedStateWireSchema,
  connection: ConnectionWireSchema,
});

export type RunStateSnapshot = z.output<typeof RunStateSnapshotSchema>;
