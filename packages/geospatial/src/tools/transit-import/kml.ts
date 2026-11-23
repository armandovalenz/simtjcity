// KML adapter: a Google My Maps export (.kmz or .kml) -> TransitRouteFeature candidates and
// terminal polygons. Pure and deterministic; the clock is injected through `retrievedAt`.
// Nothing is dropped silently: every removal is a skipped item or a warning.
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { GeoValidationError } from '../../errors.js';
import { localFrame, type LonLat } from '../../metric.js';
import { extractKmlFromKmz, looksLikeZip, MAX_KML_BYTES } from './kmz.js';
import { dedupeConsecutive, type RouteCandidate } from './normalize.js';
import type {
  KmlProvenance,
  RouteWarning,
  SkippedRoute,
  TerminalFeature,
  TransitMode,
} from './types.js';

export const KML_SOURCE = 'google-my-maps-kml' as const;

/**
 * ASSUMPTION, not data: the KML carries no vehicle type. Folders named "Taxis" or starting with
 * "Calafias" are mapped to `share_taxi`; every other folder is mapped to `bus`. Folder names are
 * compared trimmed, case-insensitive and without accents.
 */
export const KML_MODE_ASSUMPTION =
  'Mode is inferred from the folder name, not read from the source: folders "Taxis" and "Calafias *" map to share_taxi, all other folders map to bus.';

const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

export function modeForFolder(folderName: string | null): TransitMode {
  const f = fold(folderName ?? '');
  return f === 'taxis' || f.startsWith('calafias') ? 'share_taxi' : 'bus';
}

export interface KmlOptions {
  readonly retrievedAt: string;
  readonly mapId: string;
  /** Overrides the Document name only for provenance; defaults to the Document `<name>`. */
  readonly title?: string;
}

export const kmlProvenance = (
  title: string,
  mapId: string,
  retrievedAt: string,
): KmlProvenance => ({
  source: KML_SOURCE,
  title,
  mapId,
  retrievedAt,
  license: 'not stated by publisher; published publicly by Ruta 664',
  attribution:
    'Ruta 664 (https://ruta664.wordpress.com/), mapa "Transporte Público Tijuana" en Google My Maps',
  note: 'data may be outdated (publisher last updated ~2021)',
});

export interface KmlNormalizeResult {
  readonly candidates: RouteCandidate[];
  readonly terminals: TerminalFeature[];
  readonly skipped: SkippedRoute[];
  readonly skippedTerminals: SkippedRoute[];
  readonly warnings: RouteWarning[];
  readonly provenance: KmlProvenance;
}

const ENTITY_NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Plain text from description HTML: tags and images removed, entities decoded once. */
export function htmlToText(html: string): string {
  const noBlocks = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<img\b[^>]*>/gi, ' ')
    .replace(/<\s*(br|\/p|\/div|\/li|\/tr|\/h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ');
  const decoded = noBlocks.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, body: string) => {
    if (body.startsWith('#')) {
      const cp =
        body[1]?.toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isInteger(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    return ENTITY_NAMED[body.toLowerCase()] ?? m;
  });
  return decoded
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u00a0\t\r ]+/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join('\n');
}

/** Raw substrings of the description. Never converted to numbers. */
export function extractDescriptionFields(text: string): {
  scheduleText: string | null;
  fareText: string | null;
  destinationsText: string | null;
} {
  const pick = (re: RegExp): string | null => re.exec(text)?.[1]?.trim() || null;
  return {
    scheduleText: pick(/Horario:\s*([^\n]*?)(?=\s+(?:Tarifa|Destinos?|Estudiantes?)\b|\n|$)/i),
    fareText: pick(/(Tarifa[^\n]*?)(?=\s+(?:Horario|Destinos?)\b|\n|$)/i),
    destinationsText: pick(/Destinos?:\s*([^\n]*?)(?=\s+(?:Tarifa|Horario)\b|\n|$)/i),
  };
}

const ARRAY_TAGS = new Set(['Folder', 'Placemark', 'LineString', 'Polygon', 'innerBoundaryIs']);
const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  ignoreDeclaration: true,
  processEntities: true,
  removeNSPrefix: true,
  isArray: (tagName) => ARRAY_TAGS.has(tagName),
});

type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);
const asNodes = (v: unknown): Node[] =>
  Array.isArray(v) ? v.filter(isNode) : isNode(v) ? [v] : [];
const textOf = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
};

type CoordParse = { ok: true; coords: LonLat[] } | { ok: false; bad: string };
/** KML order is `lon,lat[,alt]`. Altitude is dropped. */
export function parseKmlCoordinates(text: string): CoordParse {
  const coords: LonLat[] = [];
  for (const token of text.split(/\s+/).filter((t) => t.length > 0)) {
    const parts = token.split(',');
    const lon = parts.length >= 2 && parts.length <= 3 ? Number(parts[0]) : Number.NaN;
    const lat = Number(parts[1]);
    const alt = parts[2];
    if (
      !/^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(parts[0] ?? '') ||
      !/^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(parts[1] ?? '') ||
      (alt !== undefined && alt !== '' && !Number.isFinite(Number(alt))) ||
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      Math.abs(lon) > 180 ||
      Math.abs(lat) > 90
    ) {
      return { ok: false, bad: `invalid coordinate "${token.slice(0, 40)}"` };
    }
    coords.push([lon, lat]);
  }
  return { ok: true, coords };
}

/** Area centroid of the outer ring in a local metric frame; vertex mean if the area is ~0. */
export function ringCentroid(ring: readonly LonLat[]): LonLat {
  const pts = ring.length > 1 ? ring.slice(0, -1) : ring;
  const meanLon = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const meanLat = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const f = localFrame(meanLat);
  let a2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i] as LonLat;
    const q = pts[(i + 1) % pts.length] as LonLat;
    const x0 = (p[0] - meanLon) * f.metersPerDegreeLon;
    const y0 = (p[1] - meanLat) * f.metersPerDegreeLat;
    const x1 = (q[0] - meanLon) * f.metersPerDegreeLon;
    const y1 = (q[1] - meanLat) * f.metersPerDegreeLat;
    const cross = x0 * y1 - x1 * y0;
    a2 += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  if (Math.abs(a2) < 1e-6) return [meanLon, meanLat];
  return [
    meanLon + cx / (3 * a2) / f.metersPerDegreeLon,
    meanLat + cy / (3 * a2) / f.metersPerDegreeLat,
  ];
}

/** Rejects DTDs and entity declarations, then validates well-formedness. */
function parseXml(xml: string): Node {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new GeoValidationError('KML with a DOCTYPE or ENTITY declaration is rejected', '/kml');
  }
  // fast-xml-parser is lenient; require well-formed XML first. XMLValidator is deprecated in
  // favour of a package that is not a workspace dependency (same note as zones/taz-parser.ts).
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const valid = XMLValidator.validate(xml);
  if (valid !== true) {
    throw new GeoValidationError(`KML is not well-formed XML: ${valid.err.msg}`, '/kml');
  }
  const doc: unknown = parser.parse(xml);
  const kml = isNode(doc) ? doc.kml : undefined;
  if (!isNode(kml)) throw new GeoValidationError('missing <kml> root element', '/kml');
  return kml;
}

interface Group {
  readonly name: string | null;
  readonly placemarks: Node[];
}

/** Folders in depth-first document order, then a virtual last group for placemarks outside any folder. */
function collectGroups(container: Node): Group[] {
  const groups: Group[] = [];
  const visit = (node: Node): void => {
    for (const folder of asNodes(node.Folder)) {
      groups.push({ name: textOf(folder.name), placemarks: asNodes(folder.Placemark) });
      visit(folder);
    }
  };
  visit(container);
  const loose = asNodes(container.Placemark);
  if (loose.length > 0) groups.push({ name: null, placemarks: loose });
  return groups;
}

type RingsParse =
  { ok: true; rings: LonLat[][] } | { ok: false; reason: SkippedRoute['reason']; detail: string };

/** Outer ring then holes. Unclosed rings are closed with a warning (GeoJSON needs closed rings). */
function parseRings(poly: Node, id: string, warnings: RouteWarning[]): RingsParse {
  const rings: LonLat[][] = [];
  const sources = [
    asNodes(asNodes(poly.outerBoundaryIs)[0]?.LinearRing)[0],
    ...asNodes(poly.innerBoundaryIs).map((b) => asNodes(b.LinearRing)[0]),
  ];
  for (const [ringIndex, ringNode] of sources.entries()) {
    const parsed = parseKmlCoordinates(textOf(ringNode?.coordinates) ?? '');
    if (!parsed.ok) {
      return {
        ok: false,
        reason: 'INVALID_COORDINATE',
        detail: `ring ${String(ringIndex)}: ${parsed.bad}`,
      };
    }
    const ring = [...parsed.coords];
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first && last && (first[0] !== last[0] || first[1] !== last[1])) {
      ring.push(first);
      warnings.push({
        routeId: id,
        code: 'RING_CLOSED',
        detail: `ring ${String(ringIndex)} was not closed; the first position was appended`,
      });
    }
    if (ring.length < 4) {
      return {
        ok: false,
        reason: 'GEOMETRY_TOO_SHORT',
        detail: `ring ${String(ringIndex)} has fewer than 3 distinct positions`,
      };
    }
    rings.push(ring);
  }
  return { ok: true, rings };
}

export function normalizeKmlText(xml: string, options: KmlOptions): KmlNormalizeResult {
  const kml = parseXml(xml);
  const container = isNode(kml.Document) ? kml.Document : kml;
  const title = options.title ?? textOf(container.name) ?? 'Transporte Público Tijuana';
  const provenance = kmlProvenance(title, options.mapId, options.retrievedAt);
  const out: KmlNormalizeResult = {
    candidates: [],
    terminals: [],
    skipped: [],
    skippedTerminals: [],
    warnings: [],
    provenance,
  };
  for (const [folderIndex, group] of collectGroups(container).entries()) {
    for (const [placemarkIndex, pm] of group.placemarks.entries()) {
      const id = `kml-${options.mapId}-${String(folderIndex)}-${String(placemarkIndex)}`;
      const lines = asNodes(pm.LineString);
      const polygons = asNodes(pm.Polygon);
      const name = textOf(pm.name);
      const operator = group.name?.trim() || null;
      const rawDescription = typeof pm.description === 'string' ? pm.description : '';
      const description = htmlToText(rawDescription) || null;
      const skip = (reason: SkippedRoute['reason'], detail: string, terminal = false): void => {
        (terminal ? out.skippedTerminals : out.skipped).push({ routeId: id, reason, detail });
      };
      if (lines.length === 1 && polygons.length === 0 && pm.MultiGeometry === undefined) {
        const parsed = parseKmlCoordinates(textOf(lines[0]?.coordinates) ?? '');
        if (!parsed.ok) {
          skip('INVALID_COORDINATE', parsed.bad);
          continue;
        }
        const deduped = dedupeConsecutive(parsed.coords);
        if (deduped.removed > 0) {
          out.warnings.push({
            routeId: id,
            code: 'DUPLICATE_CONSECUTIVE_POINTS',
            detail: `${String(deduped.removed)} repeated point(s) collapsed`,
          });
        }
        if (deduped.coords.length < 2) {
          skip('GEOMETRY_TOO_SHORT', 'fewer than 2 distinct coordinates');
          continue;
        }
        out.candidates.push({
          joinGapsMeters: [],
          feature: {
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: deduped.coords },
            properties: {
              routeId: id,
              mode: modeForFolder(group.name),
              name,
              ref: null,
              operator,
              direction: null,
              stops: [],
              provenance,
              description,
              ...extractDescriptionFields(description ?? ''),
            },
          },
        });
      } else if (polygons.length === 1 && lines.length === 0 && pm.MultiGeometry === undefined) {
        const poly = polygons[0] as Node;
        const parsedRings = parseRings(poly, id, out.warnings);
        if (!parsedRings.ok) {
          skip(parsedRings.reason, parsedRings.detail, true);
          continue;
        }
        const rings = parsedRings.rings;
        out.terminals.push({
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: rings },
          properties: {
            terminalId: id,
            name,
            operator,
            description,
            centroid: ringCentroid(rings[0] as LonLat[]),
            provenance,
          },
        });
      } else {
        skip(
          'UNSUPPORTED_GEOMETRY',
          `placemark has ${String(lines.length)} LineString, ${String(polygons.length)} Polygon${pm.MultiGeometry === undefined ? '' : ', MultiGeometry'}; only one LineString or one Polygon is supported`,
        );
      }
    }
  }
  return out;
}

/** Reads a .kmz or .kml from bytes (zip is detected by signature). Rejects > 20 MB. */
export function readKmlBytes(bytes: Uint8Array): string {
  if (bytes.length > MAX_KML_BYTES) {
    throw new GeoValidationError(
      `file is ${String(bytes.length)} bytes; limit is ${String(MAX_KML_BYTES)}`,
      '/kml',
    );
  }
  if (looksLikeZip(bytes)) return extractKmlFromKmz(bytes);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
