// Selection index: what the replay knows about each selectable road segment (edge), intersection
// (junction) and traffic signal, built ONLY from the roads artifact and the network geometry the
// replay already loads. A field the data does not carry stays absent; nothing is estimated.
import { isInternalEdgeId } from '@simtj/playback';
import type { RoadFeature, RoadsIndex } from '../session/roads';
import type { SignalRef } from '../scene/geometry-protocol';
import type { SelectionItem, SelectionKind } from './selection-model';

export type LngLat = readonly [number, number];

export interface EdgeInfo {
  id: string;
  name: string | null;
  laneCount: number | null;
  /** Along the road segment's drawn geometry, in metres. */
  lengthMeters: number;
  fromJunctionId: string | null;
  toJunctionId: string | null;
  coordinates: readonly LngLat[];
}

export interface JunctionInfo {
  id: string;
  position: LngLat;
  /** From the roads artifact or a signal that controls it; `null` when the data says nothing. */
  signalized: boolean | null;
  /** The signal that controls this intersection, when the geometry names one. */
  tlsId: string | null;
  /** Drivable road segments that start or end here, sorted by id. */
  edgeIds: readonly string[];
}

export interface SignalInfo {
  tlsId: string;
  position: LngLat;
  junctionIds: readonly string[];
  /** Controlled links with a head in the scene, or `null`. */
  linkCount: number | null;
}

export interface SelectionIndex {
  edges: ReadonlyMap<string, EdgeInfo>;
  junctions: ReadonlyMap<string, JunctionInfo>;
  signals: ReadonlyMap<string, SignalInfo>;
}

export const EMPTY_INDEX: SelectionIndex = {
  edges: new Map(),
  junctions: new Map(),
  signals: new Map(),
};

const EARTH_RADIUS_M = 6_371_008.8;
const toRad = (d: number): number => (d * Math.PI) / 180;

/** Great-circle length of a `[lon, lat]` polyline in metres. */
export function polylineLengthMeters(coordinates: readonly LngLat[]): number {
  let total = 0;
  for (let i = 1; i < coordinates.length; i += 1) {
    const [lon1, lat1] = coordinates[i - 1] as LngLat;
    const [lon2, lat2] = coordinates[i] as LngLat;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    total += 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  return total;
}

const isSelectableEdge = (f: RoadFeature): boolean =>
  f.kind === 'edge' &&
  f.geometry.type === 'LineString' &&
  f.allowsVehicles !== false &&
  !isInternalEdgeId(f.id);

export function buildSelectionIndex(
  roads: RoadsIndex | null,
  signals: readonly SignalRef[] = [],
): SelectionIndex {
  const edges = new Map<string, EdgeInfo>();
  const junctions = new Map<string, JunctionInfo>();
  const signalMap = new Map<string, SignalInfo>();
  const edgesAt = new Map<string, Set<string>>();
  const tlsOf = new Map<string, string>();
  for (const s of signals) {
    signalMap.set(s.tlsId, {
      tlsId: s.tlsId,
      position: [s.position[0], s.position[1]],
      junctionIds: [...s.junctionIds].sort(),
      linkCount: s.linkCount,
    });
    for (const j of s.junctionIds) tlsOf.set(j, s.tlsId);
  }
  for (const f of roads?.features ?? []) {
    if (isSelectableEdge(f) && f.geometry.type === 'LineString') {
      const coordinates = f.geometry.coordinates.map((p): LngLat => [p[0], p[1]]);
      edges.set(f.id, {
        id: f.id,
        name: f.name,
        laneCount: f.laneCount ?? null,
        lengthMeters: polylineLengthMeters(coordinates),
        fromJunctionId: f.fromJunctionId ?? null,
        toJunctionId: f.toJunctionId ?? null,
        coordinates,
      });
      for (const j of [f.fromJunctionId, f.toJunctionId]) {
        if (j === undefined) continue;
        const set = edgesAt.get(j) ?? new Set<string>();
        set.add(f.id);
        edgesAt.set(j, set);
      }
    }
  }
  for (const f of roads?.features ?? []) {
    if (f.kind !== 'junction' || f.geometry.type !== 'Point') continue;
    junctions.set(f.id, {
      id: f.id,
      position: [f.geometry.coordinates[0], f.geometry.coordinates[1]],
      signalized: tlsOf.has(f.id) ? true : (f.signalized ?? null),
      tlsId: tlsOf.get(f.id) ?? null,
      edgeIds: [...(edgesAt.get(f.id) ?? [])].sort(),
    });
  }
  return { edges, junctions, signals: signalMap };
}

/** The label a person reads for an item: a street name, else the id. */
export function labelOf(index: SelectionIndex, item: SelectionItem): string {
  if (item.kind === 'edge') return index.edges.get(item.id)?.name ?? item.id;
  return item.id;
}

export interface SearchOption extends SelectionItem {
  label: string;
}

/** Case- and accent-insensitive text of a value, for matching. */
const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export const MAX_SEARCH_OPTIONS = 50;

/**
 * Items whose street name or id contains `query` (road segments by street name or id,
 * intersections and signals by id). Signals come first, then intersections, then road segments;
 * within a kind an exact or prefix match precedes a substring match. An empty query lists the first
 * items of each kind so a keyboard user can browse.
 */
export function searchIndex(
  index: SelectionIndex,
  query: string,
  limit: number = MAX_SEARCH_OPTIONS,
): SearchOption[] {
  const q = fold(query.trim());
  const rank = (...texts: (string | null)[]): number | null => {
    let best: number | null = null;
    for (const text of texts) {
      if (text === null) continue;
      const f = fold(text);
      const r = q === '' ? 2 : f === q ? 0 : f.startsWith(q) ? 1 : f.includes(q) ? 2 : null;
      if (r !== null && (best === null || r < best)) best = r;
    }
    return best;
  };
  const collect = (kind: SelectionKind): SearchOption[] => {
    const rows: { option: SearchOption; rank: number }[] = [];
    const push = (id: string, label: string, r: number | null): void => {
      if (r !== null) rows.push({ option: { kind, id, label }, rank: r });
    };
    if (kind === 'signal') {
      for (const s of index.signals.values()) push(s.tlsId, s.tlsId, rank(s.tlsId));
    } else if (kind === 'junction') {
      for (const j of index.junctions.values()) push(j.id, j.id, rank(j.id));
    } else {
      for (const e of index.edges.values()) push(e.id, e.name ?? e.id, rank(e.name, e.id));
    }
    return rows
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          a.option.label.localeCompare(b.option.label) ||
          a.option.id.localeCompare(b.option.id),
      )
      .map((r) => r.option);
  };
  const out: SearchOption[] = [];
  // Reserve room for each kind so one large kind (road segments) cannot push the others out.
  const per = Math.max(1, Math.floor(limit / 3));
  const lists = [collect('signal'), collect('junction'), collect('edge')];
  for (const list of lists) out.push(...list.slice(0, per));
  const used = new Set(out.map((o) => `${o.kind}:${o.id}`));
  for (const list of lists) {
    for (const o of list) {
      if (out.length >= limit) break;
      if (!used.has(`${o.kind}:${o.id}`)) {
        out.push(o);
        used.add(`${o.kind}:${o.id}`);
      }
    }
  }
  const order = { signal: 0, junction: 1, edge: 2 } as const;
  return out.sort((a, b) => order[a.kind] - order[b.kind]);
}
