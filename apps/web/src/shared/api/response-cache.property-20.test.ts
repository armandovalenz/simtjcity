import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import project from '../../../../../packages/contracts/fixtures/valid/project/1.0.0/example-project.json';
import { cacheKey, createResponseCache, isCacheable } from './response-cache';
import { createFakeFetch, createTestApi, jsonResponse } from './testing';
import { membersList, projectsGet, projectsList, usersList } from './shell-endpoints';

const sub = fc.uuid();

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 20: The response cache never crosses users or survives a session change
  it('Property 20: The response cache never crosses users or survives a session change (Validates: Requirements 1.13, 2.5, 7.6, 17.20)', async () => {
    await fc.assert(
      fc.asyncProperty(sub, sub, async (userA, userB) => {
        fc.pre(userA !== userB);

        // Keys hold the user sub only.
        expect(cacheKey(userA, 'GET', '/projects')).not.toBe(cacheKey(userB, 'GET', '/projects'));

        const { fetchFn, calls } = createFakeFetch(() => jsonResponse(200, project));
        const api = createTestApi({ fetchFn, userSub: userA });
        const args = { params: { projectId: 'prj-demo' } };

        await api.client.send(projectsGet, args);
        await api.client.send(projectsGet, args);
        expect(calls).toHaveLength(1); // second read is a cache hit for the same user

        // Another user never sees the first user's entry.
        api.setSession({ role: 'simtj-admin', claims: { userSub: userB } });
        await api.client.send(projectsGet, args);
        expect(calls).toHaveLength(2);

        // A session change (clearCache) forgets everything.
        api.setSession({ role: 'simtj-admin', claims: { userSub: userA } });
        api.client.clearCache();
        await api.client.send(projectsGet, args);
        expect(calls).toHaveLength(3);

        // /admin/** and /members endpoints are never stored.
        for (const endpoint of [membersList, usersList]) {
          expect(isCacheable(endpoint.method, endpoint.path, true)).toBe(false);
        }
        expect(isCacheable('GET', projectsList.path, projectsList.cache)).toBe(true);
        expect(isCacheable('POST', '/projects', true)).toBe(false);

        // The unit cache: invalidate drops by prefix, clear drops all.
        const cache = createResponseCache<number>();
        cache.set(cacheKey(userA, 'GET', '/projects?limit=5'), 1);
        cache.set(cacheKey(userA, 'GET', '/other'), 2);
        cache.invalidate('/projects');
        expect(cache.get(cacheKey(userA, 'GET', '/projects?limit=5'))).toBeUndefined();
        expect(cache.get(cacheKey(userA, 'GET', '/other'))).toBe(2);
        cache.clear();
        expect(cache.size).toBe(0);
      }),
    );
  });
});
