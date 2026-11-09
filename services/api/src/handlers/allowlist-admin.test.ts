import { describe, expect, it } from 'vitest';
import {
  ADMIN_SUB,
  USER_A_SUB,
  USER_B_SUB,
  asAdmin,
  asRole,
  harness,
  json,
  type Harness,
} from '../../test/support/harness.js';
import { FakeCognito } from '../adapters/memory/cognito.js';
import { hashSub } from '../domain/allowlist.js';
import {
  changeRoleRoute,
  createUserRoute,
  disableUserRoute,
  enableUserRoute,
  listUsersRoute,
} from './allowlist-admin.js';

const ADMIN_EMAIL = 'admin@example.test';
const A_EMAIL = 'ana@example.test';
const UNKNOWN_SUB = '99999999-9999-4999-8999-999999999999';
let keyCounter = 0;
const idemKey = () => ({ 'idempotency-key': `idem-key-${String(++keyCounter).padStart(10, '0')}` });

function setup(): Harness {
  const h = harness();
  h.ports.cognito.addUser({ username: ADMIN_SUB, userSub: ADMIN_SUB, email: ADMIN_EMAIL });
  h.ports.cognito.setGroups(ADMIN_SUB, ['simtj-admin']);
  h.ports.cognito.addUser({ username: USER_A_SUB, userSub: USER_A_SUB, email: A_EMAIL });
  h.ports.cognito.setGroups(USER_A_SUB, ['simtj-player']);
  return h;
}

const WRITES = [
  'adminCreateUser',
  'adminAddUserToGroup',
  'adminRemoveUserFromGroup',
  'adminDisableUser',
  'adminEnableUser',
  'adminUserGlobalSignOut',
];
const writeCalls = (h: Harness) => h.ports.cognito.calls.filter((c) => WRITES.includes(c.method));
const create = (h: Harness, body: unknown, who = asAdmin) =>
  createUserRoute(who({ headers: idemKey(), body }), h.deps);
const post = (route: typeof disableUserRoute, h: Harness, userSub: string) =>
  route(asAdmin({ headers: idemKey(), path: { userSub } }), h.deps);
const putRole = (h: Harness, userSub: string, role: unknown) =>
  changeRoleRoute(asAdmin({ path: { userSub }, body: { role } }), h.deps);
const groupsOf = (h: Harness, sub: string) => h.ports.cognito.adminListGroupsForUser(sub);

describe('authorization (25.1, 25.2)', () => {
  it.each(['simtj-scenario-admin', 'simtj-scenario-runner', 'simtj-player'] as const)(
    'a %s caller gets 403 FORBIDDEN and no Cognito call is made',
    async (role) => {
      const h = setup();
      const asNonAdmin = (rest = {}) => asRole(role, USER_B_SUB, rest);
      const results = [
        await create(h, { email: 'new@example.test', role: 'simtj-player' }, asNonAdmin),
        await listUsersRoute(asNonAdmin(), h.deps),
        await changeRoleRoute(
          asNonAdmin({ path: { userSub: USER_A_SUB }, body: { role: 'simtj-admin' } }),
          h.deps,
        ),
        await disableUserRoute(
          asNonAdmin({ headers: idemKey(), path: { userSub: USER_A_SUB } }),
          h.deps,
        ),
        await enableUserRoute(
          asNonAdmin({ headers: idemKey(), path: { userSub: USER_A_SUB } }),
          h.deps,
        ),
      ];
      for (const r of results) {
        expect(r.statusCode).toBe(403);
        expect(json(r)['code']).toBe('FORBIDDEN');
      }
      expect(h.ports.cognito.calls).toHaveLength(0);
    },
  );
});

describe('POST /admin/users (25.4 to 25.9)', () => {
  it('creates a user: 201, only the 25.3 fields, no password, then the Role_Group', async () => {
    const h = setup();
    const r = await create(h, { email: 'new@example.test', role: 'simtj-scenario-runner' });
    expect(r.statusCode).toBe(201);
    const body = json(r);
    expect(Object.keys(body).sort()).toEqual(
      ['createdAt', 'email', 'enabled', 'role', 'userStatus', 'userSub'].sort(),
    );
    expect(body).toMatchObject({
      email: 'new@example.test',
      role: 'simtj-scenario-runner',
      enabled: true,
      userStatus: 'FORCE_CHANGE_PASSWORD',
    });
    expect(writeCalls(h).map((c) => c.method)).toEqual(['adminCreateUser', 'adminAddUserToGroup']);
    expect(await groupsOf(h, String(body['userSub']))).toEqual(['simtj-scenario-runner']);
  });

  it('lowercase-normalizes the email before validation (25.4)', async () => {
    const h = setup();
    const r = await create(h, { email: 'MiXed.Case@Example.TEST', role: 'simtj-player' });
    expect(r.statusCode).toBe(201);
    expect(json(r)['email']).toBe('mixed.case@example.test');
    // The same address in another case is the same user.
    const again = await create(h, { email: 'MIXED.CASE@example.test', role: 'simtj-player' });
    expect(again.statusCode).toBe(200);
  });

  it.each(['bad"quote@example.test', 'back\\slash@example.test', 'not-an-email', ''])(
    'rejects the email %j with 400 VALIDATION_ERROR and no Cognito call',
    async (email) => {
      const h = setup();
      const r = await create(h, { email, role: 'simtj-player' });
      expect(r.statusCode).toBe(400);
      expect(json(r)['code']).toBe('VALIDATION_ERROR');
      expect(h.ports.cognito.calls).toHaveLength(0);
    },
  );

  it('rejects an unknown role with 400 VALIDATION_ERROR and no Cognito call (25.5)', async () => {
    const h = setup();
    const r = await create(h, { email: 'new@example.test', role: 'superuser' });
    expect(r.statusCode).toBe(400);
    expect(json(r)['code']).toBe('VALIDATION_ERROR');
    expect(h.ports.cognito.calls).toHaveLength(0);
  });

  it('an existing user with the same role gives 200 and no write (25.7)', async () => {
    const h = setup();
    const r = await create(h, { email: A_EMAIL, role: 'simtj-player' });
    expect(r.statusCode).toBe(200);
    expect(json(r)['userSub']).toBe(USER_A_SUB);
    expect(writeCalls(h)).toHaveLength(0);
  });

  it('an existing user with another role gives 409 ROLE_CONFLICT naming userSub and role (25.8)', async () => {
    const h = setup();
    const r = await create(h, { email: A_EMAIL, role: 'simtj-admin' });
    expect(r.statusCode).toBe(409);
    const body = json(r);
    expect(body['code']).toBe('ROLE_CONFLICT');
    expect(body['fieldErrors']).toEqual([
      expect.objectContaining({ path: '/userSub', message: USER_A_SUB }),
      expect.objectContaining({ path: '/role', message: 'simtj-player' }),
    ]);
    expect(writeCalls(h)).toHaveLength(0);
  });

  it('a half-failed create answers 503 and the retry converges with 201 (25.9)', async () => {
    const h = setup();
    h.ports.cognito.injectFailure('adminAddUserToGroup', new Error('boom'));
    const first = await create(h, { email: 'half@example.test', role: 'simtj-player' });
    expect(first.statusCode).toBe(503);
    expect(json(first)['code']).toBe('SERVICE_UNAVAILABLE');
    const retry = await create(h, { email: 'half@example.test', role: 'simtj-player' });
    expect(retry.statusCode).toBe(201);
    const { users } = await h.ports.cognito.listUsers({ email: 'half@example.test' });
    expect(users).toHaveLength(1);
    expect(await groupsOf(h, users[0]?.username ?? '')).toEqual(['simtj-player']);
  });

  it('a Cognito throttle gives 429 RATE_LIMITED (25.22)', async () => {
    const h = setup();
    h.ports.cognito.throttle('adminCreateUser');
    const r = await create(h, { email: 'new@example.test', role: 'simtj-player' });
    expect(r.statusCode).toBe(429);
    expect(json(r)['code']).toBe('RATE_LIMITED');
  });
});

describe('PUT /admin/users/{userSub}/role (25.10 to 25.12, 25.16, 25.18)', () => {
  it('adds the new group first, removes the others, and verifies one group (25.10)', async () => {
    const h = setup();
    h.ports.cognito.setGroups(USER_A_SUB, ['simtj-player', 'simtj-scenario-runner']);
    const r = await putRole(h, USER_A_SUB, 'simtj-scenario-admin');
    expect(r.statusCode).toBe(200);
    expect(json(r)['role']).toBe('simtj-scenario-admin');
    expect(writeCalls(h).map((c) => c.method)).toEqual([
      'adminAddUserToGroup',
      'adminRemoveUserFromGroup',
      'adminRemoveUserFromGroup',
    ]);
    expect(await groupsOf(h, USER_A_SUB)).toEqual(['simtj-scenario-admin']);
  });

  it('naming the current role makes no write (25.12)', async () => {
    const h = setup();
    const r = await putRole(h, USER_A_SUB, 'simtj-player');
    expect(r.statusCode).toBe(200);
    expect(writeCalls(h)).toHaveLength(0);
  });

  it('answers 503 when a removal fails, and the retry converges (25.11)', async () => {
    const h = setup();
    h.ports.cognito.injectFailure('adminRemoveUserFromGroup', new Error('boom'));
    const first = await putRole(h, USER_A_SUB, 'simtj-scenario-runner');
    expect(first.statusCode).toBe(503);
    expect((await groupsOf(h, USER_A_SUB)).length).toBe(2);
    const retry = await putRole(h, USER_A_SUB, 'simtj-scenario-runner');
    expect(retry.statusCode).toBe(200);
    expect(await groupsOf(h, USER_A_SUB)).toEqual(['simtj-scenario-runner']);
  });

  it('refuses to demote the only Enabled_Admin: 409 LAST_ADMIN, no write (25.16)', async () => {
    const h = setup();
    const r = await putRole(h, ADMIN_SUB, 'simtj-player');
    expect(r.statusCode).toBe(409);
    expect(json(r)['code']).toBe('LAST_ADMIN');
    expect(writeCalls(h)).toHaveLength(0);
  });

  it('allows demoting an Admin once another Enabled_Admin exists', async () => {
    const h = setup();
    await putRole(h, USER_A_SUB, 'simtj-admin');
    const r = await putRole(h, ADMIN_SUB, 'simtj-player');
    expect(r.statusCode).toBe(200);
  });

  it('a disabled second Admin does not count toward the last-admin check', async () => {
    const h = setup();
    await putRole(h, USER_A_SUB, 'simtj-admin');
    h.ports.cognito.setEnabled(USER_A_SUB, false);
    const r = await putRole(h, ADMIN_SUB, 'simtj-player');
    expect(r.statusCode).toBe(409);
  });

  it('an unknown path userSub gives 404 NOT_FOUND (25.18)', async () => {
    const h = setup();
    const r = await putRole(h, UNKNOWN_SUB, 'simtj-player');
    expect(r.statusCode).toBe(404);
    expect(json(r)['code']).toBe('NOT_FOUND');
  });

  it('an unknown role gives 400 and no Cognito call (25.5)', async () => {
    const h = setup();
    const r = await putRole(h, USER_A_SUB, 'root');
    expect(r.statusCode).toBe(400);
    expect(h.ports.cognito.calls).toHaveLength(0);
  });
});

describe('disable and enable (25.13 to 25.16)', () => {
  it('disable calls AdminDisableUser then AdminUserGlobalSignOut and returns enabled false', async () => {
    const h = setup();
    const r = await post(disableUserRoute, h, USER_A_SUB);
    expect(r.statusCode).toBe(200);
    expect(json(r)['enabled']).toBe(false);
    expect(writeCalls(h).map((c) => c.method)).toEqual([
      'adminDisableUser',
      'adminUserGlobalSignOut',
    ]);
  });

  it('disabling an already disabled user is a 200 that still signs the user out (25.15)', async () => {
    const h = setup();
    h.ports.cognito.setEnabled(USER_A_SUB, false);
    const r = await post(disableUserRoute, h, USER_A_SUB);
    expect(r.statusCode).toBe(200);
    expect(json(r)['enabled']).toBe(false);
    expect(writeCalls(h).map((c) => c.method)).toEqual(['adminUserGlobalSignOut']);
    expect(h.ports.cognito.signedOut).toEqual([USER_A_SUB]);
  });

  it('refuses to disable the only Enabled_Admin: 409 LAST_ADMIN, no write (25.16)', async () => {
    const h = setup();
    const r = await post(disableUserRoute, h, ADMIN_SUB);
    expect(r.statusCode).toBe(409);
    expect(json(r)['code']).toBe('LAST_ADMIN');
    expect(writeCalls(h)).toHaveLength(0);
  });

  it('enable calls AdminEnableUser; enabling an enabled user writes nothing (25.14, 25.15)', async () => {
    const h = setup();
    h.ports.cognito.setEnabled(USER_A_SUB, false);
    const first = await post(enableUserRoute, h, USER_A_SUB);
    expect(first.statusCode).toBe(200);
    expect(json(first)['enabled']).toBe(true);
    expect(writeCalls(h).map((c) => c.method)).toEqual(['adminEnableUser']);
    const second = await post(enableUserRoute, h, USER_A_SUB);
    expect(second.statusCode).toBe(200);
    expect(writeCalls(h)).toHaveLength(1);
  });

  it('an unknown userSub gives 404 for disable and enable (25.18)', async () => {
    const h = setup();
    expect((await post(disableUserRoute, h, UNKNOWN_SUB)).statusCode).toBe(404);
    expect((await post(enableUserRoute, h, UNKNOWN_SUB)).statusCode).toBe(404);
  });

  it('a throttle gives 429 RATE_LIMITED (25.22)', async () => {
    const h = setup();
    h.ports.cognito.throttle('adminDisableUser');
    const r = await post(disableUserRoute, h, USER_A_SUB);
    expect(r.statusCode).toBe(429);
    expect(json(r)['code']).toBe('RATE_LIMITED');
  });
});

describe('GET /admin/users (25.3)', () => {
  it('lists users with the 25.3 fields only and pages with an opaque cursor', async () => {
    const h = setup();
    for (let i = 0; i < 4; i += 1) {
      await create(h, { email: `u${String(i)}@example.test`, role: 'simtj-player' });
    }
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const r = await listUsersRoute(
        asAdmin({ query: { limit: '2', ...(cursor === undefined ? {} : { cursor }) } }),
        h.deps,
      );
      expect(r.statusCode).toBe(200);
      const body = json(r) as { items: Record<string, unknown>[]; nextCursor: string | null };
      expect(body.items.length).toBeLessThanOrEqual(2);
      for (const item of body.items) {
        expect(Object.keys(item).sort()).toEqual(
          ['createdAt', 'email', 'enabled', 'role', 'userStatus', 'userSub'].sort(),
        );
        seen.push(String(item['userSub']));
      }
      cursor = body.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(seen).toHaveLength(6);
    expect(new Set(seen).size).toBe(6);
  });

  it('follows the Cognito pagination token when a Cognito page is smaller than the limit', async () => {
    const h = setup();
    for (let i = 0; i < 3; i += 1) {
      await create(h, { email: `v${String(i)}@example.test`, role: 'simtj-player' });
    }
    const small = new FakeCognito({ pageSize: 2 });
    for (const u of (await h.ports.cognito.listUsers()).users) {
      small.addUser({ ...u, groups: await h.ports.cognito.adminListGroupsForUser(u.username) });
    }
    const deps = { ...h.deps, cognito: small };
    const first = json(await listUsersRoute(asAdmin({ query: { limit: '60' } }), deps)) as {
      items: unknown[];
      nextCursor: string | null;
    };
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = json(
      await listUsersRoute(
        asAdmin({ query: { limit: '60', cursor: first.nextCursor ?? '' } }),
        deps,
      ),
    ) as { items: unknown[]; nextCursor: string | null };
    expect(second.items).toHaveLength(2);
    expect(second.nextCursor).not.toBeNull();
  });

  it('rejects limit above 60 and a malformed cursor with 400', async () => {
    const h = setup();
    expect((await listUsersRoute(asAdmin({ query: { limit: '61' } }), h.deps)).statusCode).toBe(
      400,
    );
    expect(
      (await listUsersRoute(asAdmin({ query: { cursor: 'not-a-cursor' } }), h.deps)).statusCode,
    ).toBe(400);
  });
});

describe('audit and logs (25.20, 25.21)', () => {
  it('writes one hashed Audit_Log_Entry per state-changing request and no email anywhere', async () => {
    const h = setup();
    const email = 'audited.person@example.test';
    await create(h, { email, role: 'simtj-player' });
    await putRole(h, USER_A_SUB, 'simtj-scenario-runner');
    await post(disableUserRoute, h, USER_A_SUB);
    await post(enableUserRoute, h, USER_A_SUB);
    await putRole(h, ADMIN_SUB, 'simtj-player'); // LAST_ADMIN: a failure is audited too

    const audits = h.logger.lines
      .map((l) => JSON.parse(l) as Record<string, string>)
      .filter((l) => l['message'] === 'audit.action');
    expect(audits.map((a) => a['action'])).toEqual([
      'CREATE',
      'CHANGE_ROLE',
      'DISABLE',
      'ENABLE',
      'CHANGE_ROLE',
    ]);
    expect(audits.map((a) => a['outcome'])).toEqual([
      'SUCCEEDED',
      'SUCCEEDED',
      'SUCCEEDED',
      'SUCCEEDED',
      'LAST_ADMIN',
    ]);
    for (const a of audits) {
      expect(a['actorSubHash']).toBe(hashSub(ADMIN_SUB));
      expect(a['actorSubHash']).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(audits[1]?.['targetSubHash']).toBe(hashSub(USER_A_SUB));
    const text = h.logger.lines.join('\n');
    for (const secret of [email, A_EMAIL, ADMIN_EMAIL, ADMIN_SUB, USER_A_SUB]) {
      expect(text).not.toContain(secret);
    }
  });

  it('stores no email in the Projects_Table (25.21)', async () => {
    const h = setup();
    await create(h, { email: 'stored.check@example.test', role: 'simtj-player' });
    expect(JSON.stringify(h.ports.db.items())).not.toContain('stored.check@example.test');
  });

  it('an Idempotency-Key replay answers the stored status with no body and no second write (25.21)', async () => {
    const h = setup();
    const headers = idemKey();
    const body = { email: 'replay@example.test', role: 'simtj-player' };
    const first = await createUserRoute(asAdmin({ headers, body }), h.deps);
    const writes = writeCalls(h).length;
    const replay = await createUserRoute(asAdmin({ headers, body }), h.deps);
    expect(first.statusCode).toBe(201);
    expect(replay.statusCode).toBe(201);
    expect(replay.body ?? '').toBe('');
    expect(writeCalls(h)).toHaveLength(writes);
  });
});
