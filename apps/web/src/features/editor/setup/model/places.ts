// The places of the open zone set, in the shape the setup steps read. Pure over main's session
// state: the zone set and the Traffic_Inputs of the demand draft.
import type { EditorState } from '../../session/editor-state';
import { trafficInputState } from '../../demand/logic/traffic-inputs';
import type { PlaceVM } from './types';
export function placesOf(state: EditorState): readonly PlaceVM[] {
  const zoneSet = state.zones.networkMismatch ? null : state.zones.zoneSet;
  if (zoneSet === null) return [];
  const inputs = state.demand.draft?.trafficInputs ?? [];
  return zoneSet.features.map((f) => {
    const p = f.properties;
    return {
      zoneId: p.zoneId,
      name: p.name,
      kind: p.kind,
      gateways: p.gatewayEdgeIds.map((edgeId) => {
        const s = trafficInputState(inputs, edgeId);
        return { edgeId, zoneId: p.zoneId, direction: s === 'NONE' ? null : s };
      }),
    };
  });
}
