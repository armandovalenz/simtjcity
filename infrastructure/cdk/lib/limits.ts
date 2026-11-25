// `lib/limits.ts` — the Limits_Parameters table and the pure `resolveLimits`
// resolver (design "Limits_Parameters", IS-15, G-14).
//
// Each entry becomes one SSM `String` parameter at `/simtj/<env>/limits/<name>`
// in the Cost_Stack (design "Cost / Limits"). The numeric ranges come from the
// Contract_Constants in `@simtj/contracts`, so a loosened contract bound widens
// the allowed override range without a second source of truth.

import {
  MAX_INDEX_EDGES,
  MAX_RUN_DURATION_SECONDS,
  MAX_SIM_TIME_SECONDS,
  MAX_TRIP_COUNT,
} from '@simtj/contracts';

import { ConfigError } from './config.js';

/**
 * Every component that reads a Limits_Parameter. This is the authoritative
 * `ComponentId` union for the package: the function component IDs of the design
 * "Function inventory" plus the two Fargate job IDs (`network-prep`,
 * `demand-build`) that appear as Limits readers. `lib/permissions.ts` (task 4.3)
 * imports this type rather than redeclaring it.
 */
export type ComponentId =
  // Auth
  | 'pre-token'
  // Api
  | 'project'
  | 'project-delete-api'
  | 'project-delete-worker'
  | 'membership'
  | 'area'
  | 'version'
  | 'artifact-access'
  | 'zone-set'
  | 'demand-input'
  | 'default-demand'
  | 'approval'
  | 'allowlist-admin'
  | 'orphan-sweeper'
  | 'comparison'
  | 'helper'
  | 'planning-api'
  | 'planning-worker'
  | 'evaluation-api'
  | 'evaluation-worker'
  // Simulation
  | 'network-prep-failure'
  | 'demand-build-failure'
  | 'default-demand-trigger'
  | 'run-create'
  | 'run-read'
  | 'run-cancel'
  | 'run-validator'
  | 'run-finalizer'
  | 'run-failure-handler'
  | 'run-reconciler'
  // Realtime
  | 'iot-authorizer'
  // Fargate jobs (Limits readers only; not in the ComponentFunction inventory)
  | 'network-prep'
  | 'demand-build';

/** Names of every Limits_Parameter, derived from `LIMIT_DEFINITIONS`. */
export type LimitName = (typeof LIMIT_DEFINITIONS)[number]['name'];

/** One row of the design "Limits_Parameters" table. */
export interface LimitDefinition {
  readonly name: string;
  readonly default: number;
  readonly min: number;
  readonly max: number;
  readonly integer: boolean;
  readonly multipleOf?: number;
  readonly requestId: `IR-${number}` | 'REQ-5.5';
  readonly readers: readonly ComponentId[];
}

/**
 * The Limits_Parameters table (design "Limits_Parameters"). Declaration order is
 * the table order. Every default is a hypothesis until measured on Zona Río
 * (requirements A-10, synthetic-demand A-03, geospatial A-04).
 *
 * `runTaskTimeoutSeconds` mirrors the context value of the same name (IR-012,
 * G-14): it has no independent override range, so its `min`/`max` equal its
 * `default` and `resolveLimits` rejects any attempt to override it.
 */
export const LIMIT_DEFINITIONS = [
  {
    name: 'maxConcurrentRuns',
    default: 2,
    min: 1,
    max: 20,
    integer: true,
    requestId: 'REQ-5.5',
    readers: ['run-create'],
  },
  {
    name: 'maxRunsPerUserPerDay',
    default: 20,
    min: 1,
    max: 500,
    integer: true,
    requestId: 'REQ-5.5',
    readers: ['run-create'],
  },
  {
    name: 'maxStudyAreaKm2',
    default: 4,
    min: 0.1,
    max: 10,
    integer: false,
    requestId: 'REQ-5.5',
    readers: ['area'],
  },
  {
    name: 'maxRunDurationSeconds',
    default: 7_200,
    min: 60,
    max: MAX_RUN_DURATION_SECONDS,
    integer: true,
    requestId: 'REQ-5.5',
    readers: ['run-create'],
  },
  {
    name: 'maxAiRequestsPerUserPerDay',
    default: 30,
    min: 1,
    max: 500,
    integer: true,
    requestId: 'REQ-5.5',
    readers: ['planning-api', 'evaluation-api'],
  },
  {
    name: 'runTaskTimeoutSeconds',
    default: 7_200,
    min: 7_200,
    max: 7_200,
    integer: true,
    requestId: 'IR-012',
    readers: ['run-create'],
  },
  {
    // SR-05 (IR-012): Fargate ARM64 list prices used to estimate run cost
    // (`costIsEstimate: true`). Hypotheses until checked against the AWS price
    // list for the target Region; the date and source are recorded in
    // `infrastructure/cdk/README.md` ("Fargate price parameters").
    name: 'fargateArm64VcpuHourUsd',
    default: 0.03238,
    min: 0,
    max: 1,
    integer: false,
    requestId: 'IR-012',
    readers: ['run-finalizer', 'run-failure-handler'],
  },
  {
    name: 'fargateArm64GbHourUsd',
    default: 0.00356,
    min: 0,
    max: 1,
    integer: false,
    requestId: 'IR-012',
    readers: ['run-finalizer', 'run-failure-handler'],
  },
  {
    name: 'maxNetworkEdges',
    default: 20_000,
    min: 100,
    max: MAX_INDEX_EDGES,
    integer: true,
    requestId: 'IR-009',
    readers: ['network-prep'],
  },
  {
    name: 'maxPreparationSeconds',
    default: 900,
    min: 60,
    max: 3_600,
    integer: true,
    requestId: 'IR-009',
    readers: ['network-prep'],
  },
  {
    name: 'maxDemandTrips',
    default: 20_000,
    min: 1,
    max: MAX_TRIP_COUNT,
    integer: true,
    requestId: 'IR-010',
    readers: ['demand-input', 'demand-build'],
  },
  {
    name: 'maxDemandWindowSeconds',
    default: 7_200,
    min: 3_600,
    max: MAX_SIM_TIME_SECONDS,
    integer: true,
    multipleOf: 3_600,
    requestId: 'IR-010',
    readers: ['demand-input', 'demand-build'],
  },
  {
    name: 'maxDemandBuildSeconds',
    default: 600,
    min: 60,
    max: 3_600,
    integer: true,
    requestId: 'IR-010',
    readers: ['demand-build'],
  },
  {
    name: 'maxUnroutableFraction',
    default: 0.02,
    min: 0,
    max: 1,
    integer: false,
    requestId: 'IR-010',
    readers: ['demand-build'],
  },
  {
    name: 'maxProjectDeletionSeconds',
    default: 900,
    min: 60,
    max: 900,
    integer: true,
    requestId: 'IR-019',
    readers: ['project-delete-worker', 'project-delete-api'],
  },
] as const satisfies readonly LimitDefinition[];

/** The Limits_Parameter names in table order. */
const LIMIT_NAMES: readonly LimitName[] = LIMIT_DEFINITIONS.map((d) => d.name);

/**
 * Resolve the Limits_Parameter map from an override object.
 *
 * Returns every `LimitName` exactly once: an absent name takes its default, a
 * present name takes its (validated) override. Throws
 * `ConfigError('INVALID', 'limits.<name>')` for an unknown name, a non-numeric
 * value, an out-of-range value, a non-integer where `integer` is set, or a
 * value that is not a multiple of `multipleOf`. The error message never carries
 * the rejected value.
 *
 * `maxProjectDeletionSeconds` is only range-checked here against 60..900; the
 * `<= projectDeleteTimeoutSeconds` relation (IS-15) belongs to `loadConfig`
 * (task 3.4), which has the resolved compute config.
 */
export function resolveLimits(overrides: unknown): Readonly<Record<LimitName, number>> {
  const map = toOverrideRecord(overrides);

  // Reject unknown override names before resolving, so a typo fails loudly
  // rather than being silently ignored.
  for (const key of Object.keys(map)) {
    if (!LIMIT_NAMES.includes(key as LimitName)) {
      throw new ConfigError('INVALID', `limits.${key}`);
    }
  }

  const resolved = {} as Record<LimitName, number>;
  for (const def of LIMIT_DEFINITIONS) {
    resolved[def.name] = resolveOne(def, map[def.name]);
  }
  return Object.freeze(resolved);
}

/** Narrow `overrides` to a plain name→value record, rejecting anything else. */
function toOverrideRecord(overrides: unknown): Record<string, unknown> {
  if (overrides === undefined || overrides === null) return {};
  if (typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new ConfigError('INVALID', 'limits');
  }
  return overrides as Record<string, unknown>;
}

/** Resolve and validate one entry; `raw` is `undefined` when not overridden. */
function resolveOne(def: LimitDefinition, raw: unknown): number {
  if (raw === undefined) return def.default;

  const value = typeof raw === 'string' ? Number(raw) : raw;
  const key = `limits.${def.name}`;

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ConfigError('INVALID', key);
  }
  if (def.integer && !Number.isInteger(value)) {
    throw new ConfigError('INVALID', key);
  }
  if (value < def.min || value > def.max) {
    throw new ConfigError('INVALID', key);
  }
  if (def.multipleOf !== undefined && value % def.multipleOf !== 0) {
    throw new ConfigError('INVALID', key);
  }
  return value;
}
