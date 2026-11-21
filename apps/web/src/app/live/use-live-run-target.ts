// Resolves what the live page needs to draw the network: the run's `networkRevisionId` and
// `status` (GET /runs/{runId}) and the `areaId` of its scenario (a run does not carry one).
// Two reads, in sequence. Nothing is guessed: a failure of either is returned as an error.
import type { ContractOf } from '@simtj/contracts';
import { useCallback, useEffect, useState } from 'react';
import { liveRunGet, liveScenarioGet } from '../../shared/api/live-endpoints';
import type { ClientError } from '../../shared/api/types';
import { useApiClient } from '../../shared/api/use-api-client';

export interface LiveRunTarget {
  readonly areaId: string;
  readonly networkRevisionId: string;
  readonly status: ContractOf<'Run'>['status'];
}

export type LiveRunTargetState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly error: ClientError }
  | { readonly kind: 'ready'; readonly target: LiveRunTarget };

export function useLiveRunTarget(
  projectId: string,
  runId: string,
): { readonly state: LiveRunTargetState; readonly reload: () => void } {
  const client = useApiClient();
  const [state, setState] = useState<LiveRunTargetState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: 'loading' });
    const settle = (next: LiveRunTargetState): void => {
      if (!controller.signal.aborted) setState(next);
    };
    void (async () => {
      const run = await client.send(liveRunGet, { params: { runId }, signal: controller.signal });
      if (!run.ok) {
        settle({ kind: 'error', error: run.error });
        return;
      }
      const scenario = await client.send(liveScenarioGet, {
        params: { projectId, scenarioId: run.data.scenarioId },
        signal: controller.signal,
      });
      if (!scenario.ok) {
        settle({ kind: 'error', error: scenario.error });
        return;
      }
      settle({
        kind: 'ready',
        target: {
          areaId: scenario.data.areaId,
          networkRevisionId: run.data.networkRevisionId,
          status: run.data.status,
        },
      });
    })();
    return () => {
      controller.abort();
    };
  }, [client, projectId, runId, attempt]);

  return { state, reload };
}
