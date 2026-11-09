// Cross-language fixture checks (task 9.5; Requirements 10.10, 10.13, 20.3).
// Python (`test_fixture_parity.py`) writes the parity files; this suite must agree with them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ZONA_RIO_FIXTURE_DIR } from '../src/fixtures.js';
import { createProjection } from '../src/projection.js';
import { RoadsFeatureCollectionSchema } from '../src/roads.js';

const PARITY_DIR = fileURLToPath(new URL('../fixtures/', import.meta.url));
const readJson = (...parts: string[]): unknown =>
  JSON.parse(readFileSync(join(...parts), 'utf8')) as unknown;

interface ProjectionPoints {
  projection: string;
  toleranceMeters: number;
  points: { lon: number; lat: number; x: number; y: number }[];
}
interface RoadsParity {
  networkRevisionId: string;
  featureCount: number;
  edgeCount: number;
  junctionCount: number;
  stopCount: number;
  transitRouteCount: number;
  transitRouteIds: string[];
}

describe('projection parity with Python (20.3)', () => {
  const fixture = readJson(PARITY_DIR, 'projection-points.json') as ProjectionPoints;

  it('has the documented 1 mm tolerance and a non-trivial point set', () => {
    expect(fixture.toleranceMeters).toBe(0.001);
    expect(fixture.points.length).toBeGreaterThanOrEqual(25);
  });

  it('converts every Python-written point to x/y within 1 mm', () => {
    const projection = createProjection(fixture.projection);
    for (const p of fixture.points) {
      const [x, y] = projection.toLocal([p.lon, p.lat]);
      expect(Math.abs(x - p.x), `x at ${String(p.lon)},${String(p.lat)}`).toBeLessThanOrEqual(
        fixture.toleranceMeters,
      );
      expect(Math.abs(y - p.y), `y at ${String(p.lon)},${String(p.lat)}`).toBeLessThanOrEqual(
        fixture.toleranceMeters,
      );
    }
  });

  it('converts Python x/y back to the same [longitude, latitude] within 1 mm of ground distance', () => {
    const projection = createProjection(fixture.projection);
    for (const p of fixture.points) {
      const [lon, lat] = projection.toWgs84([p.x, p.y]);
      const [x, y] = projection.toLocal([lon, lat]);
      expect(Math.hypot(x - p.x, y - p.y)).toBeLessThanOrEqual(fixture.toleranceMeters);
    }
  });
});

describe('roads.geojson parity with Python (10.10, 10.13)', () => {
  const reference = join(ZONA_RIO_FIXTURE_DIR, 'reference');
  const parity = readJson(PARITY_DIR, 'roads-parity.json') as RoadsParity;

  it('parses with RoadsFeatureCollectionSchema and matches the Python counts', () => {
    const roads = RoadsFeatureCollectionSchema.parse(readJson(reference, 'roads.geojson'));
    const kinds = roads.features.map((f) => f.properties.kind);
    expect(roads.networkRevisionId).toBe(parity.networkRevisionId);
    expect(roads.features).toHaveLength(parity.featureCount);
    expect(kinds.filter((k) => k === 'edge')).toHaveLength(parity.edgeCount);
    expect(kinds.filter((k) => k === 'junction')).toHaveLength(parity.junctionCount);
    expect(kinds.filter((k) => k === 'stop')).toHaveLength(parity.stopCount);
    expect(roads.transitRoutes).toHaveLength(parity.transitRouteCount);
    expect(roads.transitRoutes.map((r) => r.routeId)).toEqual(parity.transitRouteIds);
  });

  it('lists every default-headway route as DEFAULT in conversion-settings.json', () => {
    const roads = RoadsFeatureCollectionSchema.parse(readJson(reference, 'roads.geojson'));
    const settings = readJson(reference, 'conversion-settings.json') as {
      defaultHeadwayMinutes: number;
      transitRouteHeadwaySources: { routeId: string; source: string }[];
    };
    const sources = new Map(
      settings.transitRouteHeadwaySources.map((s) => [s.routeId, s.source] as const),
    );
    expect([...sources.keys()].sort()).toEqual(roads.transitRoutes.map((r) => r.routeId).sort());
    for (const route of roads.transitRoutes) {
      const source = sources.get(route.routeId);
      expect(['OSM_INTERVAL', 'DEFAULT']).toContain(source);
      if (source === 'DEFAULT') expect(route.headwayMinutes).toBe(settings.defaultHeadwayMinutes);
    }
  });
});
