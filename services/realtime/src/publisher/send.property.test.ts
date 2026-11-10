import { canonicalJson } from '@simtj/contracts';
import {
  resultManifestArbitrary,
  runEventArbitrary,
  runMetricsArbitrary,
  trajectoryChunkArbitrary,
} from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { createMemoryTransport } from './memory-transport.js';
import { createRunEventPublisher } from './publisher.js';

const RUNS = ['run-a', 'run-b'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const target = { env: 'dev', projectId: 'prj-zona' } as const;

type Call = { kind: 'valid'; doc: Record<string, unknown> } | { kind: 'invalid'; doc: unknown };

const validCall = fc
  .tuple(runEventArbitrary, fc.constantFrom(...RUNS), fc.integer({ min: 0, max: 4 }))
  .map(([e, runId, sequence]): Call => ({
    kind: 'valid',
    doc: { ...(e as Record<string, unknown>), runId, sequence },
  }));
const mutatedCall = fc
  .tuple(
    runEventArbitrary,
    fc.constantFrom('dropEventId', 'negativeSequence', 'unknownType', 'extraKey'),
  )
  .map(([e, how]): Call => {
    const doc: Record<string, unknown> = { ...(e as Record<string, unknown>), runId: 'run-a' };
    if (how === 'dropEventId') delete doc['eventId'];
    else if (how === 'negativeSequence') doc['sequence'] = -1;
    else if (how === 'unknownType') doc['type'] = 'run.unknown';
    else doc['extra'] = 1;
    return { kind: 'invalid', doc };
  });
const foreignCall = fc
  .oneof(trajectoryChunkArbitrary, resultManifestArbitrary, runMetricsArbitrary)
  .map((doc): Call => ({ kind: 'invalid', doc }));

describe('Feature: realtime-mqtt', () => {
  test('Property 16: The TypeScript publisher sends exactly the valid, fresh events to the right topic (Validates: Requirements 5.4, 8.1, 8.2, 8.3, 8.5, 8.8, 8.10, 12.6)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.oneof(validCall, validCall, mutatedCall, foreignCall), {
          minLength: 1,
          maxLength: 12,
        }),
        async (calls) => {
          const transport = createMemoryTransport();
          const publisher = createRunEventPublisher({
            transport,
            sleep: () => Promise.resolve(),
            random: () => 0,
            clock: { nowMs: () => 0 },
            log: () => undefined,
            newCorrelationId: () => '99999999-9999-4999-8999-999999999999',
          });
          const last = new Map<string, number>();
          let expectedSends = 0;
          for (const call of calls) {
            const before = transport.calls.length;
            const result = await publisher.publish(call.doc, target);
            if (call.kind === 'invalid') {
              expect(result.ok).toBe(false);
              if (!result.ok) {
                expect(result.error.code).toBe('EVENT_INVALID');
                expect(result.error.retryable).toBe(false);
                const input = call.doc as { correlationId?: unknown };
                if (typeof input.correlationId === 'string' && UUID.test(input.correlationId)) {
                  expect(result.error.correlationId).toBe(input.correlationId);
                }
              }
              expect(transport.calls.length).toBe(before);
              continue;
            }
            const doc = call.doc as {
              runId: string;
              sequence: number;
              type: string;
              correlationId: string;
            };
            const kind = doc.type === 'run.telemetry' ? 'telemetry' : 'events';
            const key = `${doc.runId}:${kind}`;
            const prev = last.get(key);
            if (prev !== undefined && doc.sequence <= prev) {
              expect(result.ok).toBe(false);
              if (!result.ok) {
                expect(result.error.code).toBe('EVENT_SEQUENCE_STALE');
                expect(result.error.correlationId).toBe(doc.correlationId);
              }
              expect(transport.calls.length).toBe(before);
            } else {
              expect(result.ok).toBe(true);
              expectedSends += 1;
              last.set(key, doc.sequence);
              expect(transport.calls.length).toBe(before + 1);
              const sent = transport.calls[before];
              expect(sent?.qos).toBe(1);
              expect(sent?.retain).toBe(false);
              expect(sent?.topic.endsWith(`/runs/${doc.runId}/${kind}`)).toBe(true);
              const decoded = JSON.parse(new TextDecoder().decode(sent?.payload)) as Record<
                string,
                unknown
              >;
              expect(decoded).toEqual(doc);
              expect(decoded['sequence']).toBe(doc.sequence);
              expect(decoded['correlationId']).toBe(doc.correlationId);
              expect(new TextDecoder().decode(sent?.payload)).toBe(canonicalJson(doc));
            }
          }
          expect(transport.calls.length).toBe(expectedSends);
        },
      ),
    );
  });
});
