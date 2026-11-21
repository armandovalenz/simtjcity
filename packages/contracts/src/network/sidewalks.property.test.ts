// Sidewalk properties S-1 to S-5 (DC-46). They are `FOR ALL` statements over the
// `SidewalksFeatureCollection` contract and the 1.1.0 manifest role, each with one test.
// The Python twin is `test_sidewalks_property.py`.
//
// S-1: every generated collection parses, and `visualOnly: false` or a wrong `dataLabel`
//      is rejected at that field. Validates: sidewalk-geometry proposal, section 7.1.
// S-2: a crossing never has a sidewalk `source`, and a sidewalk line never has `OSM_NODE`;
//      either mix is rejected at `/features/{k}/properties/source`.
//      Validates: proposal, section 4 ("only at a mapped OSM crossing node").
// S-3: moving a feature's geometry type or ID prefix away from its source is rejected at
//      `/features/{k}/geometry/type` or `/features/{k}/id`.
// S-4: swapping longitude and latitude of any position is rejected at that position
//      (`[longitude, latitude]` order, tech.md).
// S-5: a NetworkRevisionManifest written at 1.0.x without the `sidewalks` role still parses,
//      and one at 1.1.x with it parses. Validates: proposal, section 6 (absence means no data).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  networkRevisionManifestArbitrary,
  sidewalksFeatureCollectionArbitrary,
} from '../testing/arbitraries.js';
import { parseContract } from '../validate.js';

type Doc = Record<string, unknown>;
type Feature = {
  id: string;
  geometry: { type: string; coordinates: unknown };
  properties: Record<string, unknown>;
};

const nonEmptyCollection = sidewalksFeatureCollectionArbitrary.filter((d) => d.features.length > 0);

function issuesOf(doc: unknown): { path: string; code: string }[] {
  const result = parseContract('SidewalksFeatureCollection', doc);
  return result.ok ? [] : result.issues.fieldErrors.map((e) => ({ path: e.path, code: e.code }));
}

function withFeature(
  doc: unknown,
  index: number,
  change: (feature: Feature) => void,
): { doc: Doc; k: number } {
  const copy = structuredClone(doc) as Doc & { features: Feature[] };
  const k = index % copy.features.length;
  change(copy.features[k] as Feature);
  return { doc: copy, k };
}

describe('Sidewalk properties (DC-46)', () => {
  it('S-1: valid collections parse; visualOnly false and a wrong dataLabel are rejected', () => {
    fc.assert(
      fc.property(sidewalksFeatureCollectionArbitrary, (doc) => {
        expect(issuesOf(doc)).toEqual([]);
        expect(issuesOf({ ...doc, visualOnly: false })).toEqual([
          { path: '/visualOnly', code: 'INVALID_ENUM' },
        ]);
        expect(issuesOf({ ...doc, dataLabel: 'OBSERVED_SIDEWALKS' })).toEqual([
          { path: '/dataLabel', code: 'INVALID_ENUM' },
        ]);
      }),
    );
  });

  it('S-2: a crossing never has a sidewalk source and a sidewalk never has OSM_NODE', () => {
    fc.assert(
      fc.property(
        nonEmptyCollection,
        fc.nat(),
        fc.constantFrom('DERIVED_OFFSET', 'OSM_SIDEWALK_TAG', 'OSM_FOOTWAY'),
        (doc, index, sidewalkSource) => {
          const { doc: mutated, k } = withFeature(doc, index, (f) => {
            f.properties['source'] = f.properties['kind'] === 'crossing' ? sidewalkSource : 'OSM_NODE';
          });
          expect(issuesOf(mutated)).toEqual([
            { path: `/features/${String(k)}/properties/source`, code: 'INVARIANT_VIOLATED' },
          ]);
        },
      ),
    );
  });

  it('S-3: a geometry type or ID prefix that disagrees with the source is rejected', () => {
    fc.assert(
      fc.property(nonEmptyCollection, fc.nat(), (doc, index) => {
        const { doc: badGeometry, k } = withFeature(doc, index, (f) => {
          f.geometry =
            f.geometry.type === 'Point'
              ? {
                  type: 'LineString',
                  coordinates: [
                    [-117.0, 32.4],
                    [-116.9, 32.5],
                  ],
                }
              : { type: 'Point', coordinates: [-117.0, 32.4] };
        });
        expect(issuesOf(badGeometry)).toEqual([
          { path: `/features/${String(k)}/geometry/type`, code: 'INVARIANT_VIOLATED' },
        ]);
        const { doc: badId } = withFeature(doc, index, (f) => {
          f.id = f.id.startsWith('cr:') ? 'fw:1:0' : 'cr:1';
        });
        expect(issuesOf(badId)).toEqual([
          { path: `/features/${String(k)}/id`, code: 'INVARIANT_VIOLATED' },
        ]);
      }),
    );
  });

  it('S-4: a latitude-first position is rejected at that position', () => {
    fc.assert(
      fc.property(nonEmptyCollection, fc.nat(), (doc, index) => {
        let path = '';
        const { doc: swapped } = withFeature(doc, index, (f) => {
          const isPoint = f.geometry.type === 'Point';
          const position = (isPoint ? f.geometry.coordinates : (f.geometry.coordinates as number[][])[0]) as number[];
          const [lon, lat] = position as [number, number];
          position[0] = lat;
          position[1] = lon;
          path = isPoint ? 'coordinates/1' : 'coordinates/0/1';
        });
        const k = index % (doc.features.length || 1);
        expect(issuesOf(swapped)).toEqual([
          { path: `/features/${String(k)}/geometry/${path}`, code: 'OUT_OF_RANGE' },
        ]);
      }),
    );
  });

  it('S-5: manifests at 1.0.x without sidewalks and at 1.1.x with it both parse', () => {
    fc.assert(
      fc.property(networkRevisionManifestArbitrary, fc.nat({ max: 20 }), (manifest, patch) => {
        const without = {
          ...manifest,
          schemaVersion: `1.0.${String(patch)}`,
          artifacts: manifest.artifacts.filter((a) => a.role !== 'sidewalks'),
        };
        expect(parseContract('NetworkRevisionManifest', without).ok).toBe(true);
        const withRole = {
          ...manifest,
          schemaVersion: `1.1.${String(patch)}`,
          artifacts: [
            ...without.artifacts,
            {
              role: 'sidewalks',
              s3Key: 'projects/prj-a/areas/area-a/revisions/net-a/sidewalks.geojson',
              checksum: `sha256:${'a'.repeat(64)}`,
              bytes: 1,
            },
          ],
        };
        expect(parseContract('NetworkRevisionManifest', withRole).ok).toBe(true);
        expect(
          parseContract('NetworkRevisionManifest', { ...withRole, schemaVersion: '1.2.0' }).ok,
        ).toBe(false);
      }),
    );
  });
});
