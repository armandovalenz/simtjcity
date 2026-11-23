// Generates the default zone set fixture (task 29.3, geospatial-persistence Requirement 30.20).
//
//   node dist/tools/zona-rio-default-zones.js [fixtureDir]
//
// Reads `reference/network-id-index.json`, `reference/feature-index.json` and `boundary.geojson`
// and writes `zones-default/{zones.geojson,zones.taz.xml,manifest.json,default-demand-inputs.json,
// ATTRIBUTION.md,SHA256SUMS}`. Output is deterministic: no clock, no host data, keys sorted.
//
// The default zones are derived from the network, not drawn: one Internal_Zone for the box and one
// Surrounding_Zone per group of Gateway_Edges. They are synthetic assumptions, not observed
// catchments. Node-only; never imported from the package barrel.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
  SYSTEM_ACTOR_ID,
  canonicalJson,
  parseContract,
  type AxisAlignedBox,
  type NetworkIdIndex,
} from '@simtj/contracts';
import type { FeatureIndex } from '../feature-index.js';
import { buildDefaultZoneSet } from '../zones/default-zone-set.js';
import { writeTaz } from '../zones/taz-writer.js';
import { DEFAULT_GATEWAY_TOLERANCE_METERS, validateZones } from '../zones/zone-validator.js';

export const DEFAULT_ZONE_SET_REVISION_ID = 'zones-fixture-zona-rio-default-v1';
export const FIXTURE_PROJECT_ID = 'prj-fixture-zona-rio';
export const FIXTURE_AREA_ID = 'area-fixture-zona-rio';
export const FIXTURE_NETWORK_REVISION_ID = 'net-fixture-zona-rio-v1';
/** Pinned to the extract date, as the reference network is. */
export const FIXTURE_CREATED_AT = '2026-11-08T00:00:00.000Z';

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export type DefaultZoneSetFiles = Readonly<
  Record<
    | 'zones.geojson'
    | 'zones.taz.xml'
    | 'manifest.json'
    | 'default-demand-inputs.json'
    | 'ATTRIBUTION.md'
    | 'SHA256SUMS',
    string
  >
>;

const ATTRIBUTION = `# Zona Río default zone set fixture attribution

Zone set \`${DEFAULT_ZONE_SET_REVISION_ID}\`, built over network revision \`${FIXTURE_NETWORK_REVISION_ID}\`
by the Default_Zone_Set_Builder (geospatial-persistence Requirement 30).

- Edge IDs come from the reference network in \`../reference\`, derived from OpenStreetMap data.
  © OpenStreetMap contributors, ODbL-1.0 (https://opendatacommons.org/licenses/odbl/1-0/).
  See \`../ATTRIBUTION.md\`.
- The zones are **synthetic assumptions** derived from the network geometry: one Internal_Zone
  for the study area box and Surrounding_Zones beside the box sides where vehicle edges cross
  the boundary. They are not observed catchments or administrative boundaries.
- \`default-demand-inputs.json\` is the \`DefaultDemandInputs\` object of assumptions
  \`${DEFAULT_DEMAND_ASSUMPTIONS_VERSION}\`. It holds no volume.
- Regenerate with \`node packages/geospatial/dist/tools/zona-rio-default-zones.js\` after
  \`pnpm --filter @simtj/geospatial build\`. Output is byte-identical.
`;

/** Identifiers of the build; the defaults are the committed Zona Río fixture's. */
export interface DefaultZoneSetIds {
  readonly projectId: string;
  readonly areaId: string;
  readonly networkRevisionId: string;
  readonly zoneSetRevisionId: string;
}

const FIXTURE_IDS: DefaultZoneSetIds = {
  projectId: FIXTURE_PROJECT_ID,
  areaId: FIXTURE_AREA_ID,
  networkRevisionId: FIXTURE_NETWORK_REVISION_ID,
  zoneSetRevisionId: DEFAULT_ZONE_SET_REVISION_ID,
};

/** Pure build: inputs in, file contents out. */
export function buildDefaultZoneSetFiles(
  boundary: AxisAlignedBox,
  networkIdIndex: NetworkIdIndex,
  featureIndex: FeatureIndex,
  ids: DefaultZoneSetIds = FIXTURE_IDS,
): DefaultZoneSetFiles {
  const built = buildDefaultZoneSet({
    featureIndex,
    studyArea: boundary,
    gatewayToleranceMeters: DEFAULT_GATEWAY_TOLERANCE_METERS,
  });
  const validation = validateZones({
    zones: built.zones,
    studyArea: boundary,
    networkIdIndex,
    featureIndex,
    gatewayToleranceMeters: DEFAULT_GATEWAY_TOLERANCE_METERS,
  });
  if (!validation.ok) {
    throw new Error(
      `default zone fixture failed validation: ${JSON.stringify(validation.failures)}`,
    );
  }
  const zoneSet = {
    schemaVersion: CURRENT_SCHEMA_VERSION.ZoneSet,
    zoneSetRevisionId: ids.zoneSetRevisionId,
    networkRevisionId: ids.networkRevisionId,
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
  if (!parsedSet.ok) {
    throw new Error(`zones.geojson failed ZoneSet: ${JSON.stringify(parsedSet.issues)}`);
  }
  const geojson = `${canonicalJson(zoneSet)}\n`;
  const taz = writeTaz(validation.zones);
  const keyPrefix = `projects/${ids.projectId}/areas/${ids.areaId}/zone-sets/${ids.zoneSetRevisionId}`;
  const manifest = {
    schemaVersion: CURRENT_SCHEMA_VERSION.ZoneSetManifest,
    zoneSetRevisionId: ids.zoneSetRevisionId,
    parentZoneSetRevisionId: null,
    networkRevisionId: ids.networkRevisionId,
    areaId: ids.areaId,
    zoneCount: validation.zones.length,
    gatewayToleranceMeters: DEFAULT_GATEWAY_TOLERANCE_METERS,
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
    createdBy: SYSTEM_ACTOR_ID,
    createdAt: FIXTURE_CREATED_AT,
    origin: 'DEFAULT',
    assumptionsVersion: DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
  };
  const parsedManifest = parseContract('ZoneSetManifest', manifest);
  if (!parsedManifest.ok) {
    throw new Error(
      `manifest.json failed ZoneSetManifest: ${JSON.stringify(parsedManifest.issues)}`,
    );
  }
  const manifestText = `${canonicalJson(manifest)}\n`;
  const inputs = {
    schemaVersion: CURRENT_SCHEMA_VERSION.DefaultDemandInputs,
    networkRevisionId: ids.networkRevisionId,
    zoneSetRevisionId: ids.zoneSetRevisionId,
    assumptionsVersion: DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
    internalZoneId: built.internalZoneId,
    gatewayEdges: built.gatewayEdges,
  };
  const parsedInputs = parseContract('DefaultDemandInputs', inputs);
  if (!parsedInputs.ok) {
    throw new Error(`default-demand-inputs.json failed: ${JSON.stringify(parsedInputs.issues)}`);
  }
  const inputsText = `${canonicalJson(inputs)}\n`;
  const sums = (
    [
      ['ATTRIBUTION.md', ATTRIBUTION],
      ['default-demand-inputs.json', inputsText],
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
    'default-demand-inputs.json': inputsText,
    'ATTRIBUTION.md': ATTRIBUTION,
    SHA256SUMS: sums,
  };
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

/** Reads the committed inputs from `fixtureDir` and returns the files without writing. */
export function buildFromFixtureDir(fixtureDir: string): DefaultZoneSetFiles {
  return buildDefaultZoneSetFiles(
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
  const outDir = join(fixtureDir, 'zones-default');
  mkdirSync(outDir, { recursive: true });
  for (const [name, text] of Object.entries<string>(files)) {
    writeFileSync(join(outDir, name), text, 'utf8');
  }
  process.stdout.write(`wrote ${String(Object.keys(files).length)} files to ${outDir}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
