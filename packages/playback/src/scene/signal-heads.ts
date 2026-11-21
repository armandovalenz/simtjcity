// Signal_Head_Builder (Requirements 9.1, 9.2). One head per controlled link, at the stop line of
// the `fromLane`, schematic (A-03). Right-hand traffic and lane 0 rightmost (A-02).
import type { NetworkGeometry } from '@simtj/contracts';
import { HEAD_OFFSET_METERS, HEAD_RANK_SPACING_METERS } from './constants.js';
import { localFrame, segmentBearingDeg, toLngLat, toLocal, type Pos } from './local-meters.js';

export interface SignalHead {
  readonly headId: string;
  readonly tlsId: string;
  readonly tlsLinkIndex: number;
  readonly fromLaneId: string;
  readonly position: Pos;
  readonly bearingDeg: number;
}

export const headIdOf = (tlsId: string, tlsLinkIndex: number): string =>
  `${tlsId}:${String(tlsLinkIndex)}`;

/** Deduplicated by (tlsId, tlsLinkIndex); the first connection in document order wins. */
export function buildSignalHeads(g: Pick<NetworkGeometry, 'lanes' | 'connections'>): SignalHead[] {
  const lanes = new Map(g.lanes.map((l) => [l.laneId, l]));
  const picked = new Map<string, { tlsId: string; tlsLinkIndex: number; fromLaneId: string }>();
  for (const c of g.connections) {
    if (c.tlsId === null || c.tlsLinkIndex === null) continue;
    const id = headIdOf(c.tlsId, c.tlsLinkIndex);
    if (picked.has(id) || !lanes.has(c.fromLaneId)) continue;
    picked.set(id, { tlsId: c.tlsId, tlsLinkIndex: c.tlsLinkIndex, fromLaneId: c.fromLaneId });
  }
  const byLane = new Map<string, number[]>();
  for (const h of picked.values()) {
    const list = byLane.get(h.fromLaneId);
    if (list === undefined) byLane.set(h.fromLaneId, [h.tlsLinkIndex]);
    else list.push(h.tlsLinkIndex);
  }
  // Rank is the 0-based order among heads of the same lane, by tlsLinkIndex.
  const rankOf = new Map<string, number>();
  for (const [laneId, indexes] of byLane) {
    [...indexes]
      .sort((a, b) => a - b)
      .forEach((idx, rank) => rankOf.set(`${laneId}|${String(idx)}`, rank));
  }
  const heads: SignalHead[] = [];
  for (const [headId, h] of picked) {
    const lane = lanes.get(h.fromLaneId);
    if (lane === undefined) continue;
    const shape = lane.shape.coordinates;
    const end = shape[shape.length - 1] as Pos;
    const prev = shape[shape.length - 2] as Pos;
    const f = localFrame(end[0], end[1]);
    const [px, py] = toLocal(f, prev);
    const len = Math.hypot(px, py);
    // Unit direction of travel (east, north) at the stop line.
    const dx = len === 0 ? 0 : -px / len;
    const dy = len === 0 ? 1 : -py / len;
    const rank = rankOf.get(`${h.fromLaneId}|${String(h.tlsLinkIndex)}`) ?? 0;
    const side = lane.widthMeters / 2 + HEAD_OFFSET_METERS;
    // Right of travel is (dy, -dx).
    const x = dy * side - dx * HEAD_RANK_SPACING_METERS * rank;
    const y = -dx * side - dy * HEAD_RANK_SPACING_METERS * rank;
    heads.push({
      headId,
      tlsId: h.tlsId,
      tlsLinkIndex: h.tlsLinkIndex,
      fromLaneId: h.fromLaneId,
      position: toLngLat(f, [x, y]),
      bearingDeg: segmentBearingDeg(prev, end),
    });
  }
  return heads;
}
