// Placement of the floating vehicle card (Requirement 27.10). Pure screen-space math in pixels
// relative to the map viewport: the card sits beside the vehicle's projected position, never over
// the vehicle, always inside the viewport minus the insets (player bar, open panels), and docks when the vehicle is
// not on screen or the usable area is too small.

export interface Size {
  w: number;
  h: number;
}
export interface Point {
  x: number;
  y: number;
}
export type CardSide = 'right' | 'left' | 'above' | 'below';

export interface CardPlacement {
  /** `docked`: the vehicle is off screen or there is no room; the view shows the card in its notices slot. */
  docked: boolean;
  /** Top-left of the card; meaningless (0, 0) when docked. */
  x: number;
  y: number;
  side: CardSide | null;
}

/** Gap between the vehicle's clearance box and the card, in pixels. Hypothesis: visual check. */
export const CARD_GAP_PIXELS = 12;
/** Half-size of the box around the vehicle the card never covers, in pixels. Hypothesis: visual check. */
export const CARD_VEHICLE_CLEARANCE_PIXELS = 28;
/** Smallest distance between the card and a viewport edge, in pixels. */
export const CARD_VIEWPORT_MARGIN_PIXELS = 8;
/** Rate of the card's exponential smoothing, per second (the follow camera's 1x rate is 3). */
export const CARD_SMOOTH_RATE = 14;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Space inside the viewport the card must not use: the player bar and any open floating panel. */
export interface Insets {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export const NO_INSETS: Insets = { left: 0, top: 0, right: 0, bottom: 0 };
const inset = (n: number): number => (Number.isFinite(n) && n > 0 ? n : 0);
export interface AnchorInput {
  vehicle: Point;
  card: Size;
  viewport: Size;
  /** Rectangles to keep clear, in viewport pixels (Requirement 29.3). Default none. */
  insets?: Insets;
  margin?: number;
  gap?: number;
  clearance?: number;
}

/** True when the rect at (x, y) of size `card` overlaps the square of half-size `r` around `c`. */
export function overlapsClearance(x: number, y: number, card: Size, c: Point, r: number): boolean {
  return x < c.x + r && x + card.w > c.x - r && y < c.y + r && y + card.h > c.y - r;
}

/**
 * Where to put the card. Tries right, left, above, below of the vehicle in that order and takes the
 * first whose clamped rectangle does not cover the vehicle's clearance box. A vehicle outside the
 * viewport (or an input that is not finite), or a usable area (viewport minus insets) too small for
 * any side, docks the card.
 */
export function anchorCard(i: AnchorInput): CardPlacement {
  const margin = i.margin ?? CARD_VIEWPORT_MARGIN_PIXELS;
  const gap = i.gap ?? CARD_GAP_PIXELS;
  const r = i.clearance ?? CARD_VEHICLE_CLEARANCE_PIXELS;
  const { vehicle: v, card, viewport } = i;
  const dock: CardPlacement = { docked: true, x: 0, y: 0, side: null };
  const finite = [v.x, v.y, card.w, card.h, viewport.w, viewport.h].every(Number.isFinite);
  if (!finite || viewport.w <= 0 || viewport.h <= 0) return dock;
  if (v.x < 0 || v.y < 0 || v.x > viewport.w || v.y > viewport.h) return dock;
  const ins = i.insets ?? NO_INSETS;
  const minX = inset(ins.left) + margin;
  const minY = inset(ins.top) + margin;
  const maxX = viewport.w - inset(ins.right) - margin - card.w;
  const maxY = viewport.h - inset(ins.bottom) - margin - card.h;
  if (maxX < minX || maxY < minY) return dock;
  const candidates: [CardSide, number, number][] = [
    ['right', v.x + r + gap, v.y - card.h / 2],
    ['left', v.x - r - gap - card.w, v.y - card.h / 2],
    ['above', v.x - card.w / 2, v.y - r - gap - card.h],
    ['below', v.x - card.w / 2, v.y + r + gap],
  ];
  for (const [side, cx, cy] of candidates) {
    const x = clamp(cx, minX, maxX);
    const y = clamp(cy, minY, maxY);
    if (!overlapsClearance(x, y, card, v, r)) return { docked: false, x, y, side };
  }
  return dock;
}

/**
 * One exponential smoothing step toward `target` (`1 - exp(-rate * dt)`), the same form as the follow
 * camera, so the card does not jitter and does not depend on the frame rate. `dt <= 0`, a missing
 * previous position or `reduced` give the target (or the previous value for `dt <= 0`).
 */
export function smoothCardPosition(
  prev: Point | null,
  target: Point,
  dtSeconds: number,
  reduced: boolean,
  rate: number = CARD_SMOOTH_RATE,
): Point {
  if (prev === null || reduced) return target;
  if (!(dtSeconds > 0)) return prev;
  const k = 1 - Math.exp(-rate * dtSeconds);
  return { x: prev.x + (target.x - prev.x) * k, y: prev.y + (target.y - prev.y) * k };
}
