import { describe, expect, it } from 'vitest';
import { MAX_FIELD_ERRORS, MAX_MESSAGE_LENGTH } from '../constants/bounds.js';
import type { RefinementIssueParams } from '../primitives/refinement.js';
import { ErrorEnvelopeSchema, FieldErrorSchema } from './envelope.js';

const CORRELATION_ID = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';

const envelope = (overrides: Record<string, unknown> = {}) => ({
  code: 'VALIDATION_ERROR',
  message: 'The request is invalid.',
  correlationId: CORRELATION_ID,
  retryable: false,
  fieldErrors: [{ path: '/operations/0/opId', code: 'DUPLICATE', message: 'Duplicate opId.' }],
  ...overrides,
});

const issuePaths = (input: unknown) =>
  ErrorEnvelopeSchema.safeParse(input).error?.issues.map((i) => i.path.join('/'));

describe('ErrorEnvelopeSchema', () => {
  it('accepts a validation error with field errors and returns it unchanged', () => {
    const input = envelope();
    expect(ErrorEnvelopeSchema.parse(input)).toEqual(input);
  });

  it('accepts the project deletion codes with their table retryable values (6.9, 6.10)', () => {
    for (const [code, retryable] of [
      ['PROJECT_HAS_ACTIVE_RUNS', false],
      ['PROJECT_DELETION_FAILED', true],
    ] as const) {
      const input = { code, message: 'x', correlationId: CORRELATION_ID, retryable };
      expect(ErrorEnvelopeSchema.safeParse(input).success).toBe(true);
    }
  });

  it('accepts domain and error codes as field codes (24.47)', () => {
    const fieldErrors = [
      { path: '/boundary/coordinates/0', code: 'NOT_A_BOX', message: 'Not a box.' },
      { path: '/odMatrix/0/vehicleClass', code: 'OD_BUS_NOT_ALLOWED', message: 'No buses.' },
      { path: '', code: 'INVARIANT_VIOLATED', message: 'Invalid document.' },
    ];
    expect(ErrorEnvelopeSchema.safeParse(envelope({ fieldErrors })).success).toBe(true);
  });

  it('rejects a retryable value that differs from the table at /retryable (RF-15)', () => {
    for (const input of [
      envelope({ retryable: true }),
      envelope({ code: 'PROJECT_DELETION_FAILED', retryable: false, fieldErrors: undefined }),
      envelope({ code: 'PROJECT_HAS_ACTIVE_RUNS', retryable: true, fieldErrors: undefined }),
    ]) {
      const issues = ErrorEnvelopeSchema.safeParse(input).error?.issues ?? [];
      expect(issues).toHaveLength(1);
      expect(issues[0]?.path).toEqual(['retryable']);
      const params = (issues[0] as { params?: RefinementIssueParams }).params;
      expect(params).toEqual({ fieldCode: 'INVARIANT_VIOLATED' });
    }
  });

  it('rejects stack, cause and exception as undeclared properties (6.5)', () => {
    for (const key of ['stack', 'cause', 'exception']) {
      const issues = ErrorEnvelopeSchema.safeParse(envelope({ [key]: 'leak' })).error?.issues;
      expect(issues?.map((i) => [i.code, (i as { keys?: string[] }).keys])).toEqual([
        ['unrecognized_keys', [key]],
      ]);
    }
  });

  it('rejects an unknown code and a missing correlationId', () => {
    expect(issuePaths(envelope({ code: 'TEAPOT' }))).toEqual(['code']);
    const missing: Record<string, unknown> = envelope();
    delete missing.correlationId;
    expect(issuePaths(missing)).toEqual(['correlationId']);
  });

  it('bounds message length and fieldErrors count (6.4)', () => {
    expect(issuePaths(envelope({ message: 'x'.repeat(MAX_MESSAGE_LENGTH) }))).toBeUndefined();
    expect(issuePaths(envelope({ message: 'x'.repeat(MAX_MESSAGE_LENGTH + 1) }))).toEqual([
      'message',
    ]);
    const one = { path: '/a', code: 'REQUIRED', message: 'Required.' };
    expect(
      issuePaths(envelope({ fieldErrors: Array.from({ length: MAX_FIELD_ERRORS }, () => one) })),
    ).toBeUndefined();
    expect(
      issuePaths(
        envelope({ fieldErrors: Array.from({ length: MAX_FIELD_ERRORS + 1 }, () => one) }),
      ),
    ).toEqual(['fieldErrors']);
  });
});

describe('FieldErrorSchema', () => {
  it('accepts escaped JSON Pointers and rejects malformed ones (6.6)', () => {
    const fe = (path: string) => ({ path, code: 'REQUIRED', message: 'Required.' });
    for (const ok of ['', '/a', '/a~0b/c~1d', '/0/']) {
      expect(FieldErrorSchema.safeParse(fe(ok)).success).toBe(true);
    }
    for (const bad of ['a', '/a~2', '/~']) {
      expect(FieldErrorSchema.safeParse(fe(bad)).success).toBe(false);
    }
  });

  it('rejects an over-long field message, an unknown code and extra keys', () => {
    const base = { path: '/a', code: 'REQUIRED', message: 'Required.' };
    expect(
      FieldErrorSchema.safeParse({ ...base, message: 'x'.repeat(MAX_MESSAGE_LENGTH + 1) }).success,
    ).toBe(false);
    expect(FieldErrorSchema.safeParse({ ...base, code: 'NOPE' }).success).toBe(false);
    expect(FieldErrorSchema.safeParse({ ...base, value: 'secret' }).success).toBe(false);
  });
});
