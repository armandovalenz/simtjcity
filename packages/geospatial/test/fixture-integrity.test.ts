// Zona Río fixture integrity (task 9.4; Requirements 19.2 to 19.7, 28.2, 28.4 to 28.8).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { SERVICE_REGION_BBOX_WGS84, parseContract, type AxisAlignedBox } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { ZONA_RIO_FIXTURE_DIR } from '../src/fixtures.js';
import { boxExtent, isAxisAlignedBox } from '../src/box.js';
import type { FeatureIndex } from '../src/feature-index.js';
import { writeTaz } from '../src/zones/taz-writer.js';
import { validateZones } from '../src/zones/zone-validator.js';

const MB = 1024 * 1024;
const read = (...parts: string[]): Buffer => readFileSync(join(ZONA_RIO_FIXTURE_DIR, ...parts));
const readText = (...parts: string[]): string => read(...parts).toString('utf8');
const readJson = (...parts: string[]): unknown => JSON.parse(readText(...parts)) as unknown;
const sha256 = (data: Uint8Array | string): string =>
  createHash('sha256').update(data).digest('hex');

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

/** Parses `<hex>  <name>` lines; fails on any other shape. */
function parseSums(text: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const match = /^([0-9a-f]{64}) {2}(\S.*)$/.exec(line);
    if (!match) throw new Error(`malformed SHA256SUMS line: ${line}`);
    sums.set(match[2] as string, match[1] as string);
  }
  return sums;
}

function checkSums(subdir: string): void {
  const sums = parseSums(readText(subdir, 'SHA256SUMS'));
  expect(sums.size).toBeGreaterThan(0);
  for (const [name, expected] of sums) {
    expect(sha256(read(subdir, name)), join(subdir, name)).toBe(expected);
  }
}

describe('Zona Río fixture: checksums and size (19.2, 19.7, 28.7)', () => {
  it('SHA256SUMS matches every listed file of the fixture root', () => {
    checkSums('');
  });

  it('root SHA256SUMS lists the extract, boundary and attribution', () => {
    const names = [...parseSums(readText('SHA256SUMS')).keys()].sort();
    expect(names).toEqual(['ATTRIBUTION.md', 'boundary.geojson', 'source.osm.xml.gz']);
  });

  it('zones/SHA256SUMS matches every listed file and covers every file in zones/', () => {
    checkSums('zones');
    const listed = [...parseSums(readText('zones', 'SHA256SUMS')).keys()].sort();
    const present = readdirSync(join(ZONA_RIO_FIXTURE_DIR, 'zones'))
      .filter((name) => name !== 'SHA256SUMS')
      .sort();
    expect(listed).toEqual(present);
  });

  it('reference manifest checksums and byte counts match the committed plain files', () => {
    const manifest = readJson('reference', 'manifest.json') as {
      artifacts: { role: string; s3Key: string; checksum: string; bytes: number }[];
    };
    let checked = 0;
    for (const artifact of manifest.artifacts) {
      const name = artifact.s3Key.split('/').pop() as string;
      let bytes: Buffer;
      try {
        bytes = read('reference', name);
      } catch {
        continue; // stored only gzipped in git; verified through the decompressed bytes below
      }
      expect(`sha256:${sha256(bytes)}`, name).toBe(artifact.checksum);
      expect(bytes.length, name).toBe(artifact.bytes);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('reference gzipped artifacts match the manifest checksum of their decompressed bytes', () => {
    const manifest = readJson('reference', 'manifest.json') as {
      artifacts: { s3Key: string; checksum: string; bytes: number }[];
    };
    const gzipped = manifest.artifacts.filter((artifact) => {
      const name = artifact.s3Key.split('/').pop() as string;
      return statSync(join(ZONA_RIO_FIXTURE_DIR, 'reference', `${name}.gz`), {
        throwIfNoEntry: false,
      });
    });
    expect(gzipped.length).toBeGreaterThan(0);
    for (const artifact of gzipped) {
      const name = artifact.s3Key.split('/').pop() as string;
      const raw = gunzipSync(read('reference', `${name}.gz`));
      expect(`sha256:${sha256(raw)}`, name).toBe(artifact.checksum);
      expect(raw.length, name).toBe(artifact.bytes);
    }
  });

  it('the whole fixture is under 10 MB and zones/ is under 1 MB', () => {
    const total = listFiles(ZONA_RIO_FIXTURE_DIR).reduce(
      (sum, file) => sum + statSync(file).size,
      0,
    );
    const zones = listFiles(join(ZONA_RIO_FIXTURE_DIR, 'zones')).reduce(
      (sum, file) => sum + statSync(file).size,
      0,
    );
    expect(total, 'fixture total bytes').toBeLessThan(10 * MB);
    expect(zones, 'zones/ total bytes').toBeLessThan(1 * MB);
  });
});

describe('Zona Río fixture: source extract (19.4)', () => {
  it('carries no user=, uid= or changeset= attribute once decompressed', () => {
    const xml = gunzipSync(read('source.osm.xml.gz')).toString('utf8');
    expect(xml.length).toBeGreaterThan(0);
    for (const attribute of ['user=', 'uid=', 'changeset=']) {
      expect(xml.includes(attribute), attribute).toBe(false);
    }
  });

  it('is attributed under ODbL-1.0 to OpenStreetMap contributors', () => {
    const attribution = readText('ATTRIBUTION.md');
    expect(attribution).toContain('ODbL-1.0');
    expect(attribution).toContain('© OpenStreetMap contributors');
  });
});

describe('Zona Río fixture: boundary and service region (19.1, 19.3, 28.8)', () => {
  const [west, south, east, north] = SERVICE_REGION_BBOX_WGS84;

  it('the Fixture_Boundary is an Axis_Aligned_Box inside the service region', () => {
    const boundary = readJson('boundary.geojson') as AxisAlignedBox;
    expect(isAxisAlignedBox(boundary)).toBe(true);
    const extent = boxExtent(boundary);
    expect(extent.west).toBeGreaterThanOrEqual(west);
    expect(extent.east).toBeLessThanOrEqual(east);
    expect(extent.south).toBeGreaterThanOrEqual(south);
    expect(extent.north).toBeLessThanOrEqual(north);
  });

  it('every roads.geojson position lies inside the service region', () => {
    const roads = readJson('reference', 'roads.geojson') as {
      features: { geometry: { type: string; coordinates: unknown } }[];
    };
    const outside: string[] = [];
    let positions = 0;
    const visit = (value: unknown, id: string): void => {
      if (Array.isArray(value) && typeof value[0] === 'number') {
        const [lon, lat] = value as number[];
        positions += 1;
        if (
          !Number.isFinite(lon) ||
          !Number.isFinite(lat) ||
          (lon as number) < west ||
          (lon as number) > east ||
          (lat as number) < south ||
          (lat as number) > north
        ) {
          outside.push(`${id}: [${String(lon)}, ${String(lat)}]`);
        }
      } else if (Array.isArray(value)) {
        for (const item of value) visit(item, id);
      }
    };
    roads.features.forEach((feature, index) => {
      visit(feature.geometry.coordinates, `feature[${String(index)}]`);
    });
    expect(positions).toBeGreaterThan(0);
    expect(outside.slice(0, 5)).toEqual([]);
  });

  it('the reference bbox lies inside the service region and contains the boundary', () => {
    const manifest = readJson('reference', 'manifest.json') as { bboxWgs84: number[] };
    const [bw, bs, be, bn] = manifest.bboxWgs84 as [number, number, number, number];
    expect(bw).toBeGreaterThanOrEqual(west);
    expect(be).toBeLessThanOrEqual(east);
    expect(bs).toBeGreaterThanOrEqual(south);
    expect(bn).toBeLessThanOrEqual(north);
    const extent = boxExtent(readJson('boundary.geojson') as AxisAlignedBox);
    expect(bw).toBeLessThanOrEqual(extent.west);
    expect(be).toBeGreaterThanOrEqual(extent.east);
    expect(bs).toBeLessThanOrEqual(extent.south);
    expect(bn).toBeGreaterThanOrEqual(extent.north);
  });
});

describe('Zona Río fixture: manifests parse (19.5, 28.2)', () => {
  it('the reference manifest passes parseContract as a NetworkRevisionManifest', () => {
    const parsed = parseContract('NetworkRevisionManifest', readJson('reference', 'manifest.json'));
    expect(parsed.ok, JSON.stringify(parsed.ok ? [] : parsed.issues)).toBe(true);
  });

  it('the zone manifest passes parseContract as a ZoneSetManifest', () => {
    const parsed = parseContract('ZoneSetManifest', readJson('zones', 'manifest.json'));
    expect(parsed.ok, JSON.stringify(parsed.ok ? [] : parsed.issues)).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.zoneSetRevisionId).toBe('zones-fixture-zona-rio-v1');
    expect(parsed.value.parentZoneSetRevisionId).toBeNull();
  });

  it('zone manifest checksums match zones.geojson and zones.taz.xml', () => {
    const manifest = readJson('zones', 'manifest.json') as {
      artifacts: { s3Key: string; checksum: string; bytes: number }[];
    };
    expect(manifest.artifacts).toHaveLength(2);
    for (const artifact of manifest.artifacts) {
      const bytes = read('zones', artifact.s3Key.split('/').pop() as string);
      expect(`sha256:${sha256(bytes)}`, artifact.s3Key).toBe(artifact.checksum);
      expect(bytes.length, artifact.s3Key).toBe(artifact.bytes);
    }
  });
});

describe('Zona Río fixture: zone set (28.4 to 28.6)', () => {
  const boundary = readJson('boundary.geojson') as AxisAlignedBox;
  const networkIdIndex = readJson('reference', 'network-id-index.json') as Parameters<
    typeof validateZones
  >[0]['networkIdIndex'];
  const featureIndex = readJson('reference', 'feature-index.json') as FeatureIndex;
  const zonesDoc = readJson('zones', 'zones.geojson') as { features: unknown[] };
  const manifest = readJson('zones', 'manifest.json') as { gatewayToleranceMeters: number };

  const validation = validateZones({
    zones: zonesDoc,
    studyArea: boundary,
    networkIdIndex,
    featureIndex,
    gatewayToleranceMeters: manifest.gatewayToleranceMeters,
  });

  it('validateZones accepts the zone fixture', () => {
    expect(validation.ok, JSON.stringify(validation.ok ? [] : validation.failures)).toBe(true);
  });

  it('has at least 2 internal zones and the three named surrounding zones, each with gateway edges', () => {
    const zones = (zonesDoc.features as { properties: Record<string, unknown> }[]).map(
      (feature) => feature.properties as { kind: string; name: string; gatewayEdgeIds: string[] },
    );
    expect(zones.filter((zone) => zone.kind === 'INTERNAL').length).toBeGreaterThanOrEqual(2);
    const surrounding = zones.filter((zone) => zone.kind === 'SURROUNDING');
    expect(surrounding.map((zone) => zone.name).sort()).toEqual([
      'Otay',
      'San Ysidro / El Chaparral border crossing',
      'Zona Centro',
    ]);
    for (const zone of surrounding)
      expect(zone.gatewayEdgeIds.length, zone.name).toBeGreaterThan(0);
  });

  it('regenerating zones.taz.xml is byte-identical to the committed file', () => {
    if (!validation.ok) throw new Error('zone fixture failed validation');
    const regenerated = writeTaz(validation.zones);
    const committed = readText('zones', 'zones.taz.xml');
    const regeneratedSum = sha256(regenerated);
    const committedSum = sha256(committed);
    expect(
      regenerated === committed,
      `zones.taz.xml differs: regenerated sha256 ${regeneratedSum}, committed sha256 ${committedSum}`,
    ).toBe(true);
  });
});
