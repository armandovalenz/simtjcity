// Example tests for the transit stop catalog contract (DC-48): the two new documents, the
// 1.1.0 additions to ConversionSettings and IdMapping, and back-compat with the 1.0.0 fixtures.
// The properties are in `transit-stop-catalog.property.test.ts`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTRACT_FIXTURES_DIR } from '../fixtures-path.js';
import { parseContract } from '../validate.js';
const read = (...parts: string[]): Record<string, unknown> =>
  JSON.parse(readFileSync(join(CONTRACT_FIXTURES_DIR, ...parts), 'utf8')) as Record<
    string,
    unknown
  >;
function issues(contract: Parameters<typeof parseContract>[0], doc: unknown) {
  const result = parseContract(contract, doc);
  return result.ok ? [] : result.issues.fieldErrors.map((e) => ({ path: e.path, code: e.code }));
}
describe('transit stop catalog contract (DC-48)', () => {
  it('parses the manifest and the stops fixtures', () => {
    expect(
      issues(
        'TransitStopCatalogManifest',
        read('valid', 'transit-stop-catalog-manifest', '1.0.0', 'full.json'),
      ),
    ).toEqual([]);
    expect(
      issues(
        'TransitStopCatalogStops',
        read('valid', 'transit-stop-catalog-stops', '1.0.0', 'full.json'),
      ),
    ).toEqual([]);
    expect(
      issues(
        'TransitStopCatalogStops',
        read('valid', 'transit-stop-catalog-stops', '1.0.0', 'empty.json'),
      ),
    ).toEqual([]);
  });
  it('rejects spacing outside 100..2000 as a bound violation at /spacingMeters', () => {
    const doc = read('valid', 'transit-stop-catalog-manifest', '1.0.0', 'full.json');
    for (const spacingMeters of [99, 2001]) {
      const got = issues('TransitStopCatalogManifest', { ...doc, spacingMeters });
      expect(got.map((i) => i.path)).toEqual(['/spacingMeters']);
    }
  });
  it('rejects a wrong dataLabel and a wrong method', () => {
    const doc = read('valid', 'transit-stop-catalog-manifest', '1.0.0', 'full.json');
    expect(
      issues('TransitStopCatalogManifest', { ...doc, dataLabel: 'OBSERVED_STOPS' }).map(
        (i) => i.path,
      ),
    ).toEqual(['/dataLabel']);
    expect(
      issues('TransitStopCatalogManifest', { ...doc, method: 'SNAPPED' }).map((i) => i.path),
    ).toEqual(['/method']);
  });
  it('rejects a stop id that is not SUMO-id-safe and a negative distance', () => {
    const doc = read('valid', 'transit-stop-catalog-stops', '1.0.0', 'full.json') as {
      features: { properties: Record<string, unknown> }[];
    };
    const bad = structuredClone(doc);
    const [first, second] = bad.features;
    if (first === undefined || second === undefined) throw new Error('fixture has no features');
    first.properties['stopId'] = 'cstop r1 000';
    second.properties['distanceAlongMeters'] = -1;
    expect(issues('TransitStopCatalogStops', bad).map((i) => i.path)).toEqual([
      '/features/0/properties/stopId',
      '/features/1/properties/distanceAlongMeters',
    ]);
  });
  it('parses ConversionSettings 1.1.0 with a transitCatalog and CATALOG_DEFAULT', () => {
    const doc = read('valid', 'conversion-settings', '1.1.0', 'catalog-routes.json');
    expect(issues('ConversionSettings', doc)).toEqual([]);
    expect(
      issues('ConversionSettings', {
        ...doc,
        excludedCatalogRoutes: [{ catalogRouteId: 'r1', reason: 'NOPE' }],
      }).map((i) => i.path),
    ).toEqual(['/excludedCatalogRoutes/0/reason']);
    expect(
      issues('ConversionSettings', {
        ...doc,
        transitCatalog: {
          catalogVersion: 'latest',
          stopCatalogVersion: 'transit-stops-0123456789ab',
          spacingMeters: 500,
        },
      }).map((i) => i.path),
    ).toEqual(['/transitCatalog/catalogVersion']);
  });
  it('still parses every 1.0.0 ConversionSettings and IdMapping fixture', () => {
    for (const name of ['full', 'no-transit', 'quality-gates']) {
      expect(
        issues('ConversionSettings', read('valid', 'conversion-settings', '1.0.0', `${name}.json`)),
      ).toEqual([]);
    }
    for (const name of ['empty', 'full']) {
      expect(issues('IdMapping', read('valid', 'id-mapping', '1.0.0', `${name}.json`))).toEqual([]);
    }
  });
  it('IdMapping 1.1.0: empty osmRefs needs a catalogRef, at /transitStops/{k}/catalogRef', () => {
    const doc = read('valid', 'id-mapping', '1.1.0', 'catalog-stops.json') as {
      transitStops: Record<string, unknown>[];
    };
    expect(issues('IdMapping', doc)).toEqual([]);
    const stripped = structuredClone(doc);
    const firstStop = stripped.transitStops[0];
    if (firstStop === undefined) throw new Error('fixture has no stops');
    Reflect.deleteProperty(firstStop, 'catalogRef');
    expect(issues('IdMapping', stripped)).toEqual([
      { path: '/transitStops/0/catalogRef', code: 'REQUIRED' },
    ]);
    // A 1.0.x document keeps its old meaning: empty osmRefs without a catalogRef stays valid.
    expect(issues('IdMapping', { ...stripped, schemaVersion: '1.0.0' })).toEqual([]);
  });
});
