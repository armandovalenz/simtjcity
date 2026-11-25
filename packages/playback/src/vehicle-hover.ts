// Hover over a vehicle (Requirement 29.4). Pure rules for the cursor, which vehicle is shown as
// hovered and how much a hovered car is brightened. The layer owns the meshes; this owns the
// decisions, so they are tested without WebGL. Visual only: no hover changes a simulated value.
import { isSelectableVehicleType } from './vehicle-selection.js';
/** What the pointer is over. Only vehicles are clickable in the replay (road and stop picks do not exist). */
export type HoverHit = 'selectable' | 'unselectable' | 'none';
/** `''` leaves MapLibre's own `grab` / `grabbing`. */
export type HoverCursor = 'pointer' | 'default' | '';
/** The hit for a picked vehicle's type, or `none` when nothing was picked. */
export function hoverHitFor(vehicleType: string | null): HoverHit {
  if (vehicleType === null) return 'none';
  return isSelectableVehicleType(vehicleType) ? 'selectable' : 'unselectable';
}
/**
 * Cursor for a hit. A bus or truck gets `default`, not `not-allowed`: clicking it only explains
 * that it cannot be selected, which is information, not an error. While the user drags, rotates or
 * pans the map keeps its own cursor.
 */
export function cursorFor(hit: HoverHit, interacting: boolean): HoverCursor {
  if (interacting) return '';
  if (hit === 'selectable') return 'pointer';
  if (hit === 'unselectable') return 'default';
  return '';
}
/** The id drawn as hovered: the pick when selectable, never the selected vehicle (its ring is stronger). */
export function effectiveHoverId(
  hit: HoverHit,
  pickedId: string | null,
  selectedId: string | null,
): string | null {
  if (hit !== 'selectable' || pickedId === null || pickedId === selectedId) return null;
  return pickedId;
}
/** Lightness added to a hovered vehicle's paint colour (HSL, 0 to 1). Hypothesis: visual check. */
export const HOVER_BRIGHTEN_LIGHTNESS = 0.18;
/** Hover ring opacity: fainter than the selection ring (0.8). Hypothesis: visual check. */
export const HOVER_RING_OPACITY = 0.4;
/** Hover ring inner radius ratio: thinner than the selection ring (0.9). */
export const HOVER_RING_INNER_RATIO = 0.94;
export type Rgb01 = readonly [number, number, number];
/** HSL lightness of a colour with channels in 0 to 1. */
export function lightnessOf([r, g, b]: Rgb01): number {
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
}
function hueToChannel(p: number, q: number, tIn: number): number {
  const t = tIn < 0 ? tIn + 1 : tIn > 1 ? tIn - 1 : tIn;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}
/**
 * Raises the HSL lightness by `amount` (capped at 1), keeping hue and saturation, so a dark car
 * reads brighter without turning white. Channels in, channels out, all in 0 to 1.
 */
export function brightenRgb(
  rgb: Rgb01,
  amount: number = HOVER_BRIGHTEN_LIGHTNESS,
): [number, number, number] {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const target = Math.min(1, Math.max(l, l + (Number.isFinite(amount) ? amount : 0)));
  if (max === min) return [target, target, target];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === r
      ? ((g - b) / d + (g < b ? 6 : 0)) / 6
      : max === g
        ? ((b - r) / d + 2) / 6
        : ((r - g) / d + 4) / 6;
  const q = target < 0.5 ? target * (1 + s) : target + s - target * s;
  const p = 2 * target - q;
  return [hueToChannel(p, q, h + 1 / 3), hueToChannel(p, q, h), hueToChannel(p, q, h - 1 / 3)];
}
