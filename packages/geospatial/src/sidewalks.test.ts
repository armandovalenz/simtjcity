import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ZONA_RIO_FIXTURE_DIR } from './fixtures.js';
import { readSidewalks, type SidewalksReadContext } from './sidewalks.js';

const NET = 'net-test-v1';
const line = [
  [-117.0, 32.52],
  [-117.001, 32.52],
];

const sidewalk = (
  id: string,
  hostEdgeId: string,
  side: 'LEFT' | 'RIGHT',
  source: 'DERIVED_OFFSET' | 'OSM_SIDEWALK_TAG' = 'DERIVED_OFFSET',
): Record<string, unknown> => ({
  type: 'Feature',
  id,
  geometry: { type: 'LineString', coordinates: line },
  properties: {
    kind: 'sidewalk',
    source,
    side,
    hostEdgeId,
    osmWayIds: [10],
    offsetMeters: 3.6,
    highwayClass: 'primary',
  },
});

const crossing = (nodeId: number): Record<string, unknown> => ({
  type: 'Feature',
  id: `cr:${String(nodeId)}`,
  geometry: { type: 'Point', coordinates: [-117.0, 32.52] },
  properties: { kind: 'crossing', source: 'OSM_NODE', osmNodeId: nodeId, crossing: 'marked' },
});

const doc = (features: unknown[], networkRevisionId = NET): Record<string, unknown> => ({
  type: 'FeatureCollection',
  schemaVersion: '1.0.0',
  networkRevisionId,
  visualOnly: true,
  dataLabel: 'DECORATIVE_SIDEWALKS',
  features,
});

const context: SidewalksReadContext = { networkRevisionId: NET, edgeIds: ['10', '-10', '20'] };

describe('readSidewalks', () => {
  it('accepts a document whose hosts resolve and counts it by source', () => {
    const result = readSidewalks(
      doc([
        sidewalk('sw:10:R', '10', 'RIGHT'),
        sidewalk('sw:-10:L', '-10', 'LEFT', 'OSM_SIDEWALK_TAG'),
        crossing(5),
      ]),
      context,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.counts).toEqual({
      total: 3,
      sidewalks: 2,
      crossings: 1,
      bySource: { DERIVED_OFFSET: 1, OSM_SIDEWALK_TAG: 1, OSM_NODE: 1 },
    });
  });

  it('accepts an empty document', () => {
    expect(readSidewalks(doc([]), context).ok).toBe(true);
  });

  it('reports a schema failure without echoing input', () => {
    const bad = { ...doc([]), visualOnly: false };
    expect(readSidewalks(bad, context)).toEqual({ ok: false, code: 'SCHEMA_INVALID', ids: [] });
    expect(readSidewalks('not a document', context)).toMatchObject({ code: 'SCHEMA_INVALID' });
  });

  it('refuses a document of another network revision', () => {
    expect(readSidewalks(doc([], 'net-other'), context)).toMatchObject({
      ok: false,
      code: 'NETWORK_REVISION_MISMATCH',
    });
  });

  it('refuses a host edge that is not in the revision, naming the feature', () => {
    const result = readSidewalks(doc([sidewalk('sw:99:R', '99', 'RIGHT')]), context);
    expect(result).toEqual({ ok: false, code: 'UNKNOWN_HOST_EDGE', ids: ['sw:99:R'] });
  });

  it('refuses duplicate feature ids', () => {
    const result = readSidewalks(
      doc([sidewalk('sw:10:R', '10', 'RIGHT'), sidewalk('sw:10:R', '10', 'RIGHT')]),
      context,
    );
    expect(result).toEqual({ ok: false, code: 'DUPLICATE_FEATURE_ID', ids: ['sw:10:R'] });
  });

  it('refuses an sw id that names another host edge or the other side', () => {
    expect(readSidewalks(doc([sidewalk('sw:20:R', '10', 'RIGHT')]), context)).toMatchObject({
      code: 'SIDEWALK_ID_MISMATCH',
      ids: ['sw:20:R'],
    });
    expect(readSidewalks(doc([sidewalk('sw:10:L', '10', 'RIGHT')]), context)).toMatchObject({
      code: 'SIDEWALK_ID_MISMATCH',
      ids: ['sw:10:L'],
    });
  });

  it('caps the reported ids', () => {
    const features = Array.from({ length: 30 }, (_, i) =>
      sidewalk(`sw:x${String(i)}:R`, `x${String(i)}`, 'RIGHT'),
    );
    const result = readSidewalks(doc(features), context);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.ids).toHaveLength(20);
  });
});

describe('readSidewalks on the committed Zona Río reference revision', () => {
  const read = (name: string): unknown =>
    JSON.parse(readFileSync(join(ZONA_RIO_FIXTURE_DIR, 'reference', name), 'utf8')) as unknown;

  it('parses, resolves every host edge and counts only derived, tagged and mapped features', () => {
    const index = read('network-id-index.json') as { edgeIds: string[] };
    const result = readSidewalks(read('sidewalks.geojson'), {
      networkRevisionId: 'net-fixture-zona-rio-v1',
      edgeIds: index.edgeIds,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(result.counts.bySource).sort()).toEqual([
      'DERIVED_OFFSET',
      'OSM_NODE',
      'OSM_SIDEWALK_TAG',
    ]);
    expect(result.counts.total).toBe(result.counts.sidewalks + result.counts.crossings);
  });

  it('is listed in the manifest, which the reader treats as optional data', () => {
    const manifest = read('manifest.json') as {
      schemaVersion: string;
      artifacts: { role: string }[];
    };
    expect(manifest.schemaVersion).toBe('1.1.0');
    expect(manifest.artifacts.map((a) => a.role)).toContain('sidewalks');
  });
});
