import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LOG_FIELD_NAMES, buildLogLine, createCapturingLogger, createLogger } from './logger.js';
import { LOG_MESSAGES, type LogFields } from '../ports/logger.js';

describe('logger (Requirements 18.4, 18.5)', () => {
  it('writes exactly one JSON line per call with level, message and fields', () => {
    const log = createCapturingLogger();
    log.log('info', 'request.completed', {
      correlationId: '11111111-1111-4111-8111-111111111111',
      projectId: 'prj-abc',
      durationMs: 12,
      outcome: 'OK',
    });
    expect(log.lines).toHaveLength(1);
    expect(log.lines[0]).not.toContain('\n');
    expect(JSON.parse(log.lines[0] ?? '')).toEqual({
      level: 'info',
      message: 'request.completed',
      correlationId: '11111111-1111-4111-8111-111111111111',
      projectId: 'prj-abc',
      durationMs: 12,
      outcome: 'OK',
    });
  });

  it('logs a bare message', () => {
    const log = createCapturingLogger();
    log.log('warn', 'sweeper.pass');
    expect(JSON.parse(log.lines[0] ?? '')).toEqual({ level: 'warn', message: 'sweeper.pass' });
  });

  it('rejects a field outside the closed set, even when the type check is bypassed', () => {
    const bad = { email: 'a@example.test' } as unknown as LogFields;
    expect(() => buildLogLine('info', 'request.completed', bad)).toThrow(/not allowed: email/);
    for (const name of ['body', 'authorization', 'token', 'displayName', 'url']) {
      expect(() => buildLogLine('info', 'request.completed', { [name]: 'x' })).toThrow(TypeError);
    }
  });

  it('rejects an object value and a wrong-typed value', () => {
    expect(() =>
      buildLogLine('info', 'request.completed', { projectId: { a: 1 } } as unknown as LogFields),
    ).toThrow(/string/);
    expect(() =>
      buildLogLine('info', 'request.completed', { durationMs: '5' } as unknown as LogFields),
    ).toThrow(/number/);
    expect(() => buildLogLine('info', 'request.completed', { durationMs: Number.NaN })).toThrow(
      /number/,
    );
  });

  it('accepts structured reply diagnostics and rejects any unsafe shape', () => {
    const ok = buildLogLine('warn', 'helper_agent.failed', {
      replyKind: 'object',
      replyTopLevelKeys: ['a_b'],
      replyIssues: [{ path: '/a/0', code: 'invalid_type', expected: 'string', received: 'null' }],
    });
    expect(ok['replyIssues']).toHaveLength(1);
    for (const bad of [
      { replyTopLevelKeys: ['has space'] },
      { replyTopLevelKeys: 'x' },
      { replyIssues: [{ path: '/a b', code: 'x' }] },
      { replyIssues: [{ path: '/a', code: 'x', value: 'leak' }] },
      { replyIssues: [{ path: '/a', code: 'x', received: 'Some Text' }] },
    ]) {
      expect(() =>
        buildLogLine('warn', 'helper_agent.failed', bad as unknown as LogFields),
      ).toThrow(TypeError);
    }
  });
  it('accepts issue codes on a refusal line and rejects anything but codes', () => {
    const ok = buildLogLine('warn', 'helper_proposal.refused', {
      issueCodes: ['SIGNAL_CYCLE_OUT_OF_RANGE', 'UNKNOWN_REFERENCE'],
    });
    expect(ok['issueCodes']).toEqual(['SIGNAL_CYCLE_OUT_OF_RANGE', 'UNKNOWN_REFERENCE']);
    for (const bad of [['has space'], ['lower_case'], 'CODE', Array(11).fill('A'), [1]]) {
      expect(() =>
        buildLogLine('warn', 'helper_proposal.refused', {
          issueCodes: bad,
        } as unknown as LogFields),
      ).toThrow(TypeError);
    }
  });
  it('rejects a message outside the catalogue', () => {
    expect(() => buildLogLine('info', 'user said hello' as never)).toThrow(/catalogue/);
  });

  it('redacts a JWT, an Authorization value and a presigned signature found in a value', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln';
    for (const value of [jwt, 'Authorization: Bearer x', 'https://b/k?X-Amz-Signature=abc']) {
      const line = buildLogLine('error', 'request.rejected', { errorCode: value });
      expect(line['errorCode']).toBe('[redacted]');
    }
  });

  it('truncates a long string value', () => {
    const line = buildLogLine('info', 'request.completed', { step: 'x'.repeat(1000) });
    expect((line['step'] as string).length).toBe(256);
  });

  it('allows key for the sweeper but not next to project deletion fields (29.18)', () => {
    expect(buildLogLine('info', 'sweeper.pass', { key: 'projects/p/x', ageHours: 30 })['key']).toBe(
      'projects/p/x',
    );
    expect(() => buildLogLine('info', 'deletion.pass', { key: 'projects/p/x', pass: 1 })).toThrow(
      /key/,
    );
    expect(
      buildLogLine('info', 'deletion.pass', {
        pass: 1,
        deletedObjectCount: 3,
        deletedItemCount: 2,
        itemsWithoutProjectItemsPk: 0,
      })['pass'],
    ).toBe(1);
  });

  it('writes audit fields without any email', () => {
    const line = buildLogLine('info', 'audit.action', {
      actorSubHash: 'a'.repeat(64),
      targetSubHash: 'b'.repeat(64),
      action: 'user.create',
      role: 'Admin',
      outcome: 'OK',
    });
    expect(Object.keys(line)).not.toContain('email');
  });

  it('the default sink writes to stdout', () => {
    const chunks: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk: string) => {
      chunks.push(chunk);
      return true;
    };
    try {
      createLogger().log('info', 'job.started', { step: 's' });
    } finally {
      process.stdout.write = original;
    }
    expect(chunks.join('')).toBe('{"level":"info","message":"job.started","step":"s"}\n');
  });

  it('property: any object with any keys either logs only closed-set keys or throws', () => {
    fc.assert(
      fc.property(
        fc.dictionary(
          fc.string({ maxLength: 12 }),
          fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null)),
        ),
        fc.constantFrom(...LOG_MESSAGES),
        (fields, message) => {
          try {
            const line = buildLogLine('info', message, fields);
            for (const key of Object.keys(line)) {
              expect(key === 'level' || key === 'message' || LOG_FIELD_NAMES.has(key)).toBe(true);
            }
          } catch (error) {
            expect(error).toBeInstanceOf(TypeError);
          }
        },
      ),
    );
  });
});
