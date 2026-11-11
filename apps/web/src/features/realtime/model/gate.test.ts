// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTRACT_FIXTURES_DIR } from '@simtj/contracts/testing';
import { MAX_MQTT_PAYLOAD_BYTES } from '@simtj/contracts';
import { topicKindFor } from '@simtj/realtime/topics';
import { describe, expect, it } from 'vitest';
import { gateMessage } from './gate';
import { encodeEvent, makeEvent } from './testing/run-event-arbitraries';

const fixtureDir = (kind: 'valid' | 'invalid'): string =>
  kind === 'valid'
    ? join(CONTRACT_FIXTURES_DIR, 'valid', 'run-event', '1.0.0')
    : join(CONTRACT_FIXTURES_DIR, 'invalid', 'run-event');
const jsonFiles = (dir: string): string[] =>
  readdirSync(dir).filter((f) => f.endsWith('.json') && !f.endsWith('.expected.json'));

describe('gateMessage', () => {
  it('accepts a valid run.progress on the Events_Topic', () => {
    const event = makeEvent<'run.progress'>('run-a', 4_000_005, {
      type: 'run.progress',
      status: 'RUNNING',
      progressPercent: 40,
    });
    const r = gateMessage({ kind: 'events', payload: encodeEvent(event), runId: 'run-a' });
    expect(r).toEqual({ ok: true, event });
  });

  it('rejects a 65,537-byte payload as EVENT_TOO_LARGE without decoding', () => {
    const r = gateMessage({
      kind: 'events',
      payload: new Uint8Array(MAX_MQTT_PAYLOAD_BYTES + 1).fill(0x7b),
      runId: 'run-a',
    });
    expect(r).toEqual({ ok: false, category: 'EVENT_TOO_LARGE', ids: {} });
  });

  it('classifies invalid UTF-8 and malformed JSON as EVENT_INVALID', () => {
    for (const payload of [new Uint8Array([0xff, 0xfe, 0x7b]), new TextEncoder().encode('{"a":')]) {
      expect(gateMessage({ kind: 'events', payload, runId: 'run-a' })).toMatchObject({
        ok: false,
        category: 'EVENT_INVALID',
      });
    }
  });

  it('classifies a newer major schemaVersion as EVENT_SCHEMA_UNSUPPORTED', () => {
    const event = {
      ...makeEvent<'run.warning'>('run-a', 1, { type: 'run.warning', code: 'X', message: 'm' }),
      schemaVersion: '2.0.0',
    };
    expect(
      gateMessage({ kind: 'events', payload: encodeEvent(event), runId: 'run-a' }),
    ).toMatchObject({
      ok: false,
      category: 'EVENT_SCHEMA_UNSUPPORTED',
    });
  });

  it('classifies another run and the wrong topic as EVENT_MISROUTED, with validated ids', () => {
    const event = makeEvent<'run.warning'>('run-a', 7, {
      type: 'run.warning',
      code: 'X',
      message: 'm',
    });
    const otherRun = gateMessage({ kind: 'events', payload: encodeEvent(event), runId: 'run-b' });
    expect(otherRun).toMatchObject({
      ok: false,
      category: 'EVENT_MISROUTED',
      ids: { eventId: 'ev-7', sequence: 7 },
    });
    const wrongTopic = gateMessage({
      kind: 'telemetry',
      payload: encodeEvent(event),
      runId: 'run-a',
    });
    expect(wrongTopic).toMatchObject({ ok: false, category: 'EVENT_MISROUTED' });
  });

  it('does not copy unvalidated text into ids', () => {
    const r = gateMessage({
      kind: 'events',
      payload: encodeEvent({
        eventId: 'not an id',
        sequence: -1,
        correlationId: 'secret-token',
        type: 'x',
      }),
      runId: 'run-a',
    });
    expect(r).toEqual({ ok: false, category: 'EVENT_INVALID', ids: {} });
  });

  describe('packages/contracts fixtures', () => {
    for (const file of jsonFiles(fixtureDir('valid'))) {
      it(`accepts valid fixture ${file} on its own topic`, () => {
        const json = JSON.parse(readFileSync(join(fixtureDir('valid'), file), 'utf8')) as {
          runId: string;
          type: Parameters<typeof topicKindFor>[0];
        };
        const r = gateMessage({
          kind: topicKindFor(json.type),
          payload: new TextEncoder().encode(JSON.stringify(json)),
          runId: json.runId,
        });
        expect(r.ok).toBe(true);
      });
    }
    for (const file of jsonFiles(fixtureDir('invalid'))) {
      it(`rejects invalid fixture ${file}`, () => {
        const text = readFileSync(join(fixtureDir('invalid'), file), 'utf8');
        const json = JSON.parse(text) as { runId?: string; type?: string };
        const r = gateMessage({
          kind: json.type === 'run.telemetry' ? 'telemetry' : 'events',
          payload: new TextEncoder().encode(text),
          runId: json.runId ?? 'run-zonario01',
        });
        expect(r.ok).toBe(false);
        if (!r.ok)
          expect(['EVENT_INVALID', 'EVENT_MISROUTED', 'EVENT_TOO_LARGE']).toContain(r.category);
      });
    }
  });
});
