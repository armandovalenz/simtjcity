// Comparison_Engine (Requirements 3.1–3.6, 5.1, 16.5–16.8, 16.10). Pure: no I/O, no
// clock, no mutation of inputs. Every number it returns is computed from the verified
// metrics it was given; incomparable runs produce mismatches and no deltas.
import {
  COMPARABILITY_FIELDS,
  D02_METRICS,
  type ComparisonKind,
  type ComparisonMismatch,
  type ComparisonResult,
  type ComparabilityField,
} from '@simtj/contracts';
import { type DemandComparabilityField } from '../contract-gaps.js';
import type { DemandRevisionId, RunId } from '../ids.js';
import { sortUtf16 } from '../request/validate-create.js';
import { classifyComparisonKind, differingFields } from './classify-kind.js';
import { computeDeltaEntry } from './deltas.js';
import { buildDisclosures, buildLimitations } from './disclosures.js';
import { buildDemandTotals, buildProvenance } from './provenance.js';
import type { DemandSnapshot, RunSnapshot } from './snapshots.js';

export type EngineOptions = {
  kind?: ComparisonKind;
  demand?: ReadonlyMap<DemandRevisionId, DemandSnapshot>;
};

export type ComparisonCore = Pick<
  ComparisonResult,
  | 'baselineRunId'
  | 'comparisonRunIds'
  | 'comparisonKind'
  | 'comparable'
  | 'mismatches'
  | 'disclosures'
  | 'limitations'
  | 'deltas'
  | 'provenance'
  | 'demandTotals'
>;

export type DemandRejection =
  | {
      rejected: 'INCOMPARABLE_RUNS';
      fieldErrors: { candidateRunId: RunId; field: DemandComparabilityField }[];
    }
  | { rejected: 'DEMAND_REVISION_NOT_DIFFERENT'; candidateRunIds: RunId[] };

function fieldValue(s: RunSnapshot, f: ComparabilityField): string | number {
  return f === 'sumoVersion' ? s.manifest.sumoVersion : s.run[f];
}

export function compareRuns(
  baseline: RunSnapshot,
  candidatesIn: readonly RunSnapshot[],
  options: EngineOptions = {},
): ComparisonCore | DemandRejection {
  const kind: ComparisonKind = options.kind ?? 'STREET_CHANGE';
  // 1. Order.
  const order = sortUtf16(candidatesIn.map((c) => c.run.runId));
  const byId = new Map(candidatesIn.map((c) => [c.run.runId, c] as const));
  const candidates = order.flatMap((id) => {
    const c = byId.get(id);
    return c ? [c] : [];
  });

  let mismatches: ComparisonMismatch[] = [];
  let comparable: boolean;
  if (kind === 'STREET_CHANGE') {
    // 3. Mismatches in COMPARABILITY_FIELDS order per candidate.
    mismatches = candidates.flatMap((c) =>
      COMPARABILITY_FIELDS.flatMap((field): ComparisonMismatch[] => {
        const b = fieldValue(baseline, field);
        const v = fieldValue(c, field);
        return b === v ? [] : [{ runId: c.run.runId, field, baselineValue: b, candidateValue: v }];
      }),
    );
    comparable = mismatches.length === 0;
  } else {
    // 4. DEMAND: INCOMPARABLE_RUNS is checked before DEMAND_REVISION_NOT_DIFFERENT (SC-6).
    const classes = candidates.map((c) => ({ c, k: classifyComparisonKind(baseline, c) }));
    const incomparable = classes.filter((x) => x.k === 'INCOMPARABLE');
    if (incomparable.length > 0) {
      return {
        rejected: 'INCOMPARABLE_RUNS',
        fieldErrors: incomparable.flatMap(({ c }) =>
          differingFields(baseline, c)
            .filter((field) => field !== 'demandRevisionId')
            .map((field) => ({ candidateRunId: c.run.runId, field })),
        ),
      };
    }
    const same = classes.filter((x) => x.k === 'STREET_CHANGE');
    if (same.length > 0) {
      return {
        rejected: 'DEMAND_REVISION_NOT_DIFFERENT',
        candidateRunIds: same.map((x) => x.c.run.runId),
      };
    }
    comparable = true;
  }

  // 5. Deltas only when comparable.
  const deltas = comparable
    ? candidates.flatMap((c) =>
        D02_METRICS.map((m) =>
          computeDeltaEntry(c.run.runId, m, baseline.metrics[m], c.metrics[m]),
        ),
      )
    : [];

  const core: ComparisonCore = {
    baselineRunId: baseline.run.runId,
    comparisonRunIds: order,
    comparisonKind: kind,
    comparable,
    mismatches,
    disclosures: buildDisclosures(baseline, candidates),
    limitations: buildLimitations(baseline, candidates),
    deltas,
    provenance: buildProvenance(baseline, candidates),
  };
  if (kind === 'DEMAND') {
    core.demandTotals = buildDemandTotals(baseline, candidates, options.demand ?? new Map());
  }
  return core;
}
