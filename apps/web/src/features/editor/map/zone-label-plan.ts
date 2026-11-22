// Which zone labels the map draws (scenario-setup-ux R9.1, R9.2, R9.4). One label per zone: its name
// and, when it has entrances or exits, a second line "{n} entrances, {m} exits". The Label_Budget
// keeps at most 12 and drops a label that would overlap a better-ranked one. Pure.
import type { Position } from '@simtj/contracts';
import { MAX_LABELS, placeLabels, type LabelCandidate } from './label-budget';
import type { ZoneLabelPlan } from './sources';

export interface ZoneLabelInput {
  readonly zoneId: string;
  readonly kind: 'INTERNAL' | 'SURROUNDING';
  readonly name: string;
  /** The "{n} entrances, {m} exits" text, or `null` for a zone with neither. */
  readonly badge: string | null;
  /** Any monotone size measure; the bounding-box area in square degrees is enough to rank. */
  readonly size: number;
  readonly selected: boolean;
  /** Screen position of the zone's anchor, or `null` when the map cannot project. */
  readonly anchor: { readonly x: number; readonly y: number } | null;
}

const CHAR_PX = 7;
const LINE_PX = 16;

export function labelText(input: Pick<ZoneLabelInput, 'name' | 'badge'>): string {
  return input.badge === null ? input.name : `${input.name}\n${input.badge}`;
}

export function planZoneLabels(
  zones: readonly ZoneLabelInput[],
  max: number = MAX_LABELS,
): Map<string, ZoneLabelPlan> {
  const candidates: LabelCandidate[] = zones.map((z, i) => {
    const text = labelText(z);
    const lines = text.split('\n');
    const width = Math.max(...lines.map((l) => l.length)) * CHAR_PX;
    const height = lines.length * LINE_PX;
    // Without a projection every label gets its own far-apart rectangle, so only the cap applies.
    const x = z.anchor === null ? i * 1_000_000 : z.anchor.x - width / 2;
    const y = z.anchor === null ? 0 : z.anchor.y - height / 2;
    return {
      id: z.zoneId,
      selected: z.selected,
      kind: z.kind,
      size: z.size,
      rect: { x, y, width, height },
    };
  });
  const placed = new Set(placeLabels(candidates, max).map((c) => c.id));
  return new Map(
    zones.map((z) => [z.zoneId, { text: labelText(z), labeled: placed.has(z.zoneId) }]),
  );
}

/** Bounding-box area of a polygon's outer ring, in square degrees. */
export function polygonSize(ring: readonly Position[]): number {
  if (ring.length === 0) return 0;
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
}
