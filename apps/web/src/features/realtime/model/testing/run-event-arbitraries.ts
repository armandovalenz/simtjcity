// Test generators for run events (SL-2). TEST USE ONLY: nothing here is imported by the module.
//
// A lifecycle generator computes `sequence = rank × 1,000,000 + counter` the way
// `simulation-lifecycle` does: `run.stage` at counter 0, one RUNNING counter shared by progress,
// warnings and telemetry, `run.completed` at rank 6 counter 1, and optionally a late progress
// event after a terminal one (counter 2 at rank 6, i.e. a sequence higher than the completion).
import { telemetrySampleArbitrary } from '@simtj/contracts/testing';
import { CURRENT_SCHEMA_VERSION, type RunEvent, type RunStatus } from '@simtj/contracts';
import type { TopicKind } from '@simtj/realtime/topics';
import fc from 'fast-check';
import type { DisplayedState } from '../displayed-state';
import { reduceRunStatus, type ReduceResult } from '../reducer';

export const SEQUENCE_RANK_STRIDE = 1_000_000;
const LADDER = ['VALIDATING', 'QUEUED', 'PREPARING', 'RUNNING', 'FINALIZING'] as const;
const RANK_OF: Readonly<Record<RunStatus, number>> = {
  CREATED: 0,
  VALIDATING: 1,
  QUEUED: 2,
  PREPARING: 3,
  RUNNING: 4,
  FINALIZING: 5,
  SUCCEEDED: 6,
  FAILED: 6,
  CANCELLED: 6,
};
export const TEST_CORRELATION_ID = '11111111-2222-4333-8444-555555555555';
const OCCURRED_AT = '2026-11-01T09:00:00Z';

export interface RoutedEvent {
  topic: TopicKind;
  event: RunEvent;
}

export interface LifecycleScenario {
  runId: string;
  /** In publish order. */
  events: RoutedEvent[];
  terminal: 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
  /** The status of the highest-sequence state-bearing event. */
  finalStatus: RunStatus;
}

type RunningItem =
  | { kind: 'progress'; percent: number }
  | { kind: 'warning'; code: string; message: string }
  | { kind: 'telemetry'; sample: ReturnType<typeof sampleOf> };
const sampleOf = (s: unknown) => s as Extract<RunEvent, { type: 'run.telemetry' }>['sample'];

const runningItemArbitrary: fc.Arbitrary<RunningItem> = fc.oneof(
  fc.integer({ min: 0, max: 100 }).map((percent) => ({ kind: 'progress' as const, percent })),
  fc
    .record({
      code: fc.constantFrom('SLOW_TICK', 'ROUTE_GAP', 'TELEMETRY_TRIMMED'),
      message: fc.stringMatching(/^[A-Za-z0-9 ]{0,40}$/),
    })
    .map((w) => ({ kind: 'warning' as const, ...w })),
  telemetrySampleArbitrary.map((sample) => ({
    kind: 'telemetry' as const,
    sample: sampleOf(sample),
  })),
);

export const encodeEvent = (event: unknown): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(event));

/** A valid `RunEvent` with the common envelope, for hand-written examples. */
export function makeEvent<T extends RunEvent['type']>(
  runId: string,
  sequence: number,
  rest: Omit<
    Extract<RunEvent, { type: T }>,
    'schemaVersion' | 'eventId' | 'runId' | 'sequence' | 'occurredAt' | 'correlationId'
  >,
): Extract<RunEvent, { type: T }> {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.RunEvent,
    eventId: `ev-${String(sequence)}`,
    runId,
    sequence,
    occurredAt: OCCURRED_AT,
    correlationId: TEST_CORRELATION_ID,
    ...rest,
  } as Extract<RunEvent, { type: T }>;
}

export function lifecycleArbitrary(
  runId: string,
  options: { lateProgress?: boolean } = {},
): fc.Arbitrary<LifecycleScenario> {
  return fc
    .record({
      reach: fc.integer({ min: 0, max: LADDER.length }),
      end: fc.constantFrom('SUCCEEDED' as const, 'FAILED' as const, 'CANCELLED' as const),
      items: fc.array(runningItemArbitrary, { maxLength: 8 }),
    })
    .map(({ reach: rawReach, end, items }) => {
      const reach = end === 'SUCCEEDED' ? LADDER.length : rawReach;
      const events: RoutedEvent[] = [];
      let previous: RunStatus = 'CREATED';
      for (const status of LADDER.slice(0, reach)) {
        events.push({
          topic: 'events',
          event: makeEvent<'run.stage'>(runId, RANK_OF[status] * SEQUENCE_RANK_STRIDE, {
            type: 'run.stage',
            fromStatus: previous,
            toStatus: status,
          }),
        });
        previous = status;
        if (status === 'RUNNING') {
          const base = RANK_OF.RUNNING * SEQUENCE_RANK_STRIDE;
          items.forEach((item, index) => {
            const sequence = base + index + 1;
            if (item.kind === 'progress') {
              events.push({
                topic: 'events',
                event: makeEvent<'run.progress'>(runId, sequence, {
                  type: 'run.progress',
                  status: 'RUNNING',
                  progressPercent: item.percent,
                }),
              });
            } else if (item.kind === 'warning') {
              events.push({
                topic: 'events',
                event: makeEvent<'run.warning'>(runId, sequence, {
                  type: 'run.warning',
                  code: item.code,
                  message: item.message,
                }),
              });
            } else {
              events.push({
                topic: 'telemetry',
                event: makeEvent<'run.telemetry'>(runId, sequence, {
                  type: 'run.telemetry',
                  sample: item.sample,
                }),
              });
            }
          });
        }
      }
      const completedSequence = RANK_OF[end] * SEQUENCE_RANK_STRIDE + 1;
      events.push({
        topic: 'events',
        event:
          end === 'SUCCEEDED'
            ? makeEvent<'run.completed'>(runId, completedSequence, {
                type: 'run.completed',
                status: 'SUCCEEDED',
                resultManifestS3Key: `projects/prj-test/runs/${runId}/result-manifest.json`,
              })
            : end === 'FAILED'
              ? makeEvent<'run.completed'>(runId, completedSequence, {
                  type: 'run.completed',
                  status: 'FAILED',
                  failureCategory: 'SUMO_ERROR',
                })
              : makeEvent<'run.completed'>(runId, completedSequence, {
                  type: 'run.completed',
                  status: 'CANCELLED',
                }),
      });
      if (options.lateProgress === true) {
        events.push({
          topic: 'events',
          event: makeEvent<'run.progress'>(runId, completedSequence + 1, {
            type: 'run.progress',
            status: 'RUNNING',
            progressPercent: 50,
          }),
        });
      }
      return { runId, events, terminal: end, finalStatus: end };
    });
}

/** `n` indices permuted and duplicated: every index appears at least once. */
export const permutationWithDuplicates = (n: number): fc.Arbitrary<number[]> =>
  fc
    .tuple(
      fc.shuffledSubarray(
        Array.from({ length: n }, (_, i) => i),
        { minLength: n, maxLength: n },
      ),
      fc.array(fc.nat({ max: Math.max(0, n - 1) }), { maxLength: n }),
    )
    .chain(([base, extra]) =>
      fc.shuffledSubarray([...base, ...extra], {
        minLength: base.length + extra.length,
        maxLength: base.length + extra.length,
      }),
    );

/** Applies routed events to a state in order and returns every intermediate result. */
export function applyEvents(
  start: DisplayedState,
  routed: readonly RoutedEvent[],
): { state: DisplayedState; results: ReduceResult[] } {
  let state = start;
  const results: ReduceResult[] = [];
  routed.forEach(({ topic, event }, index) => {
    const r = reduceRunStatus(state, { kind: 'event', topic, event, receivedAtMs: 1_000 + index });
    results.push(r);
    state = r.state;
  });
  return { state, results };
}
