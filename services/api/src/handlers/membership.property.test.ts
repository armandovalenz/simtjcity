import fc from 'fast-check';
import { MAX_NAME_LENGTH, ROLES } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_SUB,
  USER_A_SUB,
  USER_B_SUB,
  asAdmin,
  asRole,
  harness,
  json,
  seedMember,
  seedProject,
} from '../../test/support/harness.js';
import { addMemberRoute, listMembersRoute, putMemberRoute } from './membership.js';

const T1 = '2026-01-01T00:00:00.000Z';
const P1 = 'prj-01aaaa';

describe('membership properties', () => {
  // Property 16: Repeated member additions leave exactly one membership item
  // Validates: Requirements 22.6, 22.5
  it('Property 16: repeated PUT and POST for one user and project leave exactly one membership item (Validates: Requirements 22.6, 22.5)', async () => {
    const step = fc.record({
      via: fc.constantFrom('PUT', 'POST-sub', 'POST-email'),
      caller: fc.constantFrom(ADMIN_SUB, USER_B_SUB),
      keyIndex: fc.integer({ min: 0, max: 3 }),
      advanceSeconds: fc.integer({ min: 0, max: 90_000 }),
    });
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 12 }), async (steps) => {
        const h = harness();
        await seedProject(h, P1, T1);
        h.ports.cognito.addUser({
          username: USER_A_SUB,
          userSub: USER_A_SUB,
          email: 'ana@example.test',
        });
        h.ports.cognito.setGroups(USER_A_SUB, ['simtj-player']);
        let firstBody: string | undefined;
        // (caller, key) -> { request kind, status } of the first answer: a replay returns it verbatim.
        const keyed = new Map<string, { via: string; status: number; at: number }>();
        let elapsed = 0;
        for (const s of steps) {
          h.ports.clock.advanceSeconds(s.advanceSeconds);
          elapsed += s.advanceSeconds;
          const path = { projectId: P1, userSub: USER_A_SUB };
          const key = `idem-key-${String(s.keyIndex)}-0123456789`;
          const res =
            s.via === 'PUT'
              ? await putMemberRoute(asRole('simtj-admin', s.caller, { path }), h.deps)
              : await addMemberRoute(
                  asRole('simtj-admin', s.caller, {
                    path: { projectId: P1 },
                    headers: { 'idempotency-key': key },
                    body:
                      s.via === 'POST-sub'
                        ? { userSub: USER_A_SUB }
                        : { email: 'ana@example.test' },
                  }),
                  h.deps,
                );
          const recorded = s.via === 'PUT' ? undefined : keyed.get(`${s.caller}|${key}`);
          // A record lives 86,400 s (12.5); after that the key counts as absent.
          const seen =
            recorded !== undefined && elapsed - recorded.at <= 86_400 ? recorded : undefined;
          if (seen !== undefined && seen.via !== s.via) {
            // The same key with a different body is refused by design.
            expect(res.statusCode).toBe(409);
            expect(json(res)['code']).toBe('IDEMPOTENCY_CONFLICT');
            continue;
          }
          if (seen !== undefined) {
            expect(res.statusCode).toBe(seen.status); // replay
          } else if (firstBody === undefined) {
            expect(res.statusCode).toBe(201);
          } else {
            expect(res.statusCode).toBe(200);
          }
          if (s.via !== 'PUT' && seen === undefined) {
            keyed.set(`${s.caller}|${key}`, { via: s.via, status: res.statusCode, at: elapsed });
          }
          firstBody ??= res.body;
          // 22.5: addedBy and addedAt never change after the first write.
          expect(res.body).toBe(firstBody);
        }
        const items = h.ports.db.items().filter((it) => String(it['SK']).startsWith('MEMBER#'));
        expect(items).toHaveLength(firstBody === undefined ? 0 : 1);
      }),
    );
  });

  // Property 32: The member list equals a reference model of the Cognito pool
  // Validates: Requirements 22.16, 22.10, 22.13, 22.14
  it('Property 32: the member list equals a reference model of the Cognito pool (Validates: Requirements 22.16, 22.10, 22.13, 22.14)', async () => {
    const RANK: Record<string, number> = {
      'simtj-admin': 4,
      'simtj-scenario-admin': 3,
      'simtj-scenario-runner': 2,
      'simtj-player': 1,
    };
    const tooLong = 'N'.repeat(MAX_NAME_LENGTH + 1);
    const cognitoUser = fc.oneof(
      fc.constant({ present: false as const }),
      fc.record({
        present: fc.constant(true as const),
        email: fc.constantFrom('', 'ana@example.test', 'bob@example.test', 'Not Lowercase@X'),
        name: fc.constantFrom(undefined, 'Ana', 'Bob Fixture', tooLong),
        groups: fc.subarray([...ROLES, 'unrelated-group']),
      }),
    );
    const pool = fc.uniqueArray(fc.tuple(fc.uuid(), cognitoUser), {
      maxLength: 12,
      selector: ([sub]) => sub,
    });
    await fc.assert(
      fc.asyncProperty(pool, async (members) => {
        const h = harness();
        await seedProject(h, P1, T1);
        for (const [sub, user] of members) {
          await seedMember(h, P1, T1, sub);
          if (!user.present) continue;
          h.ports.cognito.addUser({
            username: sub,
            userSub: sub,
            email: user.email,
            ...(user.name === undefined ? {} : { name: user.name }),
          });
          h.ports.cognito.setGroups(sub, user.groups);
        }
        const res = await listMembersRoute(
          asAdmin({ path: { projectId: P1 }, query: { limit: '100' } }),
          h.deps,
        );
        expect(res.statusCode).toBe(200);
        const validEmail = (e: string) => e === 'ana@example.test' || e === 'bob@example.test';
        const expected = [...members]
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) // membership items are in SK (userSub) order
          .map(([sub, user]) => ({
            userSub: sub,
            email: user.present && validEmail(user.email) ? user.email : null,
            displayName:
              user.present && user.name !== undefined && user.name !== tooLong ? user.name : null,
            role: user.present
              ? (user.groups
                  .filter((g) => g in RANK)
                  .sort((a, b) => (RANK[b] ?? 0) - (RANK[a] ?? 0))[0] ?? null)
              : null,
            addedBy: ADMIN_SUB,
            addedAt: '2026-01-02T00:00:00.000Z',
          }));
        expect(json(res)).toEqual({ items: expected, nextCursor: null });
      }),
    );
  });
});
