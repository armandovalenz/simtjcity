// Property 17 (design "Correctness Properties"; Requirements 6.3, 6.8, 6.10,
// 24.28, 26.5): `retryable` always equals the error code table. For any
// `ErrorCode` and boolean `b`, an otherwise valid `ErrorEnvelope`,
// `DemandBuild.failure` or `ProjectDeletionRecord.failure` carrying that code
// and `retryable: b` is accepted exactly when `b === ERROR_CODE_TABLE[code].retryable`.
//
// RF-15 is the single refinement under test: it is wired into all three
// contracts (`ErrorEnvelope` at `/retryable`, `DemandBuild.failure` at
// `/failure/retryable`, `ProjectDeletionRecord.failure` at `/failure/retryable`).
// For each contract the generator draws a code from the full `ERROR_CODES` enum
// — including the codes added on 2026-10-31 and the two project deletion codes
// of 6.9 — and an independent `retryable` boolean, then embeds it in a base
// document whose every other field is valid, so acceptance turns only on RF-15.
// The reference oracle reads `ERROR_CODE_TABLE`, which is contract data, not
// validation logic; it does not call `refineRetryable` or any adapter.
//
// Validates: Requirements 6.3, 6.8, 6.10, 24.28, 26.5

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ERROR_CODES, ERROR_CODE_TABLE, type ErrorCode } from './codes.js';
import { parseContract } from '../validate.js';

const UUID_A = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';
const UUID_B = '1c7f2d4f-7b5f-4e3c-8a2b-3d4e5f6a7b8c';

/**
 * Builds an otherwise-valid document for each contract, with only `code` and
 * `retryable` varying. Each base document is accepted when `retryable` matches
 * the table and rejected only because of the RF-15 mismatch, so the property
 * isolates RF-15 for that contract.
 */
const CASES: ReadonlyArray<{
  readonly contract: 'ErrorEnvelope' | 'DemandBuild' | 'ProjectDeletionRecord';
  readonly label: string;
  readonly build: (code: ErrorCode, retryable: boolean) => Record<string, unknown>;
}> = [
  {
    contract: 'ErrorEnvelope',
    label: 'ErrorEnvelope',
    build: (code, retryable) => ({
      code,
      message: 'An error occurred.',
      correlationId: UUID_A,
      retryable,
    }),
  },
  {
    contract: 'DemandBuild',
    label: 'DemandBuild.failure',
    build: (code, retryable) => ({
      schemaVersion: '1.0.0',
      demandBuildId: 'dbuild-0002',
      projectId: 'prj-zona-rio',
      zoneSetRevisionId: 'zones-0001',
      networkRevisionId: 'net-0001',
      inputsS3Key: 'projects/prj-zona-rio/demand-builds/dbuild-0002/inputs.json',
      status: 'FAILED',
      synthetic: true,
      dataLabel: 'SYNTHETIC_DEMAND',
      createdBy: UUID_A,
      correlationId: UUID_B,
      createdAt: '2026-01-02T03:04:05.000Z',
      failure: {
        code,
        message: 'The build failed.',
        retryable,
      },
    }),
  },
  {
    contract: 'ProjectDeletionRecord',
    label: 'ProjectDeletionRecord.failure',
    build: (code, retryable) => ({
      schemaVersion: '1.0.0',
      projectId: 'prj-zona-rio',
      status: 'FAILED',
      requestedBy: UUID_A,
      startedAt: '2026-03-15T10:00:00.000Z',
      correlationId: UUID_B,
      finishedAt: '2026-03-15T10:05:12.000Z',
      failure: {
        code,
        retryable,
      },
    }),
  },
];

describe('Feature: data-contracts', () => {
  it('Property 17: `retryable` always equals the error code table (Validates: Requirements 6.3, 6.8, 6.10, 24.28, 26.5)', () => {
    for (const testCase of CASES) {
      fc.assert(
        fc.property(fc.constantFrom(...ERROR_CODES), fc.boolean(), (code, retryable) => {
          const expected = retryable === ERROR_CODE_TABLE[code].retryable;
          const doc = testCase.build(code, retryable);
          expect(parseContract(testCase.contract, doc).ok).toBe(expected);
        }),
      );
    }
  });
});
