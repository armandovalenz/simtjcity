import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import {
  baseScenarioArbitrary,
  createWorld,
  expectedOutcome,
  NOW_SECONDS,
  type Scenario,
} from './harness.testing.js';

const world = createWorld();

describe('Feature: realtime-mqtt', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW_SECONDS * 1000);
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  test('Property 1: The authorizer allows exactly what the access model allows (Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.8, 1.9, 1.12, 1.13, 1.14)', async () => {
    await fc.assert(
      fc.asyncProperty(baseScenarioArbitrary, async (base) => {
        const s: Scenario = { ...base, project: 'active', fault: null };
        const expected = expectedOutcome(s);
        const out = await world.invoke(s);
        expect(out.response.isAuthenticated).toBe(expected.allowed);
        expect(out.reads).toEqual(expected.reads);
        // The strongly consistent MEMBER read happens exactly for non-Admin granted roles.
        if (s.groups.kind === 'role' && s.groups.role === 'simtj-admin') {
          expect(out.reads).not.toContain('member');
        }
        if (!out.response.isAuthenticated) {
          expect(out.response).toEqual({ isAuthenticated: false });
          expect(JSON.stringify(out.response)).toBe('{"isAuthenticated":false}');
        }
      }),
    );
  });
});
