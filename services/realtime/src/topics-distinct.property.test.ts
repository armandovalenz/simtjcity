import { test, expect, describe } from 'vitest';
import fc from 'fast-check';
import { projectIdArbitrary, runIdArbitrary } from '@simtj/contracts/testing';
import { buildRunTopics, ENV_NAMES } from './topics.js';

describe('Feature: realtime-mqtt', () => {
  test('Property 6: Different runs get different topics (Validates: Requirements 7.5)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ENV_NAMES),
        fc.tuple(projectIdArbitrary, runIdArbitrary),
        fc.tuple(projectIdArbitrary, runIdArbitrary),
        (env, [p1, r1], [p2, r2]) => {
          fc.pre(p1 !== p2 || r1 !== r2);
          const a = buildRunTopics(env, p1, r1);
          const b = buildRunTopics(env, p2, r2);
          expect(a.events).not.toBe(b.events);
          expect(a.telemetry).not.toBe(b.telemetry);
          expect(a.events).not.toBe(a.telemetry);
          // No topic of one run is the other's: exact topics, no shared filter match.
          expect(new Set([a.events, a.telemetry, b.events, b.telemetry]).size).toBe(4);
        },
      ),
    );
  });
});
