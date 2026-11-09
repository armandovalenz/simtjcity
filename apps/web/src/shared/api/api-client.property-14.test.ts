import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createFakeFetch, createTestApi, jsonResponse } from './testing';
import {
  SHELL_ENDPOINTS,
  membersAdd,
  projectsCreate,
  projectsGet,
  usersAdd,
} from './shell-endpoints';

const ALLOWED = new Set(['Authorization', 'X-Correlation-Id', 'Idempotency-Key', 'Content-Type']);
const marker = fc.stringMatching(/^[a-z]{12,20}$/);

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 14: Requests carry no user identity except the access token and the two target emails
  it('Property 14: Requests carry no user identity except the access token and the two target emails (Validates: Requirements 1.15, 7.2, 15.13)', async () => {
    // Only members.add and users.add are marked as sending a target email.
    const flagged = Object.entries(SHELL_ENDPOINTS)
      .filter(([, e]) => e.sendsTargetEmail === true)
      .map(([name]) => name)
      .sort();
    expect(flagged).toEqual(['members.add', 'users.add']);

    await fc.assert(
      fc.asyncProperty(
        marker,
        marker,
        marker,
        fc.uuid(),
        async (ownName, ownEmailLocal, projectName, sub) => {
          const ownEmail = `${ownEmailLocal}@own.example.invalid`;
          const { fetchFn, calls } = createFakeFetch(() => jsonResponse(500, { message: 'stop' }));
          const { client } = createTestApi({
            fetchFn,
            userSub: sub,
            token: () => 'opaque-access-token',
          });
          // The session claims hold a name and an email in the app; the client must not be able to send them.
          await client.send(projectsGet, { params: { projectId: 'prj-a' } });
          await client.send(projectsCreate, { body: { name: projectName } });
          await client.send(membersAdd, {
            params: { projectId: 'prj-a' },
            body: { email: 'target@other.example.invalid' },
          });
          await client.send(usersAdd, {
            body: { email: 'target2@other.example.invalid', role: 'simtj-player' },
          });
          expect(calls.length).toBeGreaterThanOrEqual(4);
          for (const call of calls) {
            for (const name of Object.keys(call.headers)) expect(ALLOWED.has(name)).toBe(true);
            const haystack = `${call.url}\n${call.body ?? ''}\n${JSON.stringify(call.headers)}`;
            expect(haystack).not.toContain(ownName);
            expect(haystack).not.toContain(ownEmail);
            // The user's own sub is not sent either.
            expect(haystack).not.toContain(sub);
            // An email appears only in the two flagged endpoints' bodies.
            const hasEmail = haystack.includes('@');
            const isFlagged = call.url.endsWith('/members') || call.url.endsWith('/admin/users');
            expect(hasEmail).toBe(isFlagged && call.method === 'POST');
          }
        },
      ),
    );
  });
});
