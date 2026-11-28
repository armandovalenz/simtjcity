// Replay selection model (pure). The user selects traffic signals, intersections (junctions) and
// road segments (edges) in the 3D and the 2D replay. This file holds the kinds, the pick priority
// (signal over junction over edge), the per-kind cap and the add/remove rules; nothing here touches
// the map, React or the clock.
import { MAX_HELPER_ID_LIST } from '@simtj/contracts';

export type SelectionKind = 'signal' | 'junction' | 'edge';
/** Highest priority first: the top feature under the pointer is the first kind that has a hit. */
export const PICK_PRIORITY: readonly SelectionKind[] = ['signal', 'junction', 'edge'];
/** At most this many of each kind (the Helper context bounds each id list the same way). */
export const MAX_SELECTED_PER_KIND = MAX_HELPER_ID_LIST;

export interface SelectionItem {
  readonly kind: SelectionKind;
  readonly id: string;
}

export interface SelectionIds {
  readonly edges: readonly string[];
  readonly junctions: readonly string[];
  readonly signals: readonly string[];
}

export const EMPTY_IDS: SelectionIds = Object.freeze({ edges: [], junctions: [], signals: [] });

const FIELD = { edge: 'edges', junction: 'junctions', signal: 'signals' } as const;

export const idsOf = (ids: SelectionIds, kind: SelectionKind): readonly string[] =>
  ids[FIELD[kind]];

export const isEmpty = (ids: SelectionIds): boolean =>
  ids.edges.length === 0 && ids.junctions.length === 0 && ids.signals.length === 0;

export const totalCount = (ids: SelectionIds): number =>
  ids.edges.length + ids.junctions.length + ids.signals.length;

export const hasItem = (ids: SelectionIds, item: SelectionItem): boolean =>
  idsOf(ids, item.kind).includes(item.id);

const withKind = (
  ids: SelectionIds,
  kind: SelectionKind,
  list: readonly string[],
): SelectionIds => ({ ...ids, [FIELD[kind]]: list });

/** The top candidate by `PICK_PRIORITY`; within one kind the first (topmost) candidate wins. */
export function pickTop(candidates: readonly SelectionItem[]): SelectionItem | null {
  for (const kind of PICK_PRIORITY) {
    const hit = candidates.find((c) => c.kind === kind);
    if (hit !== undefined) return hit;
  }
  return null;
}

export type AddOutcome = 'added' | 'replaced' | 'already' | 'capped';

export interface AddResult {
  ids: SelectionIds;
  outcome: AddOutcome;
}

/**
 * A click selects exactly the picked item; shift+click (`additive`) adds it to the selection. An
 * item that is already selected stays selected (`already`); an item over the per-kind cap is not
 * added (`capped`) and the selection is unchanged.
 */
export function addItem(ids: SelectionIds, item: SelectionItem, additive: boolean): AddResult {
  if (!additive) {
    const only = withKind(EMPTY_IDS, item.kind, [item.id]);
    return {
      ids: only,
      outcome: hasItem(ids, item) && totalCount(ids) === 1 ? 'already' : 'replaced',
    };
  }
  const list = idsOf(ids, item.kind);
  if (list.includes(item.id)) return { ids, outcome: 'already' };
  if (list.length >= MAX_SELECTED_PER_KIND) return { ids, outcome: 'capped' };
  return { ids: withKind(ids, item.kind, [...list, item.id]), outcome: 'added' };
}

export function removeItem(ids: SelectionIds, item: SelectionItem): SelectionIds {
  const list = idsOf(ids, item.kind);
  if (!list.includes(item.id)) return ids;
  return withKind(
    ids,
    item.kind,
    list.filter((id) => id !== item.id),
  );
}

/** Every selected item, signals first, in selection order within a kind. */
export function itemsOf(ids: SelectionIds): SelectionItem[] {
  return PICK_PRIORITY.flatMap((kind) => idsOf(ids, kind).map((id) => ({ kind, id })));
}

export const sameItem = (a: SelectionItem | null, b: SelectionItem | null): boolean =>
  a === b || (a !== null && b !== null && a.kind === b.kind && a.id === b.id);
