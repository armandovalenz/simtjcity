// Coverage report. Every number is computed from the accepted features and the skip list passed in.
import { distanceMeters, localFrame, type LonLat } from '../../metric.js';
import { OSM_PROVENANCE_BASE } from './normalize.js';
import type { BBox, Provenance, RouteWarning, SkippedRoute, TransitRouteFeature } from './types.js';

export const DEFAULT_GRID_CELL_METERS = 500;

export interface CoverageReport {
  readonly source: Provenance;
  readonly bbox: BBox;
  /** Relations seen: accepted plus skipped. */
  readonly routesFound: number;
  readonly routesAccepted: number;
  readonly routesSkipped: readonly SkippedRoute[];
  readonly skippedByReason: Readonly<Record<string, number>>;
  readonly acceptedByMode: Readonly<Record<string, number>>;
  readonly totalKm: number;
  readonly stops: { readonly total: number; readonly unique: number };
  /** Share of grid cells over the whole bbox (water and rural cells included) touched by a route. */
  readonly grid: {
    readonly cellMeters: number;
    readonly totalCells: number;
    readonly coveredCells: number;
    readonly share: number;
  };
  readonly warningsByCode: Readonly<Record<string, number>>;
  readonly warnings: readonly RouteWarning[];
}

export interface ReportInput {
  readonly features: readonly TransitRouteFeature[];
  readonly skipped: readonly SkippedRoute[];
  readonly warnings: readonly RouteWarning[];
  readonly bbox: BBox;
  readonly retrievedAt: string;
  readonly cellMeters?: number;
  /** Defaults to OSM provenance built from `retrievedAt`. */
  readonly source?: Provenance;
}

export function lineLengthMeters(line: readonly LonLat[]): number {
  let total = 0;
  for (let i = 0; i + 1 < line.length; i += 1) {
    total += distanceMeters(line[i] as LonLat, line[i + 1] as LonLat);
  }
  return total;
}

const count = <T>(items: readonly T[], key: (item: T) => string): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const item of items) out[key(item)] = (out[key(item)] ?? 0) + 1;
  return out;
};

/** Cells touched by the lines, found by sampling each segment at half-cell steps. */
export function coveredCells(
  lines: readonly (readonly LonLat[])[],
  bbox: BBox,
  cellMeters: number,
): { totalCells: number; covered: number } {
  const [w, s, e, n] = bbox;
  const frame = localFrame((s + n) / 2);
  const dLon = cellMeters / frame.metersPerDegreeLon;
  const dLat = cellMeters / frame.metersPerDegreeLat;
  const cols = Math.max(1, Math.ceil((e - w) / dLon));
  const rows = Math.max(1, Math.ceil((n - s) / dLat));
  const hit = new Set<number>();
  const mark = (lon: number, lat: number): void => {
    if (lon < w || lon > e || lat < s || lat > n) return;
    const c = Math.min(cols - 1, Math.floor((lon - w) / dLon));
    const r = Math.min(rows - 1, Math.floor((lat - s) / dLat));
    hit.add(r * cols + c);
  };
  for (const line of lines) {
    for (let i = 0; i < line.length; i += 1) {
      const a = line[i] as LonLat;
      mark(a[0], a[1]);
      const b = line[i + 1];
      if (!b) continue;
      const steps = Math.ceil(distanceMeters(a, b) / (cellMeters / 2));
      for (let k = 1; k < steps; k += 1) {
        const t = k / steps;
        mark(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
      }
    }
  }
  return { totalCells: cols * rows, covered: hit.size };
}

export function buildCoverageReport(input: ReportInput): CoverageReport {
  const cellMeters = input.cellMeters ?? DEFAULT_GRID_CELL_METERS;
  const lines = input.features.map((f) => f.geometry.coordinates);
  const grid = coveredCells(lines, input.bbox, cellMeters);
  const stopIds = input.features.flatMap((f) => f.properties.stops.map((s) => s.stopId));
  const meters = lines.reduce((sum, l) => sum + lineLengthMeters(l), 0);
  return {
    source: input.source ?? { ...OSM_PROVENANCE_BASE, retrievedAt: input.retrievedAt },
    bbox: input.bbox,
    routesFound: input.features.length + input.skipped.length,
    routesAccepted: input.features.length,
    routesSkipped: input.skipped,
    skippedByReason: count(input.skipped, (s) => s.reason),
    acceptedByMode: count(input.features, (f) => f.properties.mode),
    totalKm: Math.round(meters) / 1000,
    stops: { total: stopIds.length, unique: new Set(stopIds).size },
    grid: {
      cellMeters,
      totalCells: grid.totalCells,
      coveredCells: grid.covered,
      share: grid.covered / grid.totalCells,
    },
    warningsByCode: count(input.warnings, (w) => w.code),
    warnings: input.warnings,
  };
}

function sourceLine(s: Provenance): string {
  return s.source === 'osm'
    ? `Source: OpenStreetMap, ${s.license}. ${s.attribution}. Retrieved ${s.retrievedAt}.`
    : `Source: Google My Maps KML "${s.title}" (mapId ${s.mapId}). License: ${s.license}. ${s.attribution}. Note: ${s.note}. File modified ${s.retrievedAt}.`;
}

export function renderReportMarkdown(r: CoverageReport): string {
  const rows = (o: Readonly<Record<string, number>>): string =>
    Object.entries(o)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `| ${k} | ${String(v)} |`)
      .join('\n') || '| none | 0 |';
  return [
    '# Transit import coverage report',
    '',
    sourceLine(r.source),
    `Bounding box [west, south, east, north]: ${r.bbox.join(', ')}`,
    '',
    `- Routes found: ${String(r.routesFound)} (accepted ${String(r.routesAccepted)}, skipped ${String(r.routesSkipped.length)})`,
    `- Total length: ${String(r.totalKm)} km`,
    `- Stops: ${String(r.stops.total)} (${String(r.stops.unique)} unique)`,
    `- Grid coverage: ${String(r.grid.coveredCells)} of ${String(r.grid.totalCells)} cells of ${String(r.grid.cellMeters)} m (${(r.grid.share * 100).toFixed(2)}%). The denominator is the whole bounding box, including non-urban and water cells.`,
    '',
    '## Accepted by mode',
    '| mode | routes |',
    '|---|---|',
    rows(r.acceptedByMode),
    '',
    '## Skipped by reason',
    '| reason | routes |',
    '|---|---|',
    rows(r.skippedByReason),
    '',
    '## Skipped routes',
    ...(r.routesSkipped.length === 0
      ? ['none']
      : r.routesSkipped.map((s) => `- ${s.routeId}: ${s.reason}. ${s.detail}`)),
    '',
    '## Warnings by code',
    '| code | count |',
    '|---|---|',
    rows(r.warningsByCode),
    '',
  ].join('\n');
}
