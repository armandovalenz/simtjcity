// Run fingerprint unit tests, TypeScript side (Requirements 21.5; task 13.3).
// Property 25 (fingerprint sensitivity) is the sibling property test; this file
// pins the fixed known-value examples and one invalid-input rejection.
//
// - Every case in `fixtures/fingerprint/known-values.json` recomputes to its
//   committed `sha256:<64 hex>` value, so a change to the field set, the JCS
//   serialization or the digest fails here. The same file is read by the Python
//   twin, so TS and Python must agree (21.2, 21.3, 21.5).
// - Invalid input throws `ContractValidationError` before hashing, and the
//   message never echoes the rejected value.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { ContractValidationError } from '../errors/adapter.js';
import {
  computeRunFingerprint,
  type RunFingerprintInputs,
} from './fingerprint.js';

interface KnownCase {
  readonly inputs: RunFingerprintInputs;
  readonly expected: string;
}

const known = JSON.parse(
  readFileSync(new URL('../../fixtures/fingerprint/known-values.json', import.meta.url), 'utf8'),
) as { cases: KnownCase[] };

/** A well-formed baseline, used as the starting point for the rejection cases. */
const VALID: RunFingerprintInputs = {
  networkRevisionId: 'net-zona-rio-01',
  scenarioVersionId: 'v000001',
  interventionsChecksum: `sha256:${'0'.repeat(64)}`,
  demandRevisionId: 'demand-base-01',
  sumoVersion: '1.20.0',
  seed: 0,
  durationSeconds: 60,
  sumoConfigChecksum: `sha256:${'1'.repeat(64)}`,
};

describe('Feature: data-contracts, run fingerprint unit tests (21.5)', () => {
  it('has at least 3 committed known-value cases', () => {
    expect(known.cases.length).toBeGreaterThanOrEqual(3);
  });

  it.each(known.cases)(
    'recomputes the committed fingerprint for case %#',
    ({ inputs, expected }) => {
      const result = computeRunFingerprint(inputs);
      expect(result).toBe(expected);
      expect(result).toMatch(/^sha256:[0-9a-f]{64}$/);
    },
  );

  it('is deterministic for equal inputs (21.2)', () => {
    expect(computeRunFingerprint(VALID)).toBe(computeRunFingerprint({ ...VALID }));
  });

  it('throws ContractValidationError on invalid input without echoing the value', () => {
    const bad = { ...VALID, networkRevisionId: 'bogus-id' };
    expect(() => computeRunFingerprint(bad)).toThrow(ContractValidationError);
    try {
      computeRunFingerprint(bad);
      expect.unreachable('expected ContractValidationError');
    } catch (error) {
      expect(error).toBeInstanceOf(ContractValidationError);
      expect((error as ContractValidationError).message).not.toContain('bogus-id');
    }
  });

  it('rejects an extra field before hashing (strict 8-field shape)', () => {
    const extra = { ...VALID, surprise: true } as unknown as RunFingerprintInputs;
    expect(() => computeRunFingerprint(extra)).toThrow(ContractValidationError);
  });
});
