// Feature: scenario-comparison, Property 16: Run item checks hide foreign runs and name visible problems
import type { Run } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { comparisonInputArbitrary } from '../testing/arbitraries.js';
import { checkRunItems } from './run-items.js';

type Kind = 'ok' | 'missing' | 'hidden' | 'foreign' | 'notDone';
const kindArb = fc.constantFrom<Kind>('ok', 'missing', 'hidden', 'foreign', 'notDone');

describe('Property 16: Run item checks hide foreign runs and name visible problems', () => {
  it('Validates: Requirements 1.7, 1.8, 2.1', () => {
    fc.assert(
      fc.property(
        comparisonInputArbitrary({ maxCandidates: 4 }),
        fc.array(kindArb, { minLength: 5, maxLength: 5 }),
        (input, kinds) => {
          const all = [input.baseline.run, ...input.candidates.map((c) => c.run)];
          const projectId = input.baseline.run.projectId;
          const visible = new Set([projectId, 'prj-visibleother000000000000000']);
          const items = new Map<string, Run | null>();
          const requested = all.map((r, i) => ({
            path: i === 0 ? '/baselineRunId' : `/comparisonRunIds/${String(i - 1)}`,
            runId: r.runId,
          }));
          const state = all.map((r, i) => ({ r, kind: kinds[i] ?? 'ok' }));
          for (const { r, kind } of state) {
            if (kind === 'missing') items.set(r.runId, null);
            else if (kind === 'hidden')
              items.set(r.runId, { ...r, projectId: 'prj-hiddenother0000000000000000' });
            else if (kind === 'foreign')
              items.set(r.runId, { ...r, projectId: 'prj-visibleother000000000000000' });
            else if (kind === 'notDone') items.set(r.runId, { ...r, status: 'FAILED' });
            else items.set(r.runId, r);
          }
          const out = checkRunItems({
            requestProjectId: projectId,
            requested,
            items,
            visibleProjectIds: visible,
          });
          const used = state.map((s) => s.kind);
          if (used.some((k) => k === 'missing' || k === 'hidden')) {
            expect(out).toEqual({ ok: false, code: 'NOT_FOUND' });
          } else if (used.includes('foreign')) {
            const expected = state.flatMap((s, i) =>
              s.kind === 'foreign' ? [requested[i]?.path] : [],
            );
            expect(
              !out.ok &&
                out.code === 'VALIDATION_ERROR' &&
                out.fieldErrors.map((e) => [e.path, e.code]),
            ).toEqual(expected.map((p) => [p, 'RUN_PROJECT_MISMATCH']));
          } else if (used.includes('notDone')) {
            const expected = state.flatMap((s, i) =>
              s.kind === 'notDone' ? [requested[i]?.path] : [],
            );
            expect(
              !out.ok &&
                out.code === 'VALIDATION_ERROR' &&
                out.fieldErrors.map((e) => [e.path, e.code, e.message]),
            ).toEqual(expected.map((p) => [p, 'RUN_NOT_SUCCEEDED', 'Run status is FAILED.']));
          } else {
            expect(out.ok && out.runs.baseline.runId).toBe(input.baseline.run.runId);
            expect(out.ok && out.runs.candidates.map((c) => c.runId)).toEqual(
              input.candidates.map((c) => c.run.runId).sort(),
            );
          }
        },
      ),
    );
  });
});
