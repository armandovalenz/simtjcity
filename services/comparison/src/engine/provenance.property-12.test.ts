// Feature: scenario-comparison, Property 12: Provenance covers every run in order
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary } from '../testing/arbitraries.js';
import { compareRuns } from './compare-runs.js';

describe('Property 12: Provenance covers every run in order', () => {
  it('Validates: Requirements 7.1, 7.2, 8.1, 16.13', () => {
    fc.assert(
      fc.property(comparisonInputArbitrary({ maxCandidates: 4 }), (input) => {
        const r = compareRuns(input.baseline, input.candidates);
        if ('rejected' in r) throw new Error('unexpected rejection');
        // Present for every run, comparable or not (7.2).
        const sorted = [...input.candidates].sort((a, b) => (a.run.runId < b.run.runId ? -1 : 1));
        expect(r.provenance.map((p) => [p.runId, p.role])).toEqual([
          [input.baseline.run.runId, 'BASELINE'],
          ...sorted.map((c) => [c.run.runId, 'CANDIDATE']),
        ]);
        [input.baseline, ...sorted].forEach((s, i) => {
          expect(r.provenance[i]).toEqual({
            runId: s.run.runId,
            role: i === 0 ? 'BASELINE' : 'CANDIDATE',
            scenarioId: s.run.scenarioId,
            scenarioVersionId: s.run.scenarioVersionId,
            resultManifestS3Key: s.run.resultManifestS3Key,
            metricsKey: s.manifest.metricsKey,
            metricsChecksum: s.metricsChecksum,
            runFingerprint: s.manifest.runFingerprint,
            networkRevisionId: s.run.networkRevisionId,
            demandRevisionId: s.run.demandRevisionId,
            seed: s.run.seed,
            durationSeconds: s.run.durationSeconds,
            sumoVersion: s.manifest.sumoVersion,
          });
        });
        expect(r.demandTotals).toBeUndefined();
      }),
    );
  });
});
