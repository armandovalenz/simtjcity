// Desire lines (2d-editor design "Demand", Requirement 23). Pure. A desire line is the summed
// vehicles per hour of one ordered pair of places, over the vehicle classes the user shows. Its
// width is monotone in volume and stays between `MIN_DESIRE_LINE_WIDTH_PX` and
// `MAX_DESIRE_LINE_WIDTH_PX`. Same-place volume is listed apart and never drawn.
import type { OdCell } from '@simtj/contracts';

export const MIN_DESIRE_LINE_WIDTH_PX = 1;
export const MAX_DESIRE_LINE_WIDTH_PX = 12;

/** `null` for a volume of zero or less (nothing is drawn), else a width in pixels (23.12 to 23.14). */
export function desireLineWidth(volume: number, maxVolume: number): number | null {
  if (!(volume > 0) || !(maxVolume > 0)) return null;
  return Math.min(
    MAX_DESIRE_LINE_WIDTH_PX,
    Math.max(MIN_DESIRE_LINE_WIDTH_PX, (MAX_DESIRE_LINE_WIDTH_PX * volume) / maxVolume),
  );
}

export interface DesireLine {
  readonly lineId: string;
  readonly originZoneId: string;
  readonly destinationZoneId: string;
  readonly volume: number;
  /** Both ends are places outside the study area: cars passing through. */
  readonly through: boolean;
}

export interface DerivedDesireLines {
  readonly lines: readonly DesireLine[];
  readonly sameZone: ReadonlyArray<{ readonly zoneId: string; readonly volume: number }>;
}

/** `${origin}\u0000${destination}` encoded, so it is a valid `promoteId` value. */
export function desireLineId(originZoneId: string, destinationZoneId: string): string {
  return encodeURIComponent(`${originZoneId}\u0000${destinationZoneId}`);
}

export function deriveDesireLines(
  odMatrix: readonly OdCell[],
  kindOf: (zoneId: string) => 'INTERNAL' | 'SURROUNDING' | null,
  classes: ReadonlySet<string> | null = null,
): DerivedDesireLines {
  const pairs = new Map<string, { o: string; d: string; volume: number }>();
  const same = new Map<string, number>();
  for (const c of odMatrix) {
    if (classes !== null && !classes.has(c.vehicleClass)) continue;
    if (c.vehiclesPerHour <= 0) continue;
    if (kindOf(c.originZoneId) === null || kindOf(c.destinationZoneId) === null) continue;
    if (c.originZoneId === c.destinationZoneId) {
      same.set(c.originZoneId, (same.get(c.originZoneId) ?? 0) + c.vehiclesPerHour);
      continue;
    }
    const key = desireLineId(c.originZoneId, c.destinationZoneId);
    const prev = pairs.get(key);
    pairs.set(key, {
      o: c.originZoneId,
      d: c.destinationZoneId,
      volume: (prev?.volume ?? 0) + c.vehiclesPerHour,
    });
  }
  const lines = [...pairs.entries()]
    .map(([lineId, p]): DesireLine => ({
      lineId,
      originZoneId: p.o,
      destinationZoneId: p.d,
      volume: p.volume,
      through: kindOf(p.o) === 'SURROUNDING' && kindOf(p.d) === 'SURROUNDING',
    }))
    .sort((a, b) => (a.lineId < b.lineId ? -1 : a.lineId > b.lineId ? 1 : 0));
  return {
    lines,
    sameZone: [...same.entries()]
      .map(([zoneId, volume]) => ({ zoneId, volume }))
      .sort((a, b) => (a.zoneId < b.zoneId ? -1 : 1)),
  };
}
