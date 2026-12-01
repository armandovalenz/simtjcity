// Roads for the Road_Guard (every replay, Requirement 30), the highlight, edge names and the 1.7
// membership check, fetched once per network revision while `enabled`. A 404 from the scenario or
// the artifact endpoint ends the session as not found (PB-15).
import { useEffect, useRef, useState } from 'react';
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

  // Latest-ref: the load reads these at call time, so a new identity on a re-render (a new `run`
  // object with the same ids, a new callback) never aborts and restarts the in-flight load. Only
  // `enabled` and `key` start or stop it.
  const latest = useRef({ run, api, fetchFn, correlationId, onFailure });
  latest.current = { run, api, fetchFn, correlationId, onFailure };
  const loadedKey = useRef<string | null>(null);
  loadedKey.current = roads?.key ?? null;
  useEffect(() => {
    const { run: current, api: client, fetchFn: fetchNow, correlationId: cid } = latest.current;
    if (!enabled || current === null || key === null || loadedKey.current === key) return undefined;
    const controller = new AbortController();
    const isAborted = (): boolean => controller.signal.aborted;
    void (async () => {
      const scenario = await client.send(scenariosGet, {
        params: { projectId: current.projectId, scenarioId: current.scenarioId },
        correlationId: cid,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (!scenario.ok) {
        latest.current.onFailure({ kind: 'api', error: scenario.error });
        return;
      }
      const result = await loadRoads(
        client,
        fetchNow,
        {
          projectId: current.projectId,
          areaId: scenario.data.areaId,
          networkRevisionId: current.networkRevisionId,
          correlationId: cid,
        },
        controller.signal,
      );
      if (isAborted()) return;
      if (result.ok) setRoads({ key, index: { ...result.roads, areaId: scenario.data.areaId } });
      else latest.current.onFailure(result.failure);
    })();
    return () => {
      controller.abort();
    };
  }, [enabled, key]);
  return roads?.key === key ? roads.index : null;
}
