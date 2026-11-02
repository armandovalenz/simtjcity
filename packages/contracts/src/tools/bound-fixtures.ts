// Bound fixture generation step (Requirement 20.5; design "Fixture_Suite
// layout"). Pure: it returns `invalid/<contract>/bound-<CONSTANT>.json` and its
// `.expected.json` for every Contract_Constant that bounds a field of a
// registered Contract, and never touches the file system. `tools/generate.ts`
// writes the returned files.
//
// A bound is a schema node carrying `x-simtj-bound` (the `bounded*` helpers set
// it next to the maximum), so constants that bound no field
// (`MIN_SIGNAL_CYCLE_SECONDS`, `MAX_SIGNAL_CYCLE_SECONDS`,
// `PROJECT_DELETION_RECORD_RETENTION_SECONDS`) and type floors get no fixture.
// For each bound the generator takes the first field of a seed document that
// carries it and makes it exceed the bound by exactly one: one character over
// `maxLength`, one item over `maxItems`, one unit over `maximum`. It then parses
// the result and fails unless the only field error is the bound itself, so a
// fixture never carries a second defect.
//
// A fixture whose file would be larger than `MAX_COMMITTED_FIXTURE_BYTES` is
// returned as `bound-<CONSTANT>.recipe.json` instead (design DC-23): the seed,
// the pointer of the grown field, a growth rule from `growth-rules.ts`, the
// target size and the SHA-256 of the materialized document. The single-defect
// check then runs on the document the recipe materializes, and a failure there
// is `GEN-RECIPE`.

import type { z } from 'zod';
import { BOUNDS } from '../constants/bounds.js';
import { toContractIssues, toJsonPointer } from '../errors/adapter.js';
import type { SchemaIssueCode } from '../errors/codes.js';
import { BOUND_META_KEY } from '../primitives/bounded.js';
import { CONTRACTS } from '../registry.js';
import { BOUND_FIXTURE_SEEDS, type BoundFixtureSeed } from './bound-fixture-seeds.js';
import {
  GrowthError,
  RECIPE_SEED_KEY,
  RECIPE_SUFFIX,
  RECIPE_VERSION,
  UnknownGrowthRuleError,
  documentSha256,
  materializeRecipe,
  type BoundFixtureRecipe,
  type Growth,
} from './growth-rules.js';
import {
  GenerationError,
  contractSchemaPath,
  generateJsonSchemas,
  type GeneratedFile,
  type JsonValue,
} from './json-schema.js';

export const INVALID_FIXTURES_DIR = 'fixtures/invalid';
export const BOUND_FIXTURE_PREFIX = 'bound-';
/** Criterion every bound fixture covers. */
export const BOUND_FIXTURE_CRITERION = '20.5';
/**
 * Largest bound fixture committed as a document, in bytes (256 KiB). A tooling
 * limit, not a Contract_Constant: it is not in `BOUNDS`, `constants.py` or
 * `py/constants.json` (design DC-23).
 */
export const MAX_COMMITTED_FIXTURE_BYTES = 262_144;

type BoundKeyword = 'maxLength' | 'maxItems' | 'maximum' | 'exclusiveMaximum';

const FIELD_CODE: Readonly<Record<BoundKeyword, SchemaIssueCode>> = Object.freeze({
  maxLength: 'TOO_LONG',
  maxItems: 'TOO_MANY_ITEMS',
  maximum: 'OUT_OF_RANGE',
  exclusiveMaximum: 'OUT_OF_RANGE',
});

/** Growth rule of a recipe whose seed names none for the grown field. */
const DEFAULT_GROWTH: Readonly<Record<BoundKeyword, Growth | null>> = Object.freeze({
  maxLength: { rule: 'pad-ascii', params: {} },
  maxItems: { rule: 'repeat-last-item', params: {} },
  maximum: null,
  exclusiveMaximum: null,
});

export interface BoundFixtureContract {
  readonly schema: z.ZodType;
}

export interface BoundFixtureOptions {
  readonly contracts?: Readonly<Record<string, BoundFixtureContract>>;
  readonly seeds?: Readonly<Record<string, readonly BoundFixtureSeed[]>>;
  /** Defaults to `MAX_COMMITTED_FIXTURE_BYTES`; tests lower it. */
  readonly maxCommittedBytes?: number;
}

/** Shape of the generated `.expected.json`, same keys as the hand-written ones. */
export interface BoundFixtureExpected {
  readonly code: 'VALIDATION_ERROR';
  readonly paths: readonly string[];
  readonly fieldCodes: Readonly<Record<string, string>>;
  readonly criteria: readonly string[];
  readonly refinements: readonly string[];
}

type JsonObject = Readonly<Record<string, JsonValue>>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `ErrorEnvelope` -> `error-envelope`; the fixture runners use the same rule. */
export function contractDirName(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

/** Deterministic fixture serialization: seed key order, two-space indent, trailing newline. */
function serialize(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// Locating bounded fields

interface BoundLocation {
  readonly tokens: readonly (string | number)[];
  readonly bound: keyof typeof BOUNDS;
  readonly keyword: BoundKeyword;
  readonly limit: number;
}

function isBoundName(name: unknown): name is keyof typeof BOUNDS {
  return typeof name === 'string' && Object.hasOwn(BOUNDS, name);
}

function boundKeyword(node: JsonObject, value: JsonValue): BoundKeyword | null {
  if (typeof value === 'string' && typeof node['maxLength'] === 'number') return 'maxLength';
  if (Array.isArray(value) && typeof node['maxItems'] === 'number') return 'maxItems';
  if (typeof value === 'number' && typeof node['maximum'] === 'number') return 'maximum';
  if (typeof value === 'number' && typeof node['exclusiveMaximum'] === 'number')
    return 'exclusiveMaximum';
  return null;
}

/** Union branches that can describe `value`: the discriminator picks one when it can. */
function branchesFor(node: JsonObject, key: string, value: JsonValue): readonly JsonValue[] {
  const raw = node[key];
  if (!Array.isArray(raw)) return [];
  const branches = raw as readonly JsonValue[];
  const discriminator = node['discriminator'];
  const tag = isObject(discriminator) ? discriminator['propertyName'] : undefined;
  if (typeof tag !== 'string' || !isObject(value)) return branches;
  const matching = branches.filter((branch: JsonValue) => {
    if (!isObject(branch)) return false;
    const props = branch['properties'];
    const tagSchema = isObject(props) ? props[tag] : undefined;
    return isObject(tagSchema) && tagSchema['const'] === value[tag];
  });
  return matching.length > 0 ? matching : branches;
}

/** Bounded fields of `value` under `node`, in document order (depth first). */
function locate(
  node: JsonValue,
  value: JsonValue,
  tokens: readonly (string | number)[],
  out: BoundLocation[],
): void {
  if (!isObject(node)) return;
  const bound = node[BOUND_META_KEY];
  const keyword = boundKeyword(node, value);
  if (isBoundName(bound) && keyword !== null) {
    out.push({ tokens, bound, keyword, limit: node[keyword] as number });
  }
  for (const key of ['allOf', 'anyOf', 'oneOf']) {
    for (const branch of branchesFor(node, key, value)) locate(branch, value, tokens, out);
  }
  if (Array.isArray(value)) {
    const rawPrefix = node['prefixItems'];
    const prefix: readonly JsonValue[] = Array.isArray(rawPrefix)
      ? (rawPrefix as readonly JsonValue[])
      : [];
    const items = node['items'];
    (value as readonly JsonValue[]).forEach((item, i) => {
      const sub = i < prefix.length ? prefix[i] : items;
      if (sub !== undefined) locate(sub, item, [...tokens, i], out);
    });
  } else if (isObject(value)) {
    const props = node['properties'];
    const additional = node['additionalProperties'];
    for (const [key, child] of Object.entries(value)) {
      const sub = isObject(props) && Object.hasOwn(props, key) ? props[key] : additional;
      if (sub !== undefined) locate(sub, child, [...tokens, key], out);
    }
  }
}

/** Names of every bound in `schema`, whatever the seed holds. */
function boundsInSchema(node: JsonValue, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node as readonly JsonValue[]) boundsInSchema(item, out);
  } else if (isObject(node)) {
    const bound = node[BOUND_META_KEY];
    if (isBoundName(bound)) out.add(bound);
    for (const child of Object.values(node)) boundsInSchema(child, out);
  }
}

// ---------------------------------------------------------------------------
// Exceeding a bound by one

function valueAt(doc: JsonValue, tokens: readonly (string | number)[]): JsonValue {
  let current: JsonValue = doc;
  for (const token of tokens) {
    current = (current as Record<string | number, JsonValue>)[token] as JsonValue;
  }
  return current;
}

function withValueAt(
  doc: JsonValue,
  tokens: readonly (string | number)[],
  replacement: JsonValue,
): JsonValue {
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

const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

/**
 * One past the bound, or `null` when this field cannot be grown (an empty
 * array has no item to repeat). Strings grow by repeating their last character
 * so patterns keep matching; only ASCII is used, so the UTF-16 length of Zod
 * and the code point length of Pydantic agree.
 */
function exceed(
  location: BoundLocation,
  current: JsonValue,
  seed: BoundFixtureSeed,
): JsonValue | null {
  const target = location.limit + 1;
  switch (location.keyword) {
    case 'maxLength': {
      const text = current as string;
      const base = PRINTABLE_ASCII.test(text) ? text : '';
      const filler = base.length > 0 ? base.charAt(base.length - 1) : 'x';
      return base + filler.repeat(target - base.length);
    }
    case 'maxItems': {
      const items = [...(current as readonly JsonValue[])];
      const template = items[items.length - 1];
      if (template === undefined) return null;
      const pointer = toJsonPointer(location.tokens);
      while (items.length < target) {
        const index = items.length;
        items.push(
          seed.arrayItem?.(pointer, index, template) ??
            (JSON.parse(JSON.stringify(template)) as JsonValue),
        );
      }
      return items;
    }
    case 'maximum':
      return target;
    case 'exclusiveMaximum':
      // The bound value itself violates `< limit`; `limit + 1` would too, but the
      // boundary value is the minimal one-step-over for an exclusive maximum.
      return location.limit;
  }
}

// ---------------------------------------------------------------------------
// Generation

function describeIssues(fieldErrors: readonly { path: string; code: string }[]): string {
  return fieldErrors.map((fe) => `${fe.path === '' ? '(root)' : fe.path} ${fe.code}`).join(', ');
}

/**
 * Generates the bound fixtures of every Contract in `contracts` (default: the
 * registry) from `seeds` (default: `BOUND_FIXTURE_SEEDS`). Files are returned
 * in path order. Throws `GenerationError` (`GEN-BOUNDFIX`, or `GEN-RECIPE` when
 * every failure is a recipe failure) listing every Contract whose seeds are
 * missing or invalid, every bound no seed reaches, every fixture that would
 * carry a second defect, and every unknown or failing growth rule.
 */
export function generateBoundFixtures(options: BoundFixtureOptions = {}): GeneratedFile[] {
  const contracts: Readonly<Record<string, BoundFixtureContract>> = options.contracts ?? CONTRACTS;
  const seeds = options.seeds ?? BOUND_FIXTURE_SEEDS;
  const maxCommittedBytes = options.maxCommittedBytes ?? MAX_COMMITTED_FIXTURE_BYTES;
  const schemaFiles = new Map(generateJsonSchemas(contracts).map((f) => [f.path, f.content]));
  const lines: string[] = [];
  const files: GeneratedFile[] = [];

  for (const name of Object.keys(contracts).sort()) {
    const contract = contracts[name];
    const schemaText = schemaFiles.get(contractSchemaPath(name));
    if (contract === undefined || schemaText === undefined) continue;
    const schema = JSON.parse(schemaText) as JsonValue;
    const bounds = new Set<string>();
    boundsInSchema(schema, bounds);
    if (bounds.size === 0) continue;

    const parse = (doc: JsonValue) => {
      const result = contract.schema.safeParse(doc, { reportInput: true });
      return result.success ? null : toContractIssues(result.error, { contract: name });
    };

    const contractSeeds = seeds[name] ?? [];
    if (contractSeeds.length === 0) {
      lines.push(`GEN-BOUNDFIX ${name}: no seed document in BOUND_FIXTURE_SEEDS`);
      continue;
    }
    const usable: { seed: BoundFixtureSeed; locations: BoundLocation[] }[] = [];
    contractSeeds.forEach((seed, i) => {
      const issues = parse(seed.document);
      if (issues !== null) {
        lines.push(
          `GEN-BOUNDFIX ${name}: seed ${String(i)} is not valid (${describeIssues(issues.fieldErrors)})`,
        );
        return;
      }
      const locations: BoundLocation[] = [];
      locate(schema, seed.document, [], locations);
      usable.push({ seed, locations });
    });
    if (usable.length !== contractSeeds.length) continue;

    for (const bound of [...bounds].sort()) {
      let produced = false;
      for (const { seed, locations } of usable) {
        for (const location of locations) {
          if (location.bound !== bound) continue;
          const pointer = toJsonPointer(location.tokens);
          const fieldCode = FIELD_CODE[location.keyword];
          const targetSize = location.limit + 1;
          const explicit = seed.growth?.[pointer];
          const tag = `${name} ${bound}`;
          const grow = (growth: Growth, size = targetSize): JsonValue | null => {
            try {
              return materializeRecipe({
                [RECIPE_SEED_KEY]: seed.document,
                pointer,
                growth,
                targetSize: size,
              });
            } catch (err) {
              if (!(err instanceof GrowthError)) throw err;
              lines.push(
                err instanceof UnknownGrowthRuleError
                  ? `GEN-RECIPE ${tag}: unknown growth rule ${err.rule}`
                  : `GEN-RECIPE ${tag}: growth rule ${growth.rule} failed at ${pointer}: ${err.message}`,
              );
              return null;
            }
          };

          let doc: JsonValue | null;
          if (explicit !== undefined) {
            doc = grow(explicit);
          } else {
            const replacement = exceed(location, valueAt(seed.document, location.tokens), seed);
            if (replacement === null) continue;
            doc = withValueAt(seed.document, location.tokens, replacement);
          }
          produced = true;
          if (doc === null) break;

          let content = serialize(doc);
          let recipe: BoundFixtureRecipe | null = null;
          let atBound: JsonValue | null = null;
          if (Buffer.byteLength(content, 'utf8') > maxCommittedBytes) {
            const growth = explicit ?? DEFAULT_GROWTH[location.keyword];
            if (growth === null) {
              lines.push(`GEN-RECIPE ${tag}: no growth rule for ${location.keyword} at ${pointer}`);
              break;
            }
            if (explicit === undefined) doc = grow(growth);
            if (doc === null) break;
            // The same growth stopped at the bound itself must be a valid
            // document. Zod and Pydantic stop checking the items of an array
            // over its maximum, so this is where a rule's second defect shows.
            atBound = grow(growth, location.limit);
            if (atBound === null) break;
            recipe = {
              recipeVersion: RECIPE_VERSION,
              contract: name,
              [RECIPE_SEED_KEY]: seed.document,
              pointer,
              bound: { constant: bound, keyword: location.keyword, value: location.limit },
              growth,
              targetSize,
              sha256: documentSha256(doc),
            };
            content = serialize(recipe);
          }

          const issues = parse(doc);
          const errorsAtPointer =
            issues === null ? [] : issues.fieldErrors.filter((fe) => fe.path === pointer);
          const codesAtPointer = [...new Set(errorsAtPointer.map((fe) => fe.code))];
          // The field code the adapter records for this bound: normally the
          // generic `fieldCode` (sometimes alongside a secondary code such as
          // INVALID_FORMAT when a padded string also breaks a pattern). A
          // FIELD_CODE_RULES entry may instead rewrite the generic code into a
          // single domain code — `maxItems` on `ZoneSet.features` becomes the
          // sole `TOO_MANY_ZONES` (24.11). In that case `fieldCode` is absent
          // and the one code present is the rewrite.
          const hasGeneric = codesAtPointer.includes(fieldCode);
          const actualFieldCode =
            hasGeneric || codesAtPointer.length !== 1 ? fieldCode : (codesAtPointer[0] ?? fieldCode);
          const onlyThisBound =
            issues !== null &&
            issues.code === 'VALIDATION_ERROR' &&
            issues.fieldErrors.every((fe) => fe.path === pointer) &&
            (hasGeneric || codesAtPointer.length === 1);
          // A recipe's document must fail with exactly the bound's field error.
          const recipeDefect = (): string | null => {
            if (issues === null) return 'materialized document is accepted';
            const extra = issues.fieldErrors.find(
              (fe) => fe.path !== pointer || fe.code !== actualFieldCode,
            );
            if (extra !== undefined || issues.code !== 'VALIDATION_ERROR') {
              return `extra defect at ${extra === undefined || extra.path === '' ? '(root)' : extra.path}`;
            }
            const atIssues = atBound === null ? null : parse(atBound);
            if (atIssues === null) return null;
            const first = atIssues.fieldErrors[0];
            return `extra defect at ${first === undefined || first.path === '' ? '(root)' : first.path}`;
          };
          const defect = recipe === null ? null : recipeDefect();
          if (recipe === null && !onlyThisBound) {
            const actual = issues === null ? 'accepted' : describeIssues(issues.fieldErrors);
            lines.push(
              `GEN-BOUNDFIX ${tag} at ${pointer}: expected only ${fieldCode} there, got ${actual}`,
            );
          } else if (defect !== null) {
            lines.push(`GEN-RECIPE ${tag}: ${defect}`);
          } else {
            const expected: BoundFixtureExpected = {
              code: 'VALIDATION_ERROR',
              paths: [pointer],
              fieldCodes: { [pointer]: actualFieldCode },
              criteria: [BOUND_FIXTURE_CRITERION],
              refinements: [],
            };
            const base = `${INVALID_FIXTURES_DIR}/${contractDirName(name)}/${BOUND_FIXTURE_PREFIX}${bound}`;
            files.push(
              { path: recipe === null ? `${base}.json` : `${base}${RECIPE_SUFFIX}`, content },
              { path: `${base}.expected.json`, content: serialize(expected) },
            );
          }
          break;
        }
        if (produced) break;
      }
      if (!produced) {
        lines.push(`GEN-BOUNDFIX ${name}: no seed reaches a field bounded by ${bound}`);
      }
    }
  }

  if (lines.length > 0) {
    const recipeOnly = lines.every((line) => line.startsWith('GEN-RECIPE '));
    throw new GenerationError(recipeOnly ? 'GEN-RECIPE' : 'GEN-BOUNDFIX', lines);
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
