// Example tests for the sidewalks contract (DC-46): the key, the constants, the fixtures of
// the manifest versions, and the three documented error codes. The properties are in
// `sidewalks.property.test.ts`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_INDEX_EDGES, MAX_INDEX_JUNCTIONS, MAX_SIDEWALK_FEATURES } from '../constants/bounds.js';
import { CONTRACT_FIXTURES_DIR } from '../fixtures-path.js';
import { networkSidewalksKey, parseKey } from '../storage/keys.js';
import { parseContract } from '../validate.js';
import { NETWORK_ARTIFACT_ROLES } from './network-revision.js';

const read = (...parts: string[]): unknown =>
  JSON.parse(readFileSync(join(CONTRACT_FIXTURES_DIR, ...parts), 'utf8'));

describe('sidewalks contract (DC-46)', () => {
  it('builds the sidewalks key inside the network revision prefix', () => {
    const args = { projectId: 'prj-a', areaId: 'area-a', networkRevisionId: 'net-a' };
    const key = networkSidewalksKey(args);
    expect(key).toBe('projects/prj-a/areas/area-a/revisions/net-a/sidewalks.geojson');
    expect(parseKey(key)).toEqual({ kind: 'networkSidewalks', args });
  });

  it('sizes MAX_SIDEWALK_FEATURES at two sides per edge plus one per junction', () => {
    expect(MAX_SIDEWALK_FEATURES).toBe(2 * MAX_INDEX_EDGES + MAX_INDEX_JUNCTIONS);
    expect(MAX_SIDEWALK_FEATURES).toBe(150_000);
  });

  it('keeps the nine original roles and adds sidewalks last', () => {
    expect(NETWORK_ARTIFACT_ROLES).toHaveLength(10);
    expect(NETWORK_ARTIFACT_ROLES.at(-1)).toBe('sidewalks');
  });

  it('parses a 1.0.0 manifest that has no sidewalks role, and a 1.1.0 one that has it', () => {
    const old = read('valid', 'network-revision-manifest', '1.0.0', 'full.json') as {
      artifacts: { role: string }[];
    };
    expect(old.artifacts.some((a) => a.role === 'sidewalks')).toBe(false);
    expect(parseContract('NetworkRevisionManifest', old).ok).toBe(true);
    const current = read('valid', 'network-revision-manifest', '1.1.0', 'with-sidewalks.json') as {
      artifacts: { role: string }[];
    };
    expect(current.artifacts.some((a) => a.role === 'sidewalks')).toBe(true);
    expect(parseContract('NetworkRevisionManifest', current).ok).toBe(true);
  });

  it('rejects a manifest from a newer MINOR with UNSUPPORTED_SCHEMA_VERSION', () => {
    const current = read('valid', 'network-revision-manifest', '1.1.0', 'with-sidewalks.json') as object;
    const result = parseContract('NetworkRevisionManifest', { ...current, schemaVersion: '1.2.0' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.code).toBe('UNSUPPORTED_SCHEMA_VERSION');
  });

  it('parses the mixed collection and labels it decorative', () => {
    const doc = read('valid', 'sidewalks-feature-collection', '1.0.0', 'mixed.json');
    const result = parseContract('SidewalksFeatureCollection', doc);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({ visualOnly: true, dataLabel: 'DECORATIVE_SIDEWALKS' });
    }
  });

  it('reports a crossing with a derived source at its own path', () => {
    const doc = read('invalid', 'sidewalks-feature-collection', 'crossing-from-derived-source.json');
    const result = parseContract('SidewalksFeatureCollection', doc);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.fieldErrors).toEqual([
        expect.objectContaining({
          path: '/features/2/properties/source',
          code: 'INVARIANT_VIOLATED',
        }),
      ]);
    }
  });
});
