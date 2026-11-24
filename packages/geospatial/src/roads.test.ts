import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { BaseTransitRouteSchema, RoadsFeatureCollectionSchema } from './roads.js';
import { checkRoadsSchema, renderRoadsSchema } from './tools/roads-schema.js';

const valid = (): Record<string, unknown> => ({
  type: 'FeatureCollection',
  schemaVersion: '1.0.0',
  networkRevisionId: 'net-zona-rio-01',
  transitRoutes: [
    {
      routeId: 'osm-route-1001',
      name: 'Ruta 1',
      stopIds: ['stop-a', 'stop-b'],
      headwayMinutes: 15,
    },
  ],
  features: [
    {
      type: 'Feature',
      id: 'edge-1',
      geometry: {
        type: 'LineString',
        coordinates: [
          [-117.0, 32.52],
          [-117.01, 32.53],
        ],
      },
      properties: {
        kind: 'edge',
        fromJunctionId: 'j-1',
        toJunctionId: 'j-2',
        laneCount: 2,
        allowsVehicles: true,
        allowsBus: true,
        inStudyArea: true,
        speedMps: 13.9,
      },
    },
    {
      type: 'Feature',
      id: 'j-1',
      geometry: { type: 'Point', coordinates: [-117.0, 32.52] },
      properties: {
        kind: 'junction',
        signalized: true,
        signalPhases: [{ phaseId: 'phase-0', durationSeconds: 30 }],
      },
    },
    {
      type: 'Feature',
      id: 'stop-a',
      geometry: { type: 'Point', coordinates: [-117.0, 32.52] },
      properties: { kind: 'stop', edgeId: 'edge-1' },
    },
  ],
});

/** Every issue path, descending into `invalid_union` branches. */
function paths(error: z.ZodError): string[] {
  const out: string[] = [];
  const visit = (
    issues: readonly z.core.$ZodIssue[],
    prefix: (string | number | symbol)[],
  ): void => {
    for (const issue of issues) {
      const here = [...prefix, ...issue.path];
      if (issue.code === 'invalid_union') {
        for (const branch of issue.errors) visit(branch, here);
      } else {
        out.push(here.map(String).join('/'));
      }
    }
  };
  visit(error.issues, []);
  return out;
}

function failPaths(input: unknown): string[] {
  const result = RoadsFeatureCollectionSchema.safeParse(input);
  expect(result.success).toBe(false);
  return result.success ? [] : paths(result.error);
}

describe('RoadsFeatureCollectionSchema (GP-25)', () => {
  it('parses a valid collection', () => {
    expect(RoadsFeatureCollectionSchema.safeParse(valid()).success).toBe(true);
  });

  it('accepts an empty transitRoutes member but requires it', () => {
    const doc = valid();
    doc['transitRoutes'] = [];
    expect(RoadsFeatureCollectionSchema.safeParse(doc).success).toBe(true);
    delete doc['transitRoutes'];
    expect(failPaths(doc)).toContain('transitRoutes');
  });

  it('rejects a route with one stop at transitRoutes/0/stopIds', () => {
    const doc = valid();
    doc['transitRoutes'] = [{ routeId: 'osm-route-1', stopIds: ['stop-a'], headwayMinutes: 10 }];
    expect(failPaths(doc)).toContain('transitRoutes/0/stopIds');
  });

  it('rejects a repeated stop at transitRoutes/0/stopIds', () => {
    const doc = valid();
    doc['transitRoutes'] = [
      { routeId: 'osm-route-1', stopIds: ['stop-a', 'stop-a'], headwayMinutes: 10 },
    ];
    expect(failPaths(doc)).toContain('transitRoutes/0/stopIds');
  });

  it('rejects headway 0 at transitRoutes/0/headwayMinutes', () => {
    const doc = valid();
    doc['transitRoutes'] = [
      { routeId: 'osm-route-1', stopIds: ['stop-a', 'stop-b'], headwayMinutes: 0 },
    ];
    expect(failPaths(doc)).toContain('transitRoutes/0/headwayMinutes');
  });

  it('rejects a [lat, lon]-swapped edge at its coordinates', () => {
    const doc = valid();
    const edge = (doc['features'] as { geometry: { coordinates: number[][] } }[])[0];
    if (edge === undefined) throw new Error('fixture');
    edge.geometry.coordinates = [
      [32.52, -117.0],
      [32.53, -117.01],
    ];
    expect(failPaths(doc)).toContain('features/0/geometry/coordinates/0/1');
  });

  it('rejects unsorted or duplicate routes, a bad routeId and unknown members', () => {
    const route = (id: string): object => ({
      routeId: id,
      stopIds: ['stop-a', 'stop-b'],
      headwayMinutes: 5,
    });
    const unsorted = valid();
    unsorted['transitRoutes'] = [route('osm-route-2'), route('osm-route-1')];
    expect(failPaths(unsorted)).toContain('transitRoutes');
    expect(BaseTransitRouteSchema.safeParse(route('route-1')).success).toBe(false);
    expect(BaseTransitRouteSchema.safeParse({ ...route('osm-route-1'), extra: 1 }).success).toBe(
      false,
    );
    expect(RoadsFeatureCollectionSchema.safeParse({ ...valid(), extra: 1 }).success).toBe(false);
  });

  it('rejects headway above MAX_HEADWAY_MINUTES and a fractional headway', () => {
    const base = { routeId: 'osm-route-1', stopIds: ['a', 'b'] };
    expect(BaseTransitRouteSchema.safeParse({ ...base, headwayMinutes: 120 }).success).toBe(true);
    expect(BaseTransitRouteSchema.safeParse({ ...base, headwayMinutes: 121 }).success).toBe(false);
    expect(BaseTransitRouteSchema.safeParse({ ...base, headwayMinutes: 7.5 }).success).toBe(false);
  });
});

describe('RoadsFeatureCollectionSchema schema versions and catalog routes (DC-48)', () => {
  const catalogRoute = (routeId: string): Record<string, unknown> => ({
    routeId,
    name: 'Operator · Ruta',
    stopIds: ['cstop-r1-000', 'cstop-r1-001'],
    headwayMinutes: 15,
  });

  it.each(['1.0.0', '1.0.7', '1.1.0', '1.1.4'])('reads schemaVersion %s', (schemaVersion) => {
    expect(RoadsFeatureCollectionSchema.safeParse({ ...valid(), schemaVersion }).success).toBe(
      true,
    );
  });

  it.each(['1.2.0', '2.0.0', '1.1.01', '1.1', '1.1.0\n'])('rejects schemaVersion %s', (v) => {
    expect(RoadsFeatureCollectionSchema.safeParse({ ...valid(), schemaVersion: v }).success).toBe(
      false,
    );
  });

  it('accepts catalog base routes next to OSM ones, sorted by routeId', () => {
    const doc = valid();
    doc['schemaVersion'] = '1.1.0';
    doc['transitRoutes'] = [
      catalogRoute('catalog-route-kml-1LMUYlEwYEH1aoW3flb0jpUIh-IM-0-0'),
      catalogRoute('catalog-route-kml-1LMUYlEwYEH1aoW3flb0jpUIh-IM-0-3-p2'),
      { ...catalogRoute('osm-route-1001') },
    ];
    expect(RoadsFeatureCollectionSchema.safeParse(doc).success).toBe(true);
  });

  it.each([
    'catalog-route-',
    'catalog-route--a',
    'catalog-route-a b',
    `catalog-route-${'a'.repeat(65)}`,
    'catalog-routes-a',
    'osm-route-',
    'osm-route-1a',
  ])('rejects the route id %j', (routeId) => {
    expect(BaseTransitRouteSchema.safeParse(catalogRoute(routeId)).success).toBe(false);
  });

  it('accepts the longest catalog route id: 64 characters after the prefix', () => {
    expect(
      BaseTransitRouteSchema.safeParse(catalogRoute(`catalog-route-${'a'.repeat(64)}`)).success,
    ).toBe(true);
  });
});

describe('roads JSON Schema (check:schema)', () => {
  it('is draft 2020-12, LF only, sorted, and equals the committed file', () => {
    const text = renderRoadsSchema();
    expect(text).not.toContain('\r');
    expect(text.endsWith('}\n')).toBe(true);
    const doc = JSON.parse(text) as Record<string, unknown>;
    expect(doc['$schema']).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(Object.keys(doc)).toEqual([...Object.keys(doc)].sort());
    expect(checkRoadsSchema()).toEqual([]);
  });

  it('reports a missing or differing committed file', () => {
    expect(checkRoadsSchema('/nonexistent-dir-for-roads-schema')).toHaveLength(1);
  });
});
