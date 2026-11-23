// Arrow_Builder (Requirements 2.3, 2.4, 2.7). One arrow per motor lane at 70 % of the lane
// length (the midpoint under 20 m), pointing along the segment that holds the position.
import type { ConnectionDirection } from '@simtj/contracts';
import { ARROW_POSITION_FRACTION, ARROW_SHORT_LANE_METERS } from './constants.js';
import type { NetworkConnection, NetworkLane } from './geometry-types.js';
import {
  localFrame,
  polylineLengthMeters,
  segmentBearingDeg,
  toLngLat,
  toLocal,
  type Pos,
} from './local-meters.js';

export type ArrowVariant = 'straight' | 'left' | 'right' | 'mixed';

export interface DirectionArrow {
  readonly featureId: string;
  readonly laneId: string;
  readonly variant: ArrowVariant;
  readonly position: Pos;
  readonly bearingDeg: number;
}

type Group = 'straight' | 'left' | 'right';

const GROUP: Readonly<Record<ConnectionDirection, Group>> = {
  s: 'straight',
  l: 'left',
  L: 'left',
  t: 'left',
  r: 'right',
  R: 'right',
};

/** `s` straight, `l` `L` `t` left, `r` `R` right, any mix `mixed`, none `straight`. */
export function arrowVariant(directions: readonly ConnectionDirection[]): ArrowVariant {
  const groups = new Set(directions.map((d) => GROUP[d]));
  if (groups.size === 0) return 'straight';
  if (groups.size > 1) return 'mixed';
  return [...groups][0] as Group;
}

/** Position at `distance` meters along the polyline and the index of the segment holding it. */
export function pointAlong(
  line: readonly Pos[],
  distanceMeters: number,
): { position: Pos; segment: number } {
  const first = line[0] as Pos;
  const f = localFrame(first[0], first[1]);
  const local = line.map((p) => toLocal(f, p));
  let remaining = distanceMeters;
  for (let i = 0; i + 1 < local.length; i += 1) {
    const a = local[i] as readonly [number, number];
    const b = local[i + 1] as readonly [number, number];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > 0 && (remaining <= len || i + 2 === local.length)) {
      const u = Math.min(1, Math.max(0, remaining / len));
      return {
        position: toLngLat(f, [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]),
        segment: i,
      };
    }
    remaining -= len;
  }
  return { position: first, segment: 0 };
}

export function laneArrow(
  lane: NetworkLane,
  outgoing: readonly NetworkConnection[],
): DirectionArrow {
  const line = lane.shape.coordinates;
  const length = polylineLengthMeters(line);
  const distance = length < ARROW_SHORT_LANE_METERS ? length / 2 : length * ARROW_POSITION_FRACTION;
  const { position, segment } = pointAlong(line, distance);
  const a = line[segment] as Pos;
  const b = line[segment + 1] as Pos;
  return {
    featureId: lane.laneId,
    laneId: lane.laneId,
    variant: arrowVariant(outgoing.map((c) => c.direction)),
    position,
    bearingDeg: segmentBearingDeg(a, b),
  };
}
