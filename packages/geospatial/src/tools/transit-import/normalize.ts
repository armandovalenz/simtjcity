// Overpass elements -> one GeoJSON LineString per route relation, with ordered stops.
// Pure and deterministic: the clock is injected through `retrievedAt`. Nothing is dropped
// silently; every removal is returned as a skipped route or a warning.
import { distanceMeters, type LonLat } from '../../metric.js';
import {
  TRANSIT_MODES,
  type OverpassElement,
  type OverpassMember,
  type OverpassResponse,
  type Provenance,
  type RouteWarning,
  type SkippedRoute,
  type TransitMode,
  type TransitRouteFeature,
  type TransitStop,
} from './types.js';

/** Endpoints closer than this are the same point. */
export const JOIN_TOLERANCE_METERS = 0.5;
const WAY_ROLES = new Set(['', 'forward', 'backward', 'route']);
const STOP_ROLES = new Set(['stop', 'stop_entry_only', 'stop_exit_only']);

export interface RouteCandidate {
  readonly feature: TransitRouteFeature;
  /** Distance between consecutive member ways that do not touch, in order along the route. */
  readonly joinGapsMeters: readonly number[];
}

export interface NormalizeResult {
  readonly candidates: RouteCandidate[];
  readonly skipped: SkippedRoute[];
  readonly warnings: RouteWarning[];
}

export interface NormalizeOptions {
  readonly retrievedAt: string;
  readonly modes?: readonly TransitMode[];
}

export const OSM_PROVENANCE_BASE = {
  source: 'osm',
  license: 'ODbL',
  attribution: '© OpenStreetMap contributors',
} as const;

export const routeIdOf = (relationId: number): string => `osm-route-${String(relationId)}`;

function validLonLat(lon: unknown, lat: unknown): boolean {
  return (
    typeof lon === 'number' &&
    typeof lat === 'number' &&
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    Math.abs(lon) <= 180 &&
    Math.abs(lat) <= 90
  );
}

const tag = (tags: Readonly<Record<string, string>> | undefined, key: string): string | null => {
  const v = tags?.[key]?.trim();
  return v ? v : null;
};

function directionOf(tags: Readonly<Record<string, string>> | undefined): string | null {
  const explicit = tag(tags, 'direction');
  if (explicit) return explicit;
  const from = tag(tags, 'from');
  const to = tag(tags, 'to');
  if (from && to) return `${from} → ${to}`;
  return to ? `→ ${to}` : null;
}

type WayParse = { ok: true; coords: LonLat[]; incomplete: boolean } | { ok: false; bad: string };

function parseWay(member: OverpassMember): WayParse {
  const out: LonLat[] = [];
  let incomplete = false;
  for (const p of member.geometry ?? []) {
    if (p === null) {
      incomplete = true;
    } else if (!validLonLat(p.lon, p.lat)) {
      return {
        ok: false,
        bad: `way ${String(member.ref)} has a non-finite or out-of-range coordinate`,
      };
    } else {
      out.push([p.lon, p.lat]);
    }
  }
  return { ok: true, coords: out, incomplete };
}

/** Chains member ways in relation order, orienting each by endpoint proximity, never by role. */
function stitch(ways: LonLat[][]): { coords: LonLat[]; gaps: number[] } {
  const first = ways[0] as LonLat[];
  let current: LonLat[] = first;
  if (ways.length > 1) {
    const next = ways[1] as LonLat[];
    const ends = [next[0], next[next.length - 1]] as LonLat[];
    const fwd = Math.min(...ends.map((e) => distanceMeters(first[first.length - 1] as LonLat, e)));
    const rev = Math.min(...ends.map((e) => distanceMeters(first[0] as LonLat, e)));
    if (rev < fwd) current = [...first].reverse();
  }
  const coords: LonLat[] = [...current];
  const gaps: number[] = [];
  for (const way of ways.slice(1)) {
    const end = coords[coords.length - 1] as LonLat;
    const dStart = distanceMeters(end, way[0] as LonLat);
    const dEnd = distanceMeters(end, way[way.length - 1] as LonLat);
    const oriented = dEnd < dStart ? [...way].reverse() : way;
    const gap = Math.min(dStart, dEnd);
    if (gap <= JOIN_TOLERANCE_METERS) coords.push(...oriented.slice(1));
    else {
      gaps.push(gap);
      coords.push(...oriented);
    }
  }
  return { coords, gaps };
}

export function dedupeConsecutive(coords: LonLat[]): { coords: LonLat[]; removed: number } {
  const out: LonLat[] = [];
  for (const c of coords) {
    const last = out[out.length - 1];
    if (!last || last[0] !== c[0] || last[1] !== c[1]) out.push(c);
  }
  return { coords: out, removed: coords.length - out.length };
}

export function normalizeOverpass(
  response: OverpassResponse,
  options: NormalizeOptions,
): NormalizeResult {
  const modes: readonly string[] = options.modes ?? TRANSIT_MODES;
  const provenance: Provenance = { ...OSM_PROVENANCE_BASE, retrievedAt: options.retrievedAt };
  const nodes = new Map<number, OverpassElement>();
  for (const el of response.elements) if (el.type === 'node') nodes.set(el.id, el);

  const result: NormalizeResult = { candidates: [], skipped: [], warnings: [] };
  const skip = (id: number, reason: SkippedRoute['reason'], detail: string): void => {
    result.skipped.push({ routeId: routeIdOf(id), reason, detail });
  };
  const warn = (id: number, code: RouteWarning['code'], detail: string): void => {
    result.warnings.push({ routeId: routeIdOf(id), code, detail });
  };

  for (const rel of response.elements) {
    if (rel.type !== 'relation') continue;
    const mode = tag(rel.tags, 'route');
    if (tag(rel.tags, 'type') !== 'route' || mode === null || !modes.includes(mode)) {
      skip(
        rel.id,
        'UNSUPPORTED_MODE',
        `type=${String(tag(rel.tags, 'type'))} route=${String(mode)}`,
      );
      continue;
    }

    const ways: LonLat[][] = [];
    let bad: string | undefined;
    let incompleteWays = 0;
    const stops: TransitStop[] = [];
    for (const m of rel.members ?? []) {
      const role = m.role ?? '';
      if (m.type === 'way' && WAY_ROLES.has(role)) {
        const parsed = parseWay(m);
        if (!parsed.ok) {
          bad = parsed.bad;
          break;
        }
        if (parsed.incomplete || parsed.coords.length < 2) incompleteWays += 1;
        if (parsed.coords.length >= 2) ways.push(parsed.coords);
      } else if (m.type === 'node' && STOP_ROLES.has(role)) {
        const node = nodes.get(m.ref);
        const lon = m.lon ?? node?.lon;
        const lat = m.lat ?? node?.lat;
        if (!validLonLat(lon, lat)) {
          warn(rel.id, 'STOP_MISSING_POSITION', `stop node ${String(m.ref)} has no valid position`);
          continue;
        }
        stops.push({
          stopId: String(m.ref),
          name: tag(node?.tags, 'name'),
          ref: tag(node?.tags, 'ref'),
          position: [lon as number, lat as number],
          sequence: stops.length,
          role,
        });
      }
    }
    if (bad) {
      skip(rel.id, 'INVALID_COORDINATE', bad);
      continue;
    }
    if (ways.length === 0) {
      skip(rel.id, 'NO_WAY_GEOMETRY', 'relation has no way members with usable geometry');
      continue;
    }
    if (incompleteWays > 0) {
      warn(
        rel.id,
        'INCOMPLETE_MEMBER_GEOMETRY',
        `${String(incompleteWays)} way member(s) had missing geometry points`,
      );
    }

    const stitched = stitch(ways);
    const deduped = dedupeConsecutive(stitched.coords);
    if (deduped.removed > 0) {
      warn(
        rel.id,
        'DUPLICATE_CONSECUTIVE_POINTS',
        `${String(deduped.removed)} repeated point(s) collapsed`,
      );
    }
    if (deduped.coords.length < 2) {
      skip(rel.id, 'GEOMETRY_TOO_SHORT', 'fewer than 2 distinct coordinates');
      continue;
    }

    result.candidates.push({
      joinGapsMeters: stitched.gaps,
      feature: {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: deduped.coords },
        properties: {
          routeId: routeIdOf(rel.id),
          osmRelationId: rel.id,
          mode: mode as TransitMode,
          name: tag(rel.tags, 'name'),
          ref: tag(rel.tags, 'ref'),
          operator: tag(rel.tags, 'operator'),
          direction: directionOf(rel.tags),
          stops,
          provenance,
        },
      },
    });
  }
  return result;
}
