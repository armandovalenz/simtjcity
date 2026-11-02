// The `EvaluationReport` Contract and `checkReportAgainstComparison` (Requirements
// 1.1, 15.1-15.8; design "Comparison and AI", RF-06, RF-13, DC-14). The
// evaluation product agent writes a report whose numbers are copied from a
// computed `ComparisonResult`: `numericDeltasSource` is fixed to the literal
// `computed-tool` (15.7), and `checkReportAgainstComparison` proves the report's
// `comparisonId`, `comparisonKind`, `comparable` flag and every finding against
// the referenced `ComparisonResult`, so the narrative can never substitute for
// the numbers (15.5, 15.8).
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
import { COMPARISON_KINDS } from '../constants/comparison.js';
import { SYNTHETIC_DEMAND_LIMITATION } from '../constants/labels.js';
import { D02_METRICS, METRIC_UNITS } from '../constants/metrics.js';
import { DELTA_RELATIVE_TOLERANCE, MAX_TEXT_ITEM_LENGTH } from '../constants/bounds.js';
import { boundedArray, boundedString } from '../primitives/bounded.js';
import { ID_SCHEMAS, UuidSchema } from '../primitives/ids.js';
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
  limitations: boundedArray(boundedString('MAX_TEXT_ITEM_LENGTH', { min: 1 }), 'MAX_LIMITATIONS', 1),
  correlationId: UuidSchema,
  createdAt: UtcTimestampSchema,
});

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
  });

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
  }

  return null;
}
