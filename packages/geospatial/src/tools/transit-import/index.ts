// transit-import: collect public transit routes from OpenStreetMap (Overpass) as GeoJSON.
// Node-only tool, not part of the browser barrel. First slice: no SUMO network snapping.
import {
  DEFAULT_TIJUANA_BBOX,
  fetchTransitRoutes,
  validateBBox,
  type HttpClient,
  type OverpassOptions,
} from './overpass.js';
import { normalizeOverpass } from './normalize.js';
import { buildCoverageReport, type CoverageReport } from './report.js';
import type { BBox, OverpassResponse, TransitRouteCollection } from './types.js';
import { validateCandidates, type ValidateOptions } from './validate.js';

export * from './types.js';
export * from './overpass.js';
export * from './normalize.js';
export * from './validate.js';
export * from './report.js';
export * from './kml.js';
export * from './kml-pipeline.js';
export * from './kmz.js';

export interface ImportOptions {
  readonly bbox?: BBox;
  readonly retrievedAt: string;
  readonly cellMeters?: number;
  readonly validation?: Omit<ValidateOptions, 'bounds'> & { readonly bounds?: BBox };
}

export interface ImportResult {
  readonly collection: TransitRouteCollection;
  readonly report: CoverageReport;
}

/** Offline half of the pipeline: normalize, validate, report. */
export function processOverpass(response: OverpassResponse, options: ImportOptions): ImportResult {
  const bbox = options.bbox ?? DEFAULT_TIJUANA_BBOX;
  validateBBox(bbox);
  const normalized = normalizeOverpass(response, { retrievedAt: options.retrievedAt });
  const validated = validateCandidates(normalized.candidates, {
    ...options.validation,
    bounds: options.validation?.bounds ?? bbox,
  });
  const skipped = [...normalized.skipped, ...validated.skipped];
  const warnings = [...normalized.warnings, ...validated.warnings];
  return {
    collection: { type: 'FeatureCollection', features: validated.features },
    report: buildCoverageReport({
      features: validated.features,
      skipped,
      warnings,
      bbox,
      retrievedAt: options.retrievedAt,
      ...(options.cellMeters === undefined ? {} : { cellMeters: options.cellMeters }),
    }),
  };
}

/** Full pipeline with an injected HTTP client and clock. */
export async function importTransitRoutes(
  http: HttpClient,
  options: ImportOptions & Omit<OverpassOptions, 'http' | 'bbox'>,
): Promise<ImportResult> {
  const bbox = options.bbox ?? DEFAULT_TIJUANA_BBOX;
  const response = await fetchTransitRoutes({ ...options, http, bbox });
  return processOverpass(response, { ...options, bbox });
}
