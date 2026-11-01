import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../canonical-json.js';
import { CONTRACT_FIXTURES_DIR } from '../fixtures-path.js';
import {
  GROWTH_RULE_NAMES,
  GrowthError,
  RECIPE_SEED_KEY,
  RecipeError,
  UnknownGrowthRuleError,
  documentSha256,
  materializeRecipe,
  recipeDocument,
  type RecipeInput,
} from './growth-rules.js';
import type { JsonValue } from './json-schema.js';

/** Committed cross-language vectors; `test_fixtures.py` asserts the same file. */
interface Vector extends RecipeInput {
  readonly name: string;
  readonly canonical?: string;
  readonly sha256: string;
}

const VECTORS = (
  JSON.parse(readFileSync(join(CONTRACT_FIXTURES_DIR, 'growth-rules', 'vectors.json'), 'utf8')) as {
    vectors: Vector[];
  }
).vectors;

function recipeFrom(vector: Vector, changes: Partial<RecipeInput> = {}): unknown {
  return {
    recipeVersion: 1,
    contract: 'TestThing',
    bound: { constant: 'MAX_X', keyword: 'maxItems', value: vector.targetSize - 1 },
    ...vector,
    ...changes,
  };
}

function recipeError(run: () => unknown): string {
  try {
    run();
  } catch (err) {
    if (err instanceof RecipeError) return err.message;
    throw err;
  }
  throw new Error('expected a RecipeError');
}

describe('growth rules (DC-23)', () => {
  it('has a committed vector for every rule in the registry', () => {
    const rules = new Set(VECTORS.map((v) => v.growth.rule));
    expect([...rules].sort()).toEqual([...GROWTH_RULE_NAMES].sort());
  });

  it.each(VECTORS)('$name gives the committed canonical bytes and SHA-256', (vector) => {
    const doc = materializeRecipe(vector);
    if (vector.canonical !== undefined) expect(canonicalJson(doc)).toBe(vector.canonical);
    expect(documentSha256(doc)).toBe(vector.sha256);
  });

  it('is pure: the seed is not mutated and a second run gives the same document', () => {
    const vector = VECTORS.find((v) => v.name === 'append-frames');
    expect(vector).toBeDefined();
    if (vector === undefined) return;
    const before = canonicalJson(vector[RECIPE_SEED_KEY]);
    const first = materializeRecipe(vector);
    expect(canonicalJson(vector[RECIPE_SEED_KEY])).toBe(before);
    expect(materializeRecipe(vector)).toEqual(first);
  });

  it('rejects an unknown rule and inputs a rule cannot grow', () => {
    const base: RecipeInput = {
      [RECIPE_SEED_KEY]: { items: [] as JsonValue[], name: 'abc' },
      pointer: '/items',
      growth: { rule: 'repeat-last-item', params: {} },
      targetSize: 3,
    };
    expect(() => materializeRecipe({ ...base, growth: { rule: 'nope', params: {} } })).toThrow(
      UnknownGrowthRuleError,
    );
    expect(() => materializeRecipe(base)).toThrow(GrowthError);
    expect(() =>
      materializeRecipe({ ...base, pointer: '/name', growth: { rule: 'pad-ascii', params: {} } }),
    ).not.toThrow();
    expect(() =>
      materializeRecipe({
        ...base,
        pointer: '/name',
        growth: { rule: 'pad-ascii', params: {} },
        targetSize: 2,
      }),
    ).toThrow(GrowthError);
    expect(() => materializeRecipe({ ...base, pointer: '/missing' })).toThrow(GrowthError);
  });
});

describe('recipeDocument (fixture runner check, DC-23)', () => {
  const vector = VECTORS.find((v) => v.name === 'distinct-ids');
  if (vector === undefined) throw new Error('missing distinct-ids vector');

  it('returns the materialized document of a matching recipe', () => {
    expect(canonicalJson(recipeDocument(recipeFrom(vector), 'r.recipe.json'))).toBe(
      vector.canonical,
    );
  });

  it('fails with RECIPE-HASH when one seed value changed', () => {
    const changed = { ops: [{ opId: 'op-a', x: 2 }] };
    const actual = documentSha256(materializeRecipe({ ...vector, [RECIPE_SEED_KEY]: changed }));
    expect(
      recipeError(() =>
        recipeDocument(recipeFrom(vector, { [RECIPE_SEED_KEY]: changed }), 'r.recipe.json'),
      ),
    ).toBe(`RECIPE-HASH r.recipe.json: expected ${vector.sha256}, got ${actual}`);
  });

  it('fails with RECIPE-RULE for a rule outside the registry', () => {
    expect(
      recipeError(() =>
        recipeDocument(
          recipeFrom(vector, { growth: { rule: 'grow-sideways', params: {} } }),
          'r.recipe.json',
        ),
      ),
    ).toBe('RECIPE-RULE r.recipe.json: unknown growth rule grow-sideways');
  });
});
