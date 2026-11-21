// @vitest-environment node
import { parseContract } from '@simtj/contracts';
import {
  comparisonIdArbitrary,
  planningGoalArbitrary,
  planningLocaleArbitrary,
} from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildEvaluationRequest, createActivation } from './request-body';

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 41: Evaluation request bodies hold only the chosen fields
  it('Property 41: Evaluation request bodies hold only the chosen fields (Validates: Requirements 17.13)', () => {
    fc.assert(
      fc.property(
        comparisonIdArbitrary,
        planningLocaleArbitrary,
        fc.option(planningGoalArbitrary, { nil: null }),
        (comparisonId, locale, goal) => {
          const body = buildEvaluationRequest({ comparisonId, locale, goal });
          expect(parseContract('CreateEvaluationRequest', body).ok).toBe(true);
          expect(Object.keys(body).sort()).toEqual(
            goal === null ? ['comparisonId', 'locale'] : ['comparisonId', 'goal', 'locale'],
          );
          expect(body.comparisonId).toBe(comparisonId);
          expect(body.locale).toBe(locale);
          if (goal !== null) expect(body.goal).toBe(goal);
        },
      ),
    );
    // Each activation draws one key of 16 to 128 characters; its retries reuse it; different
    // activations use different keys.
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.uuid(), { minLength: 1, maxLength: 8 }),
        fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 8, maxLength: 8 }),
        (keys, retries) => {
          let drawn = 0;
          const seen = new Set<string>();
          keys.forEach((_k, i) => {
            const activation = createActivation(() => keys[drawn++] ?? '');
            expect(activation.idempotencyKey.length).toBeGreaterThanOrEqual(16);
            expect(activation.idempotencyKey.length).toBeLessThanOrEqual(128);
            for (let r = 0; r < (retries[i] ?? 0); r += 1) {
              expect(activation.idempotencyKey).toBe(keys[i]);
            }
            expect(seen.has(activation.idempotencyKey)).toBe(false);
            seen.add(activation.idempotencyKey);
          });
          expect(drawn).toBe(keys.length);
        },
      ),
    );
  });
});
