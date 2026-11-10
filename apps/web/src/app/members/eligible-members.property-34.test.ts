// Feature: web-shell-auth, Property 34: The "Add member" list holds exactly the enabled non-members
// Validates: Requirements 18.8
import { ROLES, type ContractOf } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { eligibleMembers } from './eligible-members';

type AllowlistUser = ContractOf<'AllowlistUser'>;

const userArb: fc.Arbitrary<AllowlistUser> = fc.record({
  userSub: fc.uuid(),
  email: fc.emailAddress().map((e) => e.toLowerCase()),
  role: fc.constantFrom(...ROLES),
  enabled: fc.boolean(),
  userStatus: fc.constant('CONFIRMED' as const),
  createdAt: fc.constant('2026-01-01T00:00:00.000Z'),
});

describe('Property 34: the "Add member" list holds exactly the enabled non-members', () => {
  it('contains each enabled non-member once, ordered by email', () => {
    fc.assert(
      fc.property(
        fc.array(userArb, { maxLength: 30 }),
        fc.array(fc.nat({ max: 40 }), { maxLength: 15 }),
        (users, memberIdx) => {
          const memberSubs = new Set(
            memberIdx
              .map((i) => users[i % Math.max(users.length, 1)]?.userSub)
              .filter((s): s is string => s !== undefined),
          );
          const result = eligibleMembers(users, memberSubs);
          const expectedSubs = new Set(
            users.filter((u) => u.enabled && !memberSubs.has(u.userSub)).map((u) => u.userSub),
          );
          expect(new Set(result.map((u) => u.userSub))).toEqual(expectedSubs);
          expect(result).toHaveLength(expectedSubs.size);
          for (const u of result) {
            expect(u.enabled).toBe(true);
            expect(memberSubs.has(u.userSub)).toBe(false);
          }
          const emails = result.map((u) => u.email);
          expect(emails).toEqual([...emails].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
        },
      ),
    );
  });

  it('does not change its inputs', () => {
    fc.assert(
      fc.property(fc.array(userArb, { maxLength: 10 }), (users) => {
        const copy = users.map((u) => ({ ...u }));
        eligibleMembers(users, new Set());
        expect(users).toEqual(copy);
      }),
    );
  });
});
