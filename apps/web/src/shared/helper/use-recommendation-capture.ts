// Stores the recommendations of a finished delegated request, once. The Helper_API route is
// idempotent, so a second tab or a retry returns the same record. A failed capture never hides the
// result: the card still shows its recommendations, with a note that they were not saved.
import type { HelperDelegationTarget } from '@simtj/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiClient } from '../api/api-client';
import {
  helperEvaluationRecommendationCapture,
  helperPlanningRecommendationCapture,
  type StoredRecommendation,
} from './helper-endpoints';

export type CaptureState = 'IDLE' | 'SAVING' | 'SAVED' | 'FAILED';

export interface UseRecommendationCapture {
  readonly state: CaptureState;
  readonly record: StoredRecommendation | null;
  readonly retry: () => void;
}

export function useRecommendationCapture(args: {
  readonly client: ApiClient;
  readonly projectId: string;
  readonly target: HelperDelegationTarget;
  readonly requestId: string;
  /** True once the request succeeded and its result has recommendations. */
  readonly enabled: boolean;
}): UseRecommendationCapture {
  const { client, projectId, target, requestId, enabled } = args;
  const [state, setState] = useState<CaptureState>('IDLE');
  const [record, setRecord] = useState<StoredRecommendation | null>(null);
  const [epoch, setEpoch] = useState(0);
  const latestClient = useRef(client);
  latestClient.current = client;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setState('SAVING');
    const params = { projectId, requestId };
    const call =
      target === 'planning'
        ? latestClient.current.send(helperPlanningRecommendationCapture, { params })
        : latestClient.current.send(helperEvaluationRecommendationCapture, { params });
    void call.then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setRecord(result.data);
        setState('SAVED');
      } else {
        setState('FAILED');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, projectId, requestId, target, epoch]);

  const retry = useCallback((): void => {
    setEpoch((n) => n + 1);
  }, []);
  return { state, record, retry };
}
