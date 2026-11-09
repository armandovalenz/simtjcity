import { describe, expect, it } from 'vitest';
import {
  ADMIN_SUB,
  USER_A_SUB,
  USER_B_SUB,
  USER_C_SUB,
  asAdmin,
  asRole,
  harness,
  idem,
  json,
  seedMember,
  seedProject,
  type Harness,
} from '../../test/support/harness.js';
import { membershipKey } from '../store/items.js';
import {
  addMemberRoute,
  deleteMemberRoute,
  getMemberRoute,
  listMembersRoute,
  putMemberRoute,
} from './membership.js';

const T1 = '2026-01-01T00:00:00.000Z';
const P1 = 'prj-01aaaa';
const P2 = 'prj-01bbbb';
const EMAIL_A = 'ana.fixture@example.test';
const NAME_A = 'Ana Fixture Name';

async function setup(): Promise<Harness> {
  const h = harness();
  await seedProject(h, P1, T1);
  await seedProject(h, P2, T1);
  h.ports.cognito.addUser({
    username: USER_A_SUB,
    userSub: USER_A_SUB,
    email: EMAIL_A,
    name: NAME_A,
  });
  h.ports.cognito.setGroups(USER_A_SUB, ['simtj-scenario-runner']);
  return h;
}

const memberPath = (userSub: string, projectId = P1) => ({ projectId, userSub });
const put = (h: Harness, userSub = USER_A_SUB) =>
  putMemberRoute(asAdmin({ path: memberPath(userSub) }), h.deps);
const post = (h: Harness, body: unknown, key = idem()) =>
  addMemberRoute(asAdmin({ path: { projectId: P1 }, headers: key, body }), h.deps);
const memberItems = (h: Harness) =>
  h.ports.db.items().filter((i) => String(i['SK']).startsWith('MEMBER#'));

describe('PUT /projects/{projectId}/members/{userSub} (22.4, 22.5)', () => {
  it('writes the item with Member_Index keys and returns 201, then 200 unchanged', async () => {
    const h = await setup();
    const first = await put(h);
    expect(first.statusCode).toBe(201);
    expect(json(first)).toMatchObject({
      projectId: P1,
      userSub: USER_A_SUB,
      addedBy: ADMIN_SUB,
      addedAt: T1,
    });
    expect(memberItems(h)[0]).toMatchObject({
      MemberPK: `MEMBER#${USER_A_SUB}`,
      MemberSK: `PROJECT#${T1}#${P1}`,
    });
    h.ports.clock.advanceSeconds(30);
    const second = await put(h);
    expect(second.statusCode).toBe(200);
    expect(second.body).toBe(first.body);
    expect(memberItems(h)).toHaveLength(1);
  });

  it('the stored item has no email, displayName or role (22.11)', async () => {
    const h = await setup();
    await put(h);
    const item = memberItems(h)[0] ?? {};
    for (const name of ['email', 'displayName', 'name', 'role'])
      expect(item).not.toHaveProperty(name);
  });

  it('a non-Admin gets 403, a non-member project gets 404, a malformed userSub 400', async () => {
    const h = await setup();
    await seedMember(h, P1, T1, USER_B_SUB);
    const denied = await putMemberRoute(
      asRole('simtj-scenario-admin', USER_B_SUB, { path: memberPath(USER_A_SUB) }),
      h.deps,
    );
    expect(denied.statusCode).toBe(403);
    const missing = await putMemberRoute(
      asAdmin({ path: memberPath(USER_A_SUB, 'prj-nope') }),
      h.deps,
    );
    expect(missing.statusCode).toBe(404);
    const bad = await putMemberRoute(asAdmin({ path: memberPath('not-a-uuid') }), h.deps);
    expect(bad.statusCode).toBe(400);
    expect(memberItems(h)).toHaveLength(1);
  });
});

describe('POST /projects/{projectId}/members (22.2, 22.3, 22.7, 22.8)', () => {
  it('an uppercase email is refused by the contract (EmailSchema is lowercase-only) with no Cognito call', async () => {
    const h = await setup();
    const res = await post(h, { email: EMAIL_A.toUpperCase() });
    expect(res.statusCode).toBe(400);
    expect(h.ports.cognito.calls).toHaveLength(0);
  });

  it('resolves an email with exactly one ListUsers call and adds the member', async () => {
    const h = await setup();
    const res = await post(h, { email: EMAIL_A });
    expect(res.statusCode).toBe(201);
    expect(json(res)['userSub']).toBe(USER_A_SUB);
    expect(h.ports.cognito.calls.filter((c) => c.method === 'listUsers')).toHaveLength(1);
  });

  it('adds by userSub with one ListUsers call', async () => {
    const h = await setup();
    const res = await post(h, { userSub: USER_A_SUB });
    expect(res.statusCode).toBe(201);
    expect(h.ports.cognito.calls.filter((c) => c.method === 'listUsers')).toHaveLength(1);
  });

  it.each([
    ['a double quote', { email: 'a"b@example.test' }],
    ['a backslash', { email: 'a\\b@example.test' }],
    ['both fields', { email: EMAIL_A, userSub: USER_A_SUB }],
    ['neither field', {}],
    ['a bad format', { email: 'not-an-email' }],
  ])('%s gives 400 VALIDATION_ERROR and makes no Cognito call', async (_l, body) => {
    const h = await setup();
    const res = await post(h, body);
    expect(res.statusCode).toBe(400);
    expect(json(res)['code']).toBe('VALIDATION_ERROR');
    expect(h.ports.cognito.calls).toHaveLength(0);
    expect(memberItems(h)).toHaveLength(0);
  });

  it('two Cognito users for one email give 400 with a field error at /email and write nothing', async () => {
    const h = await setup();
    h.ports.cognito.addUser({ username: USER_B_SUB, userSub: USER_B_SUB, email: EMAIL_A });
    h.ports.cognito.setGroups(USER_B_SUB, ['simtj-player']);
    const res = await post(h, { email: EMAIL_A });
    expect(res.statusCode).toBe(400);
    expect(json(res)['fieldErrors']).toMatchObject([{ path: '/email' }]);
    expect(memberItems(h)).toHaveLength(0);
  });

  it('unknown, disabled and group-less users give the same 404 USER_NOT_ALLOWLISTED message', async () => {
    const h = await setup();
    h.ports.cognito.addUser({ username: USER_B_SUB, userSub: USER_B_SUB, email: 'b@example.test' });
    h.ports.cognito.setGroups(USER_B_SUB, ['simtj-player']);
    h.ports.cognito.setEnabled(USER_B_SUB, false);
    h.ports.cognito.addUser({ username: USER_C_SUB, userSub: USER_C_SUB, email: 'c@example.test' });
    const results = [
      await post(h, { email: 'nobody@example.test' }, idem('idem-key-1-0123456789')),
      await post(h, { email: 'b@example.test' }, idem('idem-key-2-0123456789')),
      await post(h, { email: 'c@example.test' }, idem('idem-key-3-0123456789')),
    ];
    for (const r of results) {
      expect(r.statusCode).toBe(404);
      expect(json(r)['code']).toBe('USER_NOT_ALLOWLISTED');
    }
    expect(new Set(results.map((r) => json(r)['message'])).size).toBe(1);
    expect(memberItems(h)).toHaveLength(0);
  });

  it('a repeated POST with the same key replays; a second key returns 200 unchanged', async () => {
    const h = await setup();
    const first = await post(h, { userSub: USER_A_SUB });
    h.ports.clock.advanceSeconds(10);
    const replay = await post(h, { userSub: USER_A_SUB });
    expect(replay.body).toBe(first.body);
    const again = await post(h, { userSub: USER_A_SUB }, idem('idem-second-0123456789'));
    expect(again.statusCode).toBe(200);
    expect(again.body).toBe(first.body);
    expect(memberItems(h)).toHaveLength(1);
  });

  it('throttling of ListUsers gives 429 RATE_LIMITED', async () => {
    const h = await setup();
    h.ports.cognito.throttle('listUsers');
    const res = await post(h, { userSub: USER_A_SUB });
    expect(res.statusCode).toBe(429);
    expect(json(res)['code']).toBe('RATE_LIMITED');
  });
});

describe('GET and DELETE member (22.9)', () => {
  it('gets a stored member and 404s an absent one', async () => {
    const h = await setup();
    await put(h);
    const found = await getMemberRoute(asAdmin({ path: memberPath(USER_A_SUB) }), h.deps);
    expect(found.statusCode).toBe(200);
    const absent = await getMemberRoute(asAdmin({ path: memberPath(USER_B_SUB) }), h.deps);
    expect(absent.statusCode).toBe(404);
  });

  it('delete returns 204 with an empty body, both when the item existed and when it did not', async () => {
    const h = await setup();
    await put(h);
    const first = await deleteMemberRoute(asAdmin({ path: memberPath(USER_A_SUB) }), h.deps);
    expect(first.statusCode).toBe(204);
    expect(first.body).toBeUndefined();
    expect(await h.ports.db.get(membershipKey(P1, USER_A_SUB))).toBeNull();
    const second = await deleteMemberRoute(asAdmin({ path: memberPath(USER_A_SUB) }), h.deps);
    expect(second.statusCode).toBe(204);
  });

  it('removing a membership makes the project 404 for that user at once (22.12, 6.6)', async () => {
    const h = await setup();
    await put(h);
    const { getProjectRoute } = await import('./project.js');
    const ask = () =>
      getProjectRoute(
        asRole('simtj-scenario-runner', USER_A_SUB, { path: { projectId: P1 } }),
        h.deps,
      );
    expect((await ask()).statusCode).toBe(200);
    await deleteMemberRoute(asAdmin({ path: memberPath(USER_A_SUB) }), h.deps);
    expect((await ask()).statusCode).toBe(404);
  });
});

describe('GET /projects/{projectId}/members (22.10, 22.13 to 22.15)', () => {
  const list = (h: Harness, query: Record<string, string> = {}, projectId = P1) =>
    listMembersRoute(asAdmin({ path: { projectId }, query }), h.deps);

  it('returns email, displayName and role from Cognito, in membership order', async () => {
    const h = await setup();
    await put(h);
    const res = await list(h);
    expect(res.statusCode).toBe(200);
    expect(json(res)).toEqual({
      items: [
        {
          userSub: USER_A_SUB,
          email: EMAIL_A,
          displayName: NAME_A,
          role: 'simtj-scenario-runner',
          addedBy: ADMIN_SUB,
          addedAt: T1,
        },
      ],
      nextCursor: null,
    });
  });

  it('a missing user and an attribute-less user give nulls and keep the other members (22.14)', async () => {
    const h = await setup();
    h.ports.cognito.addUser({ username: USER_B_SUB, userSub: USER_B_SUB, email: '' });
    await put(h);
    await seedMember(h, P1, T1, USER_B_SUB);
    await seedMember(h, P1, T1, USER_C_SUB); // not in Cognito at all
    const items = json(await list(h))['items'] as Record<string, unknown>[];
    expect(items.map((i) => i['userSub'])).toEqual([USER_A_SUB, USER_B_SUB, USER_C_SUB]);
    expect(items[1]).toMatchObject({ email: null, displayName: null, role: null });
    expect(items[2]).toMatchObject({ email: null, displayName: null, role: null });
    expect(items[0]).toMatchObject({ email: EMAIL_A });
  });

  it('throttling on the 2nd call of a page gives 429 and no items (22.15)', async () => {
    const h = await setup();
    await seedMember(h, P1, T1, USER_A_SUB);
    await seedMember(h, P1, T1, USER_B_SUB);
    h.ports.cognito.addUser({ username: USER_B_SUB, userSub: USER_B_SUB, email: 'b@example.test' });
    h.ports.cognito.throttle('adminGetUser', { username: USER_B_SUB });
    const res = await list(h);
    expect(res.statusCode).toBe(429);
    const body = json(res);
    expect(body['code']).toBe('RATE_LIMITED');
    expect(body).not.toHaveProperty('items');
  });

  it('a name longer than the contract allows becomes null and is logged by code only (22.14)', async () => {
    const h = await setup();
    h.ports.cognito.addUser({
      username: USER_B_SUB,
      userSub: USER_B_SUB,
      email: 'b@example.test',
      name: 'N'.repeat(5000),
    });
    h.ports.cognito.setGroups(USER_B_SUB, ['simtj-player']);
    await seedMember(h, P1, T1, USER_B_SUB);
    const res = await list(h);
    expect(res.statusCode).toBe(200);
    expect((json(res)['items'] as Record<string, unknown>[])[0]).toMatchObject({
      displayName: null,
      email: 'b@example.test',
    });
    expect(h.logger.lines.join('\n')).toContain('MEMBER_ATTRIBUTE_INVALID');
  });

  it('logs no email or display name (22.11)', async () => {
    const h = await setup();
    await put(h);
    await list(h);
    await post(h, { email: EMAIL_A });
    const logs = h.logger.lines.join('\n');
    expect(logs).not.toContain(EMAIL_A);
    expect(logs).not.toContain(NAME_A);
  });

  it('pages with limit and cursor; limit 101 and a cursor from another project give 400', async () => {
    const h = await setup();
    const subs = [USER_A_SUB, USER_B_SUB, USER_C_SUB];
    for (const s of subs) await seedMember(h, P1, T1, s);
    await seedMember(h, P2, T1, USER_A_SUB);
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 5; i += 1) {
      const res = await list(h, { limit: '2', ...(cursor === undefined ? {} : { cursor }) });
      expect(res.statusCode).toBe(200);
      const body = json(res);
      seen.push(...(body['items'] as { userSub: string }[]).map((m) => m.userSub));
      if (body['nextCursor'] === null) break;
      cursor = body['nextCursor'] as string;
    }
    expect(seen).toEqual(subs);
    const first = await list(h, { limit: '1' });
    const foreign = await list(h, { cursor: String(json(first)['nextCursor']) }, P2);
    expect(foreign.statusCode).toBe(400);
    expect((await list(h, { limit: '101' })).statusCode).toBe(400);
    expect((await list(h, { limit: '100' })).statusCode).toBe(200);
  });

  it('only project.members.manage may list: a player member gets 403', async () => {
    const h = await setup();
    await seedMember(h, P1, T1, USER_B_SUB);
    const res = await listMembersRoute(
      asRole('simtj-player', USER_B_SUB, { path: { projectId: P1 } }),
      h.deps,
    );
    expect(res.statusCode).toBe(403);
  });
});
