// Feature: scenario-comparison, Property 9: Demand comparisons are deterministic and ignore candidate order
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary, type DiffFlags } from '../testing/arbitraries.js';
import { compareRuns } from './compare-runs.js';

// Only the demand revision changes among Comparability_Fields; the patch set is equal.
// Scenario, version and routability may vary freely (they are disclosures, not gates).
const demandFlags: fc.Arbitrary<DiffFlags> = fc.record({
  networkRevisionId: fc.constant(false),
  demandRevisionId: fc.constant(true),
  seed: fc.constant(false),
  durationSeconds: fc.constant(false),
  sumoVersion: fc.constant(false),
  interventionsChecksum: fc.constant(false),
  scenarioId: fc.boolean(),
  scenarioVersionId: fc.boolean(),
  routability: fc.boolean(),
});

describe('Property 9: Demand comparisons are deterministic and ignore candidate order', () => {
  it('Validates: Requirements 16.15, 16.14', () => {
    fc.assert(
      fc.property(
        comparisonInputArbitrary({ maxCandidates: 4, flags: demandFlags }),
        fc.nat(),
        (input, rot) => {
          const opts = { kind: 'DEMAND' as const, demand: input.demand };
          const once = compareRuns(input.baseline, input.candidates, opts);
          if ('rejected' in once) throw new Error(`unexpected rejection ${once.rejected}`);
          expect(once.comparable).toBe(true);
          expect(once.comparisonKind).toBe('DEMAND');
          expect(once.mismatches).toEqual([]);
          expect(once.deltas).toHaveLength(input.candidates.length * 5);
          const k = rot % input.candidates.length;
          const rotated = [...input.candidates.slice(k), ...input.candidates.slice(0, k)];
          expect(compareRuns(input.baseline, rotated, opts)).toEqual(once);
          expect(compareRuns(input.baseline, [...input.candidates].reverse(), opts)).toEqual(once);
          // Demand totals follow the provenance order and copy the manifest totals unchanged.
          expect(once.demandTotals?.map((t) => t.runId)).toEqual(
            once.provenance.map((p) => p.runId),
          );
          for (const t of once.demandTotals ?? []) {
            const run = [input.baseline, ...input.candidates].find((s) => s.run.runId === t.runId);
            const snap = input.demand.get(run?.run.demandRevisionId ?? '');
            expect(t.odTotalsByVehicleClass).toEqual(
              snap?.manifest.assumptions.odTotalsByVehicleClass,
            );
            expect(t.manifestChecksum).toBe(snap?.manifestChecksum);
          }
        },
      ),
    );
  });
});
