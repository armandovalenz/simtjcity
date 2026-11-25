// Properties 64 and 65 (DC-48), over the transit stop catalog contract. The Python twin is
// `test_transit_stop_catalog_property.py`.
// - Property 64: every generated manifest and stops document parses, and a spacing outside
//   100..2000 or a wrong `dataLabel` is rejected at that field.
//   Validates: transit stop catalog, 2 (bounded, labeled SYNTHETIC_STOPS).
// - Property 65: in an IdMapping at 1.1.x, a stop's `osmRefs` is empty only when it has a
//   `catalogRef`: removing the `catalogRef` of a stop with empty `osmRefs` is rejected at
//   `/transitStops/{k}/catalogRef`, and any stop with a `catalogRef` or non-empty `osmRefs` is valid.
//   Validates: transit stop catalog, 4.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  idMappingArbitrary,
  transitStopCatalogManifestArbitrary,
  transitStopCatalogStopsArbitrary,
} from '../testing/arbitraries.js';
import { parseContract } from '../validate.js';
function paths(contract: Parameters<typeof parseContract>[0], doc: unknown): string[] {
  const result = parseContract(contract, doc);
  return result.ok ? [] : result.issues.fieldErrors.map((e) => e.path);
}
describe('Feature: data-contracts (transit stop catalog properties, DC-48)', () => {
  it('Property 64: documents parse; bad spacing and label are rejected at their field', () => {
    fc.assert(
      fc.property(
        transitStopCatalogManifestArbitrary,
        transitStopCatalogStopsArbitrary,
        fc.oneof(fc.integer({ min: -1_000, max: 99 }), fc.integer({ min: 2_001, max: 100_000 })),
        (manifest, stops, badSpacing) => {
          expect(paths('TransitStopCatalogManifest', manifest)).toEqual([]);
          expect(paths('TransitStopCatalogStops', stops)).toEqual([]);
          expect(
            paths('TransitStopCatalogManifest', { ...manifest, spacingMeters: badSpacing }),
          ).toEqual(['/spacingMeters']);
          expect(
            paths('TransitStopCatalogManifest', { ...manifest, dataLabel: 'OBSERVED' }),
          ).toEqual(['/dataLabel']);
          expect(paths('TransitStopCatalogStops', { ...stops, dataLabel: 'OBSERVED' })).toEqual([
            '/dataLabel',
          ]);
        },
      ),
      { numRuns: 100 },
    );
  });
  it('Property 65: empty osmRefs is valid at 1.1.x only with a catalogRef', () => {
    fc.assert(
      fc.property(idMappingArbitrary, (doc) => {
        expect(paths('IdMapping', doc)).toEqual([]);
        doc.transitStops.forEach((stop, k) => {
          const stripped = {
            ...doc,
            transitStops: doc.transitStops.map((s, i) => {
              if (i !== k) return s;
              const rest: Record<string, unknown> = { ...s };
              Reflect.deleteProperty(rest, 'catalogRef');
              return rest;
            }),
          };
          const expected =
            stop.osmRefs.length === 0 ? [`/transitStops/${String(k)}/catalogRef`] : [];
          expect(paths('IdMapping', stripped)).toEqual(expected);
          // 1.0.x stays exempt.
          expect(paths('IdMapping', { ...stripped, schemaVersion: '1.0.0' })).toEqual([]);
        });
      }),
      { numRuns: 100 },
    );
  });
});
