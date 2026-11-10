// Comparison vocabulary (Requirements 5, 13; product.md D-02). The comparability
// fields, the comparison kinds, the per-metric better-direction map, the delta
// outcome set and the disclosure codes all have one definition here, so the
// `ComparisonResult` schema, its refinements and the evaluation agent agree on
// what each value means.
//
// Imports only `metrics.ts` (which imports nothing), to avoid a load cycle with
// `bounds.ts`.

import type { D02Metric } from './metrics.js';

/**
 * Comparability_Fields (5.1): the inputs that must match for a run pair to be
 * comparable. A `ComparisonResult.mismatches` entry's `field` is one of these,
 * and a mismatch on any of them blocks a causal claim. Identical order in TS and
 * Python.
 */
export const COMPARABILITY_FIELDS = Object.freeze([
  'networkRevisionId',
  'demandRevisionId',
  'seed',
  'durationSeconds',
  'sumoVersion',
] as const);

export type ComparabilityField = (typeof COMPARABILITY_FIELDS)[number];

/** The two comparison kinds (5.8): a street-change comparison or a demand comparison. */
export const COMPARISON_KINDS = Object.freeze(['STREET_CHANGE', 'DEMAND'] as const);

export type ComparisonKind = (typeof COMPARISON_KINDS)[number];

/** The direction that counts as better for a metric (13.7): `LOWER` or `HIGHER`. */
export type BetterDirection = 'LOWER' | 'HIGHER';

/**
 * The better direction of each D-02 metric (13.7), one key per metric in
 * `D02_METRICS` order and no other key. `throughputVehicles` improves when it
 * rises; every other metric improves when it falls. `DeltaEntry.betterDirection`
 * must equal `BETTER_DIRECTION[metric]` (RF-32).
 */
export const BETTER_DIRECTION: Readonly<Record<D02Metric, BetterDirection>> = Object.freeze({
  meanTravelTimeSeconds: 'LOWER',
  meanWaitingTimeSeconds: 'LOWER',
  totalDelaySeconds: 'LOWER',
  throughputVehicles: 'HIGHER',
  meanStopCount: 'LOWER',
});

/** The three delta outcomes (13.1): the candidate improved, regressed, or is unchanged. */
export const DELTA_OUTCOMES = Object.freeze(['IMPROVED', 'REGRESSED', 'UNCHANGED'] as const);

export type DeltaOutcome = (typeof DELTA_OUTCOMES)[number];

/** The role of a run inside a comparison (5.12): the baseline or a candidate. */
export const COMPARISON_ROLES = Object.freeze(['BASELINE', 'CANDIDATE'] as const);

export type ComparisonRole = (typeof COMPARISON_ROLES)[number];

/**
 * The disclosure codes (5.9): a comparison may disclose that two runs share a
 * scenario version, or that their unroutable-trip counts differ. The
 * `disclosures` array is a union discriminated on `code`.
 */
export const DISCLOSURE_CODES = Object.freeze([
  'SAME_SCENARIO_VERSION',
  'UNROUTABLE_TRIPS_DIFFER',
] as const);

export type DisclosureCode = (typeof DISCLOSURE_CODES)[number];

/** The single comparison limitation code (5.11): a comparison over one seed. */
export const LIMITATION_CODES = Object.freeze(['SINGLE_SEED'] as const);
export type LimitationCode = (typeof LIMITATION_CODES)[number];
/**
 * @deprecated Use `LIMITATION_CODES` (scenario-comparison CR-05, DC-31). Kept as an
 * alias so existing consumers keep compiling; it is the same frozen array.
 */
export const COMPARISON_LIMITATION_CODES = LIMITATION_CODES;
/** @deprecated Use `LimitationCode`. */
export type ComparisonLimitationCode = LimitationCode;

/**
 * The version of the deterministic delta algorithm (CR-05). The comparison service
 * records it, and it changes whenever the arithmetic, rounding or outcome rules change,
 * so a stored result can be tied to the algorithm that produced it.
 */
export const COMPARISON_ALGORITHM_VERSION = '1' as const;

/**
 * Demand_Comparability_Fields (CR-05): the fields that decide a DEMAND comparison, in
 * the order of the glossary. Unlike `COMPARABILITY_FIELDS` it names
 * `interventionsChecksum` (the patch set must be identical); `demandRevisionId` is the
 * dimension under test.
 */
export const DEMAND_COMPARABILITY_FIELDS = Object.freeze([
  'networkRevisionId',
  'interventionsChecksum',
  'demandRevisionId',
  'seed',
  'durationSeconds',
  'sumoVersion',
] as const);
export type DemandComparabilityField = (typeof DEMAND_COMPARABILITY_FIELDS)[number];

/**
 * Why a delta carries no `deltaPercent` (CR-04, DC-31): the baseline is zero, or the
 * percentage is not finite or exceeds `MAX_DELTA_PERCENT`.
 */
export const DELTA_PERCENT_REASONS = Object.freeze(['ZERO_BASELINE', 'OUT_OF_RANGE'] as const);
export type DeltaPercentReason = (typeof DELTA_PERCENT_REASONS)[number];
