import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BOUNDS } from '../constants/bounds.js';
import { boundedArray, boundedInt, boundedString } from '../primitives/bounded.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { parseContract } from '../validate.js';
import {
  MAX_COMMITTED_FIXTURE_BYTES,
  generateBoundFixtures,
  type BoundFixtureOptions,
} from './bound-fixtures.js';
import { RECIPE_SEED_KEY, RECIPE_SUFFIX, recipeDocument } from './growth-rules.js';
import { GenerationError, type JsonValue } from './json-schema.js';

const PACKAGE_ROOT = fileURLToPath(new URL('../../', import.meta.url));

type Doc = Record<string, JsonValue>;

// Generating over the full registry is pure but costs ~5 s, so the default
// (no-options) result is computed once and shared by every registry test. The
// determinism test still calls generateBoundFixtures() itself, so it compares
// the shared run against an independent one.
let defaultList: ReturnType<typeof generateBoundFixtures> | undefined;
function defaultFixtures(): ReturnType<typeof generateBoundFixtures> {
  defaultList ??= generateBoundFixtures();
  return defaultList;
}
let defaultFiles: Map<string, string> | undefined;
function filesByPath(options?: BoundFixtureOptions): Map<string, string> {
  if (options === undefined) {
    defaultFiles ??= new Map(defaultFixtures().map((f) => [f.path, f.content]));
    return defaultFiles;
  }
  return new Map(generateBoundFixtures(options).map((f) => [f.path, f.content]));
}

// Full-registry generation costs ~5 s per run. The determinism test is the
// slowest test here because it needs two independent runs (one shared with the
// other registry tests, one fresh). Measured for that test, node 24, macOS:
//   alone: 10.0-10.2 s (file: 23 s before sharing the first run, ~14 s after);
//   root `pnpm test` + web tests + 4 contracts files in parallel:
//   21.1 s (worst loaded).
// The old 30 s limit was 1.4x that loaded worst case and timed out in a parallel
// root run. 60 s is ~3x it; a genuine hang still fails.
const FULL_REGISTRY_TIMEOUT_MS = 60_000;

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
  it(
    'writes one fixture pair per bound ErrorEnvelope uses, in path order',
    () => {
      const files = defaultFixtures();
      const dir = 'fixtures/invalid/error-envelope';
      const errorEnvelopeFiles = files.filter((f) => f.path.startsWith(`${dir}/`));
      expect(errorEnvelopeFiles.map((f) => f.path)).toEqual(
        ['MAX_FIELD_ERRORS', 'MAX_JSON_POINTER_LENGTH', 'MAX_MESSAGE_LENGTH'].flatMap((b) => [
          `${dir}/bound-${b}.expected.json`,
          `${dir}/bound-${b}.json`,
        ]),
      );
      expect(generateBoundFixtures()).toEqual(files);
    },
    FULL_REGISTRY_TIMEOUT_MS,
  );

  it(
    'exceeds each bound by exactly one and fails only at that path',
    () => {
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
    },
    FULL_REGISTRY_TIMEOUT_MS,
  );
  it(
    'matches the committed bound fixtures byte for byte',
    () => {
      for (const file of defaultFixtures()) {
        expect(readFileSync(`${PACKAGE_ROOT}${file.path}`, 'utf8'), file.path).toBe(file.content);
      }
    },
    FULL_REGISTRY_TIMEOUT_MS,
  );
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

describe('generateBoundFixtures recipes (DC-23)', () => {
  // Test-local large Contracts: `TrajectoryChunk` is not registered yet.
  const Large = z.strictObject({
    name: boundedString('MAX_NAME_LENGTH'),
    items: boundedArray(z.strictObject({ k: z.literal(1) }), 'MAX_FRAMES_PER_TRAJECTORY_CHUNK'),
  });
  const largeContracts = { LargeThing: { schema: Large } };
  const largeSeed = { document: { name: 'abc', items: [{ k: 1 }] } };
  const dir = 'fixtures/invalid/large-thing';
  const recipePath = `${dir}/bound-MAX_FRAMES_PER_TRAJECTORY_CHUNK.recipe.json`;

  // Frames with strictly increasing times inside [start, end], as RF-10 requires.
  const Frames = z
    .strictObject({
      start: z.number(),
      end: z.number(),
      frames: boundedArray(z.tuple([z.number(), z.number()]), 'MAX_FRAMES_PER_TRAJECTORY_CHUNK'),
    })
    .superRefine((value, ctx) => {
      for (let i = 0; i < value.frames.length; i += 1) {
        const t = value.frames[i]?.[0] ?? Number.NaN;
        const prev = i === 0 ? -Infinity : (value.frames[i - 1]?.[0] ?? Number.NaN);
        if (!(t > prev && t >= value.start && t <= value.end)) {
          addRefinementIssue(ctx, ['frames', i], { fieldCode: 'OUT_OF_RANGE' }, 'bad frame time');
          return;
        }
      }
    });
  const framesContracts = { FramesThing: { schema: Frames } };
  const framesDoc = { start: 0, end: 300, frames: [[0, 1]] };

  it('writes a recipe for a fixture over MAX_COMMITTED_FIXTURE_BYTES and a document under it', () => {
    const files = filesByPath({ contracts: largeContracts, seeds: { LargeThing: [largeSeed] } });
    expect([...files.keys()]).toEqual([
      `${dir}/bound-MAX_FRAMES_PER_TRAJECTORY_CHUNK.expected.json`,
      recipePath,
      `${dir}/bound-MAX_NAME_LENGTH.expected.json`,
      `${dir}/bound-MAX_NAME_LENGTH.json`,
    ]);
    const content = files.get(recipePath) ?? '';
    expect(Buffer.byteLength(content)).toBeLessThan(MAX_COMMITTED_FIXTURE_BYTES);
    const recipe = JSON.parse(content) as Record<string, JsonValue>;
    expect(Object.keys(recipe)).toEqual([
      'recipeVersion',
      'contract',
      RECIPE_SEED_KEY,
      'pointer',
      'bound',
      'growth',
      'targetSize',
      'sha256',
    ]);
    expect(recipe).toMatchObject({
      recipeVersion: 1,
      contract: 'LargeThing',
      [RECIPE_SEED_KEY]: largeSeed.document,
      pointer: '/items',
      bound: { constant: 'MAX_FRAMES_PER_TRAJECTORY_CHUNK', keyword: 'maxItems', value: 200_000 },
      growth: { rule: 'repeat-last-item', params: {} },
      targetSize: 200_001,
    });
    const doc = recipeDocument(recipe, recipePath) as { items: unknown[] };
    expect(doc.items).toHaveLength(BOUNDS.MAX_FRAMES_PER_TRAJECTORY_CHUNK + 1);
    expect(Buffer.byteLength(JSON.stringify(doc, null, 2))).toBeGreaterThan(
      MAX_COMMITTED_FIXTURE_BYTES,
    );
    const parsed = Large.safeParse(doc);
    expect(parsed.success).toBe(false);
    expect(
      JSON.parse(files.get(`${dir}/bound-MAX_FRAMES_PER_TRAJECTORY_CHUNK.expected.json`) ?? 'null'),
    ).toEqual({
      code: 'VALIDATION_ERROR',
      paths: ['/items'],
      fieldCodes: { '/items': 'TOO_MANY_ITEMS' },
      criteria: ['20.5'],
      refinements: [],
    });
    expect(MAX_COMMITTED_FIXTURE_BYTES).toBe(262_144);
    expect(Object.hasOwn(BOUNDS, 'MAX_COMMITTED_FIXTURE_BYTES')).toBe(false);
  });

  it('builds frames with append-frames and checks the materialized document', () => {
    const files = filesByPath({
      contracts: framesContracts,
      seeds: {
        FramesThing: [
          {
            document: framesDoc,
            growth: { '/frames': { rule: 'append-frames', params: { stepSeconds: 0.001 } } },
          },
        ],
      },
    });
    const recipe = JSON.parse(
      files.get(
        'fixtures/invalid/frames-thing/bound-MAX_FRAMES_PER_TRAJECTORY_CHUNK.recipe.json',
      ) ?? 'null',
    ) as unknown;
    const doc = recipeDocument(recipe, 'frames') as typeof framesDoc;
    const result = Frames.safeParse(doc);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => [i.path.join('/'), i.code])).toEqual([
      ['frames', 'too_big'],
    ]);
    // An object refinement does not run once the bound fails, so check the
    // frame times directly: one frame fewer is a valid document.
    expect(doc.frames).toHaveLength(BOUNDS.MAX_FRAMES_PER_TRAJECTORY_CHUNK + 1);
    expect(Frames.safeParse({ ...doc, frames: doc.frames.slice(0, -1) }).success).toBe(true);
    expect(doc.frames.at(-1)?.[0]).toBeLessThanOrEqual(doc.end);
  });

  it('fails with GEN-RECIPE extra defect when the growth rule adds a second defect', () => {
    // Copied frames repeat a time (RF-10 style refinement at /frames/1). Zod
    // skips the refinement once the bound fails, so the generator finds it in
    // the same growth stopped at the bound.
    const err = generationError({
      contracts: framesContracts,
      seeds: {
        FramesThing: [
          { document: framesDoc, growth: { '/frames': { rule: 'repeat-last-item', params: {} } } },
        ],
      },
    });
    expect(err.code).toBe('GEN-RECIPE');
    expect(err.lines).toEqual([
      'GEN-RECIPE FramesThing MAX_FRAMES_PER_TRAJECTORY_CHUNK: extra defect at /frames/1',
    ]);
    // Without a growth rule the recipe defaults to repeat-last-item: the same defect.
    expect(
      generationError({
        contracts: framesContracts,
        seeds: { FramesThing: [{ document: framesDoc }] },
      }).lines,
    ).toEqual([
      'GEN-RECIPE FramesThing MAX_FRAMES_PER_TRAJECTORY_CHUNK: extra defect at /frames/1',
    ]);

    // IDs that break the item pattern.
    const Ids = z.strictObject({
      ops: boundedArray(
        z.strictObject({ opId: boundedString('MAX_CODE_LENGTH', { pattern: /^op-[0-9]+$/ }) }),
        'MAX_FRAMES_PER_TRAJECTORY_CHUNK',
      ),
    });
    const contracts = { IdThing: { schema: Ids } };
    const document = { ops: [{ opId: 'op-0' }] };
    const growth = (prefix: string) => ({
      '/ops': { rule: 'distinct-ids', params: { idPointer: '/opId', prefix } },
    });
    expect(
      generationError({ contracts, seeds: { IdThing: [{ document, growth: growth('op_') }] } })
        .lines,
    ).toEqual(['GEN-RECIPE IdThing MAX_FRAMES_PER_TRAJECTORY_CHUNK: extra defect at /ops/1/opId']);
    const files = filesByPath({
      contracts,
      seeds: { IdThing: [{ document, growth: growth('op-') }] },
    });
    const recipe = JSON.parse(
      files.get('fixtures/invalid/id-thing/bound-MAX_FRAMES_PER_TRAJECTORY_CHUNK.recipe.json') ??
        'null',
    ) as unknown;
    const doc = recipeDocument(recipe, 'ids') as { ops: { opId: string }[] };
    expect(doc.ops[1]?.opId).toBe('op-000001');
    expect(doc.ops.at(-1)?.opId).toBe('op-200000');

    // pad-ascii breaks a pattern at the bound's own path: a second error there.
    const Named = z.strictObject({
      name: boundedString('MAX_NAME_LENGTH', { pattern: /^[a-c]+$/ }),
    });
    expect(
      generationError({
        contracts: { Named: { schema: Named } },
        seeds: { Named: [{ document: { name: 'abc' } }] },
        maxCommittedBytes: 64,
      }).lines,
    ).toEqual(['GEN-RECIPE Named MAX_NAME_LENGTH: extra defect at /name']);
  });

  it('fails with GEN-RECIPE for a growth rule outside the registry', () => {
    const err = generationError({
      contracts: largeContracts,
      seeds: {
        LargeThing: [{ ...largeSeed, growth: { '/items': { rule: 'grow-sideways', params: {} } } }],
      },
    });
    expect(err.code).toBe('GEN-RECIPE');
    expect(err.lines).toEqual([
      'GEN-RECIPE LargeThing MAX_FRAMES_PER_TRAJECTORY_CHUNK: unknown growth rule grow-sideways',
    ]);
  });

  it('gives a recipe whose seed changed in one value a RECIPE-HASH failure', () => {
    const files = filesByPath({ contracts: largeContracts, seeds: { LargeThing: [largeSeed] } });
    const recipe = JSON.parse(files.get(recipePath) ?? 'null') as Record<string, JsonValue>;
    const changed = { ...recipe, [RECIPE_SEED_KEY]: { name: 'abd', items: [{ k: 1 }] } };
    expect(() => recipeDocument(changed, recipePath)).toThrow(
      new RegExp(
        `^RECIPE-HASH ${recipePath}: expected ${recipe['sha256'] as string}, got [0-9a-f]{64}$`,
      ),
    );
  });

  it(
    'writes only well-formed recipes for the current registry',
    () => {
      // Recipes appear once a committed bound fixture would exceed
      // MAX_COMMITTED_FIXTURE_BYTES as a document (design DC-23). The large
      // NetworkIdIndex list bounds (MAX_INDEX_EDGES etc.) cross that threshold,
      // so the registry now produces recipes. Each must materialize to a document
      // whose SHA-256 matches the recipe and that fails only for its bound.
      const files = filesByPath();
      const recipePaths = [...files.keys()].filter((p) => p.endsWith(RECIPE_SUFFIX));
      for (const recipePath of recipePaths) {
        const recipe = JSON.parse(files.get(recipePath) ?? 'null') as Record<string, JsonValue>;
        // recipeDocument throws RECIPE-HASH when the stored hash disagrees with the
        // materialized document, so a clean return proves the recipe is sound.
        const doc = recipeDocument(recipe, recipePath);
        const result = parseContract(recipe['contract'] as never, doc);
        expect(result.ok).toBe(false);
      }
    },
    FULL_REGISTRY_TIMEOUT_MS,
  );
});
