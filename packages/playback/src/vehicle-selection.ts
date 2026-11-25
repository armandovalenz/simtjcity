// Vehicle selection (Requirement 27). Pure rules: which vehicles can be selected, how the selection
// relates to the follow mode, and how the live values on the selection card are shown.
//
// Selection lives OUTSIDE the Camera_Mode reducer on purpose. The reducer's properties (21.13, 22.1,
// 22.8, 22.10, 22.12) say what ends or starts a follow; a selection is a separate fact that survives
// a drag, a pan, a focus view and a seek that removes the vehicle. Adding it to the reducer would
// make every one of those transitions answer a second question. `syncSelection` is the only link:
// following implies selected, and nothing implies the other way round.
import type { CameraModeState } from './camera-mode.js';
import { groupKeyFor, type GroupKey } from './grouper.js';

/** Vehicle groups a user can select: cars (`passenger`, `taxi`) and motorcycles (27.1). */
export const SELECTABLE_GROUP_KEYS: readonly GroupKey[] = ['passenger', 'taxi', 'motorcycle'];

const SELECTABLE = new Set<GroupKey>(SELECTABLE_GROUP_KEYS);

/** True for a car or a motorcycle; every other type, including unknown ones, is not selectable (27.1). */
export function isSelectableVehicleType(vehicleType: string): boolean {
  return SELECTABLE.has(groupKeyFor(vehicleType));
}

/** The icon of a selected vehicle: a motorbike for motorcycles, a car otherwise (27.7). */
export function selectionIconFor(vehicleType: string): 'motorbike' | 'car' {
  return groupKeyFor(vehicleType) === 'motorcycle' ? 'motorbike' : 'car';
}

export interface SelectionState {
  /** The selected vehicle, or `null`. */
  readonly vehicleId: string | null;
  /** Whether the vehicle exists at the clock time. */
  readonly present: boolean;
  /** The vehicle left the scene while it was followed, and has not been announced as back yet. */
  readonly lostWhileFollowing: boolean;
}

export const NO_SELECTION: SelectionState = Object.freeze({
  vehicleId: null,
  present: true,
  lostWhileFollowing: false,
});

export type SelectionEvent =
  | { type: 'select'; vehicleId: string }
  | { type: 'clear' }
  | { type: 'presence'; present: boolean; following: boolean }
  /** The "back in the scene" notice was shown; it is not shown twice for one absence. */
  | { type: 'returnAcknowledged' };

export function reduceSelection(s: SelectionState, e: SelectionEvent): SelectionState {
  switch (e.type) {
    case 'select':
      return s.vehicleId === e.vehicleId && s.present && !s.lostWhileFollowing
        ? s
        : { vehicleId: e.vehicleId, present: true, lostWhileFollowing: false };
    case 'clear':
      return s.vehicleId === null ? s : NO_SELECTION;
    case 'presence':
      if (s.vehicleId === null || s.present === e.present) return s;
      return e.present
        ? { ...s, present: true }
        : { ...s, present: false, lostWhileFollowing: s.lostWhileFollowing || e.following };
    case 'returnAcknowledged':
      return s.lostWhileFollowing ? { ...s, lostWhileFollowing: false } : s;
  }
}

/** Following implies selected (27.5): a follow target that is not selected becomes selected. */
export function syncSelection(s: SelectionState, mode: CameraModeState): SelectionState {
  return mode.mode === 'follow' && s.vehicleId !== mode.vehicleId
    ? reduceSelection(s, { type: 'select', vehicleId: mode.vehicleId })
    : s;
}

export type SelectionCardState = 'none' | 'selected' | 'following' | 'absent';

/** What the card shows: selected, following, or "not in the scene at this time" (27.13). */
export function selectionCardState(s: SelectionState, mode: CameraModeState): SelectionCardState {
  if (s.vehicleId === null) return 'none';
  if (!s.present) return 'absent';
  return mode.mode === 'follow' && mode.vehicleId === s.vehicleId ? 'following' : 'selected';
}

/** True when the offered "Resume" should be shown: the vehicle is back after a followed absence. */
export function shouldOfferResume(s: SelectionState): boolean {
  return s.vehicleId !== null && s.present && s.lostWhileFollowing;
}

const KMH_PER_MPS = 3.6;

export interface SpeedDisplay {
  mps: number;
  kmh: number;
}

/** Speed rounded to one decimal in m/s and km/h; a non-finite or negative speed shows as 0 (27.7). */
export function speedDisplay(speedMps: number): SpeedDisplay {
  const v = Number.isFinite(speedMps) && speedMps > 0 ? speedMps : 0;
  return { mps: Math.round(v * 10) / 10, kmh: Math.round(v * KMH_PER_MPS * 10) / 10 };
}

/** Wall time between text updates of the card's live values (4 Hz, 27.10). */
export const SELECTION_TEXT_INTERVAL_MS = 250;

/** True when the live text is due: never updated, or at least one interval ago (27.10). */
export function textUpdateDue(
  lastAtMs: number | null,
  nowMs: number,
  intervalMs: number = SELECTION_TEXT_INTERVAL_MS,
): boolean {
  return lastAtMs === null || !(nowMs - lastAtMs < intervalMs);
}
