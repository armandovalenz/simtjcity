import { readFileSync } from 'node:fs';
import { ID_PATTERNS } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildRunTopics,
  MAX_TOPIC_BYTES,
  MAX_TOPIC_LEVELS,
  topicKindFor,
  TopicIdError,
} from './topics.js';

interface ValidCase {
  env: string;
  projectId: string;
  runId: string;
  expected: { events: string; telemetry: string };
}
interface InvalidCase {
  env: string;
  projectId: string;
  runId: string;
  argument: string;
}
const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/topics.json', import.meta.url), 'utf8'),
) as { valid: ValidCase[]; invalid: InvalidCase[] };

describe('buildRunTopics', () => {
  it.each(fixture.valid)('builds topics for $projectId/$runId', (c) => {
    expect(buildRunTopics(c.env, c.projectId, c.runId)).toEqual(c.expected);
  });

  it.each(fixture.invalid)('rejects $argument for %j', (c) => {
    try {
      buildRunTopics(c.env, c.projectId, c.runId);
      expect.unreachable('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(TopicIdError);
      expect((e as TopicIdError).code).toBe('TOPIC_ID_INVALID');
      expect((e as TopicIdError).argument).toBe(c.argument);
    }
  });

  it('accepts a contract prj/run ID at its maximum length', () => {
    // ID_PATTERNS ids: prefix + "-" + 1 + up to 47 more characters.
    expect(ID_PATTERNS.prj.test('prj-a' + 'b'.repeat(47))).toBe(true);
    expect(() =>
      buildRunTopics('dev', 'prj-a' + 'b'.repeat(47), 'run-a' + 'b'.repeat(47)),
    ).not.toThrow();
  });

  it('keeps the longest topic at 172 bytes and 7 levels', () => {
    const t = buildRunTopics('demo', 'prj-' + 'a'.repeat(64), 'run-' + 'b'.repeat(64));
    expect(Buffer.byteLength(t.telemetry, 'utf8')).toBe(172);
    expect(t.telemetry.split('/').length).toBe(MAX_TOPIC_LEVELS);
    expect(Buffer.byteLength(t.telemetry, 'utf8')).toBeLessThanOrEqual(MAX_TOPIC_BYTES);
  });

  it('routes only run.telemetry to the telemetry topic', () => {
    expect(topicKindFor('run.telemetry')).toBe('telemetry');
    expect(topicKindFor('run.stage')).toBe('events');
    expect(topicKindFor('run.progress')).toBe('events');
  });
});
