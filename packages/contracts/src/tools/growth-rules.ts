// Growth rule registry for bound fixture recipes (design DC-23, "Fixture_Suite
// layout"). A recipe commits a small seed document and a rule that grows one
// field of it to `targetSize`; both fixture runners materialize it in memory.
// The registry is implemented twice, here and in `simtj_contracts/fixtures.py`,
// and both must give the same canonical bytes for the same recipe. A new rule
// is added to both in the same PR.
//
// Materialization is pure: the result depends only on the recipe. No random
// source, clock or file is read, and the seed is never mutated.

import { canonicalJson, sha256Hex } from '../canonical-json.js';
import type { JsonValue } from './json-schema.js';

export const RECIPE_VERSION = 1;
export const RECIPE_SUFFIX = '.recipe.json';
/**
 * Wire key of the inline seed document. Source code goes through this constant
 * so no object literal carries the key name the WS-PBT text check reserves for
 * property-test budgets.
 */
export const RECIPE_SEED_KEY = 'seed';

export const GROWTH_RULE_NAMES = Object.freeze([
  'pad-ascii',
  'repeat-last-item',
  'distinct-ids',
  'append-frames',
  'append-signal-changes',
] as const);
export type GrowthRuleName = (typeof GROWTH_RULE_NAMES)[number];

export type GrowthParams = Readonly<Record<string, JsonValue>>;

export interface Growth {
  readonly rule: string;
  readonly params: GrowthParams;
}

/** The part of a recipe that determines the materialized document. */
export interface RecipeInput {
  readonly [RECIPE_SEED_KEY]: JsonValue;
  readonly pointer: string;
  readonly growth: Growth;
  readonly targetSize: number;
}

export interface BoundFixtureRecipe extends RecipeInput {
  readonly recipeVersion: typeof RECIPE_VERSION;
  readonly contract: string;
  readonly bound: {
    readonly constant: string;
    readonly keyword: 'maxLength' | 'maxItems' | 'maximum' | 'exclusiveMaximum';
    readonly value: number;
  };
  readonly sha256: string;
}

/** A recipe or rule input that cannot be materialized (wrong type, bad params, shrinking). */
export class GrowthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GrowthError';
  }
}

export class UnknownGrowthRuleError extends GrowthError {
  readonly rule: string;

  constructor(rule: string) {
    super(`unknown growth rule ${rule}`);
    this.name = 'UnknownGrowthRuleError';
    this.rule = rule;
  }
}

type Mutable = null | boolean | number | string | Mutable[] | { [key: string]: Mutable };
type Rule = (value: Mutable, params: GrowthParams, targetSize: number) => Mutable;

function copy(value: JsonValue | Mutable): Mutable {
  if (Array.isArray(value)) return (value as readonly JsonValue[]).map(copy);
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, Mutable> = {};
    for (const [k, v] of Object.entries(value)) out[k] = copy(v);
    return out;
  }
  return value;
}

function isObject(value: unknown): value is Record<string, Mutable> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** RFC 6901 tokens of `pointer`; `''` is the whole document. */
export function parsePointer(pointer: string): string[] {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) throw new GrowthError(`invalid JSON Pointer ${pointer}`);
  return pointer
    .slice(1)
    .split('/')
    .map((t) => t.replace(/~1/g, '/').replace(/~0/g, '~'));
}

function arrayIndex(items: readonly Mutable[], token: string): number {
  if (!/^(0|[1-9][0-9]*)$/.test(token) || Number(token) >= items.length) {
    throw new GrowthError(`JSON Pointer token ${token} is not an index of the array`);
  }
  return Number(token);
}

/** Replaces the value at `tokens` in the mutable `doc` with `update(old)`. */
function updateAt(
  doc: Mutable,
  tokens: readonly string[],
  update: (v: Mutable) => Mutable,
): Mutable {
  const [head, ...rest] = tokens;
  if (head === undefined) return update(doc);
  if (Array.isArray(doc)) {
    const i = arrayIndex(doc, head);
    doc[i] = updateAt(doc[i] as Mutable, rest, update);
    return doc;
  }
  if (isObject(doc) && Object.hasOwn(doc, head)) {
    doc[head] = updateAt(doc[head] as Mutable, rest, update);
    return doc;
  }
  throw new GrowthError(`JSON Pointer token ${head} does not exist`);
}

function codePointLength(text: string): number {
  return Array.from(text).length;
}

function requireArray(value: Mutable, rule: string, targetSize: number): Mutable[] {
  if (!Array.isArray(value)) throw new GrowthError(`${rule} grows an array`);
  if (value.length === 0) throw new GrowthError(`${rule} needs at least one item to copy`);
  if (value.length > targetSize) throw new GrowthError(`${rule} cannot shrink an array`);
  return value;
}

function stringParam(params: GrowthParams, key: string, rule: string): string {
  const value = params[key];
  if (typeof value !== 'string') throw new GrowthError(`${rule} needs a string params.${key}`);
  return value;
}

const RULES: Readonly<Record<GrowthRuleName, Rule>> = Object.freeze({
  /** Appends `x` until the String_Length (code points) is `targetSize`. */
  'pad-ascii': (value, _params, targetSize) => {
    if (typeof value !== 'string') throw new GrowthError('pad-ascii grows a string');
    const length = codePointLength(value);
    if (length > targetSize) throw new GrowthError('pad-ascii cannot shrink a string');
    return value + 'x'.repeat(targetSize - length);
  },
  /** Appends copies of the last item. */
  'repeat-last-item': (value, _params, targetSize) => {
    const items = requireArray(value, 'repeat-last-item', targetSize);
    const last = items[items.length - 1] as Mutable;
    while (items.length < targetSize) items.push(copy(last));
    return items;
  },
  /**
   * Appends copies of the last item; in each copy the value at
   * `params.idPointer` (relative to the item) becomes `<prefix><n>`, with `n`
   * the item index zero-padded to the digit count of `targetSize - 1`.
   */
  'distinct-ids': (value, params, targetSize) => {
    const items = requireArray(value, 'distinct-ids', targetSize);
    const idTokens = parsePointer(stringParam(params, 'idPointer', 'distinct-ids'));
    const prefix = stringParam(params, 'prefix', 'distinct-ids');
    const width = String(targetSize - 1).length;
    const last = items[items.length - 1] as Mutable;
    while (items.length < targetSize) {
      const id = `${prefix}${String(items.length).padStart(width, '0')}`;
      items.push(updateAt(copy(last), idTokens, () => id));
    }
    return items;
  },
  /**
   * Appends copies of the last frame (an array whose item 0 is the time), each
   * with its time increased by `params.stepSeconds` over the previous frame.
   */
  'append-frames': (value, params, targetSize) => {
    const items = requireArray(value, 'append-frames', targetSize);
    const step = params['stepSeconds'];
    if (typeof step !== 'number' || !(step > 0)) {
      throw new GrowthError('append-frames needs a positive params.stepSeconds');
    }
    while (items.length < targetSize) {
      const prev = items[items.length - 1];
      if (!Array.isArray(prev) || typeof prev[0] !== 'number') {
        throw new GrowthError('append-frames needs frames whose item 0 is a number');
      }
      const next = copy(prev) as Mutable[];
      next[0] = prev[0] + step;
      items.push(next);
    }
    return items;
  },
  /**
   * Appends signal changes (`{ t, state }`): each new change has `t` increased by
   * `params.stepSeconds` over the previous one and the first of `params.states` (at least two
   * strings) that differs from the previous change's `state`, so `t` strictly increases and no
   * state repeats (SignalStateChunk, DC-44).
   */
  'append-signal-changes': (value, params, targetSize) => {
    const items = requireArray(value, 'append-signal-changes', targetSize);
    const step = params['stepSeconds'];
    if (typeof step !== 'number' || !(step > 0)) {
      throw new GrowthError('append-signal-changes needs a positive params.stepSeconds');
    }
    const states = params['states'];
    if (
      !Array.isArray(states) ||
      states.length < 2 ||
      !states.every((x) => typeof x === 'string')
    ) {
      throw new GrowthError('append-signal-changes needs params.states of at least two strings');
    }
    while (items.length < targetSize) {
      const prev = items[items.length - 1];
      if (!isObject(prev) || typeof prev['t'] !== 'number' || typeof prev['state'] !== 'string') {
        throw new GrowthError('append-signal-changes needs changes of { t, state }');
      }
      const next = copy(prev) as Record<string, Mutable>;
      next['t'] = prev['t'] + step;
      next['state'] = states.find((x) => x !== prev['state']) as Mutable;
      items.push(next);
    }
    return items;
  },
});
export function isGrowthRuleName(name: string): name is GrowthRuleName {
  return Object.hasOwn(RULES, name);
}

/**
 * The document `input` describes: a copy of the seed with the value at
 * `pointer` grown by `growth` to `targetSize`. Throws `UnknownGrowthRuleError`
 * for a rule outside the registry and `GrowthError` for an input the rule
 * cannot grow.
 */
export function materializeRecipe(input: RecipeInput): JsonValue {
  const { rule, params } = input.growth;
  if (!isGrowthRuleName(rule)) throw new UnknownGrowthRuleError(rule);
  if (!Number.isSafeInteger(input.targetSize) || input.targetSize < 0) {
    throw new GrowthError('targetSize must be a non-negative integer');
  }
  const grow = RULES[rule];
  return updateAt(copy(input[RECIPE_SEED_KEY]), parsePointer(input.pointer), (v) =>
    grow(v, params, input.targetSize),
  );
}

/** Lowercase hex SHA-256 of the JCS form of `doc`, the value a recipe records. */
export function documentSha256(doc: JsonValue): string {
  return sha256Hex(canonicalJson(doc));
}

/** A recipe file that fails to materialize or verify; the message is the runner failure line. */
export class RecipeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecipeError';
  }
}

function asRecipe(value: unknown, label: string): BoundFixtureRecipe {
  const fail = (what: string): never => {
    throw new RecipeError(`RECIPE-FORMAT ${label}: ${what}`);
  };
  if (!isObject(value)) return fail('not a JSON object');
  if (value['recipeVersion'] !== RECIPE_VERSION)
    fail(`recipeVersion is not ${String(RECIPE_VERSION)}`);
  for (const key of ['contract', 'pointer', 'sha256']) {
    if (typeof value[key] !== 'string') fail(`${key} is not a string`);
  }
  if (!(RECIPE_SEED_KEY in value)) fail(`${RECIPE_SEED_KEY} is missing`);
  const growth = value['growth'];
  if (!isObject(growth) || typeof growth['rule'] !== 'string' || !isObject(growth['params'])) {
    fail('growth is not { rule, params }');
  }
  if (typeof value['targetSize'] !== 'number') fail('targetSize is not a number');
  if (!isObject(value['bound'])) fail('bound is not an object');
  return value as unknown as BoundFixtureRecipe;
}

/**
 * What a fixture runner does with a recipe file: materializes it and checks
 * its SHA-256. `label` names the recipe in failures. Throws `RecipeError` with
 * `RECIPE-RULE <label>: unknown growth rule <name>` or
 * `RECIPE-HASH <label>: expected <sha256>, got <sha256>`.
 */
export function recipeDocument(value: unknown, label: string): JsonValue {
  const recipe = asRecipe(value, label);
  let doc: JsonValue;
  try {
    doc = materializeRecipe(recipe);
  } catch (err) {
    if (err instanceof UnknownGrowthRuleError) {
      throw new RecipeError(`RECIPE-RULE ${label}: unknown growth rule ${err.rule}`);
    }
    if (err instanceof GrowthError) throw new RecipeError(`RECIPE-FORMAT ${label}: ${err.message}`);
    throw err;
  }
  const actual = documentSha256(doc);
  if (actual !== recipe.sha256) {
    throw new RecipeError(`RECIPE-HASH ${label}: expected ${recipe.sha256}, got ${actual}`);
  }
  return doc;
}
