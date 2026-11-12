import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { matchesOutcome, type Outcome } from './expected-outcome.js';
import { collectMismatches, type CallResult } from './mismatch.js';

const outcome: fc.Arbitrary<Outcome> = fc.oneof(
  fc.constant<Outcome>({ kind: 'allowed' }),
  fc.constant<Outcome>({ kind: 'denied', status: 403 }),
  fc.constant<Outcome>({ kind: 'denied', status: 404 }),
);
const result: fc.Arbitrary<CallResult> = fc.record({
  callId: fc.string({ maxLength: 12 }),
  expected: outcome,
  status: fc.constantFrom(200, 201, 202, 400, 403, 404, 409, 500),
  code: fc.constantFrom<string | null>(null, 'NOT_FOUND', 'FORBIDDEN', 'VALIDATION_ERROR'),
});

describe('Feature: integrated-e2e', () => {
  it('Property 29: Mismatch collection is complete (Validates: Requirements 13.12)', () => {
    // Feature: integrated-e2e, Property 29: Mismatch collection is complete
    // @req REQ-INTEGRATED-E2E-13
    fc.assert(
      fc.property(fc.array(result, { maxLength: 30 }), (rs) => {
        const ms = collectMismatches(rs);
        const expected = rs.map((r, index) => ({ r, index })).filter(({ r }) => !matchesOutcome(r.expected, r.status, r.code));
        expect(ms.map((m) => m.index)).toEqual(expected.map((e) => e.index));
        expect(ms.map((m) => m.index)).toEqual([...ms.map((m) => m.index)].sort((a, b) => a - b));
      }),
    );
  });
});
