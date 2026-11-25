// Label budget (scenario-setup-ux R9.1, R9.4). Chooses which zone labels and badges to draw: at
// most `MAX_LABELS`, ranked by selection, then place kind (inside before outside), then size, and
// greedily skipping a candidate whose screen rectangle overlaps one already placed. Pure; ties
// break on `id`, so the result does not depend on input order.
export const MAX_LABELS = 12;
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface LabelCandidate {
  readonly id: string;
  readonly selected: boolean;
  readonly kind: 'INTERNAL' | 'SURROUNDING';
  /** Area of the place in square metres, or any monotone size measure. */
  readonly size: number;
  readonly rect: Rect;
}
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
function rank(a: LabelCandidate, b: LabelCandidate): number {
  if (a.selected !== b.selected) return a.selected ? -1 : 1;
  if (a.kind !== b.kind) return a.kind === 'INTERNAL' ? -1 : 1;
  if (a.size !== b.size) return b.size - a.size;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
export function placeLabels(
  candidates: readonly LabelCandidate[],
  max: number = MAX_LABELS,
): LabelCandidate[] {
  const placed: LabelCandidate[] = [];
  for (const c of [...candidates].sort(rank)) {
    if (placed.length >= max) break;
    if (placed.some((p) => overlaps(p.rect, c.rect))) continue;
    placed.push(c);
  }
  return placed;
}
