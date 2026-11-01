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

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ERROR_CODES, FIELD_ERROR_ENTRY_CODES } from './errors/codes.js';
import { CONTRACT_FIXTURES_DIR } from './fixtures-path.js';
import { SEMVER_PATTERN, isReadable } from './primitives/schema-version.js';
import { CONTRACTS, CONTRACT_NAMES, type ContractEntry, type ContractName } from './registry.js';
import { parseContract } from './validate.js';

const VALID_DIR = join(CONTRACT_FIXTURES_DIR, 'valid');
const INVALID_DIR = join(CONTRACT_FIXTURES_DIR, 'invalid');
const EXPECTED_SUFFIX = '.expected.json';
const UNVERSIONED = 'unversioned';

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
      const caseName = file.slice(0, -'.json'.length);
      return { label: `${contractDir}/${caseName}`, contractDir, caseName };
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

  it('pairs every invalid <case>.expected.json with a <case>.json', () => {
    for (const contractDir of subdirectories(INVALID_DIR)) {
      const files = new Set(jsonFiles(join(INVALID_DIR, contractDir)));
      for (const file of files) {
        if (!file.endsWith(EXPECTED_SUFFIX)) continue;
        const docFile = `${file.slice(0, -EXPECTED_SUFFIX.length)}.json`;
        expect(files.has(docFile), `${contractDir}/${file}`).toBe(true);
      }
    }
  });
});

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

describe('Fixture_Suite: invalid fixtures fail as expected (17.2, 17.3)', () => {
  it.each(invalidCases)('$label', ({ contractDir, caseName }) => {
    const name = resolveContract(contractDir);
    const doc = readJson(join(INVALID_DIR, contractDir, `${caseName}.json`));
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
  });
});
