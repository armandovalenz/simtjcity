// Feature-state for selection and issue highlight (Requirements 6.3, 8.1). Pure.
import type { NetworkContext } from '@simtj/scenario-engine';
import { SRC } from './layer-ids';
import type { GeometryIndex } from './network-geometry';

export interface FeatureFlags {
  readonly source: string;
  readonly id: string;
  readonly selected: boolean;
  readonly issue: boolean;
  readonly hover?: boolean;
  /** A transit route the AI Helper asked to show (view only). */
  readonly helper?: boolean;
}

/** Keyed by `${source}|${id}`. */
export type StateMap = ReadonlyMap<string, FeatureFlags>;

export interface StateOp {
  readonly source: string;
  readonly id: string;
  readonly key: 'selected' | 'issue' | 'hover' | 'helper';
}

const keyOf = (source: string, id: string): string => `${source}|${id}`;

function sourceOf(ctx: NetworkContext, id: string): string | null {
  if (ctx.edges.has(id)) return SRC.edges;
  if (ctx.junctions.has(id)) return SRC.junctions;
  if (ctx.stops.has(id)) return SRC.stops;
  return null;
}

/**
 * What the map should show: the selected feature (a canonical edge also marks its twin) and the
 * `affectedIds` of the highlighted issue. IDs that are not network features (routes) draw nothing.
 */
export function desiredFeatureState(
  ctx: NetworkContext,
  selection: { kind: string; id: string } | null,
  highlight: readonly string[],
  geometry: GeometryIndex | null = null,
  hoveredId: string | null = null,
  helperRouteIds: readonly string[] = [],
): StateMap {
  const out = new Map<string, FeatureFlags>();
  const put = (
    source: string,
    id: string,
    flag: 'selected' | 'issue' | 'hover' | 'helper',
  ): void => {
    const key = keyOf(source, id);
    const current = out.get(key) ?? { source, id, selected: false, issue: false };
    out.set(key, { ...current, [flag]: true });
  };
  const mark = (id: string, flag: 'selected' | 'issue' | 'hover' | 'helper'): void => {
    const source = sourceOf(ctx, id);
    if (source === null) return;
    put(source, id, flag);
    if (geometry === null) return;
    // An edge marks all its lanes; a junction marks its polygon and its connections (26.5).
    if (source === SRC.edges) {
      for (const lane of geometry.lanesByEdge.get(id) ?? []) put(SRC.lanes, lane.laneId, flag);
    } else if (source === SRC.junctions) {
      if (geometry.junctionById.get(id)?.shape != null) put(SRC.junctionShapes, id, flag);
      for (const c of geometry.connectionsByJunction.get(id) ?? [])
        put(SRC.connections, c.id, flag);
    }
  };
  if (
    selection !== null &&
    (selection.kind === 'edge' || selection.kind === 'junction' || selection.kind === 'stop')
  ) {
    mark(selection.id, 'selected');
    const twin = selection.kind === 'edge' ? ctx.edges.get(selection.id)?.twinEdgeId : null;
    if (twin !== null && twin !== undefined) mark(twin, 'selected');
  }
  for (const id of highlight) mark(id, 'issue');
  if (hoveredId !== null && hoveredId !== selection?.id) mark(hoveredId, 'hover');
  for (const id of helperRouteIds) put(SRC.routes, id, 'helper');
  return out;
}

/** What to set and what to clear to get from `prev` to `next`. */
export function featureStateDiff(
  prev: StateMap,
  next: StateMap,
): { set: StateOp[]; clear: StateOp[] } {
  const set: StateOp[] = [];
  const clear: StateOp[] = [];
  const keys: Array<'selected' | 'issue' | 'hover' | 'helper'> = [
    'selected',
    'issue',
    'hover',
    'helper',
  ];
  const all = new Set([...prev.keys(), ...next.keys()]);
  for (const k of all) {
    const before = prev.get(k);
    const after = next.get(k);
    const ref = after ?? before;
    if (ref === undefined) continue;
    for (const key of keys) {
      const was = before?.[key] ?? false;
      const now = after?.[key] ?? false;
      if (now && !was) set.push({ source: ref.source, id: ref.id, key });
      if (!now && was) clear.push({ source: ref.source, id: ref.id, key });
    }
  }
  return { set, clear };
}
