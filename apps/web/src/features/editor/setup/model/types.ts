// View-model types of the Setup_Panel steps 2 to 6. They describe what the step views need, in code
// terms (zone, edge). They are not contracts: shared shapes (`TrafficInput`, `OdCell`, `ZoneKind`)
// come from `@simtj/contracts` and are never redeclared here. The demand draft itself is main's
// `DemandDraft` (session state); there is no second model.
import type { OdCell, TrafficInput, ZoneKind } from '@simtj/contracts';
export type { OdCell, TrafficInput, ZoneKind };
export interface PlaceVM {
  readonly zoneId: string;
  readonly name: string;
  readonly kind: ZoneKind;
  /** Gateway_Edges linked to this zone, with the user's current mark on each. */
  readonly gateways: readonly GatewayVM[];
}
export interface GatewayVM {
  readonly edgeId: string;
  readonly zoneId: string;
  readonly direction: TrafficInput['direction'] | null;
}
export function odKey(
  cell: Pick<OdCell, 'originZoneId' | 'destinationZoneId' | 'vehicleClass'>,
): string {
  // U+0000 cannot appear in a SUMO ID or a vehicle class, as in the contract's own OD_Key.
  return `${cell.originZoneId}\u0000${cell.destinationZoneId}\u0000${cell.vehicleClass}`;
}
