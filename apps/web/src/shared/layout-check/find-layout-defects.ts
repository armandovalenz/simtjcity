// Pure layout defect detection (Requirement 15.19), used by the browser layout test (task 18.3).
export interface MeasuredBox {
  readonly id: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  /** Set by the browser test when an ancestor clips the box. */
  readonly clipped?: boolean;
}

export type LayoutDefect =
  | { readonly kind: 'TRUNCATED'; readonly id: string }
  | { readonly kind: 'CLIPPED'; readonly id: string }
  | { readonly kind: 'OVERLAP'; readonly ids: readonly [string, string] };

/** Touching edges share no area, so only a strictly positive intersection is an overlap. */
function overlaps(a: MeasuredBox, b: MeasuredBox): boolean {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0;
}

/** Truncated and clipped per box, in input order, then overlaps per unordered pair (i < j). */
export function findLayoutDefects(boxes: readonly MeasuredBox[]): LayoutDefect[] {
  const defects: LayoutDefect[] = [];
  for (const box of boxes) {
    if (box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight) {
      defects.push({ kind: 'TRUNCATED', id: box.id });
    }
    if (box.clipped === true) defects.push({ kind: 'CLIPPED', id: box.id });
  }
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      if (a !== undefined && b !== undefined && overlaps(a, b)) {
        defects.push({ kind: 'OVERLAP', ids: [a.id, b.id] });
      }
    }
  }
  return defects;
}
