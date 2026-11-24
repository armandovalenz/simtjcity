// Properties 62 and 63 (DC-48): the original-routes key and the transit stop catalog keys.
// - Property 62: `parseKey` inverts `transitCatalogOriginalRoutesKey` and both stop catalog
//   builders, for every valid version.
// - Property 63: a stop catalog version that is not `transit-stops-` + 12 lowercase hex digits
//   is rejected by every stop catalog builder with `KeyBuilderError('stopCatalogVersion')`,
//   and the stop catalog, route catalog and project key families never parse as one another.
//
// Validates: Requirements 22.1, 22.4, 22.6, 22.7
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { TRANSIT_STOP_CATALOG_VERSION_PATTERN } from '../constants/transit-catalog.js';
import {
  KEY_TEMPLATES,
  KeyBuilderError,
  networkManifestKey,
  parseKey,
  transitCatalogKey,
  transitCatalogManifestKey,
  transitCatalogOriginalRoutesKey,
  transitStopCatalogKey,
  transitStopCatalogManifestKey,
  transitStopCatalogStopsKey,
} from './keys.js';
const HEX = '0123456789abcdef'.split('');
const hex12 = fc
  .array(fc.constantFrom(...HEX), { minLength: 12, maxLength: 12 })
  .map((c) => c.join(''));
const catalogVersionArb = hex12.map((h) => `transit-catalog-${h}`);
const stopVersionArb = hex12.map((h) => `transit-stops-${h}`);
const badStopVersionArb = fc.oneof(
  fc.constant('latest'),
  fc.constant(''),
  fc.constant('transit-stops-'),
  fc.constant('transit-catalog-0123456789ab'),
  stopVersionArb.map((v) => v.slice(0, -1)),
  stopVersionArb.map((v) => `${v}0`),
  stopVersionArb.map((v) => v.toUpperCase()),
  stopVersionArb.map((v) => `${v}\n`),
  stopVersionArb.map((v) => `${v}/../x`),
  fc.string({ maxLength: 40 }).filter((s) => !TRANSIT_STOP_CATALOG_VERSION_PATTERN.test(s)),
);
describe('Feature: data-contracts (transit stop catalog keys, DC-48)', () => {
  it('builds the three documented keys', () => {
    const v = 'transit-stops-0123456789ab';
    const c = 'transit-catalog-0123456789ab';
    expect(transitCatalogOriginalRoutesKey({ catalogVersion: c })).toBe(
      `transit/catalogs/${c}/original/routes.geojson`,
    );
    expect(transitStopCatalogManifestKey({ stopCatalogVersion: v })).toBe(
      `transit/stop-catalogs/${v}/manifest.json`,
    );
    expect(transitStopCatalogStopsKey({ stopCatalogVersion: v })).toBe(
      `transit/stop-catalogs/${v}/stops.geojson`,
    );
  });
  it('rejects an unknown kind and a route catalog version with the invalid-argument error', () => {
    expect(() =>
      transitStopCatalogKey('transitCatalogManifest' as never, {
        stopCatalogVersion: 'transit-stops-0123456789ab',
      }),
    ).toThrow(KeyBuilderError);
    expect(() =>
      transitStopCatalogManifestKey({ stopCatalogVersion: 'transit-catalog-0123456789ab' }),
    ).toThrow(KeyBuilderError);
  });
  it('Property 62: parseKey inverts the new builders (Validates: Requirements 22.6)', () => {
    fc.assert(
      fc.property(catalogVersionArb, stopVersionArb, (catalogVersion, stopCatalogVersion) => {
        const original = transitCatalogOriginalRoutesKey({ catalogVersion });
        expect(parseKey(original)).toEqual({
          kind: 'transitCatalogOriginalRoutes',
          args: { catalogVersion },
        });
        expect(transitCatalogKey('transitCatalogOriginalRoutes', { catalogVersion })).toBe(
          original,
        );
        for (const kind of ['transitStopCatalogManifest', 'transitStopCatalogStops'] as const) {
          const key = transitStopCatalogKey(kind, { stopCatalogVersion });
          expect(parseKey(key)).toEqual({ kind, args: { stopCatalogVersion } });
        }
      }),
      { numRuns: 100 },
    );
  });
  it('Property 63: bad versions are rejected and key families never collide (Validates: Requirements 22.4, 22.7)', () => {
    fc.assert(
      fc.property(
        badStopVersionArb,
        stopVersionArb,
        catalogVersionArb,
        (bad, good, catalogVersion) => {
          for (const build of [transitStopCatalogManifestKey, transitStopCatalogStopsKey]) {
            let thrown: unknown;
            try {
              build({ stopCatalogVersion: bad });
            } catch (error) {
              thrown = error;
            }
            expect(thrown).toBeInstanceOf(KeyBuilderError);
            expect((thrown as KeyBuilderError).argument).toBe('stopCatalogVersion');
          }
          expect(parseKey(`transit/stop-catalogs/${bad}/manifest.json`)).toBeNull();
          const stopKey = transitStopCatalogManifestKey({ stopCatalogVersion: good });
          const catalogKey = transitCatalogManifestKey({ catalogVersion });
          const projectKey = networkManifestKey({
            projectId: 'prj-a',
            areaId: 'area-a',
            networkRevisionId: 'net-a',
          });
          expect(new Set([stopKey, catalogKey, projectKey]).size).toBe(3);
          expect(stopKey.startsWith('projects/')).toBe(false);
          expect(parseKey(stopKey)?.kind).toBe('transitStopCatalogManifest');
          expect(parseKey(catalogKey)?.kind).toBe('transitCatalogManifest');
          expect(parseKey(projectKey)?.kind).toBe('networkManifest');
        },
      ),
      { numRuns: 100 },
    );
  });
  it('keeps every key template free of mutable segments', () => {
    for (const kind of [
      'transitCatalogOriginalRoutes',
      'transitStopCatalogManifest',
      'transitStopCatalogStops',
    ] as const) {
      const literal = KEY_TEMPLATES[kind].map((s) => ('literal' in s ? s.literal : '')).join('');
      expect(literal).not.toMatch(/latest|\d{4}-\d{2}-\d{2}/);
    }
  });
});
