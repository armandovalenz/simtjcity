import { MAX_COMPARISON_RUNS, RUN_STATUSES, type Run } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_SELECTION,
  canSubmit,
  defaultBaseline,
  selectionReducer,
  type Selection,
  type SelectionAction,
} from './selection';

// A small pool of run IDs so that actions refer to runs that were loaded, and statuses vary.
const POOL = Array.from({ length: 8 }, (_v, i) => `run-pool${String(i)}`);

// The reducer reads only runId, status, scenarioVersionId and createdAt of a Run.
const runs: fc.Arbitrary<Run[]> = fc
  .array(
    fc.record({
      runId: fc.constantFrom(...POOL),
      status: fc.constantFrom(...RUN_STATUSES),
      scenarioVersionId: fc.constantFrom('v000001', 'v000002', 'v000003'),
      minute: fc.integer({ min: 0, max: 40 }),
    }),
    { maxLength: 8 },
  )
  .map((specs) =>
    specs.map(
      (s) =>
        ({
          runId: s.runId,
          status: s.status,
          scenarioVersionId: s.scenarioVersionId,
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, s.minute)).toISOString(),
        }) as Run,
    ),
  );

const actions: fc.Arbitrary<SelectionAction> = fc.oneof(
  fc.record({ type: fc.constant('runsLoaded' as const), runs }),
  fc.record({ type: fc.constant('baseline' as const), runId: fc.constantFrom(...POOL) }),
  fc.record({ type: fc.constant('toggleCandidate' as const), runId: fc.constantFrom(...POOL) }),
  fc.record({ type: fc.constant('scenario' as const), scenarioId: fc.constant('scn-one') }),
);

function invariant(s: Selection, statusOf: Map<string, string>): void {
  if (s.baselineRunId !== null) {
    expect(s.eligible).toContain(s.baselineRunId);
    expect(s.candidateRunIds).not.toContain(s.baselineRunId);
  }
  for (const id of s.candidateRunIds) expect(s.eligible).toContain(id);
  for (const id of s.eligible) expect(statusOf.get(id)).toBe('SUCCEEDED');
  expect(s.candidateRunIds.length).toBeLessThanOrEqual(MAX_COMPARISON_RUNS);
  expect(new Set(s.candidateRunIds).size).toBe(s.candidateRunIds.length);
  expect(canSubmit(s)).toBe(
    s.baselineRunId !== null &&
      s.candidateRunIds.length >= 1 &&
      s.candidateRunIds.length <= MAX_COMPARISON_RUNS,
  );
}

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 28: Run selection stays valid
  it('Property 28: Run selection stays valid (Validates: Requirements 9.1, 9.2)', () => {
    fc.assert(
      fc.property(fc.array(actions, { maxLength: 30 }), (sequence) => {
        let s: Selection = EMPTY_SELECTION;
        const statusOf = new Map<string, string>();
        for (const a of sequence) {
          if (a.type === 'scenario') statusOf.clear();
          if (a.type === 'runsLoaded') for (const r of a.runs) statusOf.set(r.runId, r.status);
          s = selectionReducer(s, a);
          invariant(s, statusOf);
        }
      }),
    );
  });

  it('defaultBaseline is the newest SUCCEEDED run of v000001, or null (Validates: Requirements 9.1)', () => {
    fc.assert(
      fc.property(runs, (list) => {
        const oracle = list
          .filter((r) => r.status === 'SUCCEEDED' && r.scenarioVersionId === 'v000001')
          .sort(
            (a, b) =>
              Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.runId < b.runId ? 1 : -1),
          )[0];
        expect(defaultBaseline(list)).toBe(oracle?.runId ?? null);
      }),
    );
  });

  it('example: five candidates are refused and the baseline cannot become a candidate', () => {
    const loaded = selectionReducer(EMPTY_SELECTION, {
      type: 'runsLoaded',
      runs: POOL.map(
        (id, i) =>
          ({
            runId: id,
            status: 'SUCCEEDED',
            scenarioVersionId: i === 0 ? 'v000001' : 'v000002',
            createdAt: '2026-01-01T00:00:00.000Z',
          }) as Run,
      ),
    });
    expect(loaded.baselineRunId).toBe('run-pool0');
    let s = loaded;
    for (const id of POOL.slice(1)) s = selectionReducer(s, { type: 'toggleCandidate', runId: id });
    expect(s.candidateRunIds).toHaveLength(MAX_COMPARISON_RUNS);
    expect(selectionReducer(s, { type: 'toggleCandidate', runId: 'run-pool0' })).toBe(s);
  });
});
