import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import {
  baseScenarioArbitrary,
  createWorld,
  expectedOutcome,
  faultArbitrary,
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

  test('Property 28: Dependency failures and non-visible projects get the uniform deny with the right reason (Validates: Requirements 1.4, 12.1, 12.7, 12.10)', async () => {
    await fc.assert(
      fc.asyncProperty(
        baseScenarioArbitrary,
        fc.constantFrom<Scenario['project']>('active', 'deleting', 'missing'),
        faultArbitrary,
        async (base, project, fault) => {
          const s: Scenario = { ...base, project, fault };
          const expected = expectedOutcome(s);
          const out = await world.invoke(s); // never throws
          expect(out.response.isAuthenticated).toBe(expected.allowed);
          expect(out.lines).toHaveLength(1);
          expect(JSON.parse(out.lines[0] ?? '{}')).toMatchObject({ reason: expected.reason });
          if (!out.response.isAuthenticated) {
            expect(JSON.stringify(out.response)).toBe('{"isAuthenticated":false}');
          }
          if (fault === null && expected.reason === 'RUN_NOT_FOUND' && project !== 'active') {
            // deleting and missing projects hide the run for every Role including Admin
            expect(out.response.isAuthenticated).toBe(false);
          }
        },
      ),
    );
  });
});
