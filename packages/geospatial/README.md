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
