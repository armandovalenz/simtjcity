import { describe, expect, it } from 'vitest';
import {
  ADMIN_SUB,
  USER_A_SUB,
  USER_B_SUB,
  asAdmin,
  asRole,
  harness,
  idem,
  json,
  seedMember,
  seedProject,
} from '../../test/support/harness.js';
import { projectKey } from '../store/items.js';
import { createProjectRoute, getProjectRoute, listProjectsRoute } from './project.js';

const T1 = '2026-01-01T00:00:00.000Z';
const T2 = '2026-01-02T00:00:00.000Z';
const T3 = '2026-01-03T00:00:00.000Z';
const P1 = 'prj-01aaaa';
const P2 = 'prj-01bbbb';
const P3 = 'prj-01cccc';

describe('POST /projects (Requirements 8.1, 8.2, 8.8)', () => {
  it('an Admin creates a project: prj- id, createdBy the caller, GSI1 keys, no membership item', async () => {
    const h = harness();
    const res = await createProjectRoute(
      asAdmin({ headers: idem(), body: { name: 'Zona Rio' } }),
      h.deps,
    );
    expect(res.statusCode).toBe(201);
    const body = json(res);
    expect(body).toMatchObject({ name: 'Zona Rio', createdBy: ADMIN_SUB, createdAt: T1 });
    expect(body['projectId']).toMatch(/^prj-[a-z0-9-]+$/);
    const stored = await h.ports.db.get(projectKey(String(body['projectId'])), {
      consistent: true,
    });
    expect(stored).toMatchObject({
      GSI1PK: 'PROJECTS',
      GSI1SK: `PROJECT#${T1}#${String(body['projectId'])}`,
    });
    // 8.2: the only item written is the Project item (plus the idempotency record).
    const items = h.ports.db.items().filter((i) => !String(i['PK']).startsWith('IDEMP#'));
    expect(items).toHaveLength(1);
    expect(items.some((i) => String(i['SK']).startsWith('MEMBER#'))).toBe(false);
  });

  it.each(['simtj-scenario-admin', 'simtj-scenario-runner', 'simtj-player'] as const)(
    'a %s gets 403 FORBIDDEN and no item is created (8.8)',
    async (role) => {
      const h = harness();
      const res = await createProjectRoute(
        asRole(role, USER_A_SUB, { headers: idem(), body: { name: 'X' } }),
        h.deps,
      );
      expect(res.statusCode).toBe(403);
      expect(json(res)['code']).toBe('FORBIDDEN');
      expect(h.ports.db.items()).toHaveLength(0);
    },
  );

  it('rejects an empty name and a client-supplied createdBy with 400', async () => {
    const h = harness();
    const empty = await createProjectRoute(
      asAdmin({ headers: idem(), body: { name: '' } }),
      h.deps,
    );
    expect(empty.statusCode).toBe(400);
    const smuggled = await createProjectRoute(
      asAdmin({
        headers: idem('idem-other-0123456789'),
        body: { name: 'A', createdBy: USER_A_SUB },
      }),
      h.deps,
    );
    expect(smuggled.statusCode).toBe(400);
    expect(h.ports.db.items().filter((i) => String(i['SK']) === 'META')).toHaveLength(0);
  });

  it('a repeated Idempotency-Key replays the response and creates one project', async () => {
    const h = harness();
    const first = await createProjectRoute(
      asAdmin({ headers: idem(), body: { name: 'A' } }),
      h.deps,
    );
    h.ports.clock.advanceSeconds(5);
    const second = await createProjectRoute(
      asAdmin({ headers: idem(), body: { name: 'A' } }),
      h.deps,
    );
    expect(second.statusCode).toBe(201);
    expect(second.body).toBe(first.body);
    expect(h.ports.db.items().filter((i) => i['SK'] === 'META')).toHaveLength(1);
  });

  it('converges on the existing item when a retry reuses the reserved projectId', async () => {
    const h = harness();
    const first = await createProjectRoute(
      asAdmin({ headers: idem(), body: { name: 'A' } }),
      h.deps,
    );
    const projectId = String(json(first)['projectId']);
    // Simulate a lost completion: the record is IN_PROGRESS with an expired lock.
    const idemItem = h.ports.db.items().find((i) => String(i['PK']).startsWith('IDEMP#'));
    expect(idemItem).toBeDefined();
    await h.ports.db.update(
      { PK: String(idemItem?.['PK']), SK: String(idemItem?.['SK']) },
      { set: { state: 'IN_PROGRESS', lockExpiresAt: 1, reserved: { projectId } } },
    );
    h.ports.clock.advanceSeconds(120);
    const retry = await createProjectRoute(
      asAdmin({ headers: idem(), body: { name: 'A' } }),
      h.deps,
    );
    expect(retry.statusCode).toBe(201);
    expect(json(retry)['projectId']).toBe(projectId);
    expect(h.ports.db.items().filter((i) => i['SK'] === 'META')).toHaveLength(1);
  });
});

describe('GET /projects (Requirements 8.3 to 8.5, 8.7)', () => {
  async function threeProjects() {
    const h = harness();
    await seedProject(h, P1, T1);
    await seedProject(h, P2, T2);
    await seedProject(h, P3, T3);
    return h;
  }

  it('an Admin sees every project, newest first (8.3)', async () => {
    const h = await threeProjects();
    const res = await listProjectsRoute(asAdmin({}), h.deps);
    expect(res.statusCode).toBe(200);
    const body = json(res);
    expect((body['items'] as { projectId: string }[]).map((p) => p.projectId)).toEqual([
      P3,
      P2,
      P1,
    ]);
    expect(body['nextCursor']).toBeNull();
  });

  it('members A and B see only their own projects (8.4, 8.7)', async () => {
    const h = await threeProjects();
    await seedMember(h, P1, T1, USER_A_SUB);
    await seedMember(h, P3, T3, USER_A_SUB);
    await seedMember(h, P2, T2, USER_B_SUB);
    const a = await listProjectsRoute(asRole('simtj-scenario-runner', USER_A_SUB), h.deps);
    const b = await listProjectsRoute(asRole('simtj-player', USER_B_SUB), h.deps);
    const ids = (r: typeof a) =>
      (json(r)['items'] as { projectId: string }[]).map((p) => p.projectId);
    expect(ids(a)).toEqual([P3, P1]);
    expect(ids(b)).toEqual([P2]);
  });

  it('a user with no membership sees an empty list, not an error', async () => {
    const h = await threeProjects();
    const res = await listProjectsRoute(asRole('simtj-player', USER_A_SUB), h.deps);
    expect(res.statusCode).toBe(200);
    expect(json(res)).toEqual({ items: [], nextCursor: null });
  });

  it('drops a project that vanished or is deleting (8.4, 29.10)', async () => {
    const h = await threeProjects();
    await seedMember(h, P1, T1, USER_A_SUB);
    await seedMember(h, P2, T2, USER_A_SUB);
    await seedMember(h, 'prj-01gone', T3, USER_A_SUB); // membership without a project
    await h.ports.db.update(projectKey(P2), { set: { deleting: true } });
    const res = await listProjectsRoute(asRole('simtj-scenario-runner', USER_A_SUB), h.deps);
    expect((json(res)['items'] as { projectId: string }[]).map((p) => p.projectId)).toEqual([P1]);
  });

  it('pages with limit and an opaque cursor for Admin and for a member', async () => {
    const h = await threeProjects();
    for (const [p, t] of [
      [P1, T1],
      [P2, T2],
      [P3, T3],
    ] as const) {
      await seedMember(h, p, t, USER_A_SUB);
    }
    for (const call of [
      (q: Record<string, string>) => listProjectsRoute(asAdmin({ query: q }), h.deps),
      (q: Record<string, string>) =>
        listProjectsRoute(asRole('simtj-scenario-runner', USER_A_SUB, { query: q }), h.deps),
    ]) {
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 5; i += 1) {
        const res = await call({ limit: '2', ...(cursor === undefined ? {} : { cursor }) });
        expect(res.statusCode).toBe(200);
        const body = json(res);
        seen.push(...(body['items'] as { projectId: string }[]).map((p) => p.projectId));
        if (body['nextCursor'] === null) break;
        cursor = body['nextCursor'] as string;
      }
      expect(seen).toEqual([P3, P2, P1]);
    }
  });

  it.each([['0'], ['51'], ['abc'], ['-1']])(
    'limit=%s gives 400 VALIDATION_ERROR (boundary)',
    async (limit) => {
      const h = await threeProjects();
      const res = await listProjectsRoute(asAdmin({ query: { limit } }), h.deps);
      expect(res.statusCode).toBe(400);
      expect(json(res)['code']).toBe('VALIDATION_ERROR');
    },
  );

  it('accepts the bounds limit=1 and limit=50', async () => {
    const h = await threeProjects();
    for (const limit of ['1', '50']) {
      const res = await listProjectsRoute(asAdmin({ query: { limit } }), h.deps);
      expect(res.statusCode).toBe(200);
    }
  });

  it('a cursor issued to another caller, or malformed, gives 400 (8.5)', async () => {
    const h = await threeProjects();
    const page = await listProjectsRoute(asAdmin({ query: { limit: '1' } }), h.deps);
    const cursor = String(json(page)['nextCursor']);
    const other = await listProjectsRoute(
      asRole('simtj-admin', USER_B_SUB, { query: { cursor } }),
      h.deps,
    );
    expect(other.statusCode).toBe(400);
    expect(json(other)['code']).toBe('VALIDATION_ERROR');
    const bad = await listProjectsRoute(asAdmin({ query: { cursor: 'not-a-cursor' } }), h.deps);
    expect(bad.statusCode).toBe(400);
  });

  it('an Admin cursor is refused on the member partition of the same caller', async () => {
    const h = await threeProjects();
    await seedMember(h, P1, T1, ADMIN_SUB);
    const page = await listProjectsRoute(asAdmin({ query: { limit: '1' } }), h.deps);
    const cursor = String(json(page)['nextCursor']);
    // Same sub, different role: the partition differs, so the cursor must not be accepted.
    const res = await listProjectsRoute(
      asRole('simtj-player', ADMIN_SUB, { query: { cursor } }),
      h.deps,
    );
    expect(res.statusCode).toBe(400);
  });
});

describe('GET /projects/{projectId} (Requirement 8.6)', () => {
  it('returns the Project to an Admin and to a member', async () => {
    const h = harness();
    await seedProject(h, P1, T1);
    await seedMember(h, P1, T1, USER_A_SUB);
    const admin = await getProjectRoute(asAdmin({ path: { projectId: P1 } }), h.deps);
    expect(admin.statusCode).toBe(200);
    expect(json(admin)).toMatchObject({ projectId: P1, createdBy: ADMIN_SUB, createdAt: T1 });
    const member = await getProjectRoute(
      asRole('simtj-player', USER_A_SUB, { path: { projectId: P1 } }),
      h.deps,
    );
    expect(member.statusCode).toBe(200);
  });

  it('a non-member and an unknown project both get the single 404', async () => {
    const h = harness();
    await seedProject(h, P1, T1);
    const nonMember = await getProjectRoute(
      asRole('simtj-scenario-admin', USER_B_SUB, { path: { projectId: P1 } }),
      h.deps,
    );
    const unknown = await getProjectRoute(asAdmin({ path: { projectId: 'prj-nope' } }), h.deps);
    expect(nonMember.statusCode).toBe(404);
    expect(unknown.statusCode).toBe(404);
    expect(json(nonMember)['message']).toBe(json(unknown)['message']);
  });

  it('a deleting project is 404 even for an Admin (29.10)', async () => {
    const h = harness();
    await seedProject(h, P1, T1, { deleting: true });
    const res = await getProjectRoute(asAdmin({ path: { projectId: P1 } }), h.deps);
    expect(res.statusCode).toBe(404);
  });

  it('a malformed projectId gives 400', async () => {
    const h = harness();
    const res = await getProjectRoute(asAdmin({ path: { projectId: 'PRJ_1' } }), h.deps);
    expect(res.statusCode).toBe(400);
  });
});
