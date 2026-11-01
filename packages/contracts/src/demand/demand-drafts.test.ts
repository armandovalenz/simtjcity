// Shared demand draft fixture runner, TypeScript side (Requirements 24.49, 24.50,
// 24.51, 24.52, 24.58, 24.59, 24.60; design "Zones and demand", the demand-draft
// fixture table). Each case under `fixtures/demand-drafts/<case>/` holds a
// `CreateDemandBuildRequest` (`request.json`), the `ZoneSet` it refers to
// (`zone-set.json`) and an `expected.json` stating the schema-layer and the
// builder-layer outcome.
//
// This package owns only the schema layer. It asserts:
//   - every `ZoneSet` parses (24.51);
//   - each `CreateDemandBuildRequest` is accepted or rejected at the schema layer
//     exactly as its `expected.schema` states, for the checks of criteria 15–21
//     (24.51);
//   - every `expected.builder` value is well-formed — one of the three design
//     forms — so the Demand_Builder of `synthetic-demand` and the
//     Demand_Draft_Validator of `2d-editor` read a shape they can assert against
//     (24.52, 24.58–24.60).
//
// The builder layer itself lives in `synthetic-demand` and `2d-editor`; it is not
// exercised here. `python/src/simtj_contracts/test_demand_drafts.py` runs the
// same files against the Pydantic models.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DEMAND_DRAFT_FIXTURES_DIR } from './fixtures-path.js';
import { ERROR_CODES, FIELD_ERROR_ENTRY_CODES } from '../errors/codes.js';
import { parseContract } from '../validate.js';

const POINTER = z.string().regex(/^\/[^]*$/);
const ERROR_CODE = z.enum(ERROR_CODES);
const FIELD_CODE = z.enum(FIELD_ERROR_ENTRY_CODES);

/** Schema-layer outcome: either acceptance or a top-level code with paths and optional field codes. */
const SchemaOutcomeSchema = z.union([
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({
    code: ERROR_CODE,
    paths: z.array(POINTER).min(1),
    fieldCodes: z.record(POINTER, FIELD_CODE).optional(),
  }),
]);

/**
 * Builder-layer outcome: exactly one of the three design forms —
 *   1. `{ ok: true }`                                   (accepted);
 *   2. `{ code, paths }`                                (top-level code at a path);
 *   3. `{ code, fieldErrors: [{ path, code }] }`        (top-level code with field errors).
 */
const BuilderOutcomeSchema = z.union([
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({ code: ERROR_CODE, paths: z.array(POINTER).min(1) }),
  z.strictObject({
    code: ERROR_CODE,
    fieldErrors: z
      .array(z.strictObject({ path: POINTER, code: FIELD_CODE }))
      .min(1),
  }),
]);

const ExpectedSchema = z.strictObject({
  criteria: z.array(z.string().regex(/^[0-9]+\.[0-9]+$/)).min(1),
  schema: SchemaOutcomeSchema,
  builder: BuilderOutcomeSchema,
});

type Expected = z.infer<typeof ExpectedSchema>;

interface DraftCase {
  readonly name: string;
  readonly dir: string;
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

const cases: DraftCase[] = existsSync(DEMAND_DRAFT_FIXTURES_DIR)
  ? readdirSync(DEMAND_DRAFT_FIXTURES_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => ({ name: entry.name, dir: join(DEMAND_DRAFT_FIXTURES_DIR, entry.name) }))
      .sort((a, b) => a.name.localeCompare(b.name))
  : [];

describe('Feature: data-contracts, shared demand draft fixtures', () => {
  it('has demand draft fixtures to run (24.49)', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it('includes the amended cases od-bus, od-bus-mixed and slice-not-minute-aligned (24.58–24.60)', () => {
    const names = new Set(cases.map((c) => c.name));
    expect(names.has('od-bus')).toBe(true);
    expect(names.has('od-bus-mixed')).toBe(true);
    expect(names.has('slice-not-minute-aligned')).toBe(true);
    expect(names.has('valid')).toBe(true);
  });

  it.each(cases)('$name: every file is present and well-formed', ({ dir }) => {
    for (const file of ['request.json', 'zone-set.json', 'expected.json']) {
      expect(existsSync(join(dir, file)), file).toBe(true);
    }
    const parsed = ExpectedSchema.safeParse(readJson(join(dir, 'expected.json')));
    expect(parsed.error?.message ?? 'ok').toBe('ok');
  });

  it.each(cases)('$name: the ZoneSet parses (24.51)', ({ dir }) => {
    const zoneSet = readJson(join(dir, 'zone-set.json'));
    const result = parseContract('ZoneSet', zoneSet);
    expect(result.ok ? [] : result.issues.fieldErrors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it.each(cases)(
    '$name: the request matches its expected schema-layer outcome (24.51)',
    ({ dir }) => {
      const request = readJson(join(dir, 'request.json'));
      const expected: Expected = ExpectedSchema.parse(readJson(join(dir, 'expected.json')));
      const result = parseContract('CreateDemandBuildRequest', request);

      if ('ok' in expected.schema) {
        expect(result.ok ? [] : result.issues.fieldErrors).toEqual([]);
        expect(result.ok).toBe(true);
        return;
      }

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.issues.code).toBe(expected.schema.code);
      const actualPaths = [...new Set(result.issues.fieldErrors.map((fe) => fe.path))].sort();
      expect(actualPaths).toEqual([...new Set(expected.schema.paths)].sort());
      const actualPairs = result.issues.fieldErrors.map((fe) => [fe.path, fe.code]);
      for (const [path, code] of Object.entries(expected.schema.fieldCodes ?? {})) {
        expect(actualPairs).toContainEqual([path, code]);
      }
    },
  );

  it.each(cases)('$name: the builder-layer expectation is one of the three forms (24.52)', ({
    dir,
  }) => {
    const parsed = BuilderOutcomeSchema.safeParse(
      ExpectedSchema.parse(readJson(join(dir, 'expected.json'))).builder,
    );
    expect(parsed.success).toBe(true);
  });
});
