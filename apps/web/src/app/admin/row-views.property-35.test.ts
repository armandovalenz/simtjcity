// Feature: web-shell-auth, Property 35: Row views fall back where data is missing and offer the right action
// Validates: Requirements 18.3, 18.4, 18.5, 19.4, 19.13
import { ROLES, type ContractOf } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { memberRowView } from '../members/row-views';
import { userRowView } from './row-views';

type Member = ContractOf<'ProjectMemberView'>;
type User = ContractOf<'AllowlistUser'>;

const memberArb: fc.Arbitrary<Member> = fc.record({
  userSub: fc.uuid(),
  email: fc.option(fc.emailAddress(), { nil: null }),
  displayName: fc.option(fc.string({ minLength: 1, maxLength: 40 }), { nil: null }),
  role: fc.option(fc.constantFrom(...ROLES), { nil: null }),
  addedBy: fc.uuid(),
  addedAt: fc.constant('2026-01-01T00:00:00.000Z'),
});

const userArb: fc.Arbitrary<User> = fc.record(
  {
    userSub: fc.uuid(),
    email: fc.emailAddress().map((e) => e.toLowerCase()),
    role: fc.constantFrom(...ROLES),
    enabled: fc.boolean(),
    userStatus: fc.constant('CONFIRMED' as const),
    createdAt: fc.constant('2026-01-01T00:00:00.000Z'),
    lastSignInAt: fc.constant('2026-02-01T00:00:00.000Z'),
  },
  { requiredKeys: ['userSub', 'email', 'role', 'enabled', 'userStatus', 'createdAt'] },
);

describe('Property 35: row views fall back where data is missing and offer the right action', () => {
  it('shows the display name, else the email, else the userSub', () => {
    fc.assert(
      fc.property(memberArb, (m) => {
        const view = memberRowView(m);
        expect(view.primary).toBe(m.displayName ?? m.email ?? m.userSub);
        expect(view.primary).not.toBe('');
        expect(view.secondary).toBe(m.displayName !== null && m.email !== null ? m.email : null);
        expect(view.addedAt).toBe(m.addedAt);
      }),
    );
  });

  it('shows "Role not available" exactly for a null role', () => {
    fc.assert(
      fc.property(memberArb, (m) => {
        expect(memberRowView(m).roleKey).toBe(
          m.role === null ? 'members.roleNotAvailable' : `roles.${m.role}`,
        );
      }),
    );
  });

  it('offers Disable for an enabled user and Enable for a disabled user', () => {
    fc.assert(
      fc.property(userArb, (u) => {
        const view = userRowView(u);
        expect(view.action).toBe(u.enabled ? 'disable' : 'enable');
        expect(view.statusKey).toBe(u.enabled ? 'common.enabled' : 'common.disabled');
        expect(view.roleKey).toBe(`roles.${u.role}`);
        expect(view.email).toBe(u.email);
      }),
    );
  });

  it('maps a missing last sign-in to null', () => {
    fc.assert(
      fc.property(userArb, (u) => {
        expect(userRowView(u).lastSignIn).toBe(u.lastSignInAt ?? null);
      }),
    );
  });
});
