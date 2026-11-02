// Example-based unit tests for the project deletion helpers (Requirements 1.9,
// 20.8, 26.11; design DC-17, RF-34). The Python twin is
// `python/src/simtj_contracts/test_project_deletion.py`.
//
// `projectDeletionExpiresAt` is the single definition of the DELETED-record TTL
// shared by the schema (RF-34) and `geospatial-persistence`, so this asserts:
//   - on `deleted.json`'s `finishedAt` it equals that fixture's `expiresAt`;
//   - on `1970-01-01T00:00:00.999Z` (millisecond floored to 0 epoch seconds) it
//     returns exactly `PROJECT_DELETION_RECORD_RETENTION_SECONDS`;
//   - a malformed timestamp throws `ContractValidationError` without the value.
// It also fixes the two constants (26.11, 20.8), bounds a maximum-size record by
// `MAX_METADATA_ITEM_BYTES`, and asserts `project-deletion.ts` imports no clock
// or environment module.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../canonical-json.js';
import {
  MAX_DELETED_COUNT,
  MAX_EPOCH_SECONDS,
  MAX_EVALUATION_REPORTS_PAGE,
  MAX_ID_SUFFIX_LENGTH,
  MAX_METADATA_ITEM_BYTES,
  PROJECT_DELETION_RECORD_RETENTION_SECONDS,
} from '../constants/bounds.js';
import { ContractValidationError } from '../errors/adapter.js';
import { CONTRACT_FIXTURES_DIR } from '../fixtures-path.js';
import { ProjectDeletionRecordSchema, projectDeletionExpiresAt } from './project-deletion.js';

const DELETION_FIXTURE_DIR = join(
  CONTRACT_FIXTURES_DIR,
  'valid',
  'project-deletion-record',
  '1.0.0',
);

function readDeletionFixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(DELETION_FIXTURE_DIR, name), 'utf8')) as Record<
    string,
    unknown
  >;
}

const DELETION_SOURCE = readFileSync(new URL('./project-deletion.ts', import.meta.url), 'utf8');

describe('projectDeletionExpiresAt (Requirements 26.11, DC-17, RF-34)', () => {
  it("equals deleted.json's expiresAt for its finishedAt", () => {
    const deleted = readDeletionFixture('deleted.json');
    expect(projectDeletionExpiresAt(deleted.finishedAt as string)).toBe(deleted.expiresAt);
  });

  it('floors milliseconds to zero epoch seconds, so 1970 + .999 is exactly the retention window', () => {
    // epoch 999 ms → floor to 0 s, plus the 30-day window and nothing else.
    expect(projectDeletionExpiresAt('1970-01-01T00:00:00.999Z')).toBe(
      PROJECT_DELETION_RECORD_RETENTION_SECONDS,
    );
    // The zero-millisecond form of the same second gives the same answer.
    expect(projectDeletionExpiresAt('1970-01-01T00:00:00Z')).toBe(
      PROJECT_DELETION_RECORD_RETENTION_SECONDS,
    );
  });

  it('is the floor of finished seconds plus the retention window (independent arithmetic)', () => {
    // 2026-03-15T10:30:45.678Z → floor to 2026-03-15T10:30:45Z epoch seconds.
    const finishedSeconds = Math.floor(Date.UTC(2026, 2, 15, 10, 30, 45, 678) / 1_000);
    expect(projectDeletionExpiresAt('2026-03-15T10:30:45.678Z')).toBe(
      finishedSeconds + PROJECT_DELETION_RECORD_RETENTION_SECONDS,
    );
  });

  it('throws ContractValidationError on a malformed timestamp without echoing the value', () => {
    expect(() => projectDeletionExpiresAt('secret-when')).toThrow(/^invalid UtcTimestamp$/);
    try {
      projectDeletionExpiresAt('secret-when');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ContractValidationError);
      const { issues } = error as ContractValidationError;
      expect(JSON.stringify(issues)).not.toContain('secret');
    }
  });
});

describe('deletion constants (Requirements 20.8, 26.11)', () => {
  it('PROJECT_DELETION_RECORD_RETENTION_SECONDS is 30 days', () => {
    expect(PROJECT_DELETION_RECORD_RETENTION_SECONDS).toBe(2_592_000);
  });

  it('MAX_EVALUATION_REPORTS_PAGE is 50', () => {
    expect(MAX_EVALUATION_REPORTS_PAGE).toBe(50);
  });
});

describe('a maximum-size ProjectDeletionRecord fits a metadata item (Requirement 1.9)', () => {
  it('serializes to at most MAX_METADATA_ITEM_BYTES bytes', () => {
    // The largest record is DELETED: every optional field is present, the
    // counts are the maximum safe integer, expiresAt is the maximum epoch, and
    // every id is at its maximum length. If this grows past the item ceiling,
    // the record can no longer be stored, so the bound is asserted here.
    const maxSuffix = 'a'.repeat(MAX_ID_SUFFIX_LENGTH);
    const finishedAt = '9999-12-31T23:59:58.999Z';
    const maxRecord = {
      schemaVersion: '1.0.0',
      projectId: `prj-${maxSuffix}`,
      status: 'DELETED' as const,
      requestedBy: '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b',
      startedAt: '9999-12-31T23:59:58.999Z',
      correlationId: '1c7f2d4f-7b5f-4e3c-8a2b-3d4e5f6a7b8c',
      finishedAt,
      deletedObjectCount: MAX_DELETED_COUNT,
      deletedItemCount: MAX_DELETED_COUNT,
      expiresAt: projectDeletionExpiresAt(finishedAt),
    };

    const parsed = ProjectDeletionRecordSchema.safeParse(maxRecord);
    expect(parsed.success).toBe(true);
    expect(projectDeletionExpiresAt(finishedAt)).toBeLessThanOrEqual(MAX_EPOCH_SECONDS);

    const byteLength = Buffer.byteLength(canonicalJson(maxRecord), 'utf8');
    expect(byteLength).toBeLessThanOrEqual(MAX_METADATA_ITEM_BYTES);
  });
});

describe('project-deletion.ts purity (Requirement 26.11, DC-17)', () => {
  it('imports no clock or environment module', () => {
    const imports = [...DELETION_SOURCE.matchAll(/from\s+['"]([^'"]+)['"]/g)]
      .map((m) => m[1])
      .filter((specifier): specifier is string => specifier !== undefined);
    for (const banned of ['node:', 'date', 'dayjs', 'luxon', 'moment']) {
      for (const specifier of imports) {
        expect(specifier.toLowerCase()).not.toContain(banned);
      }
    }
    // Check code lines only; comments may mention Date.
    const code = DELETION_SOURCE.split('\n')
      .filter((line) => !/^\s*(\/\/|\*|\/\*\*)/.test(line))
      .join('\n');
    for (const banned of [/\bnew Date\b/, /\bperformance\b/, /\bprocess\b/, /\bDate\.now\b/]) {
      expect(code).not.toMatch(banned);
    }
  });
});
