// The entrance or exit road the user is pointing at or has focused in the Places list. A tiny
// external store, like `lane-visibility.ts`, so the list row (keyboard and screen-reader twin) and
// the map popover agree without putting a view setting into the editing session (scenario-setup-ux
// R9.3).
import { useSyncExternalStore } from 'react';

export interface FocusedGateway {
  readonly edgeId: string;
  readonly zoneId: string;
}

let current: FocusedGateway | null = null;
const listeners = new Set<() => void>();

export function setFocusedGateway(next: FocusedGateway | null): void {
  if (next?.edgeId === current?.edgeId && next?.zoneId === current?.zoneId) return;
  current = next;
  for (const fn of listeners) fn();
}

const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export function useFocusedGateway(): FocusedGateway | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}
