// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { REALTIME_LOG_FIELDS, toRealtimeLogEntry } from './log';

describe('toRealtimeLogEntry', () => {
  it('keeps allowlisted fields and drops everything else, including a token or message body', () => {
    const entry = toRealtimeLogEntry('EVENT_INVALID', {
      event: 'realtime',
      runId: 'run-a',
      eventId: 'ev-1',
      sequence: 7,
      correlationId: '11111111-2222-4333-8444-555555555555',
      token: 'aaa.bbb.ccc',
      payload: '{"secret":true}',
      url: 'wss://host/mqtt?token=x',
    });
    expect(entry).toEqual({
      level: 'warn',
      event: 'realtime',
      failureCategory: 'EVENT_INVALID',
      runId: 'run-a',
      eventId: 'ev-1',
      sequence: 7,
      correlationId: '11111111-2222-4333-8444-555555555555',
    });
    expect(REALTIME_LOG_FIELDS).toContain('failureCategory');
  });

  it('redacts a token or email passed in an allowlisted field, and a UUID outside correlationId', () => {
    const entry = toRealtimeLogEntry('X', {
      runId: 'aaa.bbb.ccc',
      eventId: 'person@example.com',
      sequence: 1,
      correlationId: '0b1c2d3e-0000-4000-8000-000000000001',
    });
    expect(entry['runId']).toBe('[REDACTED]');
    expect(entry['eventId']).toBe('[REDACTED]');
    expect(entry['correlationId']).toBe('0b1c2d3e-0000-4000-8000-000000000001');
    const sub = toRealtimeLogEntry('X', { runId: '0b1c2d3e-0000-4000-8000-000000000001' });
    expect(sub['runId']).toBe('[REDACTED]');
  });

  it('honours the level', () => {
    expect(toRealtimeLogEntry('X', {}, 'error').level).toBe('error');
  });
});
