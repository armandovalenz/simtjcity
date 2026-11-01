import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MAX_FIELD_ERRORS, MAX_JSON_POINTER_LENGTH } from '../constants/bounds.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import {
  FIELD_ERROR_MESSAGES,
  escapeReferenceToken,
  toContractIssues,
  toErrorEnvelope,
  toJsonPointer,
  type ContractIssues,
} from './adapter.js';
import { ErrorEnvelopeSchema } from './envelope.js';

const CORRELATION_ID = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';

/** Parses with `reportInput: true`, as `parseContract` does, and normalizes. */
function issuesOf(schema: z.ZodType, input: unknown, contract?: string): ContractIssues {
  const result = schema.safeParse(input, { reportInput: true });
  if (result.success) throw new Error('expected a validation failure');
  return toContractIssues(result.error, contract === undefined ? {} : { contract });
}

const pairs = (issues: ContractIssues) => issues.fieldErrors.map((fe) => [fe.path, fe.code]);

describe('toJsonPointer', () => {
  it('escapes ~ as ~0 and / as ~1 (RFC 6901)', () => {
    expect(escapeReferenceToken('a~/b')).toBe('a~0~1b');
    expect(escapeReferenceToken('~1')).toBe('~01');
    expect(toJsonPointer(['ops', 0, 'x/y'])).toBe('/ops/0/x~1y');
    expect(toJsonPointer([])).toBe('');
  });
});

describe('toContractIssues path normalization', () => {
  const Op = z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('A'), a: z.int().max(3) }),
    z.strictObject({ type: z.literal('B'), b: z.string() }),
  ]);
  const Doc = z.strictObject({
    ops: z.array(Op).max(2),
    name: z.string().min(1).max(4),
    count: z.number(),
    'k/~': z.strictObject({ q: z.string() }),
  });
  const valid = { ops: [{ type: 'A', a: 1 }], name: 'ok', count: 1, 'k/~': { q: 'x' } };

  it('reports each undeclared key at its own path (1.3)', () => {
    const issues = issuesOf(Doc, { ...valid, stack: 'x', cause: 'y' });
    expect(issues.code).toBe('VALIDATION_ERROR');
    expect(pairs(issues)).toEqual([
      ['/cause', 'UNDECLARED_PROPERTY'],
      ['/stack', 'UNDECLARED_PROPERTY'],
    ]);
  });

  it('reports a missing key at the key path as REQUIRED (1.4)', () => {
    const rest: Record<string, unknown> = { ...valid };
    delete rest['count'];
    expect(pairs(issuesOf(Doc, rest))).toEqual([['/count', 'REQUIRED']]);
  });

  it('reports a present value of the wrong type as INVALID_TYPE', () => {
    expect(pairs(issuesOf(Doc, { ...valid, count: '1' }))).toEqual([['/count', 'INVALID_TYPE']]);
  });

  it('reports an unknown or missing discriminator at <element>/type as INVALID_ENUM (4.7)', () => {
    const issues = issuesOf(Doc, { ...valid, ops: [{ type: 'C' }, { a: 1 }] });
    expect(pairs(issues)).toEqual([
      ['/ops/0/type', 'INVALID_ENUM'],
      ['/ops/1/type', 'INVALID_ENUM'],
    ]);
  });

  it('escapes ~ and / in key names', () => {
    expect(pairs(issuesOf(Doc, { ...valid, 'k/~': {} }))).toEqual([['/k~1~0/q', 'REQUIRED']]);
  });

  it('maps size and range failures to their schema issue codes, sorted by path', () => {
    const ops = [
      { type: 'A', a: 1 },
      { type: 'A', a: 1 },
      { type: 'A', a: 1 },
    ];
    const issues = issuesOf(Doc, { ...valid, ops, name: 'toolong' });
    expect(pairs(issues)).toEqual([
      ['/name', 'TOO_LONG'],
      ['/ops', 'TOO_MANY_ITEMS'],
    ]);
    expect(pairs(issuesOf(Doc, { ...valid, ops: [{ type: 'A', a: 9 }] }))).toEqual([
      ['/ops/0/a', 'OUT_OF_RANGE'],
    ]);
    expect(pairs(issuesOf(Doc, { ...valid, name: '' }))).toEqual([['/name', 'TOO_SHORT']]);
  });
});

describe('FIELD_CODE_RULES', () => {
  const Cell = z.strictObject({ vehicleClass: z.enum(['passenger', 'taxi']) });

  it('maps vehicleClass "bus" to OD_BUS_NOT_ALLOWED under VALIDATION_ERROR (24.18)', () => {
    const issues = issuesOf(z.strictObject({ cells: z.array(Cell) }), {
      cells: [{ vehicleClass: 'passenger' }, { vehicleClass: 'bus' }],
    });
    expect(issues.code).toBe('VALIDATION_ERROR');
    expect(pairs(issues)).toEqual([['/cells/1/vehicleClass', 'OD_BUS_NOT_ALLOWED']]);
    expect(issues.fieldErrors[0]?.message).toBe(
      'Buses come only from scenario transit lines; remove this OD cell.',
    );
  });

  it('leaves other enum failures at vehicleClass as INVALID_ENUM', () => {
    expect(pairs(issuesOf(Cell, { vehicleClass: 'tram' }))).toEqual([
      ['/vehicleClass', 'INVALID_ENUM'],
    ]);
  });

  it('maps a maxItems failure at /features of ZoneSet to TOO_MANY_ZONES only for that contract (24.11)', () => {
    const ZoneSetLike = z.strictObject({ features: z.array(z.int()).max(1) });
    const input = { features: [1, 2] };
    expect(pairs(issuesOf(ZoneSetLike, input, 'ZoneSet'))).toEqual([
      ['/features', 'TOO_MANY_ZONES'],
    ]);
    expect(pairs(issuesOf(ZoneSetLike, input, 'Other'))).toEqual([['/features', 'TOO_MANY_ITEMS']]);
    const RequestLike = z.strictObject({ zones: ZoneSetLike });
    expect(pairs(issuesOf(RequestLike, { zones: input }, 'CreateZoneSetRequest'))).toEqual([
      ['/zones/features', 'TOO_MANY_ZONES'],
    ]);
  });
});

describe('refinement issues', () => {
  const Refined = z.strictObject({ ops: z.array(z.string()) }).superRefine((value, ctx) => {
    if (value.ops.length > 1) {
      addRefinementIssue(
        ctx,
        ['ops', 1],
        { fieldCode: 'DUPLICATE', topCode: 'CONFLICTING_OPERATIONS' },
        'Duplicate target.',
      );
    }
  });

  it('uses the refinement fieldCode and promotes topCode to the top-level code', () => {
    const issues = issuesOf(Refined, { ops: ['a', 'a'] });
    expect(issues.code).toBe('CONFLICTING_OPERATIONS');
    expect(pairs(issues)).toEqual([['/ops/1', 'DUPLICATE']]);
  });

  it('falls back to INVARIANT_VIOLATED for a custom issue without a known fieldCode', () => {
    const Bare = z.string().refine(() => false);
    const issues = issuesOf(Bare, 'x');
    expect(issues.code).toBe('VALIDATION_ERROR');
    expect(pairs(issues)).toEqual([['', 'INVARIANT_VIOLATED']]);
  });
});

describe('schemaVersion classification (18.4)', () => {
  const Doc = z.strictObject({ schemaVersion: schemaVersionField('Project'), name: z.string() });

  it('returns only UNSUPPORTED_SCHEMA_VERSION at /schemaVersion for a well-formed unreadable version', () => {
    for (const version of ['2.0.0', '1.1.0']) {
      const issues = issuesOf(Doc, { schemaVersion: version, extra: 1 });
      expect(issues.code).toBe('UNSUPPORTED_SCHEMA_VERSION');
      expect(pairs(issues)).toEqual([['/schemaVersion', 'UNSUPPORTED_SCHEMA_VERSION']]);
    }
  });

  it('returns VALIDATION_ERROR for a malformed version', () => {
    const issues = issuesOf(Doc, { schemaVersion: '1.0', name: 'x' });
    expect(issues.code).toBe('VALIDATION_ERROR');
    expect(pairs(issues)).toEqual([['/schemaVersion', 'INVALID_FORMAT']]);
  });
});

describe('field error messages', () => {
  it('come from fixed templates and never contain the rejected input', () => {
    const secret = 'person@example.com-SECRET';
    const Doc = z.strictObject({ email: z.string().max(5), role: z.enum(['admin']) });
    const issues = issuesOf(Doc, { email: secret, role: secret, [secret]: secret });
    expect(issues.fieldErrors.length).toBe(3);
    for (const fe of issues.fieldErrors) {
      expect(fe.message).not.toContain('SECRET');
      expect(Object.values(FIELD_ERROR_MESSAGES)).toContain(fe.message);
    }
  });
});

describe('toErrorEnvelope', () => {
  it('sets retryable from the error code table and produces a valid envelope', () => {
    const issues: ContractIssues = {
      code: 'VALIDATION_ERROR',
      fieldErrors: [{ path: '/name', code: 'REQUIRED', message: 'This field is required.' }],
    };
    const envelope = toErrorEnvelope(issues, CORRELATION_ID);
    expect(envelope).toEqual({
      code: 'VALIDATION_ERROR',
      message: 'The request failed validation.',
      correlationId: CORRELATION_ID,
      retryable: false,
      fieldErrors: issues.fieldErrors,
    });
    expect(ErrorEnvelopeSchema.safeParse(envelope).success).toBe(true);

    const retryable = toErrorEnvelope(
      { code: 'PROJECT_DELETION_FAILED', fieldErrors: [] },
      CORRELATION_ID,
    );
    expect(retryable.retryable).toBe(true);
    expect(retryable).not.toHaveProperty('fieldErrors');
    expect(ErrorEnvelopeSchema.safeParse(retryable).success).toBe(true);
  });

  it('keeps field errors, pointers and the message within their bounds', () => {
    const longPointer = `/${'a'.repeat(300)}/${'b'.repeat(300)}`;
    const fieldErrors = Array.from({ length: MAX_FIELD_ERRORS + 5 }, (_, i) => ({
      path: i === 0 ? longPointer : `/f${String(i)}`,
      code: 'REQUIRED' as const,
      message: 'This field is required.',
    }));
    const envelope = toErrorEnvelope(
      { code: 'VALIDATION_ERROR', fieldErrors },
      CORRELATION_ID,
      'x'.repeat(1_000),
    );
    expect(envelope.fieldErrors).toHaveLength(MAX_FIELD_ERRORS);
    expect(envelope.fieldErrors?.[0]?.path).toBe(`/${'a'.repeat(300)}`);
    expect(envelope.fieldErrors?.[0]?.path.length).toBeLessThanOrEqual(MAX_JSON_POINTER_LENGTH);
    expect(ErrorEnvelopeSchema.safeParse(envelope).success).toBe(true);
  });
});
