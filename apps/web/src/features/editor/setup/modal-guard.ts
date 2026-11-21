// Single-modal rule (scenario-setup-ux R3.1 to R3.3). The editor never shows more than one modal
// dialog at a time. Every dialog asks this guard for the slot. The first to ask gets it; later
// requests wait in order and are granted when the slot is released. Pure and synchronous.
//
// The four dialogs of the design inventory: `conflict` (save conflict, including its inline
// "discard changes?" step), `guard` (discard unsaved changes), `demandSwitch` and `buildConfirm`.
export const MODAL_IDS = ['conflict', 'guard', 'demandSwitch', 'buildConfirm'] as const;
export type ModalId = (typeof MODAL_IDS)[number];
export interface ModalGuard {
  /** Asks for the slot. Returns true when `id` now holds it. */
  request(id: ModalId): boolean;
  /** Gives the slot back, or leaves the queue. The next waiting dialog gets the slot. */
  release(id: ModalId): void;
  /** The dialog that may be open now, or null. */
  holder(): ModalId | null;
  subscribe(listener: () => void): () => void;
}
export function createModalGuard(): ModalGuard {
  const queue: ModalId[] = [];
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const l of listeners) l();
  };
  return {
    request(id) {
      if (!queue.includes(id)) {
        queue.push(id);
        notify();
      }
      return queue[0] === id;
    },
    release(id) {
      const at = queue.indexOf(id);
      if (at === -1) return;
      queue.splice(at, 1);
      notify();
    },
    holder: () => queue[0] ?? null,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
