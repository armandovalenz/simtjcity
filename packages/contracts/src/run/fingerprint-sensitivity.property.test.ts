// Property 25 (design "Correctness Properties"; Requirement 21.4):
// `computeRunFingerprint` changes when any one input field changes. For a valid
// `RunFingerprintInputs` and any one of its 8 fields, replacing that field with
// a *different* valid value of the same field gives a different fingerprint
// (the metamorphic property of 21.4). The generator picks one of the 8 fields,
// draws a base `RunFingerprintInputs` and a replacement value for that field
// that is guaranteed distinct from the base's, so exactly one field differs
// between the two inputs and the difference is real. It asserts the two
// fingerprints differ, and that an unchanged copy keeps the same fingerprint, so
// the changed field is what moved the value.
//
// Validates: Requirements 21.4

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  demandRevisionIdArbitrary,
  networkRevisionIdArbitrary,
  sha256ChecksumArbitrary,
  sumoVersionArbitrary,
  versionIdArbitrary,
} from '../testing/arbitraries.js';
import { computeRunFingerprint, type RunFingerprintInputs } from './fingerprint.js';

// seed / duration arbitraries are not exported from the shared module, so the
// test composes them inline from the `Run` bounds (MAX_SEED, MIN/MAX run
// duration) — the same integer ranges the strict schema accepts.
const seedArbitrary: fc.Arbitrary<number> = fc.integer({ min: 0, max: 2_147_483_647 });
const durationSecondsArbitrary: fc.Arbitrary<number> = fc.integer({ min: 60, max: 7_200 });

// The eight field arbitraries of `RunFingerprintInputsSchema`, keyed by field
// name. Each produces a valid value for that single field.
const fieldArbitraries = {
  networkRevisionId: networkRevisionIdArbitrary,
  scenarioVersionId: versionIdArbitrary,
  interventionsChecksum: sha256ChecksumArbitrary,
  demandRevisionId: demandRevisionIdArbitrary,
  sumoVersion: sumoVersionArbitrary,
  seed: seedArbitrary,
  durationSeconds: durationSecondsArbitrary,
  sumoConfigChecksum: sha256ChecksumArbitrary,
} as const satisfies { [K in keyof RunFingerprintInputs]: fc.Arbitrary<RunFingerprintInputs[K]> };

type FieldName = keyof RunFingerprintInputs;

const FIELD_NAMES = Object.keys(fieldArbitraries) as FieldName[];

const baseArbitrary: fc.Arbitrary<RunFingerprintInputs> = fc.record(fieldArbitraries);

// A base input, one chosen field, and a replacement for that field that is
// guaranteed different from the base's value. The `.filter` only ever discards a
// collision with a single value, and every field space (IDs, checksums,
// versions, the 31-bit seed and the 60..7200 duration) is large enough that a
// distinct value is drawn at once, so no meaningful filtering happens.
const mutationArbitrary = fc
  .constantFrom(...FIELD_NAMES)
  .chain((field) =>
    baseArbitrary.chain((base) =>
      (fieldArbitraries[field] as fc.Arbitrary<RunFingerprintInputs[FieldName]>)
        .filter((candidate) => candidate !== base[field])
        .map((replacement) => ({ field, base, replacement })),
    ),
  );

describe('Feature: data-contracts', () => {
  it('Property 25: Fingerprint changes when any input changes (Validates: Requirements 21.4)', () => {
    fc.assert(
      fc.property(mutationArbitrary, ({ field, base, replacement }) => {
        // An unchanged copy fingerprints identically: the change is the cause.
        expect(computeRunFingerprint({ ...base })).toBe(computeRunFingerprint(base));

        const mutated: RunFingerprintInputs = { ...base, [field]: replacement };
        expect(mutated[field]).not.toBe(base[field]);
        expect(computeRunFingerprint(mutated)).not.toBe(computeRunFingerprint(base));
      }),
    );
  });
});
