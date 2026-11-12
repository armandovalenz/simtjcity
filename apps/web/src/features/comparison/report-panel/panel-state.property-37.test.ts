// @vitest-environment node
import { ERROR_CODE_TABLE, PLANNING_GOALS, ROLES, authorize, type Role } from '@simtj/contracts';
import {
  aiFailureEnvelopeArbitrary,
  evaluationReportListArbitrary,
} from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LOCALES, translatorFor } from '../testing/i18n';
import { deriveReportPanelState, type PanelError, type PanelInput } from './panel-state';

// The oracle is written from `docs/ACCESS_CONTROL.md`: evaluation.request is held by the Admin and
// the Scenario Admin only. It is checked against the contract's `authorize` as well.
const ORACLE_GRANTS: Readonly<Record<Role, boolean>> = {
  'simtj-admin': true,
  'simtj-scenario-admin': true,
  'simtj-scenario-runner': false,
  'simtj-player': false,
};

const forbidden = aiFailureEnvelopeArbitrary.map((e): PanelError => ({
  ...e,
  code: 'FORBIDDEN',
  retryable: ERROR_CODE_TABLE.FORBIDDEN.retryable,
}));
const other = aiFailureEnvelopeArbitrary
  .filter((e) => e.code !== 'FORBIDDEN')
  .map((e) => e as PanelError);
const lastError = fc.oneof(
  fc.constant<PanelError | null>(null),
  forbidden as fc.Arbitrary<PanelError | null>,
  other as fc.Arbitrary<PanelError | null>,
);

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 37: Report_Panel controls follow evaluation.request
  it('Property 37: Report_Panel controls follow evaluation.request (Validates: Requirements 17.12, 17.14, 17.15, 17.16, 17.17, 17.20)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<Role | null>(...ROLES, null),
        evaluationReportListArbitrary,
        lastError,
        fc.constantFrom(...LOCALES),
        (role, list, error, locale) => {
          const canRequest = authorize({
            role,
            permission: 'evaluation.request',
            isProjectMember: true,
            isRunCreator: false,
          }).allowed;
          expect(canRequest).toBe(role === null ? false : ORACLE_GRANTS[role]);
          const input: PanelInput = {
            canRequest,
            comparison: { comparisonId: 'cmp-001' },
            summaries: list.items,
            selectedRequestId: null,
            current: 'loading',
            lastRequestError: error,
          };
          const state = deriveReportPanelState(input, locale, translatorFor(locale));
          expect(state.controls.request).toBe(canRequest);
          if (canRequest) {
            expect(state.controls.localeDefault).toBe(locale);
            expect(state.controls.goalOptions).toEqual([null, ...PLANNING_GOALS]);
          } else {
            expect(state.controls.localeDefault).toBeNull();
            expect(state.controls.goalOptions).toEqual([]);
          }
          if (error !== null) {
            // A FORBIDDEN POST gives requestNotAllowed for every Role; another code is an error.
            expect(state.body.kind).toBe(
              error.code === 'FORBIDDEN' ? 'requestNotAllowed' : 'error',
            );
          } else if (list.items.length === 0) {
            expect(state.body.kind).toBe(canRequest ? 'empty' : 'requestNotAllowed');
          } else {
            // A non-empty list stays readable without the control.
            expect(state.body.kind).not.toBe('requestNotAllowed');
            expect(state.list).toHaveLength(list.items.length);
          }
        },
      ),
    );
  });
});
