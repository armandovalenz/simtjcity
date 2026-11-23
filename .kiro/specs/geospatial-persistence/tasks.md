# Implementation Plan: geospatial-persistence

> **Owner:** `geo-agent` — this spec's owned paths are in `.kiro/steering/structure.md`.
> Run these tasks as `geo-agent` (agent picker), or let `simtj-orchestrator` dispatch them.
> An agent whose owned paths differ must delegate to the owner, not edit across the
> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any
> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)

## Overview

`geospatial-persistence` is built in three parts fixed by `design.md`: the browser-safe TypeScript package `@simtj/geospatial`, the Python uv member `simtj_geoprep` (`packages/geospatial/prep/`, GP-1) that runs the real netconvert, and the TypeScript Lambdas of `@simtj/api` (`services/api/`). Tasks run in dependency order, and each task leaves its workspace in a state where its "Verify" commands exit 0:

1. Land the shared root-manifest changes (pnpm catalog, GP-1 uv member) and the three package skeletons, with a prerequisite test that fails while a required `data-contracts` addition (X-01 to X-06) is missing.
2. Build the pure `@simtj/geospatial` modules: projection, geodesic area and the Axis_Aligned_Box check, Spatial_Lookup, the `roads.geojson` schema (GP-25), the Zone_Edge_Deriver and Zone_Validator, and the Taz_Writer and Taz_Parser.
3. Build `simtj_geoprep`: projection, Topology_Validator and Transit_Route_Deriver as pure modules, then the Network_Preparer pipeline with the real netconvert from the `eclipse-sumo` wheel.
4. Build the Zona Río fixture (OSM extract, Fixture_Boundary, reference build, zone set) and the fixture tests, then the lookup properties that need the fixture index.
5. Build the `services/api` core: ports, in-memory and AWS adapters, item builders that set `ProjectItemsPK`, the logger, the Http_Pipeline, access decisions and the idempotency gate.
6. Add the route handlers in this order: projects, membership with Cognito reads, study areas, scenarios and versions, zone sets, demand inputs and the demand switch, the approval merge, artifact access, allowlist, Pre_Token_Trigger, project deletion (API and worker, stale restart included), the Orphan_Sweeper and the two job failure handlers. Then add the cross-route properties and static checks.
7. Run the adapter and handler integration tests against DynamoDB Local and MinIO, record the evidence, and close with the gate G2 checkpoint.

**Handler checklist.** Every task that adds a route handler applies these steps, and the task text does not repeat them:

- Register the `RouteSpec` (route key, Permission from the design route table, `projectScoped`, `idempotent` for every `POST`, request and response Contracts) in `src/http/routes.ts`, and export the handler from `src/handlers/<componentId>.ts`. Domain logic lives in `src/domain/` and depends only on the interfaces in `src/ports/`.
- Read and write items only through the builders in `src/store/items.ts`, so every project-owned item carries `ProjectItemsPK` (GP-21) and every read is stripped of key attributes and parsed with `parseContract`.
- Return errors only through `http/errors.ts`: status and `retryable` from `ERROR_CODE_TABLE` (GP-3), message from the fixed catalogue. Log only through `log/logger.ts`.
- Write example tests per criterion (`testing.md`): one happy path with explicit input and output, one invalid input asserting the documented code, and, where they apply, missing field, wrong network revision, duplicate idempotency key, unauthorized caller, malformed payload and timeout. Write one fixture-based handler integration test with `APIGatewayProxyEventV2` fixtures against the in-memory ports.
- Verify: `pnpm --filter @simtj/api test`, `pnpm --filter @simtj/api typecheck` and `pnpm --filter @simtj/api lint` exit 0.

**Property tests.** All 36 Correctness Properties are required, never optional (`testing.md`). Each has exactly one test, in the language the design names: Properties 10, 15, 25 and 31 run in Python with Hypothesis under pytest, and all others in TypeScript with fast-check under Vitest. TypeScript tests sit in `describe('Feature: geospatial-persistence')` with the title `Property N: <title> (Validates: Requirements X.Y)`. Python test docstrings start `Feature: geospatial-persistence, Property N: <title>` and contain `Validates: Requirements X.Y`. The budget of 100 runs and the deterministic CI seed come only from repo-scaffold's `vitest.setup.ts` (`PBT_NUM_RUNS`, `PBT_CI_SEED`) and the root `conftest.py` `ci` profile (`derandomize=True`, `database=None`). No test passes `numRuns`, `seed` or `@settings`, which the WS-PBT check enforces. Property 8 reaches 1,000 points by drawing 10 points per run, not by raising the budget, and Property 10 narrows its generator if netconvert is too slow, never the budget (R-10). A shrunk counterexample becomes a committed example test once fixed.

**Path ownership.** `geo-agent` edits only `packages/geospatial/**` (including `packages/geospatial/prep/**`), `services/api/**` and `fixtures/**`. Tasks 1.1 and 1.2 change root workspace manifests owned by `infra-agent` (`repo-scaffold`). They are shared-file tasks under the serialized-merge rule and need `infra-agent` coordination before the commit lands. Contract additions (X-01 to X-06) are made by `contracts-agent` in `packages/contracts`; this spec never edits them and only consumes them after they merge.

**Infrastructure requests.** No task edits `infrastructure/cdk/**`, `.github/**` or `scripts/**`. Infrastructure needs go to `infra-agent` as rows of the Request_Register (`infrastructure/cdk/REQUESTS.md`), filed as one batch before Wave 2 implementation (X-12): IR-001 (pre-token), IR-003 and IR-005 (membership, project, version, approval, artifact-access, including the X-07 `roads.geojson` read and the X-20 `SCENARIO#*`/`PROPOSAL#*` reads for `approval`), IR-004 (allowlist-admin, with `IDEMP#*` leading keys), IR-006 and IR-007 amendments (`Query` on `projects/index/GSI1` for `zone-set` and `demand-input`, GP-4; demand-switch routed to `version`, GP-6), IR-008 (area, `GET /fixture-boundary`), IR-009 (network-prep job and `network-prep-failure`), IR-010 (`demand-build-failure` with owner tag `geospatial-persistence`), IR-011 (orphan-sweeper), IR-019 (project deletion, plus the X-18 `ProjectItemsIndex` `INCLUDE status` projection on the Simulations_Table), and the ★ read routes of GP-12. A task that depends on a request names it; the code and its tests land against the in-memory ports regardless, and only the dev wiring waits for the IR. A CI job for the emulator suite of task 25 is also an `infra-agent` request (`.github/**`).

No task deploys anything, starts a watch process or a dev server. Every command is single-shot, as listed in `.kiro/steering/tech.md`.

## Tasks

- [x] 1. Shared root manifests, package skeletons and prerequisites
  - [x] 1.1 Add the TypeScript dependencies to the pnpm catalog (shared-file task, `infra-agent` coordination)
    - Edit only the `catalog` block of `pnpm-workspace.yaml`: `proj4`, `geographiclib-geodesic`, `fast-xml-parser`, `ulid`, `esbuild`, `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `@aws-sdk/client-sfn`, `@aws-sdk/client-ssm`, `@aws-sdk/client-lambda`, `@aws-sdk/client-cognito-identity-provider` and `aws-sdk-client-mock`, each one exact version with no range operator. `zod` and `fast-check` are already in the catalog. Record the versions in the PR description.
    - `pnpm-workspace.yaml` is a root workspace manifest owned by `infra-agent`. Get agreement before committing, confirm no other open PR touches root manifests, and follow the `agent-coordination` steering for branch naming (`feat/geospatial-persistence-<task>`).
    - _Requirements: 1.13; design "Package layout", X-13_

  - [x] 1.2 Add `packages/geospatial/prep` as the sixth uv workspace member (GP-1, shared-file task, `infra-agent` coordination)
    - One commit to the root `pyproject.toml`: the member path in `[tool.uv.workspace] members`, `simtj-geoprep = { workspace = true }` in `[tool.uv.sources]`, the `packages/geospatial/prep/src` entry in pytest `testpaths`, and `eclipse-sumo` pinned exactly in the `dev` dependency group to the SUMO version of the `containers/sumo-runner` image (X-11, R-02). Run `uv lock` and commit `uv.lock`.
    - The root `pyproject.toml` and `uv.lock` are owned by `infra-agent`. Same coordination rule as 1.1.
    - Verify: `uv sync --locked`, `uv run python -c "import simtj_geoprep, sumolib"` and `uv run netconvert --version` exit 0.
    - _Requirements: 2.4, 20.2; design GP-1, X-13_

  - [x] 1.3 Configure the `@simtj/geospatial` package skeleton
    - `packages/geospatial/package.json`: dependencies `@simtj/contracts`, `proj4`, `geographiclib-geodesic`, `fast-xml-parser`, `zod` (all `catalog:`); exports `.`, `./testing` (fast-check as a peer dependency) and the node-only `./fixtures` subpath; scripts `build`, `test: vitest run`, `typecheck`, `lint`, `check:schema`.
    - `src/index.ts` barrel, `src/errors.ts` with `GeoValidationError` (`code = 'VALIDATION_ERROR'`, `path`), `src/testing/index.ts`, `README.md` stating the browser-safety rule.
    - `test/import-graph.test.ts`: walks the import graph of `src/**` (tests and `fixtures.ts` excluded) and fails on `node:*`, `fs`, `process`, `window`, `document`, `@aws-sdk/*`, `fetch` or any package other than `@simtj/contracts`, `proj4`, `geographiclib-geodesic`, `fast-xml-parser` and `zod`.
    - Verify: `pnpm --filter @simtj/geospatial test`, `pnpm --filter @simtj/geospatial typecheck` and `pnpm --filter @simtj/geospatial lint` exit 0.
    - _Requirements: 1.13, 19.6; design "Package layout"_

  - [x] 1.4 Create the `simtj_geoprep` skeleton
    - `packages/geospatial/prep/pyproject.toml`: distribution `simtj-geoprep`, `src/` layout, `uv_build` backend, dependencies `simtj-contracts` (workspace), `boto3`, `osmium`, `pyproj`, `shapely`, `sumolib`, each pinned exactly; console scripts `prepare-network = simtj_geoprep.task:main` and `simtj-geoprep = simtj_geoprep.cli:main`.
    - `src/simtj_geoprep/__init__.py` and `logging.py`: a sanitized JSON logger with the same closed field set as the TypeScript logger (`level`, `message`, `correlationId`, `projectId`, `areaId`, `networkRevisionId`, `step`, `durationMs`, `outcome`, `errorCode`, `count`), rejecting any other key.
    - Verify: `uv run pytest packages/geospatial/prep` and `uv run ruff check .` exit 0.
    - _Requirements: 18.4, 18.5; design GP-1_

  - [x] 1.5 Configure the `@simtj/api` skeleton and the contract prerequisite test
    - `services/api/package.json`: dependencies `@simtj/contracts`, `@simtj/geospatial`, `@simtj/scenario-engine`, `ulid` and the AWS SDK v3 clients (`catalog:`), dev dependencies `esbuild`, `aws-sdk-client-mock`, `fast-check`; scripts `build: tsc -p tsconfig.build.json && node scripts/bundle.mjs`, `test: vitest run`, `test:integration: vitest run --config vitest.integration.config.ts`, `typecheck`, `lint`.
    - `src/ports/` with the `Db`, `Blob`, `Jobs`, `Invoker`, `Params`, `CognitoPort`, `Clock`, `Ids` and `Logger` interfaces exactly as in design "services/api Lambdas". `Db` has no scan method.
    - `test/contract-prerequisites.test.ts`: imports every Contract, constant and code this spec needs from `@simtj/contracts` (`CreateStudyAreaRequest`, `CreateScenarioRequest`, `CreateMembershipRequest`, `ApproveCandidateRequest`, `FixtureBoundaryResponse`, `ZoneSetPointer`, `DemandPointerView`, `PresignedArtifact`, the page and query contracts, `FeatureIndex`, `IdMapping`, `ConversionSettings`, `MAX_REQUEST_BODY_BYTES`, `ROLE_CONFLICT`, `ZONE_TOO_MANY_EDGES`, `OUTSIDE_FIXTURE_BOUNDARY`, `AREA_TOO_LARGE`, `Scenario.networkRevisionId` and `createdBy`, `AllowlistUser.userStatus`, `ProjectDeletionRecord`, `projectItemsPartitionValue`, `mergeCandidateOperations`) and fails naming each missing one with its gap ID (X-01 to X-06). This test must pass before task 11 starts.
    - _Requirements: 16.1, 16.3, 17.2; design X-01 to X-06_

- [x] 2. `@simtj/geospatial` projection, area and box
  - [x] 2.1 Implement `metric.ts` and `projection.ts`
    - `localFrame(lat)` with metres per degree from the WGS84 radii of curvature, and point-to-point and point-to-segment distances in that frame (GP-13).
    - `createProjection(projection)` over `proj4`: no default, `GeoValidationError` for an empty or unparsable string, `toLocal` and `toWgs84` throwing `GeoValidationError` on any non-finite or non-number coordinate. The `projection` property returns the input string unchanged. Export `EPSG_32611_PROJ` = `+proj=utm +zone=11 +datum=WGS84 +units=m +no_defs`.
    - _Requirements: 20.1, 20.2, 20.5_

  - [x] 2.2 Write unit tests for metric and projection
    - A known Zona Río point converts to known EPSG:32611 x/y; an empty string and a garbage string throw; `NaN`, `Infinity` and `"1"` throw `GeoValidationError`.
    - The local-frame distance agrees with geographiclib `Inverse` within 1 cm for distances up to 10 km at Tijuana latitudes (GP-13, R-12).
    - _Requirements: 20.1, 20.5_

  - [x] 2.3 Write property test for the TypeScript projection round trip
    - **Property 14: WGS84 → SUMO x/y → WGS84 round trip within 0.01 m (TypeScript)**
    - **Validates: Requirements 20.3, 20.5**
    - Points drawn inside `SERVICE_REGION_BBOX_WGS84`, error measured with geographiclib `Inverse`. The parity check against the Python points is added in task 9.5.

  - [x] 2.4 Implement `area.ts` and `box.ts`
    - `AREA_METHOD = 'WGS84_ELLIPSOID_GEODESIC'` and `geodesicAreaKm2` over `Geodesic.WGS84.Polygon` (outer minus holes).
    - `isAxisAlignedBox`, `boxExtent`, `canonicalBox` (counterclockwise from the south-west corner), `canonicalBoxBytes` (UTF-8 `canonicalJson` plus `\n`), `isInsideBox` (boundary points inside), `ringSelfIntersects` (sweep over x-extents, O(n log n + k)) and `validateStudyAreaBox` with sorted, independent codes and strict `>` on the cap.
    - Add the box and polygon arbitraries of Property 1 to `src/testing/`.
    - _Requirements: 1.2, 1.3, 1.8, 1.9, 1.11, 1.13_

  - [x] 2.5 Write unit tests for area and box
    - A box exactly at the cap is accepted and one just above is `AREA_TOO_LARGE`; a boundary carrying all three codes returns them sorted; a bow-tie ring self-intersects; `canonicalBoxBytes` of a known box equals committed bytes.
    - _Requirements: 1.2, 1.3, 1.4, 1.8, 1.9_

  - [x] 2.6 Write property test for the Axis_Aligned_Box check
    - **Property 1: The Axis_Aligned_Box check matches its definition**
    - **Validates: Requirements 1.11, 1.8**

  - [x] 2.7 Write property test for canonical boundary bytes
    - **Property 2: Canonical boundary bytes do not depend on ring orientation or start corner**
    - **Validates: Requirements 1.9**

- [x] 3. `@simtj/geospatial` spatial lookup and `roads.geojson` schema
  - [x] 3.1 Implement `feature-index.ts` and `spatial-lookup.ts`
    - `cellRange` clamped to the grid; `lookupFeature` with the five algorithm steps of the design (tolerance in [1, 50], default 15; non-finite or out-of-bbox point gives `VALIDATION_ERROR` at `/point`; junction first, then edge; ties to the smaller ID); results carry the Feature_Index `networkRevisionId` and geometry.
    - `bruteForceLookup` and fast-check arbitraries for synthetic Feature_Indexes (dense, overlapping and zero-length segments) exported from `./testing` only.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_

  - [x] 3.2 Write unit tests for the Spatial_Lookup
    - On a small synthetic index: a point on a junction, a point on an edge, a point at exactly the tolerance, a point outside every feature (`match: null`), tolerances 0.5 and 51 rejected at `/toleranceMeters`, a `NaN` point and a point outside `bboxWgs84` rejected at `/point`.
    - _Requirements: 7.1, 7.3, 7.4_

  - [x] 3.3 Implement `roads.ts` and its committed JSON Schema (GP-25)
    - `RoadsFeatureCollectionSchema` and `BaseTransitRouteSchema` (strict Zod, bounds from Contract_Constants) with edge, junction and stop features, the required `transitRoutes` foreign member, `routeId` pattern `osm-route-<relationId>`, 2 to `MAX_STOPS_PER_ROUTE` unique `stopIds`, and `headwayMinutes` 1 to `MAX_HEADWAY_MINUTES`.
    - `tools/roads-schema.ts` writes `schema/roads-feature-collection.schema.json` (draft 2020-12, sorted keys, LF); the `check:schema` script regenerates it to a temporary directory and fails on any difference.
    - Unit tests: a valid collection parses; a route with one stop, a repeated stop, headway 0 and a `[lat, lon]`-swapped edge each fail at the expected path.
    - _Requirements: 10.6, 10.9, 10.13, 20.4_

- [x] 4. `@simtj/geospatial` zones and TAZ
  - [x] 4.1 Implement `zones/polygon-ops.ts`
    - `pointInPolygon` (winding number with an on-boundary test), `segmentCrossings` (proper crossings and touching points), `clipToBox` (Sutherland–Hodgman) and `polygonArea` in degree space, `AREA_EPSILON_DEG2 = 1e-12`.
    - _Requirements: 26.10, 26.11, 26.31_

  - [x] 4.2 Implement `zones/zone-edge-deriver.ts`
    - `deriveZoneMemberEdges(polygon, index)`: grid-cell candidates, bbox prefilter, the three membership rules of the design, `allowsVehicles` edges only, sorted output. Add `bruteForceWithin` and the zone arbitraries (1e-5° lattice, convex and concave polygons, holes, edges inside, crossing, touching, collinear and through reflex vertices) to `src/testing/`.
    - _Requirements: 26.18, 26.31_

  - [x] 4.3 Write property test for the Zone_Edge_Deriver
    - **Property 19: Zone_Edge_Deriver equals a brute-force containment check**
    - **Validates: Requirements 26.31**

  - [x] 4.4 Implement `zones/zone-validator.ts`
    - `validateZones` with every check of criteria 26.7 to 26.16 in criterion order, all failures collected and sorted by `path`, `code`, `edgeId` (26.17); geometric checks skipped after `INVALID_POLYGON`; NFC plus `toLocaleLowerCase('und')` plus NFC for names; per-Zone checks limited to the first `MAX_ZONES` features after `TOO_MANY_ZONES`; gateway distance in the local frame at the box centre latitude with tolerance default 15 m.
    - On success, Internal_Zones get derived source and sink edges and Surrounding_Zones get their sorted, deduplicated `gatewayEdgeIds` (26.18). A derived list longer than `MAX_EDGES_PER_ZONE` is reported with `ZONE_TOO_MANY_EDGES` once X-01 lands, `INVALID_POLYGON` with the fixed message until then.
    - _Requirements: 26.5, 26.7, 26.8, 26.9, 26.10, 26.11, 26.12, 26.13, 26.14, 26.15, 26.16, 26.17, 26.18_

  - [x] 4.5 Write unit tests for the Zone_Validator
    - One example per failure code with its exact `path` and `edgeId`; a zone set with two defects in two Zones reports both in sorted order; an edge exactly at the gateway tolerance passes; a Surrounding_Zone touching the box along a side passes.
    - _Requirements: 26.7 to 26.17_

  - [x] 4.6 Write property test for accepted zone sets
    - **Property 20: Every zone set the Zone_Validator accepts satisfies the D-14 invariants**
    - **Validates: Requirements 26.32, 26.18**

  - [x] 4.7 Write property test for single injected defects
    - **Property 21: A single injected defect is reported with its code**
    - **Validates: Requirements 26.33, 26.7, 26.8, 26.9, 26.10, 26.11, 26.12, 26.13, 26.14, 26.15, 26.16**

  - [x] 4.8 Implement `zones/taz-writer.ts` and `zones/taz-parser.ts`
    - `writeTaz` with the byte-exact format of the design (Zones sorted by `zoneId` in code-unit order, sorted source then sink edges, `weight="1"`, the five XML escapes, no shape, comment, timestamp, host or path).
    - `parseTaz` over `fast-xml-parser` with entity decoding on and DOCTYPE processing off, rejecting unknown elements and duplicate `taz` IDs with `GeoValidationError`.
    - _Requirements: 26.19, 26.34_

  - [x] 4.9 Write unit tests for the TAZ writer and parser
    - A two-Zone set equals a committed expected string byte for byte; a DOCTYPE, an unknown element and a duplicate `taz` ID are rejected.
    - _Requirements: 26.19_

  - [x] 4.10 Write property test for the TAZ round trip
    - **Property 22: TAZ output round-trips and is deterministic**
    - **Validates: Requirements 26.34, 26.19**

- [x] 5. Checkpoint: `@simtj/geospatial` pure modules
  - Run `pnpm --filter @simtj/geospatial test`, `pnpm --filter @simtj/geospatial typecheck`, `pnpm --filter @simtj/geospatial lint` and `pnpm --filter @simtj/geospatial check:schema`. Ensure all pass, and ask the user if questions arise.

- [x] 6. `simtj_geoprep` pure modules
  - [x] 6.1 Implement `settings.py` and `projection.py`
    - `ConversionSettings` (frozen dataclass) with the defaults of the design, including the full `netconvert_options` list, and a `to_document()` that produces the `ConversionSettings` Contract shape (X-06).
    - `Projection(projection)` over `pyproj` with `always_xy=True`, no default, `GeoValidationError` on a non-finite coordinate.
    - _Requirements: 2.4, 20.1, 20.2, 20.5_

  - [x] 6.2 Write property test for the Python projection round trip
    - **Property 15: WGS84 → SUMO x/y → WGS84 round trip within 0.01 m (Python)**
    - **Validates: Requirements 20.3, 20.5**
    - Error measured with `pyproj.Geod.inv`.

  - [x] 6.3 Implement `net_model.py` and `topology.py`
    - `NetModel` as pure frozen dataclasses (edges with `function`, lanes with allowed classes, connections, junctions, traffic-light programs), built from `sumolib` in one adapter function.
    - `run_gates(net, settings)` running every gate every time (9.8): `UNREACHABLE_REGION` over the largest SCC of passenger-permitted edges (GP-14) with the `inStudyArea` share against `max_unreachable_edge_share`, `ORPHAN_EDGE`, `LANE_DISCONTINUITY` and `SIGNAL_UNRESOLVED`, each with `ids` the first 50 sorted IDs and `count`.
    - _Requirements: 9.2, 9.3, 9.4, 9.5, 9.6, 9.8_

  - [x] 6.4 Write unit tests for the Topology_Validator
    - A hand-built strongly connected `NetModel` passes; one example per gate; two defects in one model give two `GateFailure` values in one call.
    - _Requirements: 9.2 to 9.8_

  - [x] 6.5 Write property test for the topology gates
    - **Property 25: The Topology_Validator reports exactly the injected gate failures (Python)**
    - **Validates: Requirements 9.8, 9.2, 9.3, 9.4, 9.5, 9.6**

  - [x] 6.6 Implement `transit.py` and `roads_model.py`
    - `transit_route_id_for`, `parse_interval_minutes` (`m`, `hh:mm`, `hh:mm:ss`, rounded, `None` outside 1 to 120) and `derive_transit_routes` with the GP-24 rules: stop roles `stop`, `stop_entry_only`, `stop_exit_only`, `platform*`; member order with later repeats dropped; `TOO_FEW_MAPPED_STOPS` and `TOO_MANY_MAPPED_STOPS` exclusions; headway sources `OSM_INTERVAL` or `DEFAULT`; routes sorted by `route_id`.
    - `roads_model.py`: Pydantic v2 mirror of `RoadsFeatureCollectionSchema` and `BaseTransitRouteSchema` with camelCase wire aliases, `extra="forbid"`.
    - Unit tests: `parse_interval_minutes` on `"10"`, `"00:15"`, `"00:07:40"`, `"0"`, `"121"`, `"abc"` and `None`; a relation with one mapped stop is excluded.
    - _Requirements: 10.9, 10.10, 10.11_

  - [x] 6.7 Write property test for the Transit_Route_Deriver
    - **Property 31: Derived base transit routes match a reference model (Python)**
    - **Validates: Requirements 10.12, 10.9, 10.10, 10.11**

- [x] 7. `simtj_geoprep` Network_Preparer with the real netconvert
  - [x] 7.1 Implement `boundary.py` and `extract.py`
    - `buffer_box(box, buffer_meters)` moving each side outward with `pyproj.Geod.fwd` from its midpoint, still a box; `verify_boundary(bytes, expected)` comparing canonical bytes.
    - `extract_osm` with pyosmium: complete-ways strategy, route relations of kept ways when `include_transit`, deterministic OSM XML without `user`, `uid`, `changeset`, `timestamp` or `version`.
    - _Requirements: 2.2, 2.3, 19.4_

  - [x] 7.2 Implement `netconvert.py`
    - `build_command(settings, paths)` from the fixed option list, `run_netconvert` (non-zero exit gives `NETCONVERT_FAILED` with the last 20 stderr lines in the log only) and `netconvert_version` from `netconvert --version`. Assert `netOffset="0.00,0.00"` in the output, else `MANIFEST_INVALID`. Check every option name against the pinned `eclipse-sumo` version and note differences in the PR.
    - _Requirements: 2.4, 20.1, 20.2_

  - [x] 7.3 Implement `artifacts.py`
    - `build_roads` (WGS84 `[lon, lat]` through `Projection`, `inStudyArea` against the Sub_Portion box, junction and stop features, `transitRoutes` from `derive_transit_routes`, validated with `roads_model`), `build_id_mapping` (INHERITED and GENERATED provenance with reasons, `transitStops` from `--ptstop-output`), `build_network_id_index`, `build_feature_index` (50 m cells, edges listed in every cell their segment bboxes overlap) and `build_manifest` (one `artifacts` entry per object with `sha256:` checksum of the uncompressed bytes, `source.provider`, `extractDate`, `license` `ODbL-1.0`). All IDs come from one non-internal edge and junction set. Documents are validated with `parse_contract`; a failure gives `MANIFEST_INVALID`.
    - _Requirements: 2.5, 10.1, 10.2, 10.3, 10.4, 10.6, 10.8, 10.9, 10.10, 10.11_

  - [x] 7.4 Implement `status.py`, `store.py` and `task.py`
    - `status.py`: the guarded StudyArea updates of "Job status guards" (`PENDING → PREPARING → VALIDATING → READY` with `SET networkRevisionId`, and `{PENDING, PREPARING, VALIDATING} → FAILED` with `REMOVE networkRevisionId`), all conditional, writing `ProjectItemsPK` unchanged.
    - `store.py`: S3, DynamoDB and SSM ports with boto3 adapters (endpoints from the standard `AWS_ENDPOINT_URL_*` variables, no code branch), `IfNoneMatch='*'` on every put, 412 and 409 mapped to "key exists".
    - `task.py`: `main()` reads `PROJECT_ID`, `CORRELATION_ID`, `JOB_ID`, `INPUT_KEY` and the fixture directory (`SIMTJ_FIXTURE_DIR`, default `/opt/simtj/fixtures/zona-rio/`); `prepare_network` runs steps 1 to 10 of the design with an injectable clock, the `maxPreparationSeconds − 30 s` deadline, `maxNetworkEdges`, the `SHA256SUMS` check (`SOURCE_UNAVAILABLE`, `SOURCE_CHECKSUM_MISMATCH`), the existing `boundary.geojson` compared and not rewritten, the manifest written last, exit code 2 on any `PrepFailure` and `PREPARATION_TASK_FAILED` on an unexpected exception. Every log line carries `correlationId` and `step`/`durationMs`.
    - Needs IR-009 for the dev task definition and role; tests run against fakes.
    - _Requirements: 2.1, 2.6, 2.7, 2.8, 2.9, 2.10, 3.5, 9.1, 9.7, 10.2, 13.1, 18.3, 18.4, 21.1_

  - [x] 7.5 Implement `cli.py build-fixture`
    - `simtj-geoprep build-fixture <outdir>` runs steps 3 to 8 against a local fixture directory with the fixed IDs `prj-fixture-zona-rio`, `area-fixture-zona-rio`, `net-fixture-zona-rio-v1`, makes no AWS call, and writes `network.net.xml.gz` compressed.
    - _Requirements: 19.5_

  - [x] 7.6 Write preparer tests with the real netconvert
    - A small committed test extract builds and passes every gate; every artifact checksum recomputes (10.7, local variant); buffer edges have `inStudyArea` false (2.5); one mutation per gate fails with the removed element's ID (9.9); a missing source and a wrong checksum fail with their codes (2.10); a lowered `maxNetworkEdges` gives `NETWORK_TOO_LARGE` with the measured count (2.9); an injected clock past the deadline gives `PREPARATION_TIMEOUT` (2.8); a non-`PENDING` item exits 0 with `outcome: NOT_PENDING`; a failure leaves no `networkRevisionId` (2.7).
    - _Requirements: 2.5, 2.7, 2.8, 2.9, 2.10, 9.9, 10.7_

  - [x] 7.7 Write property test for the ID set agreement
    - **Property 10: The Id_Mapping, Network_Id_Index and net.xml carry the same ID set (Python)**
    - **Validates: Requirements 10.5, 10.4**
    - Sub_Portion boxes generated inside the Fixture_Boundary, run with the real netconvert. Record the measured per-example duration in `packages/geospatial/PERFORMANCE.md`. This test reads the fixture of task 9.1, so it runs green only after 9.1; until then it fails with a missing-fixture message, never skips.

- [x] 8. Checkpoint: `simtj_geoprep`
  - Run `uv run pytest packages/geospatial/prep`, `uv run ruff check .` and `uv run ruff format --check .`. Ensure all pass apart from Property 10 waiting for the fixture, and ask the user if questions arise.

- [x] 9. Zona Río fixture
  - [x] 9.1 Add the licensed OSM extract and the Fixture_Boundary
    - Add `simtj-geoprep extract-fixture-source <osm.pbf> <outdir>` to `cli.py`: clips a locally downloaded, licensed OSM extract to the Fixture_Boundary plus 300 m with the 7.1 extractor and writes `source.osm.xml.gz` without metadata.
    - `fixtures/zona-rio/boundary.geojson` (an Axis_Aligned_Box inside `SERVICE_REGION_BBOX_WGS84`), `source.osm.xml.gz`, `ATTRIBUTION.md` (ODbL-1.0, "© OpenStreetMap contributors", extract date, source URL) and `SHA256SUMS` over every file outside `zones/`. No bulk file outside `fixtures/`.
    - _Requirements: 2.3, 10.3, 19.1, 19.4, 19.7_

  - [x] 9.2 Build and commit the reference network
    - Run `uv run simtj-geoprep build-fixture fixtures/zona-rio/reference` and commit `manifest.json`, `conversion-settings.json`, `network-id-index.json`, `feature-index.json`, `id-mapping.json`, `roads.geojson`, `network.net.xml.gz` and `README.md` with the fixed IDs. Record the measured unreachable-edge share (R-01), edge and junction counts and total size (R-11) in the PR. If the size exceeds 10 MB, apply the R-11 fallback.
    - _Requirements: 10.13, 19.2, 19.5_

  - [x] 9.3 Build and commit the Zona Río zone set fixture
    - `fixtures/zona-rio/zones/zones.geojson` with at least 2 Internal_Zones and the Surrounding_Zones Zona Centro, Otay and San Ysidro / El Chaparral border crossing, each with Gateway_Edges of the reference network; `zones.taz.xml` from `deriveZoneMemberEdges` and `writeTaz`; `manifest.json` with `zoneSetRevisionId` `zones-fixture-zona-rio-v1` and parent `null`; `ATTRIBUTION.md`; `SHA256SUMS`. Generate with a script under `packages/geospatial/tools/`.
    - _Requirements: 28.1, 28.2, 28.3, 28.7, 28.8, 28.9_

  - [x] 9.4 Implement `fixtures.ts` and the fixture tests
    - `ZONA_RIO_FIXTURE_DIR` on the node-only `./fixtures` subpath, so consuming specs read the fixture read-only (19.6).
    - `test/fixture-*.test.ts`: `SHA256SUMS` match for the fixture and for `zones/`; total under 10 MB and under 1 MB; no `user=`, `uid=` or `changeset=` in the decompressed extract; the Fixture_Boundary inside the service region; reference manifest and zone manifest pass `parseContract`; `validateZones` accepts the zone fixture; regenerating `zones.taz.xml` is byte-identical, printing both checksums on failure; every `roads.geojson` position lies inside the service region.
    - _Requirements: 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 28.2, 28.4, 28.5, 28.6, 28.7, 28.8_

  - [x] 9.5 Write the cross-language fixture checks
    - Python writes `packages/geospatial/fixtures/projection-points.json` (points and EPSG:32611 x/y); a TypeScript example test converts the same points within 1 mm (20.3 parity).
    - `fixtures/zona-rio/reference/roads.geojson` parses with `RoadsFeatureCollectionSchema` in TypeScript and with `roads_model` in Python, and both agree on the route and feature counts; every route that took the default headway is listed as `DEFAULT` in `conversion-settings.json` (10.10, 10.13).
    - _Requirements: 10.10, 10.13, 20.3_

  - [x] 9.6 Write property test for Spatial_Lookup against brute force
    - **Property 8: Spatial_Lookup equals brute-force nearest search**
    - **Validates: Requirements 7.6, 7.1, 7.5**
    - 10 points per run on the reference Feature_Index, plus the synthetic indexes of task 3.1.

  - [x] 9.7 Write property test for lookup results in the same revision
    - **Property 9: Every lookup result exists in the same network revision**
    - **Validates: Requirements 7.7, 7.2**

  - [x] 9.8 Add the lookup benchmark and `PERFORMANCE.md`
    - `packages/geospatial/tools/lookup-benchmark.ts`: 10,000 generated points against the reference Feature_Index, printing p50, p95 and Feature_Index bytes with the machine description. Run it once locally and record the numbers.
    - `packages/geospatial/PERFORMANCE.md`: every target labelled "hypothesis" until measured; measured numbers with date, Environment and commit SHA. The dev Fargate measurement (21.1) and the pre-token p95 (24.9) are human-run and stay "hypothesis" here.
    - _Requirements: 21.2, 21.3_

- [x] 10. Checkpoint: fixture
  - Run `pnpm --filter @simtj/geospatial test` and `uv run pytest packages/geospatial/prep` (Property 10 now included). Ensure all pass, and ask the user if questions arise.

- [x] 11. `services/api` core: adapters, store and pipeline
  - [x] 11.1 Implement the in-memory adapters in `src/adapters/memory/`
    - `MemoryDb`: condition expressions used by this spec (`attribute_not_exists`, `attribute_exists`, equality, `IN`), transactions with per-item cancellation reasons, TTL as "expired counts as absent", `GSI1`, `MemberIndex` and an eventually consistent `ProjectItemsIndex` with injectable lag, two tables, no scan.
    - `MemoryBlob`: `If-None-Match: *` and `If-Match`, versioning with delete markers and noncurrent versions, `deleteCurrent` without `VersionId`.
    - Fakes for `CognitoPort` (pool with users, groups, `Enabled`, injectable `TooManyRequestsException` and `UserNotFoundException`), `Jobs`, `Invoker`, `Params`, `Clock`, `Ids` (ULID-based, GP-5), and a fault injector that fails the k-th call of any port.
    - _Requirements: 5.5, 12.6, 13.4, 17.2, 29.13_

  - [x] 11.2 Implement `store/items.ts` and `store/queries.ts`
    - One item builder per entity of "Projects_Table items" with the key and index attributes of the design. The builders for Project, Project_Membership, StudyArea, Scenario, ScenarioVersion, Zone_Set_Pointer and Demand_Build set `ProjectItemsPK = projectItemsPartitionValue(projectId)`; the Project_Deletion_Record and Idempotency_Record builders never set it (GP-21).
    - `fromItem(contract, item)` strips key attributes, `ProjectItemsPK` and `workerAttemptId`, then runs `parseContract`; a failure throws `StoredContractError` (`errorCode: STORED_CONTRACT`).
    - `queries.ts`: the key-condition queries of 17.3 to 17.5, the `GSI1` and `MemberIndex` lists, and `JOB_STATUS_GUARDS` with the guarded update builders of "Job status guards".
    - _Requirements: 3.1, 17.1, 17.3, 17.4, 17.5, 26.26; design GP-21_

  - [x] 11.3 Write unit tests for the item builders
    - Over every builder: `ProjectItemsPK` present and equal to `projectItemsPartitionValue(projectId)` on the seven project-owned entities, absent on the Project_Deletion_Record and Idempotency_Record; `fromItem(toItem(doc))` deep-equals `doc`; a corrupted item throws `StoredContractError`; the largest StudyArea item stays under `MAX_METADATA_ITEM_BYTES`.
    - _Requirements: 26.26; design GP-21_

  - [x] 11.4 Implement the logger, error catalogue and response helpers
    - `log/logger.ts` with the closed `LogFields` type of design "Logging", one JSON line per call; `http/errors.ts` with the fixed message catalogue (single `NOT_FOUND` message) and `toErrorEnvelope` with `retryable` from `ERROR_CODE_TABLE`; `http/correlation.ts` (accept a header that matches the `correlationId` Contract, else a new UUID) and `http/response.ts` (`X-Correlation-Id` on every response).
    - _Requirements: 16.5, 18.1, 18.2, 18.4, 18.5_

  - [x] 11.5 Implement the request stages
    - `http/caller.ts`: `sub` must match `UuidSchema` (401), `parseGroupsClaim` (JSON array, `[a b]` string or a single name, else `null`) and `resolveRole` (403 before any read).
    - `http/body.ts`: raw byte length after base64 decoding against `MAX_REQUEST_BODY_BYTES` before `JSON.parse` (413); `Idempotency-Key` format (400 at `/headers/idempotency-key`).
    - `http/identity-fields.ts`: `findIdentityFields(body, query, headers)` at any depth, `role` allowed only at `/role` of allowlist bodies.
    - `http/cursor.ts`: base64url JSON `{ v: 1, sub, partition, lastKey }` with the decode checks of the design.
    - _Requirements: 6.1, 6.2, 6.3, 6.17, 8.5, 12.1, 16.1, 16.3, 16.4_

  - [x] 11.6 Implement `access/decide-access.ts` and `access/project-access.ts`
    - `decideAccess` with the two-step rule of the design (404 before 403, Admin skips membership).
    - `loadProjectAccess`: one `BatchGetItem` with `ConsistentRead` for `PROJECT#p/META` and, for a non-Admin, `MEMBER#sub`; a `Project` with `deleting = true` counts as absent (GP-22). The deletion variant also reads `PROJECTDELETION#p/META` and treats either item as existing.
    - _Requirements: 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 29.3, 29.9, 29.10_

  - [x] 11.7 Implement `idempotency/gate.ts` and `idempotency/store.ts`
    - `decideIdempotency` and `requestHash` exactly as in design "Idempotency": expired records count as absent, `PROCEED` with `takeover` for an expired lock or a `RETRYABLE` record reusing the reserved IDs, `REPLAY`, `CONFLICT` (409) and `BUSY` (503, GP-9).
    - The store writes `IN_PROGRESS` with `lockExpiresAt = now + 60 s` and `expiresAt = createdAt + 86,400 s` under `attribute_not_exists(PK) OR expiresAt < :now`, and completes the record as `COMPLETED` (2xx and non-retryable 4xx) or `RETRYABLE`.
    - _Requirements: 12.2, 12.3, 12.4, 12.5_

  - [x] 11.8 Implement `http/pipeline.ts`
    - `route(spec, handler)` running stages 1 to 10 of the sequence diagram in order, with the non-project variant for `GET /fixture-boundary` and `/admin/users/*` (`authorize` with `admin.users.manage`), the response parsed against its Contract (`RESPONSE_CONTRACT` gives 500), the idempotency completion, and one sanitized log line.
    - _Requirements: 6.1, 6.4, 12.2, 16.1, 16.2, 16.5, 18.2, 18.4_

  - [x] 11.9 Write unit tests for the pipeline stages
    - No `sub` gives 401 and a missing, empty or unknown groups claim gives 403, both with zero port calls; a body one byte over the bound gives 413 before parsing; a missing and a malformed `Idempotency-Key` give 400; a valid inbound `X-Correlation-Id` is echoed and an invalid one is replaced; a tampered, foreign-`sub` and wrong-partition cursor each give 400; `decideIdempotency` examples for every branch; a deleting project gives the 404 message.
    - _Requirements: 6.2, 6.3, 8.5, 12.1, 12.3, 12.4, 16.3, 18.1, 18.2_

  - [x] 11.10 Implement the AWS adapters and the SDK shape tests
    - `src/adapters/aws/` over SDK v3 for `Db` (`lib-dynamodb`, table names from `PROJECTS_TABLE` and `SIMULATIONS_TABLE`, index name from `PROJECT_ITEMS_INDEX_NAME`), `Blob` (`IfNoneMatch: '*'`, `IfMatch`, 412 and 409 as `KeyExists`, `DeleteObjects` with no `VersionId`, presign with `ExpiresIn: 900`), `Jobs` (`StartExecution` with `name`), `Invoker` (`InvocationType: 'Event'`), `Params` (SSM, no cache) and `CognitoPort`.
    - `aws-sdk-client-mock` tests for every assertion of design "Testing Strategy" layer 4, and `test/no-scan.test.ts` failing on any `ScanCommand` or `paginateScan` import under `src/` and on any `DeleteObjectVersion`-style call.
    - _Requirements: 5.1, 5.5, 6.6, 15.5, 17.1, 17.2, 17.3, 17.4, 17.5, 29.13, 29.14_

- [x] 12. Checkpoint: `services/api` core
  - Run `pnpm --filter @simtj/api test`, `pnpm --filter @simtj/api typecheck`, `pnpm --filter @simtj/api lint` and `pnpm --filter @simtj/api build`. Ensure all pass, and ask the user if questions arise.

- [x] 13. Projects and membership
  - [x] 13.1 Implement the `project` handlers
    - `domain/projects.ts`: `createProject` (Admin only, `GSI1PK = PROJECTS`, `createdBy = sub`, `attribute_not_exists`, no membership item), `listProjects` (Admin on `GSI1`, others on `MemberIndex` then `BatchGetItem`, dropping vanished and deleting projects; limit 1 to 50, cursor codec) and `getProject`. Handler file `handlers/project.ts`. Needs IR-005.
    - Example tests: Admin creates, a non-Admin `POST /projects` gets 403 (8.8), members A and B see only their projects (8.7), no membership item after create (8.2).
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8_

  - [x] 13.2 Implement the `membership` handlers with Cognito reads
    - `domain/membership.ts`: `addMember` (one `ListUsers` call on `sub` or lowercased `email`, rejecting `"` and `\` before any call, `AMBIGUOUS_EMAIL`, `Enabled` and a Role_Group from `AdminListGroupsForUser`, one `USER_NOT_ALLOWLISTED` message), `putMember`, `getMember`, `deleteMember` (204 either way) and `listMembers` (`begins_with(SK, MEMBER#)`).
    - `domain/member-view.ts`: `toMemberView` and `buildMemberViews` (`AdminGetUser` and `AdminListGroupsForUser` with `Username = userSub`, concurrency 5, request-scoped memo, `UserNotFoundException` gives three `null` fields, `TooManyRequestsException` aborts with `RATE_LIMITED`, a contract-invalid `email` or `name` becomes `null` with `errorCode: MEMBER_ATTRIBUTE_INVALID`). No email, display name or Role is stored or logged. Handler file `handlers/membership.ts`. Needs IR-003 and IR-005.
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5, 22.7, 22.8, 22.9, 22.10, 22.11, 22.13, 22.14, 22.15_

  - [x] 13.3 Write unit tests for membership
    - An email with `"` makes no Cognito call; two users for one email give `AMBIGUOUS_EMAIL`; a disabled user and a user with no Role_Group give `USER_NOT_ALLOWLISTED`; throttling on the k-th call of a page gives 429 with no items (22.15); the stored membership item has no `email`, `displayName` or `role`.
    - _Requirements: 22.3, 22.7, 22.8, 22.11, 22.15_

  - [x] 13.4 Write property test for repeated member additions
    - **Property 16: Repeated member additions leave exactly one membership item**
    - **Validates: Requirements 22.6, 22.5**

  - [x] 13.5 Write property test for the member list
    - **Property 32: The member list equals a reference model of the Cognito pool**
    - **Validates: Requirements 22.16, 22.10, 22.13, 22.14**

- [x] 14. Study areas
  - [x] 14.1 Implement the `area` handlers
    - `domain/areas.ts`: `checkCreateAreaBoundary` (maps `validateStudyAreaBox` codes to `fieldErrors` at `/boundary` and adds `SELF_INTERSECTING`), `createArea` (steps 1 to 8 of the design: `maxStudyAreaKm2` read per request, canonical bytes, reserved `areaId` and `networkRevisionId`, `putImmutable(networkBoundaryKey)`, `PENDING` item, `Jobs.start('networkPrep', areaId, …)` with `correlationId`, 202; start failure sets `PREPARATION_START_FAILED` and returns 503), `getArea`, `listAreas` (★) and `getFixtureBoundary` (Fixture_Boundary embedded at build time from `fixtures/zona-rio/boundary.geojson`, `AREA_METHOD`, no project read). Handler file `handlers/area.ts`. Needs IR-008 and IR-009.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.12, 1.13, 1.14, 1.15, 13.1, 13.2, 13.3, 17.3, 18.3_

  - [x] 14.2 Write unit tests for study areas
    - A request with `status`, `areaId` or `networkRevisionId` gives 400 (1.7); an S3 failure writes no item and returns 503 (13.2); an item-write failure leaves the boundary object (13.3); the job input carries the request `correlationId` (18.3); `GET /fixture-boundary` without a role gives 403 and reads no project item (1.15); `GET …/areas/{areaId}` of a foreign area gives 404.
    - _Requirements: 1.7, 1.12, 1.14, 1.15, 13.2, 13.3, 18.3_

  - [x] 14.3 Write property test for the Area_Service boundary check
    - **Property 3: The Area_Service boundary check equals the exported checks applied to the fixture-boundary response**
    - **Validates: Requirements 1.16, 1.2, 1.3, 1.13, 1.14**

- [x] 15. Scenarios and versions
  - [x] 15.1 Implement the `version` handlers
    - `domain/versions.ts`: `writeVersion` (head check, `successor`, `putImmutable(scenarioInterventionsKey)` with the GP-8 takeover of an unreferenced object older than 120 s by `If-Match`, the two-item transaction), `createScenario` (`NETWORK_NOT_READY` with the status in the message, `resolveDemand`, empty patch set at `v000001`, one transaction), `createVersion` (parent exists, `NETWORK_REVISION_MISMATCH`, `resolveDemand`, `DEMAND_SWITCH_REQUIRED`, `checkPatchSetReferences` and `validatePatchSet` with the Network_Context from `network-id-index.json` and `roads.geojson`, `createdBy` `USER`), `listScenarios` (★), `getScenario` (★), `listVersions` and `getVersion` (★). Handler file `handlers/version.ts`. Needs IR-005 and the X-07 `roads.geojson` read.
    - _Requirements: 2.11, 3.1, 3.2, 3.3, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 5.1, 5.2, 5.3, 5.5, 11.1, 11.2, 11.3, 11.4, 17.4, 27.18_

  - [x] 15.2 Write unit and handler tests for versions
    - `409 NETWORK_NOT_READY` for each of `PENDING`, `PREPARING`, `VALIDATING` and `FAILED` (2.11); `409 NETWORK_REVISION_MISMATCH` (4.3); a missing parent (4.2); a `validatePatchSet` ERROR persists nothing (4.4); a foreign-network demand revision (4.5); V2 and V3 both with parent `v000001` (4.7); a stale head returns the current head in the message and leaves every item and object unchanged (5.2, 5.3); two scenarios in one area share one `source.osm.xml` and write no network artifact (3.3, 3.4); a fault after the S3 write leaves the object and no item (13.4); the GP-8 takeover and its refusal for a young object.
    - _Requirements: 2.11, 3.3, 3.4, 4.2, 4.3, 4.4, 4.5, 4.7, 5.2, 5.3, 13.4_

  - [x] 15.3 Write property test for version lineage
    - **Property 4: Version numbers are gapless, parents are earlier, and stale writers lose**
    - **Validates: Requirements 4.9, 4.6, 4.7, 5.4, 3.3**

- [x] 16. Zone sets
  - [x] 16.1 Implement the `zone-set` handlers
    - `domain/zone-sets.ts`: `createZoneSet` (steps 1 to 7 of the design: `NETWORK_NOT_READY`, parent under the same area, `validateZones` failures as `fieldErrors`, `ZoneSet` document, `writeTaz`, `ZoneSetManifest` with `gatewayToleranceMeters` 15 and the checksums and sizes, three immutable uploads in order, then the `ZONESET#` pointer with `GSI1` keys under `attribute_not_exists`), `listZoneSets` (`GSI1` newest first) and `getZoneSet` (pointer plus parsed manifest). Handler file `handlers/zone-set.ts`. Needs IR-006 and the GP-4 `GSI1` `Query` amendment.
    - _Requirements: 26.1, 26.2, 26.3, 26.4, 26.5, 26.6, 26.18, 26.19, 26.20, 26.21, 26.22, 26.23, 26.25, 26.26, 26.27, 26.28_

  - [x] 16.2 Write unit and handler tests for zone sets
    - A non-`READY` area gives 409; a parent from another area gives 400 at `/parentZoneSetRevisionId`; a validator failure returns every `fieldErrors` entry; an edit creates a new revision with `parentZoneSetRevisionId` and leaves the parent's objects unchanged (26.23); the pointer stays under 400 KB with `MAX_ZONES` polygons (26.26); a repeated key replays (26.25).
    - _Requirements: 26.4, 26.6, 26.20, 26.23, 26.25, 26.26_

- [x] 17. Demand inputs and demand switch
  - [x] 17.1 Implement the `demand-input` handlers
    - `domain/demand.ts`: `createDemandBuild` (`ZONE_SET_NOT_READY` with one message for absent and foreign IDs, `DemandRequest` built server-side and validated, `putImmutable(demandBuildInputsKey)`, `DBUILD#` item `PENDING` with `synthetic: true` and `dataLabel: SYNTHETIC_DEMAND`, `Jobs.start('demandBuild', …)`, 202; start failure sets `FAILED` / `SERVICE_UNAVAILABLE` and returns 503), `getDemandBuild`, `listDemandRevisions` (`GSI1 ZONESET#<id>#DEMANDS`) and `getDemandRevision` returning `DemandPointerView`. It writes no Scenario, version or interventions object. Handler file `handlers/demand-input.ts`. Needs IR-007 and the GP-4 amendment.
    - _Requirements: 27.1, 27.2, 27.3, 27.4, 27.5, 27.6, 27.7, 27.8, 27.12, 27.13, 27.14, 27.20, 27.21_

  - [x] 17.2 Implement `demandSwitch` in the `version` handlers (GP-6)
    - `DEMAND_REVISION_UNCHANGED`, `resolveDemand`, the parent's `interventions.json` bytes passed through unchanged, the `demandSwitch` record, and the write only through `writeVersion`. Registered in `handlers/version.ts`; the IR-007 route-table amendment moves the route to `version`.
    - _Requirements: 27.15, 27.16, 27.17, 27.19_

  - [x] 17.3 Write unit and handler tests for demand inputs and the switch
    - A body with `projectId`, `networkRevisionId`, `demandRevisionId`, `status` or `synthetic` gives 400 (27.3); a foreign zone set and an absent one return identical 409 bodies apart from `correlationId` (27.4); the stored `DemandRequest` carries the pointer's `networkRevisionId`; a start failure (27.8); a switch to the same revision (27.16) and to a foreign-network revision (27.17); the switched version's `interventionsChecksum` equals its parent's.
    - _Requirements: 27.3, 27.4, 27.5, 27.8, 27.16, 27.17_

  - [x] 17.4 Write property test for recorded demand switches
    - **Property 23: Demand changes happen only through recorded demand switches**
    - **Validates: Requirements 27.19, 27.15, 27.18**

  - [x] 17.5 Write property test for demand revisions on the same network
    - **Property 24: Every scenario version's demand revision names a ready zone set on the same network**
    - **Validates: Requirements 27.23, 3.2**

- [x] 18. Approval merge
  - [x] 18.1 Implement the `approval` handler
    - `domain/approval.ts`: `approveCandidate` with steps 1 to 7 of the design: `ApproveCandidateRequest` only; Proposal_Pointer `PROPOSAL#<proposalId>/META` (missing or foreign gives the single 404); `parseKey` on `resultS3Key`, SHA-256 against `resultChecksum` and `parseContract('PlanningProposal')` (400); missing candidate (404); Scenario and Source_Version with `ConsistentRead`; Source_Version `interventions.json` checksum (500, `SOURCE_CHECKSUM_MISMATCH`); the Merged_Patch_Set through `mergeCandidateOperations`, `parseContract('PatchSet')`, `checkPatchSetReferences` and `validatePatchSet`; `writeVersion` with `parent = Source_Version`, the source `demandRevisionId` and `createdBy` `AI_APPROVED`. Handler file `handlers/approval.ts`. Needs IR-005 and the X-20 amendment.
    - _Requirements: 23.1, 23.2, 23.3, 23.4, 23.5, 23.6, 23.7, 23.8, 23.9, 23.11, 23.12_

  - [x] 18.2 Write unit and handler tests for approval
    - A proposal artifact checksum mismatch (23.3); a tampered Source_Version object gives 500 (23.11); a body with `patchSet`, `operations` or `parentVersionId` gives 400 (23.4); a stale `expectedHeadVersionId` gives `VERSION_CONFLICT` (23.8); a repeated key replays the first response (23.9); the approved version's parent is the Source_Version even after the head moved.
    - _Requirements: 23.3, 23.4, 23.8, 23.9, 23.11_

  - [x] 18.3 Write property test for version authorship and stored operations
    - **Property 5: Only the Approval_Endpoint writes AI_APPROVED, and stored operations equal their source**
    - **Validates: Requirements 23.10, 4.8, 23.6, 23.7**

  - [x] 18.4 Write property test for the stored merge
    - **Property 28: An approved version stores exactly the merge of the candidate onto the Source_Version**
    - **Validates: Requirements 23.13, 23.5, 23.7, 23.12**

  - [x] 18.5 Write property test for re-merge idempotence
    - **Property 29: Re-merging the candidate into an approved version changes nothing**
    - **Validates: Requirements 23.14**

  - [x] 18.6 Write property test for rejected merges
    - **Property 30: A rejected Merged_Patch_Set writes nothing**
    - **Validates: Requirements 23.15, 23.5**

- [x] 19. Artifact access
  - [x] 19.1 Implement the `artifact-access` handler
    - `domain/artifacts.ts`: `ARTIFACT_ROLES`, `resolveArtifactKey` calling only Key_Builder functions, the parent-pointer check per kind (READY StudyArea with the path `networkRevisionId`, Zone_Set_Pointer, Demand_Pointer, Scenario plus version item), `head` (404 when absent), and `{ url, expiresAt, role }` with `presignGet(key, 900)`. The feature-index route is the network route with `role = featureIndex`. URLs are never logged. Handler file `handlers/artifact-access.ts`. Needs IR-005 and the ★ artifact routes (GP-12).
    - Example tests: an unknown role, `..` and a raw key give 400 with no `head` call; a missing object gives 404; a foreign demand revision and zone set give 404 (15.9); `expiresAt` equals now plus 900 s.
    - _Requirements: 7.8, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 18.5, 26.29, 27.22_

  - [x] 19.2 Write property test for artifact keys
    - **Property 12: Artifact keys stay under the named revision of the path project**
    - **Validates: Requirements 15.10, 15.1, 15.4, 15.8**

- [x] 20. Allowlist and Pre_Token_Trigger
  - [x] 20.1 Implement the `allowlist-admin` handlers
    - `domain/allowlist.ts`: `PoolSnapshot` loading (`ListUsers` pages plus `AdminListGroupsForUser`, GP-10), the pure planners `planCreate`, `planChangeRole`, `planDisable`, `planEnable`, `countEnabledAdmins`, and the executor. `ROLE_CONFLICT` with the current `userSub` and `role`, `LAST_ADMIN` with no write, `RATE_LIMITED` on throttling, 404 on an unknown path `userSub`, responses limited to the 25.3 fields, one Audit_Log_Entry per state-changing request with hashed subs and no email. Handler file `handlers/allowlist-admin.ts`. Needs IR-004.
    - Example tests: create with `MessageAction: SUPPRESS` and no password; the half-failed create of 25.9 converges on retry; change role to the current role makes no write (25.12); disable an already disabled user is a no-op 200 (25.15); a non-Admin gets 403 (25.2); a lowercase-normalized email (25.4) and an unknown `role` (25.5).
    - _Requirements: 25.1, 25.2, 25.3, 25.4, 25.5, 25.6, 25.7, 25.8, 25.9, 25.10, 25.11, 25.12, 25.13, 25.14, 25.15, 25.16, 25.18, 25.19, 25.20, 25.21, 25.22_

  - [x] 20.2 Write property test for allowlist commands
    - **Property 18: Allowlist commands keep one Enabled_Admin and one Role_Group per user**
    - **Validates: Requirements 25.17, 25.11, 25.16**

  - [x] 20.3 Implement the `pre-token` handler
    - `domain/pre-token.ts`: `buildPreTokenResponse(groupsToOverride)` and the handler that reads only `event.request.groupConfiguration.groupsToOverride`, sets `groupOverrideDetails: { groupsToOverride: [role] }`, throws `Error('NO_ROLE')` on `null`, takes the same path for every `triggerSource`, and logs `triggerSource`, `role` or `failureCategory` and `durationMs`. Handler file `handlers/pre-token.ts`; the bundle imports no AWS SDK. Needs IR-001.
    - Example tests: with `globalThis.fetch`, `node:http`, `node:https`, `node:net` and `node:dns` replaced by throwing stubs the handler still succeeds (24.5); a static test finds no SDK import and no `process.env` read in the bundle (24.5, 24.6); sign-in and refresh events give equal responses (24.7).
    - _Requirements: 24.1, 24.2, 24.3, 24.4, 24.5, 24.6, 24.7, 24.8_

  - [x] 20.4 Write property test for the Pre_Token_Trigger
    - **Property 17: The Pre_Token_Trigger emits exactly the highest role or fails sign-in**
    - **Validates: Requirements 24.10, 24.2, 24.3, 24.4, 24.7**

- [x] 21. Project deletion
  - [x] 21.1 Implement `domain/deletion-target-selector.ts`
    - `selectDeletionTargets(projectId, s3Keys, items)`: S3 keys under `projects/${projectId}/` with the trailing slash and longer than the prefix; items whose `ownerProjectId` equals the target, excluding `PROJECTDELETION#` and `IDEMP#` partitions, a `PROJECT#` PK mismatch logged as `ANOMALY` and skipped; input order kept, duplicates dropped.
    - _Requirements: 29.11, 29.19, 29.20_

  - [x] 21.2 Write property test for target selection
    - **Property 33: The Deletion_Target_Selector returns exactly the target project's keys**
    - **Validates: Requirements 29.19, 29.11**

  - [x] 21.3 Write property test for selector idempotence
    - **Property 34: The Deletion_Target_Selector is idempotent**
    - **Validates: Requirements 29.20**

  - [x] 21.4 Implement the `project-delete-api` handlers
    - `domain/project-deletion.ts`: `planDeletionRequest` (START, RESTART, STALE_RESTART, IN_PROGRESS, DONE, ACTIVE_RUNS, NOT_FOUND; stale when `now − startedAt > 3 × maxProjectDeletionSeconds`), `deleteProject` with steps 1 to 5 of the design (deletion access variant; active-run check on the Simulations_Table `ProjectItemsIndex` projected `status` with no `GetItem`; the 29.1 transaction setting `deleting` and removing `GSI1PK`, `GSI1SK`; the `FAILED → DELETING` restart; the stale restart conditioned on the stored `startedAt` and `workerAttemptId`, re-reading and returning 202 with no invoke when it loses; `invokeDeletionWorker` with a new ULID `attemptId`; invoke failure sets `FAILED` / `PROJECT_DELETION_FAILED` and returns 503) and `getProjectDeletion` (stored record unchanged, a stale record still `DELETING`). Handler file `handlers/project-delete-api.ts`; no `Idempotency-Key`. Needs IR-019 and the X-18 projection.
    - _Requirements: 4.10, 6.11, 26.24, 29.1, 29.2, 29.3, 29.4, 29.5, 29.6, 29.7, 29.8, 29.9, 29.10, 29.23, 29.24, 29.25_

  - [x] 21.5 Implement the `project-delete-worker` handler
    - `runProjectDeletion`: `STALE_ATTEMPT` exit unless the record is `DELETING` with the event's `attemptId`; the GP-23 deadline; the start-of-attempt active-run re-check (`PROJECT_HAS_ACTIVE_RUNS`); passes 1 to 3 of listing (`ProjectItemsIndex` on both tables, the consistent base `Query` on `PROJECT#p`, `ListObjectsV2` on `projects/p/`), selection, `BatchWriteItem` in groups of 25 with `UnprocessedItems` resubmitted under jittered backoff, `DeleteObjects` in groups of 1,000 with no `VersionId`, the `Project` item last, and the verification listing with index hits confirmed by consistent `GetItem`; `DELETED` with counts and `expiresAt`, or `FAILED` / `PROJECT_DELETION_FAILED` with `retryable: true`, both conditioned on `workerAttemptId`. One log line per pass with the 29.18 fields and no S3 key. Handler file `handlers/project-delete-worker.ts`. Needs IR-019.
    - _Requirements: 29.11, 29.12, 29.13, 29.14, 29.15, 29.16, 29.17, 29.18_

  - [x] 21.6 Write unit tests for project deletion
    - `planDeletionRequest` as a table over every combination of project present, record status, staleness and active runs; one example per non-terminal run status giving `409 PROJECT_HAS_ACTIVE_RUNS` with no write (29.4); `DELETED` returns 200 with no write (29.6); `GET …/deletion` per status (29.8) and on a stale record (29.25); neither item gives 404 (29.9); a member without `project.delete` gets 403 and a non-member 404 (29.3); the invoke failure path; a `STALE_ATTEMPT` event writes nothing; a `deleting` project disappears from the Admin `GET /projects` page.
    - _Requirements: 29.3, 29.4, 29.5, 29.6, 29.8, 29.9, 29.10, 29.25_

  - [x] 21.7 Write property test for the cascade
    - **Property 35: A cascade with faults and restarts removes exactly one project**
    - **Validates: Requirements 29.21, 29.7, 29.11, 29.12, 29.13, 29.15, 29.16, 29.17**

  - [x] 21.8 Write property test for the stale restart
    - **Property 36: A DELETING record restarts only when stale, and concurrent restarts start one worker**
    - **Validates: Requirements 29.5, 29.23, 29.24**

- [x] 22. Orphan_Sweeper and job failure handlers
  - [x] 22.1 Implement the `orphan-sweeper` handler
    - `domain/sweeper.ts`: `classifyObject` with the rules of design "Orphan_Sweeper" (`KEEP_YOUNG` under 24 hours, `KEEP_UNPARSED` logged and never deleted, network keys kept for a `READY` area with the same revision or the `boundaryS3Key`, zone set and version keys kept when their item exists), references resolved with `GetItem` only and memoized per run, page-by-page listing of `projects/` restricted to network, zone set and version kinds, a clean stop before the 300 s timeout with `truncated: true`, and one log line per deletion with key and age. Handler file `handlers/orphan-sweeper.ts`. Needs IR-011.
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 26.30_

  - [x] 22.2 Write property test for the Orphan_Sweeper
    - **Property 26: The Orphan_Sweeper never deletes a referenced object**
    - **Validates: Requirements 14.2, 14.3, 26.30**

  - [x] 22.3 Implement the `network-prep-failure` and `demand-build-failure` handlers
    - `domain/job-failure.ts`: `planJobFailure(kind, error)` with the codes of the Error Handling tables (`PREPARATION_TIMEOUT`, `PREPARATION_TASK_FAILED`, `PREPARATION_START_FAILED`; `DEMAND_BUILD_TIMEOUT`, `SERVICE_UNAVAILABLE`, `INTERNAL_ERROR`), the Catch payload validated with `ID_PATTERNS`, one guarded `UpdateItem` from `JOB_STATUS_GUARDS`, and `outcome: ALREADY_TERMINAL` with success on `ConditionalCheckFailedException`. Handler files `handlers/network-prep-failure.ts` and `handlers/demand-build-failure.ts`. Needs IR-009 and IR-010.
    - Example tests: `States.Timeout`, `States.TaskFailed`, `CannotPullContainerError` and an unknown error name map to their codes; an already `READY` item is untouched; a malformed `projectId` makes no write.
    - _Requirements: 2.7, 2.8, 27.8, 27.11_

  - [x] 22.4 Write property test for job status guards
    - **Property 27: Job status writes never leave a terminal state**
    - **Validates: Requirements 2.1, 2.6, 2.7, 27.8, 27.9, 27.11**

- [x] 23. Cross-route properties, static checks and bundles
  - [x] 23.1 Add the route registry checks and the handler bundles
    - `test/routes.test.ts`: the registered routes equal the design route table with its Permission and `Idem` columns (6.10 to 6.14, 22.1, 25.1); no `PUT`, `PATCH` or `DELETE` under `/scenarios/` or `/zone-sets/`, and no `DELETE` other than the project and member deletes (4.10, 26.24); a walk over every response Contract finds no `x`, `y`, `sumoX`, `sumoY` or `*LocalXY` field (20.4).
    - `scripts/bundle.mjs` (in `services/api/`): one esbuild bundle `dist/<componentId>/index.mjs` per row of the Function map; a test asserts the bundle list equals the Function map.
    - _Requirements: 4.10, 6.10, 6.11, 6.12, 6.13, 6.14, 20.4, 22.1, 25.1, 26.24_

  - [x] 23.2 Write property test for indistinguishable 404s
    - **Property 6: A non-visible resource and a nonexistent resource are indistinguishable**
    - **Validates: Requirements 6.15, 6.7, 6.9, 15.2, 15.9, 23.2, 26.3, 27.21, 29.10**

  - [x] 23.3 Write property test for access decisions
    - **Property 7: Access decisions follow the Permission_Matrix with 404 before 403**
    - **Validates: Requirements 6.16, 6.4, 6.5, 6.8, 6.11, 8.8, 15.3, 26.2, 27.2, 29.3**

  - [x] 23.4 Write property test for idempotent creation
    - **Property 11: Repeated and concurrent creations with one key create exactly one resource**
    - **Validates: Requirements 12.6, 12.3, 12.4, 23.9, 26.25**

  - [x] 23.5 Write property test for the Error_Envelope on invalid requests
    - **Property 13: Invalid requests produce a valid Error_Envelope before any storage call**
    - **Validates: Requirements 16.6, 16.1, 16.5, 18.2, 6.17**

  - [x] 23.6 Write the log-scan test
    - Captures all logger output of the `services/api` suite and of the `simtj_geoprep` suite (one test per language) and fails on a JWT-shaped string, `Authorization`, `X-Amz-Signature`, a test email, a test display name, a `projects/` key from the deletion suite or any request body string fixture.
    - _Requirements: 18.5, 22.11, 25.20, 29.18_

- [x] 24. Checkpoint: route handlers
  - Run `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, `uv run pytest` and `uv run ruff check .`. Ensure all pass, and ask the user if questions arise.

- [x] 25. Integration tests with DynamoDB Local and MinIO
  - [x] 25.1 Add the local emulator harness in `services/api/test/local/`
    - `compose.yaml` with `amazon/dynamodb-local` and `minio/minio` pinned by digest; `tables.ts` creating the Projects_Table and Simulations_Table with the key schema of the design (`PK`/`SK`, `GSI1`, `MemberIndex`, `ProjectItemsIndex` with `status` projected on the Simulations_Table) and a versioned bucket; a self-test that a second conditional `PutObject` returns 412. `vitest.integration.config.ts` runs only `*.integration.test.ts`, reads the endpoints from `AWS_ENDPOINT_URL_DYNAMODB` and `AWS_ENDPOINT_URL_S3`, and fails with a clear message when they are unreachable, never skips.
    - Run with `docker compose -f services/api/test/local/compose.yaml up -d --wait`, `pnpm --filter @simtj/api test:integration`, then `docker compose -f services/api/test/local/compose.yaml down`. When the infrastructure `cdk synth` template is available, a test compares the key schema with it. The CI job is an `infra-agent` request.
    - _Requirements: 5.1, 5.5, 13.1_

  - [x] 25.2 Write the AWS adapter integration tests
    - Against the emulators: `putImmutable` twice gives `KeyExists`; `If-Match` takeover; `TransactWriteItems` cancellation reasons for the head condition and `attribute_not_exists`; `ConsistentRead` `BatchGetItem`; `MemberIndex`, `GSI1` and `ProjectItemsIndex` queries with paging; `deleteCurrent` leaves noncurrent versions in the versioned bucket.
    - _Requirements: 5.1, 5.5, 17.3, 17.4, 17.5, 29.13, 29.14_

  - [x] 25.3 Write the handler integration flows
    - Through the real handlers and AWS adapters against the emulators: Admin creates a project and adds a member; the member creates a study area seeded `READY` from the reference fixture, a scenario and two versions; two scenarios share one `source.osm.xml` (3.4); a stale head leaves items and objects unchanged (5.3); a DynamoDB fault after the S3 write leaves the object and no item (13.4); members A and B see only their projects (8.7); a removed member gets 404 after the clock advances 60 s (6.18, 22.12); a project deletion empties `projects/{projectId}/` and both `ProjectItemsIndex` partitions while another project stays byte-identical.
    - _Requirements: 3.4, 5.3, 6.18, 8.7, 13.4, 22.12, 29.15_

  - [x] 25.4 Write the G2 flow test
    - `POST /projects/{projectId}/areas` with a Zona Río box through the `area` handler; a test `Jobs` adapter runs `uv run prepare-network` with `PROJECT_ID`, `CORRELATION_ID`, `JOB_ID`, `INPUT_KEY`, `SIMTJ_FIXTURE_DIR=fixtures/zona-rio` and the emulator endpoints; poll `GET …/areas/{areaId}` until `READY`; read the manifest through the artifact route's key and recompute every artifact checksum (10.7); create a scenario and reload the area and the scenario, asserting the same `networkRevisionId` on the area, the manifest, the scenario and `v000001`.
    - _Requirements: 1.1, 1.5, 1.6, 2.1, 2.6, 3.1, 10.2, 10.7, 11.1, 18.3_

- [x] 26. Evidence and documentation
  - [x] 26.1 Run the negative checks and record them
    - In a scratch worktree, apply each mutation of design "Negative checks" one at a time, run the named test, confirm it fails, and record mutation, command and failing test in the PR description. Commit nothing from the scratch worktree.
    - _Requirements: 7.6, 4.9, 6.15, 6.16, 17.2, 23.13, 26.34, 29.19, 29.21, 10.12_

  - [x] 26.2 Complete `packages/geospatial/README.md` and `PERFORMANCE.md`
    - README: the public API, the browser-safety rule, the `./testing` and `./fixtures` subpaths, and how consuming specs read the fixture read-only. `PERFORMANCE.md`: the Property 10 duration, the lookup benchmark, the fixture size and counts, and every unmeasured target labelled "hypothesis", including 21.1 and 24.9, which are human-run in dev.
    - _Requirements: 19.6, 21.3_

- [x] 27. Gate G2 checkpoint
  - On a clean clone, run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `uv run pytest`, `uv run ruff check .`, then the emulator suite of task 25 including the G2 flow test. Confirm in the PR that a Zona Río study area was saved and reloaded with the same network revision, list every Request_Register row and contract gap still open, and report what actually ran. Ensure all pass, and ask the user if questions arise.

- [x] 28. Network conversion quality (settings 1.3.0)
  - [x] 28.1 Drivable network, names, bounded extract and continuous roads
    - `settings.py` `settingsVersion` 1.3.0: `--keep-edges.by-vclass passenger,bus`, `--output.street-names true`, service parking aisles and driveways skipped, `clip_ways_to_buffer`, `road_gap_bound_meters` 60. `LEGACY_NETCONVERT_OPTIONS` and the 1.1.0 `FIXTURE_SETTINGS` keep the pinned fixture bytes.
    - `extract.py` `clip_refs` and `is_excluded_service`; `artifacts.py` `extend_to_junctions` used by `build_roads` and `build_feature_index`.
    - _Requirements: 2.12, 10.14_
  - [x] 28.2 Quality gates, margin-island pruning and gate logging
    - `quality.py` (`TOO_MANY_COMPONENTS`, `DEAD_END_SHARE`, `LOW_NAME_COVERAGE`, `SERVICE_EDGE_SHARE`, `EXTENT_EXCEEDED`), `prune.margin_islands`, `ORPHAN_EDGE` scoped to vehicle-permitted or in-study edges, `task.log_gate_failures` and the `reason`, `ids`, `metrics` log fields.
    - Blocker: `ConversionSettings` and `NetworkRevisionManifest` are strict contracts with no field for the thresholds or the measured numbers; they are logged and fixed by `settingsVersion` until a contracts PR adds them.
    - _Requirements: 9.3a, 9.4, 9.10, 9.11_
  - [x] 28.3 Write property tests for clipping, extension and components
    - `clip_refs` (bounded contiguous slice), `extend_to_junctions` (bounded extension, shape untouched), `weak_components` against a brute-force closure; real-netconvert test that drawn components equal graph components.
    - **Validates: Requirements 2.12, 10.14, 9.10**
- [x] 29. Default zone set and default synthetic demand (D-15)
  - [x] 29.1 Add the Default_Zone_Set_Builder to `packages/geospatial`
    - Pure function: Internal_Zone from the box ring, Gateway_Edges from `gatewayCandidateEdges` filtered by `allowsVehicles` and one end outside the box, `IN`, `OUT` direction, box-side grouping with the 150 m gap and the `MAX_ZONES` merge, exterior polygons, stable `zoneId` and Spanish names, then Zone_Validator and Taz_Writer. Blocked on the `contracts-agent` PR of `synthetic-demand` A-15 for `DefaultDemandInputs` and `origin`.
    - _Requirements: 30.3, 30.4, 30.5, 30.6, 30.7_
  - [x] 29.2 Write the property test for the default zone set
    - fast-check over the Requirement 26 criterion 31 generators: validator acceptance, byte-identical rebuild, Gateway_Edge membership and exactly-once grouping.
    - **Validates: Requirements 30.18**
  - [x] 29.3 Build and commit the `zones-default` fixture
    - `fixtures/zona-rio/zones-default/` with `zones.geojson`, `zones.taz.xml`, `manifest.json` and `SHA256SUMS`, plus the regeneration and checksum tests. `synthetic-demand` consumes it read-only.
    - _Requirements: 30.20_
  - [x] 29.4 Implement the Default_Demand_Job in `services/api`
    - Idempotent job: zone set through the Zone_Set_Service write path with `origin` `DEFAULT` and the system actor, `DefaultDemandInputs` upload with `If-None-Match: *`, Demand_Build with `origin` `DEFAULT` through the Demand_Input_Service path, conditional `defaultDemand` status writes, `FAILED` mapping that leaves the study area `READY`, sanitized logs. Logic separated from AWS SDK calls so the properties run against ports.
    - _Requirements: 30.2, 30.8, 30.9, 30.10, 30.11, 30.14, 30.16, 30.17_
  - [x] 29.5 Implement the Default_Demand_Trigger and the retry endpoint
    - Trigger after the Requirement 2 criterion 6 `READY` write with the idempotency key, tolerant of its own failure; `POST /projects/{projectId}/areas/{areaId}/default-demand` with `demand.edit`, 202, 200 and 409 outcomes; `defaultDemand` added to the area get and list responses; `origin` on zone set and demand revision list and get responses. Trigger host (A-40) goes to `infra-agent` through the Request_Register.
    - _Requirements: 30.1, 30.2, 30.12, 30.13, 30.15, 30.16_
  - [x] 29.6 Write the model-based property test for trigger idempotency
    - fast-check against the in-memory DynamoDB and S3 model: duplicate deliveries, retries after failure and criterion 12 requests give at most one default zone set and one default demand revision per key, `READY` status only with both, study area `READY` throughout.
    - **Validates: Requirements 30.19**
  - [x] 29.7 Write the handler and boundary tests
    - Per Caller_Role tests of the retry request, the test that the `READY` write succeeds when the trigger throws, and the fixture-based integration test with the Zona Río fixture and a fake Demand_Builder, labeled as a fake in the test name and file header. No claim of a cloud run.
    - _Requirements: 30.1, 30.11, 30.12, 30.13, 30.21_

## Notes

- Property-test sub-tasks are required, never optional. No sub-task in this plan is optional.
- Each task references specific criteria for traceability; the handler checklist adds the per-criterion example and boundary tests of `testing.md`.
- Tasks 1.1 and 1.2 are shared-file tasks and merge before any task that imports their dependencies.
- The dev-only checks of design "Environment-dependent checks" (Fargate preparation timings, real-token membership removal, pre-token p95, the 29.22 cleanup) are human-run and are not tasks here.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["1.3", "1.4", "1.5"] },
    { "id": 2, "tasks": ["2.1", "6.1"] },
    { "id": 3, "tasks": ["2.2", "2.3", "2.4", "6.2", "6.3"] },
    { "id": 4, "tasks": ["2.5", "2.6", "2.7", "3.1", "6.4", "6.5", "6.6"] },
    { "id": 5, "tasks": ["3.2", "3.3", "6.7", "7.1"] },
    { "id": 6, "tasks": ["4.1", "7.2"] },
    { "id": 7, "tasks": ["4.2", "7.3"] },
    { "id": 8, "tasks": ["4.3", "4.4", "7.4"] },
    { "id": 9, "tasks": ["4.5", "4.6", "4.7", "4.8", "7.5"] },
    { "id": 10, "tasks": ["4.9", "4.10", "7.6", "9.1"] },
    { "id": 11, "tasks": ["7.7", "9.2"] },
    { "id": 12, "tasks": ["9.3"] },
    { "id": 13, "tasks": ["9.4", "9.5", "9.6", "9.7", "9.8"] },
    { "id": 14, "tasks": ["11.1", "11.4"] },
    { "id": 15, "tasks": ["11.2", "11.5"] },
    { "id": 16, "tasks": ["11.3", "11.6", "11.7"] },
    { "id": 17, "tasks": ["11.8"] },
    { "id": 18, "tasks": ["11.9", "11.10"] },
    { "id": 19, "tasks": ["13.1"] },
    { "id": 20, "tasks": ["13.2"] },
    { "id": 21, "tasks": ["13.3", "13.4", "13.5", "14.1"] },
    { "id": 22, "tasks": ["14.2", "14.3", "15.1"] },
    { "id": 23, "tasks": ["15.2", "15.3", "16.1"] },
    { "id": 24, "tasks": ["16.2", "17.1"] },
    { "id": 25, "tasks": ["17.2"] },
    { "id": 26, "tasks": ["17.3", "17.4", "17.5", "18.1"] },
    { "id": 27, "tasks": ["18.2", "18.3", "18.4", "18.5", "18.6", "19.1"] },
    { "id": 28, "tasks": ["19.2", "20.1", "20.3"] },
    { "id": 29, "tasks": ["20.2", "20.4", "21.1"] },
    { "id": 30, "tasks": ["21.2", "21.3", "21.4"] },
    { "id": 31, "tasks": ["21.5"] },
    { "id": 32, "tasks": ["21.6", "21.7", "21.8", "22.1"] },
    { "id": 33, "tasks": ["22.2", "22.3"] },
    { "id": 34, "tasks": ["22.4", "23.1"] },
    { "id": 35, "tasks": ["23.2", "23.3", "23.4", "23.5", "23.6"] },
    { "id": 36, "tasks": ["25.1"] },
    { "id": 37, "tasks": ["25.2", "25.3"] },
    { "id": 38, "tasks": ["25.4"] },
    { "id": 39, "tasks": ["26.1", "26.2"] },
    { "id": 40, "tasks": ["28.1", "28.2", "28.3"] },
    { "id": 41, "tasks": ["29.1"] },
    { "id": 42, "tasks": ["29.2", "29.3", "29.4"] },
    { "id": 43, "tasks": ["29.5", "29.6"] },
    { "id": 44, "tasks": ["29.7"] }
  ]
}
```
