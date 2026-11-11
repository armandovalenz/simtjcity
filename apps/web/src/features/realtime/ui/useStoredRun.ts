// `useStoredRun(runId)` (A-12): `GET /runs/{runId}` once per panel open. No polling; `retry` is a
// user action after a failed read.
import type { Run } from '@simtj/contracts';
import { useCallback, useEffect, useState } from 'react';
import { useApiClient, type ClientError } from '../../../shared';
import { runsGet } from '../endpoints';

export type StoredRunState =
  { kind: 'loading' } | { kind: 'ready'; run: Run } | { kind: 'error'; error: ClientError };

export function useStoredRun(runId: string | undefined): {
  state: StoredRunState;
  retry: () => void;
} {
  const api = useApiClient();
  const [state, setState] = useState<StoredRunState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (runId === undefined) return undefined;
    let cancelled = false;
    setState({ kind: 'loading' });
    void api.send(runsGet, { params: { runId } }).then((result) => {
      if (cancelled) return;
      setState(
        result.ok ? { kind: 'ready', run: result.data } : { kind: 'error', error: result.error },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [api, runId, attempt]);
  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);
  return { state, retry };
}
