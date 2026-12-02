// The `EvaluationReport` Contract and `checkReportAgainstComparison` (Requirements
// 1.1, 15.1-15.8; design "Comparison and AI", RF-06, RF-13, DC-14). The
// evaluation product agent writes a report whose numbers are copied from a
// computed `ComparisonResult`: `numericDeltasSource` is fixed to the literal
// `computed-tool` (15.7), and `checkReportAgainstComparison` proves the report's
// `comparisonId`, `comparisonKind`, `comparable` flag and every finding against
// the referenced `ComparisonResult`, so the narrative can never substitute for
// the numbers (15.5, 15.8).
//
// DC-33 (ai-evaluation-agent X-02) adds optional fields: per finding `outcome`; per
// report `numericDeltasRef`, `goal`, `locale`, `scenarioVersionIds`,
// `comparabilityNotes`, `caveats`, `recommendation`, `modelId`, `promptVersion`
// and `toolSetVersion`. They are optional so every report written before the change
// still parses; the evaluation worker's guard requires the ones the report must
// carry. When present they are tied to the rest of the report (RF-DC33-*).
//
// Refinements:
// - RF-06 (13.2-13.4) on findings: per finding, `delta` = candidate - baseline
//   within `DELTA_RELATIVE_TOLERANCE` × max(1, |baseline|), and `unit` =
//   `METRIC_UNITS[metric]`. A finding carries no `deltaPercent`, so only the
//   `delta` and `unit` parts of RF-06 apply (15.2).
// - RF-13 (15.2-15.4): `comparable` false ⇒ `findings` empty; each finding's
//   `evidenceRunIds` contains `baselineRunId` and `candidateRunId`; at least one
//   `limitations` entry starts with `SYNTHETIC_DEMAND_LIMITATION` (the entry may
//   continue with locale or context text, 15.4 as amended); every finding's
//   `candidateRunId` is in `comparisonRunIds`.

import { z } from 'zod';
import {
  BETTER_DIRECTION,
  COMPARISON_KINDS,
  DELTA_OUTCOMES,
  type BetterDirection,
  type DeltaOutcome,
} from '../constants/comparison.js';
import { SYNTHETIC_DEMAND_LIMITATION } from '../constants/labels.js';
import { D02_METRICS, METRIC_UNITS } from '../constants/metrics.js';
import { DELTA_RELATIVE_TOLERANCE, MAX_TEXT_ITEM_LENGTH } from '../constants/bounds.js';
import { boundedArray, boundedString } from '../primitives/bounded.js';
import { PlanningGoalSchema, PlanningLocaleSchema } from './planning.js';
import { RecommendationTargetSchema } from './recommendation-target.js';
import { ID_SCHEMAS, UuidSchema, VersionIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { UtcTimestampSchema } from '../primitives/time.js';
import type { ComparisonResult } from '../comparison/comparison-result.js';

// ---------------------------------------------------------------------------
// Shared enums
// ---------------------------------------------------------------------------

/** The report `comparisonKind` enum: `STREET_CHANGE` or `DEMAND` (15.1, 5.8). */
export const EvaluationComparisonKindSchema = z.enum(COMPARISON_KINDS);

/** A D-02 metric name (15.2). */
const FindingMetricSchema = z.enum(D02_METRICS);

/** A metric unit: `seconds`, `vehicles` or `stops` (10.11). RF-06 ties it to the metric. */
const FindingUnitSchema = z.enum(['seconds', 'vehicles', 'stops']);

/**
 * A finite signed metric value (15.2). Zod 4 numbers reject NaN and ±Infinity,
 * so a baseline, candidate or delta is always a finite number. It carries no
 * maximum, so the schema walk needs no `x-simtj-bound` here (20.2 applies to
 * maxima).
 */
const finiteNumber = (): z.ZodNumber => z.number();

// ---------------------------------------------------------------------------
// Finding (15.2)
// ---------------------------------------------------------------------------

/**
 * One `findings` entry (15.2): the D-02 `metric`, the `candidateRunId`, the
 * `baseline` and `candidate` values, the signed `delta`, the `unit` and the
 * `evidenceRunIds`. The evidence list is unique and holds 2 to
 * MAX_COMPARISON_PARTICIPANTS run IDs; RF-13 then checks it contains the
 * report's baseline and candidate runs. Strict, so any other key is rejected.
 * RF-06 and RF-13 run on the enclosing `EvaluationReport`, so the per-entry
 * paths are `/findings/{k}/...`.
 */
export const EvaluationFindingSchema = z.strictObject({
  metric: FindingMetricSchema,
  candidateRunId: ID_SCHEMAS.run,
  baseline: finiteNumber(),
  candidate: finiteNumber(),
  delta: finiteNumber(),
  unit: FindingUnitSchema,
  evidenceRunIds: boundedArray(ID_SCHEMAS.run, 'MAX_COMPARISON_PARTICIPANTS', 2),
  /**
   * DC-33: `IMPROVED`, `REGRESSED` or `UNCHANGED`, copied from the matching
   * `ComparisonResult` delta entry. When present it follows the exact sign of
   * `delta` and `BETTER_DIRECTION[metric]` (RF-32 rule, `-0` counts as 0).
   */
  outcome: z.enum(DELTA_OUTCOMES).optional(),
});

export type EvaluationFinding = z.infer<typeof EvaluationFindingSchema>;

// ---------------------------------------------------------------------------
// EvaluationReport (15.1) with RF-06 on findings and RF-13
// ---------------------------------------------------------------------------

const EvaluationReportBaseSchema = z.strictObject({
  schemaVersion: schemaVersionField('EvaluationReport'),
  reportId: ID_SCHEMAS.rep,
  projectId: ID_SCHEMAS.prj,
  comparisonId: ID_SCHEMAS.cmp,
  comparisonKind: EvaluationComparisonKindSchema,
  baselineRunId: ID_SCHEMAS.run,
  comparisonRunIds: boundedArray(ID_SCHEMAS.run, 'MAX_COMPARISON_RUNS', 1),
  comparable: z.boolean(),
  findings: boundedArray(EvaluationFindingSchema, 'MAX_FINDINGS'),
  numericDeltasSource: z.literal('computed-tool'),
  narrative: boundedString('MAX_NARRATIVE_LENGTH'),
  limitations: boundedArray(
    boundedString('MAX_TEXT_ITEM_LENGTH', { min: 1 }),
    'MAX_LIMITATIONS',
    1,
  ),
  correlationId: UuidSchema,
  createdAt: UtcTimestampSchema,
  // --- DC-33 additions, all optional -----------------------------------------
  /** The `comparisonId` the numbers were computed under; equals `comparisonId` when present. */
  numericDeltasRef: ID_SCHEMAS.cmp.optional(),
  /** The goal the request named, or `null` for a request sent without one. */
  goal: PlanningGoalSchema.nullable().optional(),
  /** The language of `narrative`, `caveats` and `recommendation`. */
  locale: PlanningLocaleSchema.optional(),
  /**
   * The scenario version each run executed, one entry per run: the baseline and
   * every comparison run, each exactly once. An array of entries rather than a map
   * keyed by run ID, because the contract generator has no dynamic-key objects.
   */
  scenarioVersionIds: boundedArray(
    z.strictObject({ runId: ID_SCHEMAS.run, scenarioVersionId: VersionIdSchema }),
    'MAX_COMPARISON_PARTICIPANTS',
    2,
  ).optional(),
  /** One sentence per mismatch of an incomparable comparison, in `mismatches` order. */
  comparabilityNotes: boundedArray(
    boundedString('MAX_REPORT_TEXT_LENGTH', { min: 1 }),
    'MAX_MISMATCHES',
  ).optional(),
  /** What the reader must keep in mind: at least one entry when present. */
  caveats: boundedArray(
    boundedString('MAX_REPORT_TEXT_LENGTH', { min: 1 }),
    'MAX_CAVEATS',
    1,
  ).optional(),
  /** A recommendation about what to simulate or inspect next; never a prediction. */
  recommendation: boundedString('MAX_REPORT_TEXT_LENGTH').optional(),
  // spin-agent-delegation (EvaluationReport 1.1.0), optional so a 1.0.x report still parses.
  /**
   * The places `recommendation` names: road segments, intersections and traffic signals,
   * up to MAX_RECOMMENDATION_TARGETS, each in a network revision the report's runs used.
   * The text mentions each by `displayName`. Absent when the recommendation is about the
   * whole scenario.
   */
  recommendationTargets: boundedArray(
    RecommendationTargetSchema,
    'MAX_RECOMMENDATION_TARGETS',
    1,
  ).optional(),
  modelId: boundedString('MAX_AI_VERSION_STRING_LENGTH', { min: 1 }).optional(),
  promptVersion: boundedString('MAX_AI_VERSION_STRING_LENGTH', { min: 1 }).optional(),
  toolSetVersion: boundedString('MAX_AI_VERSION_STRING_LENGTH', { min: 1 }).optional(),
});

/** `-0` counts as `0` (DC-15). */
function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

/** The `outcome` a delta and its better direction imply (13.9, RF-32, DC-15). */
function impliedOutcome(delta: number, betterDirection: BetterDirection): DeltaOutcome {
  const d = normalizeZero(delta);
  if (d === 0) return 'UNCHANGED';
  if ((d < 0 && betterDirection === 'LOWER') || (d > 0 && betterDirection === 'HIGHER')) {
    return 'IMPROVED';
  }
  return 'REGRESSED';
}

/** The absolute tolerance for a finding's delta against `candidate - baseline` (RF-06). */
function deltaTolerance(baseline: number): number {
  return DELTA_RELATIVE_TOLERANCE * Math.max(1, Math.abs(baseline));
}

/**
 * The `EvaluationReport` Contract (15.1) with RF-06 on findings and RF-13 applied
 * in refinement-register order. Each refinement emits the paths listed in the
 * design's register; a well-formed base document that violates several rules
 * reports one issue per violated rule. `numericDeltasSource` is fixed to the
 * literal `computed-tool` (15.7), so every report states that its numbers come
 * from the computed `ComparisonResult`.
 */
export const EvaluationReportSchema = EvaluationReportBaseSchema.superRefine((value, ctx) => {
  const comparisonRunIdSet = new Set(value.comparisonRunIds);

  // --- RF-06 (13.2-13.4) per finding ---------------------------------------
  value.findings.forEach((finding, index) => {
    // RF-06: delta equals candidate - baseline within the relative tolerance.
    const tolerance = deltaTolerance(finding.baseline);
    if (Math.abs(finding.delta - (finding.candidate - finding.baseline)) > tolerance) {
      addRefinementIssue(
        ctx,
        ['findings', index, 'delta'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The delta must equal candidate minus baseline.',
      );
    }

    // RF-06: unit equals METRIC_UNITS[metric].
    if (finding.unit !== METRIC_UNITS[finding.metric]) {
      addRefinementIssue(
        ctx,
        ['findings', index, 'unit'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The unit must match the metric.',
      );
    }
    // DC-33: a present outcome follows the exact sign of the delta.
    if (
      finding.outcome !== undefined &&
      finding.outcome !== impliedOutcome(finding.delta, BETTER_DIRECTION[finding.metric])
    ) {
      addRefinementIssue(
        ctx,
        ['findings', index, 'outcome'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The outcome must follow the sign of the delta.',
      );
    }
  });
  // --- DC-33 couplings -------------------------------------------------------
  if (value.numericDeltasRef !== undefined && value.numericDeltasRef !== value.comparisonId) {
    addRefinementIssue(
      ctx,
      ['numericDeltasRef'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'The numeric deltas reference must equal the comparison ID.',
    );
  }
  if (value.scenarioVersionIds !== undefined) {
    // One entry per run, each exactly once; the set equals baseline + comparison runs.
    const expected = new Set([value.baselineRunId, ...value.comparisonRunIds]);
    const seen = new Set<string>();
    value.scenarioVersionIds.forEach((entry, index) => {
      if (seen.has(entry.runId)) {
        addRefinementIssue(
          ctx,
          ['scenarioVersionIds', index, 'runId'],
          { fieldCode: 'DUPLICATE' },
          'This run ID duplicates an earlier entry.',
        );
      } else {
        seen.add(entry.runId);
        if (!expected.has(entry.runId)) {
          addRefinementIssue(
            ctx,
            ['scenarioVersionIds', index, 'runId'],
            { fieldCode: 'INVARIANT_VIOLATED' },
            'This run is neither the baseline nor a comparison run.',
          );
        }
      }
    });
    if ([...expected].some((runId) => !seen.has(runId))) {
      addRefinementIssue(
        ctx,
        ['scenarioVersionIds'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'Every run of the comparison needs a scenario version entry.',
      );
    }
  }

  // --- RF-13 (15.2-15.4) ---------------------------------------------------
  // comparable false ⇒ findings empty.
  if (!value.comparable && value.findings.length > 0) {
    addRefinementIssue(
      ctx,
      ['findings'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'An incomparable report must have no findings.',
    );
  }

  // Each finding's candidateRunId is a candidate, and its evidenceRunIds
  // contains the baseline and candidate runs.
  value.findings.forEach((finding, index) => {
    if (!comparisonRunIdSet.has(finding.candidateRunId)) {
      addRefinementIssue(
        ctx,
        ['findings', index, 'candidateRunId'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'A finding references a run that is not a candidate.',
      );
    }
    const evidence = new Set(finding.evidenceRunIds);
    if (!evidence.has(value.baselineRunId) || !evidence.has(finding.candidateRunId)) {
      addRefinementIssue(
        ctx,
        ['findings', index, 'evidenceRunIds'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The evidence runs must include the baseline and candidate runs.',
      );
    }
  });

  // At least one limitations entry starts with SYNTHETIC_DEMAND_LIMITATION
  // (the entry may continue with locale or context text, 15.4 as amended). The
  // check runs only when every entry is a well-formed string within its own
  // length bound; an entry that fails its base shape is one base defect, not a
  // second issue here (R-01), as the comparison refinements guard.
  const limitationsWellFormed = value.limitations.every((entry) => {
    if (typeof entry !== 'string' || !entry.isWellFormed()) return false;
    const length = Array.from(entry).length;
    return length >= 1 && length <= MAX_TEXT_ITEM_LENGTH;
  });
  if (
    limitationsWellFormed &&
    !value.limitations.some((entry) => entry.startsWith(SYNTHETIC_DEMAND_LIMITATION))
  ) {
    addRefinementIssue(
      ctx,
      ['limitations'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'At least one limitation must disclose that demand is synthetic.',
    );
  }
});

export type EvaluationReport = z.infer<typeof EvaluationReportSchema>;

// ---------------------------------------------------------------------------
// checkReportAgainstComparison (15.5, 15.8, DC-14)
// ---------------------------------------------------------------------------

/**
 * Why a report does not match its `ComparisonResult`: the JSON Pointer of the
 * first differing field and the reason. `COMPARISON_ID`, `COMPARISON_KIND` and
 * `COMPARABLE` are the top-level couplings; `FINDING_NOT_IN_COMPARISON` means a
 * finding names a `(candidateRunId, metric)` pair with no matching delta; and
 * `VALUE_MISMATCH` means a matched finding's `baseline`, `candidate`, `delta` or
 * `unit` differs.
 */
export interface ReportMismatch {
  readonly path: string;
  readonly reason:
    | 'COMPARISON_ID'
    | 'COMPARISON_KIND'
    | 'COMPARABLE'
    | 'FINDING_NOT_IN_COMPARISON'
    | 'VALUE_MISMATCH';
}

/** The `(candidateRunId, metric)` key of a delta or finding, for matching. */
function deltaKey(candidateRunId: string, metric: string): string {
  return `${candidateRunId}\u0000${metric}`;
}

/**
 * Checks an `EvaluationReport` against the `ComparisonResult` it cites (15.5,
 * 15.8). The checks run in the DC-14 order — `/comparisonId`, then
 * `/comparisonKind`, then `/comparable`, then the findings in report order — and
 * the first failing check is returned, so a report written for a different
 * comparison is reported as a wrong ID, not as a list of mismatched numbers.
 * Findings are matched to deltas by `(candidateRunId, metric)`; a matched
 * finding's `baseline`, `candidate`, `delta` and `unit` must be exactly equal,
 * because the report copies the numbers rather than recomputing them. Returns
 * `null` when the report matches.
 */
export function checkReportAgainstComparison(
  report: EvaluationReport,
  comparison: ComparisonResult,
): ReportMismatch | null {
  // DC-14 order: comparisonId, then comparisonKind, then comparable.
  if (report.comparisonId !== comparison.comparisonId) {
    return { path: '/comparisonId', reason: 'COMPARISON_ID' };
  }
  if (report.comparisonKind !== comparison.comparisonKind) {
    return { path: '/comparisonKind', reason: 'COMPARISON_KIND' };
  }
  if (report.comparable !== comparison.comparable) {
    return { path: '/comparable', reason: 'COMPARABLE' };
  }

  // Then the findings, in report order, matched to deltas by
  // (candidateRunId, metric). The first difference wins.
  const deltasByKey = new Map<string, ComparisonResult['deltas'][number]>();
  for (const delta of comparison.deltas) {
    deltasByKey.set(deltaKey(delta.candidateRunId, delta.metric), delta);
  }

  for (let index = 0; index < report.findings.length; index += 1) {
    const finding = report.findings[index];
    if (finding === undefined) continue;
    const base = `/findings/${String(index)}`;
    const delta = deltasByKey.get(deltaKey(finding.candidateRunId, finding.metric));
    if (delta === undefined) {
      return { path: base, reason: 'FINDING_NOT_IN_COMPARISON' };
    }
    // Exact equality of the copied numbers, field by field in a stable order.
    if (finding.baseline !== delta.baseline) {
      return { path: `${base}/baseline`, reason: 'VALUE_MISMATCH' };
    }
    if (finding.candidate !== delta.candidate) {
      return { path: `${base}/candidate`, reason: 'VALUE_MISMATCH' };
    }
    if (finding.delta !== delta.delta) {
      return { path: `${base}/delta`, reason: 'VALUE_MISMATCH' };
    }
    if (finding.unit !== delta.unit) {
      return { path: `${base}/unit`, reason: 'VALUE_MISMATCH' };
    }
    // DC-33: a finding that carries an outcome copies the delta entry's.
    if (finding.outcome !== undefined && finding.outcome !== delta.outcome) {
      return { path: `${base}/outcome`, reason: 'VALUE_MISMATCH' };
    }
  }

  return null;
}
