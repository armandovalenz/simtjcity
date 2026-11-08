// Generates the Zona Río zone set fixture (task 9.3, Requirements 28.1 to 28.3, 28.7 to 28.9).
//
//   node dist/tools/zona-rio-zones.js [fixtureDir]
//
// Reads `reference/network-id-index.json`, `reference/feature-index.json` and `boundary.geojson`
// and writes `zones/{zones.geojson,zones.taz.xml,manifest.json,ATTRIBUTION.md,SHA256SUMS}`.
// Output is deterministic: no clock, no host data, keys sorted, LF line endings.
//
// The zone polygons are ILLUSTRATIVE rectangles. They are labeled synthetic assumptions and do not
// describe observed Tijuana catchments. Node-only; never imported from the package barrel.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CURRENT_SCHEMA_VERSION,
  canonicalJson,
  parseContract,
  type AxisAlignedBox,
  type NetworkIdIndex,
  type Position,
} from '@simtj/contracts';
import { boxExtent } from '../box.js';
import type { FeatureIndex, FeatureIndexEdge } from '../feature-index.js';
import { writeTaz } from '../zones/taz-writer.js';
import { validateZones } from '../zones/zone-validator.js';

export const ZONE_SET_REVISION_ID = 'zones-fixture-zona-rio-v1';
export const FIXTURE_PROJECT_ID = 'prj-fixture-zona-rio';
export const FIXTURE_AREA_ID = 'area-fixture-zona-rio';
export const FIXTURE_NETWORK_REVISION_ID = 'net-fixture-zona-rio-v1';
/** Pinned to the extract date, as the reference network is. */
export const FIXTURE_CREATED_AT = '2026-11-08T00:00:00.000Z';
/** Fixed all-zero actor: the fixture has no human author. */
export const FIXTURE_CREATED_BY = '00000000-0000-4000-8000-000000000000';
export const GATEWAY_TOLERANCE_METERS = 15;

type Side = 'WEST' | 'EAST' | 'NORTH';

interface SurroundingSpec {
  readonly zoneId: string;
  readonly name: string;
  readonly side: Side;
  readonly ring: Position[];
}

interface InternalSpec {
  readonly zoneId: string;
  readonly name: string;
  readonly ring: Position[];
}

const rect = (west: number, south: number, east: number, north: number): Position[] => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
  [west, south],
];

// Study area (boundary.geojson): lon -117.025 .. -117.010, lat 32.52 .. 32.53.
const INTERNAL_ZONES: readonly InternalSpec[] = [
  {
    zoneId: 'zone-rio-poniente',
    name: 'Zona Río Poniente',
    ring: rect(-117.0245, 32.5205, -117.0178, 32.5295),
  },
  {
    zoneId: 'zone-rio-oriente',
    name: 'Zona Río Oriente',
    ring: rect(-117.0172, 32.5205, -117.0105, 32.5295),
  },
];

const SURROUNDING_ZONES: readonly SurroundingSpec[] = [
  {
    zoneId: 'zone-centro',
    name: 'Zona Centro',
    side: 'WEST',
    ring: rect(-117.045, 32.515, -117.03, 32.535),
  },
  {
    zoneId: 'zone-otay',
    name: 'Otay',
    side: 'EAST',
    ring: rect(-117.005, 32.505, -116.98, 32.525),
  },
  {
    zoneId: 'zone-san-ysidro-el-chaparral',
    name: 'San Ysidro / El Chaparral border crossing',
    side: 'NORTH',
    ring: rect(-117.03, 32.535, -117.01, 32.55),
  },
];

/** True when the polyline has a segment that crosses the box side (or touches it) within the side's extent. */
function crossesSide(
  edge: FeatureIndexEdge,
  side: Side,
  box: ReturnType<typeof boxExtent>,
): boolean {
  const line = edge.coordinates;
  for (let i = 0; i < line.length - 1; i += 1) {
    const [x1, y1] = line[i] as Position;
    const [x2, y2] = line[i + 1] as Position;
    if (side === 'WEST' || side === 'EAST') {
      const x = side === 'WEST' ? box.west : box.east;
      if ((x1 - x) * (x2 - x) > 0 || x1 === x2) continue;
      const y = y1 + ((x - x1) / (x2 - x1)) * (y2 - y1);
      if (y >= box.south && y <= box.north) return true;
    } else {
      const y = box.north;
      if ((y1 - y) * (y2 - y) > 0 || y1 === y2) continue;
      const x = x1 + ((y - y1) / (y2 - y1)) * (x2 - x1);
      if (x >= box.west && x <= box.east) return true;
    }
  }
  return false;
}

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export type ZoneSetFiles = Readonly<
  Record<
    'zones.geojson' | 'zones.taz.xml' | 'manifest.json' | 'ATTRIBUTION.md' | 'SHA256SUMS',
    string
  >
>;

const ATTRIBUTION = `# Zona Río zone set fixture attribution

Zone set \`${ZONE_SET_REVISION_ID}\`, built over network revision \`${FIXTURE_NETWORK_REVISION_ID}\`.

- Edge IDs in \`zones.geojson\` and \`zones.taz.xml\` come from the reference network in
  \`../reference\`, derived from OpenStreetMap data. © OpenStreetMap contributors, ODbL-1.0
  (https://opendatacommons.org/licenses/odbl/1-0/). See \`../ATTRIBUTION.md\`.
- The zone polygons are **synthetic, illustrative rectangles** drawn for this fixture. They are
  assumptions, not observed catchments, administrative boundaries or measured traffic origins.
  Zona Centro, Otay and San Ysidro / El Chaparral border crossing are labels for the direction
  of the surrounding traffic only.
- Gateway edges are the vehicle-permitted edges of the reference network that cross the
  Fixture_Boundary side facing each surrounding zone.
- Regenerate with \`node packages/geospatial/dist/tools/zona-rio-zones.js\` after
  \`pnpm --filter @simtj/geospatial build\`. Output is byte-identical.
`;

/** Pure build: inputs in, file contents out. */
export function buildZoneSetFiles(
  boundary: AxisAlignedBox,
  networkIdIndex: NetworkIdIndex,
  featureIndex: FeatureIndex,
): ZoneSetFiles {
  const box = boxExtent(boundary);
  const gatewaysFor = (side: Side): string[] =>
    featureIndex.edges
      .filter((edge) => edge.allowsVehicles && crossesSide(edge, side, box))
      .map((edge) => edge.edgeId)
      .sort();

  const polygonOf = (ring: Position[]) => ({ type: 'Polygon' as const, coordinates: [ring] });

  const inputFeatures = [
    ...INTERNAL_ZONES.map((zone) => ({
      type: 'Feature' as const,
      geometry: polygonOf(zone.ring),
      properties: {
        zoneId: zone.zoneId,
        name: zone.name,
        kind: 'INTERNAL' as const,
        gatewayEdgeIds: [] as string[],
      },
    })),
    ...SURROUNDING_ZONES.map((zone) => ({
      type: 'Feature' as const,
      geometry: polygonOf(zone.ring),
      properties: {
        zoneId: zone.zoneId,
        name: zone.name,
        kind: 'SURROUNDING' as const,
        gatewayEdgeIds: gatewaysFor(zone.side),
      },
    })),
  ];

  const validation = validateZones({
    zones: { type: 'FeatureCollection', features: inputFeatures },
    studyArea: boundary,
    networkIdIndex,
    featureIndex,
    gatewayToleranceMeters: GATEWAY_TOLERANCE_METERS,
  });
  if (!validation.ok) {
    throw new Error(`zone fixture failed validation: ${JSON.stringify(validation.failures)}`);
  }

  const zoneSet = {
    schemaVersion: CURRENT_SCHEMA_VERSION.ZoneSet,
    zoneSetRevisionId: ZONE_SET_REVISION_ID,
    networkRevisionId: FIXTURE_NETWORK_REVISION_ID,
    type: 'FeatureCollection' as const,
    features: validation.zones.map((zone) => ({
      type: 'Feature' as const,
      geometry: zone.geometry,
      properties: {
        zoneId: zone.zoneId,
        name: zone.name,
        kind: zone.kind,
        gatewayEdgeIds: zone.gatewayEdgeIds,
        sourceEdgeIds: zone.sourceEdgeIds,
        sinkEdgeIds: zone.sinkEdgeIds,
      },
    })),
  };
  const parsedSet = parseContract('ZoneSet', zoneSet);
  if (!parsedSet.ok)
    throw new Error(`zones.geojson failed ZoneSet: ${JSON.stringify(parsedSet.issues)}`);

  const geojson = `${canonicalJson(zoneSet)}\n`;
  const taz = writeTaz(validation.zones);
  const keyPrefix = `projects/${FIXTURE_PROJECT_ID}/areas/${FIXTURE_AREA_ID}/zone-sets/${ZONE_SET_REVISION_ID}`;
  const manifest = {
    schemaVersion: CURRENT_SCHEMA_VERSION.ZoneSetManifest,
    zoneSetRevisionId: ZONE_SET_REVISION_ID,
    parentZoneSetRevisionId: null,
    networkRevisionId: FIXTURE_NETWORK_REVISION_ID,
    areaId: FIXTURE_AREA_ID,
    zoneCount: validation.zones.length,
    gatewayToleranceMeters: GATEWAY_TOLERANCE_METERS,
    artifacts: [
      {
        role: 'zonesGeojson',
        s3Key: `${keyPrefix}/zones.geojson`,
        checksum: `sha256:${sha256(geojson)}`,
        bytes: Buffer.byteLength(geojson),
      },
      {
        role: 'zonesTaz',
        s3Key: `${keyPrefix}/zones.taz.xml`,
        checksum: `sha256:${sha256(taz)}`,
        bytes: Buffer.byteLength(taz),
      },
    ],
    createdBy: FIXTURE_CREATED_BY,
    createdAt: FIXTURE_CREATED_AT,
  };
  const parsedManifest = parseContract('ZoneSetManifest', manifest);
  if (!parsedManifest.ok) {
    throw new Error(
      `manifest.json failed ZoneSetManifest: ${JSON.stringify(parsedManifest.issues)}`,
    );
  }
  const manifestText = `${canonicalJson(manifest)}\n`;

  const sums = (
    [
      ['ATTRIBUTION.md', ATTRIBUTION],
      ['manifest.json', manifestText],
      ['zones.geojson', geojson],
      ['zones.taz.xml', taz],
    ] as const
  )
    .map(([name, text]) => `${sha256(text)}  ${name}\n`)
    .join('');

  return {
    'zones.geojson': geojson,
    'zones.taz.xml': taz,
    'manifest.json': manifestText,
    'ATTRIBUTION.md': ATTRIBUTION,
    SHA256SUMS: sums,
  };
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

/** Reads the committed inputs from `fixtureDir` and returns the zone files without writing. */
export function buildFromFixtureDir(fixtureDir: string): ZoneSetFiles {
  return buildZoneSetFiles(
    readJson(join(fixtureDir, 'boundary.geojson')) as AxisAlignedBox,
    readJson(join(fixtureDir, 'reference', 'network-id-index.json')) as NetworkIdIndex,
    readJson(join(fixtureDir, 'reference', 'feature-index.json')) as FeatureIndex,
  );
}

function main(argv: readonly string[]): number {
  const fixtureDir = resolve(
    argv[0] ?? fileURLToPath(new URL('../../../../fixtures/zona-rio/', import.meta.url)),
  );
  const files = buildFromFixtureDir(fixtureDir);
  const outDir = join(fixtureDir, 'zones');
  mkdirSync(outDir, { recursive: true });
  for (const [name, text] of Object.entries<string>(files))
    writeFileSync(join(outDir, name), text, 'utf8');
  process.stdout.write(`wrote ${String(Object.keys(files).length)} files to ${outDir}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
