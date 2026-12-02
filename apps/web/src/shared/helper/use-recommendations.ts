// The project's durable recommendations for the Spín panel. They come from the `Recommendation`
// records, not from the Helper Memory, so they stay listed after the memory entries expire or are
// cleared (spin-agent-delegation requirements 20 and 21).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiClient } from '../api/api-client';
import type { ClientError } from '../api/types';
import {
  helperRecommendationDelete,
  helperRecommendationList,
  type StoredRecommendation,
} from './helper-endpoints';

export interface UseRecommendations {
  readonly records: readonly StoredRecommendation[];
  readonly nextCursor: string | null;
  readonly loading: boolean;
  readonly loaded: boolean;
  readonly error: ClientError | null;
  /** The record being deleted, if any. */
  readonly deleting: string | null;
  readonly reload: () => void;
  readonly loadMore: () => void;
  /** Resolves true when the record is gone. */
  readonly remove: (recommendationId: string) => Promise<boolean>;
}

export function useRecommendations(args: {
  readonly client: ApiClient;
  readonly projectId: string;
  readonly active: boolean;
}): UseRecommendations {
  const { client, projectId, active } = args;
  const [records, setRecords] = useState<readonly StoredRecommendation[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<ClientError | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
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
    const result = await api.send(helperRecommendationList, {
      params: { projectId: pid },
      ...(cursor === null ? {} : { query: { cursor } }),
    });
    if (!mounted.current || mine !== generation.current) return;
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setLoaded(true);
    setNextCursor(result.data.nextCursor);
    setRecords((prev) => (cursor === null ? result.data.items : [...prev, ...result.data.items]));
  }, []);

  useEffect(() => {
    if (active) void load(null);
  }, [active, projectId, load]);

  const remove = useCallback(async (recommendationId: string): Promise<boolean> => {
    const { client: api, projectId: pid } = latest.current;
    setDeleting(recommendationId);
    setError(null);
    const result = await api.send(helperRecommendationDelete, {
      params: { projectId: pid, recommendationId },
    });
    if (!mounted.current) return false;
    setDeleting(null);
    if (!result.ok) {
      setError(result.error);
      return false;
    }
    setRecords((prev) => prev.filter((r) => r.recommendationId !== recommendationId));
    return true;
  }, []);

  return {
    records,
    nextCursor,
    loading,
    loaded,
    error,
    deleting,
    reload: () => {
      void load(null);
    },
    loadMore: () => {
      if (nextCursor !== null) void load(nextCursor);
    },
    remove,
  };
}
