// Properties 59 to 61 (DC-47): the citywide transit catalog keys.
// - Property 59: `parseKey` inverts every transit catalog builder.
// - Property 60: a catalog version that is not `transit-catalog-` + 12 lowercase hex digits
//   is rejected by every catalog builder with `KeyBuilderError('catalogVersion')`, and
//   `parseKey` returns null for a hand-written key that carries one.
// - Property 61: a catalog key never parses as a project key and a project key never
//   parses as a catalog key; catalog keys never start with `projects/`.
//
// Validates: Requirements 22.1, 22.4, 22.6, 22.7
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { TRANSIT_CATALOG_VERSION_PATTERN } from '../constants/transit-catalog.js';
import {
  KEY_TEMPLATES,
  KeyBuilderError,
  networkManifestKey,
  parseKey,
  runMetricsKey,
  transitCatalogKey,
  transitCatalogManifestKey,
  transitCatalogRoutesDisplayKey,
  transitCatalogTerminalsDisplayKey,
  type TransitCatalogKeyKind,
} from './keys.js';

const HEX = '0123456789abcdef'.split('');
const catalogVersionArb = fc
  .array(fc.constantFrom(...HEX), { minLength: 12, maxLength: 12 })
  .map((cs) => `transit-catalog-${cs.join('')}`);

const KINDS: readonly { kind: TransitCatalogKeyKind; leaf: string }[] = [
  { kind: 'transitCatalogManifest', leaf: 'manifest.json' },
  { kind: 'transitCatalogRoutesDisplay', leaf: 'display/routes.geojson' },
  { kind: 'transitCatalogTerminalsDisplay', leaf: 'display/terminals.geojson' },
];

const badVersionArb = fc.oneof(
  fc.constant('latest'),
  fc.constant(''),
  fc.constant('transit-catalog-'),
  fc.constant('transit-catalog-ac6d0fd7286'), // 11 digits
  fc.constant('transit-catalog-ac6d0fd7286bb'), // 13 digits
  fc.constant('transit-catalog-AC6D0FD7286B'), // uppercase
  fc.constant('transit-catalog-ac6d0fd7286g'), // non-hex
  fc.constant('transit-catalog-2026-11-01'), // date
  fc.constant('transit-catalog-ac6d0fd7286b/../x'),
  fc.constant(' transit-catalog-ac6d0fd7286b'),
  catalogVersionArb.map((v) => `${v}\n`),
  catalogVersionArb.map((v) => v.toUpperCase()),
  catalogVersionArb.map((v) => v.slice(0, -1)),
  catalogVersionArb.map((v) => `${v}0`),
  fc.string({ maxLength: 40 }).filter((s) => !TRANSIT_CATALOG_VERSION_PATTERN.test(s)),
);

describe('Feature: data-contracts (transit catalog keys)', () => {
  it('Property 59: parseKey inverts every transit catalog builder (Validates: Requirements 22.6)', () => {
    fc.assert(
      fc.property(catalogVersionArb, (catalogVersion) => {
        for (const { kind, leaf } of KINDS) {
          const key = transitCatalogKey(kind, { catalogVersion });
          expect(key).toBe(`transit/catalogs/${catalogVersion}/${leaf}`);
          expect(parseKey(key)).toEqual({ kind, args: { catalogVersion } });
        }
        expect(transitCatalogManifestKey({ catalogVersion })).toBe(
          transitCatalogKey('transitCatalogManifest', { catalogVersion }),
        );
        expect(transitCatalogRoutesDisplayKey({ catalogVersion })).toBe(
          transitCatalogKey('transitCatalogRoutesDisplay', { catalogVersion }),
        );
        expect(transitCatalogTerminalsDisplayKey({ catalogVersion })).toBe(
          transitCatalogKey('transitCatalogTerminalsDisplay', { catalogVersion }),
        );
      }),
    );
  });

  it('Property 60: a bad catalog version is rejected by builders and parseKey (Validates: Requirements 22.4)', () => {
    fc.assert(
      fc.property(badVersionArb, (catalogVersion) => {
        for (const { kind, leaf } of KINDS) {
          expect(() => transitCatalogKey(kind, { catalogVersion })).toThrow(
            expect.objectContaining({ argument: 'catalogVersion' }) as Error,
          );
          expect(parseKey(`transit/catalogs/${catalogVersion}/${leaf}`)).toBeNull();
        }
      }),
    );
    expect(() => transitCatalogManifestKey({} as never)).toThrow(KeyBuilderError);
  });

  it('Property 61: catalog and project keys never collide (Validates: Requirements 22.6, 22.7)', () => {
    const projectKeys = fc.constantFrom('prj-a1', 'prj-demo', 'prj-0').map((projectId) => [
      runMetricsKey({ projectId, runId: 'run-1' }),
      networkManifestKey({ projectId, areaId: 'area-1', networkRevisionId: 'net-1' }),
    ]);
    fc.assert(
      fc.property(catalogVersionArb, projectKeys, (catalogVersion, projKeys) => {
        for (const { kind } of KINDS) {
          const key = transitCatalogKey(kind, { catalogVersion });
          expect(key.startsWith('projects/')).toBe(false);
          expect(parseKey(key)?.kind).toBe(kind);
        }
        for (const key of projKeys) {
          expect(key.startsWith('transit/')).toBe(false);
          expect(parseKey(key)?.kind.startsWith('transitCatalog')).toBe(false);
        }
      }),
    );
    // Every template other than the catalog kinds begins with `projects/`.
    for (const [kind, template] of Object.entries(KEY_TEMPLATES)) {
      const first = template[0];
      const head = first !== undefined && 'literal' in first ? first.literal : '';
      const expectedHead = kind.startsWith('transitCatalog')
        ? 'transit/catalogs/'
        : kind.startsWith('transitStopCatalog')
          ? 'transit/stop-catalogs/'
          : 'projects/';
      expect(head).toBe(expectedHead);
    }
  });
});
