// App_Event_Bus shapes and guards (Requirements 4.4, 4.5, 4.7, 8.5, 9.4; design "App_Event_Bus shapes").
// Every guard is a strict Zod parser, so an undeclared key (a token, URL or email) fails it.
import {
  ID_SCHEMAS,
  PositionSchema,
  SumoIdSchema,
  TelemetrySampleSchema,
  UuidSchema,
  VersionIdSchema,
} from '@simtj/contracts';
import { z } from 'zod';

/** Feature_Module names that may claim labels. */
export const FEATURE_NAMES = ['editor', 'playback', 'realtime', 'comparison'] as const;
export type FeatureName = (typeof FEATURE_NAMES)[number];

/** Shell UI labels for the data mode (design "Label_Bar"). */
export const DATA_MODE_VALUES = ['LIVE', 'REPLAY', 'NO_RUN'] as const;
export type DataModeValue = (typeof DATA_MODE_VALUES)[number];

const DataModeValueSchema = z.enum(DATA_MODE_VALUES);

export const TelemetrySampleEventSchema = TelemetrySampleSchema.extend({ runId: ID_SCHEMAS.run });
export type TelemetrySampleEvent = z.output<typeof TelemetrySampleEventSchema>;

export const ReplayReadySchema = z.strictObject({
  runId: ID_SCHEMAS.run,
  projectId: ID_SCHEMAS.prj,
  correlationId: UuidSchema,
});
export type ReplayReady = z.output<typeof ReplayReadySchema>;

export const ProjectActiveSchema = z.strictObject({ projectId: ID_SCHEMAS.prj }).nullable();

export const SharedViewStateSchema = z
  .strictObject({
    center: PositionSchema,
    zoom: z.number().min(0).max(24),
    bearing: z.number().min(-180).max(180),
    pitch: z.number().min(0).max(85),
    scenarioVersionId: VersionIdSchema.optional(),
    runId: ID_SCHEMAS.run.optional(),
    selectedFeature: z
      .strictObject({ kind: z.enum(['edge', 'junction']), id: SumoIdSchema })
      .optional(),
  })
  .nullable();
export type SharedViewState = NonNullable<z.output<typeof SharedViewStateSchema>>;

export const RunGateSchema = z
  .strictObject({
    visible: z.boolean(),
    enabled: z.boolean(),
    reason: z.enum(['VALIDATION_ERRORS', 'UNSAVED_CHANGES']).optional(),
    scenarioVersionId: VersionIdSchema.optional(),
  })
  .nullable();
export type RunGate = NonNullable<z.output<typeof RunGateSchema>>;

export const DataModeClaimsSchema = z.strictObject({
  playback: DataModeValueSchema.nullable(),
  realtime: z.literal('LIVE').nullable(),
});
export type DataModeClaims = z.output<typeof DataModeClaimsSchema>;

export const SimulatedClaimsSchema = z
  .array(z.enum(FEATURE_NAMES))
  .refine((owners) => new Set(owners).size === owners.length, { message: 'owners must be unique' });

// TODO(X-13): replace with `RunStateSnapshotSchema.nullable()` imported from
// `./run-state-snapshot` when `realtime-agent` supplies that file. Until then only `null` is
// delivered, so no unvalidated payload crosses the bus (4.7).
const RunStateGuardSchema = z.null();
/** `{ runId, displayedState, connection } | null` once X-13 merges; `null` only until then. */
export type RunStateSnapshot = z.output<typeof RunStateGuardSchema>;

export interface BusEvents {
  'realtime.telemetrySample': TelemetrySampleEvent;
  'realtime.replayReady': ReplayReady;
}

export interface BusState {
  'project.active': { projectId: z.output<typeof ID_SCHEMAS.prj> } | null;
  'map.view': SharedViewState | null;
  'editor.runGate': RunGate | null;
  'labels.dataMode': DataModeClaims;
  'labels.simulated': readonly FeatureName[];
  'realtime.runState': RunStateSnapshot;
}

export type BusEventName = keyof BusEvents;
export type BusStateName = keyof BusState;

const GUARD_SCHEMAS = {
  'realtime.telemetrySample': TelemetrySampleEventSchema,
  'realtime.replayReady': ReplayReadySchema,
  'project.active': ProjectActiveSchema,
  'map.view': SharedViewStateSchema,
  'editor.runGate': RunGateSchema,
  'labels.dataMode': DataModeClaimsSchema,
  'labels.simulated': SimulatedClaimsSchema,
  'realtime.runState': RunStateGuardSchema,
} as const satisfies Record<BusEventName | BusStateName, z.ZodType>;

export const BUS_GUARDS: { [K in BusEventName | BusStateName]: (v: unknown) => boolean } = {
  'realtime.telemetrySample': (v) => GUARD_SCHEMAS['realtime.telemetrySample'].safeParse(v).success,
  'realtime.replayReady': (v) => GUARD_SCHEMAS['realtime.replayReady'].safeParse(v).success,
  'project.active': (v) => GUARD_SCHEMAS['project.active'].safeParse(v).success,
  'map.view': (v) => GUARD_SCHEMAS['map.view'].safeParse(v).success,
  'editor.runGate': (v) => GUARD_SCHEMAS['editor.runGate'].safeParse(v).success,
  'labels.dataMode': (v) => GUARD_SCHEMAS['labels.dataMode'].safeParse(v).success,
  'labels.simulated': (v) => GUARD_SCHEMAS['labels.simulated'].safeParse(v).success,
  'realtime.runState': (v) => GUARD_SCHEMAS['realtime.runState'].safeParse(v).success,
};

const NO_OWNERS: readonly FeatureName[] = Object.freeze([]);
const NO_CLAIMS: DataModeClaims = Object.freeze({ playback: null, realtime: null });

/** The value of every state slot after `reset()` and at creation. */
export function initialBusState(): BusState {
  return {
    'project.active': null,
    'map.view': null,
    'editor.runGate': null,
    'labels.dataMode': NO_CLAIMS,
    'labels.simulated': NO_OWNERS,
    'realtime.runState': null,
  };
}
