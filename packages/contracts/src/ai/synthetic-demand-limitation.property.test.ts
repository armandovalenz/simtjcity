// Property 41 (design "Correctness Properties"; RF-13, Requirement 15.4): an
// otherwise valid `EvaluationReport` is accepted exactly when at least one
// `limitations` entry starts with `SYNTHETIC_DEMAND_LIMITATION`. The entry may
// continue with locale or context text (15.4 as amended), so a prefix match —
// not an exact match — is what RF-13 requires. An entry that merely contains the
// constant somewhere other than the start does not satisfy the rule.
//
// The base document is a comparable=false report with no findings (from the
// committed `incomparable-no-findings` fixture), so RF-06 and the finding
// couplings of RF-13 never fire and acceptance turns only on the prefix rule
// under test. Every generated entry is a well-formed, non-empty string within
// `MAX_TEXT_ITEM_LENGTH`, so the base shape of `limitations` always holds and no
// length or type defect competes with the refinement. Acceptance is compared
// against a reference predicate written straight from the design statement, and
// a rejection must name `/limitations`.
//
// Validates: Requirements 15.4

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseContract } from '../validate.js';
import { SYNTHETIC_DEMAND_LIMITATION } from '../constants/labels.js';
import { MAX_LIMITATIONS, MAX_TEXT_ITEM_LENGTH } from '../constants/bounds.js';

/** A comparable=false, findings-empty `EvaluationReport`; only `limitations` varies. */
function baseReport(limitations: readonly string[]): Record<string, unknown> {
  return {
    schemaVersion: '1.0.0',
    reportId: 'rep-zonario02',
    projectId: 'prj-tijuana',
    comparisonId: 'cmp-zonario02',
    comparisonKind: 'DEMAND',
    baselineRunId: 'run-baseline0',
    comparisonRunIds: ['run-cand0', 'run-cand1'],
    comparable: false,
    findings: [],
    numericDeltasSource: 'computed-tool',
    narrative: 'The runs are not comparable, so no metric differences are reported.',
    limitations: [...limitations],
    correlationId: '22222222-3333-4444-5555-666666666666',
    createdAt: '2026-01-02T03:04:05.000Z',
  };
}

// A short suffix that can follow the constant, kept well within the item bound.
// It stays non-empty for the "constant + suffix" shape and is bounded so the
// full entry never exceeds MAX_TEXT_ITEM_LENGTH.
const SUFFIX_MAX = Math.max(0, MAX_TEXT_ITEM_LENGTH - SYNTHETIC_DEMAND_LIMITATION.length);
const suffixArbitrary = fc.string({ maxLength: Math.min(32, SUFFIX_MAX) });

// A "noise" entry that must never equal, nor start with, the constant. Capped so
// that prepending a single character keeps the entry within the item bound.
const noiseArbitrary = fc
  .string({ minLength: 1, maxLength: 32 })
  .filter((s) => !s.startsWith(SYNTHETIC_DEMAND_LIMITATION));

/**
 * One `limitations` entry of one of four shapes:
 *  - `exact`:   the constant alone (starts with the constant),
 *  - `prefix`:  the constant followed by a suffix (starts with the constant),
 *  - `middle`:  the constant embedded after a non-empty prefix (does NOT start
 *               with it, so it must not satisfy the rule),
 *  - `noise`:   an unrelated string that does not start with the constant.
 * Every shape yields a non-empty, well-formed string within MAX_TEXT_ITEM_LENGTH.
 */
const entryArbitrary: fc.Arbitrary<string> = fc.oneof(
  fc.constant(SYNTHETIC_DEMAND_LIMITATION),
  suffixArbitrary.map((suffix) => `${SYNTHETIC_DEMAND_LIMITATION}${suffix}`),
  fc
    .tuple(
      fc.string({ minLength: 1, maxLength: 16 }).filter((p) => !p.startsWith(' ')),
      suffixArbitrary,
    )
    .map(([pre, post]) => `pre:${pre} ${SYNTHETIC_DEMAND_LIMITATION}${post}`),
  noiseArbitrary,
);

describe('Feature: data-contracts', () => {
  it('Property 41: The synthetic-demand limitation is matched by prefix (Validates: Requirements 15.4)', () => {
    fc.assert(
      fc.property(
        fc.array(entryArbitrary, { minLength: 1, maxLength: MAX_LIMITATIONS }),
        (limitations) => {
          // Keep every entry inside the item bound by code points so the base
          // shape of `limitations` never fails and only RF-13 decides.
          const bounded = limitations.map((entry) =>
            Array.from(entry).length <= MAX_TEXT_ITEM_LENGTH
              ? entry
              : Array.from(entry).slice(0, MAX_TEXT_ITEM_LENGTH).join(''),
          );

          const result = parseContract('EvaluationReport', baseReport(bounded));

          // Reference predicate from the design statement of Property 41:
          // accept iff at least one entry starts with the constant.
          const expected = bounded.some((entry) =>
            entry.startsWith(SYNTHETIC_DEMAND_LIMITATION),
          );
          expect(result.ok).toBe(expected);

          if (!result.ok) {
            expect(result.issues.code).toBe('VALIDATION_ERROR');
            const paths = result.issues.fieldErrors.map((fe) => fe.path);
            expect(paths).toContain('/limitations');
          }
        },
      ),
    );
  });
});
