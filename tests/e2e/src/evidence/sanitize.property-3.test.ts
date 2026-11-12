import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildEvidence } from './builder.js';
import { sanitizeEvidence } from './sanitize.js';

const RUN = 'e2e-12345678-1234-4234-8234-123456789abc';
const evidence = (extra: Record<string, unknown>) =>
  buildEvidence({ e2eRunId: RUN, mode: 'local-fixture', environment: 'local', commitSha: 'abc1234', startedAt: 'a', endedAt: 'b', gate: { verdict: 'NOT_MET', reasons: [] }, measurements: extra });

describe('Feature: integrated-e2e', () => {
  it('Property 3: Evidence sanitization (Validates: Requirements 1.6, 11.9)', () => {
    // Feature: integrated-e2e, Property 3: Evidence sanitization
    // @req REQ-INTEGRATED-E2E-01
    const jwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl';
    const presigned = 'https://bucket.s3.local/key?X-Amz-Signature=abcdef&X-Amz-Credential=cred';
    const arn = 'arn:aws:states:us-west-2:123456789012:execution:sm:x';
    const secret = 'correct horse battery staple';
    const kinds = { jwt, presigned, arn, secret } as const;
    fc.assert(
      fc.property(fc.array(fc.constantFrom('jwt', 'presigned', 'arn', 'secret'), { maxLength: 6 }), fc.constantFrom('local-fixture' as const, 'cloud' as const), (picks, mode) => {
        const nested: Record<string, unknown> = { deep: { list: picks.map((p, i) => ({ [`k${String(i)}`]: `before ${kinds[p]} after` })) } };
        const e = { ...evidence(nested), mode };
        const { evidence: out, redactions } = sanitizeEvidence(e, mode, [secret]);
        const json = JSON.stringify(out);
        expect(json).not.toContain(jwt);
        expect(json).not.toContain('X-Amz-Signature');
        expect(json).not.toContain('X-Amz-Credential');
        expect(json).not.toContain(secret);
        if (mode === 'local-fixture') expect(json).not.toMatch(/arn:aws/);
        const expectedRedactions = picks.filter((p) => (mode === 'local-fixture' ? true : p !== 'arn')).length;
        expect(redactions).toBe(expectedRedactions);
        if (picks.length === 0) expect(out).toEqual({ ...e, redactions: 0 });
      }),
    );
  });
  it('removes an executionArn field in local mode and counts it', () => {
    const e = evidence({ executionArn: 'x', other: 1 });
    const r = sanitizeEvidence(e, 'local-fixture');
    expect(r.evidence.measurements).toEqual({ other: 1 });
    expect(r.redactions).toBe(1);
  });
});
