// Traffic_Input flags (2d-editor Requirement 21.4). Pure. One input per `edgeId` (RF-20).
import type { TrafficInput } from '@simtj/contracts';

export type TrafficInputState = 'SOURCE' | 'SINK' | 'BOTH' | 'NONE';

/** Sets exactly one state for the edge; both flags false removes the input. */
export function setTrafficInputFlags(
  inputs: readonly TrafficInput[],
  edgeId: string,
  zoneId: string,
  flags: { readonly source: boolean; readonly sink: boolean },
): readonly TrafficInput[] {
  const rest = inputs.filter((i) => i.edgeId !== edgeId);
  if (!flags.source && !flags.sink) return rest;
  const direction: TrafficInput['direction'] =
    flags.source && flags.sink ? 'BOTH' : flags.source ? 'SOURCE' : 'SINK';
  return [...rest, { edgeId, zoneId, direction }];
}

export function trafficInputState(
  inputs: readonly TrafficInput[],
  edgeId: string,
): TrafficInputState {
  return inputs.find((i) => i.edgeId === edgeId)?.direction ?? 'NONE';
}
