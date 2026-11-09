import { ROLES, resolveRole, type Role } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_SUB,
  USER_A_SUB,
  USER_B_SUB,
  asAdmin,
  harness,
  json,
  type Harness,
} from '../../test/support/harness.js';
import { countEnabledAdmins, loadPoolSnapshot } from '../domain/allowlist.js';
import type { CognitoMethod } from '../adapters/memory/cognito.js';
import {
  changeRoleRoute,
  createUserRoute,
  disableUserRoute,
  enableUserRoute,
} from './allowlist-admin.js';

const UNKNOWN_SUB = '99999999-9999-4999-8999-999999999999';
const SUBS = [ADMIN_SUB, USER_A_SUB, USER_B_SUB, UNKNOWN_SUB] as const;
// Existing emails (seeded users), new ones, and a case variant of an existing one.
const EMAILS = [
  'admin@example.test',
  'ana@example.test',
  'ANA@Example.test',
  'new1@example.test',
  'new2@example.test',
] as const;
const FAILABLE: CognitoMethod[] = [
  'listUsers',
  'adminGetUser',
  'adminListGroupsForUser',
  'adminCreateUser',
  'adminAddUserToGroup',
  'adminRemoveUserFromGroup',
  'adminDisableUser',
  'adminEnableUser',
  'adminUserGlobalSignOut',
];

type Command =
  | { kind: 'create'; email: (typeof EMAILS)[number]; role: Role }
  | { kind: 'role'; sub: number; role: Role }
  | { kind: 'disable'; sub: number }
  | { kind: 'enable'; sub: number };

const roleArb = fc.constantFrom(...ROLES);
const commandArb: fc.Arbitrary<Command> = fc.oneof(
  fc.record({
    kind: fc.constant('create' as const),
    email: fc.constantFrom(...EMAILS),
    role: roleArb,
  }),
  fc.record({ kind: fc.constant('role' as const), sub: fc.nat(3), role: roleArb }),
  fc.record({ kind: fc.constant('disable' as const), sub: fc.nat(3) }),
  fc.record({ kind: fc.constant('enable' as const), sub: fc.nat(3) }),
);
// One optional single-call failure per command.
const stepArb = fc.record({
  command: commandArb,
  failure: fc.option(fc.constantFrom(...FAILABLE), { nil: undefined }),
});

let counter = 0;
const key = () => ({ 'idempotency-key': `prop-key-${String(++counter).padStart(12, '0')}` });

function seed(): Harness {
  const h = harness();
  const c = h.ports.cognito;
  c.addUser({ username: ADMIN_SUB, userSub: ADMIN_SUB, email: 'admin@example.test' });
  c.setGroups(ADMIN_SUB, ['simtj-admin']);
  c.addUser({ username: USER_A_SUB, userSub: USER_A_SUB, email: 'ana@example.test' });
  c.setGroups(USER_A_SUB, ['simtj-player']);
  c.addUser({ username: USER_B_SUB, userSub: USER_B_SUB, email: 'bo@example.test' });
  c.setGroups(USER_B_SUB, ['simtj-scenario-runner']);
  return h;
}

function send(h: Harness, command: Command) {
  const sub = (i: number): string => SUBS[i] ?? UNKNOWN_SUB;
  switch (command.kind) {
    case 'create':
      return createUserRoute(
        asAdmin({
          headers: key(),
          body: { email: command.email.toLowerCase(), role: command.role },
        }),
        h.deps,
      );
    case 'role':
      return changeRoleRoute(
        asAdmin({ path: { userSub: sub(command.sub) }, body: { role: command.role } }),
        h.deps,
      );
    case 'disable':
      return disableUserRoute(
        asAdmin({ headers: key(), path: { userSub: sub(command.sub) } }),
        h.deps,
      );
    case 'enable':
      return enableUserRoute(
        asAdmin({ headers: key(), path: { userSub: sub(command.sub) } }),
        h.deps,
      );
  }
}

async function poolState(h: Harness) {
  const pool = await loadPoolSnapshot(h.ports.cognito, { kind: 'full' });
  return pool;
}

describe('Property 18: Allowlist commands keep one Enabled_Admin and one Role_Group per user', () => {
  // Validates: Requirements 25.17, 25.11, 25.16
  it('Property 18 holds after every completed command, with one injected failure retried once', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(stepArb, { minLength: 1, maxLength: 12 }), async (steps) => {
        const h = seed();
        for (const { command, failure } of steps) {
          const before = JSON.stringify(await poolState(h));
          if (failure !== undefined) h.ports.cognito.injectFailure(failure, new Error('injected'));
          let response = await send(h, command);
          // A failed command is retried once with the same request.
          if (response.statusCode >= 500 || response.statusCode === 429) {
            response = await send(h, command);
          }
          // An injected failure the command never reached must not hit the checks below.
          h.ports.cognito.clearInjections();
          const pool = await poolState(h);
          expect(countEnabledAdmins(pool)).toBeGreaterThanOrEqual(1);
          for (const user of pool.users) {
            const roleGroups = user.groups.filter((g) => (ROLES as readonly string[]).includes(g));
            expect(roleGroups).toHaveLength(1);
            expect(resolveRole(user.groups)).toBe(roleGroups[0]);
          }
          if (json(response)['code'] === 'LAST_ADMIN') {
            // Nothing changed beyond a possible failed first attempt that wrote nothing.
            expect(JSON.stringify(pool)).toBe(before);
          }
        }
      }),
    );
  });
});
