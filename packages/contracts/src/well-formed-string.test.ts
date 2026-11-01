// Well_Formed_String (20.12, DC-24) and the too-short tuple mapping (DC-22
// addendum). A lone surrogate in any Contract string gives exactly one issue,
// `INVALID_TYPE` at the field's pointer, at any length; a tuple with too few
// items gives one `TOO_FEW_ITEMS` at the tuple's pointer.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BOUNDS } from './constants/bounds.js';
import { toContractIssues, toErrorEnvelope } from './errors/adapter.js';
import { ErrorEnvelopeSchema } from './errors/envelope.js';
import { boundedString, NOT_WELL_FORMED_MESSAGE } from './primitives/bounded.js';
import { Sha256ChecksumSchema } from './primitives/checksum.js';
import { PositionSchema } from './primitives/geo.js';
import { ID_SCHEMAS, UuidSchema } from './primitives/ids.js';
import { UtcTimestampSchema } from './primitives/time.js';
import { parseContract } from './validate.js';

const SRC_DIR = fileURLToPath(new URL('.', import.meta.url));
const LONE = '\ud83d';
const CORRELATION_ID = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';

function issuesOf(schema: z.ZodType, input: unknown): [string, string][] {
  const parsed = schema.safeParse(input, { reportInput: true });
  expect(parsed.success).toBe(false);
  if (parsed.success) return [];
  return toContractIssues(parsed.error).fieldErrors.map((fe) => [fe.path, fe.code]);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : [];
  });
}

describe('Well_Formed_String (DC-24, 20.12)', () => {
  it("no module in src other than primitives/bounded.ts calls Zod's string() constructor", () => {
    // Any formatting: `z.string(`, `z\n  .string (`, or a named `string(` import.
    const call = /(?<![\w$])string\s*\(/;
    const offenders = sourceFiles(SRC_DIR)
      .map((path) => relative(SRC_DIR, path).split(sep).join('/'))
      .filter((path) => path !== 'primitives/bounded.ts')
      .filter((path) => call.test(readFileSync(join(SRC_DIR, path), 'utf8')));
    expect(offenders).toEqual([]);
  });

  const Doc = z.strictObject({
    text: boundedString('MAX_MESSAGE_LENGTH'),
    projectId: ID_SCHEMAS.prj,
    createdAt: UtcTimestampSchema,
    checksum: Sha256ChecksumSchema,
    correlationId: UuidSchema,
    status: z.enum(['READY', 'FAILED']),
    kind: z.literal('stop'),
  });
  const valid = {
    text: 'ok',
    projectId: 'prj-1',
    createdAt: '2026-10-31T00:00:00Z',
    checksum: `sha256:${'0'.repeat(64)}`,
    correlationId: CORRELATION_ID,
    status: 'READY',
    kind: 'stop',
  };

  it('accepts the valid document', () => {
    expect(Doc.safeParse(valid).success).toBe(true);
  });

  it.each([
    ['text', LONE],
    ['text', 'x'.repeat(BOUNDS.MAX_MESSAGE_LENGTH + 5) + LONE],
    ['projectId', `prj-${LONE}`],
    ['projectId', `prj-${'a'.repeat(80)}${LONE}`],
    ['createdAt', `2026-10-31T00:00:00Z${LONE}`],
    ['checksum', `sha256:${LONE}`],
    ['correlationId', LONE],
    ['status', `READY${LONE}`],
    ['kind', LONE],
  ])('a lone surrogate in %s gives only INVALID_TYPE there', (key, value) => {
    expect(issuesOf(Doc, { ...valid, [key]: value })).toEqual([[`/${key}`, 'INVALID_TYPE']]);
  });

  it('the issue message is fixed and never echoes the input', () => {
    const parsed = boundedString('MAX_NAME_LENGTH').safeParse(`secret${LONE}`);
    expect(parsed.error?.issues).toHaveLength(1);
    expect(parsed.error?.issues[0]?.message).toBe(NOT_WELL_FORMED_MESSAGE);
  });

  it('a discriminator tag that is not well-formed gives INVALID_TYPE at <element>/type', () => {
    const Ops = z.strictObject({
      ops: z.array(
        z.discriminatedUnion('type', [
          z.strictObject({ type: z.literal('A') }),
          z.strictObject({ type: z.literal('B') }),
        ]),
      ),
    });
    expect(issuesOf(Ops, { ops: [{ type: `A${LONE}` }] })).toEqual([
      ['/ops/0/type', 'INVALID_TYPE'],
    ]);
    expect(issuesOf(Ops, { ops: [{ type: 'C' }] })).toEqual([['/ops/0/type', 'INVALID_ENUM']]);
  });

  it('a lone surrogate in a registered Contract gives only INVALID_TYPE at its pointer', () => {
    const doc = {
      code: 'VALIDATION_ERROR',
      message: 'x'.repeat(BOUNDS.MAX_MESSAGE_LENGTH + 5) + LONE,
      correlationId: CORRELATION_ID,
      retryable: false,
    };
    const result = parseContract('ErrorEnvelope', doc);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.code).toBe('VALIDATION_ERROR');
    expect(result.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([
      ['/message', 'INVALID_TYPE'],
    ]);
  });

  it('an undeclared key holding a lone surrogate gives UNDECLARED_PROPERTY at its pointer', () => {
    const doc = {
      code: 'VALIDATION_ERROR',
      message: 'm',
      correlationId: CORRELATION_ID,
      retryable: false,
      [`k${LONE}`]: 1,
      [`j\udc00`]: 2,
    };
    const result = parseContract('ErrorEnvelope', doc);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([
      ['/j\udc00', 'UNDECLARED_PROPERTY'],
      [`/k${LONE}`, 'UNDECLARED_PROPERTY'],
    ]);
  });

  it('Zod also reports the other errors of an object with a lone-surrogate key', () => {
    // Known difference: pydantic-core stops at the key and reports nothing else for
    // that object, so Python gives only the UNDECLARED_PROPERTY issue here (see
    // test_well_formed_string.py).
    const doc = { code: 'VALIDATION_ERROR', message: 'm', [`k${LONE}`]: 1 };
    const result = parseContract('ErrorEnvelope', doc);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([
      ['/correlationId', 'REQUIRED'],
      [`/k${LONE}`, 'UNDECLARED_PROPERTY'],
      ['/retryable', 'REQUIRED'],
    ]);
  });

  it('toErrorEnvelope replaces lone surrogates in message and paths with U+FFFD', () => {
    const doc = {
      code: 'VALIDATION_ERROR',
      message: 'm',
      correlationId: CORRELATION_ID,
      retryable: false,
      [`k${LONE}`]: 1,
    };
    const result = parseContract('ErrorEnvelope', doc);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.fieldErrors.map((fe) => fe.path)).toEqual([`/k${LONE}`]);
    const envelope = toErrorEnvelope(result.issues, CORRELATION_ID, `bad \udc00${LONE} text`);
    expect(envelope.message).toBe('bad \ufffd\ufffd text');
    expect(envelope.fieldErrors?.map((fe) => fe.path)).toEqual(['/k\ufffd']);
    expect(ErrorEnvelopeSchema.safeParse(envelope).success).toBe(true);
  });
});

describe('tuple length (DC-22 addendum)', () => {
  const Stop = z.strictObject({ position: PositionSchema });

  it.each([[[1]], [[]]])('a too-short position %j gives one TOO_FEW_ITEMS', (position) => {
    expect(issuesOf(Stop, { position })).toEqual([['/position', 'TOO_FEW_ITEMS']]);
  });

  it('a three-element position gives one TOO_MANY_ITEMS', () => {
    expect(issuesOf(Stop, { position: [1, 2, 3] })).toEqual([['/position', 'TOO_MANY_ITEMS']]);
  });

  // 6.6 parity with the Python adapter: a present-but-out-of-range element keeps its
  // element index and never collapses to a TOO_FEW_ITEMS at the tuple path. This matches
  // the committed study-area bound-MAX_LATITUDE / bound-MAX_LONGITUDE `.expected.json`.
  it.each([
    [[-117, 91], '/position/1'],
    [[181, 32], '/position/0'],
  ])('an out-of-range element %j reports OUT_OF_RANGE at its index', (position, pointer) => {
    expect(issuesOf(Stop, { position })).toEqual([[pointer, 'OUT_OF_RANGE']]);
  });
});
