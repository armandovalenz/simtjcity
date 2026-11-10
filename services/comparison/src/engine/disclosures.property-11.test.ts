// Feature: scenario-comparison, Property 11: Disclosures and limitations are exact and change nothing else
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary } from '../testing/arbitraries.js';
import { compareRuns } from './compare-runs.js';

describe('Property 11: Disclosures and limitations are exact and change nothing else', () => {
  it('Validates: Requirements 4.1, 4.2, 4.3, 8.2', () => {
    fc.assert(
      fc.property(comparisonInputArbitrary({ maxCandidates: 4 }), (input) => {
        const r = compareRuns(input.baseline, input.candidates);
        if ('rejected' in r) throw new Error('unexpected rejection');
        const sorted = [...input.candidates].sort((a, b) => (a.run.runId < b.run.runId ? -1 : 1));
        const trips = (s: typeof input.baseline) => ({
          requestedTrips: s.manifest.routability.requestedTrips,
          routedTrips: s.manifest.routability.routedTrips,
          unroutableTrips: s.manifest.routability.unroutableTrips,
        });
        const expected = sorted.flatMap((c) => [
          ...(c.run.scenarioVersionId === input.baseline.run.scenarioVersionId
            ? [{ code: 'SAME_SCENARIO_VERSION', runId: c.run.runId }]
            : []),
          ...(c.manifest.routability.unroutableTrips !==
          input.baseline.manifest.routability.unroutableTrips
            ? [
                {
                  code: 'UNROUTABLE_TRIPS_DIFFER',
                  runId: c.run.runId,
                  baseline: trips(input.baseline),
                  candidate: trips(c),
                },
              ]
            : []),
        ]);
        expect(r.disclosures).toEqual(expected);
        const sameSeed = input.candidates.every((c) => c.run.seed === input.baseline.run.seed);
        expect(r.limitations).toEqual(
          sameSeed ? [{ code: 'SINGLE_SEED', seed: input.baseline.run.seed }] : [],
        );
        // Disclosures change nothing else: equalising the disclosed inputs alters neither
        // comparable, mismatches nor deltas.
        const equalised = input.candidates.map((c) => ({
          ...c,
          run: { ...c.run, scenarioVersionId: input.baseline.run.scenarioVersionId },
          manifest: { ...c.manifest, routability: input.baseline.manifest.routability },
        }));
        const other = compareRuns(input.baseline, equalised);
        if ('rejected' in other) throw new Error('unexpected rejection');
        expect(other.comparable).toBe(r.comparable);
        expect(other.mismatches).toEqual(r.mismatches);
        expect(other.deltas).toEqual(r.deltas);
      }),
    );
  });
});
