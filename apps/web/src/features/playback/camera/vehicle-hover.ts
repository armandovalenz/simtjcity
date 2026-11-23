// Hover over the map (Requirement 29.4). The same pick as a click (`nearestByScreen` inside
// `VEHICLE_PICK_RADIUS_PIXELS` over the visible vehicles), run at most once per animation frame, never
// per pointer event, and never while a button is down (drag, rotate or pan) or on a touch pointer.
// It sets the canvas cursor and tells the vehicle layer which vehicle to draw as hovered; there is
// no React state in the path. The decisions themselves are the pure functions in `@simtj/playback`.
//
// The only clickable objects in the replay are vehicles (road and junction selection comes from the
// shared view, not from a map click, and the replay draws no transit stops), so a vehicle pick is
// the whole hit test.
import {
  VEHICLE_PICK_RADIUS_PIXELS,
  cursorFor,
  effectiveHoverId,
  hoverHitFor,
  nearestByScreen,
  type HoverCursor,
  type VehicleState,
} from '@simtj/playback';
export interface HoverPointer {
  clientX: number;
  clientY: number;
  /** Bit mask of the pressed buttons; any press means a drag or a click is under way. */
  buttons?: number;
  pointerType?: string;
}
type HoverEvent = 'pointermove' | 'pointerleave' | 'pointerdown' | 'pointerup' | 'pointercancel';
export interface HoverTarget {
  addEventListener(type: HoverEvent, fn: (e: HoverPointer) => void): void;
  removeEventListener(type: HoverEvent, fn: (e: HoverPointer) => void): void;
}
export interface VehicleHoverDeps {
  canvas: HoverTarget;
  /** Client coordinates to canvas-relative pixels. */
  toCanvas: (clientX: number, clientY: number) => { x: number; y: number };
  project: (p: readonly [number, number]) => { x: number; y: number };
  /** The vehicles at the clock time; the same list a click picks from. */
  visible: () => readonly VehicleState[];
  selectedId: () => string | null;
  raf: (fn: () => void) => number;
  caf: (id: number) => void;
  /** Called with a CSS cursor; `''` restores MapLibre's own. Only when the value changes. */
  setCursor: (cursor: HoverCursor) => void;
  /** Called with the hovered vehicle id, or `null`. Only when the value changes. */
  setHover: (id: string | null) => void;
  /** Subscribes to the map's frame event so a vehicle that drives away from a still pointer clears. */
  onFrame: (fn: () => void) => () => void;
}
export function installVehicleHover(d: VehicleHoverDeps): () => void {
  let point: { x: number; y: number } | null = null;
  let pending: number | null = null;
  let pressed = false;
  let cursor: HoverCursor = '';
  let hover: string | null = null;
  const apply = (nextCursor: HoverCursor, nextHover: string | null): void => {
    if (nextCursor !== cursor) {
      cursor = nextCursor;
      d.setCursor(nextCursor);
    }
    if (nextHover !== hover) {
      hover = nextHover;
      d.setHover(nextHover);
    }
  };
  const cancel = (): void => {
    if (pending !== null) {
      d.caf(pending);
      pending = null;
    }
  };
  const clear = (): void => {
    cancel();
    point = null;
    apply('', null);
  };
  const pick = (): void => {
    pending = null;
    if (point === null || pressed) return;
    const vehicles = d.visible();
    const points = vehicles.map((v) => {
      const p = d.project([v.lon, v.lat]);
      return { id: v.vehicleId, x: p.x, y: p.y };
    });
    const id = nearestByScreen(points, point, VEHICLE_PICK_RADIUS_PIXELS);
    const type =
      id === null ? null : (vehicles.find((v) => v.vehicleId === id)?.vehicleType ?? null);
    const hit = hoverHitFor(type);
    apply(cursorFor(hit, false), effectiveHoverId(hit, id, d.selectedId()));
  };
  const schedule = (): void => {
    if (pending === null) pending = d.raf(pick);
  };
  const onMove = (e: HoverPointer): void => {
    if (e.pointerType === 'touch') return;
    // `buttons` says the truth about a release that happened outside the canvas.
    if (e.buttons !== undefined) pressed = e.buttons !== 0;
    if (pressed) {
      clear();
      return;
    }
    point = d.toCanvas(e.clientX, e.clientY);
    schedule();
  };
  const onDown = (e: HoverPointer): void => {
    if (e.pointerType === 'touch') return;
    pressed = true;
    clear();
  };
  const onUp = (): void => {
    pressed = false;
  };
  const onLeave = (): void => {
    clear();
  };
  // Re-pick on the map's frames only while something is hovered: a vehicle that moves out from under
  // a still pointer then clears. Scheduling goes through `raf`, so it is still one pick per frame.
  const offFrame = d.onFrame(() => {
    if (hover !== null && point !== null && !pressed) schedule();
  });
  d.canvas.addEventListener('pointermove', onMove);
  d.canvas.addEventListener('pointerleave', onLeave);
  d.canvas.addEventListener('pointerdown', onDown);
  d.canvas.addEventListener('pointerup', onUp);
  d.canvas.addEventListener('pointercancel', onUp);
  return () => {
    offFrame();
    d.canvas.removeEventListener('pointermove', onMove);
    d.canvas.removeEventListener('pointerleave', onLeave);
    d.canvas.removeEventListener('pointerdown', onDown);
    d.canvas.removeEventListener('pointerup', onUp);
    d.canvas.removeEventListener('pointercancel', onUp);
    clear();
  };
}
