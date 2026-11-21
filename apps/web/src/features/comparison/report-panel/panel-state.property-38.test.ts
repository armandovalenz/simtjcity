// @vitest-environment node
import { parseContract, type EvaluationRequestView } from '@simtj/contracts';
import { evaluationRequestViewArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { anyComparisonResult } from '../testing/arbitraries';
import { LOCALES, translatorFor } from '../testing/i18n';
import { deriveReportPanelState, type PanelInput } from './panel-state';

const anyView: fc.Arbitrary<EvaluationRequestView> = evaluationRequestViewArbitrary
  .map((v) => parseContract('EvaluationRequestView', v))
  .filter((r): r is Extract<typeof r, { ok: true }> => r.ok)
  .map((r) => r.value);

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 38: Panel state follows the displayed request status
  it('Property 38: Panel state follows the displayed request status (Validates: Requirements 17.1, 17.10, 17.11)', () => {
    fc.assert(
      fc.property(
        anyComparisonResult,
        anyView,
        fc.constantFrom(...LOCALES),
        (comparison, view, locale) => {
          const before = structuredClone(comparison);
          const frozen = deepFreeze(comparison);
          const input: PanelInput = {
            canRequest: true,
            comparison: frozen,
            summaries: [
              {
                requestId: view.requestId,
                reportId: 'rep-001',
                goal: null,
                locale: 'en-US',
                createdAt: '2026-10-30T20:00:00Z',
              },
            ],
            selectedRequestId: null,
            current: view,
            lastRequestError: null,
          };
          const t = translatorFor(locale);
          const state = deriveReportPanelState(input, locale, t);
          switch (view.status) {
            case 'QUEUED':
            case 'RUNNING':
              expect(state.body).toEqual({ kind: 'inProgress' });
              break;
            case 'FAILED':
              expect(state.body).toEqual({
                kind: 'failed',
                message: view.failure?.message,
                correlationId: view.failure?.correlationId,
              });
              break;
            case 'INSUFFICIENT_DATA':
              expect(state.body).toEqual({
                kind: 'insufficientData',
                message: view.message,
                correlationId: view.correlationId,
              });
              break;
            case 'SUCCEEDED':
              expect(state.body.kind).toBe('report');
              break;
          }
          // The derivation is pure: the same input gives the same state, whether the table or the
          // "Not compared" region sits beside the panel (`tableVisible` is not an input), and the
          // comparison is deep-equal afterwards.
          expect(deriveReportPanelState(input, locale, t)).toEqual(state);
          expect(frozen).toEqual(before);
        },
      ),
    );
  });
});
