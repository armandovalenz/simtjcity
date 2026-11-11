// Playback session reducer (Requirements 7.5, 8.5, 8.7, 9.1 to 9.3, 9.5, 11.3, 13.12, 15.7).
// Pure: the output feeds `derivePlaybackView`. It holds no clock or chunk data, so a "Reload 3D
// view" remount keeps the session (PB-9).
import type { PlaybackFailureCategory } from '../chunks/types';
import type { Run, RunResultsView } from '../chunks/types';
import type { ClientError } from '../../../shared/api/types';
import type { ReplayState, RunView } from '@simtj/playback';

export interface PlaybackSession {
  run: Run | null;
  runView: RunView;
  /** The API error behind `runView.kind === 'error'`, shown through the Error_Presenter. */
  error: ClientError | null;
  replay: ReplayState;
  results: RunResultsView | null;
  /** Why the replay is invalid, with the correlation ID to show (8.5, 8.7). */
  invalid: { category: PlaybackFailureCategory; correlationId: string } | null;
  replayReadyReceived: boolean;
  /** The user chose "Open replay" after a live session (15.7). */
  opening: boolean;
  lastTelemetryAtMs: number | null;
  contextLost: boolean;
}

export type SessionAction =
  | { type: 'runLoaded'; run: Run }
  | { type: 'runFailed'; error: ClientError }
  | { type: 'resultsLoaded'; view: RunResultsView }
  | { type: 'replayInvalid'; category: PlaybackFailureCategory; correlationId: string }
  | { type: 'telemetry'; atMs: number }
  | { type: 'replayReady' }
  | { type: 'openReplay' }
  | { type: 'contextLost' }
  | { type: 'contextReloaded' };

export function initialSession(): PlaybackSession {
  return {
    run: null,
    runView: { kind: 'none' },
    error: null,
    replay: 'idle',
    results: null,
    invalid: null,
    replayReadyReceived: false,
    opening: false,
    lastTelemetryAtMs: null,
    contextLost: false,
  };
}

const replayable = (run: Run): boolean =>
  run.status === 'SUCCEEDED' && run.resultManifestS3Key !== undefined;

export function playbackSessionReducer(s: PlaybackSession, a: SessionAction): PlaybackSession {
  switch (a.type) {
    case 'runLoaded': {
      const canReplay = replayable(a.run);
      // A verification failure stays until the user leaves; a refetch must not revive the replay.
      if (s.replay === 'invalid' && s.run?.runId === a.run.runId) {
        return {
          ...s,
          run: a.run,
          runView: { kind: 'run', status: a.run.status, hasManifestKey: canReplay },
        };
      }
      // A live session that just finished waits for "Open replay" (7.5, 15.7).
      const waitsForUser = s.replayReadyReceived && !s.opening;
      let replay: ReplayState = 'idle';
      if (canReplay && !waitsForUser) replay = s.replay === 'ready' ? 'ready' : 'loading';
      return {
        ...s,
        run: a.run,
        runView: { kind: 'run', status: a.run.status, hasManifestKey: canReplay },
        error: null,
        replay,
        invalid: null,
      };
    }
    case 'runFailed':
      // Any failure, a 404 NOT_FOUND included, clears the replay state (9.5, PB-15).
      return {
        ...s,
        run: null,
        runView: { kind: 'error' },
        error: a.error,
        replay: 'idle',
        results: null,
        invalid: null,
      };
    case 'resultsLoaded':
      return { ...s, results: a.view, replay: s.replay === 'invalid' ? 'invalid' : 'ready' };
    case 'replayInvalid':
      return {
        ...s,
        replay: 'invalid',
        invalid: { category: a.category, correlationId: a.correlationId },
      };
    case 'telemetry':
      return { ...s, lastTelemetryAtMs: a.atMs };
    case 'replayReady':
      return { ...s, replayReadyReceived: true };
    case 'openReplay':
      return {
        ...s,
        opening: true,
        replay: s.run !== null && replayable(s.run) ? 'loading' : s.replay,
      };
    case 'contextLost':
      return { ...s, contextLost: true };
    case 'contextReloaded':
      return { ...s, contextLost: false };
  }
}
