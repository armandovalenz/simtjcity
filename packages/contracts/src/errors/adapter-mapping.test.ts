// Adapter mapping and error table tests (task 4.4; Requirements 6.3, 6.6, 6.8,
// 6.9, 6.10). Every native Zod 4 issue code, and every `origin` of the size
// issues, is produced by a real schema and must map to a schema issue code
// other than INVARIANT_VIOLATED, unless the case is on the explicit allowlist.
// The Python twin is `python/src/simtj_contracts/test_adapter_mapping.py`.

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { addRefinementIssue } from '../primitives/refinement.js';
import { FIELD_ERROR_MESSAGES, GENERIC_FIELD_MESSAGE, toContractIssues } from './adapter.js';
import { ERROR_CODES, ERROR_CODE_TABLE, type FieldErrorEntryCode } from './codes.js';

const SECRET = 'SECRET-person@example.com';

interface MappingCase {
  readonly name: string;
  readonly schema: z.ZodType;
  readonly input: unknown;
  readonly expected: FieldErrorEntryCode;
}

function issuesOf(schema: z.ZodType, input: unknown) {
  const result = schema.safeParse(input, { reportInput: true });
  if (result.success) throw new Error('expected a validation failure');
  return { native: result.error.issues, mapped: toContractIssues(result.error) };
}

const Tagged = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('A') }),
  z.strictObject({ type: z.literal('B') }),
]);

const Refined = z.string().superRefine((_value, ctx) => {
  addRefinementIssue(ctx, [], { fieldCode: 'DUPLICATE' }, 'Duplicate.');
});

// Keyed by the pinned `$ZodIssue` code union, so a code added by a Zod upgrade
// fails `typecheck` until it gets a case here.
const CASES_BY_CODE: Readonly<Record<z.core.$ZodIssueCode, readonly MappingCase[]>> = {
  invalid_type: [
    {
      name: 'wrong type',
      schema: z.strictObject({ a: z.number() }),
      input: { a: SECRET },
      expected: 'INVALID_TYPE',
    },
    {
      name: 'missing key',
      schema: z.strictObject({ a: z.number() }),
      input: {},
      expected: 'REQUIRED',
    },
  ],
  too_big: [
    { name: 'string', schema: z.string().max(2), input: SECRET, expected: 'TOO_LONG' },
    {
      name: 'array',
      schema: z.array(z.string()).max(0),
      input: [SECRET],
      expected: 'TOO_MANY_ITEMS',
    },
  ],
  too_small: [
    { name: 'string', schema: z.string().min(64), input: SECRET, expected: 'TOO_SHORT' },
    {
      name: 'array',
      schema: z.array(z.string()).min(2),
      input: [SECRET],
      expected: 'TOO_FEW_ITEMS',
    },
  ],
  invalid_format: [
    { name: 'pattern', schema: z.string().regex(/^a$/), input: SECRET, expected: 'INVALID_FORMAT' },
    { name: 'uuid', schema: z.uuid(), input: SECRET, expected: 'INVALID_FORMAT' },
  ],
  not_multiple_of: [
    { name: 'multipleOf', schema: z.number().multipleOf(2), input: 3, expected: 'OUT_OF_RANGE' },
  ],
  unrecognized_keys: [
    {
      name: 'strict object',
      schema: z.strictObject({}),
      input: { [SECRET]: SECRET },
      expected: 'UNDECLARED_PROPERTY',
    },
  ],
  invalid_union: [
    {
      name: 'plain union',
      schema: z.union([z.number(), z.boolean()]),
      input: SECRET,
      expected: 'INVALID_TYPE',
    },
    {
      name: 'discriminated union',
      schema: Tagged,
      input: { type: SECRET },
      expected: 'INVALID_ENUM',
    },
  ],
  invalid_key: [
    {
      name: 'record key',
      schema: z.record(z.string().regex(/^a+$/), z.number()),
      input: { [SECRET]: 1 },
      expected: 'INVALID_FORMAT',
    },
    {
      name: 'map key that is not a property key',
      schema: z.map(z.number(), z.number()),
      input: new Map([[{}, 1]]),
      expected: 'INVALID_TYPE',
    },
  ],
  invalid_element: [
    {
      name: 'map value under a non-property key',
      schema: z.map(z.object({}), z.number()),
      input: new Map([[{}, SECRET]]),
      expected: 'INVALID_TYPE',
    },
  ],
  invalid_value: [
    { name: 'enum', schema: z.enum(['a']), input: SECRET, expected: 'INVALID_ENUM' },
    { name: 'literal', schema: z.literal('a'), input: SECRET, expected: 'INVALID_ENUM' },
  ],
  custom: [
    { name: 'refinement with fieldCode', schema: Refined, input: SECRET, expected: 'DUPLICATE' },
  ],
};

// The literal `origin` values of too_big / too_small in the pinned zod 4.6.7
// `$ZodIssueTooBig` / `$ZodIssueTooSmall` types (v4/core/errors.d.ts). The type
// also admits `string & {}`, so it cannot be checked exhaustively at compile time.
const SIZE_ORIGINS = [
  'number',
  'int',
  'bigint',
  'date',
  'string',
  'array',
  'set',
  'file',
] as const satisfies readonly z.core.$ZodIssueTooBig['origin'][];

const SIZE_CASES: Readonly<
  Record<(typeof SIZE_ORIGINS)[number], { big: [z.ZodType, unknown]; small: [z.ZodType, unknown] }>
> = {
  number: { big: [z.number().max(1), 2], small: [z.number().min(1), 0] },
  int: { big: [z.int(), 2 ** 60], small: [z.int(), -(2 ** 60)] },
  bigint: { big: [z.bigint().max(1n), 2n], small: [z.bigint().min(1n), 0n] },
  date: {
    big: [z.date().max(new Date(0)), new Date(1)],
    small: [z.date().min(new Date(1)), new Date(0)],
  },
  string: { big: [z.string().max(1), 'ab'], small: [z.string().min(2), 'a'] },
  array: { big: [z.array(z.int()).max(0), [1]], small: [z.array(z.int()).min(1), []] },
  set: { big: [z.set(z.int()).max(0), new Set([1])], small: [z.set(z.int()).min(1), new Set()] },
  file: {
    big: [z.file().max(1), new File(['ab'], 'f')],
    small: [z.file().min(2), new File(['a'], 'f')],
  },
};

/**
 * Inputs that map to INVARIANT_VIOLATED on purpose. Every other mapping that
 * produces INVARIANT_VIOLATED is a gap.
 */
const INTENTIONAL_INVARIANT_VIOLATED: readonly {
  reason: string;
  schema: z.ZodType;
  input: unknown;
}[] = [
  {
    // A rule of the contract failed and no field code names it; the Python
    // twin is a validator's value_error / assertion_error.
    reason: 'custom issue without a known fieldCode',
    schema: z.string().refine(() => false),
    input: SECRET,
  },
];

describe('Zod issue mapping (6.6)', () => {
  const allCases = Object.entries(CASES_BY_CODE).flatMap(([code, cases]) =>
    cases.map((c) => ({ code, ...c })),
  );

  it('has a case for every code of the pinned ZodIssueCode list', () => {
    // `z.ZodIssueCode` is deprecated as an API but is the runtime list of codes.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    expect(Object.keys(CASES_BY_CODE).sort()).toEqual(Object.values(z.ZodIssueCode).sort());
  });

  it.each(allCases)('$code ($name) maps to $expected', ({ code, schema, input, expected }) => {
    const { native, mapped } = issuesOf(schema, input);
    expect(native.map((i) => i.code)).toContain(code);
    expect(mapped.fieldErrors.map((fe) => fe.code)).toEqual([expected]);
    expect(expected).not.toBe('INVARIANT_VIOLATED');
  });

  it.each(SIZE_ORIGINS)(
    'too_big and too_small with origin %s do not fall to INVARIANT_VIOLATED',
    (origin) => {
      for (const [code, [schema, input]] of [
        ['too_big', SIZE_CASES[origin].big],
        ['too_small', SIZE_CASES[origin].small],
      ] as const) {
        const { native, mapped } = issuesOf(schema, input);
        expect(native).toHaveLength(1);
        expect(native[0]).toMatchObject({ code, origin });
        expect(mapped.fieldErrors).toHaveLength(1);
        expect(mapped.fieldErrors[0]?.code).not.toBe('INVARIANT_VIOLATED');
      }
    },
  );

  it('maps exactly the allowlisted cases to INVARIANT_VIOLATED', () => {
    for (const { schema, input } of INTENTIONAL_INVARIANT_VIOLATED) {
      expect(issuesOf(schema, input).mapped.fieldErrors.map((fe) => fe.code)).toEqual([
        'INVARIANT_VIOLATED',
      ]);
    }
  });

  it('never puts the rejected input into a field error message', () => {
    const templates = new Set([...Object.values(FIELD_ERROR_MESSAGES), GENERIC_FIELD_MESSAGE]);
    const inputs = [...allCases, ...INTENTIONAL_INVARIANT_VIOLATED];
    for (const { schema, input } of inputs) {
      for (const fe of issuesOf(schema, input).mapped.fieldErrors) {
        expect(fe.message).not.toContain('SECRET');
        expect(fe.message).not.toContain('example.com');
        expect(templates.has(fe.message)).toBe(true);
      }
    }
  });
});

describe('error code table rows fixed by the criteria', () => {
  it.each([
    // 6.3
    ['LAST_ADMIN', 409, false],
    ['USER_NOT_ALLOWLISTED', 404, false],
    // 6.8
    ['ROLE_CONFLICT', 409, false],
    ['NETWORK_CHECKSUM_MISMATCH', 500, false],
    ['NETWORK_PARSE_FAILED', 500, false],
    ['DEMAND_TOOL_FAILED', 500, false],
    ['DEMAND_UNROUTABLE_THRESHOLD', 422, false],
    ['DEMAND_EMPTY', 422, false],
    ['DEMAND_TRIP_CAP_EXCEEDED', 400, false],
    ['DEMAND_BUILD_TIMEOUT', 504, true],
    ['DEMAND_PERSIST_FAILED', 503, true],
    ['EVENT_INVALID', 400, false],
    ['TOPIC_ID_INVALID', 400, false],
    ['PUBLISH_FAILED', 503, true],
    ['EVENT_SEQUENCE_STALE', 409, false],
    // 6.10
    ['PROJECT_HAS_ACTIVE_RUNS', 409, false],
    ['PROJECT_DELETION_FAILED', 503, true],
  ] as const)('%s is HTTP %i, retryable %s', (code, http, retryable) => {
    expect(ERROR_CODE_TABLE[code]).toEqual({ http, retryable });
  });

  it('ERROR_CODES contains both project deletion codes (6.9)', () => {
    expect(ERROR_CODES).toContain('PROJECT_HAS_ACTIVE_RUNS');
    expect(ERROR_CODES).toContain('PROJECT_DELETION_FAILED');
  });
});
