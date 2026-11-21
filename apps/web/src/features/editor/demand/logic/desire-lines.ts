// Desire lines (Requirement 23). Pure: no React, no DOM, no network (ED-7). Derived from the
// OD table of the Demand_Draft; they are assumed synthetic volumes, never simulated or observed.
import type { OdCell, Polygon, Position, VehicleClass, ZoneSet } from '@simtj/contracts';
import {
  MAX_DESIRE_LINE_WIDTH_PX,
  MIN_DESIRE_LINE_WIDTH_PX,
  desireLineWidth,
} from './desire-line-width';

export { MAX_DESIRE_LINE_WIDTH_PX, MIN_DESIRE_LINE_WIDTH_PX, desireLineWidth };

export interface DesireLine {
  /** Valid as a `promoteId` value: the ordered zone pair, URI-encoded. */
  readonly lineId: string;
  readonly originZoneId: string;
  readonly destinationZoneId: string;
  /** Vehicles per hour, summed over the selected Vehicle_Classes. */
  readonly volume: number;
  /** Both ends are Surrounding_Zones (23.4). */
  readonly through: boolean;
}

export interface DesireDerivation {
  readonly lines: readonly DesireLine[];
  /** Same-zone sums: counted in the table, not drawn (23.9). */
  readonly sameZone: ReadonlyArray<{ readonly zoneId: string; readonly volume: number }>;
}

export function desireLineId(originZoneId: string, destinationZoneId: string): string {
  return encodeURIComponent(`${originZoneId}\u0000${destinationZoneId}`);
}

/**
 * Sums `vehiclesPerHour` per ordered zone pair over the selected classes and keeps pairs with a
 * volume above zero. A cell naming a zone outside `zones` cannot be placed and is left out.
 */
export function deriveDesireLines(
  odMatrix: ReadonlyArray<OdCell>,
  zones: ZoneSet,
  classes: ReadonlySet<VehicleClass>,
): DesireDerivation {
  const kinds = new Map(
    zones.features.map((f) => [f.properties.zoneId, f.properties.kind] as const),
  );
  const sums = new Map<string, { o: string; d: string; volume: number }>();
  for (const cell of odMatrix) {
    if (!classes.has(cell.vehicleClass)) continue;
    if (!kinds.has(cell.originZoneId) || !kinds.has(cell.destinationZoneId)) continue;
    const key = desireLineId(cell.originZoneId, cell.destinationZoneId);
    const entry = sums.get(key) ?? { o: cell.originZoneId, d: cell.destinationZoneId, volume: 0 };
    entry.volume += cell.vehiclesPerHour;
    sums.set(key, entry);
  }
  const lines: DesireLine[] = [];
  const sameZone: Array<{ zoneId: string; volume: number }> = [];
  for (const [lineId, entry] of sums) {
    if (entry.volume <= 0) continue;
    if (entry.o === entry.d) {
      sameZone.push({ zoneId: entry.o, volume: entry.volume });
      continue;
    }
    lines.push({
      lineId,
      originZoneId: entry.o,
      destinationZoneId: entry.d,
      volume: entry.volume,
      through: kinds.get(entry.o) === 'SURROUNDING' && kinds.get(entry.d) === 'SURROUNDING',
    });
  }
  return { lines, sameZone };
}

/** Area-weighted centroid of the outer ring; the vertex mean for a zero-area ring (23.2). */
export function zoneCentroid(polygon: Polygon): Position {
  const ring = polygon.coordinates[0] ?? [];
  const points = ring.length > 1 ? ring.slice(0, -1) : ring;
  if (points.length === 0) return [0, 0];
  let area2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i] as Position;
    const b = points[(i + 1) % points.length] as Position;
    const cross = a[0] * b[1] - b[0] * a[1];
    area2 += cross;
    cx += (a[0] + b[0]) * cross;
    cy += (a[1] + b[1]) * cross;
  }
  if (Math.abs(area2) < 1e-18) {
    const n = points.length;
    return [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * area2), cy / (3 * area2)];
}

export type DesireColumn = 'origin' | 'destination' | 'volume' | 'through';
export type SortDirection = 'ascending' | 'descending';

export interface DesireTableRow {
  readonly lineId: string;
  readonly originName: string;
  readonly destinationName: string;
  readonly volume: number;
  readonly through: boolean;
}

export interface DesireTableModel {
  readonly drawn: readonly DesireTableRow[];
  readonly sameZone: ReadonlyArray<{ zoneId: string; zoneName: string; volume: number }>;
}

/** Names the derivation's zones; the table shows names, the map shows geometry. */
export function desireTableRows(d: DesireDerivation, zones: ZoneSet): DesireTableModel {
  const names = new Map(
    zones.features.map((f) => [f.properties.zoneId, f.properties.name] as const),
  );
  const name = (id: string): string => names.get(id) ?? id;
  return {
    drawn: d.lines.map((l) => ({
      lineId: l.lineId,
      originName: name(l.originZoneId),
      destinationName: name(l.destinationZoneId),
      volume: l.volume,
      through: l.through,
    })),
    sameZone: d.sameZone.map((s) => ({
      zoneId: s.zoneId,
      zoneName: name(s.zoneId),
      volume: s.volume,
    })),
  };
}

function compareColumn(a: DesireTableRow, b: DesireTableRow, column: DesireColumn): number {
  switch (column) {
    case 'origin':
      return a.originName.localeCompare(b.originName, 'en');
    case 'destination':
      return a.destinationName.localeCompare(b.destinationName, 'en');
    case 'volume':
      return a.volume - b.volume;
    case 'through':
      return Number(a.through) - Number(b.through);
  }
}

/** A sorted permutation. Ties always break on `lineId` ascending, in both directions (23.8). */
export function sortDesireRows(
  rows: readonly DesireTableRow[],
  column: DesireColumn,
  dir: SortDirection,
): readonly DesireTableRow[] {
  const sign = dir === 'ascending' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const byColumn = compareColumn(a, b, column);
    if (byColumn !== 0) return sign * byColumn;
    return a.lineId < b.lineId ? -1 : a.lineId > b.lineId ? 1 : 0;
  });
}

export interface SortState {
  readonly column: DesireColumn;
  readonly dir: SortDirection;
}

/** Activating a header: the same column toggles the direction, another column starts ascending. */
export function nextSort(current: SortState, column: DesireColumn): SortState {
  if (current.column === column) {
    return { column, dir: current.dir === 'ascending' ? 'descending' : 'ascending' };
  }
  return { column, dir: 'ascending' };
}
