import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkStale } from './render.js';

describe('Feature: integrated-e2e', () => {
  it('Property 20: Stale check (Validates: Requirements 10.6)', () => {
    // Feature: integrated-e2e, Property 20: Stale check
    // @req REQ-INTEGRATED-E2E-10
    fc.assert(
      fc.property(fc.string(), fc.string(), (a, b) => {
        expect(checkStale(a, a)).toBe(false);
        expect(checkStale(a, b)).toBe(a !== b);
        expect(checkStale(null, a)).toBe(true);
      }),
    );
  });
});
