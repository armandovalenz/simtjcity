// Feature: scenario-comparison, Property 17: Artifact verification reports the first failed check
import { runIdArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary } from '../testing/arbitraries.js';
import { artifactsFor, type Defects } from '../testing/artifacts.js';
import {
  RUN_ARTIFACT_CHECK_ORDER,
  verifyRunArtifacts,
  type RunArtifactCheckName,
} from './run-artifacts.js';

const DEFECT_FOR: Record<RunArtifactCheckName, (otherRunId: string) => Defects> = {
  MANIFEST_MISSING: () => ({ manifestMissing: true }),
  MANIFEST_CHECKSUM: () => ({ manifestChecksumBad: true }),
  MANIFEST_CONTRACT: () => ({ manifestGarbage: true }),
  MANIFEST_RUN_FIELDS: () => ({ manifestSeedMismatch: true }),
  METRICS_KEY: () => ({ metricsKeyDuplicated: true }),
  METRICS_MISSING: () => ({ metricsMissing: true }),
  METRICS_CHECKSUM: () => ({ metricsChecksumBad: true }),
  METRICS_CONTRACT: () => ({ metricsExtraKey: true }),
  METRICS_RUN_ID: (other) => ({ metricsRunIdOther: other }),
};

describe('Property 17: Artifact verification reports the first failed check', () => {
  it('Validates: Requirements 2.2, 2.3, 2.4, 2.5, 2.6', () => {
    fc.assert(
      fc.property(
        comparisonInputArbitrary({ maxCandidates: 1 }),
        runIdArbitrary,
        fc.subarray([...RUN_ARTIFACT_CHECK_ORDER]),
        (input, other, chosen) => {
          const s = input.baseline;
          const otherRunId =
            other === s.run.runId
              ? `${other.slice(0, -1)}${other.endsWith('a') ? 'b' : 'a'}`
              : other;
          const defects = chosen.reduce<Defects>(
            (acc, name) => ({ ...acc, ...DEFECT_FOR[name](otherRunId) }),
            {},
          );
          const result = verifyRunArtifacts(artifactsFor(s, defects));
          const first = RUN_ARTIFACT_CHECK_ORDER.find((c) => chosen.includes(c));
          if (first === undefined) {
            expect(result.ok).toBe(true);
            expect(result.ok && result.verified.metrics).toEqual(s.metrics);
          } else {
            expect(result).toEqual({ ok: false, failedCheck: first });
          }
        },
      ),
    );
  });
});
