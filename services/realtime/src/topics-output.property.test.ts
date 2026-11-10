import { test, expect, describe } from 'vitest';
import fc from 'fast-check';
import {
  buildRunTopics,
  ENV_NAMES,
  MAX_TOPIC_BYTES,
  MAX_TOPIC_LEVELS,
  TopicIdError,
} from './topics.js';

// Reference predicate, written independently of the production patterns.
const idOk = (prefix: string, v: string): boolean => {
  if (!v.startsWith(prefix + '-')) return false;
  const rest = v.slice(prefix.length + 1);
  if (rest.length < 1 || rest.length > 64) return false;
  for (const ch of rest) {
    const c = ch.codePointAt(0) ?? 0;
    const digit = c >= 48 && c <= 57;
    const lower = c >= 97 && c <= 122;
    if (!(digit || lower || c === 45)) return false;
  }
  return true;
};

const suffix = fc.string({
  unit: fc.constantFrom(...'abcxyz019-'.split('')),
  minLength: 1,
  maxLength: 64,
});
const noise = fc.oneof(
  fc.string({ maxLength: 20 }),
  fc.constantFrom('+', '#', '/', '\n', 'É', '', ' ', 'A'),
);
const ids = (prefix: string): fc.Arbitrary<string> =>
  fc.oneof(
    suffix.map((s) => `${prefix}-${s}`),
    fc.tuple(suffix, noise).map(([s, n]) => `${prefix}-${s}${n}`),
    fc.string({ maxLength: 80 }),
    fc
      .string({ unit: fc.constantFrom(...'abc-019'.split('')), minLength: 65, maxLength: 70 })
      .map((s) => `${prefix}-${s}`),
  );
const envs = fc.oneof(
  fc.constantFrom(...ENV_NAMES),
  fc.constantFrom('prod', '', 'DEV', 'dev\n'),
  fc.string({ maxLength: 8 }),
);

describe('Feature: realtime-mqtt', () => {
  test('Property 5: Topic builder output and rejection (Validates: Requirements 7.1, 7.2, 7.3)', () => {
    fc.assert(
      fc.property(envs, ids('prj'), ids('run'), (env, projectId, runId) => {
        const envOk = env === 'dev' || env === 'demo';
        const expectedArg = !envOk
          ? 'env'
          : !idOk('prj', projectId)
            ? 'projectId'
            : !idOk('run', runId)
              ? 'runId'
              : null;
        try {
          const t = buildRunTopics(env, projectId, runId);
          expect(expectedArg).toBeNull();
          const base = `simtj/${env}/projects/${projectId}/runs/${runId}`;
          expect(t).toEqual({ events: `${base}/events`, telemetry: `${base}/telemetry` });
          for (const topic of [t.events, t.telemetry]) {
            expect(Buffer.byteLength(topic, 'utf8')).toBeLessThanOrEqual(MAX_TOPIC_BYTES);
            expect(topic.split('/').length).toBe(MAX_TOPIC_LEVELS);
            expect(/[+#]/.test(topic)).toBe(false);
            expect(topic.startsWith('simtj/')).toBe(true);
          }
        } catch (e) {
          if (!(e instanceof TopicIdError)) throw e;
          expect(e.argument).toBe(expectedArg);
        }
      }),
    );
  });
});
