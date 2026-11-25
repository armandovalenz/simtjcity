// Properties 39 and 40 (Requirement 26): the displayed progress never goes back and reaches 1 only when
// every step is finished; the flavour order is a seeded permutation.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  LOADING_PROGRESS_CAP,
  advanceProgress,
  allStepsFinished,
  flavourIndexAt,
  flavourOrder,
  isGateOpen,
  megabytes,
  type LoadStep,
  type LoadStepId,
} from './loading-progress.js';

const IDS: readonly LoadStepId[] = ['replay', 'vehicles', 'people'];

type Action =
  | { kind: 'bytes'; step: number; delta: number }
  | { kind: 'total'; step: number; extra: number }
  | { kind: 'active'; step: number }
  | { kind: 'finish'; step: number; failed: boolean };

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  fc.record({
    kind: fc.constant('bytes' as const),
    step: fc.nat(2),
    delta: fc.integer({ min: 0, max: 2_000_000 }),
  }),
  fc.record({
    kind: fc.constant('total' as const),
    step: fc.nat(2),
    extra: fc.integer({ min: 0, max: 3_000_000 }),
  }),
  fc.record({ kind: fc.constant('active' as const), step: fc.nat(2) }),
  fc.record({ kind: fc.constant('finish' as const), step: fc.nat(2), failed: fc.boolean() }),
);

/** Steps only move forward: statuses advance, bytes grow, a total is learned once. */
function apply(steps: LoadStep[], a: Action): void {
  const s = steps[a.step % steps.length];
  if (s === undefined || s.status === 'done' || s.status === 'failed') return;
  if (a.kind === 'bytes') {
    s.status = 'active';
    s.loadedBytes += a.delta;
  } else if (a.kind === 'total') {
    if (s.totalBytes === null) s.totalBytes = s.loadedBytes + a.extra;
  } else if (a.kind === 'active') {
    s.status = 'active';
  } else {
    s.status = a.failed ? 'failed' : 'done';
  }
}

describe('Loading_Overlay progress', () => {
  // Validates: Requirements 26.4, 26.5
  it('Property 39: displayed progress never decreases and is 1 exactly when every step is done or failed', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 3 }),
        fc.array(fc.option(fc.integer({ min: 1, max: 5_000_000 }), { nil: null }), {
          minLength: 3,
          maxLength: 3,
        }),
        fc.array(actionArb, { maxLength: 60 }),
        (count, totals, actions) => {
          const steps: LoadStep[] = IDS.slice(0, count).map((id, i) => ({
            id,
            status: 'pending',
            loadedBytes: 0,
            totalBytes: totals[i] ?? null,
          }));
          let shown = advanceProgress(0, steps);
          expect(shown.fraction).toBeLessThan(1);
          for (const action of actions) {
            apply(steps, action);
            const next = advanceProgress(shown.fraction, steps);
            expect(next.fraction).toBeGreaterThanOrEqual(shown.fraction);
            expect(next.fraction).toBeGreaterThanOrEqual(0);
            expect(next.fraction).toBeLessThanOrEqual(1);
            expect(next.fraction === 1).toBe(allStepsFinished(steps));
            if (!allStepsFinished(steps)) {
              expect(next.fraction).toBeLessThanOrEqual(LOADING_PROGRESS_CAP);
            }
            expect(isGateOpen(steps, false)).toBe(allStepsFinished(steps));
            shown = next;
          }
        },
      ),
    );
  });

  // Validates: Requirements 26.10
  it('Property 40: the flavour order is a permutation, equal for equal seeds, and cycles', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), fc.integer({ min: 1, max: 40 }), (seed, count) => {
        const order = flavourOrder(seed, count);
        expect([...order].sort((a, b) => a - b)).toEqual(
          Array.from({ length: count }, (_, i) => i),
        );
        expect(flavourOrder(seed, count)).toEqual(order);
        for (let tick = 0; tick < count * 2; tick += 1) {
          const index = flavourIndexAt(order, tick);
          expect(index).toBeGreaterThanOrEqual(0);
          expect(index).toBeLessThan(count);
          expect(index).toBe(flavourIndexAt(order, tick + count));
        }
      }),
    );
  });
});

describe('Loading_Overlay progress examples', () => {
  const step = (over: Partial<LoadStep> & Pick<LoadStep, 'id'>): LoadStep => ({
    status: 'pending',
    loadedBytes: 0,
    totalBytes: null,
    ...over,
  });

  it('weights steps by bytes and holds below 1 until every step is finished', () => {
    const steps = [
      step({ id: 'replay', status: 'done', loadedBytes: 100, totalBytes: 100 }),
      step({ id: 'vehicles', status: 'active', loadedBytes: 300, totalBytes: 300 }),
    ];
    const p = advanceProgress(0, steps);
    expect(p.determinate).toBe(true);
    expect(p.fraction).toBe(LOADING_PROGRESS_CAP);
  });

  it('is indeterminate while an unfinished step has no total, and keeps the last value', () => {
    const steps = [
      step({ id: 'replay', status: 'active', loadedBytes: 5, totalBytes: null }),
      step({ id: 'vehicles', status: 'pending', totalBytes: 1000 }),
    ];
    expect(advanceProgress(0.25, steps)).toEqual({ fraction: 0.25, determinate: false });
  });

  it('finishing a failed step counts as finished', () => {
    const steps = [step({ id: 'vehicles', status: 'failed', loadedBytes: 10, totalBytes: 1000 })];
    expect(advanceProgress(0.2, steps)).toEqual({ fraction: 1, determinate: true });
  });

  it('never shows more than the total for a step that reports extra bytes', () => {
    const steps = [step({ id: 'vehicles', status: 'active', loadedBytes: 9999, totalBytes: 1000 })];
    expect(advanceProgress(0, steps).fraction).toBe(LOADING_PROGRESS_CAP);
  });

  it('formats megabytes with one decimal', () => {
    expect(megabytes(1_250_000)).toBe('1.3');
    expect(megabytes(0)).toBe('0.0');
    expect(megabytes(Number.NaN)).toBe('0.0');
  });

  it('the gate opens on "Show now" even with unfinished steps', () => {
    const steps = [step({ id: 'vehicles', status: 'active', totalBytes: 10 })];
    expect(isGateOpen(steps, false)).toBe(false);
    expect(isGateOpen(steps, true)).toBe(true);
  });

  it('differs across run ids but is stable for one', () => {
    expect(flavourOrder('run-001', 14)).toEqual(flavourOrder('run-001', 14));
    expect(flavourOrder('run-001', 14)).not.toEqual(flavourOrder('run-002', 14));
    expect(flavourOrder('x', 0)).toEqual([]);
  });
});
