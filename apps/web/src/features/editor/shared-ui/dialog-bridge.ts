// The small external store behind "map links inside a dialog" (scenario-setup-ux, modal lists).
// A dialog that hands the screen to the map leaves a "Back to {dialog}" target here; the floating
// chip (`BackChip`) shows it, and pressing it files a reopen request that the dialog's own card
// consumes. A view setting, not editing state, so it stays out of the session (like
// `map/gateway-focus.ts`). Pure apart from the module-level state.
import { useSyncExternalStore } from 'react';

export interface BackTarget {
  /** Which dialog to reopen, for example `entrances`. */
  readonly dialog: string;
  /** The words of "Back to {label}". */
  readonly label: string;
  /** The row that held the link, so the reopened dialog focuses it. */
  readonly rowKey: string | null;
  /** Changes on every request so a repeat of the same target is still a new event. */
  readonly nonce: number;
}
export interface ReopenRequest {
  readonly dialog: string;
  readonly rowKey: string | null;
  readonly nonce: number;
}

let nonce = 0;
let back: BackTarget | null = null;
let reopen: ReopenRequest | null = null;
const listeners = new Set<() => void>();
const emit = (): void => {
  for (const fn of listeners) fn();
};
const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export function setBackTarget(target: Omit<BackTarget, 'nonce'>): void {
  nonce += 1;
  back = { ...target, nonce };
  emit();
}
export function clearBackTarget(): void {
  if (back === null) return;
  back = null;
  emit();
}
/** The chip was pressed: drop it and ask the dialog's owner to open again. */
export function requestReopen(): void {
  if (back === null) return;
  nonce += 1;
  reopen = { dialog: back.dialog, rowKey: back.rowKey, nonce };
  back = null;
  emit();
}
export function consumeReopen(): void {
  if (reopen === null) return;
  reopen = null;
  emit();
}
/** Test hook: forget everything between tests. */
export function resetDialogBridge(): void {
  back = null;
  reopen = null;
  emit();
}

export function useBackTarget(): BackTarget | null {
  return useSyncExternalStore(
    subscribe,
    () => back,
    () => null,
  );
}
/** The pending reopen request for `dialog`, or null. */
export function useReopenRequest(dialog: string): ReopenRequest | null {
  const current = useSyncExternalStore(
    subscribe,
    () => reopen,
    () => null,
  );
  return current?.dialog === dialog ? current : null;
}
