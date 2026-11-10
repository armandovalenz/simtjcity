// ComparisonResult and its embedded entries (Requirements 1.1, 5.1–5.15,
// 13.1–13.9; design "Comparison and AI", DC-15, RF-05, RF-06, RF-29 to RF-32).
// A `ComparisonResult` makes an incomparable run pair impossible to present as
// compared: when `comparable` is false the `deltas` array is empty and the
// `mismatches` array names what differs, and when it is true the `mismatches`
// array is empty. Every displayed delta equals `candidate - baseline` within a
// relative tolerance, and every `outcome` is derived from the stored `delta` by
// exact sign, so the shape and the number agree.
//
// Refinements:
// - RF-05 (5.4–5.7, 13.5): `comparable` couples `deltas`/`mismatches`; the
//   baseline is not a candidate; `comparisonRunIds` is unique; every
//   `candidateRunId` and `mismatches[].runId` is in `comparisonRunIds`.
// - RF-06 (13.2–13.4): per delta, `delta` = candidate − baseline within
//   `DELTA_RELATIVE_TOLERANCE` × max(1, |baseline|); `deltaPercent` is null iff
//   baseline is 0, else delta/baseline×100 within the same tolerance scaled by
//   100; `unit` = `METRIC_UNITS[metric]`. CR-04 / DC-31: a percentage that is not
//   finite or exceeds `MAX_DELTA_PERCENT` is declared, not clamped:
//   `deltaPercent` null with `deltaPercentReason` `OUT_OF_RANGE`.
// - RF-29 (5.10): every `disclosures[].runId` is in `comparisonRunIds`.
// - RF-30 (5.13): `provenance` holds exactly one BASELINE whose `runId` equals
//   `baselineRunId` and exactly one CANDIDATE per `comparisonRunIds` member,
//   even when `comparable` is false.
// - RF-31 (5.15): `demandTotals` is present iff `comparisonKind` is DEMAND, and
//   its entry run IDs are unique and equal, as a set, to the provenance run IDs.
// - RF-32 (13.8, 13.9): per delta, `betterDirection` = `BETTER_DIRECTION[metric]`
//   and `outcome` follows the exact sign of `delta` (`-0` counts as 0, DC-15).

import { z } from 'zod';
import {
  BETTER_DIRECTION,
  COMPARABILITY_FIELDS,
  COMPARISON_KINDS,
  COMPARISON_ROLES,
  DELTA_OUTCOMES,
  DELTA_PERCENT_REASONS,
  LIMITATION_CODES,
  type BetterDirection,
  type DeltaOutcome,
} from '../constants/comparison.js';
import { DATA_LABELS } from '../constants/labels.js';
import { D02_METRICS, METRIC_UNITS } from '../constants/metrics.js';
import { DELTA_RELATIVE_TOLERANCE, MAX_DELTA_PERCENT } from '../constants/bounds.js';
import { BOUND_META_KEY } from '../primitives/bounded.js';
import { boundedArray, boundedInt, boundedString } from '../primitives/bounded.js';
import { Sha256ChecksumSchema } from '../primitives/checksum.js';
import { ID_SCHEMAS, UuidSchema, VersionIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import { PerClassCountsSchema, RoutabilityCountsSchema } from '../demand/demand-builds.js';

// ---------------------------------------------------------------------------
// Shared enums
// ---------------------------------------------------------------------------

/** The comparison `comparisonKind` enum: `STREET_CHANGE` or `DEMAND` (5.8). */
export const ComparisonKindSchema = z.enum(COMPARISON_KINDS);

/** A Comparability_Field: one of the five inputs that must match to compare (5.1, 5.3). */
export const ComparabilityFieldSchema = z.enum(COMPARABILITY_FIELDS);

/** A D-02 metric name (13.1). */
export const ComparisonMetricSchema = z.enum(D02_METRICS);

/** The better direction of a metric (13.1): `LOWER` or `HIGHER`. */
export const BetterDirectionSchema = z.enum(['LOWER', 'HIGHER']);

/** The delta outcome (13.1): `IMPROVED`, `REGRESSED` or `UNCHANGED`. */
export const DeltaOutcomeSchema = z.enum(DELTA_OUTCOMES);

/** The run role in provenance (5.12): `BASELINE` or `CANDIDATE`. */
export const ComparisonRoleSchema = z.enum(COMPARISON_ROLES);

/** A metric unit: `seconds`, `vehicles` or `stops` (10.11). RF-06 ties it to the metric. */
export const MetricUnitSchema = z.enum(['seconds', 'vehicles', 'stops']);

/** A data label: `SIMULATED` or `SYNTHETIC_DEMAND` (10.10). */
const DataLabelSchema = z.enum(DATA_LABELS);

/**
 * A `sumoVersion` form `^[0-9]+\.[0-9]+\.[0-9]+`, the same pattern a
 * `ResultManifest` uses (5.12). A placeholder such as `RECORD_ACTUAL_VERSION`
 * fails the pattern; a prefix match accepts `1.20.0+build`.
 */
const SUMO_VERSION_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+/;
const SumoVersionSchema = boundedString('MAX_VERSION_STRING_LENGTH', {
  min: 1,
  pattern: SUMO_VERSION_PATTERN,
});

/**
 * A finite signed metric value (13.1). Zod 4 numbers reject NaN and ±Infinity,
 * so a delta or a metric value is always a finite number. It carries no maximum,
 * so the schema walk needs no `x-simtj-bound` here (20.2 applies to maxima).
 */
const finiteNumber = (): z.ZodNumber => z.number();

// ---------------------------------------------------------------------------
// Mismatch (5.3)
// ---------------------------------------------------------------------------

/**
 * A mismatch value (5.3): a comparability field value, typed as a bounded string
 * or an integer. `networkRevisionId`, `demandRevisionId` and `sumoVersion` are
 * strings; `seed` and `durationSeconds` are integers. The union covers both so a
 * mismatch records the actual differing values.
 */
const MismatchValueSchema = z.union([
  boundedString('MAX_SUMO_ID_LENGTH', { min: 1 }),
  boundedInt(0, 'MAX_SEED'),
]);

/**
 * One `mismatches` entry (5.3): the run whose input differs, the comparability
 * `field`, and the two values. Strict, so any other key is rejected.
 */
export const ComparisonMismatchSchema = z.strictObject({
  runId: ID_SCHEMAS.run,
  field: ComparabilityFieldSchema,
  baselineValue: MismatchValueSchema,
  candidateValue: MismatchValueSchema,
});

export type ComparisonMismatch = z.infer<typeof ComparisonMismatchSchema>;

// ---------------------------------------------------------------------------
// DeltaEntry (13.1)
// ---------------------------------------------------------------------------

/**
 * One `deltas` entry (13.1): the candidate run, the D-02 metric, its unit, the
 * baseline and candidate values, the signed `delta`, the `deltaPercent` (null
 * when baseline is 0), the `betterDirection` and the `outcome`. The value fields
 * keep the names `baseline` and `candidate` (SC-1). RF-06 and RF-32 run on the
 * enclosing `ComparisonResult` so the per-entry paths are `/deltas/{k}/...`.
 */
/** Why a delta has no `deltaPercent` (CR-04, DC-31): `ZERO_BASELINE` or `OUT_OF_RANGE`. */
export const DeltaPercentReasonSchema = z.enum(DELTA_PERCENT_REASONS);

/**
 * A finite signed percentage with magnitude at most `MAX_DELTA_PERCENT` (CR-04).
 * The bound is symmetric, so it names the constant once through `x-simtj-bound`.
 */
const deltaPercentNumber = (): z.ZodNumber =>
  z
    .number()
    .min(-MAX_DELTA_PERCENT)
    .max(MAX_DELTA_PERCENT)
    .meta({ [BOUND_META_KEY]: 'MAX_DELTA_PERCENT' });

export const DeltaEntrySchema = z.strictObject({
  candidateRunId: ID_SCHEMAS.run,
  metric: ComparisonMetricSchema,
  unit: MetricUnitSchema,
  baseline: finiteNumber(),
  candidate: finiteNumber(),
  delta: finiteNumber(),
  deltaPercent: deltaPercentNumber().nullable(),
  // Present only when `deltaPercent` is null and the reason is known (CR-04, DC-31).
  // Optional so a producer that predates it (baseline 0, no reason) stays valid.
  deltaPercentReason: DeltaPercentReasonSchema.optional(),
  betterDirection: BetterDirectionSchema,
  outcome: DeltaOutcomeSchema,
});

export type DeltaEntry = z.infer<typeof DeltaEntrySchema>;

// ---------------------------------------------------------------------------
// ComparisonDisclosure (5.9)
// ---------------------------------------------------------------------------

// The routability counts inside an `UNROUTABLE_TRIPS_DIFFER` disclosure (5.9)
// are the same `{ requestedTrips, routedTrips, unroutableTrips }` shape the
// demand manifest uses, so the disclosure reuses `RoutabilityCountsSchema`. The
// counts are reported as given; 5.9 does not require
// `requestedTrips = routedTrips + unroutableTrips` here (RF-25 enforces it at
// the source).

/** `SAME_SCENARIO_VERSION` disclosure (5.9): `{ code, runId }`. */
export const SameScenarioVersionDisclosureSchema = z.strictObject({
  code: z.literal('SAME_SCENARIO_VERSION'),
  runId: ID_SCHEMAS.run,
});

/** `UNROUTABLE_TRIPS_DIFFER` disclosure (5.9): `{ code, runId, baseline, candidate }`. */
export const UnroutableTripsDifferDisclosureSchema = z.strictObject({
  code: z.literal('UNROUTABLE_TRIPS_DIFFER'),
  runId: ID_SCHEMAS.run,
  baseline: RoutabilityCountsSchema,
  candidate: RoutabilityCountsSchema,
});

/**
 * A `ComparisonDisclosure` (5.9), discriminated on `code` over `DISCLOSURE_CODES`.
 * An unknown `code` fails the discriminator; the adapter reports INVALID_ENUM at
 * `/code`. The generator emits `discriminator: { propertyName: "code" }`.
 */
export const ComparisonDisclosureSchema = z.discriminatedUnion('code', [
  SameScenarioVersionDisclosureSchema,
  UnroutableTripsDifferDisclosureSchema,
]);

export type ComparisonDisclosure = z.infer<typeof ComparisonDisclosureSchema>;

// ---------------------------------------------------------------------------
// ComparisonLimitation (5.11)
// ---------------------------------------------------------------------------

/**
 * A `ComparisonLimitation` (5.11): `{ code: "SINGLE_SEED", seed }`. A comparison
 * over a single seed discloses the seed it used. Strict.
 */
export const ComparisonLimitationSchema = z.strictObject({
  code: z.literal(LIMITATION_CODES[0]),
  seed: boundedInt(0, 'MAX_SEED'),
});

export type ComparisonLimitation = z.infer<typeof ComparisonLimitationSchema>;

// ---------------------------------------------------------------------------
// ComparisonProvenanceEntry (5.12)
// ---------------------------------------------------------------------------

/**
 * One `provenance` entry (5.12): the full lineage of a run in the comparison —
 * its role, scenario, version, result keys, checksums, fingerprint, network and
 * demand revisions, seed, duration and SUMO version. The S3 keys are bounded by
 * MAX_S3_KEY_LENGTH; the checksums are `sha256:<64 hex>`. Strict.
 */
export const ComparisonProvenanceEntrySchema = z.strictObject({
  runId: ID_SCHEMAS.run,
  role: ComparisonRoleSchema,
  scenarioId: ID_SCHEMAS.scn,
  scenarioVersionId: VersionIdSchema,
  resultManifestS3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  metricsKey: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  metricsChecksum: Sha256ChecksumSchema,
  runFingerprint: Sha256ChecksumSchema,
  networkRevisionId: ID_SCHEMAS.net,
  demandRevisionId: ID_SCHEMAS.demand,
  seed: boundedInt(0, 'MAX_SEED'),
  durationSeconds: boundedInt('MIN_RUN_DURATION_SECONDS', 'MAX_RUN_DURATION_SECONDS'),
  sumoVersion: SumoVersionSchema,
});

export type ComparisonProvenanceEntry = z.infer<typeof ComparisonProvenanceEntrySchema>;

// ---------------------------------------------------------------------------
// DemandTotalsEntry (5.14)
// ---------------------------------------------------------------------------

/**
 * One `demandTotals` entry (5.14): a run's demand lineage and the OD totals per
 * vehicle class. `odTotalsByVehicleClass` is a `PerClassCounts` (one integer per
 * `VehicleClass`, no `bus` key). Strict.
 */
export const DemandTotalsEntrySchema = z.strictObject({
  runId: ID_SCHEMAS.run,
  demandRevisionId: ID_SCHEMAS.demand,
  zoneSetRevisionId: ID_SCHEMAS.zones,
  manifestS3Key: boundedString('MAX_S3_KEY_LENGTH', { min: 1 }),
  manifestChecksum: Sha256ChecksumSchema,
  odTotalsByVehicleClass: PerClassCountsSchema,
});

export type DemandTotalsEntry = z.infer<typeof DemandTotalsEntrySchema>;

// ---------------------------------------------------------------------------
// ComparisonResult (5.2) with RF-05, RF-06, RF-29 to RF-32
// ---------------------------------------------------------------------------

const ComparisonResultBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('ComparisonResult'),
  comparisonId: ID_SCHEMAS.cmp,
  projectId: ID_SCHEMAS.prj,
  comparisonKind: ComparisonKindSchema,
  baselineRunId: ID_SCHEMAS.run,
  comparisonRunIds: boundedArray(ID_SCHEMAS.run, 'MAX_COMPARISON_RUNS', 1),
  comparable: z.boolean(),
  mismatches: boundedArray(ComparisonMismatchSchema, 'MAX_MISMATCHES'),
  deltas: boundedArray(DeltaEntrySchema, 'MAX_DELTAS'),
  disclosures: boundedArray(ComparisonDisclosureSchema, 'MAX_DISCLOSURES'),
  limitations: boundedArray(ComparisonLimitationSchema, 'MAX_COMPARISON_LIMITATIONS'),
  provenance: boundedArray(ComparisonProvenanceEntrySchema, 'MAX_COMPARISON_PARTICIPANTS', 2),
  demandTotals: boundedArray(DemandTotalsEntrySchema, 'MAX_COMPARISON_PARTICIPANTS', 1).optional(),
  labels: boundedArray(DataLabelSchema, 'MAX_DATA_LABELS'),
  correlationId: UuidSchema,
  createdAt: UtcTimestampSchema,
});

/** `-0` counts as `0`: normalize a signed zero so the exact sign of `delta` is stable (DC-15). */
function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

/** The expected `outcome` for a `delta` and its `betterDirection` (13.9, RF-32, DC-15). */
function expectedOutcome(delta: number, betterDirection: BetterDirection): DeltaOutcome {
  const d = normalizeZero(delta);
  if (d === 0) return 'UNCHANGED';
  if ((d < 0 && betterDirection === 'LOWER') || (d > 0 && betterDirection === 'HIGHER')) {
    return 'IMPROVED';
  }
  return 'REGRESSED';
}

/** The absolute tolerance for a delta against `candidate - baseline` (RF-06). */
function deltaTolerance(baseline: number): number {
  return DELTA_RELATIVE_TOLERANCE * Math.max(1, Math.abs(baseline));
}

/**
 * The `ComparisonResult` Contract (5.2) with RF-05, RF-06, RF-29, RF-30, RF-31
 * and RF-32 applied in refinement-register order. Each refinement emits the
 * paths listed in the design's register; a well-formed base document that
 * violates several rules reports one issue per violated rule.
 */
export const ComparisonResultSchema = ComparisonResultBaseSchema.superRefine((value, ctx) => {
  const comparisonRunIdSet = new Set(value.comparisonRunIds);

  // --- RF-05 (5.4–5.7, 13.5) -----------------------------------------------
  // comparable couples deltas and mismatches.
  if (value.comparable) {
    if (value.mismatches.length > 0) {
      addRefinementIssue(
        ctx,
        ['mismatches'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A comparable result must have no mismatches.',
      );
    }
  } else {
    if (value.deltas.length > 0) {
      addRefinementIssue(
        ctx,
        ['deltas'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'An incomparable result must have no deltas.',
      );
    }
    if (value.mismatches.length === 0) {
      addRefinementIssue(
        ctx,
        ['mismatches'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'An incomparable result must name at least one mismatch.',
      );
    }
  }

  // comparisonRunIds unique, and the baseline is not among them.
  const seenRunIds = new Set<string>();
  value.comparisonRunIds.forEach((runId, index) => {
    if (runId === value.baselineRunId) {
      addRefinementIssue(
        ctx,
        ['comparisonRunIds', index],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The baseline run is not a candidate.',
      );
    } else if (seenRunIds.has(runId)) {
      addRefinementIssue(
        ctx,
        ['comparisonRunIds', index],
        { fieldCode: 'DUPLICATE' },
        'Each candidate run is listed once.',
      );
    } else {
      seenRunIds.add(runId);
    }
  });

  // Every delta's candidateRunId is a candidate.
  value.deltas.forEach((delta, index) => {
    if (!comparisonRunIdSet.has(delta.candidateRunId)) {
      addRefinementIssue(
        ctx,
        ['deltas', index, 'candidateRunId'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A delta references a run that is not a candidate.',
      );
    }
  });

  // Every mismatch's runId is a candidate.
  value.mismatches.forEach((mismatch, index) => {
    if (!comparisonRunIdSet.has(mismatch.runId)) {
      addRefinementIssue(
        ctx,
        ['mismatches', index, 'runId'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A mismatch references a run that is not a candidate.',
      );
    }
  });

  // --- RF-06 (13.2–13.4) and RF-32 (13.8, 13.9), per delta -----------------
  value.deltas.forEach((delta, index) => {
    // RF-06: delta equals candidate - baseline within the relative tolerance.
    const tolerance = deltaTolerance(delta.baseline);
    if (Math.abs(delta.delta - (delta.candidate - delta.baseline)) > tolerance) {
      addRefinementIssue(
        ctx,
        ['deltas', index, 'delta'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The delta must equal candidate minus baseline.',
      );
    }

    // RF-06 + CR-04: deltaPercent is null iff baseline is 0 or the percentage is not
    // representable (non-finite or beyond MAX_DELTA_PERCENT); else delta/baseline*100.
    // `deltaPercentReason`, when present, says which, and only with a null percent.
    const percentPath = ['deltas', index, 'deltaPercent'];
    const reasonPath = ['deltas', index, 'deltaPercentReason'];
    if (delta.deltaPercent !== null) {
      if (delta.deltaPercentReason !== undefined) {
        addRefinementIssue(
          ctx,
          reasonPath,
          { fieldCode: 'INVARIANT_VIOLATED' },
          'A delta percent reason is only allowed when the delta percent is null.',
        );
      }
      if (delta.baseline === 0) {
        addRefinementIssue(
          ctx,
          percentPath,
          { fieldCode: 'INVARIANT_VIOLATED' },
          'The delta percent must be null when the baseline is zero.',
        );
      } else {
        const expectedPercent = (delta.delta / delta.baseline) * 100;
        const percentTolerance = deltaTolerance(delta.baseline) * 100;
        if (Math.abs(delta.deltaPercent - expectedPercent) > percentTolerance) {
          addRefinementIssue(
            ctx,
            percentPath,
            { fieldCode: 'INVARIANT_VIOLATED' },
            'The delta percent must equal delta over baseline times 100.',
          );
        }
      }
    } else if (delta.baseline === 0) {
      if (delta.deltaPercentReason !== undefined && delta.deltaPercentReason !== 'ZERO_BASELINE') {
        addRefinementIssue(
          ctx,
          reasonPath,
          { fieldCode: 'INVARIANT_VIOLATED' },
          'A zero baseline has the reason ZERO_BASELINE.',
        );
      }
    } else {
      const expectedPercent = (delta.delta / delta.baseline) * 100;
      const representable =
        Number.isFinite(expectedPercent) && Math.abs(expectedPercent) <= MAX_DELTA_PERCENT;
      if (delta.deltaPercentReason !== 'OUT_OF_RANGE') {
        // Null with a non-zero baseline must be declared OUT_OF_RANGE, never left bare.
        addRefinementIssue(
          ctx,
          delta.deltaPercentReason === undefined ? percentPath : reasonPath,
          { fieldCode: 'INVARIANT_VIOLATED' },
          'The delta percent must be present when the baseline is non-zero, or declared OUT_OF_RANGE.',
        );
      } else if (representable) {
        addRefinementIssue(
          ctx,
          percentPath,
          { fieldCode: 'INVARIANT_VIOLATED' },
          'The delta percent is representable and must not be omitted.',
        );
      }
    }
    // RF-06: unit equals METRIC_UNITS[metric].
    if (delta.unit !== METRIC_UNITS[delta.metric]) {
      addRefinementIssue(
        ctx,
        ['deltas', index, 'unit'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The unit must match the metric.',
      );
    }

    // RF-32: betterDirection equals BETTER_DIRECTION[metric].
    const expectedDirection = BETTER_DIRECTION[delta.metric];
    if (delta.betterDirection !== expectedDirection) {
      addRefinementIssue(
        ctx,
        ['deltas', index, 'betterDirection'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The better direction must match the metric.',
      );
    }

    // RF-32: outcome follows the exact sign of delta (-0 counts as 0, DC-15).
    if (delta.outcome !== expectedOutcome(delta.delta, expectedDirection)) {
      addRefinementIssue(
        ctx,
        ['deltas', index, 'outcome'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The outcome must follow the sign of the delta.',
      );
    }
  });

  // --- RF-29 (5.10): every disclosure runId is a candidate -----------------
  value.disclosures.forEach((disclosure, index) => {
    if (!comparisonRunIdSet.has(disclosure.runId)) {
      addRefinementIssue(
        ctx,
        ['disclosures', index, 'runId'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A disclosure references a run that is not a candidate.',
      );
    }
  });

  // --- RF-30 (5.13): provenance holds one BASELINE and one CANDIDATE per run.
  // Walk the entries in order; the first failing entry is reported at its index,
  // else a missing baseline or candidate is reported at `/provenance`.
  let baselineSeen = false;
  const candidatesSeen = new Set<string>();
  let provenanceFailedAt = -1;
  for (let index = 0; index < value.provenance.length; index += 1) {
    const entry = value.provenance[index];
    if (entry === undefined) continue;
    if (entry.role === 'BASELINE') {
      if (baselineSeen || entry.runId !== value.baselineRunId) {
        provenanceFailedAt = index;
        break;
      }
      baselineSeen = true;
    } else {
      if (!comparisonRunIdSet.has(entry.runId) || candidatesSeen.has(entry.runId)) {
        provenanceFailedAt = index;
        break;
      }
      candidatesSeen.add(entry.runId);
    }
  }
  if (provenanceFailedAt >= 0) {
    addRefinementIssue(
      ctx,
      ['provenance', provenanceFailedAt],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'The provenance entry is not a valid baseline or candidate.',
    );
  } else if (!baselineSeen || candidatesSeen.size !== comparisonRunIdSet.size) {
    addRefinementIssue(
      ctx,
      ['provenance'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'Provenance must hold the baseline and every candidate.',
    );
  }

  // --- RF-31 (5.15): demandTotals present iff DEMAND; run IDs match provenance.
  const isDemand = value.comparisonKind === 'DEMAND';
  if (isDemand && value.demandTotals === undefined) {
    addRefinementIssue(
      ctx,
      ['demandTotals'],
      { fieldCode: 'REQUIRED' },
      'A demand comparison must have demand totals.',
    );
  } else if (!isDemand && value.demandTotals !== undefined) {
    addRefinementIssue(
      ctx,
      ['demandTotals'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'A street-change comparison must have no demand totals.',
    );
  } else if (value.demandTotals !== undefined) {
    // Entry runIds unique and equal, as a set, to the provenance run IDs.
    const provenanceRunIds = new Set(value.provenance.map((entry) => entry.runId));
    const seenDemandRunIds = new Set<string>();
    let demandRunIdsMatch = true;
    for (let index = 0; index < value.demandTotals.length; index += 1) {
      const entry = value.demandTotals[index];
      if (entry === undefined) continue;
      if (seenDemandRunIds.has(entry.runId) || !provenanceRunIds.has(entry.runId)) {
        addRefinementIssue(
          ctx,
          ['demandTotals', index, 'runId'],
          { fieldCode: 'INVARIANT_VIOLATED' },
          'A demand total references a run outside the provenance, or repeats one.',
        );
        demandRunIdsMatch = false;
      } else {
        seenDemandRunIds.add(entry.runId);
      }
    }
    if (demandRunIdsMatch && seenDemandRunIds.size !== provenanceRunIds.size) {
      addRefinementIssue(
        ctx,
        ['demandTotals'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'Demand totals must hold one entry per provenance run.',
      );
    }
  }
});

export type ComparisonResult = z.infer<typeof ComparisonResultSchema>;
