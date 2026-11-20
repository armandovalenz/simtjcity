// Demand build and demand revision manifest contracts (Requirements 1.1, 9.5,
// 9.6, 24.25–24.28, 24.33–24.40; design "Zones and demand (Requirement 24)",
// RF-22, RF-15, RF-25, RF-28, DC-10). These are the shapes the demand inputs API
// and the Python Demand_Builder of `synthetic-demand` write once a demand
// revision request is accepted and finished (D-14).
//
// Contracts:
// - `DemandBuild` (24.25): one pending or finished demand revision request,
//   identified by `demandBuildId` (`dbuild-`). It is a document, so it carries
//   `schemaVersion`. `synthetic` is the literal `true` and `dataLabel` the
//   literal `SYNTHETIC_DEMAND`, so no build can describe demand as observed.
// - `DemandRevisionManifest` (9.5, 24.33): the authoritative record of one
//   finished, immutable synthetic demand build, recording how it was made so a
//   reader can answer "where did this number come from?".
//
// Refinements:
// - RF-22 (24.26, 24.27): on `DemandBuild` — `status` READY ⇔ `demandRevisionId`
//   present, and `status` FAILED ⇔ `failure` present. Reported at
//   `/demandRevisionId` and `/failure`.
// - RF-15 (24.28): on `DemandBuild.failure` — `failure.retryable` equals
//   `ERROR_CODE_TABLE[code].retryable`. Reported at `/failure/retryable`. Reuses
//   `refineRetryable` with the nested path.
// - RF-25 (24.36, 24.37, 24.40): on `DemandRevisionManifest` — the routability
//   counts balance in the totals and per class, totals equal the sum of the per
//   class counts, `tripCount` equals `routedTrips`, `assumptions.zoneSetRevisionId`
//   equals the top-level `zoneSetRevisionId`, and exactly one artifact per role
//   `odInputs`, `vtypes`, `trips`, `routes`.
// - RF-28 (shared): on `DemandRevisionManifest` — `artifacts[].s3Key` unique.

import { z } from 'zod';
import { SYNTHETIC_DEMAND } from '../constants/labels.js';
import { boundedArray, boundedInt, boundedString } from '../primitives/bounded.js';
import { Sha256ChecksumSchema } from '../primitives/checksum.js';
import { ID_SCHEMAS, UuidSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { ErrorCodeSchema, refineRetryable } from '../errors/envelope.js';
import { TimeProfileSchema, TimeWindowSchema } from './demand-inputs.js';
import {
  DefaultProfileSchema,
  assumptionsVersionAtLeast110,
  originFields,
  refineOrigin,
} from './default-demand.js';
import { VEHICLE_CLASSES } from './vehicle-class.js';

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

/**
 * A map from each `VehicleClass` value to a non-negative integer trip count, as
 * a Strict_Object with exactly one key per class and no other key (24.34, DC-10).
 * Built from `VEHICLE_CLASSES` so a class never drops and `bus` is never a key.
 */
export const PerClassCountsSchema = z.strictObject(
  Object.fromEntries(
    VEHICLE_CLASSES.map((vehicleClass) => [vehicleClass, boundedInt(0, 'MAX_TRIP_COUNT')]),
  ) as Record<(typeof VEHICLE_CLASSES)[number], ReturnType<typeof boundedInt>>,
);

export type PerClassCounts = z.infer<typeof PerClassCountsSchema>;

// ---------------------------------------------------------------------------
// DemandBuild (24.25–24.28)
// ---------------------------------------------------------------------------

/** The four `DemandBuild` lifecycle states (24.25). */
export const DEMAND_BUILD_STATUSES = ['PENDING', 'BUILDING', 'READY', 'FAILED'] as const;

export type DemandBuildStatus = (typeof DEMAND_BUILD_STATUSES)[number];

export const DemandBuildStatusSchema = z.enum(DEMAND_BUILD_STATUSES);

/**
 * The optional `failure.details` of a `DemandBuild` (DC-10): the counts and tool
 * name `synthetic-demand` puts in the error details. A Strict_Object, so an
 * undeclared key is rejected. `byVehicleClass` is a `PerClassCounts`.
 */
export const DemandBuildFailureDetailsSchema = z.strictObject({
  totalTrips: boundedInt(0, 'MAX_TRIP_COUNT').optional(),
  byVehicleClass: PerClassCountsSchema.optional(),
  tool: boundedString('MAX_NAME_LENGTH', { min: 1 }).optional(),
});

export type DemandBuildFailureDetails = z.infer<typeof DemandBuildFailureDetailsSchema>;

/**
 * The `DemandBuild.failure` object (24.28): an `ErrorEnvelope`-compatible `code`,
 * a bounded `message`, `retryable` tied to the code table by RF-15, and the
 * optional `details` of DC-10. Strict, so `stack`/`cause` and any other key is
 * rejected like `ErrorEnvelope`.
 */
export const DemandBuildFailureSchema = z.strictObject({
  code: ErrorCodeSchema,
  message: boundedString('MAX_MESSAGE_LENGTH'),
  retryable: z.boolean(),
  details: DemandBuildFailureDetailsSchema.optional(),
});

export type DemandBuildFailure = z.infer<typeof DemandBuildFailureSchema>;

const DemandBuildBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('DemandBuild'),
  demandBuildId: ID_SCHEMAS.dbuild,
  projectId: ID_SCHEMAS.prj,
  zoneSetRevisionId: ID_SCHEMAS.zones,
  networkRevisionId: ID_SCHEMAS.net,
  inputsS3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  status: DemandBuildStatusSchema,
  synthetic: z.literal(true),
  dataLabel: z.literal(SYNTHETIC_DEMAND),
  createdBy: UuidSchema,
  correlationId: UuidSchema,
  createdAt: UtcTimestampSchema,
  demandRevisionId: ID_SCHEMAS.demand.optional(),
  failure: DemandBuildFailureSchema.optional(),
  ...originFields,
});

/**
 * A `DemandBuild` (24.25). RF-22: `status` READY requires `demandRevisionId` and
 * forbids it under any other status; `status` FAILED requires `failure` and
 * forbids it under any other status (24.26, 24.27). RF-15 ties
 * `failure.retryable` to the code table (24.28). The couplings run in field
 * order: `demandRevisionId`, then `failure`, then `failure.retryable`.
 */
export const DemandBuildSchema = DemandBuildBaseSchema.superRefine((value, ctx) => {
  // RF-22: READY <=> demandRevisionId present.
  if ((value.status === 'READY') !== (value.demandRevisionId !== undefined)) {
    addRefinementIssue(
      ctx,
      ['demandRevisionId'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A demand revision ID is present exactly when the build is ready.',
    );
  }
  // RF-22: FAILED <=> failure present.
  if ((value.status === 'FAILED') !== (value.failure !== undefined)) {
    addRefinementIssue(
      ctx,
      ['failure'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A failure is present exactly when the build failed.',
    );
  }
  // RF-15: failure.retryable matches the error code table (only when failure is present).
  if (value.failure !== undefined) {
    refineRetryable(ctx, ['failure', 'retryable'], value.failure.code, value.failure.retryable);
  }
  // RF-37 (D-15): `assumptionsVersion` and the system actor follow `origin`.
  refineOrigin(value, ctx, true);
});

export type DemandBuild = z.infer<typeof DemandBuildSchema>;

// ---------------------------------------------------------------------------
// DemandRevisionManifest (9.5, 9.6, 24.33–24.40)
// ---------------------------------------------------------------------------

/** The fixed trip-generation method of a synthetic demand build (24.34). */
export const DEMAND_GENERATION_METHOD = 'ZONES_OD2TRIPS_DUAROUTER' as const;

/** `sumoVersion` form `^\d+\.\d+\.\d+` (24.34). Portable regex; no calendar checks. */
export const SUMO_VERSION_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+/;

/** The four artifact roles of a `DemandRevisionManifest`, as a closed enum (24.40). */
export const DEMAND_ARTIFACT_ROLES = ['odInputs', 'vtypes', 'trips', 'routes'] as const;

export type DemandArtifactRole = (typeof DEMAND_ARTIFACT_ROLES)[number];

export const DemandArtifactRoleSchema = z.enum(DEMAND_ARTIFACT_ROLES);

/** One S3 artifact of a `DemandRevisionManifest` (9.4), roles restricted to the four demand roles. */
export const DemandArtifactEntrySchema = z.strictObject({
  role: DemandArtifactRoleSchema,
  s3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  checksum: Sha256ChecksumSchema,
  bytes: boundedInt(0, 'MAX_ARTIFACT_BYTES'),
});

export type DemandArtifactEntry = z.infer<typeof DemandArtifactEntrySchema>;

/** The generator provenance of a synthetic demand build (9.5). */
const DemandGeneratorSchema = z.strictObject({
  name: boundedString('MAX_NAME_LENGTH', { min: 1 }),
  version: boundedString('MAX_VERSION_STRING_LENGTH', { min: 1 }),
});

/**
 * The `assumptions` object (24.34): the fixed method, the zone set revision the
 * trips were drawn from, the OD totals per vehicle class, the vTypes defaults
 * version, the time profile and the SUMO version. `method` is a literal and
 * `odTotalsByVehicleClass` a `PerClassCounts`.
 */
export const DemandAssumptionsSchema = z.strictObject({
  method: z.literal(DEMAND_GENERATION_METHOD),
  zoneSetRevisionId: ID_SCHEMAS.zones,
  odTotalsByVehicleClass: PerClassCountsSchema,
  vTypeDefaultsVersion: boundedString('MAX_VERSION_STRING_LENGTH', { min: 1 }),
  timeProfile: TimeProfileSchema,
  sumoVersion: boundedString('MAX_VERSION_STRING_LENGTH', {
    min: 1,
    pattern: SUMO_VERSION_PATTERN,
  }),
  /** Present exactly when the manifest `origin` is `DEFAULT` (RF-38, D-15). */
  defaultProfile: DefaultProfileSchema.optional(),
});

export type DemandAssumptions = z.infer<typeof DemandAssumptionsSchema>;

/**
 * The three trip counts carried in the totals and in each `byVehicleClass` entry
 * (24.35): `requestedTrips`, `routedTrips`, `unroutableTrips`, each a
 * non-negative integer. The balance `requested = routed + unroutable` is RF-25.
 */
export const RoutabilityCountsSchema = z.strictObject({
  requestedTrips: boundedInt(0, 'MAX_TRIP_COUNT'),
  routedTrips: boundedInt(0, 'MAX_TRIP_COUNT'),
  unroutableTrips: boundedInt(0, 'MAX_TRIP_COUNT'),
});

export type RoutabilityCounts = z.infer<typeof RoutabilityCountsSchema>;

/**
 * A map from each `VehicleClass` value to its `RoutabilityCounts`, as a
 * Strict_Object with one key per class and no other key (24.35), built from
 * `VEHICLE_CLASSES`.
 */
export const PerClassRoutabilitySchema = z.strictObject(
  Object.fromEntries(
    VEHICLE_CLASSES.map((vehicleClass) => [vehicleClass, RoutabilityCountsSchema]),
  ) as Record<(typeof VEHICLE_CLASSES)[number], typeof RoutabilityCountsSchema>,
);

export type PerClassRoutability = z.infer<typeof PerClassRoutabilitySchema>;

/**
 * The `routability` object (24.35): the totals, the per-class breakdown and the
 * list of unroutable trip IDs. The count balances are RF-25.
 */
export const RoutabilitySchema = z.strictObject({
  requestedTrips: boundedInt(0, 'MAX_TRIP_COUNT'),
  routedTrips: boundedInt(0, 'MAX_TRIP_COUNT'),
  unroutableTrips: boundedInt(0, 'MAX_TRIP_COUNT'),
  byVehicleClass: PerClassRoutabilitySchema,
  unroutableTripIds: boundedArray(
    boundedString('MAX_SUMO_ID_LENGTH', { min: 1 }),
    'MAX_UNROUTABLE_TRIP_IDS',
  ),
});

export type Routability = z.infer<typeof RoutabilitySchema>;

/** The `provenance` object (24.39): the correlation ID and the input fingerprint. */
export const DemandProvenanceSchema = z.strictObject({
  correlationId: UuidSchema,
  inputFingerprint: Sha256ChecksumSchema,
});

export type DemandProvenance = z.infer<typeof DemandProvenanceSchema>;

const DemandRevisionManifestBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('DemandRevisionManifest'),
  demandRevisionId: ID_SCHEMAS.demand,
  networkRevisionId: ID_SCHEMAS.net,
  zoneSetRevisionId: ID_SCHEMAS.zones,
  generator: DemandGeneratorSchema,
  seed: boundedInt(0, 'MAX_SEED'),
  timeWindow: TimeWindowSchema,
  tripCount: boundedInt(0, 'MAX_TRIP_COUNT'),
  assumptions: DemandAssumptionsSchema,
  routability: RoutabilitySchema,
  dataLabel: z.literal(SYNTHETIC_DEMAND),
  provenance: DemandProvenanceSchema,
  synthetic: z.literal(true),
  artifacts: boundedArray(DemandArtifactEntrySchema, 'MAX_ARTIFACTS'),
  createdAt: UtcTimestampSchema,
  ...originFields,
});

/** Reports a DUPLICATE issue at each later artifact that repeats an earlier `s3Key` (RF-28). */
function refineUniqueArtifactS3Keys(
  artifacts: readonly { readonly s3Key: string }[],
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  artifacts.forEach((artifact, index) => {
    if (seen.has(artifact.s3Key)) {
      addRefinementIssue(
        ctx,
        ['artifacts', index, 's3Key'],
        { fieldCode: 'DUPLICATE' },
        'Each artifact must have a distinct S3 key.',
      );
    } else {
      seen.add(artifact.s3Key);
    }
  });
}

/** Reports one `INVARIANT_VIOLATED` at `/artifacts` per demand role not present exactly once (RF-25). */
function refineDemandArtifactRoles(
  artifacts: readonly { readonly role: string }[],
  ctx: z.RefinementCtx,
): void {
  for (const role of DEMAND_ARTIFACT_ROLES) {
    if (artifacts.filter((artifact) => artifact.role === role).length !== 1) {
      addRefinementIssue(
        ctx,
        ['artifacts'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The manifest must have exactly one artifact per role.',
      );
    }
  }
}

/**
 * RF-25 routability balance (24.36): each `RoutabilityCounts` block has
 * `requestedTrips = routedTrips + unroutableTrips`; the totals equal the sum of
 * the per-class blocks for each of the three counts; and `tripCount` equals the
 * total `routedTrips`. Checks run in field order so the first mismatch is the
 * one a reader sees, and every path is inside `/routability` except `/tripCount`.
 */
function refineRoutabilityBalance(
  value: {
    readonly tripCount: number;
    readonly routability: Routability;
  },
  ctx: z.RefinementCtx,
): void {
  const { routability, tripCount } = value;

  // Each total balances: requested = routed + unroutable.
  if (routability.requestedTrips !== routability.routedTrips + routability.unroutableTrips) {
    addRefinementIssue(
      ctx,
      ['routability', 'requestedTrips'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'Requested trips must equal routed plus unroutable trips.',
    );
  }

  // Each per-class block balances.
  for (const vehicleClass of VEHICLE_CLASSES) {
    const counts = routability.byVehicleClass[vehicleClass];
    if (counts.requestedTrips !== counts.routedTrips + counts.unroutableTrips) {
      addRefinementIssue(
        ctx,
        ['routability', 'byVehicleClass', vehicleClass, 'requestedTrips'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'Requested trips must equal routed plus unroutable trips.',
      );
    }
  }

  // Totals equal the sum of the per-class blocks, for each of the three counts.
  const sum = (field: 'requestedTrips' | 'routedTrips' | 'unroutableTrips'): number =>
    VEHICLE_CLASSES.reduce(
      (acc, vehicleClass) => acc + routability.byVehicleClass[vehicleClass][field],
      0,
    );
  for (const field of ['requestedTrips', 'routedTrips', 'unroutableTrips'] as const) {
    if (routability[field] !== sum(field)) {
      addRefinementIssue(
        ctx,
        ['routability', field],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The total must equal the sum of the per-class counts.',
      );
    }
  }

  // tripCount equals routedTrips (no trip dropped without being counted).
  if (tripCount !== routability.routedTrips) {
    addRefinementIssue(
      ctx,
      ['tripCount'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'The trip count must equal the routed trips.',
    );
  }
}

/**
 * A `DemandRevisionManifest` (9.5, 24.33). `synthetic` is the literal `true`
 * (9.6) and `dataLabel` the literal `SYNTHETIC_DEMAND` (24.38), so no document in
 * major version 1 can describe demand as observed. RF-25: the routability counts
 * balance (24.36), `assumptions.zoneSetRevisionId` equals the top-level
 * `zoneSetRevisionId` (24.37), and exactly one artifact per demand role (24.40).
 * RF-28: `artifacts[].s3Key` is unique. The checks run in field order:
 * routability balance and `tripCount`, then `assumptions.zoneSetRevisionId`,
 * then the artifact roles, then the unique keys.
 */
export const DemandRevisionManifestSchema = DemandRevisionManifestBaseSchema.superRefine(
  (value, ctx) => {
    refineRoutabilityBalance(value, ctx);
    // RF-25: assumptions.zoneSetRevisionId equals the manifest zoneSetRevisionId (24.37).
    if (value.assumptions.zoneSetRevisionId !== value.zoneSetRevisionId) {
      addRefinementIssue(
        ctx,
        ['assumptions', 'zoneSetRevisionId'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The assumptions must reference the manifest zone set revision.',
      );
    }
    refineDemandArtifactRoles(value.artifacts, ctx);
    refineUniqueArtifactS3Keys(value.artifacts, ctx);
    // RF-37 and RF-38 (D-15): the version and the default profile follow `origin`.
    refineOrigin(value, ctx, false);
    if ((value.origin === 'DEFAULT') !== (value.assumptions.defaultProfile !== undefined)) {
      addRefinementIssue(
        ctx,
        ['assumptions', 'defaultProfile'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A default profile is present exactly when the origin is DEFAULT.',
      );
    }
    // RF-38 (DC-44 addendum): motorcycle fields need assumptions version 1.1.0 or later. Checked only
    // when the version is present; an absent one is already reported by `refineOrigin`.
    const profile = value.assumptions.defaultProfile;
    if (profile !== undefined && value.assumptionsVersion !== undefined) {
      if (
        profile.vehicleClassSplit.motorcycle !== undefined &&
        !assumptionsVersionAtLeast110(value.assumptionsVersion)
      ) {
        addRefinementIssue(
          ctx,
          ['assumptions', 'defaultProfile', 'vehicleClassSplit', 'motorcycle'],
          { fieldCode: 'INVARIANT_VIOLATED' },
          'A motorcycle share needs an assumptions version of 1.1.0 or later.',
        );
      }
      if (
        profile.motorcycleVehiclesPerHour !== undefined &&
        !assumptionsVersionAtLeast110(value.assumptionsVersion)
      ) {
        addRefinementIssue(
          ctx,
          ['assumptions', 'defaultProfile', 'motorcycleVehiclesPerHour'],
          { fieldCode: 'INVARIANT_VIOLATED' },
          'A motorcycle rate needs an assumptions version of 1.1.0 or later.',
        );
      }
    }
  },
);

export type DemandRevisionManifest = z.infer<typeof DemandRevisionManifestSchema>;
