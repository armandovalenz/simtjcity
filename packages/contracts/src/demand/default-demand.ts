// Default synthetic demand contracts (D-15, DC-43; synthetic-demand Requirement 16 and A-15,
// geospatial-persistence Requirement 30, 2d-editor Requirement 27). Additive: a zone set revision,
// demand revision, pointer or build without `origin` is a `USER` one, so every stored document
// written before D-15 keeps parsing.
//
// Contents:
// - `origin` and `assumptionsVersion` pieces and the coupling check every carrier shares (RF-37).
// - `DefaultProfile` (`DemandRevisionManifest.assumptions.defaultProfile`, Requirement 16
//   criterion 11): every assumption value a default build used, so a volume answers "where did this
//   number come from?" from the manifest alone (RF-38).
// - `DefaultDemandInputs` (Requirement 16 criterion 1): the stored inputs object of a default demand
//   build, the gateway list the Default_Zone_Set_Builder returns (RF-39).
// - `DefaultDemand` (Requirement 30 criterion 2): the `StudyArea.defaultDemand` status object and the
//   response of `POST /projects/{projectId}/areas/{areaId}/default-demand` (RF-40).
// - `defaultDemandIdempotencyKey`: the key `default-demand:{networkRevisionId}:{assumptionsVersion}`.
//
// Refinements:
// - RF-37: `assumptionsVersion` is present exactly when `origin` is `DEFAULT`; `createdBy` is the
//   system actor exactly when `origin` is `DEFAULT` (on the carriers that have `createdBy`). A missing
//   field is reported at its own path; a surplus one is reported at `/origin`.
// - RF-38: on `DemandRevisionManifest` — `assumptions.defaultProfile` is present exactly when
//   `origin` is `DEFAULT`; inside it the vehicle class split sums to 1 and
//   `gatewayCapacities.length + excludedGatewayEdges` equals `gatewayEdgeCount`.
// - RF-39: on `DefaultDemandInputs` — `gatewayEdges[].edgeId` unique and no gateway in the internal zone.
// - RF-40: on `DefaultDemand` — `zoneSetRevisionId` and `demandRevisionId` present when READY,
//   `failure` present exactly when FAILED, `failure.retryable` equals the error code table.
import { z } from 'zod';
import {
  ASSUMPTIONS_VERSION_PATTERN,
  DEMAND_ORIGINS,
  SYSTEM_ACTOR_ID,
} from '../constants/default-demand.js';
import { SLICE_SHARE_SUM_TOLERANCE } from '../constants/bounds.js';
import { ErrorCodeSchema, refineRetryable } from '../errors/envelope.js';
import {
  boundedArray,
  boundedInt,
  boundedNumber,
  boundedPositiveNumber,
  boundedString,
} from '../primitives/bounded.js';
import { ID_PATTERNS, ID_SCHEMAS, SumoIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { KeyBuilderError } from '../storage/keys.js';

// ---------------------------------------------------------------------------
// origin and assumptionsVersion
// ---------------------------------------------------------------------------

export const DemandOriginSchema = z.enum(DEMAND_ORIGINS);

/** `default-demand-MAJOR.MINOR.PATCH`, at most MAX_VERSION_STRING_LENGTH characters. */
export const AssumptionsVersionSchema = boundedString('MAX_VERSION_STRING_LENGTH', {
  min: 1,
  pattern: ASSUMPTIONS_VERSION_PATTERN,
});

/** The two optional fields every carrier of D-15 adds. Spread into a strict object. */
export const originFields = {
  origin: DemandOriginSchema.optional(),
  assumptionsVersion: AssumptionsVersionSchema.optional(),
} as const;

interface OriginCarrier {
  readonly origin?: z.infer<typeof DemandOriginSchema> | undefined;
  readonly assumptionsVersion?: string | undefined;
  readonly createdBy?: string;
}

/**
 * RF-37. An absent `origin` means `USER`. A `DEFAULT` carrier has an `assumptionsVersion` (reported at
 * `/assumptionsVersion` when missing) and, when `checkCreatedBy` is true (the carrier has a
 * `createdBy` UUID), the system actor as `createdBy` (reported at `/createdBy` otherwise). A carrier
 * that is not `DEFAULT` has neither: an `assumptionsVersion` or the system actor on it is reported
 * once at `/origin`, the field that has to change. So only the system can create a default and no
 * user can claim one.
 */
export function refineOrigin(
  value: OriginCarrier,
  ctx: z.RefinementCtx,
  checkCreatedBy: boolean,
): void {
  if (value.origin === 'DEFAULT') {
    if (value.assumptionsVersion === undefined) {
      addRefinementIssue(
        ctx,
        ['assumptionsVersion'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'An assumptions version is present when the origin is DEFAULT.',
      );
    }
    if (checkCreatedBy && value.createdBy !== SYSTEM_ACTOR_ID) {
      addRefinementIssue(
        ctx,
        ['createdBy'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The creator is the system actor when the origin is DEFAULT.',
      );
    }
  } else if (
    value.assumptionsVersion !== undefined ||
    (checkCreatedBy && value.createdBy === SYSTEM_ACTOR_ID)
  ) {
    addRefinementIssue(
      ctx,
      ['origin'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'The origin is DEFAULT when an assumptions version or the system actor is present.',
    );
  }
}

// ---------------------------------------------------------------------------
// DefaultProfile (RF-38)
// ---------------------------------------------------------------------------

/** One `vehicles per hour` value of the assumptions table (rates, caps, capacities). */
const vehiclesPerHour = (): z.ZodInt => boundedInt(0, 'MAX_VEHICLES_PER_HOUR_PER_CELL');

/** A share in [0, 1], bounded by MAX_SLICE_SHARE like a time slice share. */
const share = (): z.ZodNumber => boundedNumber(0, 'MAX_SLICE_SHARE');

/** The rate per lane by road class (Requirement 16 criterion 2); `other` is every unlisted type. */
export const RatePerLaneSchema = z.strictObject({
  primary: vehiclesPerHour(),
  secondary: vehiclesPerHour(),
  tertiary: vehiclesPerHour(),
  other: vehiclesPerHour(),
});

/**
 * The Vehicle_Class split of a default demand: `passenger` and `truck` (criterion 8), plus an optional
 * `motorcycle` share that only an assumptions table `default-demand-1.1.0` or later uses (DC-44
 * addendum). Absent means 0. No other class is allowed.
 */
export const DefaultVehicleClassSplitSchema = z.strictObject({
  passenger: share(),
  truck: share(),
  motorcycle: share().optional(),
});

/**
 * True when an assumptions version is `default-demand-1.1.0` or later. Compared numerically by
 * MAJOR, MINOR, PATCH so `default-demand-1.10.0` is later than `1.9.0`.
 */
export function assumptionsVersionAtLeast110(version: string): boolean {
  const match = /^default-demand-([0-9]+)\.([0-9]+)\.([0-9]+)$/.exec(version);
  if (match === null) return false;
  const [major, minor] = [Number(match[1]), Number(match[2])];
  return major > 1 || (major === 1 && minor >= 1);
}

/** The capacity the Demand_Builder computed for one Gateway_Edge (criterion 3). */
export const GatewayCapacitySchema = z.strictObject({
  edgeId: SumoIdSchema,
  capacityVehiclesPerHour: vehiclesPerHour(),
});

/**
 * `DemandRevisionManifest.assumptions.defaultProfile` (Requirement 16 criterion 11). The time
 * profile and the seed of the assumptions table are the manifest's own `assumptions.timeProfile` and
 * `seed`, not repeated here, so they cannot disagree. `budgetScale` is 1 when the OD_Matrix fit the
 * trip budget and `tripBudget / sum` (in (0, 1]) when it was scaled (criterion 7).
 */
const DefaultProfileBaseSchema = z.strictObject({
  ratePerLaneVehiclesPerHour: RatePerLaneSchema,
  gatewayEdgeCapVehiclesPerHour: vehiclesPerHour(),
  vehicleClassSplit: DefaultVehicleClassSplitSchema,
  // DC-44 addendum: optional, `default-demand-1.1.0` and later only (checked on the manifest).
  motorcycleVehiclesPerHour: vehiclesPerHour().optional(),
  throughTrafficShare: share(),
  intrazonalShare: share(),
  tripBudget: boundedInt(1, 'MAX_TRIP_COUNT'),
  gatewayEdgeCount: boundedInt(0, 'MAX_TRAFFIC_INPUTS'),
  excludedGatewayEdges: boundedInt(0, 'MAX_TRAFFIC_INPUTS'),
  budgetScale: boundedPositiveNumber('MAX_SLICE_SHARE'),
  gatewayCapacities: boundedArray(GatewayCapacitySchema, 'MAX_TRAFFIC_INPUTS'),
});

export const DefaultProfileSchema = DefaultProfileBaseSchema.superRefine((value, ctx) => {
  const { passenger, truck, motorcycle } = value.vehicleClassSplit;
  if (Math.abs(passenger + truck + (motorcycle ?? 0) - 1) > SLICE_SHARE_SUM_TOLERANCE) {
    addRefinementIssue(
      ctx,
      ['vehicleClassSplit'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'The passenger, truck and motorcycle shares must sum to 1.',
    );
  }
  if (value.gatewayCapacities.length + value.excludedGatewayEdges !== value.gatewayEdgeCount) {
    addRefinementIssue(
      ctx,
      ['gatewayEdgeCount'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'The used and excluded gateway edges must add up to the gateway edge count.',
    );
  }
});

export type DefaultProfile = z.infer<typeof DefaultProfileSchema>;

// ---------------------------------------------------------------------------
// DefaultDemandInputs (RF-39)
// ---------------------------------------------------------------------------

/** The side of the study area box a Gateway_Edge crosses: traffic enters (`IN`), leaves (`OUT`) or both. */
export const GATEWAY_DIRECTIONS = Object.freeze(['IN', 'OUT', 'BOTH'] as const);

export type GatewayDirection = (typeof GATEWAY_DIRECTIONS)[number];

export const GatewayDirectionSchema = z.enum(GATEWAY_DIRECTIONS);

/** One Gateway_Edge of the default zone set: its edge, its Surrounding_Zone and its direction. */
export const DefaultGatewayEdgeSchema = z.strictObject({
  edgeId: SumoIdSchema,
  zoneId: SumoIdSchema,
  direction: GatewayDirectionSchema,
});

export type DefaultGatewayEdge = z.infer<typeof DefaultGatewayEdgeSchema>;

const DefaultDemandInputsBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('DefaultDemandInputs'),
  networkRevisionId: ID_SCHEMAS.net,
  zoneSetRevisionId: ID_SCHEMAS.zones,
  assumptionsVersion: AssumptionsVersionSchema,
  internalZoneId: SumoIdSchema,
  gatewayEdges: boundedArray(DefaultGatewayEdgeSchema, 'MAX_TRAFFIC_INPUTS'),
});

/**
 * `DefaultDemandInputs` (Requirement 16 criterion 1): the inputs object written to
 * `demand-builds/{demandBuildId}/inputs.json` when the build `origin` is `DEFAULT`. It holds no
 * volume: every volume comes from the assumptions table named by `assumptionsVersion`. RF-39: each
 * `edgeId` appears once, and no gateway belongs to the Internal_Zone.
 */
export const DefaultDemandInputsSchema = DefaultDemandInputsBaseSchema.superRefine((value, ctx) => {
  const seen = new Set<string>();
  value.gatewayEdges.forEach((gateway, index) => {
    if (seen.has(gateway.edgeId)) {
      addRefinementIssue(
        ctx,
        ['gatewayEdges', index, 'edgeId'],
        { fieldCode: 'DUPLICATE' },
        'Each gateway edge must appear once.',
      );
    } else {
      seen.add(gateway.edgeId);
    }
    if (gateway.zoneId === value.internalZoneId) {
      addRefinementIssue(
        ctx,
        ['gatewayEdges', index, 'zoneId'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A gateway edge belongs to a surrounding zone, not the internal zone.',
      );
    }
  });
});

export type DefaultDemandInputs = z.infer<typeof DefaultDemandInputsSchema>;

// ---------------------------------------------------------------------------
// DefaultDemand (RF-40)
// ---------------------------------------------------------------------------

/** The four states of a study area's default demand (Requirement 30 criterion 2). */
export const DEFAULT_DEMAND_STATUSES = Object.freeze([
  'PENDING',
  'BUILDING',
  'READY',
  'FAILED',
] as const);

export type DefaultDemandStatus = (typeof DEFAULT_DEMAND_STATUSES)[number];

export const DefaultDemandStatusSchema = z.enum(DEFAULT_DEMAND_STATUSES);

/** `DefaultDemand.failure`: a stable code and whether a retry can help (RF-40). */
export const DefaultDemandFailureSchema = z.strictObject({
  code: ErrorCodeSchema,
  retryable: z.boolean(),
});

const DefaultDemandBaseSchema = z.strictObject({
  status: DefaultDemandStatusSchema,
  assumptionsVersion: AssumptionsVersionSchema,
  zoneSetRevisionId: ID_SCHEMAS.zones.optional(),
  demandRevisionId: ID_SCHEMAS.demand.optional(),
  failure: DefaultDemandFailureSchema.optional(),
});

/**
 * `StudyArea.defaultDemand` (Requirement 30 criterion 2). The study area stays `READY` whatever this
 * status is. RF-40, in field order: both revision IDs are present when `status` is `READY`;
 * `failure` is present exactly when `status` is `FAILED`; `failure.retryable` matches the error code
 * table. The two IDs are optional in the other states because they are known only once built.
 */
export const DefaultDemandSchema = DefaultDemandBaseSchema.superRefine((value, ctx) => {
  if (value.status === 'READY') {
    if (value.zoneSetRevisionId === undefined) {
      addRefinementIssue(
        ctx,
        ['zoneSetRevisionId'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A zone set revision is present when the default demand is ready.',
      );
    }
    if (value.demandRevisionId === undefined) {
      addRefinementIssue(
        ctx,
        ['demandRevisionId'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A demand revision is present when the default demand is ready.',
      );
    }
  }
  if ((value.status === 'FAILED') !== (value.failure !== undefined)) {
    addRefinementIssue(
      ctx,
      ['failure'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A failure is present exactly when the default demand failed.',
    );
  }
  if (value.failure !== undefined) {
    refineRetryable(ctx, ['failure', 'retryable'], value.failure.code, value.failure.retryable);
  }
});

export type DefaultDemand = z.infer<typeof DefaultDemandSchema>;

// ---------------------------------------------------------------------------
// Idempotency key
// ---------------------------------------------------------------------------

/**
 * The idempotency key of a Default_Demand_Job (Requirement 30 criterion 1):
 * `default-demand:{networkRevisionId}:{assumptionsVersion}`. It is an internal deduplication key, not
 * a client `Idempotency-Key` header value (it contains `:` and `.`). Throws `KeyBuilderError` with
 * the argument name, never the value.
 */
export function defaultDemandIdempotencyKey(args: {
  readonly networkRevisionId: string;
  readonly assumptionsVersion: string;
}): string {
  const { networkRevisionId, assumptionsVersion } = args;
  if (typeof networkRevisionId !== 'string' || !ID_PATTERNS.net.test(networkRevisionId)) {
    throw new KeyBuilderError('networkRevisionId');
  }
  if (
    typeof assumptionsVersion !== 'string' ||
    !ASSUMPTIONS_VERSION_PATTERN.test(assumptionsVersion)
  ) {
    throw new KeyBuilderError('assumptionsVersion');
  }
  return `default-demand:${networkRevisionId}:${assumptionsVersion}`;
}
