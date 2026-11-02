// Property 55 (design "Correctness Properties"; Requirements 26.20, 27.7):
// Deletion records and report lists round-trip (TypeScript).
//
// For any valid `ProjectDeletionRecord` of any `status`, and any valid
// `EvaluationReportList` with 0 to MAX_EVALUATION_REPORTS_PAGE items (with
// `goal` drawn as `null` or a Planning_Goal and both locales),
// `canonicalJson(parseContract(name, x).value)` equals `canonicalJson(x)`.
//
// Both arbitraries build only schema-valid, refinement-correct documents
// (`projectDeletionRecordArbitrary` obeys RF-33/RF-34/RF-15; the status drives
// which optional fields are present, so an absent field stays absent through the
// round-trip, and `evaluationReportListArbitrary` obeys RF-35 and draws `goal`
// as `null` or a Planning_Goal and both locales). Each generated document is
// therefore the input `x`; the property asserts that parsing it and serializing
// the parsed value with JCS reproduces the canonical bytes of `x`, i.e. no key
// is added, dropped, reordered or renumbered by validation (1.6, 17.5).
//
// Validates: Requirements 26.20, 27.7

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../canonical-json.js';
import type { ContractName } from '../registry.js';
import {
  evaluationReportListArbitrary,
  projectDeletionRecordArbitrary,
} from '../testing/arbitraries.js';
import { parseContract } from '../validate.js';

/** A valid document of some registered Contract, paired with its Contract name. */
const documentAndName: fc.Arbitrary<{ name: ContractName; x: unknown }> = fc.oneof(
  projectDeletionRecordArbitrary.map((x) => ({ name: 'ProjectDeletionRecord' as const, x })),
  evaluationReportListArbitrary.map((x) => ({ name: 'EvaluationReportList' as const, x })),
);

describe('Feature: data-contracts', () => {
  it('Property 55: Deletion records and report lists round-trip (Validates: Requirements 26.20, 27.7)', () => {
    fc.assert(
      fc.property(documentAndName, ({ name, x }) => {
        const result = parseContract(name, x);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(canonicalJson(result.value)).toBe(canonicalJson(x));
      }),
    );
  });
});
