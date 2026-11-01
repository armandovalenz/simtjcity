import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { boundedString } from '../primitives/bounded.js';
import { PositionSchema } from '../primitives/geo.js';
import { UUID_PATTERN } from '../primitives/ids.js';
import { UTC_TIMESTAMP_PATTERN, UtcTimestampSchema } from '../primitives/time.js';
import { JSON_POINTER_PATTERN } from '../errors/envelope.js';
import { CONTRACT_NAMES } from '../registry.js';
import {
  BUNDLE_FILE,
  GenerationError,
  JSON_SCHEMA_DIALECT,
  contractSchemaPath,
  generateJsonSchemas,
  scanPattern,
  sortKeysDeep,
  type JsonValue,
} from './json-schema.js';

function generationError(contracts: Record<string, { schema: z.ZodType }>): GenerationError {
  try {
    generateJsonSchemas(contracts);
  } catch (err) {
    if (err instanceof GenerationError) return err;
    throw err;
  }
  throw new Error('expected generation to fail');
}

function generatedSchema(schema: z.ZodType): Record<string, unknown> {
  const files = generateJsonSchemas({ T: { schema } });
  const file = files.find((f) => f.path === 'schema/T.schema.json');
  if (file === undefined) throw new Error('missing schema/T.schema.json');
  return JSON.parse(file.content) as Record<string, unknown>;
}

const name = boundedString('MAX_NAME_LENGTH');

describe('generateJsonSchemas over the registry', () => {
  const sortedNames = [...CONTRACT_NAMES].sort();

  it('writes one schema per Contract plus the bundle, in name order', () => {
    const files = generateJsonSchemas();
    expect(files.map((f) => f.path)).toEqual([
      ...sortedNames.map((n) => contractSchemaPath(n)),
      BUNDLE_FILE,
    ]);
  });

  it('declares draft 2020-12 and bundles every Contract under $defs', () => {
    const files = generateJsonSchemas();
    const one = JSON.parse(files[0]?.content ?? '') as Record<string, unknown>;
    const bundle = JSON.parse(files.at(-1)?.content ?? '') as {
      $schema: string;
      $defs: Record<string, Record<string, unknown>>;
    };
    expect(one['$schema']).toBe(JSON_SCHEMA_DIALECT);
    expect(bundle.$schema).toBe(JSON_SCHEMA_DIALECT);
    expect(Object.keys(bundle.$defs).sort()).toEqual(sortedNames);
    const firstName = sortedNames[0];
    const def = { ...one };
    delete def['$schema'];
    expect(bundle.$defs[firstName as string]).toEqual(def);
  });

  it('is byte-identical across runs, with sorted keys, LF and a trailing newline', () => {
    const first = generateJsonSchemas();
    const second = generateJsonSchemas();
    expect(second).toEqual(first);
    for (const file of first) {
      expect(file.content.endsWith('}\n')).toBe(true);
      expect(file.content).not.toContain('\r');
      const parsed = JSON.parse(file.content) as JsonValue;
      expect(file.content).toBe(`${JSON.stringify(sortKeysDeep(parsed), null, 2)}\n`);
    }
  });

  it('does not depend on the registration order', () => {
    const a = z.strictObject({ a: name });
    const b = z.strictObject({ b: name });
    expect(generateJsonSchemas({ B: { schema: b }, A: { schema: a } })).toEqual(
      generateJsonSchemas({ A: { schema: a }, B: { schema: b } }),
    );
  });
});

describe('discriminator emission', () => {
  const TestUnion = z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('A'), a: name }),
    z.strictObject({ type: z.literal('B'), b: name }),
  ]);

  it('marks a discriminated union with discriminator.propertyName', () => {
    const schema = generatedSchema(z.strictObject({ op: TestUnion }));
    const op = (schema['properties'] as Record<string, Record<string, unknown>>)['op'];
    expect(op?.['discriminator']).toEqual({ propertyName: 'type' });
    expect(op?.['oneOf']).toHaveLength(2);
  });

  it('uses the union key, whatever it is called', () => {
    const kinded = z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('x') }),
      z.strictObject({ kind: z.literal('y') }),
    ]);
    expect(generatedSchema(kinded)['discriminator']).toEqual({ propertyName: 'kind' });
  });

  it('leaves a plain union without a discriminator', () => {
    const schema = generatedSchema(z.union([z.literal('a'), z.literal('b')]));
    expect(schema).not.toHaveProperty('discriminator');
  });
});

describe('date-time stripping', () => {
  it('removes format: date-time and keeps the timestamp pattern', () => {
    const schema = generatedSchema(
      z.strictObject({ at: UtcTimestampSchema.meta({ format: 'date-time' }) }),
    );
    const at = (schema['properties'] as Record<string, Record<string, unknown>>)['at'];
    expect(at).not.toHaveProperty('format');
    expect(at?.['pattern']).toBe(UTC_TIMESTAMP_PATTERN.source);
  });
});

describe('GEN-BOUND', () => {
  it('rejects a maxLength without x-simtj-bound (the 16.6 negative check)', () => {
    const err = generationError({ T: { schema: z.strictObject({ a: z.string().max(7) }) } });
    expect(err.code).toBe('GEN-BOUND');
    expect(err.lines).toEqual([
      'GEN-BOUND schema/T.schema.json#/properties/a: maxLength has no x-simtj-bound (Requirement 20.2)',
    ]);
  });

  it('rejects maxItems, maximum and exclusiveMaximum without x-simtj-bound', () => {
    const err = generationError({
      T: {
        schema: z.strictObject({
          items: z.array(name).max(3),
          n: z.number().max(5),
          m: z.number().lt(5),
        }),
      },
    });
    expect(err.lines).toEqual([
      'GEN-BOUND schema/T.schema.json#/properties/items: maxItems has no x-simtj-bound (Requirement 20.2)',
      'GEN-BOUND schema/T.schema.json#/properties/n: maximum has no x-simtj-bound (Requirement 20.2)',
      'GEN-BOUND schema/T.schema.json#/properties/m: exclusiveMaximum has no x-simtj-bound (Requirement 20.2)',
    ]);
  });

  it('rejects a bound whose value differs from the named constant', () => {
    const err = generationError({
      T: {
        schema: z.strictObject({
          a: z.string().max(7).meta({ 'x-simtj-bound': 'MAX_NAME_LENGTH' }),
        }),
      },
    });
    expect(err.lines).toEqual([
      'GEN-BOUND schema/T.schema.json#/properties/a: maxLength 7 differs from MAX_NAME_LENGTH (120) (Requirement 20.2)',
    ]);
  });

  it('rejects an x-simtj-bound that names no Contract_Constant', () => {
    const err = generationError({
      T: { schema: z.strictObject({ a: z.string().max(7).meta({ 'x-simtj-bound': 'MAX_NOPE' }) }) },
    });
    expect(err.lines[0]).toContain('"MAX_NOPE" is not a Contract_Constant');
  });

  it('rejects unbounded strings and arrays (Requirement 20.3)', () => {
    const err = generationError({
      T: {
        schema: z.strictObject({
          s: z.string(),
          p: z.string().regex(/^[a-z]+$/),
          l: z.array(name),
        }),
      },
    });
    expect(err.lines).toEqual([
      'GEN-BOUND schema/T.schema.json#/properties/s: string has no maxLength (Requirement 20.3)',
      'GEN-BOUND schema/T.schema.json#/properties/p: string has no maxLength (Requirement 20.3)',
      'GEN-BOUND schema/T.schema.json#/properties/l: array has no maxItems (Requirement 20.3)',
    ]);
  });

  it('accepts fixed-length tuples, fixed patterns, enums, literals and plain integers', () => {
    expect(() =>
      generateJsonSchemas({
        T: {
          schema: z.strictObject({
            position: PositionSchema,
            at: UtcTimestampSchema,
            kind: z.enum(['a', 'b']),
            tag: z.literal('t'),
            count: z.int(),
          }),
        },
      }),
    ).not.toThrow();
  });
});

describe('GEN-REGEX', () => {
  it('rejects a non-portable pattern with its schema path and construct', () => {
    const err = generationError({
      T: { schema: z.strictObject({ a: boundedString('MAX_NAME_LENGTH', { pattern: /^\d+$/ }) }) },
    });
    expect(err.code).toBe('GEN-REGEX');
    expect(err.lines).toEqual([
      'GEN-REGEX schema/T.schema.json#/properties/a/pattern: shorthand class \\d',
    ]);
  });

  it('rejects regex flags, which JSON Schema cannot carry', () => {
    const err = generationError({
      T: { schema: z.strictObject({ a: boundedString('MAX_NAME_LENGTH', { pattern: /^a$/i }) }) },
    });
    expect(err.lines).toEqual(['GEN-REGEX schema/T.schema.json#/properties/a: regex flags /i']);
  });

  it.each([
    ['^(?=a)', 'lookahead (?='],
    ['^(?!a)', 'negative lookahead (?!'],
    ['(?<=a)b', 'lookbehind (?<='],
    ['(?<!a)b', 'negative lookbehind (?<!'],
    ['(?<n>a)', 'named group'],
    ['(a)\\1', 'backreference \\1'],
    ['\\bword', 'word boundary \\b'],
    ['[\\w-]', 'shorthand class \\w'],
    ['\\p{L}', 'Unicode property \\p'],
    ['(?i)a', 'group modifier (?i'],
    ['[a[b]]', 'nested character class ['],
    ['[a&&b]', 'character class set operation &&'],
  ])('flags %s as %s', (pattern, construct) => {
    expect(scanPattern(pattern).forbidden).toBe(construct);
  });

  it.each([
    UTC_TIMESTAMP_PATTERN.source,
    UUID_PATTERN.source,
    JSON_POINTER_PATTERN.source,
    '^[!-.0-~]{1,128}$',
    '^v[0-9]{6}$',
    '^(?:a|b)+$',
  ])('accepts the portable pattern %s', (pattern) => {
    expect(scanPattern(pattern).forbidden).toBeNull();
  });

  it('tells bounded from unbounded quantifiers', () => {
    expect(scanPattern('^[a-z]{0,47}$').unbounded).toBe(false);
    expect(scanPattern('^[a-z+*]$').unbounded).toBe(false);
    expect(scanPattern('^a\\+$').unbounded).toBe(false);
    expect(scanPattern('^a+$').unbounded).toBe(true);
    expect(scanPattern('^a{2,}$').unbounded).toBe(true);
  });
});

describe('GEN-SCHEMA', () => {
  it('names the Contract when Zod cannot represent it', () => {
    const err = generationError({ T: { schema: z.strictObject({ n: z.bigint() }) } });
    expect(err.code).toBe('GEN-SCHEMA');
    expect(err.lines).toHaveLength(1);
    expect(err.lines[0]).toMatch(/^GEN-SCHEMA T: /);
  });

  it('rejects an object schema that allows undeclared properties (16.3)', () => {
    const err = generationError({ T: { schema: z.looseObject({ a: name }) } });
    expect(err.lines).toEqual([
      'GEN-SCHEMA T: object at schema/T.schema.json# does not set additionalProperties: false',
    ]);
  });
});
