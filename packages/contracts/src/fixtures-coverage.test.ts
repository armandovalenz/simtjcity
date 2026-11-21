// Fixture coverage tests (task 14.2; Requirements 16.5, 17.1, 17.2, 17.8, 17.9,
// 20.5, 24.50, 24.58, 24.59, 24.60). This file proves that the committed
// Fixture_Suite actually exercises every Contract, refinement, rejection
// criterion and bound the design promises, so the per-fixture runner in
// `fixtures.test.ts` cannot pass while leaving a Contract or a rule untested.
//
// It walks only committed files — the registry, the exported type lists and the
// generated JSON Schema on one side, and the `valid/`, `invalid/` and
// `demand-drafts/` fixtures on the other. Nothing here reads a requirements or
// design document at runtime; the authoritative sets below are transcribed from
// `design.md` (the refinement register) and `requirements.md` (the Requirements
// 2 to 15 "SHALL reject" criteria), each with a citation.
//
// Pre-existing gaps in the committed corpus are listed explicitly in
// `UNTAGGED_REJECTION_CRITERIA` and `UNTAGGED_REFINEMENTS`, with the owning
// Contract family noted. The tests assert that the set of uncovered items is
// exactly that documented list: a newly introduced gap fails the suite, and
// closing a documented gap (by adding or tagging the owning family's fixture)
// also fails until the list is trimmed, so the debt cannot grow silently and
// cannot be forgotten once paid down.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTRACT_FIXTURES_DIR } from './fixtures-path.js';
import { BOUND_META_KEY } from './primitives/bounded.js';
import { CONTRACT_NAMES, type ContractName } from './registry.js';
import { OPERATION_TYPES } from './scenario/operations.js';
import { RUN_EVENT_TYPES } from './run/run-event.js';
import { PROJECT_DELETION_STATUSES } from './project/project-deletion.js';
import { contractSchemaPath } from './tools/json-schema.js';

const VALID_DIR = join(CONTRACT_FIXTURES_DIR, 'valid');
const INVALID_DIR = join(CONTRACT_FIXTURES_DIR, 'invalid');
const DEMAND_DRAFTS_DIR = join(CONTRACT_FIXTURES_DIR, 'demand-drafts');
const PACKAGE_ROOT = resolve(CONTRACT_FIXTURES_DIR, '..');
const EXPECTED_SUFFIX = '.expected.json';
const BOUND_PREFIX = 'bound-';
const RECIPE_SUFFIX = '.recipe.json';

/** `ErrorEnvelope` -> `error-envelope`, matching `fixtures.test.ts`. */
function toKebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

function subdirectories(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function jsonFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

/** Every `.json` document under `valid/<contract>/<version>/`, with its contract dir. */
function allValidFiles(): { contractDir: string; path: string }[] {
  return subdirectories(VALID_DIR).flatMap((contractDir) =>
    subdirectories(join(VALID_DIR, contractDir)).flatMap((versionDir) =>
      jsonFiles(join(VALID_DIR, contractDir, versionDir)).map((file) => ({
        contractDir,
        path: join(VALID_DIR, contractDir, versionDir, file),
      })),
    ),
  );
}

/** Collect every value of a `type` key anywhere in a JSON document. */
function collectTypeValues(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectTypeValues(item, out);
  } else if (typeof node === 'object' && node !== null) {
    for (const [key, value] of Object.entries(node)) {
      if (key === 'type' && typeof value === 'string') out.add(value);
      collectTypeValues(value, out);
    }
  }
}

/** Shape read loosely from `invalid/<c>/<case>.expected.json` and demand-draft expected files. */
interface ExpectedTags {
  readonly criteria: readonly string[];
  readonly refinements: readonly string[];
}

function readTags(path: string): ExpectedTags {
  const raw = readJson(path) as Record<string, unknown>;
  const criteria = Array.isArray(raw.criteria) ? (raw.criteria as string[]) : [];
  const refinements = Array.isArray(raw.refinements) ? (raw.refinements as string[]) : [];
  return { criteria, refinements };
}

/** Every `.expected.json` under `invalid/`. */
function allInvalidExpectedFiles(): string[] {
  return subdirectories(INVALID_DIR).flatMap((contractDir) =>
    jsonFiles(join(INVALID_DIR, contractDir))
      .filter((file) => file.endsWith(EXPECTED_SUFFIX))
      .map((file) => join(INVALID_DIR, contractDir, file)),
  );
}

/** Every `demand-drafts/<case>/expected.json`. */
function allDemandDraftExpectedFiles(): string[] {
  return subdirectories(DEMAND_DRAFTS_DIR)
    .map((caseDir) => join(DEMAND_DRAFTS_DIR, caseDir, 'expected.json'))
    .filter((path) => existsSync(path));
}

/** Every `x-simtj-bound` constant name reachable in a JSON Schema node. */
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

// ---------------------------------------------------------------------------
// Authoritative required sets (transcribed from the spec, with citations).

/**
 * The refinement register of `design.md` ("Refinement register"): each RF row is
 * implemented in both languages and "has at least one invalid fixture". RF-11b
 * and RF-11c are the AxisAlignedBox and BboxWgs84 refinements.
 */
const REQUIRED_REFINEMENTS = [
  'RF-01', 'RF-02', 'RF-03', 'RF-04', 'RF-05', 'RF-06', 'RF-07', 'RF-08',
  'RF-09', 'RF-10', 'RF-11', 'RF-11b', 'RF-11c', 'RF-12', 'RF-13', 'RF-14',
  'RF-15', 'RF-16', 'RF-17', 'RF-18', 'RF-19', 'RF-20', 'RF-21', 'RF-22',
  'RF-23', 'RF-24', 'RF-25', 'RF-26', 'RF-27', 'RF-28', 'RF-29', 'RF-30',
  'RF-31', 'RF-32', 'RF-33', 'RF-34', 'RF-35', 'RF-36', 'RF-37', 'RF-38',
  'RF-39', 'RF-40',
] as const;

/**
 * Every "THEN THE Zod_Schemas / Pydantic_Models SHALL reject" acceptance
 * criterion in Requirements 2 to 15 of `requirements.md` (17.2). Function-return
 * criteria (Requirement 3's Reference_Checker, 4.9/4.10) are not schema
 * rejections and are not listed here.
 */
const REQUIRED_REJECTION_CRITERIA = [
  '2.2', '2.3', '2.4', '2.5', '2.6',
  '4.2', '4.6', '4.7', '4.8',
  '5.4', '5.5', '5.6', '5.7', '5.10', '5.13', '5.15',
  '6.3', '6.5',
  '7.5',
  '8.3',
  '10.3', '10.4', '10.8', '10.9',
  '11.4',
  '12.3', '12.4', '12.8',
  '13.2', '13.4', '13.5', '13.8', '13.9',
  '14.6', '14.8', '14.9',
  '15.3',
] as const;

/**
 * Demand-draft cases the task names explicitly (24.50 on every draft case, and
 * the bus/alignment cases 24.58 to 24.60).
 */
const REQUIRED_DEMAND_DRAFT_CRITERIA = ['24.50', '24.58', '24.59', '24.60'] as const;

/**
 * Documented pre-existing gaps in the committed geo and scenario fixtures. These
 * rejection criteria have a reject-case fixture in spirit (for example the
 * `bound-MAX_POLYGON_VERTICES` and `bound-MAX_SIGNAL_PHASE_SECONDS` fixtures
 * exercise 2.6 and 7.5) but are tagged only with their bound requirement (20.5),
 * or have no dedicated reject fixture at all (2.2 position, 2.3 open ring, 2.4
 * bbox min >= max). Owned by the Requirement 2 (geo primitives / study area) and
 * Requirement 7 (signal operation) contract families, not by task 14.2. The
 * coverage test records the debt and fails if it grows or shrinks without this
 * list being updated in the same change.
 */
const UNTAGGED_REJECTION_CRITERIA = new Set<string>(['2.2', '2.3', '2.4', '2.6', '7.5']);

/**
 * Documented pre-existing gaps in the refinement fixtures: no `.expected.json`
 * tags RF-11c (BboxWgs84 min < max) or RF-27 (VersionId not v000000). Owned by
 * the geo primitive and scenario-version families. RF-11 (Polygon ring/vertex
 * rule) and RF-11b (AxisAlignedBox) were paid down by the DC-25 fixtures
 * `create-study-area-request/ring-not-closed` and
 * `fixture-boundary-response/boundary-not-a-box`. Same debt-tracking contract as above.
 */
const UNTAGGED_REFINEMENTS = new Set<string>(['RF-11c', 'RF-27']);

/**
 * Documented pre-existing gap: every embedded Contract carries a standalone
 * valid fixture directory except `EvaluationFinding`, whose only valid instances
 * live inside the `EvaluationReport` fixtures. Owned by the AI evaluation
 * contract family, not by task 14.2. Same debt-tracking contract as the invalid
 * sets above: the set of Contracts lacking a valid fixture must equal this list
 * exactly, so a new gap fails and closing this one forces the list to shrink.
 */
const CONTRACTS_WITHOUT_VALID_FIXTURE = new Set<ContractName>(['EvaluationFinding']);

// ---------------------------------------------------------------------------
// Valid fixture coverage (17.1, 17.9).

describe('Fixture coverage: valid fixtures', () => {
  const validFiles = allValidFiles();
  const contractDirsWithValid = new Set(validFiles.map((f) => f.contractDir));

  it('has at least one valid fixture for every registered Contract, except the documented debt (17.1)', () => {
    const missing = CONTRACT_NAMES.filter(
      (name: ContractName) => !contractDirsWithValid.has(toKebab(name)),
    );
    // Exactly the documented pre-existing gap, no more and no fewer.
    expect(new Set(missing)).toEqual(CONTRACTS_WITHOUT_VALID_FIXTURE);
  });

  it('every documented Contract-without-valid-fixture is a registered Contract', () => {
    for (const name of CONTRACTS_WITHOUT_VALID_FIXTURE) {
      expect(CONTRACT_NAMES, `${name} is not a registered Contract`).toContain(name);
    }
  });

  it('exercises every operation type in a valid fixture (17.1)', () => {
    const seen = new Set<string>();
    for (const { path } of validFiles) collectTypeValues(readJson(path), seen);
    const missing = OPERATION_TYPES.filter((t) => !seen.has(t));
    expect(missing, `operation types with no valid fixture: ${missing.join(', ')}`).toEqual([]);
  });

  it('exercises every RunEvent member in a valid fixture (17.1)', () => {
    const seen = new Set<string>();
    for (const { contractDir, path } of validFiles) {
      if (contractDir === 'run-event') collectTypeValues(readJson(path), seen);
    }
    const missing = RUN_EVENT_TYPES.filter((t) => !seen.has(t));
    expect(missing, `RunEvent members with no valid fixture: ${missing.join(', ')}`).toEqual([]);
  });

  it('has one valid ProjectDeletionRecord fixture per status (17.9)', () => {
    const statuses = new Set<string>();
    for (const { contractDir, path } of validFiles) {
      if (contractDir !== 'project-deletion-record') continue;
      const status = (readJson(path) as { status?: unknown }).status;
      if (typeof status === 'string') statuses.add(status);
    }
    const missing = PROJECT_DELETION_STATUSES.filter((s) => !statuses.has(s));
    expect(missing, `deletion statuses with no valid fixture: ${missing.join(', ')}`).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Invalid fixture coverage (17.2, 17.8, 20.5).

describe('Fixture coverage: invalid fixtures', () => {
  const invalidTags = allInvalidExpectedFiles().map(readTags);
  const demandTags = allDemandDraftExpectedFiles().map(readTags);
  const allTags = [...invalidTags, ...demandTags];

  const taggedCriteria = new Set<string>(allTags.flatMap((t) => t.criteria));
  const taggedRefinements = new Set<string>(allTags.flatMap((t) => t.refinements));

  it('tags every refinement in at least one invalid fixture, except the documented debt (17.8)', () => {
    const uncovered = REQUIRED_REFINEMENTS.filter((rf) => !taggedRefinements.has(rf));
    // Exactly the documented pre-existing gaps, no more and no fewer.
    expect(new Set(uncovered)).toEqual(UNTAGGED_REFINEMENTS);
  });

  it('every documented untagged refinement is a real refinement ID', () => {
    for (const rf of UNTAGGED_REFINEMENTS) {
      expect(REQUIRED_REFINEMENTS, `${rf} is not in the refinement register`).toContain(rf);
    }
  });

  it('tags every Req 2 to 15 rejection criterion, except the documented debt (17.2)', () => {
    const uncovered = REQUIRED_REJECTION_CRITERIA.filter((c) => !taggedCriteria.has(c));
    expect(new Set(uncovered)).toEqual(UNTAGGED_REJECTION_CRITERIA);
  });

  it('every documented untagged criterion is a real rejection criterion', () => {
    for (const c of UNTAGGED_REJECTION_CRITERIA) {
      expect(REQUIRED_REJECTION_CRITERIA, `${c} is not a listed rejection criterion`).toContain(c);
    }
  });

  it('tags every named demand-draft criterion in a demand-draft fixture (24.50, 24.58-24.60)', () => {
    const demandCriteria = new Set<string>(demandTags.flatMap((t) => t.criteria));
    const missing = REQUIRED_DEMAND_DRAFT_CRITERIA.filter((c) => !demandCriteria.has(c));
    expect(missing, `demand-draft criteria with no fixture: ${missing.join(', ')}`).toEqual([]);
  });

  it('has a bound fixture, document or recipe, for every bound of every Contract (20.5)', () => {
    for (const name of CONTRACT_NAMES) {
      const schemaFile = join(PACKAGE_ROOT, contractSchemaPath(name));
      const expected = new Set<string>();
      collectBounds(readJson(schemaFile), expected);
      const dir = join(INVALID_DIR, toKebab(name));
      const covered = new Set(
        jsonFiles(dir)
          .filter((f) => f.startsWith(BOUND_PREFIX) && !f.endsWith(EXPECTED_SUFFIX))
          .map((f) =>
            (f.endsWith(RECIPE_SUFFIX)
              ? f.slice(0, -RECIPE_SUFFIX.length)
              : f.slice(0, -'.json'.length)
            ).slice(BOUND_PREFIX.length),
          ),
      );
      expect([...covered].sort(), name).toEqual([...expected].sort());
    }
  });
});
