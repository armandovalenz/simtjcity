// Traffic_Input flags (Requirement 21.4). Pure: no React, no DOM, no network (ED-7).
import type { TrafficInput } from '@simtj/contracts';

export type TrafficInputState = 'SOURCE' | 'SINK' | 'BOTH' | 'NONE';

export function trafficInputState(
  inputs: readonly TrafficInput[],
  edgeId: string,
): TrafficInputState {
  const found = inputs.find((i) => i.edgeId === edgeId);
  return found === undefined ? 'NONE' : found.direction;
}

/**
 * Sets the Traffic_Input of one Gateway_Edge: SOURCE, SINK or BOTH from the two checkboxes, and no
 * entry when both are cleared. Every other edge keeps its entry, and an edge has at most one (21.4).
 */
export function setTrafficInputFlags(
  inputs: readonly TrafficInput[],
  edgeId: string,
  zoneId: string,
  flags: { readonly source: boolean; readonly sink: boolean },
): readonly TrafficInput[] {
  const direction =
    flags.source && flags.sink ? 'BOTH' : flags.source ? 'SOURCE' : flags.sink ? 'SINK' : null;
  const index = inputs.findIndex((i) => i.edgeId === edgeId);
  if (direction === null) return inputs.filter((i) => i.edgeId !== edgeId);
  const entry: TrafficInput = { edgeId, zoneId, direction };
  if (index === -1) return [...inputs, entry];
  return inputs.map((i, k) => (k === index ? entry : i));
}
