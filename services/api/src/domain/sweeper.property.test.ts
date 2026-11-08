import {
  networkBoundaryKey,
  networkManifestKey,
  networkRoadsKey,
  runMetricsKey,
  scenarioInterventionsKey,
  scenarioManifestKey,
  zoneSetGeojsonKey,
  zoneSetManifestKey,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { classifyObject, type AreaReference, type ReferenceLookup } from './sweeper.js';

const P = 'prj-01aaaa';
const AREAS = ['area-1', 'area-2'] as const;
const NETS = ['net-1', 'net-2'] as const;
const ZONES = ['zones-1', 'zones-2'] as const;
const SCNS = ['scn-1', 'scn-2'] as const;
const VERSIONS = ['v000001', 'v000002'] as const;

const keyArb: fc.Arbitrary<string> = fc.oneof(
  fc
    .record({ a: fc.constantFrom(...AREAS), n: fc.constantFrom(...NETS) })
    .chain(({ a, n }) =>
      fc.constantFrom(
        networkBoundaryKey({ projectId: P, areaId: a, networkRevisionId: n }),
        networkManifestKey({ projectId: P, areaId: a, networkRevisionId: n }),
        networkRoadsKey({ projectId: P, areaId: a, networkRevisionId: n }),
      ),
    ),
  fc
    .constantFrom(...AREAS)
    .chain((a) =>
      fc
        .constantFrom(...ZONES)
        .chain((z) =>
          fc.constantFrom(
            zoneSetGeojsonKey({ projectId: P, areaId: a, zoneSetRevisionId: z }),
            zoneSetManifestKey({ projectId: P, areaId: a, zoneSetRevisionId: z }),
          ),
        ),
    ),
  fc
    .constantFrom(...SCNS)
    .chain((s) =>
      fc
        .constantFrom(...VERSIONS)
        .chain((v) =>
          fc.constantFrom(
            scenarioInterventionsKey({ projectId: P, scenarioId: s, scenarioVersionId: v }),
            scenarioManifestKey({ projectId: P, scenarioId: s, scenarioVersionId: v }),
          ),
        ),
    ),
  // Kinds outside 14.1 and keys that do not parse.
  fc.constant(runMetricsKey({ projectId: P, runId: 'run-1' })),
  fc.constantFrom('projects/', `projects/${P}/areas/area-1/junk.txt`, 'projects/x/y/z', ''),
  fc.string({ maxLength: 30 }).map((s) => `projects/${s}`),
);

const areaArb: fc.Arbitrary<AreaReference | null> = fc.option(
  fc.record({
    status: fc.constantFrom('PENDING', 'PREPARING', 'VALIDATING', 'READY', 'FAILED'),
    networkRevisionId: fc.option(fc.constantFrom(...NETS), { nil: undefined }),
    boundaryS3Key: fc.option(
      fc.constantFrom(
        ...AREAS.flatMap((a) =>
          NETS.map((n) => networkBoundaryKey({ projectId: P, areaId: a, networkRevisionId: n })),
        ),
      ),
      { nil: undefined },
    ),
  }),
  { nil: null },
);

const ageArb = fc.oneof(
  fc.constantFrom(0, 23.999, 24, 24.001, 48, 10_000),
  fc.double({ min: 0, max: 200, noNaN: true }),
);

describe('Property 26: The Orphan_Sweeper never deletes a referenced object', () => {
  // Validates: Requirements 14.2, 14.3, 26.30
  it('Property 26 classifyObject returns DELETE exactly for old, parsable, unreferenced objects of the swept kinds', async () => {
    await fc.assert(
      fc.asyncProperty(
        keyArb,
        ageArb,
        fc.dictionary(fc.constantFrom(...AREAS), areaArb),
        fc.subarray<string>([...ZONES]),
        fc.subarray(SCNS.flatMap((s) => VERSIONS.map((v) => `${s}/${v}`))),
        async (key, ageHours, areaItems, zoneItems, versionItems) => {
          const refs: ReferenceLookup = {
            area: (_p, areaId) => Promise.resolve(areaItems[areaId] ?? null),
            zoneSetExists: (_p, z) => Promise.resolve(zoneItems.includes(z)),
            versionExists: (s, v) => Promise.resolve(versionItems.includes(`${s}/${v}`)),
          };
          const decision = await classifyObject({ key, ageHours }, refs);

          // Reference model, written from the design text rather than the code.
          const segs = key.split('/');
          let expectDelete = false;
          let referenced = false;
          if (ageHours >= 24 && segs[0] === 'projects' && segs[1] === P) {
            if (segs[2] === 'areas' && segs[4] === 'revisions' && segs.length === 7) {
              const item = areaItems[segs[3] ?? ''] ?? null;
              referenced =
                item !== null &&
                (item.boundaryS3Key === key ||
                  (item.status === 'READY' && item.networkRevisionId === segs[5]));
              expectDelete = !referenced;
            } else if (segs[2] === 'areas' && segs[4] === 'zone-sets' && segs.length === 7) {
              referenced = zoneItems.includes(segs[5] ?? '');
              expectDelete = !referenced;
            } else if (segs[2] === 'scenarios' && segs[4] === 'versions' && segs.length === 7) {
              referenced = versionItems.includes(`${segs[3] ?? ''}/${segs[5] ?? ''}`);
              expectDelete = !referenced;
            }
          }
          const knownLeaf = [
            'boundary.geojson',
            'manifest.json',
            'roads.geojson',
            'zones.geojson',
            'interventions.json',
            'scenario-manifest.json',
          ].includes(segs[6] ?? '');
          if (!knownLeaf) expectDelete = false;

          expect(decision === 'DELETE').toBe(expectDelete);
          if (ageHours < 24) expect(decision).toBe('KEEP_YOUNG');
          if (decision === 'DELETE') expect(referenced).toBe(false);
        },
      ),
    );
  });
});
