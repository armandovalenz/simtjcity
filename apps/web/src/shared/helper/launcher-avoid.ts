// Launcher avoidance. Elements that the floating Spín launcher must not cover declare
// `data-spin-avoid`. This file holds the pure offset computation and the attribute name; the DOM
// wiring is in `use-launcher-avoid.ts`. Features import only `SPIN_AVOID_ATTRIBUTE` (via
// `shared/helper`), never the widget.

/** Attribute a feature sets on any element the Spín launcher must stay clear of. */
export const SPIN_AVOID_ATTRIBUTE = 'data-spin-avoid';
/** Minimum space between the lifted launcher's bottom edge and the top of an avoided element. */
export const SPIN_AVOID_CLEARANCE_PX = 12;

export interface AvoidRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface LauncherLiftInput {
  /** Resting (unlifted) rect of the launcher container, including the hover toolbar. */
  readonly container: AvoidRect;
  /** Resting (unlifted) rect of the launcher button. */
  readonly button: AvoidRect;
  /** On-screen rects of the `data-spin-avoid` elements. */
  readonly avoid: readonly AvoidRect[];
  readonly viewport: { readonly width: number; readonly height: number };
  readonly clearance?: number;
}

/**
 * How many pixels to lift the launcher above its resting position so that its bottom edge sits at
 * least `clearance` above the highest avoided element in its column. Never negative, and never more
 * than the container's resting top, so the container stays inside the viewport.
 */
export function computeLauncherLift(input: LauncherLiftInput): number {
  const { container, button, viewport } = input;
  const clearance = input.clearance ?? SPIN_AVOID_CLEARANCE_PX;
  const column = input.avoid.filter(
    (r) =>
      r.right > r.left &&
      r.bottom > r.top &&
      r.right > container.left &&
      r.left < container.right &&
      r.bottom > 0 &&
      r.top < viewport.height &&
      r.right > 0 &&
      r.left < viewport.width,
  );
  const limit = Math.max(0, container.top);
  let lift = 0;
  // A lifted launcher can land on another element, so settle; each pass can only add a rect.
  for (let pass = 0; pass <= column.length; pass += 1) {
    const top = button.top - lift;
    const bottom = button.bottom - lift;
    let next = lift;
    for (const r of column) {
      if (r.bottom > top && r.top < bottom + clearance) {
        next = Math.max(next, button.bottom - r.top + clearance);
      }
    }
    next = Math.min(next, limit);
    if (next === lift) break;
    lift = next;
  }
  return Math.max(0, lift);
}
