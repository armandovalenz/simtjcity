// Roads for the Road_Guard (every replay, Requirement 30), the highlight, edge names and the 1.7
// membership check, fetched once per network revision while `enabled`. A 404 from the scenario or
// the artifact endpoint ends the session as not found (PB-15).
import { useEffect, useState } from 'react';
import { useApiClient } from '../../../shared';
import type { PlaybackFailure, Run } from '../chunks/types';
import { scenariosGet } from '../endpoints';
import { loadRoads, type RoadsIndex } from './roads';

export function useRoads(
  run: Run | null,
  enabled: boolean,
  fetchFn: typeof fetch,
  correlationId: string,
  onFailure: (f: PlaybackFailure) => void,
): RoadsIndex | null {
  const api = useApiClient();
  const [roads, setRoads] = useState<{ key: string; index: RoadsIndex } | null>(null);
  const key = run === null ? null : `${run.projectId}/${run.scenarioId}/${run.networkRevisionId}`;

  useEffect(() => {
    if (!enabled || run === null || key === null || roads?.key === key) return undefined;
    const controller = new AbortController();
    const isAborted = (): boolean => controller.signal.aborted;
    void (async () => {
      const scenario = await api.send(scenariosGet, {
        params: { projectId: run.projectId, scenarioId: run.scenarioId },
        correlationId,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (!scenario.ok) {
        onFailure({ kind: 'api', error: scenario.error });
        return;
      }
      const result = await loadRoads(
        api,
        fetchFn,
        {
          projectId: run.projectId,
          areaId: scenario.data.areaId,
          networkRevisionId: run.networkRevisionId,
          correlationId,
        },
        controller.signal,
      );
      if (isAborted()) return;
      if (result.ok) setRoads({ key, index: { ...result.roads, areaId: scenario.data.areaId } });
      else onFailure(result.failure);
    })();
    return () => {
      controller.abort();
    };
    // `roads?.key` is read to skip a refetch for the same revision.
  }, [api, enabled, run, key, fetchFn, correlationId, onFailure, roads?.key]);

  return roads?.key === key ? roads.index : null;
}
