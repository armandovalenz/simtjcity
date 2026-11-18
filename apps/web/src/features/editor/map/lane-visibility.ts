// Whether closed and non-vehicle lanes are drawn (hidden by default, Requirement 26.3). A tiny
// external store, so the checkbox in the side column and the overlay on the map agree without
// putting a view setting into the editing session state.
import { useSyncExternalStore } from 'react';

let visible = false;
const listeners = new Set<() => void>();

export function setAuxLanesVisible(next: boolean): void {
  if (next === visible) return;
  visible = next;
  for (const fn of listeners) fn();
}

const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export function useAuxLanesVisible(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => visible,
    () => false,
  );
}
