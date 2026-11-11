// Fixture_Suite runner, TypeScript side (Requirements 6.5, 6.10, 17.2, 17.3,
// 17.4, 18.6; design "Fixture_Suite layout"). Parameterized over a directory
// listing of `valid/<contract>/<version|unversioned>/` and `invalid/<contract>/`,
// so a fixture added on disk is run without editing this file. Only `valid/` and
// `invalid/` are walked; the other files under `fixtures/` have their own tests.
//
// Valid fixtures must parse. Invalid fixtures must fail with the expected
// top-level `code`, exactly the expected set of field error paths, and every
// listed `fieldCodes` entry. `python/src/simtj_contracts/test_fixtures.py` runs
// the same files against the Pydantic models.
//
// A `bound-<CONSTANT>.recipe.json` (design DC-23) is one invalid fixture: the
// runner materializes it in memory, checks its SHA-256 (`RECIPE-HASH`) and its
// growth rule (`RECIPE-RULE`), then asserts it like a document. Nothing is
// written to disk.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ERROR_CODES, FIELD_ERROR_ENTRY_CODES } from './errors/codes.js';
import { CONTRACT_FIXTURES_DIR } from './fixtures-path.js';
import { BOUND_META_KEY } from './primitives/bounded.js';
import { SEMVER_PATTERN, isReadable } from './primitives/schema-version.js';
import { CONTRACTS, CONTRACT_NAMES, type ContractEntry, type ContractName } from './registry.js';
import { RECIPE_SUFFIX, recipeDocument } from './tools/growth-rules.js';
import { contractSchemaPath } from './tools/json-schema.js';
import { parseContract } from './validate.js';

const VALID_DIR = join(CONTRACT_FIXTURES_DIR, 'valid');
const INVALID_DIR = join(CONTRACT_FIXTURES_DIR, 'invalid');
const EXPECTED_SUFFIX = '.expected.json';
const UNVERSIONED = 'unversioned';
const BOUND_PREFIX = 'bound-';
const PACKAGE_ROOT = resolve(CONTRACT_FIXTURES_DIR, '..');

/** `ErrorEnvelope` -> `error-envelope`, `OdCell` -> `od-cell`. */
function toKebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

/** `error-envelope` -> `ErrorEnvelope`; the Python runner uses the same rule. */
function toPascal(kebab: string): string {
  return kebab
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

const CONTRACT_BY_DIR: ReadonlyMap<string, ContractName> = new Map(
  CONTRACT_NAMES.map((name) => [toKebab(name), name]),
);

function subdirectories(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function jsonFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

interface ValidCase {
  readonly label: string;
  readonly contractDir: string;
  readonly versionDir: string;
  readonly file: string;
}

interface InvalidCase {
  readonly label: string;
  readonly contractDir: string;
  readonly caseName: string;
  /** `<case>.json`, or `<case>.recipe.json` for a bound fixture recipe. */
  readonly file: string;
}

/** `<case>` of a fixture document or recipe file name. */
function caseNameOf(file: string): string {
  return file.endsWith(RECIPE_SUFFIX)
    ? file.slice(0, -RECIPE_SUFFIX.length)
    : file.slice(0, -'.json'.length);
}

const validCases: ValidCase[] = subdirectories(VALID_DIR).flatMap((contractDir) =>
  subdirectories(join(VALID_DIR, contractDir)).flatMap((versionDir) =>
    jsonFiles(join(VALID_DIR, contractDir, versionDir)).map((file) => ({
      label: `${contractDir}/${versionDir}/${file}`,
      contractDir,
      versionDir,
      file,
    })),
  ),
);

const invalidCases: InvalidCase[] = subdirectories(INVALID_DIR).flatMap((contractDir) =>
  jsonFiles(join(INVALID_DIR, contractDir))
    .filter((file) => !file.endsWith(EXPECTED_SUFFIX))
    .map((file) => {
      const caseName = caseNameOf(file);
      const recipe = file.endsWith(RECIPE_SUFFIX) ? ' (recipe)' : '';
      return { label: `${contractDir}/${caseName}${recipe}`, contractDir, caseName, file };
    }),
);

/** Shape of `invalid/<contract>/<case>.expected.json`. */
const ExpectedSchema = z.strictObject({
  code: z.enum(ERROR_CODES),
  paths: z.array(z.string()).min(1),
  fieldCodes: z.record(z.string(), z.enum(FIELD_ERROR_ENTRY_CODES)).optional(),
  /** Requirement criteria this fixture covers, for example `6.5`. */
  criteria: z.array(z.string().regex(/^[0-9]+\.[0-9]+$/)).min(1),
  /** Refinement IDs this fixture covers, for example `RF-15`; empty when none. */
  refinements: z.array(z.string().regex(/^RF-[0-9]{2}[a-z]?$/)),
});

function resolveContract(contractDir: string): ContractName {
  const name = CONTRACT_BY_DIR.get(contractDir);
  if (name === undefined) {
    throw new Error(`fixture directory "${contractDir}" names no registered Contract`);
  }
  return name;
}

describe('Fixture_Suite layout', () => {
  it('maps every registered Contract name to a kebab directory and back', () => {
    for (const name of CONTRACT_NAMES) expect(toPascal(toKebab(name))).toBe(name);
  });

  it('has valid and invalid fixtures to run', () => {
    expect(validCases.length).toBeGreaterThan(0);
    expect(invalidCases.length).toBeGreaterThan(0);
  });

  it('names a registered Contract in every valid/ and invalid/ directory', () => {
    for (const dir of [...subdirectories(VALID_DIR), ...subdirectories(INVALID_DIR)]) {
      expect(CONTRACT_BY_DIR.has(dir), dir).toBe(true);
    }
  });

  it('pairs every invalid <case>.expected.json with exactly one <case>.json or <case>.recipe.json', () => {
    for (const contractDir of subdirectories(INVALID_DIR)) {
      const files = new Set(jsonFiles(join(INVALID_DIR, contractDir)));
      for (const file of files) {
        if (!file.endsWith(EXPECTED_SUFFIX)) continue;
        const caseName = file.slice(0, -EXPECTED_SUFFIX.length);
        const docs = [`${caseName}.json`, `${caseName}${RECIPE_SUFFIX}`].filter((f) =>
          files.has(f),
        );
        expect(docs.length, `${contractDir}/${file}`).toBe(1);
      }
    }
  });

  it('has a bound fixture, document or recipe, for every bound of every Contract (20.5, DC-23)', () => {
    for (const name of CONTRACT_NAMES) {
      const schemaFile = join(PACKAGE_ROOT, contractSchemaPath(name));
      const expected = new Set<string>();
      collectBounds(readJson(schemaFile), expected);
      const dir = join(INVALID_DIR, toKebab(name));
      const covered = new Set(
        (existsSync(dir) ? jsonFiles(dir) : [])
          .filter((f) => f.startsWith(BOUND_PREFIX) && !f.endsWith(EXPECTED_SUFFIX))
          .map((f) => caseNameOf(f).slice(BOUND_PREFIX.length)),
      );
      expect([...covered].sort(), name).toEqual([...expected].sort());
    }
  });
});

/** Every `x-simtj-bound` constant name in a JSON Schema. */
function collectBounds(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectBounds(item, out);
  } else if (typeof node === 'object' && node !== null) {
    for (const [key, value] of Object.entries(node)) {
      if (key === BOUND_META_KEY && typeof value === 'string') out.add(value);
      else collectBounds(value, out);
    }
  }
}

/** The document of an invalid fixture; a recipe is materialized and verified in memory. */
function invalidDocument(name: ContractName, contractDir: string, file: string): unknown {
  const raw = readJson(join(INVALID_DIR, contractDir, file));
  if (!file.endsWith(RECIPE_SUFFIX)) return raw;
  expect((raw as { contract?: unknown }).contract, `${contractDir}/${file} contract`).toBe(name);
  return recipeDocument(raw, `invalid/${contractDir}/${file}`);
}

describe('Fixture_Suite: valid fixtures parse (17.3, 18.6)', () => {
  it.each(validCases)('$label', ({ contractDir, versionDir, file }) => {
    const name = resolveContract(contractDir);
    const entry: ContractEntry = CONTRACTS[name];
    const doc = readJson(join(VALID_DIR, contractDir, versionDir, file));

    if (entry.currentVersion === null) {
      expect(versionDir, 'non-document Contracts keep fixtures under unversioned/').toBe(
        UNVERSIONED,
      );
    } else {
      // Retained earlier versions stay under their own directory and must be
      // readable by the current reader (same MAJOR, MINOR not higher).
      expect(versionDir).toMatch(SEMVER_PATTERN);
      expect(isReadable(versionDir, entry.currentVersion), versionDir).toBe(true);
      expect((doc as { schemaVersion?: unknown }).schemaVersion).toBe(versionDir);
    }

    const result = parseContract(name, doc);
    expect(result.ok ? [] : result.issues.fieldErrors).toEqual([]);
    expect(result.ok).toBe(true);
  });
});

const INVALID_FIXTURE_TIMEOUT_MS = 20_000;

describe('Fixture_Suite: invalid fixtures fail as expected (17.2, 17.3)', () => {
  it.each(invalidCases)('$label', ({ contractDir, caseName, file }) => {
    const name = resolveContract(contractDir);
    const doc = invalidDocument(name, contractDir, file);
    const expectedPath = join(INVALID_DIR, contractDir, `${caseName}${EXPECTED_SUFFIX}`);
    expect(existsSync(expectedPath), `missing ${caseName}${EXPECTED_SUFFIX}`).toBe(true);
    const expected = ExpectedSchema.parse(readJson(expectedPath));
    const fieldCodes = Object.entries(expected.fieldCodes ?? {});
    for (const [path] of fieldCodes) expect(expected.paths).toContain(path);

    const result = parseContract(name, doc);
    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.issues.code).toBe(expected.code);
    const actualPaths = [...new Set(result.issues.fieldErrors.map((fe) => fe.path))].sort();
    expect(actualPaths).toEqual([...new Set(expected.paths)].sort());
    const actualPairs = result.issues.fieldErrors.map((fe) => [fe.path, fe.code]);
    for (const pair of fieldCodes) expect(actualPairs).toContainEqual(pair);
    // The unroutable-trips/bound-MAX_TRIP_COUNT case measured 1.2 s alone and
    // 5.3 s with root `pnpm test` plus web tests in parallel (it failed at the
    // 5 s default). Every other case is under 0.2 s alone.
  }, INVALID_FIXTURE_TIMEOUT_MS);
});
