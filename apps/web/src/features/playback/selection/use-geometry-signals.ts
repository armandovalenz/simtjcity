// The traffic signals of a run's network geometry, for the 2D replay (the 3D replay gets them from
// `SceneModule`, which loads the same document for the ground scene). One load per run, in the
// geometry worker; a missing, invalid or failed document gives `[]` and the selection simply has
// no traffic signals to offer. The presigned URL stays inside `loadSceneGeometry`.
import { useEffect, useState } from 'react';
import { useApiClient, useLogger } from '../../../shared';
import type { Run } from '../chunks/types';
import type { PlaybackDeps } from '../deps';
import { loadSceneGeometry } from '../scene/geometry-loader';
import type { SignalRef } from '../scene/geometry-protocol';

const NONE: readonly SignalRef[] = [];

export function useGeometrySignals(
  run: Run | null,
  areaId: string | undefined,
  enabled: boolean,
  deps: Pick<PlaybackDeps, 'createGeometryWorker' | 'fetchFn'>,
  correlationId: string,
): readonly SignalRef[] {
  const api = useApiClient();
  const logger = useLogger();
  const [signals, setSignals] = useState<{ key: string; list: readonly SignalRef[] } | null>(null);
  const key =
    run === null || areaId === undefined ? null : `${run.runId}/${run.networkRevisionId}/${areaId}`;
  useEffect(() => {
    if (!enabled || run === null || areaId === undefined || key === null) return undefined;
    const port = deps.createGeometryWorker?.();
    if (port === undefined) return undefined;
    const controller = new AbortController();
    void loadSceneGeometry(
      { api, fetchFn: deps.fetchFn, worker: port, logger },
      {
        projectId: run.projectId,
        areaId,
        runId: run.runId,
        networkRevisionId: run.networkRevisionId,
        correlationId,
      },
      controller.signal,
    ).then((result) => {
      if (controller.signal.aborted) return;
      setSignals({ key, list: result.kind === 'ready' ? result.geometry.signals : NONE });
    });
    return () => {
      controller.abort();
      port.terminate();
    };
  }, [enabled, key, api, correlationId]);
  return signals?.key === key ? signals.list : NONE;
}
