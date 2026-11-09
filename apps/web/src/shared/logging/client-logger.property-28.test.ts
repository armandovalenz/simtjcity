// Feature: web-shell-auth, Property 28: Production drops debug entries and nothing else
// Validates: Requirements 14.5
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createClientLogger, shouldEmit } from './client-logger';
import type { LogLevel } from './types';

const level = fc.constantFrom<LogLevel>('debug', 'info', 'warn', 'error');

describe('Property 28: production log filtering', () => {
  it('shouldEmit is false only for debug in production', () => {
    fc.assert(
      fc.property(level, fc.boolean(), (l, production) => {
        expect(shouldEmit(l, production)).toBe(!(production && l === 'debug'));
      }),
    );
  });

  it('the sink receives the calls in order, minus exactly the debug calls in production', () => {
    fc.assert(
      fc.property(fc.array(level, { maxLength: 40 }), fc.boolean(), (levels, production) => {
        const received: { event: string; level: LogLevel }[] = [];
        const logger = createClientLogger({
          production,
          sink: (line, l) => {
            received.push({ event: (JSON.parse(line) as { event: string }).event, level: l });
          },
        });
        levels.forEach((l, index) => {
          logger[l](`event-${String(index)}`);
        });
        const expected = levels
          .map((l, index) => ({ event: `event-${String(index)}`, level: l }))
          .filter((e) => !(production && e.level === 'debug'));
        expect(received).toEqual(expected);
      }),
    );
  });

  it('logs through the generic log() entry point the same way', () => {
    const lines: string[] = [];
    const logger = createClientLogger({ production: true, sink: (line) => lines.push(line) });
    logger.log({ level: 'debug', event: 'dropped' });
    logger.log({ level: 'info', event: 'kept', route: '/projects/:projectId/editor' });
    expect(lines.map((l) => JSON.parse(l) as unknown)).toEqual([
      { level: 'info', event: 'kept', route: '/projects/:projectId/editor' },
    ]);
  });
});
