// What the info card says about the active selected item. Pure: it reads the selection index (built
// from the roads artifact and the network geometry) and the run's whole-run edge metrics, and
// returns only fields those carry. The congestion class is the one the congestion layer draws
// (`levelForValue` over the same ramp), from `occupancyPercent`, a whole-run average of a
// SIMULATION over synthetic demand. A road segment without a metrics row has "no data"; a run
// without edge metrics says so. Nothing is estimated.
import { DEFAULT_CONGESTION_RAMP, levelForValue } from '@simtj/playback';
import type { EdgeMetrics } from '../session/edge-metrics';
import type { SelectionIndex } from './selection-index';
import type { SelectionItem } from './selection-model';

export type CongestionInfo =
  | { status: 'unavailable' }
  | { status: 'noData' }
  | { status: 'level'; levelId: string; occupancyPercent: number };

export interface ConnectedEdge {
  id: string;
  name: string | null;
}

/** An intersection a signal controls, with the street names the roads artifact gives it. */
export interface ControlledIntersection {
  id: string;
  /** Distinct names of its drivable road segments; empty when the data names none. */
  streetNames: readonly string[];
}

export type InfoModel =
  | {
      kind: 'edge';
      id: string;
      name: string | null;
      laneCount: number | null;
      lengthMeters: number;
      congestion: CongestionInfo;
    }
  | {
      kind: 'junction';
      id: string;
      signalized: boolean | null;
      signalId: string | null;
      connected: readonly ConnectedEdge[];
      /** Distinct street names of the connected road segments, in `connected` order. */
      streetNames: readonly string[];
    }
  | {
      kind: 'signal';
      id: string;
      junctionIds: readonly string[];
      /** One per `junctionIds` entry, same order. */
      intersections: readonly ControlledIntersection[];
      linkCount: number | null;
    };

export function congestionOf(edgeId: string, metrics: EdgeMetrics | null): CongestionInfo {
  if (metrics === null) return { status: 'unavailable' };
  const row = metrics.items.find((i) => i.edgeId === edgeId);
  const level = levelForValue(DEFAULT_CONGESTION_RAMP, row?.occupancyPercent);
  if (row === undefined || level === undefined) return { status: 'noData' };
  const id = DEFAULT_CONGESTION_RAMP.levels[level]?.id;
  if (id === undefined) return { status: 'noData' };
  return { status: 'level', levelId: id, occupancyPercent: row.occupancyPercent };
}

/**
 * Distinct street names of the drivable road segments at an intersection, in the index's edge
 * order. Read from the selection index only; an intersection the roads artifact lacks has none.
 */
export function streetNamesAt(index: SelectionIndex, junctionId: string): string[] {
  const names: string[] = [];
  for (const id of index.junctions.get(junctionId)?.edgeIds ?? []) {
    const name = index.edges.get(id)?.name?.trim();
    if (name !== undefined && name !== '' && !names.includes(name)) names.push(name);
  }
  return names;
}

export function describeItem(
  index: SelectionIndex,
  item: SelectionItem | null,
  metrics: EdgeMetrics | null,
): InfoModel | null {
  if (item === null) return null;
  if (item.kind === 'edge') {
    const e = index.edges.get(item.id);
    if (e === undefined) return null;
    return {
      kind: 'edge',
      id: e.id,
      name: e.name,
      laneCount: e.laneCount,
      lengthMeters: e.lengthMeters,
      congestion: congestionOf(e.id, metrics),
    };
  }
  if (item.kind === 'junction') {
    const j = index.junctions.get(item.id);
    if (j === undefined) return null;
    return {
      kind: 'junction',
      id: j.id,
      signalized: j.signalized,
      signalId: j.tlsId,
      connected: j.edgeIds.map((id) => ({ id, name: index.edges.get(id)?.name ?? null })),
      streetNames: streetNamesAt(index, j.id),
    };
  }
  const s = index.signals.get(item.id);
  if (s === undefined) return null;
  return {
    kind: 'signal',
    id: s.tlsId,
    junctionIds: s.junctionIds,
    intersections: s.junctionIds.map((id) => ({ id, streetNames: streetNamesAt(index, id) })),
    linkCount: s.linkCount,
  };
}
