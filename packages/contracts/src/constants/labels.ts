// Data labels and the synthetic-demand limitation text (product.md truthfulness
// rules 1 and 2; Requirements 10.10, 15.4, 24.4).

export const SIMULATED = 'SIMULATED' as const;
export const SYNTHETIC_DEMAND = 'SYNTHETIC_DEMAND' as const;

/**
 * Label of a run record seeded by the Fallback_Seeder from a stored, previously
 * completed run (infrastructure-security Requirement 7.5, A-09). It is carried in
 * addition to `SIMULATED` and `SYNTHETIC_DEMAND`, so it is not part of
 * `DATA_LABELS`, the set every `ResultManifest` and `ComparisonResult` must hold.
 */
export const PRECOMPUTED = 'PRECOMPUTED' as const;

/** Labels that `ResultManifest` and `ComparisonResult` must both carry (10.10). */
export const DATA_LABELS = Object.freeze([SIMULATED, SYNTHETIC_DEMAND] as const);

export type DataLabel = (typeof DATA_LABELS)[number];

/**
 * `en-US` text that at least one `EvaluationReport.limitations` entry must start
 * with (15.4). The entry may continue with locale or context text.
 */
export const SYNTHETIC_DEMAND_LIMITATION =
  'Demand is synthetic: OD volumes are assumptions, not observed traffic. Do not infer measured city effects.' as const;
