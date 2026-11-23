// Scene mode and transit message (Requirements 10.5, 13.2 to 13.4). Two small total functions.
export type SceneMode = 'STATES' | 'POLES_ONLY' | 'NO_SIGNALS' | 'ABSENT';

export interface SceneModeInput {
  readonly geometry: 'present' | 'absent';
  /** `undefined`: the manifest does not record it. `[]`: exported, no signalized junction. */
  readonly signalStateKeys: readonly string[] | undefined;
  readonly signalsVerified: boolean;
}

export function deriveSceneMode(i: SceneModeInput): SceneMode {
  if (i.geometry === 'absent') return 'ABSENT';
  if (i.signalStateKeys === undefined) return 'POLES_ONLY';
  if (i.signalStateKeys.length === 0) return 'NO_SIGNALS';
  return i.signalsVerified ? 'STATES' : 'POLES_ONLY';
}

export type TransitMessage = 'noTransitLines' | 'transitUndetermined' | 'transitNoBusRan' | 'none';

export interface TransitInput {
  readonly transitRouteCount: number | undefined;
  readonly busVehiclesSeen: boolean;
}

/**
 * Count 0 gives `noTransitLines` unless a bus was seen (contradictory data: the vehicles are real,
 * so `none`). Only a count of exactly 0 can give `noTransitLines` (13.8).
 */
export function transitMessage(i: TransitInput): TransitMessage {
  if (i.busVehiclesSeen) return 'none';
  if (i.transitRouteCount === undefined) return 'transitUndetermined';
  if (i.transitRouteCount === 0) return 'noTransitLines';
  return 'transitNoBusRan';
}

/** True for the contradictory case that the caller logs once as `PLAYBACK_TRANSIT_INCONSISTENT`. */
export function transitInconsistent(i: TransitInput): boolean {
  return i.transitRouteCount === 0 && i.busVehiclesSeen;
}
