// Property 40 (design "Correctness Properties"; RF-29, RF-30, RF-31; Requirements
// 5.10, 5.13, 5.15): a `ComparisonResult` has its `disclosures`, `provenance` and
// `demandTotals` coupled to the run lists. The generator draws, independently and
// for both values of `comparable`:
//
//   - `comparisonKind` (STREET_CHANGE or DEMAND),
//   - `comparable`,
//   - `baselineRunId` and `comparisonRunIds` (a 1-to-3 subset of a small run pool,
//     never including the baseline, always unique — so RF-05's run-list rules hold),
//   - the `provenance` entries: a drawn role (BASELINE or CANDIDATE) and run ID per
//     entry, so the walk may lack the baseline, carry a second baseline, name a
//     foreign or repeated candidate, or miss a candidate,
//   - the `disclosures` run IDs (each either a candidate or a foreign run),
//   - whether `demandTotals` is present, and when present its drawn run IDs.
//
// Every other field is held valid (no deltas, mismatches coupled to `comparable`
// only to satisfy RF-05), so acceptance turns only on RF-29/RF-30/RF-31. Acceptance
// is compared against a reference predicate written straight from the design
// statement of Property 40:
//
//   accept iff all of, for both values of comparable:
//     - every disclosures[].runId ∈ comparisonRunIds
//     - provenance holds exactly one BASELINE (runId = baselineRunId) and exactly
//       one CANDIDATE per comparisonRunIds member, and nothing else
//     - demandTotals is present exactly when comparisonKind is DEMAND, and when
//       present holds exactly one entry per provenance run
//
// Validates: Requirements 5.10, 5.13, 5.15

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseContract } from '../validate.js';
import { CURRENT_SCHEMA_VERSION } from '../primitives/schema-version.js';
import { DATA_LABELS } from '../constants/labels.js';
import { VEHICLE_CLASSES } from '../demand/vehicle-class.js';

const CORRELATION_ID = '11111111-2222-3333-4444-555555555555';
const CREATED_AT = '2026-01-02T03:04:05.000Z';
const BASELINE_RUN_ID = 'run-baseline0';

// A small candidate pool plus a run that is well-formed but is never placed in
// `comparisonRunIds`, so a drawn "foreign" run exercises the ∉ branches.
const CANDIDATE_POOL = ['run-cand0', 'run-cand1', 'run-cand2'] as const;
const FOREIGN_RUN_ID = 'run-foreign00';
// The full run universe the provenance / disclosure / demandTotals generators
// may draw from: baseline, every candidate, and the foreign run.
const RUN_UNIVERSE = [BASELINE_RUN_ID, ...CANDIDATE_POOL, FOREIGN_RUN_ID] as const;

type Role = 'BASELINE' | 'CANDIDATE';

/** A valid `ComparisonProvenanceEntry` for a run in a role (field shapes only). */
function provenanceEntry(runId: string, role: Role, index: number): Record<string, unknown> {
  const digit = String(index % 10);
  return {
    runId,
    role,
    scenarioId: 'scn-zonario01',
    scenarioVersionId: 'v000002',
    resultManifestS3Key: `projects/prj-tijuana/runs/${runId}/result-manifest.json`,
    metricsKey: `projects/prj-tijuana/runs/${runId}/metrics.json`,
    metricsChecksum: `sha256:${'0'.repeat(63)}${digit}`,
    runFingerprint: `sha256:${'1'.repeat(63)}${digit}`,
    networkRevisionId: 'net-zonario01',
    demandRevisionId: 'demand-rush01',
    seed: 42,
    durationSeconds: 600,
    sumoVersion: '1.20.0',
  };
}

/** A valid `DemandTotalsEntry` for a run (one zero count per VehicleClass, no `bus`). */
function demandTotalsEntry(runId: string): Record<string, unknown> {
  return {
    runId,
    demandRevisionId: 'demand-rush01',
    zoneSetRevisionId: 'zones-zonario01',
    manifestS3Key: `projects/prj-tijuana/runs/${runId}/demand-manifest.json`,
    manifestChecksum: `sha256:${'2'.repeat(64)}`,
    odTotalsByVehicleClass: Object.fromEntries(VEHICLE_CLASSES.map((c) => [c, 0])),
  };
}

const ROLE_ARB = fc.constantFrom<Role>('BASELINE', 'CANDIDATE');
const RUN_ARB = fc.constantFrom<string>(...RUN_UNIVERSE);

/** A single drawn provenance entry: a role and a run ID from the universe. */
const PROVENANCE_ENTRY_ARB = fc.record({ role: ROLE_ARB, runId: RUN_ARB });

const CASE_ARB = fc.record({
  comparisonKind: fc.constantFrom<'STREET_CHANGE' | 'DEMAND'>('STREET_CHANGE', 'DEMAND'),
  comparable: fc.boolean(),
  // 1 to 3 distinct candidates, drawn from the pool (never the baseline).
  comparisonRunIds: fc.uniqueArray(fc.constantFrom(...CANDIDATE_POOL), {
    minLength: 1,
    maxLength: CANDIDATE_POOL.length,
  }),
  // The provenance list: 2 to MAX_COMPARISON_PARTICIPANTS (5) drawn entries.
  provenance: fc.array(PROVENANCE_ENTRY_ARB, { minLength: 2, maxLength: 5 }),
  // Disclosure run IDs, each a candidate or a foreign run.
  disclosureRunIds: fc.array(RUN_ARB, { maxLength: 3 }),
  // Whether demandTotals is present, and the run IDs it would carry.
  demandTotalsPresent: fc.boolean(),
  demandTotalsRunIds: fc.array(RUN_ARB, { maxLength: 5 }),
});

/**
 * The reference predicate for RF-30: `provenance` holds exactly one BASELINE
 * entry whose runId equals `baselineRunId`, and exactly one CANDIDATE entry per
 * `comparisonRunIds` member, and nothing else.
 */
function provenanceOk(
  provenance: readonly { role: Role; runId: string }[],
  baselineRunId: string,
  comparisonRunIds: readonly string[],
): boolean {
  const baselineEntries = provenance.filter((e) => e.role === 'BASELINE');
  if (baselineEntries.length !== 1) return false;
  if (baselineEntries[0]?.runId !== baselineRunId) return false;

  const candidateRunIds = provenance.filter((e) => e.role === 'CANDIDATE').map((e) => e.runId);
  // Exactly one CANDIDATE per comparisonRunIds member, and no foreign/extra ones.
  if (candidateRunIds.length !== comparisonRunIds.length) return false;
  const expected = new Set(comparisonRunIds);
  const seen = new Set<string>();
  for (const runId of candidateRunIds) {
    if (!expected.has(runId) || seen.has(runId)) return false;
    seen.add(runId);
  }
  return seen.size === expected.size;
}

describe('Feature: data-contracts', () => {
  it('Property 40: Comparison provenance, disclosures and demand totals are coupled to the run lists (Validates: Requirements 5.10, 5.13, 5.15)', () => {
    fc.assert(
      fc.property(CASE_ARB, (c) => {
        const comparisonRunIdSet = new Set<string>(c.comparisonRunIds);

        // RF-05: a comparable result has no mismatches; an incomparable one has
        // no deltas and at least one mismatch. Deltas stay empty throughout, and
        // every mismatch runId is a candidate, so only RF-29/30/31 decide.
        const mismatches = c.comparable
          ? []
          : [
              {
                runId: c.comparisonRunIds[0] as string,
                field: 'seed' as const,
                baselineValue: 42,
                candidateValue: 7,
              },
            ];

        const provenance = c.provenance.map((e, i) => provenanceEntry(e.runId, e.role, i));
        const disclosures = c.disclosureRunIds.map((runId) => ({
          code: 'SAME_SCENARIO_VERSION' as const,
          runId,
        }));

        const doc: Record<string, unknown> = {
          schemaVersion: CURRENT_SCHEMA_VERSION.ComparisonResult,
          comparisonId: 'cmp-zonario02',
          projectId: 'prj-tijuana',
          comparisonKind: c.comparisonKind,
          baselineRunId: BASELINE_RUN_ID,
          comparisonRunIds: c.comparisonRunIds,
          comparable: c.comparable,
          mismatches,
          deltas: [],
          disclosures,
          limitations: [{ code: 'SINGLE_SEED', seed: 42 }],
          provenance,
          labels: [...DATA_LABELS],
          correlationId: CORRELATION_ID,
          createdAt: CREATED_AT,
        };
        if (c.demandTotalsPresent) {
          doc['demandTotals'] = c.demandTotalsRunIds.map((runId) => demandTotalsEntry(runId));
        }

        // Reference predicate from the design statement of Property 40.
        // RF-29 (5.10): every disclosure runId is a candidate.
        const disclosuresOk = c.disclosureRunIds.every((runId) => comparisonRunIdSet.has(runId));

        // RF-30 (5.13): provenance holds the baseline and every candidate, nothing else.
        const provOk = provenanceOk(c.provenance, BASELINE_RUN_ID, c.comparisonRunIds);

        // RF-31 (5.15): demandTotals present iff DEMAND, and when present its run
        // IDs are exactly the provenance run IDs, as a set (one entry per run).
        const isDemand = c.comparisonKind === 'DEMAND';
        let demandOk: boolean;
        if (isDemand !== c.demandTotalsPresent) {
          demandOk = false;
        } else if (!c.demandTotalsPresent) {
          demandOk = true;
        } else {
          const provenanceRunIds = new Set(c.provenance.map((e) => e.runId));
          const demandSet = new Set(c.demandTotalsRunIds);
          const uniqueAndKnown =
            demandSet.size === c.demandTotalsRunIds.length &&
            c.demandTotalsRunIds.every((runId) => provenanceRunIds.has(runId));
          demandOk = uniqueAndKnown && demandSet.size === provenanceRunIds.size;
        }

        const expected = disclosuresOk && provOk && demandOk;

        expect(parseContract('ComparisonResult', doc).ok).toBe(expected);
      }),
    );
  });

  // Counterexample from Property 40 (seed -666940071, path "2062:4:2"): a DEMAND
  // comparison whose demandTotals covers only the baseline while provenance holds
  // the baseline and a candidate. The RF-31 refinement used to skip its "one entry
  // per provenance run" check whenever the lengths differed, so this was accepted.
  it('rejects demandTotals that omit a provenance run (Property 40 counterexample)', () => {
    const doc: Record<string, unknown> = {
      schemaVersion: CURRENT_SCHEMA_VERSION.ComparisonResult,
      comparisonId: 'cmp-zonario02',
      projectId: 'prj-tijuana',
      comparisonKind: 'DEMAND',
      baselineRunId: BASELINE_RUN_ID,
      comparisonRunIds: ['run-cand2'],
      comparable: false,
      mismatches: [{ runId: 'run-cand2', field: 'seed', baselineValue: 42, candidateValue: 7 }],
      deltas: [],
      disclosures: [],
      limitations: [{ code: 'SINGLE_SEED', seed: 42 }],
      provenance: [
        provenanceEntry('run-cand2', 'CANDIDATE', 0),
        provenanceEntry(BASELINE_RUN_ID, 'BASELINE', 1),
      ],
      demandTotals: [demandTotalsEntry(BASELINE_RUN_ID)],
      labels: [...DATA_LABELS],
      correlationId: CORRELATION_ID,
      createdAt: CREATED_AT,
    };
    expect(parseContract('ComparisonResult', doc).ok).toBe(false);
    // Control: the complete demandTotals is accepted.
    doc['demandTotals'] = [demandTotalsEntry(BASELINE_RUN_ID), demandTotalsEntry('run-cand2')];
    expect(parseContract('ComparisonResult', doc).ok).toBe(true);
  });
});
