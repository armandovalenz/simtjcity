import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary } from '../testing/arbitraries.js';
import { artifactsFor } from '../testing/artifacts.js';
import { verifyRunArtifacts } from './run-artifacts.js';

const snapshot = () => {
  const [input] = fc.sample(comparisonInputArbitrary({ maxCandidates: 1 }), 1);
  if (!input) throw new Error('no sample');
  return input.baseline;
};

describe('verifyRunArtifacts', () => {
  it('happy path: verified metrics equal the stored metrics exactly', () => {
    const s = snapshot();
    const r = verifyRunArtifacts(artifactsFor(s));
    expect(r.ok && r.verified.metrics).toEqual(s.metrics);
    expect(r.ok && r.verified.metricsChecksum).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
  it('invalid input: garbage manifest bytes fail MANIFEST_CONTRACT', () => {
    const r = verifyRunArtifacts(artifactsFor(snapshot(), { manifestGarbage: true }));
    expect(r).toEqual({ ok: false, failedCheck: 'MANIFEST_CONTRACT' });
  });
  it('a manifest whose status is not SUCCEEDED does not count as success', () => {
    const s = snapshot();
    const a = artifactsFor({ ...s, manifest: { ...s.manifest, status: 'FAILED' } });
    const r = verifyRunArtifacts(a);
    expect(r.ok).toBe(false);
  });
  it('does not require a manifest checksum on the run when it is unset', () => {
    const a = artifactsFor(snapshot());
    const run = { ...a.run };
    delete run.resultManifestChecksum;
    expect(verifyRunArtifacts({ ...a, run }).ok).toBe(true);
  });
});
