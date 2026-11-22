// @vitest-environment node
// Task 18.7: the shared demand-draft fixtures of `contracts-agent` through `validateDemandDraft`
// (Requirement 22.35). The Python Demand_Builder runs the same files; both must agree on the code
// and the path. When the schema rejects, the schema-layer code and paths decide; otherwise the
// builder `{ code, path }` does. `{ ok: true }` means no ERROR issue.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseContract } from '@simtj/contracts';
import { DEMAND_DRAFT_FIXTURES_DIR } from '@simtj/contracts/testing';
import { describe, expect, it } from 'vitest';
import { validateDemandDraft } from './validate-demand-draft';

interface Expected {
  readonly schema:
    { ok: true } | { code: string; paths: string[]; fieldCodes?: Record<string, string> };
  readonly builder:
    | { ok: true }
    | { code: string; paths: string[] }
    | { code: string; fieldErrors: Array<{ path: string; code: string }> };
}

const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8')) as unknown;

const cases = existsSync(DEMAND_DRAFT_FIXTURES_DIR)
  ? readdirSync(DEMAND_DRAFT_FIXTURES_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
  : [];

describe('Feature: 2d-editor shared demand draft fixtures (22.35)', () => {
  it('finds the committed fixtures, including the four named cases', () => {
    for (const name of [
      'od-duplicate-key',
      'slice-not-minute-aligned',
      'slice-count-mismatch',
      'od-bus',
    ]) {
      // `slice-count-mismatch` is committed as `slice-shares-length-mismatch`; `od-duplicate-key`
      // as `duplicate-od-key`. The two names are the same cases (design 22.35 wording).
      const alias: Record<string, string> = {
        'od-duplicate-key': 'duplicate-od-key',
        'slice-count-mismatch': 'slice-shares-length-mismatch',
      };
      expect(cases, name).toContain(alias[name] ?? name);
    }
    expect(cases.length).toBeGreaterThanOrEqual(12);
  });

  it.each(cases)('%s: the validator reports the fixture code and path', (name) => {
    const dir = join(DEMAND_DRAFT_FIXTURES_DIR, name);
    const request = read(join(dir, 'request.json'));
    const zoneSetParsed = parseContract('ZoneSet', read(join(dir, 'zone-set.json')));
    expect(zoneSetParsed.ok).toBe(true);
    const zoneSet = zoneSetParsed.ok ? zoneSetParsed.value : null;
    const expected = read(join(dir, 'expected.json')) as Expected;
    const issues = validateDemandDraft(request, zoneSet);

    if (!('ok' in expected.schema)) {
      // Schema layer: only schema issues, one per expected path, with the field code mapped.
      const paths = issues.map((i) => i.path).sort();
      expect(paths).toEqual([...expected.schema.paths].sort());
      for (const issue of issues) {
        const fieldCode = expected.schema.fieldCodes?.[issue.path];
        expect(issue.code).toBe(
          fieldCode === 'OD_BUS_NOT_ALLOWED' ? 'OD_BUS_NOT_ALLOWED' : 'VALIDATION_ERROR',
        );
      }
      return;
    }
    if ('ok' in expected.builder) {
      expect(issues).toEqual([]);
      return;
    }
    // The builder's top-level code is the code of its first issue, in check order. The validator
    // keeps the builder's check order, so its first issue must carry that code and path (22.35).
    const builder = expected.builder;
    const first = issues[0];
    expect(first, `${name}: no issue`).toBeDefined();
    expect(first?.code).toBe(builder.code);
    const wanted = 'paths' in builder ? builder.paths : builder.fieldErrors.map((f) => f.path);
    for (const path of wanted) {
      // A fixture path may name the cell (`/odMatrix/0`) where the validator names its field.
      const hit = issues.find(
        (i) => i.code === builder.code && (i.path === path || i.path.startsWith(`${path}/`)),
      );
      expect(
        hit,
        `${name}: expected ${builder.code} at ${path}, got ${JSON.stringify(issues.map((i) => [i.code, i.path]))}`,
      ).toBeDefined();
    }
  });

  it('returns no ERROR when there is no zone set yet, for the valid request', () => {
    const request = read(join(DEMAND_DRAFT_FIXTURES_DIR, 'valid', 'request.json'));
    expect(validateDemandDraft(request, null)).toEqual([]);
  });
});
