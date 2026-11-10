// Feature: scenario-comparison, Property 24: Error envelopes follow the table and leak nothing
import { ERROR_CODE_TABLE, parseContract, type ErrorCode } from '@simtj/contracts';
import { uuidArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FIXED_MESSAGES, toErrorEnvelope } from './envelope.js';

const SERVICE_CODES = Object.keys(FIXED_MESSAGES) as ErrorCode[];
const LEAKS = [
  'arn:aws:',
  'Projects-Table',
  'projects/prj-',
  'RequestId',
  'at Object.<anonymous>',
  'stack',
];

describe('Property 24: Error envelopes follow the table and leak nothing', () => {
  it('Validates: Requirements 1.10, 12.1', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...SERVICE_CODES),
        fc.oneof(
          fc.string(),
          fc.constantFrom(...LEAKS).map((l) => `boom ${l} x`),
        ),
        uuidArbitrary,
        (code, message, correlationId) => {
          const body = toErrorEnvelope(code, message, correlationId);
          expect(body.retryable).toBe(ERROR_CODE_TABLE[code].retryable);
          expect(Object.keys(body).sort()).toEqual([
            'code',
            'correlationId',
            'message',
            'retryable',
          ]);
          expect(body.correlationId).toBe(correlationId);
          expect(body.message).toBe(code === 'NOT_FOUND' ? 'Not found.' : FIXED_MESSAGES[code]);
          for (const leak of LEAKS) expect(JSON.stringify(body)).not.toContain(leak);
          expect(parseContract('ErrorEnvelope', body).ok).toBe(true);
        },
      ),
    );
  });
});
