// Feature: 2d-editor, Property 14: One injected defect is reported with its code and IDs
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ISSUE_CODES } from '../issue-codes.js';
import { validatePatchSet } from './index.js';
import { arbDefectivePatchSetFor, arbNetworkContext } from '../testing/index.js';

const STEP_5_TO_8 = new Set([
  'SIGNAL_CYCLE_OUT_OF_RANGE',
  'SIGNAL_CYCLE_STILL_OUT_OF_RANGE',
  'TOPOLOGY_DEAD_END',
  'TRANSIT_ROUTE_UNROUTABLE',
  'TRIPS_MAY_REROUTE',
]);

describe('Feature: 2d-editor', () => {
  it('Property 14: One injected defect is reported with its code and IDs (Validates: Requirements 3.4, 4.4, 10.1, 10.2, 10.3, 10.10, 10.11, 10.12)', () => {
    fc.assert(
      fc.property(
        arbNetworkContext().chain((ctx) =>
          fc
            .constantFrom(...ISSUE_CODES)
            .chain((code) => arbDefectivePatchSetFor(ctx, code))
            .map((defect) => ({ ctx, defect })),
        ),
        ({ ctx, defect }) => {
          fc.pre(defect !== null);
          const result = validatePatchSet(defect.patchSet, ctx);
          expect(result.valid, defect.kind).toBe(false);
          const found = result.issues.filter(
            (issue) =>
              issue.code === defect.expected.code &&
              issue.opId === defect.expected.opId &&
              JSON.stringify(issue.affectedIds) === JSON.stringify(defect.expected.affectedIds) &&
              JSON.stringify(issue.relatedOpIds) === JSON.stringify(defect.expected.relatedOpIds),
          );
          expect(found, `${defect.kind}: ${JSON.stringify(result.issues)}`).toHaveLength(1);
          expect(found[0]?.severity).toBe('ERROR');
          if (defect.expected.code === 'CONFLICTING_OPERATIONS') {
            expect(result.issues.filter((i) => i.code === 'CONFLICTING_OPERATIONS')).toHaveLength(
              1,
            );
          }
          // Steps 5 to 8 do not run after a schema, reference or target issue (10.12).
          if (!STEP_5_TO_8.has(defect.expected.code)) {
            expect(result.issues.some((i) => STEP_5_TO_8.has(i.code))).toBe(false);
          }
        },
      ),
    );
  });
});
