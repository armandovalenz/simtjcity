import { runEventArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { createRunEventPublisher, type IotDataPort } from './publisher.js';

type Outcome =
  | { kind: 'success' }
  | { kind: 'throttle' }
  | { kind: 'http5xx'; status: number }
  | { kind: 'timeout'; style: 'name' | 'code' }
  | { kind: 'http4xx'; status: number }
  | { kind: 'weird'; value: unknown };

const outcome: fc.Arbitrary<Outcome> = fc.oneof(
  fc.constant<Outcome>({ kind: 'success' }),
  fc.constant<Outcome>({ kind: 'throttle' }),
  fc.integer({ min: 500, max: 599 }).map((status): Outcome => ({ kind: 'http5xx', status })),
  fc
    .constantFrom<'name' | 'code'>('name', 'code')
    .map((style): Outcome => ({ kind: 'timeout', style })),
  fc
    .integer({ min: 400, max: 499 })
    .filter((s) => s !== 429)
    .map((status): Outcome => ({ kind: 'http4xx', status })),
  fc
    .oneof(
      fc.string(),
      fc.integer(),
      fc.constant(null),
      fc.constant(undefined),
      fc.object(),
      fc.boolean(),
    )
    .map((value): Outcome => ({ kind: 'weird', value })),
);

const RETRYABLE = new Set(['throttle', 'http5xx', 'timeout']);

function toThrow(o: Exclude<Outcome, { kind: 'success' }>): unknown {
  switch (o.kind) {
    case 'throttle':
      return Object.assign(new Error('throttled'), { name: 'ThrottlingException' });
    case 'http5xx':
      return Object.assign(new Error('5xx'), { $metadata: { httpStatusCode: o.status } });
    case 'timeout':
      return o.style === 'name'
        ? Object.assign(new Error('t'), { name: 'TimeoutError' })
        : Object.assign(new Error('t'), { code: 'ETIMEDOUT' });
    case 'http4xx':
      return Object.assign(new Error('4xx'), { $metadata: { httpStatusCode: o.status } });
    case 'weird':
      return o.value;
  }
}

describe('Feature: realtime-mqtt', () => {
  test('Property 17: The TypeScript publisher retries only transient failures and never throws (Validates: Requirements 8.6, 8.7)', async () => {
    await fc.assert(
      fc.asyncProperty(
        runEventArbitrary,
        fc.array(outcome, { minLength: 3, maxLength: 3 }),
        fc.array(fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), {
          minLength: 2,
          maxLength: 2,
        }),
        async (event, script, randoms) => {
          let calls = 0;
          const transport: IotDataPort = {
            publish: () => {
              const o = script[calls] ?? { kind: 'success' as const };
              calls += 1;
              if (o.kind === 'success') return Promise.resolve();
              // Non-Error rejections are the point of this property (8.7).
              // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
              return Promise.reject(toThrow(o));
            },
          };
          const sleeps: number[] = [];
          let r = 0;
          const publisher = createRunEventPublisher({
            transport,
            sleep: (ms) => {
              sleeps.push(ms);
              return Promise.resolve();
            },
            random: () => randoms[r++] ?? 0,
            clock: { nowMs: () => 0 },
            log: () => undefined,
            newCorrelationId: () => '99999999-9999-4999-8999-999999999999',
          });
          const result = await publisher.publish(event, { env: 'dev', projectId: 'prj-zona' });

          // Reference model of the script.
          let expectedCalls = 0;
          let expectedSleeps = 0;
          let expected: 'ok' | 'PUBLISH_FAILED' | 'INTERNAL_ERROR' = 'PUBLISH_FAILED';
          for (let i = 0; i < 3; i += 1) {
            expectedCalls += 1;
            const o = script[i];
            if (o === undefined || o.kind === 'success') {
              expected = 'ok';
              break;
            }
            if (!RETRYABLE.has(o.kind)) {
              expected = 'INTERNAL_ERROR';
              break;
            }
            if (i < 2) expectedSleeps += 1;
          }
          expect(calls).toBe(expectedCalls);
          expect(calls).toBeLessThanOrEqual(3);
          expect(sleeps).toHaveLength(expectedSleeps);
          sleeps.forEach((ms, i) => {
            expect(ms).toBeGreaterThanOrEqual(0);
            expect(ms).toBeLessThanOrEqual(200 * 2 ** i);
          });
          if (expected === 'ok') expect(result.ok).toBe(true);
          else {
            expect(result.ok).toBe(false);
            if (!result.ok) {
              expect(result.error.code).toBe(expected);
              expect(result.error.retryable).toBe(expected === 'PUBLISH_FAILED');
            }
          }
        },
      ),
    );
  });
});
