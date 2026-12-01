// useRoads load stability: re-renders with new `run`, callback and fetch identities never abort and
// restart the in-flight scenario GET -> presign -> S3 chain (the dev "Preparing the road network…"
// loop); only a new network revision key or `enabled` starts a new load. FAKE API and fetch.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeFetch, createTestApi, jsonResponse } from '../../../shared/api/testing';
import { ApiClientProvider } from '../../../shared/api/use-api-client';
import type { PlaybackFailure, Run } from '../chunks/types';
import { CORRELATION_ID, fakeRun } from '../testing/fixtures';
import { useRoads } from './use-roads';
afterEach(cleanup);

const ROADS_URL = 'https://fixture.invalid/roads.geojson?X-Amz-Signature=fake0000';
const ROADS = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'e1',
      properties: { kind: 'edge', laneCount: 2 },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-117.032, 32.51789],
          [-116.95, 32.51789],
        ],
      },
    },
  ],
};
interface Gate {
  promise: Promise<void>;
  open: () => void;
}
function gate(): Gate {
  let open = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}
/** Each stage waits on its gate, so re-renders can land while the load is in flight. */
function setup(o: { scenarioStatus?: number } = {}) {
  const gates = { scenario: gate(), presign: gate(), object: gate() };
  const api = createFakeFetch(async (call) => {
    if (call.url.includes('/artifacts/roads')) {
      await gates.presign.promise;
      return jsonResponse(200, {
        role: 'roads',
        url: ROADS_URL,
        expiresAt: '2099-01-01T00:00:00Z',
      });
    }
    if (call.url.includes('/scenarios/')) {
      await gates.scenario.promise;
      if (o.scenarioStatus !== undefined && o.scenarioStatus !== 200) {
        return jsonResponse(o.scenarioStatus, {
          code: 'NOT_FOUND',
          message: 'x',
          correlationId: CORRELATION_ID,
          retryable: false,
        });
      }
      return jsonResponse(200, {
        schemaVersion: '1.0.0',
        scenarioId: 'scn-fixture-zona-rio',
        projectId: 'prj-fixture-zona-rio',
        areaId: 'area-fixture-zona-rio',
        networkRevisionId: fakeRun().networkRevisionId,
        name: 'Baseline',
        headVersionId: 'v000001',
        createdBy: '11111111-2222-3333-4444-555555555555',
        createdAt: '2026-11-11T09:00:00Z',
      });
    }
    return jsonResponse(404);
  });
  const objectCalls: string[] = [];
  const makeObjectFetch = (): typeof fetch => async (input) => {
    objectCalls.push(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    await gates.object.promise;
    return new Response(JSON.stringify(ROADS), { status: 200 });
  };
  const { client } = createTestApi({ fetchFn: api.fetchFn });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiClientProvider client={client}>{children}</ApiClientProvider>
  );
  const count = (part: string): number => api.calls.filter((c) => c.url.includes(part)).length;
  return { gates, api, objectCalls, makeObjectFetch, wrapper, count };
}
interface Props {
  run: Run | null;
  enabled: boolean;
  fetchFn: typeof fetch;
  onFailure: (f: PlaybackFailure) => void;
}
const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

describe('useRoads load stability', () => {
  it('loads once across many re-renders with new run, onFailure and fetchFn identities', async () => {
    const s = setup();
    const { result, rerender } = renderHook(
      (p: Props) => useRoads(p.run, p.enabled, p.fetchFn, CORRELATION_ID, p.onFailure),
      {
        wrapper: s.wrapper,
        initialProps: {
          run: fakeRun(),
          enabled: true,
          fetchFn: s.makeObjectFetch(),
          onFailure: vi.fn(),
        },
      },
    );
    const churn = (times: number): void => {
      for (let i = 0; i < times; i += 1) {
        rerender({
          run: fakeRun(),
          enabled: true,
          fetchFn: s.makeObjectFetch(),
          onFailure: vi.fn(),
        });
      }
    };
    await flush();
    churn(25); // while the scenario GET is in flight
    s.gates.scenario.open();
    await flush();
    churn(25); // while the presign is in flight
    s.gates.presign.open();
    await flush();
    churn(25); // while the S3 fetch is in flight
    s.gates.object.open();
    await waitFor(() => {
      expect(result.current).not.toBeNull();
    });
    churn(10); // after it resolved: no refetch for the same revision
    await flush();
    expect(s.count('/scenarios/')).toBe(1);
    expect(s.count('/artifacts/roads')).toBe(1);
    expect(s.objectCalls).toEqual([ROADS_URL]);
    expect(result.current?.areaId).toBe('area-fixture-zona-rio');
    expect(result.current?.byKey.has('edge:e1')).toBe(true);
  });

  it('refetches for a new network revision key', async () => {
    const s = setup();
    s.gates.scenario.open();
    s.gates.presign.open();
    s.gates.object.open();
    const fetchFn = s.makeObjectFetch();
    const onFailure = vi.fn();
    const { result, rerender } = renderHook(
      (p: { run: Run }) => useRoads(p.run, true, fetchFn, CORRELATION_ID, onFailure),
      { wrapper: s.wrapper, initialProps: { run: fakeRun() } },
    );
    await waitFor(() => {
      expect(result.current).not.toBeNull();
    });
    rerender({ run: fakeRun({ networkRevisionId: 'net-fixture-zona-rio-v2' }) });
    expect(result.current).toBeNull();
    await waitFor(() => {
      expect(result.current).not.toBeNull();
    });
    expect(s.count('/scenarios/')).toBe(2);
    expect(s.count('/artifacts/roads')).toBe(2);
    expect(s.objectCalls).toHaveLength(2);
    expect(s.api.calls.some((c) => c.url.includes('net-fixture-zona-rio-v2'))).toBe(true);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('makes no request while disabled, and loads once enabled', async () => {
    const s = setup();
    s.gates.scenario.open();
    s.gates.presign.open();
    s.gates.object.open();
    const fetchFn = s.makeObjectFetch();
    const { result, rerender } = renderHook(
      (p: { enabled: boolean }) => useRoads(fakeRun(), p.enabled, fetchFn, CORRELATION_ID, vi.fn()),
      { wrapper: s.wrapper, initialProps: { enabled: false } },
    );
    await flush();
    expect(s.api.calls).toHaveLength(0);
    rerender({ enabled: true });
    await waitFor(() => {
      expect(result.current).not.toBeNull();
    });
    expect(s.count('/scenarios/')).toBe(1);
  });

  it('reports a scenario 404 to the latest onFailure, once, and stays null (PB-15)', async () => {
    const s = setup({ scenarioStatus: 404 });
    const fetchFn = s.makeObjectFetch();
    const first = vi.fn();
    const latest = vi.fn();
    const { result, rerender } = renderHook(
      (p: { onFailure: (f: PlaybackFailure) => void }) =>
        useRoads(fakeRun(), true, fetchFn, CORRELATION_ID, p.onFailure),
      { wrapper: s.wrapper, initialProps: { onFailure: first } },
    );
    await flush();
    rerender({ onFailure: latest });
    s.gates.scenario.open();
    await waitFor(() => {
      expect(latest).toHaveBeenCalledTimes(1);
    });
    expect(first).not.toHaveBeenCalled();
    expect(latest.mock.calls[0]?.[0]).toMatchObject({
      kind: 'api',
      error: { status: 404, envelope: { code: 'NOT_FOUND' } },
    });
    expect(result.current).toBeNull();
    expect(s.count('/scenarios/')).toBe(1);
    expect(s.count('/artifacts/roads')).toBe(0);
  });
});
