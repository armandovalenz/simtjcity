// Box_Draft helpers (2d-editor Requirement 18, task 16.1). Pure: no DOM, no network.
// A Box_Draft is the in-memory study area box `{ west, south, east, north }` in WGS84 degrees,
// `[longitude, latitude]` order everywhere. 2d-editor task 16.1 had not landed when
// `scenario-setup-ux` needed these, so they are built here to the same contract (names and
// behaviour of 16.1) and 2d-editor can adopt this file.
import type { AxisAlignedBox } from '@simtj/contracts';
import {
  boxExtent,
  canonicalBox,
  geodesicAreaKm2,
  isAxisAlignedBox,
  validateStudyAreaBox,
  type BoxCode,
} from '@simtj/geospatial';
export interface BoxDraft {
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}
/** Keyboard move and resize increment: about 11 m north to south at Tijuana (A-20). */
export const NUDGE_STEP = 0.0001;
export const NUDGE_STEP_LARGE = 0.001;
export const COORD_DECIMALS = 6;
const FACTOR = 10 ** COORD_DECIMALS;
export function roundCoord(value: number): number {
  return Math.round(value * FACTOR) / FACTOR;
}
/** The six-decimal text the corner fields and the map both show (R13.13). */
export function formatCorner(value: number): string {
  return value.toFixed(COORD_DECIMALS);
}
export type Dir = 'left' | 'right' | 'up' | 'down';
export function isBoxDraft(value: BoxDraft): boolean {
  return (
    Number.isFinite(value.west) &&
    Number.isFinite(value.south) &&
    Number.isFinite(value.east) &&
    Number.isFinite(value.north) &&
    value.west < value.east &&
    value.south < value.north
  );
}
/** Two pointer positions to a box: the smaller and larger longitude and latitude (18.4). */
export function boxFromCorners(
  a: readonly [number, number],
  b: readonly [number, number],
): BoxDraft {
  return {
    west: Math.min(a[0], b[0]),
    south: Math.min(a[1], b[1]),
    east: Math.max(a[0], b[0]),
    north: Math.max(a[1], b[1]),
  };
}
/** Moves the whole box one step in the arrow direction (18.6). */
export function nudgeBox(box: BoxDraft, dir: Dir, step: number): BoxDraft {
  const dx = dir === 'left' ? -step : dir === 'right' ? step : 0;
  const dy = dir === 'down' ? -step : dir === 'up' ? step : 0;
  return {
    west: roundCoord(box.west + dx),
    east: roundCoord(box.east + dx),
    south: roundCoord(box.south + dy),
    north: roundCoord(box.north + dy),
  };
}
/** Moves the east (left, right) or north (up, down) edge, keeping at least one step of size (18.7). */
export function resizeBox(box: BoxDraft, dir: Dir, step: number): BoxDraft {
  switch (dir) {
    case 'left':
      return { ...box, east: Math.max(roundCoord(box.east - step), roundCoord(box.west + step)) };
    case 'right':
      return { ...box, east: roundCoord(box.east + step) };
    case 'down':
      return {
        ...box,
        north: Math.max(roundCoord(box.north - step), roundCoord(box.south + step)),
      };
    case 'up':
      return { ...box, north: roundCoord(box.north + step) };
  }
}
/** Counterclockwise from the south-west corner (18.26). */
export function boxDraftToPolygon(box: BoxDraft): AxisAlignedBox {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [box.west, box.south],
        [box.east, box.south],
        [box.east, box.north],
        [box.west, box.north],
        [box.west, box.south],
      ],
    ],
  };
}
export function polygonToBoxDraft(polygon: unknown): BoxDraft | null {
  if (!isAxisAlignedBox(polygon)) return null;
  return boxExtent(canonicalBox(polygon as AxisAlignedBox));
}
/** The Zona Río rectangle and the size cap, as the server states them (`fixtureBoundary.get`). */
export interface BoxBounds {
  readonly fixtureBoundary: AxisAlignedBox;
  readonly fixture: BoxDraft;
  readonly maxKm2: number;
}
export function boundsFrom(response: {
  readonly fixtureBoundary: AxisAlignedBox;
  readonly maxStudyAreaKm2: number;
}): BoxBounds {
  return {
    fixtureBoundary: response.fixtureBoundary,
    fixture: boxExtent(response.fixtureBoundary),
    maxKm2: response.maxStudyAreaKm2,
  };
}
export function boxAreaKm2(box: BoxDraft): number {
  return geodesicAreaKm2(boxDraftToPolygon(box));
}
export interface BoxValidity {
  readonly valid: boolean;
  readonly areaKm2: number | null;
  readonly codes: readonly BoxCode[];
}
/** The same check "Prepare area" runs: one validator for drawn, typed and whole-area boxes (R13.19). */
export function boxValidity(box: BoxDraft, bounds: BoxBounds): BoxValidity {
  return validateStudyAreaBox(boxDraftToPolygon(box), bounds.fixtureBoundary, bounds.maxKm2);
}
