// Marking_Builder (Requirements 2.1, 2.6). White lines along the outer boundary of the motor
// lanes of one edge (solid) and between adjacent motor lanes (dashed): n motor lanes give n + 1.
import type { NetworkLane } from './geometry-types.js';
import { isMotorLane, offsetPolyline } from './lane-surface.js';
import type { Pos } from './local-meters.js';

export interface LaneMarking {
  readonly featureId: string;
  readonly edgeId: string;
  readonly style: 'solid' | 'dashed';
  readonly line: readonly Pos[];
}

/**
 * Lane 0 is the rightmost lane (A-02). Boundaries between a motor lane and a non-motor lane are
 * outer boundaries of the motor group. `lanesOfEdge` may hold non-motor lanes; they are ignored.
 */
export function edgeMarkings(lanesOfEdge: readonly NetworkLane[]): LaneMarking[] {
  const motor = lanesOfEdge.filter((l) => isMotorLane(l.allow)).sort((a, b) => a.index - b.index);
  const first = motor[0];
  const last = motor[motor.length - 1];
  if (first === undefined || last === undefined) return [];
  const edgeId = first.edgeId;
  const make = (k: number, style: 'solid' | 'dashed', line: readonly Pos[]): LaneMarking => ({
    featureId: `${edgeId}#m${String(k)}`,
    edgeId,
    style,
    line,
  });
  const out: LaneMarking[] = [];
  out.push(make(0, 'solid', offsetPolyline(first.shape.coordinates, -first.widthMeters / 2)));
  for (let i = 0; i + 1 < motor.length; i += 1) {
    const lane = motor[i] as NetworkLane;
    out.push(make(i + 1, 'dashed', offsetPolyline(lane.shape.coordinates, lane.widthMeters / 2)));
  }
  out.push(
    make(motor.length, 'solid', offsetPolyline(last.shape.coordinates, last.widthMeters / 2)),
  );
  return out;
}
