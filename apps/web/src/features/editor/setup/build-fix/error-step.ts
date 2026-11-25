// Error code to the Setup_Step that fixes it (scenario-setup-ux design "Error handling", R7.5).
// Pure. Codes not listed return null: the panel shows the Error_Presenter copy and no "Go to" button.
export type FixStep = 'area' | 'places' | 'entrances' | 'trips';
const TABLE: Readonly<Record<string, FixStep>> = {
  ZONE_HAS_NO_SOURCE: 'entrances',
  ZONE_HAS_NO_SINK: 'entrances',
  TRAFFIC_INPUT_NOT_GATEWAY: 'entrances',
  OD_UNKNOWN_ZONE: 'trips',
  OD_BUS_NOT_ALLOWED: 'trips',
  OD_SURROUNDING_SELF_PAIR: 'trips',
  DEMAND_TRIP_CAP_EXCEEDED: 'trips',
  // The design lists "entrances (first), trips": the first step to look at is entrances.
  DEMAND_UNROUTABLE_THRESHOLD: 'entrances',
  DEMAND_EMPTY: 'entrances',
  ZONE_SET_NOT_READY: 'places',
  NETWORK_NOT_READY: 'area',
};
export function fixStepFor(code: string): FixStep | null {
  return TABLE[code] ?? null;
}
/** Codes of the Zone validation family that name a zone (design: "zone validation codes by zone name"). */
export function isZoneValidationCode(code: string): boolean {
  return code.startsWith('ZONE_') && fixStepFor(code) === null;
}
