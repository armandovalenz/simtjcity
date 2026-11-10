import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ALLOWED_LOG_FIELDS, INVALID_EVENT_NAME, buildLogRecord, createLogger } from './log.js';

describe('logger', () => {
  it('writes one JSON line with the level, the event and only allowed fields', () => {
    const lines: string[] = [];
    createLogger((line) => lines.push(line)).info('RUN_CREATED', {
      runId: 'run-a',
      projectId: 'prj-a',
      durationMs: 12,
      Authorization: 'Bearer eyJabc.def.ghi',
      body: '{"x":1}',
    });
    expect(lines.map((l) => JSON.parse(l) as unknown)).toEqual([
      { level: 'info', event: 'RUN_CREATED', runId: 'run-a', projectId: 'prj-a', durationMs: 12 },
    ]);
  });

  it('replaces a free-text event name and bounds long values', () => {
    expect(buildLogRecord('warn', 'user typed this', undefined).event).toBe(INVALID_EVENT_NAME);
    const record = buildLogRecord('error', 'X', { step: 's'.repeat(1000) });
    expect((record['step'] as string).length).toBe(256);
  });

  it('drops undefined and non-finite values', () => {
    const record = buildLogRecord('info', 'X', { count: Number.NaN, outcome: undefined });
    expect(Object.keys(record).sort()).toEqual(['event', 'level']);
  });
});

describe('Feature: simulation-lifecycle', () => {
  it('property 34: Log records hold only allowed fields (TypeScript) (Validates: Requirements 15.5)', () => {
    const allowed = new Set<string>([...ALLOWED_LOG_FIELDS, 'level', 'event']);
    const secret = fc.uuid().map((u) => `SECRET-${u}`);
    const extra = fc.array(fc.tuple(fc.stringMatching(/^x_[a-z]{1,10}$/), secret), {
      maxLength: 8,
    });
    const known = fc.array(
      fc.tuple(
        fc.constantFrom(...ALLOWED_LOG_FIELDS),
        fc.oneof(fc.string({ maxLength: 40 }), fc.integer(), fc.boolean()),
      ),
      { maxLength: 8 },
    );
    fc.assert(
      fc.property(
        extra,
        known,
        fc.constantFrom('info', 'warn', 'error' as const),
        (e, k, level) => {
          const fields = Object.fromEntries([...k, ...e]);
          const record = buildLogRecord(level, 'SOME_EVENT', fields);
          for (const key of Object.keys(record)) expect(allowed.has(key)).toBe(true);
          const text = JSON.stringify(record);
          for (const [, value] of e) expect(text).not.toContain(value);
        },
      ),
    );
  });
});
