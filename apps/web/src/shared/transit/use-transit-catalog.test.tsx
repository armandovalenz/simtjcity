// useTransitCatalog against fake API and fake S3 fetches (local fixtures, no network).
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFetch, createTestApi, jsonResponse, TEST_API_BASE_URL } from '../api/testing';
import { ApiClientProvider } from '../api/use-api-client';
import { LoggerProvider } from '../logging/use-logger';
import { collection, routeFeature, terminalFeature } from './transit-fixtures';
import { resetTransitCatalogCache, useTransitCatalog } from './use-transit-catalog';

const NOW = Date.parse('2026-01-01T00:00:00Z');
const FRESH = '2026-01-01T00:15:00Z';
const STALE = '2025-12-31T23:59:00Z';

interface Setup {
  apiPaths: string[];
  s3: ReturnType<typeof vi.fn>;
  wrapper: (props: { children: ReactNode }) => ReactNode;
  logger: ReturnType<typeof createTestApi>['logger'];
}

function setup(options: {
  expiresAt?: (role: string, n: number) => string;
  api?: (role: string, n: number) => Response | null;
  s3Status?: (url: string, n: number) => number;
  routes?: unknown;
  terminals?: unknown;
}): Setup {
  const apiPaths: string[] = [];
  const perRole = new Map<string, number>();
  const fake = createFakeFetch((call) => {
    const role = call.url.slice(call.url.lastIndexOf('/') + 1);
    apiPaths.push(call.url.replace(TEST_API_BASE_URL, ''));
    const n = perRole.get(role) ?? 0;
    perRole.set(role, n + 1);
    const custom = options.api?.(role, n);
    if (custom !== undefined && custom !== null) return custom;
    return jsonResponse(200, {
      role,
      url: `https://s3.example.invalid/${role}/${String(n)}`,
      expiresAt: options.expiresAt?.(role, n) ?? FRESH,
    });
  });
  const test = createTestApi({ fetchFn: fake.fetchFn });
  let s3Calls = 0;
  const s3 = vi.fn((url: string) => {
    const status = options.s3Status?.(url, s3Calls) ?? 200;
    s3Calls += 1;
    const body = url.includes('transitRoutes')
      ? (options.routes ?? collection([routeFeature('r1', 'Op A'), routeFeature('r2', 'Op B')]))
      : (options.terminals ?? collection([terminalFeature('t1', 'Op A')]));
    return Promise.resolve(
      status === 200 ? jsonResponse(200, body) : new Response('denied', { status }),
    );
  });
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <ApiClientProvider client={test.client}>
      <LoggerProvider logger={test.logger}>{children}</LoggerProvider>
    </ApiClientProvider>
  );
  return { apiPaths, s3, wrapper, logger: test.logger };
}

function mount(s: Setup, enabled: boolean) {
  return renderHook(
    ({ on }: { on: boolean }) =>
      useTransitCatalog({
        enabled: on,
        fetchFn: s.s3 as unknown as typeof fetch,
        now: () => NOW,
      }),
    { wrapper: s.wrapper, initialProps: { on: enabled } },
  );
}

beforeEach(() => {
  resetTransitCatalogCache();
});

describe('useTransitCatalog', () => {
  it('requests nothing while the layer is off', () => {
    const s = setup({});
    const { result } = mount(s, false);
    expect(result.current.status).toBe('idle');
    expect(s.apiPaths).toHaveLength(0);
    expect(s.s3).not.toHaveBeenCalled();
  });

  it('loads both files when turned on, with credentials omitted', async () => {
    const s = setup({});
    const { result } = mount(s, true);
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    const data = result.current.data;
    expect(data?.routes.features).toHaveLength(2);
    expect(data?.terminals?.features).toHaveLength(1);
    expect(data?.operators).toEqual(['Op A', 'Op B']);
    expect(data?.catalogVersion).toBe('transit-catalog-0123456789ab');
    expect(s.apiPaths.sort()).toEqual([
      '/transit/catalog/artifacts/transitRoutes',
      '/transit/catalog/artifacts/transitTerminals',
    ]);
    expect(s.s3).toHaveBeenCalledTimes(2);
    for (const call of s.s3.mock.calls) {
      expect(call[1]).toEqual({ credentials: 'omit', method: 'GET' });
    }
  });

  it('maps 503 SERVICE_UNAVAILABLE to the unavailable state', async () => {
    const s = setup({
      api: (role) =>
        role === 'transitRoutes'
          ? jsonResponse(503, {
              code: 'SERVICE_UNAVAILABLE',
              message: 'No catalog.',
              correlationId: 'c-1',
              retryable: true,
            })
          : null,
    });
    const { result } = mount(s, true);
    await waitFor(() => {
      expect(result.current.status).toBe('unavailable');
    });
    expect(result.current.data).toBeNull();
    expect(s.s3).not.toHaveBeenCalledWith(
      expect.stringContaining('transitRoutes'),
      expect.anything(),
    );
  });

  it('maps 404 NOT_FOUND to the unavailable state', async () => {
    const s = setup({
      api: (role) =>
        role === 'transitRoutes'
          ? jsonResponse(404, {
              code: 'NOT_FOUND',
              message: 'Missing.',
              correlationId: 'c-2',
              retryable: false,
            })
          : null,
    });
    const { result } = mount(s, true);
    await waitFor(() => {
      expect(result.current.status).toBe('unavailable');
    });
  });

  it('skips invalid features, counts them and logs only the counts', async () => {
    const s = setup({
      routes: collection([
        routeFeature('r1', 'Op A'),
        routeFeature('bad', 'Op A', {}, { type: 'Point', coordinates: [0, 0] }),
        routeFeature('bad2', 'Op A', { tier: 'x' }),
      ]),
    });
    const { result } = mount(s, true);
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    expect(result.current.data?.routes.features).toHaveLength(1);
    expect(result.current.data?.skippedRoutes).toBe(2);
    const warn = s.logger.entries.find((e) => e.event === 'transit.catalog.skippedFeatures');
    expect(warn).toMatchObject({ level: 'warn', skippedRoutes: 2, skippedTerminals: 0 });
    expect(JSON.stringify(s.logger.entries)).not.toContain('s3.example.invalid');
  });

  it('asks for a fresh URL when the presigned URL is already expired', async () => {
    const s = setup({
      expiresAt: (role, n) => (role === 'transitRoutes' && n === 0 ? STALE : FRESH),
    });
    const { result } = mount(s, true);
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    expect(s.apiPaths.filter((p) => p.endsWith('transitRoutes'))).toHaveLength(2);
    const urls = s.s3.mock.calls.map((c) => c[0] as string);
    expect(urls).toContain('https://s3.example.invalid/transitRoutes/1');
    expect(urls).not.toContain('https://s3.example.invalid/transitRoutes/0');
  });

  it('asks for a fresh URL once when S3 answers 403', async () => {
    const s = setup({
      s3Status: (url) => (url.endsWith('transitRoutes/0') ? 403 : 200),
    });
    const { result } = mount(s, true);
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    expect(s.apiPaths.filter((p) => p.endsWith('transitRoutes'))).toHaveLength(2);
  });

  it('ends in error when S3 keeps answering 403', async () => {
    const s = setup({ s3Status: () => 403 });
    const { result } = mount(s, true);
    await waitFor(() => {
      expect(result.current.status).toBe('error');
    });
    expect(s.apiPaths.filter((p) => p.endsWith('transitRoutes'))).toHaveLength(2);
  });

  it('rejects a malformed file as an error', async () => {
    const s = setup({ routes: { type: 'FeatureCollection', features: [] } });
    const { result } = mount(s, true);
    await waitFor(() => {
      expect(result.current.status).toBe('error');
    });
  });

  it('keeps the routes when only the terminals file is missing', async () => {
    const s = setup({
      api: (role) =>
        role === 'transitTerminals'
          ? jsonResponse(404, {
              code: 'NOT_FOUND',
              message: 'Missing.',
              correlationId: 'c-3',
              retryable: false,
            })
          : null,
    });
    const { result } = mount(s, true);
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    expect(result.current.data?.terminals).toBeNull();
    expect(result.current.data?.routes.features).toHaveLength(2);
  });

  it('serves a later turn-on from the session cache without requests', async () => {
    const s = setup({});
    const { result, rerender } = mount(s, true);
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    const apiBefore = s.apiPaths.length;
    const s3Before = s.s3.mock.calls.length;
    rerender({ on: false });
    rerender({ on: true });
    expect(result.current.status).toBe('ready');
    const second = mount(s, true);
    expect(second.result.current.status).toBe('ready');
    expect(s.apiPaths).toHaveLength(apiBefore);
    expect(s.s3.mock.calls).toHaveLength(s3Before);
  });
});
