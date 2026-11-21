// View-model types of the Setup_Flow steps 2 to 6. They describe what the step views need, in code
// terms (zone, edge). They are not contracts: shared shapes (`TrafficInput`, `OdCell`,
// `TimeProfile`) come from `@simtj/contracts` and are never redeclared here.
import type { OdCell, TimeProfile, TrafficInput, ZoneKind } from '@simtj/contracts';
export type { OdCell, TimeProfile, TrafficInput, ZoneKind };
export interface PlaceVM {
  readonly zoneId: string;
  readonly name: string;
  readonly kind: ZoneKind;
  /** Gateway_Edges linked to this zone, with the user's current mark on each. */
  readonly gateways: readonly GatewayVM[];
  /** Corners as an open ring, `[longitude, latitude]`. Absent in view-only fixtures. */
  readonly vertices?: readonly (readonly [number, number])[];
}
export interface GatewayVM {
  readonly edgeId: string;
  readonly zoneId: string;
  /** Already resolved to words by `roadName`; the raw edge ID is Technical_Details only. */
  readonly roadName: string;
  readonly direction: TrafficInput['direction'] | null;
}
/** The demand draft the Trips step edits. Same fields as `CreateDemandBuildRequest`'s draft. */
export interface DemandDraft {
  readonly trafficInputs: readonly TrafficInput[];
  readonly odMatrix: readonly OdCell[];
  readonly timeProfile: TimeProfile | null;
  readonly seed: number;
}
export const EMPTY_DRAFT: DemandDraft = Object.freeze({
  trafficInputs: [],
  odMatrix: [],
  timeProfile: null,
  seed: 0,
});
export function odKey(
  cell: Pick<OdCell, 'originZoneId' | 'destinationZoneId' | 'vehicleClass'>,
): string {
  // U+0000 cannot appear in a SUMO ID or a vehicle class, as in the contract's own OD_Key.
  return `${cell.originZoneId}\u0000${cell.destinationZoneId}\u0000${cell.vehicleClass}`;
}
