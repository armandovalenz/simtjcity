import {
  ERROR_CODES,
  ERROR_CODE_TABLE,
  MAX_MESSAGE_LENGTH,
  parseContract,
  type FieldError,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MESSAGES,
  SimulationError,
  httpStatusOf,
  sanitizeFailureMessage,
  toSafeEnvelope,
  type MessageKey,
} from './safe-error.js';

const CID = '11111111-2222-3333-4444-555555555555';

describe('toSafeEnvelope', () => {
  it('maps a SimulationError to its code, fixed message and table retryable', () => {
    const envelope = toSafeEnvelope(
      new SimulationError('RATE_LIMITED', 'RATE_LIMITED_ACTIVE'),
      CID,
    );
    expect(envelope).toEqual({
      code: 'RATE_LIMITED',
      message: MESSAGES.RATE_LIMITED_ACTIVE,
      correlationId: CID,
      retryable: true,
    });
    expect(httpStatusOf('RATE_LIMITED')).toBe(429);
  });

  it('keeps field errors from the contract adapter', () => {
    const fieldErrors: FieldError[] = [
      {
        path: '/durationSeconds',
        code: 'OUT_OF_RANGE',
        message: 'Value is outside the allowed range.',
      },
    ];
    const envelope = toSafeEnvelope(
      new SimulationError('VALIDATION_ERROR', 'VALIDATION', fieldErrors),
      CID,
    );
    expect(envelope.fieldErrors).toEqual(fieldErrors);
  });

  it('maps any other thrown value to INTERNAL_ERROR without its message or stack', () => {
    const error = new Error('boom at /var/task/index.js bucket simtj-dev-artifacts-123456789012');
    const envelope = toSafeEnvelope(error, CID);
    expect(envelope).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'Internal error.',
      correlationId: CID,
      retryable: false,
    });
    expect(toSafeEnvelope('text', CID).code).toBe('INTERNAL_ERROR');
    expect(toSafeEnvelope(undefined, CID).code).toBe('INTERNAL_ERROR');
  });

  it('falls back to the generic envelope for an unknown message key', () => {
    const bad = new SimulationError('NOT_FOUND', 'NOT_A_KEY' as MessageKey);
    expect(toSafeEnvelope(bad, CID).code).toBe('INTERNAL_ERROR');
  });
});

describe('sanitizeFailureMessage', () => {
  it('keeps a clean message and bounds its length', () => {
    expect(sanitizeFailureMessage('The simulation failed.')).toBe('The simulation failed.');
    expect(sanitizeFailureMessage('x'.repeat(MAX_MESSAGE_LENGTH + 100))).toHaveLength(
      MAX_MESSAGE_LENGTH,
    );
  });

  it('removes stack frames, paths, ARNs, account IDs, bucket names and URLs line by line', () => {
    const text = [
      'netconvert stopped.',
      '    at Object.run (/var/task/index.js:10:5)',
      'see /home/user/work/file.xml',
      'arn:aws:s3:::bucket/key',
      'account 123456789012',
      'bucket simtj-dev-artifacts-abc',
      'https://bucket.s3.amazonaws.com/k?X-Amz-Signature=abc',
    ].join('\n');
    expect(sanitizeFailureMessage(text)).toBe('netconvert stopped.');
  });

  it('returns a generic message when nothing is left', () => {
    expect(sanitizeFailureMessage('arn:aws:s3:::only')).toBe('The run failed.');
  });
});

const LEAKS = [
  'at handler (/var/task/index.js:10:5)',
  '/Users/someone/project/file.ts',
  'C:\\Users\\someone\\file.txt',
  '123456789012',
  'arn:aws:ecs:us-west-2:123456789012:task/cluster/abc',
  'simtj-dev-artifacts-123456789012',
  'https://simtj-dev-artifacts.s3.amazonaws.com/k?X-Amz-Signature=abc',
];
const leakArb = fc.constantFrom(...LEAKS);
const textArb = fc.string({ unit: 'binary-ascii', maxLength: 80 });

describe('Feature: simulation-lifecycle', () => {
  it('property 13: Error envelopes never leak internals (Validates: Requirements 8.7, 15.4, 15.6)', () => {
    const thrown = fc.oneof(
      fc
        .record({
          code: fc.constantFrom(...ERROR_CODES),
          key: fc.constantFrom(...(Object.keys(MESSAGES) as MessageKey[])),
          leak: leakArb,
        })
        .map(
          ({ code, key, leak }) =>
            new SimulationError(code, key, [
              { path: '/x', code: 'REQUIRED', message: `bad ${leak} value` },
            ]),
        ),
      fc.tuple(textArb, leakArb, textArb).map(([a, leak, b]) => {
        const error = new Error(`${a} ${leak} ${b}`);
        error.stack = `Error: ${leak}\n    at f (${leak}:1:1)`;
        return error;
      }),
      leakArb,
      fc.anything(),
    );
    fc.assert(
      fc.property(thrown, (value) => {
        const envelope = toSafeEnvelope(value, CID);
        expect(parseContract('ErrorEnvelope', envelope).ok).toBe(true);
        expect(envelope.retryable).toBe(ERROR_CODE_TABLE[envelope.code].retryable);
        const text = JSON.stringify(envelope);
        for (const leak of LEAKS) expect(text).not.toContain(leak);
      }),
    );
    fc.assert(
      fc.property(textArb, leakArb, textArb, (a, leak, b) => {
        const out = sanitizeFailureMessage(`${a}\n${leak}\n${b}`);
        expect(out.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
        for (const l of LEAKS) expect(out).not.toContain(l);
      }),
    );
  });
});
