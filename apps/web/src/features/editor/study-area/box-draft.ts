// Box_Draft (Requirement 18.4 to 18.7, 18.26). Pure: no DOM, no network. Coordinates are kept on a
// 1e-7 degree grid and all arithmetic runs on integers of that grid, so repeated nudges do not
// accumulate floating-point drift (design "Study area selection").
import type { Polygon, Position } from '@simtj/contracts';
import type { AxisAlignedBox } from '@simtj/contracts';
import { boxExtent, geodesicAreaKm2, isAxisAlignedBox } from '@simtj/geospatial';

export interface BoxDraft {
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

export const NUDGE_STEP = 0.0001;
export const NUDGE_STEP_LARGE = 0.001;
export const COORD_DECIMALS = 7;
export type BoxDirection = 'left' | 'right' | 'up' | 'down';
/** Short alias used by the box interaction reducer. */
export type Dir = BoxDirection;

const GRID = 10 ** COORD_DECIMALS;
const toUnits = (v: number): number => Math.round(v * GRID);
const fromUnits = (u: number): number => u / GRID;

/** Rounds to `COORD_DECIMALS` places. */
export function roundCoord(v: number): number {
  return fromUnits(toUnits(v));
}

/** 6 decimals, the display form of the corner inputs (18.5). */
export function formatCorner(v: number): string {
  return v.toFixed(6);
}

/** The smaller and larger longitude and latitude of two points (18.4). */
export function boxFromCorners(a: Position, b: Position): BoxDraft {
  return {
    west: roundCoord(Math.min(a[0], b[0])),
    south: roundCoord(Math.min(a[1], b[1])),
    east: roundCoord(Math.max(a[0], b[0])),
    north: roundCoord(Math.max(a[1], b[1])),
  };
}

/** Moves the whole box by one step in the arrow direction (18.6). */
export function nudgeBox(d: BoxDraft, dir: BoxDirection, step: number): BoxDraft {
  const s = toUnits(step);
  const dx = dir === 'left' ? -s : dir === 'right' ? s : 0;
  const dy = dir === 'down' ? -s : dir === 'up' ? s : 0;
  return {
    west: fromUnits(toUnits(d.west) + dx),
    south: fromUnits(toUnits(d.south) + dy),
    east: fromUnits(toUnits(d.east) + dx),
    north: fromUnits(toUnits(d.north) + dy),
  };
}

/** Moves the east edge (left, right) or the north edge (up, down), keeping at least one step (18.7). */
export function resizeBox(d: BoxDraft, dir: BoxDirection, step: number): BoxDraft {
  const s = toUnits(step);
  if (dir === 'left' || dir === 'right') {
    const east = Math.max(toUnits(d.west) + s, toUnits(d.east) + (dir === 'right' ? s : -s));
    return { ...d, east: fromUnits(east) };
  }
  const north = Math.max(toUnits(d.south) + s, toUnits(d.north) + (dir === 'up' ? s : -s));
  return { ...d, north: fromUnits(north) };
}

/** Counterclockwise from the south-west corner: the Box_Polygon (18.26). */
export function boxDraftToPolygon(d: BoxDraft): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [d.west, d.south],
        [d.east, d.south],
        [d.east, d.north],
        [d.west, d.north],
        [d.west, d.south],
      ],
    ],
  };
}

/** `null` unless the polygon is an Axis_Aligned_Box. */
export function polygonToBoxDraft(p: Polygon): BoxDraft | null {
  if (!isAxisAlignedBox(p)) return null;
  const { west, south, east, north } = boxExtent(p);
  return { west, south, east, north };
}

/** The Zona Río rectangle and the size cap as the selector state holds them (`fixture.boundary`, `fixture.maxKm2`). */
export interface BoxBounds {
  readonly fixtureBoundary: AxisAlignedBox;
  readonly fixture: BoxDraft;
  readonly maxKm2: number;
}

export function boundsFrom(fixture: {
  readonly boundary: AxisAlignedBox;
  readonly maxKm2: number;
}): BoxBounds {
  return {
    fixtureBoundary: fixture.boundary,
    fixture: boxExtent(fixture.boundary),
    maxKm2: fixture.maxKm2,
  };
}

/** Geodesic area of a box, the same measure the Box_Validator uses. */
export function boxAreaKm2(box: BoxDraft): number {
  return geodesicAreaKm2(boxDraftToPolygon(box));
}
