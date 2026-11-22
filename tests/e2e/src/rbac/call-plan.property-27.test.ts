import { ROLES } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { routeListArb } from '../testing-arbitraries.js';
import { planMatrixCalls } from './call-plan.js';

describe('Feature: integrated-e2e', () => {
  it('Property 27: Matrix call plan completeness (Validates: Requirements 13.4, 13.5, 13.11)', () => {
    // Feature: integrated-e2e, Property 27: Matrix call plan completeness
    // @req REQ-INTEGRATED-E2E-13
    fc.assert(
      fc.property(routeListArb, (routes) => {
        const plan = planMatrixCalls(routes);
        for (const route of routes) {
          const mine = plan.filter((c) => c.route === route);
          for (const role of ROLES) {
            for (const member of [true, false]) {
              const cell = mine.filter((c) => c.role === role && c.isProjectMember === member);
              expect(cell.length).toBeGreaterThanOrEqual(1);
              // run-creator split only for usesRunCreator member calls, collapsed for the Player (D-07)
              const creators = new Set(cell.map((c) => c.isRunCreator));
              if (route.usesRunCreator && member && role !== 'simtj-player') expect(creators).toEqual(new Set([true, false]));
              else expect(creators).toEqual(new Set([false]));
              if (role === 'simtj-player' && route.usesRunCreator && member) expect(cell.every((c) => c.playerSubstituted)).toBe(true);
            }
          }
        }
        const keys = plan.filter((c) => c.targetKey !== null).map((c) => c.targetKey);
        expect(new Set(keys).size).toBe(keys.length);
        expect(plan.filter((c) => c.route.destructive).every((c) => c.targetKey !== null)).toBe(true);
        expect(plan.length).toBeGreaterThan(0);
      }),
    );
  });
});
