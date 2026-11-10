// Feature: scenario-comparison, Property 18: Demand manifest verification reports the first failed check
import { canonicalJson, demandManifestKey, type DemandPointer } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary } from '../testing/arbitraries.js';
import { checksumOf } from './run-artifacts.js';
import {
  DEMAND_CHECK_ORDER,
  verifyDemandManifest,
  type DemandCheckName,
} from './demand-manifest.js';

describe('Property 18: Demand manifest verification reports the first failed check', () => {
  it('Validates: Requirements 16.11, 16.12', () => {
    fc.assert(
      fc.property(
        comparisonInputArbitrary({ maxCandidates: 1 }),
        fc.subarray([...DEMAND_CHECK_ORDER]),
        (input, chosen) => {
          const s = input.baseline;
          const snap = input.demand.get(s.run.demandRevisionId);
          if (!snap) throw new Error('no demand');
          const projectId = s.run.projectId;
          const demandRevisionId = s.run.demandRevisionId;
          const has = (c: DemandCheckName): boolean => chosen.includes(c);
          const wrongNet = {
            ...snap.manifest,
            networkRevisionId: 'net-00000000000000000000000000',
          };
          const doc = has('MANIFEST_IDS') ? wrongNet : snap.manifest;
          const goodBytes = new TextEncoder().encode(canonicalJson(doc));
          const bytes = has('MANIFEST_CONTRACT') ? new TextEncoder().encode('{nope') : goodBytes;
          const checksum = has('MANIFEST_CHECKSUM')
            ? `sha256:${'c'.repeat(64)}`
            : checksumOf(bytes);
          const pointer = {
            status: has('POINTER_NOT_READY') ? 'BUILDING' : 'READY',
            manifestS3Key: demandManifestKey({ projectId, demandRevisionId }),
            manifestChecksum: checksum,
          } as unknown as DemandPointer;
          const result = verifyDemandManifest({
            projectId,
            demandRevisionId,
            networkRevisionId: s.run.networkRevisionId,
            pointer: has('POINTER_MISSING') ? null : pointer,
            bytes: has('MANIFEST_MISSING') ? null : bytes,
          });
          const first = DEMAND_CHECK_ORDER.find((c) => has(c));
          if (first === undefined) {
            expect(result.ok && result.snapshot.manifestChecksum).toBe(checksum);
          } else {
            expect(result).toEqual({ ok: false, failedCheck: first });
          }
        },
      ),
    );
  });
});
