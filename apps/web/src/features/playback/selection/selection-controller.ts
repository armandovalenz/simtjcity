// Selection controller: the one store of the replay selection, shared by the map (picking, feature
// state), the panel (list, combobox), the info card and the Helper registration. It is plain
// state with `subscribe`/`snapshot` (for `useSyncExternalStore`); the map never re-renders React
// per frame because nothing here is read from a render loop.
import type { HelperMapFocus } from '@simtj/contracts';
import { EMPTY_INDEX, type SelectionIndex } from './selection-index';
import {
  addItem,
  EMPTY_IDS,
  hasItem,
  isEmpty,
  itemsOf,
  removeItem,
  sameItem,
  type AddOutcome,
  type SelectionIds,
  type SelectionItem,
} from './selection-model';

/** What last changed, for the polite live region. */
export type SelectionEvent =
  | { type: 'added'; item: SelectionItem; total: number }
  | { type: 'selected'; item: SelectionItem }
  | { type: 'removed'; item: SelectionItem; total: number }
  | { type: 'cleared'; count: number }
  | { type: 'capped'; item: SelectionItem };

export interface SelectionSnapshot {
  ids: SelectionIds;
  /** The item the info card describes: the last one selected or chosen from the list. */
  active: SelectionItem | null;
  index: SelectionIndex;
  /** The last change, with a sequence number so the same event twice is announced twice. */
  event: { seq: number; event: SelectionEvent } | null;
  /** Where the camera looks, published at most once a second (see `focus-publisher`). */
  focus: HelperMapFocus | null;
}

export interface SelectionController {
  snapshot: () => SelectionSnapshot;
  subscribe: (listener: () => void) => () => void;
  /** Click (`additive: false`) or shift+click (`additive: true`). Returns what happened. */
  select: (item: SelectionItem, additive: boolean) => AddOutcome;
  remove: (item: SelectionItem) => void;
  clear: () => void;
  setActive: (item: SelectionItem | null) => void;
  setIndex: (index: SelectionIndex | null) => void;
  setFocus: (focus: HelperMapFocus | null) => void;
}

export function createSelectionController(): SelectionController {
  let state: SelectionSnapshot = {
    ids: EMPTY_IDS,
    active: null,
    index: EMPTY_INDEX,
    event: null,
    focus: null,
  };
  let seq = 0;
  const listeners = new Set<() => void>();
  const set = (next: Partial<SelectionSnapshot>, event?: SelectionEvent): void => {
    if (event !== undefined) seq += 1;
    state = {
      ...state,
      ...next,
      ...(event === undefined ? {} : { event: { seq, event } }),
    };
    for (const fn of [...listeners]) fn();
  };
  const activeAfterRemove = (ids: SelectionIds, removed: SelectionItem): SelectionItem | null => {
    if (!sameItem(state.active, removed)) return state.active;
    const rest = itemsOf(ids);
    return rest[rest.length - 1] ?? null;
  };
  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    select(item, additive) {
      const result = addItem(state.ids, item, additive);
      if (result.outcome === 'capped') {
        set({}, { type: 'capped', item });
      } else if (result.outcome === 'already') {
        if (!sameItem(state.active, item)) set({ active: item });
      } else {
        set(
          { ids: result.ids, active: item },
          result.outcome === 'added'
            ? { type: 'added', item, total: itemsOf(result.ids).length }
            : { type: 'selected', item },
        );
      }
      return result.outcome;
    },
    remove(item) {
      if (!hasItem(state.ids, item)) return;
      const ids = removeItem(state.ids, item);
      set(
        { ids, active: activeAfterRemove(ids, item) },
        { type: 'removed', item, total: itemsOf(ids).length },
      );
    },
    clear() {
      if (isEmpty(state.ids)) return;
      set({ ids: EMPTY_IDS, active: null }, { type: 'cleared', count: itemsOf(state.ids).length });
    },
    setActive(item) {
      if (sameItem(state.active, item)) return;
      if (item !== null && !hasItem(state.ids, item)) return;
      set({ active: item });
    },
    setIndex(index) {
      set({ index: index ?? EMPTY_INDEX });
    },
    setFocus(focus) {
      set({ focus });
    },
  };
}
