// Feature: web-shell-auth, Property 2: Callback classification
// Validates: Requirements 1.5, 1.6, 1.7, 1.8
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { classifyCallback, type PendingSignIn } from './callback';

const FRESH = '22222222-2222-4222-8222-222222222222';
const PENDING_ID = '33333333-3333-4333-8333-333333333333';

const word = fc.stringMatching(/^[A-Za-z0-9_-]{1,20}$/);

const query = fc.record({
  code: fc.option(word, { nil: undefined }),
  state: fc.option(word, { nil: undefined }),
  error: fc.option(fc.oneof(fc.constant('access_denied'), fc.constant('server_error'), word), {
    nil: undefined,
  }),
});

const pendingArb = fc.option(
  fc.record({
    verifier: word,
    state: word,
    correlationId: fc.constant(PENDING_ID),
    returnTo: fc.constant('/projects'),
  }),
  { nil: null },
);

function toSearch(q: {
  code?: string | undefined;
  state?: string | undefined;
  error?: string | undefined;
}) {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined) search.set(k, v);
  return search;
}

describe('Property 2: Callback classification', () => {
  it('classifies every query and pending combination', () => {
    fc.assert(
      fc.property(query, pendingArb, (q, pending: PendingSignIn | null) => {
        const result = classifyCallback(toSearch(q), pending, () => FRESH);
        if (q.error === 'access_denied') {
          expect(result.kind).toBe('accessDenied');
        } else if (q.error !== undefined || q.code === undefined || pending === null) {
          expect(result.kind).toBe('failed');
        } else if (q.state !== pending.state) {
          expect(result).toMatchObject({ kind: 'failed', reason: 'STATE_MISMATCH' });
        } else {
          expect(result).toEqual({ kind: 'exchange', code: q.code, pending });
        }
        if (result.kind !== 'exchange') {
          expect(result.correlationId).toBe(pending === null ? FRESH : PENDING_ID);
        }
      }),
    );
  });
});
