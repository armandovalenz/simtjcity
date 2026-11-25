// Study area box interaction (scenario-setup-ux R13, design "Interaction model"). One pure reducer
// owns drawing, handle resize, move, keyboard nudge, cancel, typed corners and "whole area". The map
// layer only turns pointer events into these events and draws the result.
//
// Rules applied on every drag step, in this order (design "Clamp and cap rule"):
//   1. clamp to the Zona Río rectangle (the fixture boundary the server states);
//   2. if the geodesic area exceeds the cap, stop growing at the cap: the box is interpolated from
//      its last valid shape toward the pointer and the largest fraction that fits is kept.
// Coordinates are rounded to six decimals, so a drawn, a typed and a whole-area box are the same
// kind of value (R13.13, R13.19). Reads no clock, randomness or DOM.
import {
  NUDGE_STEP,
  NUDGE_STEP_LARGE,
  boxAreaKm2,
  nudgeBox,
  resizeBox,
  roundCoord,
  type BoxBounds,
  type BoxDraft,
  type Dir,
} from './box-draft';
import { wholeAreaBox } from './whole-area';
export type LngLat = readonly [number, number];
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
/** Smallest side a drawn or resized box may have: one Nudge_Step, about 11 m. */
export const MIN_SIDE = NUDGE_STEP;
/** How many committed boxes Undo can walk back through in one session. */
export const MAX_UNDO = 20;
export type BoxNote = 'clampedToArea' | 'cappedAtMax' | 'wholeArea' | 'wholeAreaTooLarge';
export type DragState =
  | { readonly kind: 'draw'; readonly anchor: LngLat; readonly before: BoxDraft | null }
  | {
      readonly kind: 'resize';
      readonly handle: Handle;
      readonly startBox: BoxDraft;
      readonly before: BoxDraft;
    }
  | {
      readonly kind: 'move';
      readonly startPointer: LngLat;
      readonly startBox: BoxDraft;
      readonly before: BoxDraft;
    };
export interface BoxState {
  readonly box: BoxDraft | null;
  readonly drag: DragState | null;
  readonly note: BoxNote | null;
  /** Boxes before each committed change, newest last. `null` means "no box". */
  readonly undo: readonly (BoxDraft | null)[];
}
export const EMPTY_BOX_STATE: BoxState = Object.freeze({
  box: null,
  drag: null,
  note: null,
  undo: [],
});
export type BoxEvent =
  | { readonly type: 'drawStart'; readonly at: LngLat }
  | { readonly type: 'drawMove'; readonly at: LngLat }
  | { readonly type: 'handleStart'; readonly handle: Handle; readonly at: LngLat }
  | { readonly type: 'moveStart'; readonly at: LngLat }
  | { readonly type: 'dragMove'; readonly at: LngLat }
  | { readonly type: 'dragEnd' }
  | { readonly type: 'cancel' }
  | { readonly type: 'nudge'; readonly dir: Dir; readonly large: boolean }
  | { readonly type: 'resize'; readonly dir: Dir; readonly large: boolean }
  | { readonly type: 'typed'; readonly corners: BoxDraft }
  | { readonly type: 'useWholeArea' }
  | { readonly type: 'undo' };
const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);
/** Rounds to six decimals without leaving [lo, hi]. */
const snap = (v: number, lo: number, hi: number): number => clamp(roundCoord(v), lo, hi);
const lerp = (a: number, b: number, s: number): number => a + (b - a) * s;
function sameBox(a: BoxDraft | null, b: BoxDraft | null): boolean {
  if (a === null || b === null) return a === b;
  return a.west === b.west && a.south === b.south && a.east === b.east && a.north === b.north;
}
function interpolate(base: BoxDraft, target: BoxDraft, s: number, f: BoxDraft): BoxDraft {
  return {
    west: snap(lerp(base.west, target.west, s), f.west, f.east),
    south: snap(lerp(base.south, target.south, s), f.south, f.north),
    east: snap(lerp(base.east, target.east, s), f.west, f.east),
    north: snap(lerp(base.north, target.north, s), f.south, f.north),
  };
}
const BISECT_ITERATIONS = 28;
/**
 * The box between `base` and `target` with the largest fraction `s` whose area is at most the cap.
 * `base` must already be within the cap. Returns `target` itself when it fits.
 */
export function capBetween(
  base: BoxDraft,
  target: BoxDraft,
  bounds: BoxBounds,
): { readonly box: BoxDraft; readonly capped: boolean } {
  if (boxAreaKm2(target) <= bounds.maxKm2) return { box: target, capped: false };
  let lo = 0;
  let hi = 1;
  let best = base;
  for (let i = 0; i < BISECT_ITERATIONS; i += 1) {
    const mid = (lo + hi) / 2;
    const candidate = interpolate(base, target, mid, bounds.fixture);
    if (boxAreaKm2(candidate) <= bounds.maxKm2) {
      lo = mid;
      best = candidate;
    } else {
      hi = mid;
    }
  }
  return { box: best, capped: true };
}
function clampPoint(at: LngLat, f: BoxDraft): { point: LngLat; clamped: boolean } {
  const lon = clamp(at[0], f.west, f.east);
  const lat = clamp(at[1], f.south, f.north);
  return { point: [lon, lat], clamped: lon !== at[0] || lat !== at[1] };
}
/** Both coordinates of one axis for a fixed and a moving edge: ordered, at least MIN_SIDE apart. */
function axisPair(fixed: number, moving: number, lo: number, hi: number): [number, number] {
  let m = clamp(moving, lo, hi);
  if (Math.abs(m - fixed) < MIN_SIDE) {
    const dir = m >= fixed ? 1 : -1;
    m = fixed + dir * MIN_SIDE;
    if (m > hi || m < lo) m = fixed - dir * MIN_SIDE;
  }
  const a = snap(fixed, lo, hi);
  const b = snap(m, lo, hi);
  return a <= b ? [a, b] : [b, a];
}
function drawnBox(anchor: LngLat, pointer: LngLat, f: BoxDraft): BoxDraft | null {
  const lon = snap(pointer[0], f.west, f.east);
  const lat = snap(pointer[1], f.south, f.north);
  const a0 = snap(anchor[0], f.west, f.east);
  const a1 = snap(anchor[1], f.south, f.north);
  if (Math.abs(lon - a0) < MIN_SIDE || Math.abs(lat - a1) < MIN_SIDE) return null;
  return {
    west: Math.min(a0, lon),
    east: Math.max(a0, lon),
    south: Math.min(a1, lat),
    north: Math.max(a1, lat),
  };
}
function handleTarget(start: BoxDraft, handle: Handle, p: LngLat, f: BoxDraft): BoxDraft {
  const movesWest = handle.includes('w');
  const movesEast = handle.includes('e');
  const movesNorth = handle.includes('n');
  const movesSouth = handle.includes('s');
  let { west, east, south, north } = start;
  if (movesWest || movesEast) {
    [west, east] = axisPair(movesWest ? start.east : start.west, p[0], f.west, f.east);
  }
  if (movesNorth || movesSouth) {
    [south, north] = axisPair(movesSouth ? start.north : start.south, p[1], f.south, f.north);
  }
  return { west, south, east, north };
}
/** A box that sits inside the Zona Río rectangle and within the cap, or `null` if none can. */
export function normalizeBox(box: BoxDraft, bounds: BoxBounds): BoxDraft | null {
  const f = bounds.fixture;
  const clipped: BoxDraft = {
    west: Math.max(box.west, f.west),
    south: Math.max(box.south, f.south),
    east: Math.min(box.east, f.east),
    north: Math.min(box.north, f.north),
  };
  if (clipped.east - clipped.west < MIN_SIDE || clipped.north - clipped.south < MIN_SIDE)
    return null;
  if (boxAreaKm2(clipped) <= bounds.maxKm2) return clipped;
  const center = {
    lon: (clipped.west + clipped.east) / 2,
    lat: (clipped.south + clipped.north) / 2,
  };
  const point: BoxDraft = {
    west: center.lon,
    east: center.lon,
    south: center.lat,
    north: center.lat,
  };
  return capBetween(point, clipped, bounds).box;
}
function translated(
  start: BoxDraft,
  dx: number,
  dy: number,
  f: BoxDraft,
): { box: BoxDraft; clamped: boolean } {
  const w = start.east - start.west;
  const h = start.north - start.south;
  const west = clamp(start.west + dx, f.west, f.east - w);
  const south = clamp(start.south + dy, f.south, f.north - h);
  return {
    box: {
      west: snap(west, f.west, f.east),
      east: snap(west + w, f.west, f.east),
      south: snap(south, f.south, f.north),
      north: snap(south + h, f.south, f.north),
    },
    clamped: west !== start.west + dx || south !== start.south + dy,
  };
}
function commit(state: BoxState, box: BoxDraft | null, note: BoxNote | null): BoxState {
  const undo = sameBox(state.box, box) ? state.undo : [...state.undo, state.box].slice(-MAX_UNDO);
  return { box, drag: null, note, undo };
}
function inside(box: BoxDraft, f: BoxDraft): boolean {
  return box.west >= f.west && box.east <= f.east && box.south >= f.south && box.north <= f.north;
}
export function reduceBox(state: BoxState, event: BoxEvent, bounds: BoxBounds): BoxState {
  const f = bounds.fixture;
  switch (event.type) {
    case 'drawStart': {
      const { point, clamped } = clampPoint(event.at, f);
      const anchor: LngLat = [snap(point[0], f.west, f.east), snap(point[1], f.south, f.north)];
      return {
        ...state,
        box: null,
        drag: { kind: 'draw', anchor, before: state.box },
        note: clamped ? 'clampedToArea' : null,
      };
    }
    case 'drawMove': {
      if (state.drag?.kind !== 'draw') return state;
      const { clamped } = clampPoint(event.at, f);
      const target = drawnBox(state.drag.anchor, event.at, f);
      if (target === null) return { ...state, box: null, note: clamped ? 'clampedToArea' : null };
      const a = state.drag.anchor;
      const point: BoxDraft = { west: a[0], east: a[0], south: a[1], north: a[1] };
      const capped = capBetween(point, target, bounds);
      return {
        ...state,
        box: capped.box,
        note: capped.capped ? 'cappedAtMax' : clamped ? 'clampedToArea' : null,
      };
    }
    case 'handleStart': {
      if (state.box === null) return state;
      const start = normalizeBox(state.box, bounds);
      if (start === null) return state;
      return {
        ...state,
        box: start,
        drag: { kind: 'resize', handle: event.handle, startBox: start, before: state.box },
        note: null,
      };
    }
    case 'moveStart': {
      if (state.box === null) return state;
      const start = normalizeBox(state.box, bounds);
      if (start === null) return state;
      return {
        ...state,
        box: start,
        drag: { kind: 'move', startPointer: event.at, startBox: start, before: state.box },
        note: null,
      };
    }
    case 'dragMove': {
      const drag = state.drag;
      if (drag === null || drag.kind === 'draw') return state;
      if (drag.kind === 'resize') {
        const { point, clamped } = clampPoint(event.at, f);
        const target = handleTarget(drag.startBox, drag.handle, point, f);
        const capped = capBetween(drag.startBox, target, bounds);
        return {
          ...state,
          box: capped.box,
          note: capped.capped ? 'cappedAtMax' : clamped ? 'clampedToArea' : null,
        };
      }
      const moved = translated(
        drag.startBox,
        event.at[0] - drag.startPointer[0],
        event.at[1] - drag.startPointer[1],
        f,
      );
      const capped = capBetween(drag.startBox, moved.box, bounds);
      return {
        ...state,
        box: capped.box,
        note: capped.capped ? 'cappedAtMax' : moved.clamped ? 'clampedToArea' : null,
      };
    }
    case 'dragEnd': {
      const drag = state.drag;
      if (drag === null) return state;
      if (drag.kind === 'draw' && state.box === null) {
        // A click without a drag draws nothing: the previous box stays.
        return { ...state, box: drag.before, drag: null, note: null };
      }
      // The box before the drag is what Undo returns to (R13.6).
      const undo = sameBox(drag.before, state.box)
        ? state.undo
        : [...state.undo, drag.before].slice(-MAX_UNDO);
      return { ...state, drag: null, undo };
    }
    case 'cancel': {
      if (state.drag === null) return state;
      return { ...state, box: state.drag.before, drag: null, note: null };
    }
    case 'nudge': {
      if (state.box === null || state.drag !== null) return state;
      const start = normalizeBox(state.box, bounds);
      if (start === null) return state;
      const step = event.large ? NUDGE_STEP_LARGE : NUDGE_STEP;
      const target = nudgeBox(start, event.dir, step);
      const moved = translated(start, target.west - start.west, target.south - start.south, f);
      const capped = capBetween(start, moved.box, bounds);
      return commit(
        state,
        capped.box,
        capped.capped ? 'cappedAtMax' : moved.clamped ? 'clampedToArea' : null,
      );
    }
    case 'resize': {
      if (state.box === null || state.drag !== null) return state;
      const start = normalizeBox(state.box, bounds);
      if (start === null) return state;
      const step = event.large ? NUDGE_STEP_LARGE : NUDGE_STEP;
      const raw = resizeBox(start, event.dir, step);
      const target: BoxDraft = {
        ...raw,
        east: Math.min(raw.east, f.east),
        north: Math.min(raw.north, f.north),
      };
      const capped = capBetween(start, target, bounds);
      const clamped = raw.east !== target.east || raw.north !== target.north;
      return commit(
        state,
        capped.box,
        capped.capped ? 'cappedAtMax' : clamped ? 'clampedToArea' : null,
      );
    }
    case 'typed': {
      const c = event.corners;
      if (!(c.west < c.east && c.south < c.north)) return state;
      if (![c.west, c.south, c.east, c.north].every(Number.isFinite)) return state;
      // Typed corners are kept as typed, even outside the rectangle, so the validity text can say why.
      return commit(
        state,
        {
          west: roundCoord(c.west),
          south: roundCoord(c.south),
          east: roundCoord(c.east),
          north: roundCoord(c.north),
        },
        null,
      );
    }
    case 'useWholeArea': {
      const whole = wholeAreaBox(bounds);
      return commit(state, whole.box, whole.note);
    }
    case 'undo': {
      if (state.drag !== null || state.undo.length === 0) return state;
      const previous = state.undo[state.undo.length - 1] ?? null;
      return { box: previous, drag: null, note: null, undo: state.undo.slice(0, -1) };
    }
  }
}
/** True when `box` lies inside the Zona Río rectangle. Exported for tests and the layer. */
export function isInsideFixture(box: BoxDraft, bounds: BoxBounds): boolean {
  return inside(box, bounds.fixture);
}
