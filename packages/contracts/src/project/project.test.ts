// Example-based unit tests for the Project helpers (Requirement 26.12, DC-18).
//
// `isProjectDeleting` returns `true` only for `deleting === true`; an absent or
// `false` `deleting` is `false`. And because `Project` has no schema default on
// `deleting` (DC-18, no `.default(false)`), a stored project that omits
// `deleting` round-trips without it: parsing and re-serializing never inserts
// the key. The Python twin is `python/src/simtj_contracts/test_project.py`.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../canonical-json.js';
import { CONTRACT_FIXTURES_DIR } from '../fixtures-path.js';
import { parseContract } from '../validate.js';
import { isProjectDeleting, ProjectSchema } from './project.js';

const PROJECT_FIXTURE_DIR = join(CONTRACT_FIXTURES_DIR, 'valid', 'project', '1.0.0');

function readFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(PROJECT_FIXTURE_DIR, name), 'utf8'));
}

describe('isProjectDeleting (Requirement 26.12, DC-18)', () => {
  it('returns false when deleting is absent', () => {
    expect(isProjectDeleting({})).toBe(false);
    expect(isProjectDeleting({ deleting: undefined })).toBe(false);
  });

  it('returns true when deleting is true', () => {
    expect(isProjectDeleting({ deleting: true })).toBe(true);
  });

  it('returns false when deleting is false', () => {
    expect(isProjectDeleting({ deleting: false })).toBe(false);
  });

  it('reads the flag off a parsed Project consistently with the three fixtures', () => {
    const parseFixture = (name: string) => {
      const result = parseContract('Project', readFixture(name));
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('fixture did not parse');
      return result.value;
    };
    expect(isProjectDeleting(parseFixture('no-deleting.json'))).toBe(false);
    expect(isProjectDeleting(parseFixture('deleting-false.json'))).toBe(false);
    expect(isProjectDeleting(parseFixture('deleting-true.json'))).toBe(true);
  });
});

describe('Project without deleting round-trips without it (DC-18, no schema default)', () => {
  it('parsing then re-serializing a Project that omits deleting keeps it omitted', () => {
    const input = readFixture('no-deleting.json') as Record<string, unknown>;
    expect(Object.hasOwn(input, 'deleting')).toBe(false);

    // Parse through the registered Contract, then re-serialize with a stable
    // (canonical) stringify so the comparison is byte-stable and key-order
    // independent. No `deleting` key is introduced because there is no default.
    const result = parseContract('Project', input);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('no-deleting.json did not parse');

    const roundTripped = result.value;
    expect(Object.hasOwn(roundTripped, 'deleting')).toBe(false);

    const serialized = canonicalJson(roundTripped);
    expect(JSON.parse(serialized)).not.toHaveProperty('deleting');
    expect(serialized).not.toContain('deleting');

    // The canonical round-trip is byte-for-byte equal to the canonical form of
    // the original input: no field was added or dropped.
    expect(serialized).toBe(canonicalJson(input));
  });

  it('schema parse of a Project that omits deleting leaves deleting undefined', () => {
    const parsed = ProjectSchema.parse(readFixture('no-deleting.json'));
    expect('deleting' in parsed ? parsed.deleting : undefined).toBeUndefined();
    expect(Object.hasOwn(parsed, 'deleting')).toBe(false);
  });
});
