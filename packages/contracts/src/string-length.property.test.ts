// Property 57 (design "Correctness Properties"; DC-21, DC-24): every string
// length bound counts Unicode code points for a Well_Formed_String, and a string
// with an unpaired surrogate is rejected with only INVALID_TYPE, at any length. The fields are the unpatterned string nodes
// with `minLength` or `maxLength` in the committed `schema/*.schema.json` of the
// registered Contracts, reached through each Contract's bound fixture seeds.
// Pattern-constrained strings are ASCII-only and covered by Property 6.
//
// Requirements 20.9, 20.10, 20.12.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toJsonPointer } from './errors/adapter.js';
import { CONTRACT_NAMES, type ContractName } from './registry.js';
import { BOUND_FIXTURE_SEEDS } from './tools/bound-fixture-seeds.js';
import type { JsonValue } from './tools/json-schema.js';
import { parseContract } from './validate.js';

const SCHEMA_DIR = fileURLToPath(new URL('../schema', import.meta.url));

type JsonObject = Readonly<Record<string, JsonValue>>;
type Token = string | number;

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function escapeToken(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

/** An unpatterned, non-enumerated string node with a length bound. */
function isLengthBoundedString(node: JsonObject): boolean {
  const type = node['type'];
  const isString = type === 'string' || (Array.isArray(type) && type.includes('string'));
  return (
    isString &&
    !('pattern' in node) &&
    !('enum' in node) &&
    !('const' in node) &&
    (typeof node['minLength'] === 'number' || typeof node['maxLength'] === 'number')
  );
}

/** Schema pointers of every length-bounded string node, whatever the seeds hold. */
function boundedStringNodes(node: JsonValue, at: string, out: Set<string>): void {
  if (Array.isArray(node)) {
    (node as readonly JsonValue[]).forEach((item, i) => {
      boundedStringNodes(item, `${at}/${String(i)}`, out);
    });
  } else if (isObject(node)) {
    if (isLengthBoundedString(node)) out.add(at);
    for (const [key, child] of Object.entries(node)) {
      boundedStringNodes(child, `${at}/${escapeToken(key)}`, out);
    }
  }
}

interface StringField {
  readonly contract: ContractName;
  readonly document: JsonValue;
  readonly tokens: readonly Token[];
  readonly pointer: string;
  readonly schemaAt: string;
  readonly min: number;
  readonly max: number | null;
}

/** Length-bounded string fields of `value` under `node`, with their schema pointer. */
function locate(
  node: JsonValue,
  schemaAt: string,
  value: JsonValue,
  tokens: readonly Token[],
  out: { tokens: readonly Token[]; schemaAt: string; node: JsonObject }[],
): void {
  if (!isObject(node)) return;
  if (typeof value === 'string' && isLengthBoundedString(node)) {
    out.push({ tokens, schemaAt, node });
  }
  for (const key of ['allOf', 'anyOf', 'oneOf']) {
    const branches = node[key];
    if (!Array.isArray(branches)) continue;
    (branches as readonly JsonValue[]).forEach((branch, i) => {
      locate(branch, `${schemaAt}/${key}/${String(i)}`, value, tokens, out);
    });
  }
  if (Array.isArray(value)) {
    const rawPrefix = node['prefixItems'];
    const prefix: readonly JsonValue[] = Array.isArray(rawPrefix)
      ? (rawPrefix as readonly JsonValue[])
      : [];
    (value as readonly JsonValue[]).forEach((item, i) => {
      if (i < prefix.length) {
        locate(
          prefix[i] as JsonValue,
          `${schemaAt}/prefixItems/${String(i)}`,
          item,
          [...tokens, i],
          out,
        );
      } else if (node['items'] !== undefined) {
        locate(node['items'], `${schemaAt}/items`, item, [...tokens, i], out);
      }
    });
  } else if (isObject(value)) {
    const props = node['properties'];
    for (const [key, child] of Object.entries(value)) {
      if (isObject(props) && Object.hasOwn(props, key)) {
        locate(
          props[key] as JsonValue,
          `${schemaAt}/properties/${escapeToken(key)}`,
          child,
          [...tokens, key],
          out,
        );
      } else if (node['additionalProperties'] !== undefined) {
        locate(
          node['additionalProperties'],
          `${schemaAt}/additionalProperties`,
          child,
          [...tokens, key],
          out,
        );
      }
    }
  }
}

function withValueAt(doc: JsonValue, tokens: readonly Token[], replacement: JsonValue): JsonValue {
  const [head, ...rest] = tokens;
  if (head === undefined) return replacement;
  if (Array.isArray(doc)) {
    const copy = [...(doc as readonly JsonValue[])];
    copy[head as number] = withValueAt(copy[head as number] as JsonValue, rest, replacement);
    return copy;
  }
  const obj = doc as JsonObject;
  return { ...obj, [head]: withValueAt(obj[head] as JsonValue, rest, replacement) };
}

function loadFields(): { fields: StringField[]; unreached: string[] } {
  const fields: StringField[] = [];
  const unreached: string[] = [];
  for (const contract of CONTRACT_NAMES) {
    const schema = JSON.parse(
      readFileSync(join(SCHEMA_DIR, `${contract}.schema.json`), 'utf8'),
    ) as JsonValue;
    const all = new Set<string>();
    boundedStringNodes(schema, '', all);
    const reached = new Set<string>();
    for (const fixtureSeed of BOUND_FIXTURE_SEEDS[contract] ?? []) {
      const found: { tokens: readonly Token[]; schemaAt: string; node: JsonObject }[] = [];
      locate(schema, '', fixtureSeed.document, [], found);
      for (const { tokens, schemaAt, node } of found) {
        reached.add(schemaAt);
        const min = node['minLength'];
        const max = node['maxLength'];
        fields.push({
          contract,
          document: fixtureSeed.document,
          tokens,
          pointer: toJsonPointer(tokens),
          schemaAt,
          min: typeof min === 'number' ? min : 0,
          max: typeof max === 'number' ? max : null,
        });
      }
    }
    for (const at of all) if (!reached.has(at)) unreached.push(`${contract}#${at}`);
  }
  return { fields, unreached };
}

const { fields: FIELDS, unreached: UNREACHED } = loadFields();

/** Reference predicate of String_Length: the string iterator yields a pair once. */
function codePoints(s: string): number {
  return Array.from(s).length;
}

/** Reference predicate of Well_Formed_String: no unpaired UTF-16 surrogate. */
function wellFormed(s: string): boolean {
  return s.isWellFormed();
}

const asciiChar = fc.integer({ min: 0x20, max: 0x7e }).map((c) => String.fromCodePoint(c));
const otherBmpChar = fc
  .oneof(fc.integer({ min: 0x80, max: 0xd7ff }), fc.integer({ min: 0xe000, max: 0xffff }))
  .map((c) => String.fromCodePoint(c));
const nonBmpChar = fc.integer({ min: 0x10000, max: 0x10ffff }).map((c) => String.fromCodePoint(c));
const loneSurrogate = fc.integer({ min: 0xd800, max: 0xdfff }).map((c) => String.fromCharCode(c));
const anyChar = fc.oneof(asciiChar, otherBmpChar, nonBmpChar, loneSurrogate);

/** Element counts near each bound (bound - 2 to bound + 2), plus a few anywhere in range. */
function targetLength(field: StringField): fc.Arbitrary<number> {
  const bounds = [field.min, ...(field.max === null ? [] : [field.max])];
  const top = (field.max ?? field.min + 64) + 2;
  const near = bounds.map((b) => fc.integer({ min: Math.max(0, b - 2), max: b + 2 }));
  return fc.oneof(
    { arbitrary: fc.oneof(...near), weight: 4 },
    { arbitrary: fc.integer({ min: 0, max: top }), weight: 1 },
  );
}

/**
 * Strings of `n` iterator elements: mixed characters, or mostly non-BMP so the
 * UTF-16 length exceeds the bound while the code point count stays within it.
 */
function stringOf(n: number): fc.Arbitrary<string> {
  const mixed = fc.array(anyChar, { minLength: n, maxLength: n });
  const astral = fc.array(
    fc.oneof({ arbitrary: nonBmpChar, weight: 4 }, { arbitrary: anyChar, weight: 1 }),
    {
      minLength: n,
      maxLength: n,
    },
  );
  return fc.oneof(mixed, astral).map((chars) => chars.join(''));
}

const fieldAndString = fc.constantFrom(...FIELDS).chain((field) =>
  targetLength(field)
    .chain(stringOf)
    .map((s) => ({ field, s })),
);

describe('Feature: data-contracts', () => {
  it('reaches every length-bounded unpatterned string field through the bound fixture seeds', () => {
    expect(FIELDS.length).toBeGreaterThan(0);
    expect(UNREACHED).toEqual([]);
    expect(FIELDS.map((f) => `${f.contract}${f.pointer}`)).toEqual(
      expect.arrayContaining(['ErrorEnvelope/message', 'ErrorEnvelope/fieldErrors/0/message']),
    );
  });

  it('counts a surrogate pair once, unlike UTF-16 length, and tells lone surrogates apart', () => {
    const pair = '\ud83d\udea6';
    expect(codePoints(pair)).toBe(1);
    expect(pair.length).toBe(2);
    expect(wellFormed(pair)).toBe(true);
    expect(wellFormed('\ud83d')).toBe(false);
    expect(wellFormed('a\udea6\ud83d')).toBe(false);
  });

  it('Property 57: String length bounds count Unicode code points (TypeScript) (Validates: Requirements 20.9, 20.10, 20.12)', () => {
    fc.assert(
      fc.property(fieldAndString, ({ field, s }) => {
        const doc = withValueAt(field.document, field.tokens, s);
        const result = parseContract(field.contract, doc);
        if (!wellFormed(s)) {
          expect(result.ok).toBe(false);
          if (result.ok) return;
          expect(result.issues.code).toBe('VALIDATION_ERROR');
          expect(result.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([
            [field.pointer, 'INVALID_TYPE'],
          ]);
          return;
        }
        const length = codePoints(s);
        const tooShort = length < field.min;
        const tooLong = field.max !== null && length > field.max;
        if (!tooShort && !tooLong) {
          expect(result.ok).toBe(true);
          return;
        }
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.issues.code).toBe('VALIDATION_ERROR');
        expect(result.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([
          [field.pointer, tooShort ? 'TOO_SHORT' : 'TOO_LONG'],
        ]);
      }),
    );
  });
});
