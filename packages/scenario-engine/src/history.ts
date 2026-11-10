// Edit_History (5.1 to 5.4): the stacks of previous and undone patch sets. Pure value functions.
import type { PatchSet } from '@simtj/contracts';

export const MAX_UNDO_ENTRIES = 200;

export interface EditHistory {
  readonly past: readonly PatchSet[];
  readonly future: readonly PatchSet[];
}

export const emptyHistory: EditHistory = Object.freeze({ past: [], future: [] });

/** Pushes the state before an edit, clears the redo stack and drops the oldest past 200. */
export function record(history: EditHistory, previous: PatchSet): EditHistory {
  return { past: [...history.past, previous].slice(-MAX_UNDO_ENTRIES), future: [] };
}

export function undo(
  history: EditHistory,
  current: PatchSet,
): { history: EditHistory; patchSet: PatchSet } | null {
  const previous = history.past[history.past.length - 1];
  if (previous === undefined) return null;
  return {
    history: { past: history.past.slice(0, -1), future: [current, ...history.future] },
    patchSet: previous,
  };
}

export function redo(
  history: EditHistory,
  current: PatchSet,
): { history: EditHistory; patchSet: PatchSet } | null {
  const next = history.future[0];
  if (next === undefined) return null;
  return {
    history: {
      past: [...history.past, current].slice(-MAX_UNDO_ENTRIES),
      future: history.future.slice(1),
    },
    patchSet: next,
  };
}
