// Failed status reads end a poll (review of PR #162, finding 1; 2d-editor design "Polling", ED-17).
// Supports Property 34 ("no read is scheduled after a terminal status"): a read error that cannot
// succeed is terminal, and a retryable outage is bounded.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ClientError } from '../../../shared';
import { MAX_FAILED_POLL_READS, isTerminalReadError, pollReadOutcome } from './poll';

const CODES = [
  'NOT_FOUND',
  'FORBIDDEN',
  'VALIDATION_ERROR',
  'SERVICE_UNAVAILABLE',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'UNAUTHENTICATED',
] as const;

const clientError: fc.Arbitrary<ClientError> = fc.record({
  envelope: fc.record({
    code: fc.constantFrom(...CODES),
    message: fc.constant('x'),
    correlationId: fc.uuid(),
    retryable: fc.boolean(),
  }),
  status: fc.option(fc.constantFrom(400, 401, 403, 404, 429, 500, 502, 503, 504), {
    nil: null,
  }),
  source: fc.constantFrom('server' as const, 'gateway' as const, 'network' as const),
});

describe('status poll read errors', () => {
  it('"retry" only for a retryable error that is not 400/403/404, NOT_FOUND, FORBIDDEN or validation, below the limit', () => {
    fc.assert(
      fc.property(clientError, fc.integer({ min: 1, max: 20 }), (error, failures) => {
        const outcome = pollReadOutcome(error, failures);
        const stopsAtOnce =
          !error.envelope.retryable ||
          ['NOT_FOUND', 'FORBIDDEN', 'VALIDATION_ERROR'].includes(error.envelope.code) ||
          error.status === 400 ||
          error.status === 403 ||
          error.status === 404;
        expect(isTerminalReadError(error)).toBe(stopsAtOnce);
        expect(outcome).toBe(stopsAtOnce || failures >= MAX_FAILED_POLL_READS ? 'stop' : 'retry');
      }),
    );
  });

  it('any run of failed reads stops after at most MAX_FAILED_POLL_READS reads', () => {
    fc.assert(
      fc.property(fc.array(clientError, { minLength: 1, maxLength: 30 }), (errors) => {
        let reads = 0;
        for (const error of errors) {
          reads += 1;
          if (pollReadOutcome(error, reads) === 'stop') break;
        }
        expect(reads).toBeLessThanOrEqual(MAX_FAILED_POLL_READS);
      }),
    );
  });

  it('examples: 404 NOT_FOUND and 403 stop at the first read; a 503 retries until the limit', () => {
    const e = (code: (typeof CODES)[number], status: number, retryable: boolean): ClientError => ({
      envelope: { code, message: 'x', correlationId: 'c', retryable },
      status,
      source: 'server',
    });
    expect(pollReadOutcome(e('NOT_FOUND', 404, false), 1)).toBe('stop');
    expect(pollReadOutcome(e('FORBIDDEN', 403, false), 1)).toBe('stop');
    // A 404 is final even if an envelope claimed otherwise (ED-17).
    expect(pollReadOutcome(e('NOT_FOUND', 404, true), 1)).toBe('stop');
    expect(pollReadOutcome(e('SERVICE_UNAVAILABLE', 503, true), 1)).toBe('retry');
    expect(pollReadOutcome(e('SERVICE_UNAVAILABLE', 503, true), MAX_FAILED_POLL_READS)).toBe(
      'stop',
    );
  });
});
