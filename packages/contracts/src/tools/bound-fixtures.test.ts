import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BOUNDS } from '../constants/bounds.js';
import { boundedArray, boundedInt, boundedString } from '../primitives/bounded.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { parseContract } from '../validate.js';
import { generateBoundFixtures, type BoundFixtureOptions } from './bound-fixtures.js';
import { GenerationError, type JsonValue } from './json-schema.js';

const PACKAGE_ROOT = fileURLToPath(new URL('../../', import.meta.url));

type Doc = Record<string, JsonValue>;

function filesByPath(options?: BoundFixtureOptions): Map<string, string> {
  return new Map(generateBoundFixtures(options).map((f) => [f.path, f.content]));
}

function generationError(options: BoundFixtureOptions): GenerationError {
  try {
    generateBoundFixtures(options);
  } catch (err) {
    if (err instanceof GenerationError) return err;
    throw err;
  }
  throw new Error('expected generation to fail');
}

const TestSchema = z.strictObject({
  name: boundedString('MAX_NAME_LENGTH', { pattern: /^[a-z]{1,120}$/ }),
  count: boundedInt(0, 'MAX_SEED'),
  tags: boundedArray(boundedString('MAX_CODE_LENGTH'), 'MAX_ASSUMPTIONS').optional(),
});

const TEST_SEED: Doc = { name: 'abc', count: 7, tags: ['t'] };

describe('generateBoundFixtures over the registry', () => {
  it('writes one fixture pair per bound ErrorEnvelope uses, in path order', () => {
    const files = generateBoundFixtures();
    const dir = 'fixtures/invalid/error-envelope';
    expect(files.map((f) => f.path)).toEqual(
      ['MAX_FIELD_ERRORS', 'MAX_JSON_POINTER_LENGTH', 'MAX_MESSAGE_LENGTH'].flatMap((b) => [
        `${dir}/bound-${b}.expected.json`,
        `${dir}/bound-${b}.json`,
      ]),
    );
    expect(generateBoundFixtures()).toEqual(files);
  });

  it('exceeds each bound by exactly one and fails only at that path', () => {
    const files = filesByPath();
    const cases = [
      { bound: 'MAX_MESSAGE_LENGTH', pointer: '/message', code: 'TOO_LONG' },
      { bound: 'MAX_FIELD_ERRORS', pointer: '/fieldErrors', code: 'TOO_MANY_ITEMS' },
      { bound: 'MAX_JSON_POINTER_LENGTH', pointer: '/fieldErrors/0/path', code: 'TOO_LONG' },
    ] as const;
    for (const { bound, pointer, code } of cases) {
      const base = `fixtures/invalid/error-envelope/bound-${bound}`;
      const doc = JSON.parse(files.get(`${base}.json`) ?? 'null') as Doc;
      const expected = JSON.parse(files.get(`${base}.expected.json`) ?? 'null') as unknown;
      expect(expected).toEqual({
        code: 'VALIDATION_ERROR',
        paths: [pointer],
        fieldCodes: { [pointer]: code },
        criteria: ['20.5'],
        refinements: [],
      });
      const fieldErrors = doc['fieldErrors'] as Doc[];
      const value =
        pointer === '/message'
          ? doc['message']
          : pointer === '/fieldErrors'
            ? fieldErrors
            : fieldErrors[0]?.['path'];
      expect((value as string | unknown[]).length, bound).toBe(BOUNDS[bound] + 1);
      const result = parseContract('ErrorEnvelope', doc);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.code).toBe('VALIDATION_ERROR');
        expect(result.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([
          [pointer, code],
        ]);
      }
    }
  });

  it('matches the committed bound fixtures byte for byte', () => {
    for (const file of generateBoundFixtures()) {
      expect(readFileSync(`${PACKAGE_ROOT}${file.path}`, 'utf8'), file.path).toBe(file.content);
    }
  });
});

describe('generateBoundFixtures on test contracts', () => {
  const contracts = { TestThing: { schema: TestSchema } };

  it('covers string, integer and array bounds, nested ones included', () => {
    const files = filesByPath({ contracts, seeds: { TestThing: [{ document: TEST_SEED }] } });
    const dir = 'fixtures/invalid/test-thing';
    const read = (bound: string) =>
      JSON.parse(files.get(`${dir}/bound-${bound}.json`) ?? 'null') as Doc;
    expect(files.size).toBe(8);
    // The string grows by its last character, so the pattern still matches up to its own limit.
    expect(read('MAX_NAME_LENGTH')['name']).toBe(`ab${'c'.repeat(BOUNDS.MAX_NAME_LENGTH - 1)}`);
    expect(read('MAX_SEED')['count']).toBe(BOUNDS.MAX_SEED + 1);
    expect(read('MAX_ASSUMPTIONS')['tags']).toEqual(
      Array.from({ length: BOUNDS.MAX_ASSUMPTIONS + 1 }, () => 't'),
    );
    expect((read('MAX_CODE_LENGTH')['tags'] as string[])[0]).toHaveLength(
      BOUNDS.MAX_CODE_LENGTH + 1,
    );
    expect(JSON.parse(files.get(`${dir}/bound-MAX_SEED.expected.json`) ?? 'null')).toMatchObject({
      paths: ['/count'],
      fieldCodes: { '/count': 'OUT_OF_RANGE' },
    });
  });

  it('skips constants no field uses as a bound', () => {
    const paths = [
      ...filesByPath({ contracts, seeds: { TestThing: [{ document: TEST_SEED }] } }).keys(),
    ];
    for (const name of [
      'MIN_SIGNAL_CYCLE_SECONDS',
      'MAX_SIGNAL_CYCLE_SECONDS',
      'PROJECT_DELETION_RECORD_RETENTION_SECONDS',
    ]) {
      expect(paths.some((p) => p.includes(name))).toBe(false);
    }
  });

  it('fails when a Contract has no seed, an invalid seed, or no seed reaching a bound', () => {
    expect(generationError({ contracts, seeds: {} }).lines).toEqual([
      'GEN-BOUNDFIX TestThing: no seed document in BOUND_FIXTURE_SEEDS',
    ]);
    expect(
      generationError({ contracts, seeds: { TestThing: [{ document: { name: 'abc' } }] } }).lines,
    ).toEqual(['GEN-BOUNDFIX TestThing: seed 0 is not valid (/count REQUIRED)']);
    const lines = generationError({
      contracts,
      seeds: { TestThing: [{ document: { name: 'abc', count: 1, tags: [] } }] },
    }).lines;
    expect(lines).toEqual([
      'GEN-BOUNDFIX TestThing: no seed reaches a field bounded by MAX_ASSUMPTIONS',
      'GEN-BOUNDFIX TestThing: no seed reaches a field bounded by MAX_CODE_LENGTH',
    ]);
  });

  it('refuses a fixture that does not fail for its bound alone, and arrayItem keeps items distinct', () => {
    // The second branch accepts a name one past MAX_CODE_LENGTH, so that fixture
    // would not fail at all; a name one past MAX_NAME_LENGTH fails the union at
    // the root, a second path. The generator refuses both.
    const Either = z.union([
      z.strictObject({ name: boundedString('MAX_CODE_LENGTH') }),
      z.strictObject({ name: boundedString('MAX_NAME_LENGTH') }),
    ]);
    const err = generationError({
      contracts: { Either: { schema: Either } },
      seeds: { Either: [{ document: { name: 'abc' } }] },
    });
    expect(err.lines).toEqual([
      'GEN-BOUNDFIX Either MAX_CODE_LENGTH at /name: expected only TOO_LONG there, got accepted',
      'GEN-BOUNDFIX Either MAX_NAME_LENGTH at /name: expected only TOO_LONG there, got (root) INVALID_TYPE',
    ]);

    const ids = boundedArray(boundedString('MAX_CODE_LENGTH'), 'MAX_ASSUMPTIONS', 1);
    const Unique = z.strictObject({ ids }).superRefine((value, ctx) => {
      value.ids.forEach((id, i) => {
        if (value.ids.indexOf(id) !== i) {
          addRefinementIssue(ctx, ['ids', i], { fieldCode: 'DUPLICATE' }, 'duplicate id');
        }
      });
    });
    const uniqueContracts = { Unique: { schema: Unique } };
    const document = { ids: ['a'] };
    const files = filesByPath({
      contracts: uniqueContracts,
      seeds: { Unique: [{ document, arrayItem: (_p, i) => `a${String(i)}` }] },
    });
    const doc = JSON.parse(
      files.get('fixtures/invalid/unique/bound-MAX_ASSUMPTIONS.json') ?? 'null',
    ) as { ids: string[] };
    expect(new Set(doc.ids).size).toBe(BOUNDS.MAX_ASSUMPTIONS + 1);
  });
});
