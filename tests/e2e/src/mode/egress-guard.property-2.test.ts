import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isCloudHost } from './egress-guard.js';

const label = fc.stringMatching(/^[a-z0-9]{1,8}$/);
describe('Feature: integrated-e2e', () => {
  it('Property 2: Cloud host classification (Validates: Requirements 1.5)', () => {
    // Feature: integrated-e2e, Property 2: Cloud host classification
    // @req REQ-INTEGRATED-E2E-01
    fc.assert(
      fc.property(fc.array(label, { minLength: 1, maxLength: 4 }), fc.boolean(), fc.boolean(), fc.option(fc.integer({ min: 1, max: 65535 }), { nil: undefined }), fc.constantFrom('', '.amazonaws.com', '.amazoncognito.com'), (labels, upper, dot, port, suffix) => {
        let host = labels.join('.') + suffix;
        if (upper) host = host.toUpperCase();
        if (dot) host += '.';
        if (port !== undefined) host += `:${String(port)}`;
        expect(isCloudHost(host)).toBe(suffix !== '');
      }),
    );
  });
  it('rejects lookalikes, accepts real hosts', () => {
    for (const h of ['amazonaws.com.example.test', 'notamazonaws.com', 'amazoncognito.com.evil', '127.0.0.1:9000']) expect(isCloudHost(h)).toBe(false);
    expect(isCloudHost('STS.us-west-2.amazonaws.com.:443')).toBe(true);
  });
});
