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
    }
  | {
      kind: 'signal';
      id: string;
      junctionIds: readonly string[];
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
    };
  }
  const s = index.signals.get(item.id);
  if (s === undefined) return null;
  return { kind: 'signal', id: s.tlsId, junctionIds: s.junctionIds, linkCount: s.linkCount };
}
