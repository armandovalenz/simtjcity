// @vitest-environment node
import { MAX_MQTT_PAYLOAD_BYTES, ID_SCHEMAS, UuidSchema } from '@simtj/contracts';
import { runEventArbitrary } from '@simtj/contracts/testing';
import { topicKindFor } from '@simtj/realtime/topics';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { gateMessage } from './gate';
import { encodeEvent } from './testing/run-event-arbitraries';

const roundTrip = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

describe('Feature: realtime-mqtt', () => {
  it('Property 7: The gate accepts valid events on their own topic and classifies the rest (Validates: Requirements 2.2, 2.4, 2.5)', () => {
    fc.assert(
      fc.property(runEventArbitrary, fc.uuid(), (event, other) => {
        const kind = topicKindFor(event.type);
        const wrongKind = kind === 'events' ? 'telemetry' : 'events';
        const payload = encodeEvent(event);

        // Valid, on its own topic and run: accepted unchanged.
        expect(gateMessage({ kind, payload, runId: event.runId })).toEqual({
          ok: true,
          event: roundTrip(event),
        });

        // Wrong topic kind, or another run: misrouted, with ids that pass their own schemas.
        for (const r of [
          gateMessage({ kind: wrongKind, payload, runId: event.runId }),
          gateMessage({ kind, payload, runId: `run-${other.slice(0, 8)}x` }),
        ]) {
          expect(r.ok).toBe(false);
          if (!r.ok) {
            expect(r.category).toBe('EVENT_MISROUTED');
            expect(r.ids.eventId).toBe(event.eventId);
            expect(r.ids.sequence).toBe(event.sequence);
          }
        }

        // A newer major schemaVersion is unsupported, not merely invalid.
        const future = gateMessage({
          kind,
          payload: encodeEvent({ ...event, schemaVersion: '2.0.0' }),
          runId: event.runId,
        });
        expect(future).toMatchObject({ ok: false, category: 'EVENT_SCHEMA_UNSUPPORTED' });

        // An unknown extra key is invalid (strict contracts).
        const extra = gateMessage({
          kind,
          payload: encodeEvent({ ...event, surprise: 1 }),
          runId: event.runId,
        });
        expect(extra).toMatchObject({ ok: false, category: 'EVENT_INVALID' });
      }),
    );
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 64 }),
        fc.uint8Array({ minLength: 1, maxLength: 200 }),
        fc.string(),
        (extra, bytes, text) => {
          const big = gateMessage({
            kind: 'events',
            payload: new Uint8Array(MAX_MQTT_PAYLOAD_BYTES + extra),
            runId: 'run-a',
          });
          expect(big).toEqual({ ok: false, category: 'EVENT_TOO_LARGE', ids: {} });

          for (const payload of [bytes, new TextEncoder().encode(text)]) {
            const r = gateMessage({ kind: 'events', payload, runId: 'run-a' });
            if (!r.ok) {
              expect(['EVENT_INVALID', 'EVENT_MISROUTED', 'EVENT_SCHEMA_UNSUPPORTED']).toContain(
                r.category,
              );
              if (r.ids.eventId !== undefined)
                expect(ID_SCHEMAS.ev.safeParse(r.ids.eventId).success).toBe(true);
              if (r.ids.correlationId !== undefined)
                expect(UuidSchema.safeParse(r.ids.correlationId).success).toBe(true);
              if (r.ids.sequence !== undefined)
                expect(Number.isSafeInteger(r.ids.sequence)).toBe(true);
            }
          }
        },
      ),
    );
  });
});
