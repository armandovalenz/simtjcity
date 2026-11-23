// Test-only builders for transit display files. Synthetic data; not real Ruta 664 content.
import type { ParsedTransitFile } from './transit-data';

export const TEST_CATALOG_VERSION = 'transit-catalog-0123456789ab';

export function routeFeature(
  routeId: string,
  operator: string,
  overrides: Record<string, unknown> = {},
  geometry: unknown = {
    type: 'MultiLineString',
    coordinates: [
      [
        [-117.03, 32.52],
        [-117.02, 32.53],
      ],
    ],
  },
): unknown {
  return {
    type: 'Feature',
    geometry,
    properties: {
      routeId,
      name: `Route ${routeId}`,
      operator,
      mode: 'bus',
      tier: 'good',
      matchedRatio: 0.9,
      fareText: '$12 MXN',
      scheduleText: '05:00-22:00',
      ...overrides,
    },
  };
}

export function terminalFeature(terminalId: string, operator: string): unknown {
  return {
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-117.03, 32.52],
          [-117.029, 32.52],
          [-117.029, 32.521],
          [-117.03, 32.52],
        ],
      ],
    },
    properties: { terminalId, name: `Terminal ${terminalId}`, operator, kind: 'BASE' },
  };
}

export function collection(
  features: unknown[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    type: 'FeatureCollection',
    catalogVersion: TEST_CATALOG_VERSION,
    attribution: 'Ruta 664 + © OpenStreetMap contributors ODbL',
    license: 'ODbL-1.0 (OSM); Ruta 664 unlicensed',
    features,
    ...extra,
  };
}

export function parsedOf<F>(features: F[]): ParsedTransitFile<F> {
  return {
    catalogVersion: TEST_CATALOG_VERSION,
    attribution: 'Ruta 664 + © OpenStreetMap contributors ODbL',
    license: null,
    collection: { type: 'FeatureCollection', features },
    skipped: 0,
  };
}
