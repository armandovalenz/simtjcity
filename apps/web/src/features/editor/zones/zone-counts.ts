// Entrance and exit counts of a zone (scenario-setup-ux R9.2). An internal zone counts the road
// segments where cars enter (source) and leave (sink); a surrounding zone counts its Traffic_Inputs
// by direction. Pure.
export interface ZoneCountSource {
  readonly zoneId: string;
  readonly kind: 'INTERNAL' | 'SURROUNDING';
  readonly sourceEdgeIds: readonly string[];
  readonly sinkEdgeIds: readonly string[];
}

export function zoneCounts(
  zone: ZoneCountSource,
  inputs: readonly { readonly zoneId: string; readonly direction: string }[],
): { readonly entrances: number; readonly exits: number } {
  if (zone.kind === 'INTERNAL') {
    return { entrances: zone.sourceEdgeIds.length, exits: zone.sinkEdgeIds.length };
  }
  return {
    entrances: inputs.filter((i) => i.zoneId === zone.zoneId && i.direction !== 'SINK').length,
    exits: inputs.filter((i) => i.zoneId === zone.zoneId && i.direction !== 'SOURCE').length,
  };
}
