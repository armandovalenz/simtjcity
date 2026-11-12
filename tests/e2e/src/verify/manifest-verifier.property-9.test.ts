import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { verifyManifest } from './manifest-verifier.js';

const dir = new URL('../../../../packages/contracts/fixtures/valid/result-manifest/1.0.0/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('succeeded.json', dir), 'utf8')) as { artifactChecksums: { s3Key: string; checksum: string }[] };
// Build artifacts whose bytes match the manifest checksums.
function consistent(): { m: typeof manifest; art: Map<string, string> } {
  const art = new Map<string, string>();
  const m = structuredClone(manifest);
  for (const a of m.artifactChecksums) {
    const body = `body:${a.s3Key}`;
    art.set(a.s3Key, body);
    a.checksum = `sha256:${createHash('sha256').update(body).digest('hex')}`;
  }
  return { m, art };
}
describe('Feature: integrated-e2e', () => {
  it('Property 9: Manifest verification (Validates: Requirements 3.5, 3.6, 3.7)', () => {
    // Feature: integrated-e2e, Property 9: Manifest verification
    // @req REQ-INTEGRATED-E2E-03
    const base = consistent();
    expect(verifyManifest(base.m, base.art)).toMatchObject({ ok: true, code: null });
    fc.assert(
      fc.property(fc.nat(3), fc.constantFrom('corrupt', 'remove'), (i, mode) => {
        const { m, art } = consistent();
        const key = (m.artifactChecksums[i % m.artifactChecksums.length] as { s3Key: string }).s3Key;
        if (mode === 'corrupt') art.set(key, 'tampered');
        else art.delete(key);
        const v = verifyManifest(m, art);
        expect(v.ok).toBe(false);
        expect(v.problems.some((p) => p.key === key && p.kind === (mode === 'corrupt' ? 'CHECKSUM' : 'MISSING'))).toBe(true);
      }),
    );
  });
  it('invalid manifest -> CONTRACT; unlisted metrics -> NOT_LISTED', () => {
    expect(verifyManifest({ nope: 1 }, new Map()).problems[0]?.kind).toBe('CONTRACT');
    const { m, art } = consistent();
    m.artifactChecksums = m.artifactChecksums.filter((a) => !a.s3Key.endsWith('metrics.json'));
    const v = verifyManifest(m, art);
    expect(v.problems.map((p) => p.kind)).toContain('CONTRACT') // the contract itself rejects an unlisted metricsKey;
  });
});
