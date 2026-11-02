// Property 52 (design "Correctness Properties"; Requirement 26.19): deletion
// record decisions match, Python-written (parity).
//
// For any case in `fixtures/parity/py/project-deletion-candidates.jsonl.gz` (200
// candidates written by the Property 50 Hypothesis strategy, each recorded with
// the Python `parse_contract('ProjectDeletionRecord', candidate)` decision as
// `{ candidate, accepted, code, paths }`), TS
// `parseContract('ProjectDeletionRecord', candidate)` returns the recorded
// `accepted` value, and on rejection the recorded top-level `code` and the same
// set of `fieldErrors[].path` values.
//
// This is the Python-written half of the deletion-decisions parity pair (its
// TS-written twin is Property 51, consumed in Python). It proves the Zod reader
// and its error adapter reach the same accept/reject decision, the same
// top-level code, and the same path set as the Pydantic model and the Python
// adapter for every candidate the Python strategy drew — including the
// single-defect and multi-defect rejections that DC-20 fixes to a stable path
// set regardless of check order.
//
// This is a parity property: its input set is the whole committed corpus, not a
// per-run fast-check sample, so it asserts over every recorded line directly and
// carries no numRuns or seed. The corpus is required to be non-empty, so a
// silently-missing or empty artifact cannot make the property vacuously pass.
//
// The artifact format matches `tools/parity.ts`: a gzipped JSON Lines file, one
// JSON object per line with keys sorted at every depth, LF-separated. Each line
// is `{ candidate, accepted, code, paths }`, where `accepted` is a boolean,
// `code` is `null` on acceptance and the top-level error code on rejection, and
// `paths` is the sorted unique set of `fieldErrors[].path` (empty on
// acceptance).
//
// Validates: Requirements 26.19

import { gunzipSync } from 'node:zlib';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTRACT_FIXTURES_DIR } from '../fixtures-path.js';
import { parseContract } from '../validate.js';

const ARTIFACT_PATH = join(
  CONTRACT_FIXTURES_DIR,
  'parity',
  'py',
  'project-deletion-candidates.jsonl.gz',
);

/** One recorded Python decision for a `ProjectDeletionRecord` candidate. */
interface DeletionDecisionRecord {
  /** The candidate document fed to `parse_contract`. */
  readonly candidate: unknown;
  /** Whether Python accepted the candidate. */
  readonly accepted: boolean;
  /** Top-level code: `null` when accepted, the error code when rejected. */
  readonly code: string | null;
  /** Sorted unique `fieldErrors[].path` set; empty when accepted. */
  readonly paths: readonly string[];
}

/** Read the committed Python-written decision corpus, one record per line. */
function readDecisionRecords(): DeletionDecisionRecord[] {
  if (!existsSync(ARTIFACT_PATH)) {
    throw new Error(`Python deletion-decisions parity artifact is missing: ${ARTIFACT_PATH}`);
  }
  const text = gunzipSync(readFileSync(ARTIFACT_PATH)).toString('utf8');
  return text
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as DeletionDecisionRecord);
}

const RECORDS = readDecisionRecords();

/** The sorted unique set of field-error paths TS reports for a rejection. */
function tsRejectionPaths(issuePaths: readonly string[]): string[] {
  return [...new Set(issuePaths)].sort();
}

describe('Feature: data-contracts', () => {
  it('Property 52: Deletion record decisions match, Python-written (parity) (Validates: Requirements 26.19)', () => {
    // A silently-missing or empty artifact must not make the property vacuously
    // pass: require the committed corpus to carry records.
    expect(RECORDS.length, 'python deletion-decisions corpus is empty').toBeGreaterThan(0);

    for (const [index, record] of RECORDS.entries()) {
      const where = `project-deletion-candidates[${String(index)}]`;
      const result = parseContract('ProjectDeletionRecord', record.candidate);

      // The accept/reject decision matches Python's recorded decision (26.19).
      expect(result.ok, `${where}: accept/reject decision`).toBe(record.accepted);

      if (result.ok) {
        // An accepted candidate carries no code and no paths on the Python side.
        expect(record.code, `${where}: accepted record code`).toBeNull();
        expect(record.paths, `${where}: accepted record paths`).toEqual([]);
        continue;
      }

      // On rejection, the top-level code and the path set match Python's record.
      expect(result.issues.code, `${where}: top-level code`).toBe(record.code);
      expect(
        tsRejectionPaths(result.issues.fieldErrors.map((fe) => fe.path)),
        `${where}: field-error path set`,
      ).toEqual([...record.paths]);
    }
  });
});
