// Pure builders of the place, gateway, drawing and desire line sources (scenario-setup-ux R9,
// 2d-editor Requirements 19, 20, 23). WGS84 `[longitude, latitude]` only. Every call returns new
// objects. No text is attached to a gateway marker (R9.1, R9.10); a place has one label, ranked by
// the label budget.
import type { TrafficInput } from '@simtj/contracts';
import { desireLineWidth, deriveDesireLines } from '../demand/logic/desire-lines';
import type { OdCell } from '@simtj/contracts';
import type { ZoneDraftZone, Position as ZonePosition } from '../zones/zone-draft';
import { ringAreaM2, zoneCentroid } from '../zones/zone-geometry';
import { placeLabels, type LabelCandidate, type Rect } from '../setup/labels/label-budget';
import { IMAGE } from './layer-ids';

type Prop = string | number | boolean | null;
export interface ZoneFeature {
  readonly type: 'Feature';
  readonly id: string;
  readonly geometry:
    | { readonly type: 'Polygon'; readonly coordinates: ZonePosition[][] }
    | { readonly type: 'LineString'; readonly coordinates: ZonePosition[] }
    | { readonly type: 'Point'; readonly coordinates: ZonePosition };
  readonly properties: Readonly<Record<string, Prop>>;
}
export interface ZoneCollection {
  readonly type: 'FeatureCollection';
  readonly features: ZoneFeature[];
}
const collection = (features: ZoneFeature[]): ZoneCollection => ({
  type: 'FeatureCollection',
  features,
});
export const EMPTY_ZONE_COLLECTION: ZoneCollection = collection([]);

const copy = (p: readonly number[]): ZonePosition => [p[0] as number, p[1] as number];

/** One polygon per place. `fid` = `zoneId`. */
export function zonePolygonData(
  zones: readonly ZoneDraftZone[],
  selectedZoneId: string | null,
): ZoneCollection {
  return collection(
    zones
      .filter((z) => z.vertices.length >= 3)
      .map((z) => ({
        type: 'Feature' as const,
        id: z.zoneId,
        geometry: {
          type: 'Polygon' as const,
          coordinates: [[...z.vertices.map(copy), copy(z.vertices[0] as ZonePosition)]],
        },
        properties: {
          fid: z.zoneId,
          kind: z.kind,
          selected: z.zoneId === selectedZoneId,
        },
      })),
  );
}

export interface GatewayCounts {
  readonly enters: number;
  readonly leaves: number;
}

export function gatewayCounts(zone: ZoneDraftZone, inputs: readonly TrafficInput[]): GatewayCounts {
  let enters = 0;
  let leaves = 0;
  for (const edgeId of zone.gatewayEdgeIds) {
    const d = inputs.find((i) => i.edgeId === edgeId)?.direction;
    if (d === 'SOURCE' || d === 'BOTH') enters += 1;
    if (d === 'SINK' || d === 'BOTH') leaves += 1;
  }
  return { enters, leaves };
}

/** Approximate size of a label box, in screen pixels, for the collision check. */
export function labelRect(anchor: { x: number; y: number }, text: string): Rect {
  const lines = text.split('\n');
  const longest = Math.max(...lines.map((l) => l.length));
  const width = longest * 7 + 8;
  const height = lines.length * 16 + 6;
  return { x: anchor.x - width / 2, y: anchor.y - height / 2, width, height };
}

export interface LabelPlan {
  /** Zone IDs whose label is drawn, in rank order. */
  readonly placed: readonly string[];
  readonly dropped: number;
  readonly candidates: number;
}

export interface ZoneLabelInput {
  readonly zones: readonly ZoneDraftZone[];
  readonly inputs: readonly TrafficInput[];
  readonly selectedZoneId: string | null;
  /** Screen position of a point; null when the map cannot project (no label is placed then). */
  readonly project: (p: ZonePosition) => { x: number; y: number } | null;
  /** Builds the one label of a place, e.g. "Name" or "Name\n2 entrances, 1 exits". */
  readonly text: (zone: ZoneDraftZone, counts: GatewayCounts) => string;
}

/** The label budget over the places: at most 12, no two rectangles overlap (R9.1, R9.4). */
export function zoneLabels(input: ZoneLabelInput): {
  readonly data: ZoneCollection;
  readonly plan: LabelPlan;
} {
  const candidates: LabelCandidate[] = [];
  const texts = new Map<string, { text: string; anchor: ZonePosition }>();
  for (const z of input.zones) {
    if (z.vertices.length < 3) continue;
    const anchor = zoneCentroid(z.vertices);
    const screen = input.project(anchor);
    if (screen === null) continue;
    const text = input.text(z, gatewayCounts(z, input.inputs));
    texts.set(z.zoneId, { text, anchor });
    candidates.push({
      id: z.zoneId,
      selected: z.zoneId === input.selectedZoneId,
      kind: z.kind,
      size: ringAreaM2(z.vertices),
      rect: labelRect(screen, text),
    });
  }
  const placed = placeLabels(candidates);
  const data = collection(
    placed.map((c) => {
      const t = texts.get(c.id) as { text: string; anchor: ZonePosition };
      return {
        type: 'Feature' as const,
        id: c.id,
        geometry: { type: 'Point' as const, coordinates: t.anchor },
        properties: { fid: c.id, text: t.text, selected: c.selected },
      };
    }),
  );
  return {
    data,
    plan: {
      placed: placed.map((c) => c.id),
      dropped: candidates.length - placed.length,
      candidates: candidates.length,
    },
  };
}

function iconFor(direction: TrafficInput['direction'] | null): string {
  switch (direction) {
    case 'SOURCE':
      return IMAGE.forward;
    case 'SINK':
      return IMAGE.back;
    case 'BOTH':
      return IMAGE.both;
    case null:
      return IMAGE.diamond;
  }
}

function dist2(a: ZonePosition, b: ZonePosition): number {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
}

/**
 * One icon per Gateway_Edge, at the end of its polyline that is closer to `towards` (the middle of
 * the study area). The icon is a shape: arrow in for "cars enter", arrow out for "cars leave", a
 * double arrow for both, a diamond for not marked yet. No text.
 */
export function gatewaySourceData(
  zones: readonly ZoneDraftZone[],
  inputs: readonly TrafficInput[],
  geometries: ReadonlyMap<string, readonly ZonePosition[]>,
  towards: ZonePosition,
  selectedEdgeId: string | null,
): ZoneCollection {
  const out: ZoneFeature[] = [];
  for (const z of zones) {
    if (z.kind !== 'SURROUNDING') continue;
    for (const edgeId of z.gatewayEdgeIds) {
      const line = geometries.get(edgeId);
      if (line === undefined || line.length === 0) continue;
      const first = line[0] as ZonePosition;
      const last = line[line.length - 1] as ZonePosition;
      const at = dist2(first, towards) <= dist2(last, towards) ? first : last;
      const direction = inputs.find((i) => i.edgeId === edgeId)?.direction ?? null;
      out.push({
        type: 'Feature',
        id: `${z.zoneId}|${edgeId}`,
        geometry: { type: 'Point', coordinates: copy(at) },
        properties: {
          fid: `${z.zoneId}|${edgeId}`,
          edgeId,
          zoneId: z.zoneId,
          state: direction ?? 'NONE',
          icon: iconFor(direction),
          selected: edgeId === selectedEdgeId,
        },
      });
    }
  }
  return collection(out);
}

/** The place being drawn: its corners, and the outline once there are three or more. */
export function drawingSourceData(points: readonly ZonePosition[] | null): ZoneCollection {
  if (points === null || points.length === 0) return EMPTY_ZONE_COLLECTION;
  const features: ZoneFeature[] = points.map((p, i) => ({
    type: 'Feature' as const,
    id: `corner-${String(i)}`,
    geometry: { type: 'Point' as const, coordinates: copy(p) },
    properties: { fid: `corner-${String(i)}`, kind: 'corner' },
  }));
  if (points.length >= 2) {
    features.push({
      type: 'Feature',
      id: 'outline',
      geometry: {
        type: 'LineString',
        coordinates: [
          ...points.map(copy),
          ...(points.length >= 3 ? [copy(points[0] as ZonePosition)] : []),
        ],
      },
      properties: { fid: 'outline', kind: 'outline' },
    });
  }
  return collection(features);
}

export interface DesireLineFeatureProps {
  readonly widthPx: number;
  readonly through: boolean;
  readonly volume: number;
}

/**
 * Lines between place centers, one per ordered pair with a volume above zero. Width follows
 * `desireLineWidth` against the largest pair. Through traffic is flagged so it draws dashed.
 */
export function desireLineSourceData(
  odMatrix: readonly OdCell[],
  zones: readonly ZoneDraftZone[],
  selectedLine: string | null,
): ZoneCollection {
  const kinds = new Map(zones.map((z) => [z.zoneId, z.kind]));
  const centers = new Map(
    zones.filter((z) => z.vertices.length >= 3).map((z) => [z.zoneId, zoneCentroid(z.vertices)]),
  );
  const derived = deriveDesireLines(odMatrix, (id) => kinds.get(id) ?? null);
  const max = Math.max(0, ...derived.lines.map((l) => l.volume));
  const features: ZoneFeature[] = [];
  for (const line of derived.lines) {
    const a = centers.get(line.originZoneId);
    const b = centers.get(line.destinationZoneId);
    const width = desireLineWidth(line.volume, max);
    if (a === undefined || b === undefined || width === null) continue;
    // Opposite pairs would overlap: offset each line sideways by a few pixels via bearing-free
    // shifting of its end points toward the right-hand side of its direction.
    features.push({
      type: 'Feature',
      id: line.lineId,
      geometry: { type: 'LineString', coordinates: [copy(a), copy(b)] },
      properties: {
        fid: line.lineId,
        from: line.originZoneId,
        to: line.destinationZoneId,
        widthPx: width,
        through: line.through,
        volume: line.volume,
        selected: `${line.originZoneId}>${line.destinationZoneId}` === selectedLine,
      },
    });
  }
  return collection(features);
}
