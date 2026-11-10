// Role view model (Requirements 2.3, 7, 9, 13, 15). Derives everything the
// playback view shows from the role grants, the run, the replay state and the
// live-feed freshness. Pure: the same inputs give the same view.
import type { RunStatus } from '@simtj/contracts';
import { TERMINAL_RUN_STATUSES } from '@simtj/contracts';
import { LIVE_FRESHNESS_MS } from './constants.js';

export interface RoleGrants {
  replay: boolean;
  viewLive: boolean;
  create: boolean;
  save: boolean;
}
export type RunView =
  | { kind: 'none' }
  | { kind: 'error' }
  | { kind: 'run'; status: RunStatus; hasManifestKey: boolean };
export type ReplayState = 'idle' | 'loading' | 'ready' | 'invalid';

export interface PlaybackViewInputs {
  roleKnown: boolean;
  grants: RoleGrants;
  run: RunView;
  replay: ReplayState;
  telemetryFresh: boolean;
  replayReadyReceived: boolean;
  buildingsAvailable: boolean;
}

export type PlaybackLayer = 'buildings' | 'vehicles' | 'telemetry' | 'highlight';
export type StatusKey =
  | 'forbidden'
  | 'error'
  | 'invalid'
  | 'failed'
  | 'cancelled'
  | 'inProgressLive'
  | 'inProgressNoLive'
  | 'loading'
  | 'noRun'
  | null;
export type NavLink = 'open2d' | 'runSimulation' | 'editIn2d';

export interface PlaybackViewModel {
  layers: ReadonlySet<PlaybackLayer>;
  /** Always exactly one value (7.7). */
  dataMode: 'LIVE' | 'REPLAY' | 'NO_RUN';
  status: StatusKey;
  links: ReadonlySet<NavLink>;
  offerOpenReplay: boolean;
  acceptTelemetry: boolean;
  /** Set only while a live run waits for its first fresh sample (15.8). */
  liveNotice: 'waitingForLiveSamples' | null;
}

const TERMINAL = new Set<string>(TERMINAL_RUN_STATUSES);

/** True when the last sample is less than `LIVE_FRESHNESS_MS` old (7.2). */
export function isTelemetryFresh(lastSampleAtMs: number | null, nowMs: number): boolean {
  if (lastSampleAtMs === null || !Number.isFinite(lastSampleAtMs) || !Number.isFinite(nowMs)) {
    return false;
  }
  return nowMs - lastSampleAtMs < LIVE_FRESHNESS_MS;
}

export function derivePlaybackView(i: PlaybackViewInputs): PlaybackViewModel {
  // Rule 1: no role or no run.replay.
  if (!i.roleKnown || !i.grants.replay) {
    return {
      layers: new Set(),
      dataMode: 'NO_RUN',
      status: 'forbidden',
      links: new Set(),
      offerOpenReplay: false,
      acceptTelemetry: false,
      liveNotice: null,
    };
  }
  // Rule 2: links.
  const links = new Set<NavLink>(['open2d']);
  if (i.grants.create) links.add('runSimulation');
  if (i.grants.save) links.add('editIn2d');
  // Rule 3: buildings, and highlight whenever a run view is shown.
  const layers = new Set<PlaybackLayer>();
  if (i.buildingsAvailable) layers.add('buildings');
  // Rule 4: telemetry is only accepted with run.viewLive.
  const acceptTelemetry = i.grants.viewLive;
  const result = (
    dataMode: PlaybackViewModel['dataMode'],
    status: StatusKey,
    extra: Partial<Pick<PlaybackViewModel, 'offerOpenReplay' | 'liveNotice'>> = {},
  ): PlaybackViewModel => ({
    layers,
    dataMode,
    status,
    links,
    offerOpenReplay: extra.offerOpenReplay ?? false,
    acceptTelemetry,
    liveNotice: extra.liveNotice ?? null,
  });

  if (i.run.kind === 'none') return result('NO_RUN', 'noRun'); // Rule 11
  if (i.run.kind === 'error') return result('NO_RUN', 'error'); // Rule 11
  layers.add('highlight');
  const { status, hasManifestKey } = i.run;

  if (status === 'SUCCEEDED') {
    // Rule 6: an invalid replay shows no vehicles.
    if (i.replay === 'invalid') return result('NO_RUN', 'invalid');
    if (!hasManifestKey) return result('NO_RUN', 'error');
    // Rule 10: a live session that just finished offers "Open replay".
    if (i.replay === 'idle' && acceptTelemetry && i.replayReadyReceived) {
      return result('NO_RUN', null, { offerOpenReplay: true });
    }
    // Rule 5: REPLAY from open, while loading (PB-12); vehicles only once ready.
    if (i.replay === 'ready') {
      layers.add('vehicles');
      return result('REPLAY', null);
    }
    return result('REPLAY', 'loading');
  }
  // Rule 7: failed and cancelled runs show no vehicles.
  if (status === 'FAILED') return result('NO_RUN', 'failed');
  if (status === 'CANCELLED') return result('NO_RUN', 'cancelled');
  // Rule 8 and 9: a non-terminal run.
  if (!acceptTelemetry) return result('NO_RUN', 'inProgressNoLive');
  if (i.telemetryFresh && !i.replayReadyReceived) {
    layers.add('telemetry');
    return result('LIVE', 'inProgressLive');
  }
  return result('NO_RUN', 'inProgressLive', {
    liveNotice: i.replayReadyReceived ? null : 'waitingForLiveSamples',
  });
}

/** True when `status` is terminal (SUCCEEDED, FAILED or CANCELLED). */
export function isTerminalStatus(status: RunStatus | null): boolean {
  return status !== null && TERMINAL.has(status);
}
