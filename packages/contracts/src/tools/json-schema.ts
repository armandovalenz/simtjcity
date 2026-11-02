// JSON Schema generation step (Requirements 16.1–16.3, 20.2, 20.3; design
// "Build and drift check failures"). Pure: it turns registered Contracts into
// file contents and never touches the file system. `tools/generate.ts` writes
// the returned files.
//
// Every Contract becomes `schema/<Name>.schema.json` (draft 2020-12) and
// `schema/_bundle.schema.json` holds all of them under `$defs` for the Pydantic
// generator. Output is deterministic: keys sorted at every depth, two-space
// indent, LF endings, a trailing newline and no timestamps.
//
// Generation fails, and nothing should be written, when a Contract is not
// representable (`GEN-SCHEMA`), when a bound has no matching `x-simtj-bound`
// (`GEN-BOUND`), or when a pattern is not portable between JavaScript and the
// Rust `regex` crate that pydantic-core uses (`GEN-REGEX`).

import { z } from 'zod';
import { BOUNDS } from '../constants/bounds.js';
import { BOUND_META_KEY } from '../primitives/bounded.js';
import { CONTRACTS } from '../registry.js';

export const JSON_SCHEMA_DIALECT = 'https://json-schema.org/draft/2020-12/schema';
export const SCHEMA_DIR = 'schema';
export const BUNDLE_FILE = `${SCHEMA_DIR}/_bundle.schema.json`;

export type GenerationErrorCode =
  | 'GEN-SCHEMA'
  | 'GEN-BOUND'
  | 'GEN-REGEX'
  | 'GEN-PYCONST'
  | 'GEN-BOUNDFIX'
  | 'GEN-RECIPE'
  | 'GEN-STR'
  | 'GEN-PYMODELS'
  | 'GEN-PYPARITY';

/** One or more generation failures. `lines` holds one formatted line per failure. */
export class GenerationError extends Error {
  readonly code: GenerationErrorCode;
  readonly lines: readonly string[];

  constructor(code: GenerationErrorCode, lines: readonly string[]) {
    super(lines.join('\n'));
    this.name = 'GenerationError';
    this.code = code;
    this.lines = lines;
  }
}

export type JsonValue =
  null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

type JsonObject = Record<string, JsonValue>;

export interface GeneratedFile {
  /** Path relative to the package root, `/`-separated. */
  readonly path: string;
  readonly content: string;
}

export interface SchemaSource {
  readonly schema: z.ZodType;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** RFC 6901 escaping of one reference token. */
function pointerToken(token: string | number): string {
  return String(token).replace(/~/g, '~0').replace(/\//g, '~1');
}

function pointer(tokens: readonly (string | number)[]): string {
  return tokens.map((t) => `/${pointerToken(t)}`).join('');
}

/** Keys sorted at every depth; array order is kept (it is meaningful in JSON Schema). */
export function sortKeysDeep(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map((item: JsonValue) => sortKeysDeep(item));
  if (isObject(value)) {
    const out: JsonObject = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = sortKeysDeep(value[key] as JsonValue);
    }
    return out;
  }
  return value;
}

/** Deterministic serialization: sorted keys, two-space indent, LF, trailing newline. */
export function stableStringify(value: JsonValue): string {
  return `${JSON.stringify(sortKeysDeep(value), null, 2)}\n`;
}

/** Visits every object node of a JSON value with its JSON Pointer tokens. */
function walk(
  value: JsonValue,
  visit: (node: JsonObject, path: readonly (string | number)[]) => void,
  path: (string | number)[] = [],
): void {
  if (Array.isArray(value)) {
    value.forEach((item: JsonValue, i) => {
      walk(item, visit, [...path, i]);
    });
  } else if (isObject(value)) {
    visit(value, path);
    for (const [key, child] of Object.entries(value)) walk(child, visit, [...path, key]);
  }
}

// ---------------------------------------------------------------------------
// Portable regex rule (design "Primitives"). Allowed: literals, character
// classes, `{m,n}`, `?`, `*`, `+`, alternation, groups other than lookaround and
// named groups, `^` and `$`.

export interface PatternScan {
  /** First non-portable construct, or `null` when the pattern is portable. */
  readonly forbidden: string | null;
  /** True when the pattern contains `*`, `+` or `{n,}` outside a character class. */
  readonly unbounded: boolean;
}

const SHORTHAND_CLASSES = new Set(['d', 'D', 'w', 'W', 's', 'S']);
const PORTABLE_LETTER_ESCAPES = new Set(['n', 'r', 't', 'f', 'v']);

function scanEscape(next: string | undefined): string | null {
  if (next === undefined) return 'trailing backslash';
  if (SHORTHAND_CLASSES.has(next)) return `shorthand class \\${next}`;
  if (next === 'b' || next === 'B') return `word boundary \\${next}`;
  if (/[1-9]/.test(next) || next === 'k') return `backreference \\${next}`;
  if (next === 'p' || next === 'P') return `Unicode property \\${next}`;
  if (next === '0') return 'octal or NUL escape \\0';
  if (
    /[A-Za-z0-9]/.test(next) &&
    !PORTABLE_LETTER_ESCAPES.has(next) &&
    next !== 'x' &&
    next !== 'u'
  ) {
    return `escape \\${next}`;
  }
  return null;
}

/** Scans a pattern for non-portable constructs and unbounded quantifiers. */
export function scanPattern(pattern: string): PatternScan {
  let inClass = false;
  let unbounded = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '\\') {
      const problem = scanEscape(pattern[i + 1]);
      if (problem !== null) return { forbidden: problem, unbounded };
      i += 1;
      continue;
    }
    if (inClass) {
      if (ch === ']') inClass = false;
      else if (ch === '[') return { forbidden: 'nested character class [', unbounded };
      else {
        const pair = pattern.slice(i, i + 2);
        if (pair === '&&' || pair === '--' || pair === '~~') {
          return { forbidden: `character class set operation ${pair}`, unbounded };
        }
      }
      continue;
    }
    if (ch === '[') {
      inClass = true;
      // A leading `]` or `^]` is a literal in JS but not in Rust; require escaping.
      const rest = pattern.slice(i + 1);
      if (rest.startsWith(']') || rest.startsWith('^]')) {
        return { forbidden: 'unescaped ] at class start', unbounded };
      }
      if (rest.startsWith('^')) i += 1;
      continue;
    }
    if (ch === '(' && pattern[i + 1] === '?') {
      const head = pattern.slice(i, i + 4);
      if (head.startsWith('(?:')) continue;
      if (head.startsWith('(?=')) return { forbidden: 'lookahead (?=', unbounded };
      if (head.startsWith('(?!')) return { forbidden: 'negative lookahead (?!', unbounded };
      if (head.startsWith('(?<=')) return { forbidden: 'lookbehind (?<=', unbounded };
      if (head.startsWith('(?<!')) return { forbidden: 'negative lookbehind (?<!', unbounded };
      if (head.startsWith('(?<') || head.startsWith('(?P')) {
        return { forbidden: 'named group', unbounded };
      }
      return { forbidden: `group modifier ${pattern.slice(i, i + 3)}`, unbounded };
    }
    if (ch === '*' || ch === '+') unbounded = true;
    if (ch === '{' && /^\{[0-9]+,\}/.test(pattern.slice(i))) unbounded = true;
  }
  if (inClass) return { forbidden: 'unterminated character class', unbounded };
  return { forbidden: null, unbounded };
}

// ---------------------------------------------------------------------------
// Schema-walk checks over one generated schema. `file` prefixes each path.

const BOUND_KEYWORDS = ['maxLength', 'maxItems', 'maximum', 'exclusiveMaximum'] as const;

function isBoundName(name: string): name is keyof typeof BOUNDS {
  return Object.hasOwn(BOUNDS, name);
}

function hasType(node: JsonObject, type: string): boolean {
  const t = node['type'];
  return t === type || (Array.isArray(t) && t.includes(type));
}

/** True for the implicit safe-integer range Zod emits on `z.int()`. */
function isImplicitIntRange(node: JsonObject, keyword: string): boolean {
  return (
    keyword === 'maximum' && hasType(node, 'integer') && node['maximum'] === Number.MAX_SAFE_INTEGER
  );
}

/** True for a tuple whose `maxItems` only restates its fixed length. */
function isTupleLength(node: JsonObject, keyword: string): boolean {
  const prefix = node['prefixItems'];
  return (
    keyword === 'maxItems' &&
    Array.isArray(prefix) &&
    node['items'] === false &&
    node['maxItems'] === prefix.length
  );
}

/** GEN-BOUND lines for one schema (Requirements 20.2, 20.3). */
export function checkBounds(schema: JsonValue, file: string): string[] {
  const lines: string[] = [];
  walk(schema, (node, path) => {
    const at = `${file}#${pointer(path)}`;
    const boundName = node[BOUND_META_KEY];
    const present = BOUND_KEYWORDS.filter(
      (k) => typeof node[k] === 'number' && !isImplicitIntRange(node, k) && !isTupleLength(node, k),
    );
    if (boundName === undefined) {
      for (const k of present) {
        lines.push(`GEN-BOUND ${at}: ${k} has no ${BOUND_META_KEY} (Requirement 20.2)`);
      }
    } else if (typeof boundName !== 'string' || !isBoundName(boundName)) {
      lines.push(
        `GEN-BOUND ${at}: ${BOUND_META_KEY} ${JSON.stringify(boundName)} is not a Contract_Constant (Requirement 20.2)`,
      );
    } else if (present.length === 0) {
      lines.push(
        `GEN-BOUND ${at}: ${BOUND_META_KEY} ${boundName} bounds no maximum (Requirement 20.2)`,
      );
    } else {
      for (const k of present) {
        const value = node[k];
        if (value !== BOUNDS[boundName]) {
          lines.push(
            `GEN-BOUND ${at}: ${k} ${JSON.stringify(value)} differs from ${boundName} (${String(BOUNDS[boundName])}) (Requirement 20.2)`,
          );
        }
      }
    }
    // 20.3: every string and every array is bounded. A string without
    // maxLength is accepted only when an enum, a const or a pattern with
    // bounded quantifiers fixes its length.
    if (hasType(node, 'string') && typeof node['maxLength'] !== 'number') {
      const pattern = node['pattern'];
      const fixed =
        'const' in node ||
        'enum' in node ||
        (typeof pattern === 'string' && !scanPattern(pattern).unbounded);
      if (!fixed) lines.push(`GEN-BOUND ${at}: string has no maxLength (Requirement 20.3)`);
    }
    if (hasType(node, 'array') && typeof node['maxItems'] !== 'number') {
      lines.push(`GEN-BOUND ${at}: array has no maxItems (Requirement 20.3)`);
    }
  });
  return lines;
}

/** GEN-REGEX lines for every `pattern` in one schema. */
export function checkPatterns(schema: JsonValue, file: string): string[] {
  const lines: string[] = [];
  walk(schema, (node, path) => {
    const pattern = node['pattern'];
    if (typeof pattern !== 'string') return;
    const { forbidden } = scanPattern(pattern);
    if (forbidden !== null) {
      lines.push(`GEN-REGEX ${file}#${pointer([...path, 'pattern'])}: ${forbidden}`);
    }
  });
  return lines;
}

/** GEN-SCHEMA lines for object schemas that allow undeclared properties (16.3). */
function checkClosedObjects(schema: JsonValue, name: string, file: string): string[] {
  const lines: string[] = [];
  walk(schema, (node, path) => {
    // Only an actual object *schema* must be closed. A node that merely contains
    // a key named `properties` because a Contract has a field called
    // `properties` (a GeoJSON Feature) is a property map, not a schema: it has
    // no string `type`, so it is skipped. Zod emits `type: "object"` on every
    // strict object, so a real object schema always carries it.
    if ('properties' in node && hasType(node, 'object') && node['additionalProperties'] !== false) {
      lines.push(
        `GEN-SCHEMA ${name}: object at ${file}#${pointer(path)} does not set additionalProperties: false`,
      );
    }
  });
  return lines;
}

// ---------------------------------------------------------------------------
// Conversion.

/** Removes `format: date-time`: timestamps stay strings in Pydantic (design "Time"). */
function stripDateTimeFormat(schema: JsonValue): void {
  walk(schema, (node) => {
    if (node['format'] === 'date-time') delete node['format'];
  });
}

interface Conversion {
  readonly schema: JsonObject;
  readonly regexLines: readonly string[];
}

/**
 * Converts one Zod schema to draft 2020-12 JSON Schema. Discriminated unions
 * carry `discriminator: { propertyName }`, read from the union definition, so
 * every `z.discriminatedUnion` gets it without per-contract wiring. Regex flags
 * have no JSON Schema form and are reported as non-portable.
 */
function convert(name: string, schema: z.ZodType, file: string): Conversion {
  const regexLines: string[] = [];
  let json: unknown;
  try {
    json = z.toJSONSchema(schema, {
      target: 'draft-2020-12',
      io: 'input',
      unrepresentable: 'throw',
      cycles: 'throw',
      reused: 'inline',
      override: (ctx) => {
        const def = ctx.zodSchema._zod.def as {
          type: string;
          discriminator?: unknown;
          checks?: readonly { _zod: { def: { pattern?: unknown } } }[];
        };
        if (def.type === 'union' && typeof def.discriminator === 'string') {
          (ctx.jsonSchema as JsonObject)['discriminator'] = { propertyName: def.discriminator };
        }
        for (const check of def.checks ?? []) {
          const re = check._zod.def.pattern;
          if (re instanceof RegExp && re.flags !== '') {
            const line = `GEN-REGEX ${file}#${pointer(ctx.path)}: regex flags /${re.flags}`;
            if (!regexLines.includes(line)) regexLines.push(line);
          }
        }
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new GenerationError('GEN-SCHEMA', [`GEN-SCHEMA ${name}: ${message}`]);
  }
  if (!isObject(json)) {
    throw new GenerationError('GEN-SCHEMA', [`GEN-SCHEMA ${name}: output is not an object`]);
  }
  // Round-trip through JSON so the result is plain data with no shared references.
  const plain = JSON.parse(JSON.stringify(json)) as JsonObject;
  stripDateTimeFormat(plain);
  return { schema: plain, regexLines };
}

export function contractSchemaPath(name: string): string {
  return `${SCHEMA_DIR}/${name}.schema.json`;
}

/**
 * Generates and checks the JSON Schema files for `contracts` (default: the
 * registry). Returns the per-Contract files in name order followed by the
 * bundle. Throws `GenerationError` listing every failure of the first failing
 * category (GEN-SCHEMA, then GEN-BOUND, then GEN-REGEX).
 */
export function generateJsonSchemas(
  contracts: Readonly<Record<string, SchemaSource>> = CONTRACTS,
): GeneratedFile[] {
  const names = Object.keys(contracts).sort();
  const schemas: Record<string, JsonObject> = {};
  const schemaLines: string[] = [];
  const boundLines: string[] = [];
  const regexLines: string[] = [];
  for (const name of names) {
    const source = contracts[name];
    if (source === undefined) continue;
    const file = contractSchemaPath(name);
    const { schema, regexLines: flagLines } = convert(name, source.schema, file);
    if (schema['$schema'] !== JSON_SCHEMA_DIALECT) {
      schemaLines.push(`GEN-SCHEMA ${name}: $schema is not draft 2020-12`);
    }
    schemaLines.push(...checkClosedObjects(schema, name, file));
    boundLines.push(...checkBounds(schema, file));
    regexLines.push(...flagLines, ...checkPatterns(schema, file));
    schemas[name] = schema;
  }
  if (schemaLines.length > 0) throw new GenerationError('GEN-SCHEMA', schemaLines);
  if (boundLines.length > 0) throw new GenerationError('GEN-BOUND', boundLines);
  if (regexLines.length > 0) throw new GenerationError('GEN-REGEX', regexLines);

  const defs: JsonObject = {};
  const files: GeneratedFile[] = [];
  for (const name of names) {
    const schema = schemas[name];
    if (schema === undefined) continue;
    files.push({ path: contractSchemaPath(name), content: stableStringify(schema) });
    const def: JsonObject = { ...schema };
    delete def['$schema'];
    defs[name] = def;
  }
  files.push({
    path: BUNDLE_FILE,
    content: stableStringify({ $schema: JSON_SCHEMA_DIALECT, $defs: defs }),
  });
  return files;
}
