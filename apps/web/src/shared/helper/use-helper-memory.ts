// Memory list and clear for the AI Helper. Memory is context only and never a source of numbers.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiClient } from '../api/api-client';
import type { ClientError } from '../api/types';
import { newIdempotencyKey } from '../ids';
import {
  buildMemoryListQuery,
  helperMemoryClear,
  helperMemoryList,
  type HelperMemoryRecord,
} from './helper-endpoints';

export interface UseHelperMemory {
  readonly records: readonly HelperMemoryRecord[];
  readonly nextCursor: string | null;
  readonly loading: boolean;
  readonly clearing: boolean;
  /** True after the first successful load. */
  readonly loaded: boolean;
  readonly error: ClientError | null;
  readonly selected: ReadonlySet<string>;
  readonly toggle: (memoryId: string) => void;
  readonly reload: () => void;
  readonly loadMore: () => void;
  readonly clearSelected: () => Promise<number | null>;
  readonly clearAll: () => Promise<number | null>;
}

export function useHelperMemory(args: {
  client: ApiClient;
  projectId: string;
  /** Loads when true; the first time the memory section opens. */
  active: boolean;
}): UseHelperMemory {
  const { client, projectId, active } = args;
  const [records, setRecords] = useState<readonly HelperMemoryRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<ClientError | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const mounted = useRef(true);
  const generation = useRef(0);
  const latest = useRef({ client, projectId });
  latest.current = { client, projectId };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async (cursor: string | null): Promise<void> => {
    const { client: api, projectId: pid } = latest.current;
    const mine = ++generation.current;
    setLoading(true);
    setError(null);
    const built = buildMemoryListQuery({ projectId: pid, ...(cursor === null ? {} : { cursor }) });
    if (!built.ok) {
      setLoading(false);
      return;
    }
    const result = await api.send(helperMemoryList, {
      params: { projectId: pid },
      query: built.query,
    });
    if (!mounted.current || mine !== generation.current) return;
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setLoaded(true);
    setNextCursor(result.data.nextCursor);
    setRecords((prev) =>
      cursor === null ? result.data.records : [...prev, ...result.data.records],
    );
    if (cursor === null) setSelected(new Set());
  }, []);

  useEffect(() => {
    if (active) void load(null);
  }, [active, projectId, load]);

  const clear = useCallback(
    async (ids: readonly string[] | null): Promise<number | null> => {
      const { client: api, projectId: pid } = latest.current;
      setClearing(true);
      setError(null);
      const idempotencyKey = newIdempotencyKey();
      const body =
        ids === null
          ? { projectId: pid, scope: 'ALL' as const, idempotencyKey }
          : { projectId: pid, scope: 'SELECTED' as const, recordIds: [...ids], idempotencyKey };
      const result = await api.send(helperMemoryClear, {
        params: { projectId: pid },
        body,
        idempotencyKey,
      });
      if (!mounted.current) return null;
      setClearing(false);
      if (!result.ok) {
        setError(result.error);
        return null;
      }
      await load(null);
      return result.data.deletedCount;
    },
    [load],
  );

  const toggle = useCallback((memoryId: string): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(memoryId)) next.delete(memoryId);
      else next.add(memoryId);
      return next;
    });
  }, []);

  return {
    records,
    nextCursor,
    loading,
    clearing,
    loaded,
    error,
    selected,
    toggle,
    reload: () => {
      void load(null);
    },
    loadMore: () => {
      if (nextCursor !== null) void load(nextCursor);
    },
    clearSelected: () => (selected.size === 0 ? Promise.resolve(null) : clear([...selected])),
    clearAll: () => clear(null),
  };
}
