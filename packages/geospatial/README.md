# @simtj/geospatial

Pure GeoJSON validation, projection, geodesic area, spatial lookup and zone/TAZ helpers.
The Python side of the same spec lives in `prep/` (`simtj_geoprep`, run with `uv run prepare-network`).

## Coordinates

GeoJSON is WGS84 `[longitude, latitude]`. SUMO x/y never crosses an API boundary; it goes through
`createProjection` (EPSG:32611, parameters recorded in the network manifest).

## Public API (`@simtj/geospatial`)

- Errors: `GeoValidationError`.
- Metrics: `distanceMeters`, `localFrame`, `pointToSegmentDistanceMeters`, `geodesicAreaKm2`, `AREA_METHOD`.
- Study-area box: `validateStudyAreaBox`, `boxExtent`, `canonicalBox`, `canonicalBoxBytes`,
  `isAxisAlignedBox`, `isInsideBox`, `ringSelfIntersects`.
- Projection: `createProjection`, `EPSG_32611_PROJ`.
- Roads document: `RoadsFeatureCollectionSchema` and the edge, junction, stop, signal phase and base
  transit route schemas and types.
- Spatial lookup: `lookupFeature(index, [lon, lat], toleranceMeters?)`, `FeatureIndex` types, `cellRange`,
  `DEFAULT_TOLERANCE_METERS`, `MIN_TOLERANCE_METERS`, `MAX_TOLERANCE_METERS`.
- Zones: `validateZones`, `deriveZoneMemberEdges`, `writeTaz`, `parseTaz`, and the polygon helpers
  `pointInPolygon`, `polygonArea`, `clipToBox`, `segmentCrossings`.

## Browser-safety rule

`src/**` runs in the browser and in Lambda. It may import only `@simtj/contracts`, `proj4`,
`geographiclib-geodesic`, `fast-xml-parser` and `zod`. No `node:*`, `fs`, `process`, `window`,
`document`, `@aws-sdk/*` or `fetch`. `test/import-graph.test.ts` enforces this.

Outside the browser bundle: `src/fixtures.ts` (node-only subpath `./fixtures`, tests only) and
`src/testing/**` (subpath `./testing`, fast-check as optional peer). The walk excludes both.

## Subpaths

- `@simtj/geospatial/testing`: fast-check arbitraries and the brute-force lookup oracle for tests.
- `@simtj/geospatial/fixtures`: node-only; exports `ZONA_RIO_FIXTURE_DIR`, the absolute path of
  `fixtures/zona-rio/`. Never import it from browser code.

## Reading the fixture (consuming specs)

`fixtures/zona-rio/` is produced by `geo-agent` and is **read-only** for every other agent. Resolve it
through `ZONA_RIO_FIXTURE_DIR`, read files with `fs`, and verify them against `SHA256SUMS`
(`fixtures/zona-rio/` and `fixtures/zona-rio/zones/`). Do not write into it, regenerate it, or copy it
elsewhere. Changes go through a `geo-agent` PR. `reference/` holds the prepared artifacts for
`net-fixture-zona-rio-v1`; `source.osm.xml.gz` is OSM data (ODbL), see `ATTRIBUTION.md`. The fixture is
synthetic-demand-free: it holds geography only.

## Scripts

`pnpm --filter @simtj/geospatial test | typecheck | lint | build | check:schema`.
Measured performance and unmeasured targets: `PERFORMANCE.md`.

## Network quality (settings 1.3.0)

`ConversionSettings.settings_version` 1.3.0 changes how new network revisions are built. Existing
revisions are immutable and keep their 1.0.0 to 1.2.0 settings; the Zona Río fixture stays on 1.1.0
(`cli.FIXTURE_SETTINGS`, R-01 tolerance 0.02 is fixture-only).

| Change | Where | Recorded in `conversion-settings.json` |
|---|---|---|
| Drivable network only: `--keep-edges.by-vclass passenger,bus` | netconvert | `netconvertOptions` |
| Street names: `--output.street-names true` | netconvert | `netconvertOptions` |
| Skip `highway=service` with `service=parking_aisle` or `driveway` | `extract.py` | `settingsVersion` |
| Clip kept ways to the buffer plus one node (way id kept) | `extract.py` | `settingsVersion` |
| Extend edge polylines to junction centres, gap at most 60 m | `artifacts.py` | `settingsVersion` |
| Prune vehicle islands with no study-area edge | `prune.py` | `--remove-edges.input-file` |

Product trade-off: parking-lot and driveway traffic is not simulated. It could not be before
either, because SUMO gives those edges no passenger permission.

Quality gates run after pruning and fail the build with `TOPOLOGY_INVALID`. Thresholds are
`ConversionSettings` fields; a threshold of `None` turns a gate off (tests only).

| Gate | Threshold | Dev network before | after | Why this value |
|---|---|---|---|---|
| `TOO_MANY_COMPONENTS` | 1 vehicle weak component | 2 | 1 | Islands in the study area already fail 9.3; islands outside it are pruned, so more than 1 is a real defect |
| `DEAD_END_SHARE` (non-boundary vehicle junctions) | 0.15 | 0.005 | 0.012 | Cul-de-sacs are real, so the limit is about 10x the measured value; boundary cuts are excluded |
| `LOW_NAME_COVERAGE` (vehicle edges in study area) | 0.5 | 0.0 (names off) | 1.0 | 80% of non-service OSM ways are named; 0.5 catches a missing `--output.street-names` |
| `SERVICE_EDGE_SHARE` | 0.1 | 0.632 | 0.0 | Drivable filter should leave about none |
| `EXTENT_EXCEEDED` (bbox diagonal / buffered box diagonal) | 3.0 | 7.52 | 1.06 | The requested bound |

These thresholds are hypotheses from one real box. Revisit them with more boxes. The measured
numbers are logged once per preparation (`network quality metrics`) and each failed gate logs
`reason`, `count` and up to 20 ids at error level. The strict `ConversionSettings` and
`NetworkRevisionManifest` contracts have no field for thresholds or metrics yet; a contracts PR is
needed before they can be stored in the artifacts.
