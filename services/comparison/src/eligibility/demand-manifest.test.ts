import { demandManifestKey, canonicalJson, type DemandPointer } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary } from '../testing/arbitraries.js';
import { checksumOf } from './run-artifacts.js';
import { verifyDemandManifest } from './demand-manifest.js';

const withoutSnap = (s: ReturnType<typeof setup>) => ({
  projectId: s.projectId,
  demandRevisionId: s.demandRevisionId,
  networkRevisionId: s.networkRevisionId,
  pointer: s.pointer,
  bytes: s.bytes,
});
const setup = () => {
  const [input] = fc.sample(comparisonInputArbitrary({ maxCandidates: 1 }), 1);
  if (!input) throw new Error('no sample');
  const s = input.baseline;
  const snap = input.demand.get(s.run.demandRevisionId);
  if (!snap) throw new Error('no demand');
  const bytes = new TextEncoder().encode(canonicalJson(snap.manifest));
  const projectId = s.run.projectId;
  const demandRevisionId = s.run.demandRevisionId;
  const pointer = {
    status: 'READY',
    manifestS3Key: demandManifestKey({ projectId, demandRevisionId }),
    manifestChecksum: checksumOf(bytes),
  } as unknown as DemandPointer;
  return {
    projectId,
    demandRevisionId,
    networkRevisionId: s.run.networkRevisionId,
    pointer,
    bytes,
    snap,
  };
};

describe('verifyDemandManifest', () => {
  it('happy path returns the snapshot with the pointer key and checksum', () => {
    const { snap, ...i } = setup();
    const r = verifyDemandManifest(i);
    expect(r.ok && r.snapshot.manifest).toEqual(snap.manifest);
    expect(r.ok && r.snapshot.manifestChecksum).toBe(i.pointer.manifestChecksum);
  });
  it('invalid input: a missing pointer is POINTER_MISSING', () => {
    const i = withoutSnap(setup());
    expect(verifyDemandManifest({ ...i, pointer: null })).toEqual({
      ok: false,
      failedCheck: 'POINTER_MISSING',
    });
  });
  it('a pointer for another key is POINTER_NOT_READY', () => {
    const i = withoutSnap(setup());
    const pointer = { ...i.pointer, manifestS3Key: 'projects/x/other.json' } as DemandPointer;
    expect(verifyDemandManifest({ ...i, pointer })).toEqual({
      ok: false,
      failedCheck: 'POINTER_NOT_READY',
    });
  });
});
