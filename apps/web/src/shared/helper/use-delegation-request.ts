// Polls one delegated planning or evaluation request for the Delegation card. The card never holds
// a Lambda open: it reads the request every DELEGATION_POLL_INTERVAL_MS until the status is
// terminal, the user stops waiting, or reads keep failing. A failed read is not a failed request.
import type { HelperDelegationTarget } from '@simtj/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiClient } from '../api/api-client';
import {
  DELEGATION_MAX_READ_FAILURES,
  DELEGATION_POLL_INTERVAL_MS,
  delegationCardState,
  isPolling,
  type DelegationCardState,
  type DelegationView,
} from './delegation-model';
import { helperEvaluationRequestGet, helperPlanningRequestGet } from './helper-endpoints';

export interface UseDelegationRequest {
  readonly state: DelegationCardState;
  readonly view: DelegationView | null;
  /** Stop waiting. The request keeps running; there is no cancel route. */
  readonly stop: () => void;
  /** Start reading again after `STOPPED` or `READ_FAILED`. */
  readonly resume: () => void;
}

export function useDelegationRequest(args: {
  readonly client: ApiClient;
  readonly projectId: string;
  readonly target: HelperDelegationTarget;
  readonly requestId: string;
  readonly intervalMs?: number;
}): UseDelegationRequest {
  const { client, projectId, target, requestId, intervalMs = DELEGATION_POLL_INTERVAL_MS } = args;
  const [view, setView] = useState<DelegationView | null>(null);
  const [stopped, setStopped] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  // Bumped by `resume` so the effect starts a fresh loop.
  const [epoch, setEpoch] = useState(0);
  const latestClient = useRef(client);
  latestClient.current = client;

  const state = delegationCardState({ status: view?.status ?? null, stopped, readFailed });
  const polling = isPolling(state);

  useEffect(() => {
    if (!polling) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const controller = new AbortController();
    const read = async (): Promise<void> => {
      const params = { projectId, requestId };
      const result =
        target === 'planning'
          ? await latestClient.current.send(helperPlanningRequestGet, {
              params,
              signal: controller.signal,
            })
          : await latestClient.current.send(helperEvaluationRequestGet, {
              params,
              signal: controller.signal,
            });
      if (cancelled) return;
      if (!result.ok) {
        failures += 1;
        if (failures >= DELEGATION_MAX_READ_FAILURES) {
          setReadFailed(true);
          return;
        }
      } else {
        failures = 0;
        setView(result.data);
        // A terminal status stops the loop through `state`; do not schedule another read.
        if (result.data.status !== 'QUEUED' && result.data.status !== 'RUNNING') return;
      }
      timer = setTimeout(() => void read(), intervalMs);
    };
    void read();
    return () => {
      cancelled = true;
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [polling, projectId, requestId, target, intervalMs, epoch]);

  const stop = useCallback((): void => {
    setStopped(true);
  }, []);
  const resume = useCallback((): void => {
    setStopped(false);
    setReadFailed(false);
    setEpoch((n) => n + 1);
  }, []);
  return { state, view, stop, resume };
}
