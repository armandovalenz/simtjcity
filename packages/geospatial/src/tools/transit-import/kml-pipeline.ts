// Offline KML pipeline: read bytes, normalize, validate, report. Reuses the OSM path's
// validateCandidates and buildCoverageReport; adds per-operator and terminal accounting.
import { validateBBox } from './overpass.js';
import { KML_MODE_ASSUMPTION, normalizeKmlText, readKmlBytes } from './kml.js';
import {
  buildCoverageReport,
  lineLengthMeters,
  renderReportMarkdown,
  type CoverageReport,
} from './report.js';
import { insideBounds, validateCandidates, type ValidateOptions } from './validate.js';
import type {
  BBox,
  SkippedRoute,
  TerminalCollection,
  TransitRouteCollection,
  TransitRouteFeature,
} from './types.js';

/**
 * Covers Tijuana, Playas de Rosarito, Tecate and La Rumorosa [west, south, east, north].
 * Chosen from place locations, not from the source file. Not an official boundary.
 */
export const DEFAULT_BORDER_REGION_BBOX: BBox = [-117.2, 32.2, -116.0, 32.65];

export interface KmlImportOptions {
  readonly retrievedAt: string;
  readonly mapId: string;
  readonly title?: string;
  readonly bbox?: BBox;
  readonly cellMeters?: number;
  readonly validation?: Omit<ValidateOptions, 'bounds' | 'warnOnNoStops'>;
}

export interface OperatorSummary {
  readonly routes: number;
  readonly km: number;
  readonly modes: readonly string[];
}

export interface KmlCoverageReport extends CoverageReport {
  readonly assumptions: readonly string[];
  readonly byOperator: Readonly<Record<string, OperatorSummary>>;
  readonly routeNamesByOperator: Readonly<Record<string, readonly string[]>>;
  readonly terminals: {
    readonly found: number;
    readonly accepted: number;
    readonly skipped: readonly SkippedRoute[];
  };
}

export interface KmlImportResult {
  readonly routes: TransitRouteCollection;
  readonly terminals: TerminalCollection;
  readonly report: KmlCoverageReport;
}

const NO_OPERATOR = '(no folder)';

function summarize(
  features: readonly TransitRouteFeature[],
): Pick<KmlCoverageReport, 'byOperator' | 'routeNamesByOperator'> {
  const byOperator: Record<string, { routes: number; meters: number; modes: Set<string> }> = {};
  const names: Record<string, string[]> = {};
  for (const f of features) {
    const op = f.properties.operator ?? NO_OPERATOR;
    const s = (byOperator[op] ??= { routes: 0, meters: 0, modes: new Set() });
    s.routes += 1;
    s.meters += lineLengthMeters(f.geometry.coordinates);
    s.modes.add(f.properties.mode);
    (names[op] ??= []).push(f.properties.name ?? f.properties.routeId);
  }
  return {
    byOperator: Object.fromEntries(
      Object.entries(byOperator).map(([k, v]) => [
        k,
        { routes: v.routes, km: Math.round(v.meters) / 1000, modes: [...v.modes].sort() },
      ]),
    ),
    routeNamesByOperator: names,
  };
}

export function processKml(bytes: Uint8Array, options: KmlImportOptions): KmlImportResult {
  const bbox = options.bbox ?? DEFAULT_BORDER_REGION_BBOX;
  validateBBox(bbox);
  const normalized = normalizeKmlText(readKmlBytes(bytes), {
    retrievedAt: options.retrievedAt,
    mapId: options.mapId,
    ...(options.title === undefined ? {} : { title: options.title }),
  });
  // Each KML line is one hand-drawn LineString, so there are no join gaps to tolerate.
  const validated = validateCandidates(normalized.candidates, {
    ...options.validation,
    bounds: bbox,
    warnOnNoStops: false,
  });
  const terminalsFound = normalized.terminals.length + normalized.skippedTerminals.length;
  const terminals = normalized.terminals.filter((t) => {
    const outside = t.geometry.coordinates.flat().filter((c) => !insideBounds(c, bbox)).length;
    if (outside > 0) {
      normalized.skippedTerminals.push({
        routeId: t.properties.terminalId,
        reason: 'OUT_OF_BOUNDS',
        detail: `${String(outside)} polygon point(s) outside bounds`,
      });
    }
    return outside === 0;
  });
  const base = buildCoverageReport({
    features: validated.features,
    skipped: [...normalized.skipped, ...validated.skipped],
    warnings: [...normalized.warnings, ...validated.warnings],
    bbox,
    retrievedAt: options.retrievedAt,
    source: normalized.provenance,
    ...(options.cellMeters === undefined ? {} : { cellMeters: options.cellMeters }),
  });
  return {
    routes: { type: 'FeatureCollection', features: validated.features },
    terminals: { type: 'FeatureCollection', features: terminals },
    report: {
      ...base,
      assumptions: [
        KML_MODE_ASSUMPTION,
        'Route lines are hand-drawn in the source map and are not snapped to any road network.',
        'Fare, schedule and destination strings are copied as raw text from descriptions and are unverified.',
      ],
      ...summarize(validated.features),
      terminals: {
        found: terminalsFound,
        accepted: terminals.length,
        skipped: normalized.skippedTerminals,
      },
    },
  };
}

export function renderKmlReportMarkdown(r: KmlCoverageReport): string {
  const ops = Object.keys(r.byOperator).sort((a, b) => a.localeCompare(b));
  return [
    renderReportMarkdown(r),
    '## Assumptions',
    ...r.assumptions.map((a) => `- ${a}`),
    '',
    '## Routes by operator folder',
    '| operator | routes | km | mode |',
    '|---|---|---|---|',
    ...ops.map((o) => {
      const s = r.byOperator[o] as OperatorSummary;
      return `| ${o} | ${String(s.routes)} | ${String(s.km)} | ${s.modes.join(', ')} |`;
    }),
    '',
    '## Route names by operator',
    ...ops.flatMap((o) => [
      `### ${o}`,
      ...(r.routeNamesByOperator[o] ?? []).map((n) => `- ${n}`),
      '',
    ]),
    '## Terminals',
    `- Found ${String(r.terminals.found)}, accepted ${String(r.terminals.accepted)}, skipped ${String(r.terminals.skipped.length)}`,
    ...r.terminals.skipped.map((s) => `- ${s.routeId}: ${s.reason}. ${s.detail}`),
    '',
  ].join('\n');
}
