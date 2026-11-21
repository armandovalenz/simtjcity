import fc from 'fast-check';
import { parseKey } from '@simtj/contracts';
import { describe, expect, it, vi } from 'vitest';
import { asAdmin, harness, json, seedProject } from '../../test/support/harness.js';
import { getNetworkArtifactRoute } from '../handlers/artifact-access.js';
import { ARTIFACT_ROLES, resolveArtifactKey, type ArtifactKind } from './artifacts.js';

const suffix = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,24}$/);
const idOf = (prefix: string) => suffix.map((s) => `${prefix}-${s}`);

const FILE_OF: Readonly<Record<string, string>> = {
  boundary: 'boundary.geojson',
  sourceOsm: 'source.osm.xml',
  roads: 'roads.geojson',
  network: 'network.net.xml',
  conversionSettings: 'conversion-settings.json',
  idMapping: 'id-mapping.json',
  networkIdIndex: 'network-id-index.json',
  featureIndex: 'feature-index.json',
  networkGeometry: 'network-geometry.json',
  sidewalks: 'sidewalks.geojson',
  manifest: 'manifest.json',
  zonesGeojson: 'zones.geojson',
  zonesTaz: 'zones.taz.xml',
  odInputs: 'od-inputs.json',
  interventions: 'interventions.json',
};

const KEY_KIND: Readonly<Record<ArtifactKind, (role: string) => string>> = {
  network: (role) =>
    ({
      boundary: 'networkBoundary',
      sourceOsm: 'networkSourceOsm',
      roads: 'networkRoads',
      network: 'networkNetXml',
      conversionSettings: 'networkConversionSettings',
      idMapping: 'networkIdMapping',
      networkIdIndex: 'networkIdIndex',
      featureIndex: 'networkFeatureIndex',
      networkGeometry: 'networkGeometry',
      sidewalks: 'networkSidewalks',
      manifest: 'networkManifest',
    })[role] as string,
  zoneSet: (role) => (role === 'zonesGeojson' ? 'zoneSetGeojson' : 'zoneSetTaz'),
  demand: (role) => (role === 'manifest' ? 'demandManifest' : 'demandOdInputs'),
  scenarioVersion: () => 'scenarioInterventions',
};

const kinds = Object.keys(ARTIFACT_ROLES) as ArtifactKind[];

const request = fc.constantFrom(...kinds).chain((kind) =>
  fc.record({
    kind: fc.constant(kind),
    role: fc.constantFrom(...ARTIFACT_ROLES[kind]),
    ids: fc.record({
      projectId: idOf('prj'),
      areaId: idOf('area'),
      networkRevisionId: idOf('net'),
      zoneSetRevisionId: idOf('zones'),
      demandRevisionId: idOf('demand'),
      scenarioId: idOf('scn'),
      scenarioVersionId: fc
        .integer({ min: 1, max: 999_999 })
        .map((n) => `v${String(n).padStart(6, '0')}`),
    }),
  }),
);

describe('artifact key properties', () => {
  // Property 12: Artifact keys stay under the named revision of the path project
  // Validates: Requirements 15.10, 15.1, 15.4, 15.8
  it('Property 12: allowlisted roles give a key under the named revision of the path project (Validates: Requirements 15.10, 15.1, 15.8)', () => {
    fc.assert(
      fc.property(request, ({ kind, role, ids }) => {
        const result = resolveArtifactKey(kind, ids, role);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const parsed = parseKey(result.key);
        expect(parsed).not.toBeNull();
        expect(parsed?.kind).toBe(KEY_KIND[kind](role));
        expect(result.key.startsWith(`projects/${ids.projectId}/`)).toBe(true);
        expect(result.key.endsWith(`/${FILE_OF[role] as string}`)).toBe(true);
        for (const [name, value] of Object.entries(parsed?.args ?? {})) {
          expect(ids[name as keyof typeof ids]).toBe(value);
        }
      }),
    );
  });

  it('Property 12: a role outside the allowlist, or with / .. whitespace or control characters, is VALIDATION_ERROR (Validates: Requirements 15.10, 15.4)', () => {
    const badRole = fc.oneof(
      fc.string({ maxLength: 40 }),
      fc.constantFrom(
        '..',
        '../x',
        'a/b',
        ' roads',
        'roads ',
        'ro\nads',
        'ro\u0000ads',
        '__proto__',
      ),
      fc.constantFrom(...Object.values(FILE_OF)),
      suffix.map((s) => `projects/prj-${s}/areas/area-a/revisions/net-a/roads.geojson`),
    );
    fc.assert(
      fc.property(request, badRole, ({ kind, ids }, role) => {
        fc.pre(!ARTIFACT_ROLES[kind].includes(role));
        const result = resolveArtifactKey(kind, ids, role);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('VALIDATION_ERROR');
      }),
    );
  });

  it('Property 12: an ID with /, .., whitespace or a control character is VALIDATION_ERROR (Validates: Requirements 15.10, 15.1, 15.4)', () => {
    const badId = fc.constantFrom(
      '',
      '..',
      'prj-../x',
      'prj-a/b',
      'prj-a b',
      'prj-a\nb',
      'prj-a\u0000b',
      'projects/prj-a',
    );
    fc.assert(
      fc.property(
        request,
        badId,
        fc.constantFrom('projectId', 'areaId'),
        ({ kind, role, ids }, bad, field) => {
          const result = resolveArtifactKey(kind, { ...ids, [field]: bad }, role);
          // `areaId` is not used by every kind; only assert when the kind needs it.
          const needs = field === 'projectId' || kind === 'network' || kind === 'zoneSet';
          fc.pre(needs);
          expect(result.ok).toBe(false);
        },
      ),
    );
  });

  it('Property 12: the handler issues no head or presignGet call for an invalid role (Validates: Requirements 15.10, 15.4)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc
          .string({ maxLength: 30 })
          .filter((r) => !ARTIFACT_ROLES.network.includes(r) && r.length > 0),
        async (role) => {
          const h = harness();
          await seedProject(h, 'prj-01aaaa', '2026-01-01T00:00:00.000Z');
          const head = vi.spyOn(h.ports.blob, 'head');
          const presign = vi.spyOn(h.ports.blob, 'presignGet');
          const res = await getNetworkArtifactRoute(
            asAdmin({
              path: {
                projectId: 'prj-01aaaa',
                areaId: 'area-01aaaa',
                networkRevisionId: 'net-01aaaa',
                role,
              },
            }),
            h.deps,
          );
          expect(res.statusCode).toBe(400);
          expect(json(res)['code']).toBe('VALIDATION_ERROR');
          expect(head).not.toHaveBeenCalled();
          expect(presign).not.toHaveBeenCalled();
        },
      ),
    );
  });
});
