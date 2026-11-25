// Transit reference catalog: types and boundary validation (pure). The display GeoJSON comes from a
// presigned S3 URL, so it is untrusted input. Invalid features are skipped and counted; an
// invalid or oversized file as a whole is rejected. Coordinates are `[longitude, latitude]`.
import { TRANSIT_CATALOG_VERSION_PATTERN } from '@simtj/contracts';

export type TransitCatalogRole = 'transitRoutes' | 'transitTerminals';
export type TransitMode = 'bus' | 'share_taxi';
export type TransitTier = 'good' | 'review' | 'failed';
export type TerminalKind = 'BASE' | 'EXCLUDED';

/** Hard cap on one downloaded display file (the real files are about 1.08 MB and 15 KB). */
export const MAX_TRANSIT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TRANSIT_FEATURES = 20_000;
const MAX_POSITIONS_PER_FEATURE = 200_000;
const MAX_NAME_LENGTH = 300;
const MAX_TEXT_LENGTH = 2_000;
const MAX_ATTRIBUTION_LENGTH = 500;

export type Position = [longitude: number, latitude: number];

export interface TransitRouteProperties {
  routeId: string;
  name: string;
  operator: string;
  mode: TransitMode;
  tier: TransitTier;
  matchedRatio: number;
  fareText: string | null;
  scheduleText: string | null;
}
export interface TransitTerminalProperties {
  terminalId: string;
  name: string;
  operator: string;
  kind: TerminalKind;
}
export interface TransitRouteFeature {
  type: 'Feature';
  geometry:
    | { type: 'LineString'; coordinates: Position[] }
    | { type: 'MultiLineString'; coordinates: Position[][] };
  properties: TransitRouteProperties;
}
export interface TransitTerminalFeature {
  type: 'Feature';
  geometry: { type: 'Polygon'; coordinates: Position[][] };
  properties: TransitTerminalProperties;
}
export interface TransitCollection<F> {
  type: 'FeatureCollection';
  features: F[];
}
export interface ParsedTransitFile<F> {
  catalogVersion: string;
  attribution: string;
  license: string | null;
  collection: TransitCollection<F>;
  /** Features dropped for invalid geometry or properties. */
  skipped: number;
}
export type TransitParseFailure = 'tooLarge' | 'malformed';
export type TransitParseResult<F> =
  { ok: true; value: ParsedTransitFile<F> } | { ok: false; reason: TransitParseFailure };

const MODES: readonly string[] = ['bus', 'share_taxi'];
const TIERS: readonly string[] = ['good', 'review', 'failed'];
const KINDS: readonly string[] = ['BASE', 'EXCLUDED'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function requiredString(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' || trimmed.length > max ? null : trimmed;
}
function optionalString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' || trimmed.length > MAX_TEXT_LENGTH ? null : trimmed;
}

/** `[lon, lat]` with finite values in range; any altitude member is dropped. */
export function toPosition(value: unknown): Position | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const lon: unknown = value[0];
  const lat: unknown = value[1];
  if (typeof lon !== 'number' || typeof lat !== 'number') return null;
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return null;
  return [lon, lat];
}
function toLine(value: unknown, budget: { left: number }): Position[] | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  budget.left -= value.length;
  if (budget.left < 0) return null;
  const out: Position[] = [];
  for (const item of value) {
    const position = toPosition(item);
    if (position === null) return null;
    out.push(position);
  }
  return out;
}
function toRing(value: unknown, budget: { left: number }): Position[] | null {
  if (!Array.isArray(value) || value.length < 4) return null;
  budget.left -= value.length;
  if (budget.left < 0) return null;
  const out: Position[] = [];
  for (const item of value) {
    const position = toPosition(item);
    if (position === null) return null;
    out.push(position);
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (first === undefined || last === undefined) return null;
  if (first[0] !== last[0] || first[1] !== last[1]) return null;
  return out;
}

export function validateRouteFeature(raw: unknown): TransitRouteFeature | null {
  if (!isRecord(raw) || raw['type'] !== 'Feature') return null;
  const props = raw['properties'];
  const geometry = raw['geometry'];
  if (!isRecord(props) || !isRecord(geometry)) return null;
  const routeId = requiredString(props['routeId'], MAX_NAME_LENGTH);
  const name = requiredString(props['name'], MAX_NAME_LENGTH);
  const operator = requiredString(props['operator'], MAX_NAME_LENGTH);
  const mode = props['mode'];
  const tier = props['tier'];
  const matchedRatio = props['matchedRatio'];
  if (routeId === null || name === null || operator === null) return null;
  if (typeof mode !== 'string' || !MODES.includes(mode)) return null;
  if (typeof tier !== 'string' || !TIERS.includes(tier)) return null;
  if (typeof matchedRatio !== 'number' || !Number.isFinite(matchedRatio)) return null;
  if (matchedRatio < 0 || matchedRatio > 1) return null;
  const properties: TransitRouteProperties = {
    routeId,
    name,
    operator,
    mode: mode as TransitMode,
    tier: tier as TransitTier,
    matchedRatio,
    fareText: optionalString(props['fareText']),
    scheduleText: optionalString(props['scheduleText']),
  };
  const budget = { left: MAX_POSITIONS_PER_FEATURE };
  if (geometry['type'] === 'LineString') {
    const line = toLine(geometry['coordinates'], budget);
    if (line === null) return null;
    return {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: line },
      properties,
    };
  }
  if (geometry['type'] === 'MultiLineString') {
    const parts = geometry['coordinates'];
    if (!Array.isArray(parts) || parts.length === 0) return null;
    const lines: Position[][] = [];
    for (const part of parts) {
      const line = toLine(part, budget);
      if (line === null) return null;
      lines.push(line);
    }
    return {
      type: 'Feature',
      geometry: { type: 'MultiLineString', coordinates: lines },
      properties,
    };
  }
  return null;
}

export function validateTerminalFeature(raw: unknown): TransitTerminalFeature | null {
  if (!isRecord(raw) || raw['type'] !== 'Feature') return null;
  const props = raw['properties'];
  const geometry = raw['geometry'];
  if (!isRecord(props) || !isRecord(geometry)) return null;
  const terminalId = requiredString(props['terminalId'], MAX_NAME_LENGTH);
  const name = requiredString(props['name'], MAX_NAME_LENGTH);
  const operator = requiredString(props['operator'], MAX_NAME_LENGTH);
  const kind = props['kind'];
  if (terminalId === null || name === null || operator === null) return null;
  if (typeof kind !== 'string' || !KINDS.includes(kind)) return null;
  if (geometry['type'] !== 'Polygon') return null;
  const rings = geometry['coordinates'];
  if (!Array.isArray(rings) || rings.length === 0) return null;
  const budget = { left: MAX_POSITIONS_PER_FEATURE };
  const out: Position[][] = [];
  for (const ring of rings) {
    const checked = toRing(ring, budget);
    if (checked === null) return null;
    out.push(checked);
  }
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: out },
    properties: { terminalId, name, operator, kind: kind as TerminalKind },
  };
}

function parseFile<F>(
  bytes: ArrayBuffer | string,
  validate: (raw: unknown) => F | null,
): TransitParseResult<F> {
  const text = typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes);
  const size =
    typeof bytes === 'string' ? new TextEncoder().encode(bytes).length : bytes.byteLength;
  if (size > MAX_TRANSIT_FILE_BYTES) return { ok: false, reason: 'tooLarge' };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (!isRecord(json) || json['type'] !== 'FeatureCollection') {
    return { ok: false, reason: 'malformed' };
  }
  const version = json['catalogVersion'];
  const attribution = requiredString(json['attribution'], MAX_ATTRIBUTION_LENGTH);
  const features = json['features'];
  if (
    typeof version !== 'string' ||
    !TRANSIT_CATALOG_VERSION_PATTERN.test(version) ||
    attribution === null ||
    !Array.isArray(features) ||
    features.length > MAX_TRANSIT_FEATURES
  ) {
    return { ok: false, reason: 'malformed' };
  }
  const valid: F[] = [];
  let skipped = 0;
  for (const raw of features) {
    const feature = validate(raw);
    if (feature === null) skipped += 1;
    else valid.push(feature);
  }
  return {
    ok: true,
    value: {
      catalogVersion: version,
      attribution,
      license: optionalString(json['license']),
      collection: { type: 'FeatureCollection', features: valid },
      skipped,
    },
  };
}

export function parseTransitRoutes(
  bytes: ArrayBuffer | string,
): TransitParseResult<TransitRouteFeature> {
  return parseFile(bytes, validateRouteFeature);
}
export function parseTransitTerminals(
  bytes: ArrayBuffer | string,
): TransitParseResult<TransitTerminalFeature> {
  return parseFile(bytes, validateTerminalFeature);
}

/** Sorted, unique operator names across routes and terminals. */
export function listOperators(
  routes: readonly TransitRouteFeature[],
  terminals: readonly TransitTerminalFeature[],
): string[] {
  const set = new Set<string>();
  for (const f of routes) set.add(f.properties.operator);
  for (const f of terminals) set.add(f.properties.operator);
  return [...set].sort(compareCodeUnits);
}

export function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
