// Pointer hit test for the study area box (scenario-setup-ux R13.4, R13.15). Pure: the caller
// supplies the projection, so this has no map dependency. Handles are checked before the inside of
// the box, so a corner that is also inside the box still resizes.
import type { BoxDraft } from './box-draft';
import { HANDLES, type Handle, type LngLat } from './box-interaction';
import type { HoverTarget } from './cursor-for';
export interface Pixel {
  readonly x: number;
  readonly y: number;
}
/** Half the side of a handle's hit area: 12 px gives the 24 by 24 CSS px minimum (R13.15). */
export const HANDLE_HIT_HALF_PX = 12;
export function handlePosition(box: BoxDraft, handle: Handle): LngLat {
  const midLon = (box.west + box.east) / 2;
  const midLat = (box.south + box.north) / 2;
  const lon = handle.includes('w') ? box.west : handle.includes('e') ? box.east : midLon;
  const lat = handle.includes('s') ? box.south : handle.includes('n') ? box.north : midLat;
  return [lon, lat];
}
export function hitTest(
  box: BoxDraft | null,
  pointer: Pixel,
  project: (at: LngLat) => Pixel,
  half = HANDLE_HIT_HALF_PX,
): HoverTarget {
  if (box === null) return { kind: 'outside' };
  let best: { handle: Handle; d: number } | null = null;
  for (const handle of HANDLES) {
    const p = project(handlePosition(box, handle));
    const dx = Math.abs(p.x - pointer.x);
    const dy = Math.abs(p.y - pointer.y);
    if (dx <= half && dy <= half) {
      const d = dx * dx + dy * dy;
      if (best === null || d < best.d) best = { handle, d };
    }
  }
  if (best !== null) return { kind: 'handle', handle: best.handle };
  const a = project([box.west, box.south]);
  const b = project([box.east, box.north]);
  const inside =
    pointer.x >= Math.min(a.x, b.x) &&
    pointer.x <= Math.max(a.x, b.x) &&
    pointer.y >= Math.min(a.y, b.y) &&
    pointer.y <= Math.max(a.y, b.y);
  return inside ? { kind: 'inside' } : { kind: 'outside' };
}
