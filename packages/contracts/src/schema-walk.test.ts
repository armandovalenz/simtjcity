// Schema-walk tests (design "Testing strategy", layer 3). They read the
// committed `schema/*.schema.json` files from disk, independently of the
// generator, and walk every subschema of whatever Contracts are registered, so
// each Contract family is covered as soon as its schema is committed.
//
// Requirements 1.2, 1.5, 2.7, 6.7, 16.3, 19.3, 20.2, 20.3.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BOUNDS } from './constants/bounds.js';
import { CONTRACT_NAMES } from './registry.js';
import { scanPattern } from './tools/json-schema.js';

const SCHEMA_DIR = fileURLToPath(new URL('../schema', import.meta.url));
const DRAFT_2020_12 = 'https://json-schema.org/draft/2020-12/schema';
const BOUND_META_KEY = 'x-simtj-bound';
const BUNDLE = '_bundle';

/** Contracts that must require `correlationId` (Requirement 6.7). */
const CORRELATED_CONTRACTS = [
  'Run',
  'ResultManifest',
  'RunEvent',
  'ComparisonResult',
  'PlanningProposal',
  'EvaluationReport',
  'ErrorEnvelope',
] as const;

/** The only Contract whose schema may declare `versionId` (Requirement 19.3). */
const VERSION_ID_OWNER = 'ScenarioVersion';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Node = Record<string, Json>;

function isNode(value: Json | undefined): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface Visit {
  readonly node: Node;
  /** JSON Pointer of the node inside its file. */
  readonly at: string;
  /** Name of the innermost `$defs` entry enclosing the node, if any. */
  readonly def: string | null;
}

function escapeToken(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

const SCHEMA_MAP_KEYWORDS = ['properties', '$defs', 'patternProperties', 'dependentSchemas'];
const SCHEMA_LIST_KEYWORDS = ['anyOf', 'oneOf', 'allOf', 'prefixItems'];
const SCHEMA_KEYWORDS = [
  'items',
  'additionalProperties',
  'unevaluatedProperties',
  'unevaluatedItems',
  'propertyNames',
  'contains',
  'not',
  'if',
  'then',
  'else',
];

/** Visits every subschema (not `enum`, `const`, `discriminator` or other data). */
function walkSchema(node: Node, at = '', def: string | null = null, out: Visit[] = []): Visit[] {
  out.push({ node, at, def });
  for (const keyword of SCHEMA_MAP_KEYWORDS) {
    const map = node[keyword];
    if (!isNode(map)) continue;
    for (const [key, child] of Object.entries(map)) {
      if (!isNode(child)) continue;
      const childAt = `${at}/${keyword}/${escapeToken(key)}`;
      walkSchema(child, childAt, keyword === '$defs' ? key : def, out);
    }
  }
  for (const keyword of SCHEMA_LIST_KEYWORDS) {
    const list = node[keyword];
    if (!Array.isArray(list)) continue;
    list.forEach((child, i) => {
      if (isNode(child)) walkSchema(child, `${at}/${keyword}/${String(i)}`, def, out);
    });
  }
  for (const keyword of SCHEMA_KEYWORDS) {
    const child = node[keyword];
    if (isNode(child)) walkSchema(child, `${at}/${keyword}`, def, out);
  }
  return out;
}

function hasType(node: Node, type: string): boolean {
  const t = node['type'];
  return t === type || (Array.isArray(t) && t.includes(type));
}

function isFixedTuple(node: Node): boolean {
  return Array.isArray(node['prefixItems']) && node['items'] === false;
}

const MAX_KEYWORDS = ['maxLength', 'maxItems', 'maximum', 'exclusiveMaximum'] as const;

/** Maxima that need an `x-simtj-bound`: not the implicit safe-integer range or a tuple length. */
function namedMaxima(node: Node): string[] {
  return MAX_KEYWORDS.filter((k) => {
    const value = node[k];
    if (typeof value !== 'number') return false;
    if (k === 'maximum' && hasType(node, 'integer') && value === Number.MAX_SAFE_INTEGER) {
      return false;
    }
    const prefix = node['prefixItems'];
    if (k === 'maxItems' && isFixedTuple(node) && Array.isArray(prefix)) {
      return value !== prefix.length;
    }
    return true;
  });
}

const CAMEL_CASE = /^[a-z][a-zA-Z0-9]*$/;
const SUMO_LOCAL_COORDINATE = /^(?:x|y|sumoX|sumoY)$|LocalXY$/i;

/** Every rule violation in one schema file, as `<file>#<pointer>: <rule>` lines. */
function violations(file: string, schema: Node): string[] {
  const contract = file === BUNDLE ? null : file;
  const lines: string[] = [];
  const report = (at: string, rule: string): void => {
    lines.push(`${file}#${at}: ${rule}`);
  };
  if (schema['$schema'] !== DRAFT_2020_12) report('', '$schema is not draft 2020-12 (16.3)');

  for (const { node, at, def } of walkSchema(schema)) {
    // 1.2, 16.3: every object node is closed.
    if (hasType(node, 'object') || 'properties' in node) {
      if (node['additionalProperties'] !== false) {
        report(at, 'object without additionalProperties: false (1.2, 16.3)');
      }
    }

    // 1.5, 2.7, 19.3: property names.
    const properties = node['properties'];
    if (isNode(properties)) {
      for (const name of Object.keys(properties)) {
        const nameAt = `${at}/properties/${escapeToken(name)}`;
        if (!CAMEL_CASE.test(name)) report(nameAt, 'property name is not camelCase (1.5)');
        if (SUMO_LOCAL_COORDINATE.test(name)) {
          report(nameAt, 'SUMO local x/y field (2.7)');
        }
        // An embedded ScenarioVersion document (`CreateScenarioResponse.version`, DC-36) is
        // titled `ScenarioVersion` and may carry its own primary key; an untitled object, or
        // one with another title, still may not.
        if (
          name === 'versionId' &&
          (def ?? contract) !== VERSION_ID_OWNER &&
          node['title'] !== VERSION_ID_OWNER
        ) {
          report(nameAt, `versionId outside ${VERSION_ID_OWNER} (19.3)`);
        }
      }
    }

    // 20.3: every string and array is bounded.
    if (hasType(node, 'string') && typeof node['maxLength'] !== 'number') {
      const pattern = node['pattern'];
      const fixed =
        'const' in node ||
        'enum' in node ||
        (typeof pattern === 'string' && !scanPattern(pattern).unbounded);
      if (!fixed) report(at, 'string without maxLength (20.3)');
    }
    if (hasType(node, 'array') && typeof node['maxItems'] !== 'number' && !isFixedTuple(node)) {
      report(at, 'array without maxItems (20.3)');
    }

    // 20.2: every maximum names its Contract_Constant, with the same value.
    const maxima = namedMaxima(node);
    const bound = node[BOUND_META_KEY];
    if (bound === undefined) {
      for (const k of maxima) report(at, `${k} without ${BOUND_META_KEY} (20.2)`);
    } else if (typeof bound !== 'string' || !Object.hasOwn(BOUNDS, bound)) {
      report(at, `${BOUND_META_KEY} ${JSON.stringify(bound)} is not a Contract_Constant (20.2)`);
    } else if (maxima.length === 0) {
      report(at, `${BOUND_META_KEY} ${bound} bounds no maximum (20.2)`);
    } else {
      const expected = BOUNDS[bound as keyof typeof BOUNDS];
      for (const k of maxima) {
        if (node[k] !== expected) {
          report(
            at,
            `${k} ${JSON.stringify(node[k])} differs from ${bound} (${String(expected)}) (20.2)`,
          );
        }
      }
    }

    // Portable regex rule.
    const patterns: [string, string][] = [];
    if (typeof node['pattern'] === 'string') patterns.push([`${at}/pattern`, node['pattern']]);
    const patternProperties = node['patternProperties'];
    if (isNode(patternProperties)) {
      for (const key of Object.keys(patternProperties)) {
        patterns.push([`${at}/patternProperties/${escapeToken(key)}`, key]);
      }
    }
    for (const [patternAt, pattern] of patterns) {
      const { forbidden } = scanPattern(pattern);
      if (forbidden !== null) report(patternAt, `non-portable pattern: ${forbidden}`);
    }
  }
  return lines;
}

/** True when every branch of the schema is an object that requires `field`. */
function requiresField(node: Node, field: string): boolean {
  for (const keyword of ['anyOf', 'oneOf'] as const) {
    const branches = node[keyword];
    if (Array.isArray(branches)) {
      return branches.length > 0 && branches.every((b) => isNode(b) && requiresField(b, field));
    }
  }
  const required = node['required'];
  const properties = node['properties'];
  return (
    Array.isArray(required) && required.includes(field) && isNode(properties) && field in properties
  );
}

function loadSchemas(): Map<string, Node> {
  const schemas = new Map<string, Node>();
  for (const entry of readdirSync(SCHEMA_DIR).sort()) {
    if (!entry.endsWith('.schema.json')) continue;
    const parsed = JSON.parse(readFileSync(join(SCHEMA_DIR, entry), 'utf8')) as Json;
    if (!isNode(parsed)) throw new Error(`${entry} is not a JSON object`);
    schemas.set(entry.slice(0, -'.schema.json'.length), parsed);
  }
  return schemas;
}

const SCHEMAS = loadSchemas();
const CONTRACT_FILES = [...SCHEMAS.keys()].filter((name) => name !== BUNDLE);

describe('schema walk over the committed schema/*.schema.json', () => {
  it('has one committed schema per registered Contract, plus the bundle', () => {
    expect(SCHEMAS.has(BUNDLE)).toBe(true);
    expect(CONTRACT_FILES).toEqual([...CONTRACT_NAMES].sort());
  });

  it.each([...SCHEMAS.keys()])(
    '%s: draft 2020-12, closed objects, bounded strings and arrays, named bounds, portable patterns, camelCase names (1.2, 1.5, 2.7, 16.3, 19.3, 20.2, 20.3)',
    (file) => {
      const schema = SCHEMAS.get(file);
      if (schema === undefined) throw new Error(`missing ${file}`);
      expect(violations(file, schema)).toEqual([]);
    },
  );

  it('bundles every committed Contract schema under $defs', () => {
    const defs = SCHEMAS.get(BUNDLE)?.['$defs'];
    expect(isNode(defs) ? Object.keys(defs).sort() : null).toEqual(CONTRACT_FILES);
  });

  const correlated = CORRELATED_CONTRACTS.filter((name) =>
    (CONTRACT_NAMES as readonly string[]).includes(name),
  );

  it('covers at least one Contract listed in 6.7', () => {
    expect(correlated.length).toBeGreaterThan(0);
  });

  it.each(correlated)('%s requires correlationId (6.7)', (name) => {
    const schema = SCHEMAS.get(name);
    if (schema === undefined) throw new Error(`missing schema/${name}.schema.json`);
    expect(requiresField(schema, 'correlationId')).toBe(true);
    const bundled = SCHEMAS.get(BUNDLE)?.['$defs'];
    const def = isNode(bundled) ? bundled[name] : undefined;
    expect(isNode(def) && requiresField(def, 'correlationId')).toBe(true);
  });
});

describe('schema walk rules detect each violation', () => {
  it('reports every rule on a schema built to break them', () => {
    const bad: Node = {
      $schema: 'http://json-schema.org/draft-07/schema#',
      type: 'object',
      properties: {
        open: { type: 'object', properties: {} },
        free: { type: 'string' },
        list: { type: 'array', items: { type: 'integer' } },
        named: { type: 'string', maxLength: 7, [BOUND_META_KEY]: 'MAX_NAME_LENGTH' },
        unnamed: { type: 'integer', maximum: 9 },
        digits: { type: 'string', pattern: '^\\d{3}$' },
        snake_case: { type: 'boolean' },
        sumoX: { type: 'number', maximum: 1, [BOUND_META_KEY]: 'NOT_A_CONSTANT' },
        versionId: { type: 'string', enum: ['v000001'] },
      },
      additionalProperties: false,
    };
    const lines = violations('Bad', bad);
    const expected = [
      'Bad#: $schema is not draft 2020-12',
      'Bad#/properties/open: object without additionalProperties: false',
      'Bad#/properties/free: string without maxLength',
      'Bad#/properties/list: array without maxItems',
      'Bad#/properties/named: maxLength 7 differs from MAX_NAME_LENGTH',
      'Bad#/properties/unnamed: maximum without x-simtj-bound',
      'Bad#/properties/digits/pattern: non-portable pattern: shorthand class \\d',
      'Bad#/properties/snake_case: property name is not camelCase',
      'Bad#/properties/sumoX: SUMO local x/y field',
      'Bad#/properties/sumoX: x-simtj-bound "NOT_A_CONSTANT" is not a Contract_Constant',
      'Bad#/properties/versionId: versionId outside ScenarioVersion',
    ];
    for (const prefix of expected) {
      expect(lines.some((line) => line.startsWith(prefix))).toBe(true);
    }
    expect(lines).toHaveLength(expected.length);
  });

  it('accepts versionId in an embedded object titled ScenarioVersion, not in one titled otherwise (DC-36)', () => {
    const wrap = (title: string | undefined): Node => ({
      $schema: DRAFT_2020_12,
      type: 'object',
      properties: {
        version: {
          type: 'object',
          ...(title === undefined ? {} : { title }),
          properties: { versionId: { type: 'string', enum: ['v000001'] } },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    });
    expect(violations('Wrapper', wrap('ScenarioVersion'))).toEqual([]);
    expect(violations('Wrapper', wrap(undefined))).toHaveLength(1);
    expect(violations('Wrapper', wrap('Other'))).toHaveLength(1);
  });
  it('accepts versionId inside ScenarioVersion and exempts fixed strings and tuples', () => {
    const ok: Node = {
      $schema: DRAFT_2020_12,
      $defs: {
        ScenarioVersion: {
          type: 'object',
          properties: {
            versionId: { type: 'string', pattern: '^v[0-9]{6}$' },
            position: {
              type: 'array',
              prefixItems: [{ type: 'number' }, { type: 'number' }],
              items: false,
              minItems: 2,
              maxItems: 2,
            },
            count: { type: 'integer', maximum: Number.MAX_SAFE_INTEGER },
          },
          required: ['versionId'],
          additionalProperties: false,
        },
      },
    };
    expect(violations(BUNDLE, ok)).toEqual([]);
  });

  it('requires correlationId on every branch of a union', () => {
    const member = (required: string[]): Node => ({
      type: 'object',
      properties: { correlationId: { type: 'string' } },
      required,
    });
    expect(
      requiresField(
        { oneOf: [member(['correlationId']), member(['correlationId'])] },
        'correlationId',
      ),
    ).toBe(true);
    expect(requiresField({ oneOf: [member(['correlationId']), member([])] }, 'correlationId')).toBe(
      false,
    );
  });
});
