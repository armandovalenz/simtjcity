// Example-based unit tests for the scenario helpers (task 9.4; Requirements 3.3,
// 3.4, 4.9, 4.10, 25.4, 25.5). This file pins the documented happy path and the
// documented error of `checkPatchSetReferences` (reference-checker.ts) and
// `checkVersionMatchesPatchSet` (scenario-version.ts), two merge-then-parse
// examples that show `mergeCandidateOperations` output being rejected by the
// `PatchSet` schema (25.5), and the purity of `operation-target.ts`. The Python
// twin is python/src/simtj_contracts/test_scenario_helpers.py. The exhaustive
// FOR ALL coverage is the sibling property tests (9.5–9.8), not this file.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseContract } from '../validate.js';
import { checkPatchSetReferences } from '../network/reference-checker.js';
import type { NetworkIdIndex } from '../network/network-revision.js';
import type { Operation } from './operations.js';
import { mergeCandidateOperations } from './operation-target.js';
import type { PatchSet } from './patch-set.js';
import { checkVersionMatchesPatchSet, type ScenarioVersion } from './scenario-version.js';

function readFixture(relative: string): unknown {
  return JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'));
}

/** A schema-valid `NetworkIdIndex` whose IDs match the committed patch-set fixture. */
const INDEX: NetworkIdIndex = {
  schemaVersion: '1.0.0',
  networkRevisionId: 'net-zonario01',
  edgeIds: ['e-paseo-1', 'e-sanchez-2'],
  junctionIds: ['j-cruce-9'],
  signalizedJunctionIds: [{ junctionId: 'j-cruce-9', phaseIds: ['p-0'] }],
  transitStopIds: ['s-stop-a', 's-stop-b', 's-stop-c'],
  transitRouteIds: ['r-ruta-vieja'],
};

/** The committed valid patch set, whose every target resolves against `INDEX`. */
const PATCH_SET = readFixture(
  '../../fixtures/valid/patch-set/1.0.0/mixed-operations.json',
) as PatchSet;

const VERSION = readFixture(
  '../../fixtures/valid/scenario-version/1.0.0/user-first-version.json',
) as ScenarioVersion;

describe('checkPatchSetReferences (3.3, 3.4)', () => {
  it('returns an empty list when every operation target resolves (3.5)', () => {
    expect(checkPatchSetReferences(PATCH_SET, INDEX)).toEqual([]);
  });

  it('reports exactly one NETWORK_REVISION_MISMATCH on a revision mismatch (3.3)', () => {
    const errors = checkPatchSetReferences(
      { ...PATCH_SET, baseNetworkRevisionId: 'net-other' },
      INDEX,
    );
    expect(errors).toEqual([
      { code: 'NETWORK_REVISION_MISMATCH', expected: 'net-zonario01', actual: 'net-other' },
    ]);
  });

  it('reports one UNKNOWN_REFERENCE with opId, path and unresolvedId per unresolved target (3.4)', () => {
    const patchSet: PatchSet = {
      ...PATCH_SET,
      operations: [
        { opId: 'op-x', type: 'REVERSE_DIRECTION', edgeId: 'e-missing' },
      ] as Operation[],
    };
    expect(checkPatchSetReferences(patchSet, INDEX)).toEqual([
      {
        code: 'UNKNOWN_REFERENCE',
        opId: 'op-x',
        path: '/operations/0/edgeId',
        unresolvedId: 'e-missing',
      },
    ]);
  });
});

describe('checkVersionMatchesPatchSet (4.9, 4.10)', () => {
  it('returns an empty list when the version and patch set agree', () => {
    // The fixture version has operationCount 0; the empty-operations patch set agrees.
    const emptyPatchSet: PatchSet = { ...PATCH_SET, operations: [] };
    expect(checkVersionMatchesPatchSet(VERSION, emptyPatchSet)).toEqual([]);
  });

  it('reports NETWORK_REVISION_MISMATCH at /networkRevisionId first (4.9)', () => {
    const version: ScenarioVersion = { ...VERSION, networkRevisionId: 'net-other' };
    // Even with a count mismatch too, the network mismatch is reported alone.
    expect(checkVersionMatchesPatchSet(version, PATCH_SET)).toEqual([
      { code: 'NETWORK_REVISION_MISMATCH', path: '/networkRevisionId' },
    ]);
  });

  it('reports PATCH_SET_MISMATCH at /operationCount on a count mismatch (4.10)', () => {
    // Network revisions agree (both net-zonario01), but the version claims 0 ops
    // while the patch set carries 5.
    expect(checkVersionMatchesPatchSet(VERSION, PATCH_SET)).toEqual([
      { code: 'PATCH_SET_MISMATCH', path: '/operationCount' },
    ]);
  });
});

describe('mergeCandidateOperations output rejected by PatchSet parsing (25.5)', () => {
  it('a merged result of 201 operations fails with TOO_MANY_ITEMS at /operations', () => {
    // 200 distinct source operations on 200 distinct edges, plus one candidate on
    // a 201st edge: the merge keeps all of them (no shared target), giving 201.
    const source: Operation[] = Array.from({ length: 200 }, (_, i) => ({
      opId: `op-s${String(i)}`,
      type: 'REVERSE_DIRECTION',
      edgeId: `e-${String(i)}`,
    }));
    const candidate: Operation[] = [
      { opId: 'op-c0', type: 'REVERSE_DIRECTION', edgeId: 'e-200' },
    ];
    const merged = mergeCandidateOperations(source, candidate);
    expect(merged).toHaveLength(201);

    const result = parseContract('PatchSet', {
      schemaVersion: '1.0.0',
      baseNetworkRevisionId: 'net-zonario01',
      operations: merged,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.code).toBe('VALIDATION_ERROR');
    expect(result.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([
      ['/operations', 'TOO_MANY_ITEMS'],
    ]);
  });

  it('a source and candidate op sharing an opId on different targets fails with DUPLICATE at /operations/{j}/opId', () => {
    // Shared opId, different target keys (edge vs route): the merge keeps both,
    // so RF-01 reports DUPLICATE at the second occurrence's opId.
    const source: Operation[] = [
      { opId: 'op-dup', type: 'REVERSE_DIRECTION', edgeId: 'e-paseo-1' },
    ];
    const candidate: Operation[] = [
      { opId: 'op-dup', type: 'REMOVE_TRANSIT_ROUTE', routeId: 'r-ruta-vieja' },
    ];
    const merged = mergeCandidateOperations(source, candidate);
    // Kept source op (index 0), then the candidate op (index 1): the duplicate is at index 1.
    expect(merged).toHaveLength(2);

    const result = parseContract('PatchSet', {
      schemaVersion: '1.0.0',
      baseNetworkRevisionId: 'net-zonario01',
      operations: merged,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toContainEqual([
      '/operations/1/opId',
      'DUPLICATE',
    ]);
  });
});

describe('operation-target.ts purity (25.4)', () => {
  // Mirrors src/primitives/time.test.ts and src/access/access.test.ts: parse the
  // source and assert it imports no I/O, clock or environment module and names no
  // clock/env identifier in code.
  const SOURCE = readFileSync(new URL('./operation-target.ts', import.meta.url), 'utf8');

  it('imports no I/O, clock or environment module', () => {
    const imports = [...SOURCE.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1] ?? '');
    // The only import is the type-only `Operation` from operations.js.
    expect(imports).toEqual(['./operations.js']);
    for (const spec of imports) {
      expect(spec.startsWith('node:')).toBe(false);
      expect(spec).not.toBe('zod');
    }
  });

  it('names no Date, process, performance or Intl in code', () => {
    const code = SOURCE.split('\n')
      .filter((line) => !/^\s*(\/\/|\*|\/\*\*)/.test(line))
      .join('\n');
    for (const banned of [/\bDate\b/, /\bprocess\b/, /\bperformance\b/, /\bIntl\b/]) {
      expect(code).not.toMatch(banned);
    }
  });
});
