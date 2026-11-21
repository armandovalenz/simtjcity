// @vitest-environment node
// Shared demand-draft fixtures (2d-editor task 18.7, Requirement 22.35). Every case under
// `fixtures/demand-drafts/<case>/` runs through `validateDemandDraft`: the schema-layer outcome when
// the schema rejects the request, the builder `{ code, path }` otherwise, no issue for `valid`.
// The Python builder runs the same files. Fixture-based, no network.
import { DEMAND_DRAFT_FIXTURES_DIR } from '@simtj/contracts/testing';
import type { CreateDemandBuildRequest } from '@simtj/contracts';
import { parseContract } from '@simtj/contracts';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateDemandDraft, type ZoneFacts } from './validate-demand-draft';

interface Expected {
  readonly schema: { ok: true } | { code: string; paths: string[] };
  readonly builder:
    | { ok: true }
    | { code: string; paths: string[] }
    | { code: string; fieldErrors: { path: string; code: string }[] };
}

const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

const cases = readdirSync(DEMAND_DRAFT_FIXTURES_DIR, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

interface ZoneSetFixture {
  features: {
    properties: {
      zoneId: string;
      kind: 'INTERNAL' | 'SURROUNDING';
      gatewayEdgeIds: string[];
      sourceEdgeIds: string[];
      sinkEdgeIds: string[];
    };
  }[];
}

describe('Feature: 2d-editor, validateDemandDraft over the shared demand-draft fixtures', () => {
  it('finds the fixture cases', () => {
    expect(cases.length).toBeGreaterThanOrEqual(10);
    for (const needed of ['od-bus', 'duplicate-od-key', 'valid', 'od-unknown-zone']) {
      expect(cases).toContain(needed);
    }
  });

  it.each(cases)('%s', (name) => {
    const dir = join(DEMAND_DRAFT_FIXTURES_DIR, name);
    const request = read(join(dir, 'request.json')) as CreateDemandBuildRequest;
    const expected = read(join(dir, 'expected.json')) as Expected;
    const zoneSet = read(join(dir, 'zone-set.json')) as ZoneSetFixture;
    const zones: ZoneFacts[] = zoneSet.features.map((f) => ({
      zoneId: f.properties.zoneId,
      kind: f.properties.kind,
      gatewayEdgeIds: f.properties.gatewayEdgeIds,
      sourceEdgeIds: f.properties.sourceEdgeIds,
      sinkEdgeIds: f.properties.sinkEdgeIds,
    }));
    const issues = validateDemandDraft(request, zones);
    const schemaRejects = !parseContract('CreateDemandBuildRequest', request).ok;
    if ('ok' in expected.schema) {
      expect(schemaRejects).toBe(false);
    } else {
      expect(schemaRejects).toBe(true);
      expect(issues.map((i) => i.path).sort()).toEqual([...expected.schema.paths].sort());
      // The schema layer reports only schema issues (the builder layer is not reached).
      expect(
        issues.every((i) => i.code === 'VALIDATION_ERROR' || i.code === 'OD_BUS_NOT_ALLOWED'),
      ).toBe(true);
      return;
    }
    if ('ok' in expected.builder) {
      expect(issues).toEqual([]);
      return;
    }
    // The fixture builder stops at its first failing check, in check order. This function lists
    // every issue, so the first one must carry the expected code, at or under the expected path
    // (the design table names the field inside the cell, the fixture names the cell).
    expect(issues.length).toBeGreaterThan(0);
    const paths =
      'paths' in expected.builder
        ? expected.builder.paths
        : expected.builder.fieldErrors.map((f) => f.path);
    const first = issues[0];
    expect(first?.code).toBe(expected.builder.code);
    expect(paths.some((p) => first?.path === p || first?.path.startsWith(`${p}/`))).toBe(true);
  });
});
