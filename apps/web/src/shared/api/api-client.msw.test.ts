// @vitest-environment node
// MSW's Node interceptors need Node's own AbortSignal, so this file runs in the node environment.
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import invalidProject from '../../../../../packages/contracts/fixtures/invalid/project/deleting-string.json';
import deletionRecord from '../../../../../packages/contracts/fixtures/valid/project-deletion-record/1.0.0/deleting.json';
import membership from '../../../../../packages/contracts/fixtures/valid/project-membership/1.0.0/member.json';
import project from '../../../../../packages/contracts/fixtures/valid/project/1.0.0/example-project.json';
import { REQUEST_TIMEOUT_MS } from './api-client';
import {
  membersAdd,
  projectsCreate,
  projectsDelete,
  projectsGet,
  projectsList,
} from './shell-endpoints';
import { TEST_API_BASE_URL, TEST_USER_SUB, createTestApi } from './testing';

const BASE = TEST_API_BASE_URL;
const server = setupServer();

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' });
});
afterEach(() => {
  server.resetHandlers();
  vi.useRealTimers();
});
afterAll(() => {
  server.close();
});

const realFetch: typeof fetch = (input, init) => fetch(input, init);

describe('Api_Client with recorded boundary responses', () => {
  it('accepts a valid document and rejects an invalid one with VALIDATION_ERROR and no data', async () => {
    server.use(
      http.get(`${BASE}/projects/prj-demo`, () => HttpResponse.json(project)),
      http.get(`${BASE}/projects/prj-bad`, () => HttpResponse.json(invalidProject)),
    );
    const { client } = createTestApi({ fetchFn: realFetch });
    const ok = await client.send(projectsGet, { params: { projectId: 'prj-demo' } });
    expect(ok.ok).toBe(true);
    const bad = await client.send(projectsGet, { params: { projectId: 'prj-bad' } });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.envelope.code).toBe('VALIDATION_ERROR');
  });

  it('ends the session on the gateway 401 body', async () => {
    server.use(
      http.get(`${BASE}/projects/prj-demo`, () =>
        HttpResponse.json({ message: 'Unauthorized' }, { status: 401 }),
      ),
    );
    const api = createTestApi({ fetchFn: realFetch });
    const result = await api.client.send(projectsGet, { params: { projectId: 'prj-demo' } });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.envelope.code).toBe('UNAUTHENTICATED');
    expect(api.endSessionCalls).toEqual(['expired']);
    expect(api.sleeps).toEqual([]);
  });

  it('retries the gateway 429 body and then succeeds', async () => {
    let hits = 0;
    server.use(
      http.get(`${BASE}/projects/prj-demo`, () => {
        hits += 1;
        return hits === 1
          ? HttpResponse.json({ message: 'Too Many Requests' }, { status: 429 })
          : HttpResponse.json(project);
      }),
    );
    const api = createTestApi({ fetchFn: realFetch });
    const result = await api.client.send(projectsGet, { params: { projectId: 'prj-demo' } });
    expect(result.ok).toBe(true);
    expect(hits).toBe(2);
    expect(api.sleeps).toHaveLength(1);
  });

  it('retries a 503 three times, then logs API_RETRY_EXHAUSTED', async () => {
    let hits = 0;
    server.use(
      http.get(`${BASE}/projects/prj-demo`, () => {
        hits += 1;
        return HttpResponse.json({ message: 'Service Unavailable' }, { status: 503 });
      }),
    );
    const api = createTestApi({ fetchFn: realFetch });
    const result = await api.client.send(projectsGet, { params: { projectId: 'prj-demo' } });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.envelope.code).toBe('SERVICE_UNAVAILABLE');
    expect(hits).toBe(4);
    expect(api.sleeps).toHaveLength(3);
    expect(api.logger.entries.filter((e) => e.event === 'API_RETRY_EXHAUSTED')).toHaveLength(1);
  });

  it('times out an attempt after 30 s (fake clock) and reports SERVICE_UNAVAILABLE', async () => {
    vi.useFakeTimers();
    let hits = 0;
    server.use(
      http.get(`${BASE}/projects/prj-demo`, () => {
        hits += 1;
        return new Promise<Response>(() => undefined);
      }),
    );
    const api = createTestApi({ fetchFn: realFetch });
    const pending = api.client.send(projectsGet, { params: { projectId: 'prj-demo' } });
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 4 + 1000);
    const result = await pending;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.envelope.code).toBe('SERVICE_UNAVAILABLE');
      expect(result.error.source).toBe('network');
    }
    expect(hits).toBe(4);
  });

  it('accepts members.add with 201 and with 200', async () => {
    let status = 201;
    server.use(
      http.post(`${BASE}/projects/prj-demo/members`, () =>
        HttpResponse.json(membership, { status }),
      ),
    );
    const { client } = createTestApi({ fetchFn: realFetch });
    const args = { params: { projectId: 'prj-demo' }, body: { email: 'member@example.com' } };
    const created = await client.send(membersAdd, args);
    expect(created.ok && created.status).toBe(201);
    status = 200;
    const existing = await client.send(membersAdd, args);
    expect(existing.ok && existing.status).toBe(200);
  });

  it('accepts projects.delete with 202 and 200', async () => {
    let status = 202;
    server.use(
      http.delete(`${BASE}/projects/prj-demo`, () => HttpResponse.json(deletionRecord, { status })),
    );
    const { client } = createTestApi({ fetchFn: realFetch });
    const args = {
      params: { projectId: 'prj-demo' },
      idempotencyKey: '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f',
    };
    expect((await client.send(projectsDelete, args)).ok).toBe(true);
    status = 200;
    expect((await client.send(projectsDelete, args)).ok).toBe(true);
  });

  it('serves a cached list once and refetches after a write invalidates it', async () => {
    let listHits = 0;
    server.use(
      http.get(`${BASE}/projects`, () => {
        listHits += 1;
        return HttpResponse.json({ items: [project], nextCursor: null });
      }),
      http.post(`${BASE}/projects`, () => HttpResponse.json(project, { status: 201 })),
    );
    const { client } = createTestApi({ fetchFn: realFetch });
    await client.send(projectsList, { query: { limit: 20 } });
    await client.send(projectsList, { query: { limit: 20 } });
    expect(listHits).toBe(1);
    const created = await client.send(projectsCreate, { body: { name: 'New study' } });
    expect(created.ok).toBe(true);
    await client.send(projectsList, { query: { limit: 20 } });
    expect(listHits).toBe(2);
  });

  it('does not cache a response that arrives after the session ended', async () => {
    let listHits = 0;
    const holder: { api?: ReturnType<typeof createTestApi> } = {};
    server.use(
      http.get(`${BASE}/projects`, () => {
        listHits += 1;
        // Sign out while the request is in flight.
        holder.api?.setSession({ role: null, claims: null });
        return HttpResponse.json({ items: [project], nextCursor: null });
      }),
    );
    const api = createTestApi({ fetchFn: realFetch });
    holder.api = api;
    const first = await api.client.send(projectsList, { query: { limit: 20 } });
    expect(first.ok).toBe(true);
    api.setSession({ role: 'simtj-admin', claims: { userSub: TEST_USER_SUB } });
    await api.client.send(projectsList, { query: { limit: 20 } });
    expect(listHits).toBe(2);
  });
});
