// Run session (Requirements 9.1 to 9.5, 13.3, 13.12, 15.7). `GET /runs/{runId}` runs first; the
// Chunk_Loader is opened by the view only for a SUCCEEDED run with `resultManifestS3Key` (9.1).
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import { useApiClient } from '../../../shared';
import type { ApiClient } from '../../../shared/api/api-client';
import type { ClientError } from '../../../shared/api/types';
import type { ClientLogger } from '../../../shared/logging/types';
import { useLogger } from '../../../shared/logging/use-logger';
import type { PlaybackFailure, Run } from '../chunks/types';
import { runsGet } from '../endpoints';
import { buildPlaybackLog } from '../logging';
import {
  initialSession,
  playbackSessionReducer,
  type PlaybackSession,
  type SessionAction,
} from './playback-session';

const TERMINAL_FAILURES = new Set(['FAILED', 'CANCELLED']);

export interface LoadRunDeps {
  api: ApiClient;
  logger: ClientLogger;
  correlationId: string;
  /** `run.replay` is granted (13.12). */
  canReplay: boolean;
}

/** Calls `GET /runs/{runId}` and dispatches `runLoaded` or `runFailed` (9.5). */
export async function loadRun(
  deps: LoadRunDeps,
  runId: string,
  dispatch: (a: SessionAction) => void,
  signal?: AbortSignal,
): Promise<Run | null> {
  const result = await deps.api.send(runsGet, {
    params: { runId },
    correlationId: deps.correlationId,
    ...(signal === undefined ? {} : { signal }),
  });
  if (signal?.aborted === true) return null;
  if (!result.ok) {
    logForbidden(deps, result.error, runId);
    dispatch({ type: 'runFailed', error: result.error });
    return null;
  }
  dispatch({ type: 'runLoaded', run: result.data });
  return result.data;
}

function logForbidden(deps: LoadRunDeps, error: ClientError, runId: string): void {
  if (error.envelope.code === 'FORBIDDEN' && deps.canReplay) {
    deps.logger.log(
      buildPlaybackLog('PLAYBACK_FORBIDDEN', {
        runId,
        correlationId: deps.correlationId,
        httpStatus: error.status ?? undefined,
      } as Parameters<typeof buildPlaybackLog>[1]),
    );
  }
}

/**
 * Maps a failure of `Chunk_Loader.open()` or of a later chunk fetch to a session action (8.5, 8.7,
 * 9.5, 13.12). A 404 at any point ends the session and the caller drops cache and URLs (PB-15).
 */
export function dispatchFailure(
  deps: LoadRunDeps,
  runId: string,
  failure: PlaybackFailure,
  dispatch: (a: SessionAction) => void,
): void {
  if (failure.kind === 'api') {
    logForbidden(deps, failure.error, runId);
    dispatch({ type: 'runFailed', error: failure.error });
    return;
  }
  dispatch({
    type: 'replayInvalid',
    category: failure.category,
    correlationId: failure.correlationId,
  });
}

export interface RunSession {
  session: PlaybackSession;
  dispatch: (a: SessionAction) => void;
  /** Repeats `GET /runs/{runId}` once (a live terminal FAILED or CANCELLED, or "Open replay"). */
  refetch: () => Promise<Run | null>;
  /** "Open replay": re-runs `GET /runs/{runId}` and the 9.1 gate before any `/results` call (15.7). */
  openReplay: () => Promise<void>;
  deps: LoadRunDeps;
}

export function useRunSession(
  runId: string | null,
  correlationId: string,
  canReplay: boolean,
): RunSession {
  const api = useApiClient();
  const logger = useLogger();
  const [session, dispatch] = useReducer(playbackSessionReducer, undefined, initialSession);
  // One object per distinct input: consumers list `deps` in hook dependencies, so a fresh object on
  // every render would restart their effects (the roads load did, and never finished).
  const stable = useMemo<LoadRunDeps>(
    () => ({ api, logger, correlationId, canReplay }),
    [api, logger, correlationId, canReplay],
  );
  const deps = useRef<LoadRunDeps>(stable);
  deps.current = stable;

  useEffect(() => {
    if (runId === null || !canReplay) return undefined;
    const controller = new AbortController();
    void loadRun(deps.current, runId, dispatch, controller.signal);
    return () => {
      controller.abort();
    };
  }, [runId, canReplay]);

  const refetch = useCallback(async (): Promise<Run | null> => {
    if (runId === null) return null;
    return loadRun(deps.current, runId, dispatch);
  }, [runId]);

  const openReplay = useCallback(async (): Promise<void> => {
    if (runId === null) return;
    dispatch({ type: 'openReplay' });
    await loadRun(deps.current, runId, dispatch);
  }, [runId]);

  return { session, dispatch, refetch, openReplay, deps: deps.current };
}

export const isLiveTerminalFailure = (status: string | null): boolean =>
  status !== null && TERMINAL_FAILURES.has(status);
