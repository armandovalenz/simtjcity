// View mode switch (Requirement 19). Switching 2D and 3D changes only `mode`: time,
// play intent, speed, Repeat, run, scenario version and selection carry over.
import type { PlaybackSpeed } from './constants.js';

export type ViewMode = '2d' | '3d';

export interface ReplaySwitchState {
  mode: ViewMode;
  timeTicks: number;
  playIntent: boolean;
  speed: PlaybackSpeed;
  loop: boolean;
  runId: string | null;
  scenarioVersionId: string | null;
  selectedFeature: { kind: 'edge' | 'junction'; id: string } | null;
}

/** Returns a new state with only `mode` replaced, or `s` itself when the mode is unchanged. */
export function switchViewMode(s: ReplaySwitchState, mode: ViewMode): ReplaySwitchState {
  return s.mode === mode ? s : { ...s, mode };
}
