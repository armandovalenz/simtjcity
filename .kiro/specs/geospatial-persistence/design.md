# Design Document: geospatial-persistence

## Overview

`geospatial-persistence` turns the curated Zona Río fixture into study areas with immutable, validated network revisions, stores projects, scenarios and scenario versions with lineage, and serves the D-14 zone set and demand input APIs. It is owned by `geo-agent` and touches only `packages/geospatial/**`, `services/api/**` and `fixtures/**`.

Exit gate G2: a Zona Río study area is saved and reloaded with the same network revision.

The design has four deliverables:

1. **`@simtj/geospatial` (TypeScript, browser-safe).** Projection_Module, Spatial_Lookup over a Feature_Index grid, Geodesic_Area_Function, the Axis_Aligned_Box check and `validateStudyAreaBox`, Zone_Validator, Zone_Edge_Deriver, Taz_Writer and Taz_Parser. All of these are pure. The package imports no DOM, no `node:` module and no AWS SDK, so the `2d-editor` and the Lambda handlers run the same code.
2. **`simtj_geoprep` (Python, `packages/geospatial/prep/`).** The Network_Preparer and Topology_Validator. It runs as the `network-prep` Fargate job on the SUMO image, started by the `SimTJ-<Env>-NetworkPrep` state machine (infrastructure-security IS-4, IR-009).
3. **`@simtj/api` (TypeScript Lambdas, `services/api/`).** Every HTTP route of this spec, the Pre_Token_Trigger, the Orphan_Sweeper and the two job failure handlers `network-prep-failure` and `demand-build-failure`, which close infrastructure gap G-03.
4. **`fixtures/zona-rio/`.** The licensed OSM extract, the Fixture_Boundary, one reference network build and the Zona Río zone set.

### Research findings that shape the design

Content from the sources below was rephrased for compliance with licensing restrictions. Library versions are "pinned at implementation" and recorded in the PR.

| Finding | Source | Design consequence |
|---|---|---|
| In a V2_0 pre token event, the response field `claimsAndScopeOverrideDetails.groupOverrideDetails` replaces the `cognito:groups` claim in both ID and access tokens. An empty or null object suppresses the groups. | [Cognito: pre token generation trigger](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-lambda-pre-token-generation.html) | The Pre_Token_Trigger reads `request.groupConfiguration.groupsToOverride` and returns `groupOverrideDetails: { groupsToOverride: [role] }`. It never returns an empty override, because that would issue a token without a role. It throws instead (24.4). Matches infra IS-7. |
| SUMO's netconvert takes an explicit PROJ string with `--proj`. `--offset.disable-normalization` keeps the network in projected coordinates without a shift. `--output.original-names` writes the OSM IDs as `origId` parameters on edges and junctions. | SUMO netconvert documentation (checked against the pinned SUMO version at implementation) | The projection string alone is enough to convert SUMO x/y to WGS84 (20.1), and the Id_Mapping provenance comes from netconvert's own output (10.4). The preparer asserts `netOffset="0.00,0.00"` and fails with `MANIFEST_INVALID` otherwise. |
| `geographiclib-geodesic` (Karney) computes polygon area on the WGS84 ellipsoid in plain JavaScript with no platform dependency. Turf's `area` uses a sphere. | [GeographicLib JS](https://geographiclib.sourceforge.io/JavaScript/doc/) | The Geodesic_Area_Function wraps `Geodesic.WGS84.Polygon`. The Area_Method is `WGS84_ELLIPSOID_GEODESIC`. |
| `proj4` (JavaScript) and `pyproj` (Python) both implement UTM on WGS84. | proj4js and pyproj documentation | Projection_Module exists in TS (`proj4`) and Python (`pyproj`, `always_xy=True`). A committed parity fixture checks that both agree within 1 mm. |
| S3 supports conditional writes with `If-None-Match: *`. A write to an existing key fails with HTTP 412, and a concurrent conflicting write can fail with 409. | [S3 conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) | Every immutable object is written with `IfNoneMatch: '*'` (5.5). Both 412 and 409 map to "key exists". |
| The HTTP API JWT authorizer passes token claims to Lambda as strings, so an array claim such as `cognito:groups` can arrive as a bracketed string. | API Gateway HTTP API JWT authorizer docs (checked at the first dev deploy) | `parseGroupsClaim` accepts a JSON array, a `[a b]` string or a single name. Any other value yields `null`, which leads to `403 FORBIDDEN` (6.3). |
| The `eclipse-sumo` wheel on PyPI ships the SUMO binaries, netconvert included, for Linux x86_64 and aarch64 and for macOS. | PyPI `eclipse-sumo` | CI runs the Network_Preparer and Topology_Validator tests with real netconvert, pinned to the same SUMO version as the image (G-02). |

### Design decisions that need confirmation

| ID | Decision | Default in this design | Alternative and trade-off |
|---|---|---|---|
| GP-1 | Network_Preparer language (A-02, A-03) | **Python** in `packages/geospatial/prep/` (distribution `simtj-geoprep`, package `simtj_geoprep`) as a sixth uv workspace member. netconvert, `sumolib`, `pyosmium` and `pyproj` are native or Python tools, the SUMO image already runs Python, and `geospatial.md` says to prefer SUMO's own tools for anything SUMO reads. The root `pyproject.toml` change (member, source, `testpaths`, `eclipse-sumo` in the dev group) is a shared-file PR by `infra-agent`. | TypeScript would still have to shell out to netconvert inside the same image, would need a Node runtime there, and would reimplement `net.xml` parsing. |
| GP-2 | When the `networkRevisionId` is chosen | **At study area creation.** The Area_Service reserves `networkRevisionId` and writes `boundary.geojson` to `networkBoundaryKey`, which becomes `StudyArea.boundaryS3Key`. The Network_Preparer reads the ID back from that key with `parseKey`, verifies the boundary bytes and does not rewrite them. `StudyArea.networkRevisionId` stays unset until `READY` (DC-5). | A separate area-level boundary key does not exist in the Key_Builder and would need a new contract key. |
| GP-3 | HTTP status of a code | **Always `ERROR_CODE_TABLE[code].http`.** Two criteria disagree with the table: 2.11 asks for 409 with `VALIDATION_ERROR` (the table says 400) and 4.3 asks for 400 with `NETWORK_REVISION_MISMATCH` (the table says 409). This design returns `409 NETWORK_NOT_READY` for 2.11 and `409 NETWORK_REVISION_MISMATCH` for 4.3. **Both need one-line amendments.** | Per-route overrides would break `retryable`/status coupling, which data-contracts RF-15 enforces. |
| GP-4 | Zone_Set_Pointer and Demand_Pointer keys (A-30) | `SK = ZONESET#<zoneSetRevisionId>` and `SK = DEMAND#<demandRevisionId>` under `PK = PROJECT#<projectId>`, so a request that carries only the revision ID resolves it with `GetItem`. Lists use `GSI1`: `AREA#<areaId>#ZONESETS` and `ZONESET#<zoneSetRevisionId>#DEMANDS`. Needs `Query` on `projects/index/GSI1` for the `zone-set` and `demand-input` roles (IR-006, IR-007 amendment), and `synthetic-demand` must write Demand_Pointers with these keys. | The A-30 sort key `ZONESET#<areaId>#<id>` cannot be read by ID alone, and `POST /demand-builds` carries no `areaId`. |
| GP-5 | Server-generated IDs | `<prefix>-<ULID in lowercase>` (26 characters of `[0-9a-z]`). ULIDs sort by creation time, so sort-key order is `createdAt` order (26.27). | Random suffixes need a separate time-ordered sort key on every list. |
| GP-6 | Function serving `POST …/versions/{versionId}/demand-switch` | **`version`**, not `demand-input`. The switch is a Version_Service write (27.15), and only the `version` role can read and write `scenarioVersion` objects. Logically the route is still part of the Demand_Input_Service. Needs an IR-007 route-table amendment. | Granting `demand-input` the `scenarioVersion` prefix gives two roles write access to immutable version objects. |
| GP-7 | Who writes `BUILDING`, `READY` and builder-reported `FAILED` on a Demand_Build (27.9 to 27.11) | **The Demand_Builder inside the `demand-build` task**, using the guarded updates in "Job status guards". Its task role already holds `dynamodb:UpdateItem` on the Projects_Table (IR-010). Crashes and timeouts are handled by `demand-build-failure` in `services/api`. Both specs belong to `geo-agent`. | A `demand-build-complete` Lambda step after the task keeps every Demand_Build write in TypeScript, but needs a new state, a new function, a result object key in the Key_Builder and an IR-010 change. |
| GP-8 | A stranded `interventions.json` at the next version number | When the transaction fails after the S3 write (13.3), the client retries with the same `Idempotency-Key`. The retry reuses the reserved `versionId` and bytes, and an existing object with an equal checksum counts as "already written". **A different, unreferenced object older than 120 s is taken over with `If-Match: <ETag>`.** Its writer is certainly gone (Lambda timeout ≤ 29 s), and no `ScenarioVersion` item references it. | Reading 5.5 strictly (`VERSION_CONFLICT` whenever the key exists) blocks that scenario until the Orphan_Sweeper runs, up to 48 hours. |
| GP-9 | A duplicate request while the first is still running | `503 SERVICE_UNAVAILABLE` (retryable). `IDEMPOTENCY_CONFLICT` is kept for a different body hash (12.4). | `409 IDEMPOTENCY_CONFLICT` is not retryable, so clients would give up on a request that is about to succeed. |
| GP-10 | Counting Enabled_Admins and listing roles (A-22, infra G-04) | `ListUsers` pages plus `AdminListGroupsForUser` per user. `ListUsersInGroup` is not granted (IR-004 BLOCKED part). The pool holds only Admin-created users, so a full pass is small (hypothesis, measured). The race in R-09 is accepted, because the allowlist role has no DynamoDB lock item. | Amend 14.33 to add `ListUsersInGroup`, which turns the admin count into one call. |
| GP-11 | Role_Group check in the Membership_Service (22.7) | Needs `cognito-idp:AdminListGroupsForUser` on the `membership` role. The infra lint rule `COGNITO_ADMIN_SCOPE` currently reserves that action for `allowlist-admin`. **Request: IR-003 amendment plus a lint exception for this read-only action.** | Drop "not in any Role_Group" from 22.7. Every pool user is in a group anyway, unless an allowlist call half-failed (25.9). |
| GP-12 | Read routes that the criteria need but the route table lacks | Requested: `GET /projects/{projectId}/areas` (17.3), `GET /projects/{projectId}/scenarios` and `GET …/scenarios/{scenarioId}` (6.10, 17.3), `GET …/versions/{versionId}` (6.10), and the four artifact routes in "Route table" (15.1). | Without them, criteria 6.10, 15.1 and 17.3 have no route to test. |
| GP-13 | Geometry predicates and distances | Containment and intersection tests run in degree space, the planar convention of GeoJSON (RFC 7946). Distances shorter than 10 km run in a local tangent plane built from WGS84 radii of curvature at the query latitude. A test checks that this distance agrees with geographiclib `Inverse` within 1 cm, a hypothesis that the test measures. | Geodesic distance to a segment has no closed form and needs iteration in a hot loop. |
| GP-14 | Vehicle-permitted edge (9.2, A-26) | An edge whose lanes allow `passenger` on at least one lane. | "Any motorized Vehicle_Class" would keep truck-only service roads in the strongly connected component check. |
| GP-15 | Failure codes for crashed jobs | Study area: `PREPARATION_TIMEOUT` (2.8), `PREPARATION_TASK_FAILED` and `PREPARATION_START_FAILED`. Demand_Build: `DEMAND_BUILD_TIMEOUT`, `SERVICE_UNAVAILABLE` (task could not start) and `INTERNAL_ERROR`. All of these are in `ERROR_CODES` or match the open `StudyArea.failure.code` pattern. | — |
| GP-16 | Proposal lookup (A-15) | `ai-planning-agent` writes a pointer item `PROJECT#<projectId>` / `PROPOSAL#<proposalId>` with `requestId`, `scenarioId` and `resultS3Key`. `PlanningProposal` carries `sourceScenarioVersionId`, but a version ID is unique only inside its scenario, so `scenarioId` is needed. | Scanning planning requests is forbidden by 17.2. |

## Architecture

### Components and data flow

```mermaid
flowchart LR
  subgraph browser["apps/web (2d-editor, web-shell)"]
    ed["Editor_Module"]
    geoB["@simtj/geospatial<br/>validateStudyAreaBox, lookupFeature,<br/>Zone_Validator (preview)"]
  end
  subgraph api["services/api Lambdas"]
    pipe["Http_Pipeline<br/>caller → size → parse → access → idempotency"]
    proj["project / membership"]
    area["area"]
    ver["version (+ demand-switch)"]
    zs["zone-set"]
    di["demand-input"]
    appr["approval"]
    art["artifact-access"]
    allow["allowlist-admin"]
  end
  pt["pre-token"]
  sweep["orphan-sweeper (daily)"]
  npf["network-prep-failure"]
  dbf["demand-build-failure"]
  subgraph sfn["Step Functions Standard"]
    npsm["NetworkPrep SM"]
    dbsm["DemandBuild SM"]
  end
  prep["network-prep task<br/>simtj_geoprep (Python)"]
  dbt["demand-build task<br/>simtj_demand (synthetic-demand)"]
  ddb[("Projects_Table")]
  s3[("Artifact_Bucket")]
  cog["Cognito user pool"]

  ed --> geoB
  ed -->|JWT| pipe
  pipe --> proj & area & ver & zs & di & appr & art & allow
  area -->|S3 boundary, then item, then StartExecution| npsm
  npsm -->|ecs:runTask.sync| prep
  npsm -->|Catch| npf
  di -->|S3 inputs, then item, then StartExecution| dbsm
  dbsm --> dbt
  dbsm -->|Catch| dbf
  prep --> s3 & ddb
  dbt --> s3 & ddb
  npf & dbf --> ddb
  zs --> s3 & ddb
  ver --> s3 & ddb
  appr --> s3 & ddb
  art -->|presign GetObject| s3
  allow --> cog
  proj --> cog
  cog --> pt
  sweep --> s3 & ddb
  zs -.uses.-> geoB
  area -.uses.-> geoB
```

`services/api` imports `@simtj/geospatial`, `@simtj/contracts` and `@simtj/scenario-engine`. `@simtj/geospatial` imports only `@simtj/contracts` and the pure libraries `proj4`, `geographiclib-geodesic` and `fast-xml-parser`. `simtj_geoprep` imports `simtj_contracts`, `sumolib`, `osmium` (pyosmium), `pyproj`, `shapely` and `boto3`.

### HTTP request pipeline

Every HTTP handler is the same pipeline with a per-route `RouteSpec`. The stage order fixes the error precedence, including "404 before 403" (6.7, 6.8).

```mermaid
sequenceDiagram
  participant GW as API Gateway (JWT authorizer)
  participant P as Http_Pipeline
  participant DB as Projects_Table
  participant H as Route handler
  GW->>P: APIGatewayProxyEventV2
  P->>P: 1 correlationId (header or new UUID)
  P->>P: 2 Caller: sub → 401, resolveRole(groups) → 403 (no reads)
  P->>P: 3 raw body bytes > MAX_REQUEST_BODY_BYTES → 413 (before JSON.parse)
  P->>P: 4 POST: Idempotency-Key format → 400
  P->>P: 5 parseContract(path, query, body) + identity-field scan → 400 / UNSUPPORTED_SCHEMA_VERSION
  P->>DB: 6 BatchGetItem(ConsistentRead) PROJECT#p/META [+ MEMBER#sub if not Admin]
  P->>P: decideAccess → 404 NOT_FOUND | 403 FORBIDDEN | allow
  P->>DB: 7 POST: Idempotency_Record (conditional put) → replay | 409 | 503 | proceed
  P->>H: 8 handler(ctx) with ports (DynamoDB, S3, Cognito, SFN, SSM, clock, ids)
  H-->>P: Result | DomainError
  P->>P: 9 parseContract(response) → 500 INTERNAL_ERROR on failure
  P->>DB: complete Idempotency_Record (status, body)
  P-->>GW: response + X-Correlation-Id
  P->>P: 10 one sanitized JSON log line
```

Non-project routes (`GET /fixture-boundary`, `/admin/users/*`) skip stage 6. The allowlist routes run `authorize({ role, permission: 'admin.users.manage', isProjectMember: false, isRunCreator: false })` instead (25.1, 25.2).

### Network preparation

```mermaid
sequenceDiagram
  participant A as area Lambda
  participant S3 as Artifact_Bucket
  participant DB as Projects_Table
  participant SM as NetworkPrep SM
  participant T as network-prep task (simtj_geoprep)
  participant F as network-prep-failure
  A->>S3: PUT boundary.geojson (If-None-Match *)
  A->>DB: PutItem StudyArea PENDING (attribute_not_exists)
  A->>SM: StartExecution(name = areaId, {projectId, correlationId, jobId: areaId, inputKey: boundaryS3Key})
  SM->>T: ecs:runTask.sync (PROJECT_ID, CORRELATION_ID, JOB_ID, INPUT_KEY)
  T->>DB: PENDING → PREPARING (conditional)
  T->>T: verify source checksum, buffer box, extract OSM, netconvert, edge cap
  T->>DB: PREPARING → VALIDATING (conditional)
  T->>T: Topology_Validator (all gates)
  T->>S3: artifacts (If-None-Match *), manifest last
  T->>DB: VALIDATING → READY + networkRevisionId (conditional)
  Note over T,DB: known failure: status → FAILED {code, reasons}, exit 2
  SM-->>F: Catch States.ALL (crash, timeout, exit ≠ 0)
  F->>DB: non-terminal → FAILED (conditional, no-op if already terminal)
```

### Lifecycles

```mermaid
stateDiagram-v2
  direction LR
  state "StudyArea" as SA {
    [*] --> PENDING: area Lambda
    PENDING --> PREPARING: preparer
    PREPARING --> VALIDATING: preparer
    VALIDATING --> READY: preparer (manifest written)
    PENDING --> FAILED
    PREPARING --> FAILED
    VALIDATING --> FAILED
  }
  state "Demand_Build" as DB {
    [*] --> D_PENDING: demand-input Lambda
    D_PENDING --> BUILDING: Demand_Builder
    D_PENDING --> D_READY: Demand_Builder
    BUILDING --> D_READY: Demand_Builder
    D_PENDING --> D_FAILED: start failure, builder, demand-build-failure
    BUILDING --> D_FAILED: builder, demand-build-failure
  }
```

`READY` and `FAILED` are terminal in both machines. Every transition is a DynamoDB conditional update whose condition names the allowed source states ("Job status guards"), so a late writer can never move a terminal item.

### Ownership of the job failure handlers (infra gap G-03)

`geo-agent` owns both handlers, in `services/api/src/handlers/network-prep-failure.ts` and `demand-build-failure.ts`, built to `services/api/dist/<id>`. This matches the function inventory of `infrastructure-security` (Simulation_Stack, IR-009, IR-010). The `simtj:owner-spec` tag of both should read `geospatial-persistence`, because the Demand_Build item is defined here (A-25). The inventory currently lists "geospatial-persistence / synthetic-demand" for the second one.

Each handler receives the state machine Catch payload `{ projectId, correlationId, jobId, inputKey, error: { Error, Cause } }`. It validates the IDs with `ID_PATTERNS` and makes one guarded `UpdateItem`, so it can only move a non-terminal item to `FAILED`. A `ConditionalCheckFailedException` means the job already recorded its outcome. The handler logs `outcome: ALREADY_TERMINAL` and returns success, so Step Functions still ends the execution in `Failed` and the job alarm fires.

## Components and Interfaces

### Package layout

```
packages/geospatial/                       @simtj/geospatial (TS member template)
├── package.json                           deps: @simtj/contracts, proj4, geographiclib-geodesic, fast-xml-parser
├── PERFORMANCE.md                         measured numbers (21.3, 24.9)
├── README.md                              public API, browser-safety rule, fixture usage
├── fixtures/projection-points.json        Python-written parity points (20.3)
├── src/
│   ├── index.ts                           public barrel
│   ├── errors.ts                          GeoValidationError (code VALIDATION_ERROR)
│   ├── metric.ts                          localFrame(lat), distance helpers (GP-13)
│   ├── projection.ts                      createProjection
│   ├── area.ts                            geodesicAreaKm2, AREA_METHOD
│   ├── box.ts                             isAxisAlignedBox, boxExtent, canonicalBox, canonicalBoxBytes,
│   │                                      isInsideBox, validateStudyAreaBox, ringSelfIntersects
│   ├── feature-index.ts                   FeatureIndex type guard helpers, cellRange
│   ├── spatial-lookup.ts                  lookupFeature, bruteForceLookup (test oracle, exported from ./testing)
│   ├── zones/
│   │   ├── zone-validator.ts              validateZones
│   │   ├── zone-edge-deriver.ts           deriveZoneMemberEdges
│   │   ├── polygon-ops.ts                 pointInPolygon, segmentCrossings, clipToBox, polygonArea
│   │   ├── taz-writer.ts                  writeTaz
│   │   └── taz-parser.ts                  parseTaz
│   ├── fixtures.ts                        ZONA_RIO_FIXTURE_DIR (tests only, node-only subpath)
│   └── testing/                           fast-check arbitraries (subpath "./testing")
├── test/fixture-*.test.ts                 checksum, privacy, size, zone fixture regeneration (19, 28)
└── prep/                                  Python uv member simtj-geoprep
    ├── pyproject.toml                     deps: simtj-contracts, boto3, osmium, pyproj, shapely, sumolib
    └── src/simtj_geoprep/
        ├── task.py                        Fargate entrypoint (env → prepare_network)
        ├── cli.py                         `simtj-geoprep build-fixture <outdir>` (local, no AWS)
        ├── settings.py                    ConversionSettings defaults (versioned)
        ├── projection.py                  Projection (pyproj)
        ├── boundary.py                    buffer_box, verify_boundary
        ├── extract.py                     extract_osm (pyosmium, complete ways, no metadata)
        ├── netconvert.py                  build_command, run_netconvert, netconvert_version
        ├── net_model.py                   NetModel (parsed from sumolib, pure dataclasses)
        ├── topology.py                    run_gates (Topology_Validator)
        ├── artifacts.py                   build_roads, build_id_mapping, build_network_id_index,
        │                                  build_feature_index, build_manifest
        ├── status.py                      guarded StudyArea updates
        ├── store.py                       S3/DynamoDB/SSM ports and boto3 adapters
        ├── logging.py                     sanitized JSON logger
        └── test_*.py

services/api/                              @simtj/api
├── package.json                           build: tsc + scripts/bundle.mjs (esbuild, one bundle per handler)
├── scripts/bundle.mjs                     dist/<componentId>/index.mjs for each handler
└── src/
    ├── handlers/                          one file per ComponentId (see Function map)
    ├── http/                              pipeline.ts, route-spec.ts, caller.ts, body.ts, cursor.ts,
    │                                      identity-fields.ts, errors.ts, response.ts, correlation.ts
    ├── access/                            decide-access.ts, project-access.ts
    ├── idempotency/                       gate.ts (pure), store.ts
    ├── domain/                            projects.ts, membership.ts, areas.ts, versions.ts, zone-sets.ts,
    │                                      demand.ts, approval.ts, allowlist.ts, artifacts.ts, sweeper.ts,
    │                                      job-failure.ts, pre-token.ts
    ├── store/                             items.ts (key builders and item ↔ document), queries.ts
    ├── ports/                             interfaces: Db, Blob, Cognito, Jobs, Params, Clock, Ids, Logger
    ├── adapters/aws/                      AWS SDK v3 implementations
    ├── adapters/memory/                   in-memory implementations with DynamoDB and S3 conditional semantics
    └── log/logger.ts                      allowlisted-field JSON logger
```

`packages/geospatial/src/**` (tests excluded) may import only `@simtj/contracts` and the three libraries above. A test walks the import graph and fails on `node:*`, `fs`, `process`, `window`, `document`, `@aws-sdk/*` or `fetch` (1.13). Every library is added to the pnpm catalog through the shared-file PR of `infra-agent`, together with `esbuild`, `ulid`, `@aws-sdk/client-{dynamodb,s3,sfn,ssm,cognito-identity-provider}`, `@aws-sdk/lib-dynamodb` and `@aws-sdk/s3-request-presigner`.

### `@simtj/geospatial` public API

```ts
// errors.ts
export class GeoValidationError extends Error { readonly code = 'VALIDATION_ERROR'; readonly path: string; }

// projection.ts (Requirement 20)
export interface Projection {
  readonly projection: string;                           // the manifest string, unchanged
  toLocal(p: readonly [lon: number, lat: number]): [x: number, y: number];
  toWgs84(p: readonly [x: number, y: number]): [lon: number, lat: number];
}
/** Throws GeoValidationError for an empty or unparsable string. No default exists (20.1). */
export function createProjection(projection: string): Projection;
// toLocal/toWgs84 throw GeoValidationError on any non-finite input coordinate (20.5).

// area.ts (Requirement 1.3, 1.13)
export const AREA_METHOD = 'WGS84_ELLIPSOID_GEODESIC' as const;
/** |outer| − Σ|holes| in km², via geographiclib Geodesic.WGS84.Polygon. Throws GeoValidationError on bad rings. */
export function geodesicAreaKm2(polygon: Polygon): number;

// box.ts (Requirement 1)
export interface BoxExtent { west: number; south: number; east: number; north: number }
export function isAxisAlignedBox(polygon: unknown): boolean;            // exactly the glossary definition
export function boxExtent(box: AxisAlignedBox): BoxExtent;
export function canonicalBox(box: AxisAlignedBox): AxisAlignedBox;      // CCW from SW: [[w,s],[e,s],[e,n],[w,n],[w,s]]
export function canonicalBoxBytes(box: AxisAlignedBox): Uint8Array;     // UTF-8 canonicalJson(canonicalBox) + "\n"
export function isInsideBox(polygon: Polygon, box: BoxExtent): boolean; // every position inside or on
export function ringSelfIntersects(ring: readonly Position[]): boolean; // non-adjacent segments touch or cross
export type BoxCode = 'AREA_TOO_LARGE' | 'NOT_A_BOX' | 'OUTSIDE_FIXTURE_BOUNDARY';
export function validateStudyAreaBox(boundary: unknown, fixtureBoundary: AxisAlignedBox, maxStudyAreaKm2: number):
  { valid: boolean; areaKm2: number | null; codes: BoxCode[] };         // codes sorted, valid ⇔ codes empty
```

`validateStudyAreaBox` is the Box_Validator of `2d-editor` and has the signature that spec defines. The editor imports it from `@simtj/geospatial` instead of writing its own copy (cross-spec gap X-08). The function:

- reports `NOT_A_BOX` when `isAxisAlignedBox` is false
- reports `OUTSIDE_FIXTURE_BOUNDARY` when any position of a well-formed ring lies outside `boxExtent(fixtureBoundary)`, with boundary points counting as inside
- computes `areaKm2` whenever the outer ring is closed, has at least 4 positions and is finite, otherwise `null`
- reports `AREA_TOO_LARGE` when `areaKm2 > maxStudyAreaKm2`

The cap comparison is strict `>`, so a box exactly at the cap is accepted (1.3). All three codes are independent, so one boundary can carry several.

```ts
// spatial-lookup.ts (Requirement 7)
export const DEFAULT_TOLERANCE_METERS = 15, MIN_TOLERANCE_METERS = 1, MAX_TOLERANCE_METERS = 50;
export type LookupMatch =
  | { kind: 'junction'; junctionId: string; networkRevisionId: string; geometry: { type: 'Point'; coordinates: Position }; distanceMeters: number }
  | { kind: 'edge'; edgeId: string; networkRevisionId: string; geometry: { type: 'LineString'; coordinates: Position[] }; distanceMeters: number };
export type LookupResult = { ok: true; match: LookupMatch | null } | { ok: false; code: 'VALIDATION_ERROR'; path: '/point' | '/toleranceMeters' };
export function lookupFeature(index: FeatureIndex, point: readonly [number, number], toleranceMeters?: number): LookupResult;
```

Algorithm (7.1, 7.5):

1. Reject a tolerance outside [1, 50] and any non-finite point or a point outside `index.bboxWgs84`.
2. Build `localFrame(point[1])`, which gives metres per degree of longitude and latitude from the WGS84 radii of curvature. Convert the tolerance circle to a degree bbox.
3. `cellRange(index.grid, circleBbox)` gives the column and row ranges, clamped to the grid.
4. Collect candidate junction and edge indices from those cells, without duplicates.
5. Return the junction with the smallest distance ≤ tolerance. Otherwise return the edge whose nearest segment has the smallest distance ≤ tolerance. Otherwise return `null`. Ties go to the lexicographically smaller ID.

No DynamoDB or network call exists, because the function receives the index as an argument.

Correctness argument: if a feature has a point q within the tolerance, then q lies in the circle bbox, because both use the same frame. The cell containing q is therefore in the range. The index builder lists every edge in every cell that its segment bounding boxes overlap, which is a superset of the cells the segments pass through. So every feature within the tolerance is a candidate. `bruteForceLookup` runs the same step 5 over all features, and Property 8 compares the two.

```ts
// zones/zone-validator.ts (Requirement 26)
export type ZoneFailureCode = 'INVALID_POLYGON' | 'SELF_INTERSECTING' | 'OUTSIDE_SERVICE_REGION'
  | 'INTERNAL_ZONE_OUTSIDE_STUDY_AREA' | 'SURROUNDING_ZONE_INSIDE_STUDY_AREA' | 'GATEWAY_EDGE_UNKNOWN'
  | 'GATEWAY_EDGE_NOT_ON_BOUNDARY' | 'DUPLICATE_ZONE_ID' | 'DUPLICATE_ZONE_NAME' | 'TOO_MANY_ZONES' | 'ZONE_HAS_NO_EDGES';
export interface ZoneFailure { path: string; code: ZoneFailureCode; edgeId?: string }  // path /zones/features/{i} or /zones/features
export interface ValidatedZone { zoneId: string; name: string; kind: 'INTERNAL' | 'SURROUNDING'; geometry: Polygon;
  gatewayEdgeIds: string[]; sourceEdgeIds: string[]; sinkEdgeIds: string[] }
export interface ZoneValidatorInput { zones: unknown; studyArea: AxisAlignedBox; networkIdIndex: NetworkIdIndex;
  featureIndex: FeatureIndex; gatewayToleranceMeters?: number /* default 15 (A-28) */ }
export function validateZones(i: ZoneValidatorInput):
  { ok: true; zones: ValidatedZone[] } | { ok: false; failures: ZoneFailure[] };
```

Checks run per Zone in criterion order (7 to 16). Every failure of every Zone is collected (26.17) and sorted by `path`, then `code`, then `edgeId`. When a Zone's geometry is not a valid Polygon (`INVALID_POLYGON`), the geometric checks for that Zone are skipped, because they would be meaningless, but its ID and name checks still run. Specific rules:

- `INVALID_POLYGON`: not `{ type: 'Polygon' }`, a ring with fewer than 4 positions, an unclosed ring, a non-finite position, or more than `MAX_POLYGON_VERTICES` positions.
- `SELF_INTERSECTING`: `ringSelfIntersects` on any ring. The test sorts segments by x-extent and sweeps, so it runs in O(n log n + k).
- `OUTSIDE_SERVICE_REGION`: any position outside `SERVICE_REGION_BBOX_WGS84`.
- `INTERNAL_ZONE_OUTSIDE_STUDY_AREA`: `isInsideBox` is false. The box is convex, so checking the vertices is exact.
- `SURROUNDING_ZONE_INSIDE_STUDY_AREA`: the interiors intersect. The test clips the outer ring to the box (Sutherland–Hodgman, exact for a convex clip window), subtracts the clipped holes and compares the area with `AREA_EPSILON_DEG2 = 1e-12` (about 0.01 m²). Touching along an edge has zero area and passes.
- `GATEWAY_EDGE_UNKNOWN`: an ID that is not in `networkIdIndex.edgeIds`. It is reported once per ID, with `edgeId`.
- `GATEWAY_EDGE_NOT_ON_BOUNDARY`: the minimum distance between the edge's Feature_Index polyline and the four box sides is greater than the tolerance. The distance is computed in the local frame at the box centre latitude.
- `DUPLICATE_ZONE_ID` / `DUPLICATE_ZONE_NAME`: reported on the second and every later occurrence. Names are compared after `normalize('NFC')` and `toLocaleLowerCase('und')` followed by a second NFC pass, which is the Unicode default case folding that JavaScript offers.
- `TOO_MANY_ZONES`: more than `MAX_ZONES` features, reported at `/zones/features`. When this fires, the per-Zone checks run only on the first `MAX_ZONES` features, which bounds the cost.
- `ZONE_HAS_NO_EDGES`: an Internal_Zone whose `deriveZoneMemberEdges` result is empty, or a Surrounding_Zone with no `gatewayEdgeIds`.

On success, Internal_Zones get `sourceEdgeIds = sinkEdgeIds = deriveZoneMemberEdges(...)`, and Surrounding_Zones get both set to their sorted, deduplicated `gatewayEdgeIds` (26.18). The `Zone` Contract caps each list at `MAX_EDGES_PER_ZONE`. A Zone whose derived list is longer cannot be stored, so the Zone_Validator reports it as `INVALID_POLYGON` with the message "zone covers more than MAX_EDGES_PER_ZONE edges". Reusing that code is a stopgap. X-01 requests a dedicated field code.

```ts
// zones/zone-edge-deriver.ts (Requirement 26.18, 26.31, A-26)
/** Sorted edgeIds of vehicle-permitted edges whose whole polyline lies inside or on the polygon. */
export function deriveZoneMemberEdges(polygon: Polygon, index: FeatureIndex): string[];
```

Candidates come from the grid cells that overlap the polygon bbox, followed by a bbox prefilter. An edge is a member exactly when:

1. every vertex is inside or on the polygon, using the winding number with an on-boundary test
2. no segment properly crosses a polygon edge
3. each segment, split at every touching point, has every piece midpoint inside or on the polygon

Rule 3 catches a segment that leaves through a reflex vertex without a proper crossing. Overlapping zones are not rejected, so one edge can belong to two zones (A-26).

```ts
// zones/taz-writer.ts and taz-parser.ts (Requirement 26.19, 26.34)
export function writeTaz(zones: readonly ValidatedZone[]): string;
export function parseTaz(xml: string): Map<string, { sourceEdgeIds: string[]; sinkEdgeIds: string[] }>;
```

Output format, fixed byte for byte: `<?xml version="1.0" encoding="UTF-8"?>\n<additional>\n`. Then, for each Zone sorted by `zoneId` in code-unit order, `    <taz id="…">\n`, one `        <tazSource id="…" weight="1"/>\n` per sorted source edge, then one `        <tazSink id="…" weight="1"/>\n` per sorted sink edge, and `    </taz>\n`. The file ends with `</additional>\n`. There is no shape attribute, comment, timestamp, host name or path.

Attribute values escape `&`, `<`, `>`, `"` and `'`, because `SumoId` allows all printable ASCII except `/`. `parseTaz` uses `fast-xml-parser` with entity decoding on and DOCTYPE processing off. It rejects any element other than `additional`, `taz`, `tazSource` and `tazSink`, and rejects a duplicate `taz` ID.

### `simtj_geoprep` (Network_Preparer, Python)

```python
# task.py: container entrypoint `prepare-network` calls main()
def main() -> int: ...   # reads PROJECT_ID, CORRELATION_ID, JOB_ID (areaId), INPUT_KEY; returns exit code
def prepare_network(job: PrepJob, ports: PrepPorts, settings: ConversionSettings, clock: Clock) -> PrepOutcome: ...

# settings.py: recorded verbatim in conversion-settings.json (10.1)
@dataclass(frozen=True)
class ConversionSettings:
    settings_version: str = "1.0.0"
    projection: str = "+proj=utm +zone=11 +datum=WGS84 +units=m +no_defs"   # EPSG:32611 (20.2, A-10)
    buffer_meters: int = 300                                                 # (2.2, A-10)
    highway_types: tuple[str, ...] = ("motorway", "trunk", "primary", "secondary", "tertiary",
        "unclassified", "residential", "motorway_link", "trunk_link", "primary_link",
        "secondary_link", "tertiary_link", "living_street", "service")
    include_transit: bool = True
    max_unreachable_edge_share: float = 0.0                                   # (9.3)
    netconvert_options: tuple[tuple[str, str], ...] = (...)                   # full list, see below

# topology.py (Requirement 9): pure over NetModel
@dataclass(frozen=True)
class GateFailure: reason: Literal["UNREACHABLE_REGION", "ORPHAN_EDGE", "LANE_DISCONTINUITY", "SIGNAL_UNRESOLVED"]; ids: tuple[str, ...]; count: int
def run_gates(net: NetModel, settings: ConversionSettings) -> list[GateFailure]: ...  # every gate, every time (9.8)

# projection.py (Requirement 20)
class Projection:
    def __init__(self, projection: str) -> None: ...      # required, no default
    def to_local(self, lon: float, lat: float) -> tuple[float, float]: ...
    def to_wgs84(self, x: float, y: float) -> tuple[float, float]: ...   # GeoValidationError on non-finite
```

`netconvert` options (fixed list, recorded in Conversion_Settings and `Network_Manifest.extractionOptions`):

- `--osm-files <source.osm.xml>`
- `--proj "<projection>"`
- `--offset.disable-normalization true`
- `--output.original-names true`
- `--geometry.remove true`
- `--ramps.guess true`
- `--junctions.join true`
- `--tls.guess-signals true`
- `--tls.join true`
- `--ptstop-output <stops.xml>` and `--ptline-output <lines.xml>` when `include_transit`
- `--output-file network.net.xml`

The list is checked against the pinned SUMO version at implementation. `netconvert_version` comes from `netconvert --version` and is never assumed.

`prepare_network` steps. Each step's duration is logged as `step` / `durationMs` (21.1).

1. `GetItem` the StudyArea. It must be `PENDING`, and `boundaryS3Key` must equal `INPUT_KEY`. Then the guarded update `PENDING → PREPARING` (2.1). A failed condition exits 0 with `outcome: NOT_PENDING`, because a duplicate execution is impossible (execution name = `areaId`), so this only happens on a manual re-drive.
2. Read the limits `maxNetworkEdges` and `maxPreparationSeconds`. Set an in-process deadline of `maxPreparationSeconds − 30 s`. When the deadline passes, the job stops at the next step boundary with `PREPARATION_TIMEOUT` (2.8). The state machine `TimeoutSeconds` is the hard backstop, handled by `network-prep-failure`.
3. Verify the image copy of the fixture against its `SHA256SUMS`. A missing file gives `SOURCE_UNAVAILABLE` and a mismatch gives `SOURCE_CHECKSUM_MISMATCH` (2.10).
4. `buffer_box(box, buffer_meters)` moves each side outward by `buffer_meters` with `pyproj.Geod.fwd` from the side's midpoint. The result is the Buffered_Boundary, which is still a box (2.2).
5. `extract_osm` uses the complete-ways strategy. It keeps every way with a node inside the Buffered_Boundary and all of that way's nodes, plus route relations of kept ways when `include_transit` is set. It writes deterministic OSM XML with no `user`, `uid`, `changeset`, `timestamp` or `version` attributes (2.3).
6. `run_netconvert`. A non-zero exit gives `NETCONVERT_FAILED` with the last 20 lines of stderr in the log, never in the item. Non-internal edges are counted, and more than `maxNetworkEdges` gives `NETWORK_TOO_LARGE` with `reasons[0].count` = the measured count (2.9).
7. Guarded update `PREPARING → VALIDATING`. Parse `NetModel` with `sumolib`, then call `run_gates` (9.1 to 9.8). Any failure gives `TOPOLOGY_INVALID` with one reason per failed gate (9.7).
8. Build the artifacts:
   - `roads.geojson`: edge LineStrings with `id = edgeId` and `inStudyArea` = the polyline intersects the Sub_Portion box (2.5, 10.6), plus junction Points and transit stop Points; see Data Models
   - `id-mapping.json`, `network-id-index.json`, `feature-index.json`, `conversion-settings.json`
   - the manifest
   The Network_Id_Index and the manifest are validated with `parse_contract`, and a failure gives `MANIFEST_INVALID` (10.8).
9. Write the objects with `IfNoneMatch='*'`, the manifest last (10.2). `boundary.geojson` already exists (GP-2), so its bytes are compared and not rewritten. An existing object with a different checksum gives `MANIFEST_INVALID`.
10. Guarded update `VALIDATING → READY` with `networkRevisionId` (2.6).

Any `PrepFailure(code, reasons)` raised in steps 2 to 10 results in the guarded update `{PENDING, PREPARING, VALIDATING} → FAILED` with `REMOVE networkRevisionId` (2.7), and the process exits with code 2. Unexpected exceptions get code `PREPARATION_TASK_FAILED` and the same treatment. Every log line carries `correlationId` (18.3).

`cli.py build-fixture` runs steps 3 to 8 against a local directory, with no AWS calls and with the fixed fixture IDs, to produce `fixtures/zona-rio/reference/` (19.5).

### `services/api` Lambdas

**Ports.** Domain code depends only on these interfaces. The AWS adapters translate them to SDK v3 commands, and the memory adapters implement the same conditional semantics for tests.

```ts
export interface Db {
  get(key: Key, opts?: { consistent?: boolean }): Promise<Item | null>;
  batchGet(keys: Key[], opts: { consistent: true }): Promise<(Item | null)[]>;
  query(q: { index?: 'GSI1' | 'MemberIndex'; pk: string; skBeginsWith?: string; forward: boolean; limit: number; startKey?: Key }): Promise<{ items: Item[]; lastKey?: Key }>;
  put(item: Item, cond?: Condition): Promise<void>;            // throws ConditionFailed
  update(key: Key, update: UpdateSpec, cond?: Condition): Promise<Item>;
  delete(key: Key): Promise<void>;
  transact(ops: TransactOp[]): Promise<void>;                  // throws TransactionCanceled{ reasons[] }
}
export interface Blob {
  putImmutable(key: string, bytes: Uint8Array, contentType: string, opts?: { ifMatch?: string }): Promise<{ etag: string }>;  // throws KeyExists
  get(key: string): Promise<{ bytes: Uint8Array; etag: string; lastModified: Date } | null>;
  head(key: string): Promise<{ etag: string; bytes: number; lastModified: Date } | null>;
  list(prefix: string, startAfter?: string): Promise<{ objects: { key: string; lastModified: Date }[]; next?: string }>;
  delete(key: string): Promise<void>;
  presignGet(key: string, expiresInSeconds: 900): Promise<string>;
}
export interface Jobs { start(machine: 'networkPrep' | 'demandBuild', name: string, input: JobInput): Promise<void> }  // throws JobStartFailed
export interface Params { getNumber(name: LimitName): Promise<number> }   // no cache: read per request (1.3, 1.14)
export interface CognitoPort { listUsers(filter?: CognitoFilter, token?: string): Promise<CognitoPage>; adminListGroupsForUser(username: string): Promise<string[]>; /* + admin writes */ }
export interface Clock { now(): Date } export interface Ids { next(prefix: IdPrefix): string }   // ULID-based (GP-5)
```

`Db` exposes no scan. `services/api/test/no-scan.test.ts` fails on any import of `ScanCommand` or `paginateScan` anywhere under `services/api/src` (17.2).

**Function map.** Each row is one bundle `dist/<componentId>/index.mjs`, matching the infra function inventory and route table.

| ComponentId | Handlers | Routes or trigger |
|---|---|---|
| `project` | `createProject`, `listProjects`, `getProject` | `POST /projects`, `GET /projects`, `GET /projects/{projectId}` |
| `membership` | `listMembers`, `getMember`, `putMember`, `addMember`, `deleteMember` | `GET/POST /projects/{projectId}/members`, `GET/PUT/DELETE …/members/{userSub}` |
| `area` | `getFixtureBoundary`, `createArea`, `getArea`, `listAreas` (GP-12) | `GET /fixture-boundary`, `POST/GET /projects/{projectId}/areas[/{areaId}]` |
| `version` | `createScenario`, `listScenarios`, `getScenario`, `createVersion`, `listVersions`, `getVersion`, `demandSwitch` (GP-6) | `/projects/{projectId}/scenarios/**` |
| `zone-set` | `createZoneSet`, `listZoneSets`, `getZoneSet` | `…/areas/{areaId}/zone-sets[/{zoneSetRevisionId}]` |
| `demand-input` | `createDemandBuild`, `getDemandBuild`, `listDemandRevisions`, `getDemandRevision` | `/projects/{projectId}/demand-builds/**`, `/projects/{projectId}/demand-revisions/**` |
| `approval` | `approveCandidate` | `POST …/ai/proposals/{proposalId}/candidates/{candidateId}/approve` |
| `artifact-access` | `getArtifactUrl` | feature-index route and the artifact routes |
| `allowlist-admin` | `listUsers`, `createUser`, `changeRole`, `disableUser`, `enableUser` | `/admin/users/**` |
| `pre-token` | `preTokenGeneration` | Cognito V2_0 |
| `orphan-sweeper` | `sweep` | EventBridge `rate(1 day)` |
| `network-prep-failure`, `demand-build-failure` | `onJobFailure` | NetworkPrep and DemandBuild Catch |

### Route table

`Perm` is the Permission passed to `decideAccess` (6.10 to 6.14). `Idem` marks routes that require `Idempotency-Key` (every `POST`, 12.1). Routes marked ★ are requested from `infra-agent` (GP-12).

| Route | Perm | Idem | Request contract | Success |
|---|---|---|---|---|
| `POST /projects` | `project.create` | ✓ | `CreateProjectRequest` | 201 `Project` |
| `GET /projects?limit&cursor` | `project.view` (role only) | | query | 200 `{ items: Project[], nextCursor }` |
| `GET /projects/{projectId}` | `project.view` | | path | 200 `Project` |
| `GET /projects/{projectId}/members?limit&cursor` | `project.members.manage` | | query | 200 `{ items: ProjectMembership[], nextCursor }` |
| `GET /projects/{projectId}/members/{userSub}` | `project.members.manage` | | path | 200 `ProjectMembership` |
| `PUT /projects/{projectId}/members/{userSub}` | `project.members.manage` | | none | 201 / 200 `ProjectMembership` |
| `POST /projects/{projectId}/members` | `project.members.manage` | ✓ | `CreateMembershipRequest` (X-03) | 201 / 200 `ProjectMembership` |
| `DELETE /projects/{projectId}/members/{userSub}` | `project.members.manage` | | path | 204 |
| `GET /fixture-boundary` | role resolves (1.14, 1.15) | | none | 200 `FixtureBoundaryResponse` (X-03) |
| `POST /projects/{projectId}/areas` | `studyArea.prepare` | ✓ | `CreateStudyAreaRequest` (X-03) | 202 `StudyArea` |
| `GET /projects/{projectId}/areas` ★ | `project.view` | | query | 200 `{ items: StudyArea[], nextCursor }` |
| `GET /projects/{projectId}/areas/{areaId}` | `project.view` | | path | 200 `StudyArea` |
| `GET …/areas/{areaId}/revisions/{networkRevisionId}/feature-index` | `project.view` | | path | 200 `PresignedArtifact` |
| `GET …/areas/{areaId}/revisions/{networkRevisionId}/artifacts/{role}` ★ | `project.view` | | path | 200 `PresignedArtifact` |
| `POST /projects/{projectId}/areas/{areaId}/zone-sets` | `zones.manage` | ✓ | `CreateZoneSetRequest` | 201 `ZoneSetPointer` |
| `GET …/areas/{areaId}/zone-sets?limit&cursor` | `project.view` | | query | 200 `{ items: ZoneSetPointer[], nextCursor }` |
| `GET …/areas/{areaId}/zone-sets/{zoneSetRevisionId}` | `project.view` | | path | 200 `{ pointer, manifest }` |
| `GET …/zone-sets/{zoneSetRevisionId}/artifacts/{role}` ★ | `project.view` | | path | 200 `PresignedArtifact` |
| `POST /projects/{projectId}/demand-builds` | `demand.edit` | ✓ | `CreateDemandBuildRequest` | 202 `DemandBuild` |
| `GET /projects/{projectId}/demand-builds/{demandBuildId}` | `project.view` | | path | 200 `DemandBuild` |
| `GET /projects/{projectId}/demand-revisions?zoneSetRevisionId&limit&cursor` | `project.view` | | query | 200 `{ items: DemandPointerView[], nextCursor }` |
| `GET /projects/{projectId}/demand-revisions/{demandRevisionId}` | `project.view` | | path | 200 `DemandPointerView` (X-03) |
| `GET /projects/{projectId}/demand-revisions/{demandRevisionId}/artifacts/{role}` ★ | `project.view` | | path | 200 `PresignedArtifact` |
| `POST /projects/{projectId}/scenarios` | `scenarioVersion.save` (A-12) | ✓ | `CreateScenarioRequest` (X-03) | 201 `{ scenario, version }` |
| `GET /projects/{projectId}/scenarios` ★, `GET …/scenarios/{scenarioId}` ★ | `project.view` | | query / path | 200 |
| `POST /projects/{projectId}/scenarios/{scenarioId}/versions` | `scenarioVersion.save` | ✓ | `CreateScenarioVersionRequest` | 201 `ScenarioVersion` |
| `GET /projects/{projectId}/scenarios/{scenarioId}/versions?limit&cursor` | `project.view` | | query | 200 `{ items: ScenarioVersion[], nextCursor }` |
| `GET …/versions/{versionId}` ★ | `project.view` | | path | 200 `ScenarioVersion` |
| `GET …/versions/{versionId}/artifacts/{role}` ★ | `project.view` | | path | 200 `PresignedArtifact` |
| `POST …/versions/{versionId}/demand-switch` | `demand.edit` (A-27) | ✓ | `DemandSwitchRequest` | 201 `ScenarioVersion` |
| `POST …/ai/proposals/{proposalId}/candidates/{candidateId}/approve` | `proposal.approve` | ✓ | `ApproveCandidateRequest` (X-03) | 201 `ScenarioVersion` |
| `GET /admin/users?limit&cursor` | `admin.users.manage` | | query | 200 `{ items: AllowlistUser[], nextCursor }` |
| `POST /admin/users` | `admin.users.manage` | ✓ | `CreateAllowlistUserRequest` | 201 / 200 `AllowlistUser` |
| `PUT /admin/users/{userSub}/role` | `admin.users.manage` | | `ChangeRoleRequest` | 200 `AllowlistUser` |
| `POST /admin/users/{userSub}/disable`, `…/enable` | `admin.users.manage` | ✓ | none | 200 `AllowlistUser` |

No route updates or deletes a `ScenarioVersion`, `interventions.json`, Zone_Set_Pointer or zone set object (4.10, 26.24). A test enumerates the route table and fails on any `PUT`, `PATCH` or `DELETE` under `/scenarios/` or `/zone-sets/`.

### Http_Pipeline (`http/pipeline.ts`)

```ts
export interface RouteSpec<B, Q, P> {
  readonly routeKey: string;                         // 'POST /projects/{projectId}/areas'
  readonly permission: Permission | 'ROLE_ONLY';
  readonly projectScoped: boolean;
  readonly idempotent: boolean;                      // POST routes
  readonly body?: ContractName; readonly query?: ContractName; readonly path: PathParamSpec<P>;
  readonly response: ContractName | ResponseSpec;    // validated before return (16.2)
  readonly allowRoleField?: boolean;                 // allowlist bodies only (6.17)
}
export function route<B, Q, P>(spec: RouteSpec<B, Q, P>, handler: (ctx: RequestContext<B, Q, P>) => Promise<HandlerResult>):
  (event: APIGatewayProxyEventV2, deps: Deps) => Promise<APIGatewayProxyStructuredResultV2>;
```

Stage details:

- **Caller (6.1 to 6.3).** `sub` must match `UuidSchema`, otherwise `401 UNAUTHENTICATED`. `role = resolveRole(parseGroupsClaim(claims['cognito:groups']))`, and `null` gives `403 FORBIDDEN` before any read. No header, body, query or path value is consulted for identity or role.
- **Size (16.3).** The raw body length, after base64 decoding when `isBase64Encoded` is set, is compared with `MAX_REQUEST_BODY_BYTES` (X-04, proposed 2 MiB, enough for `MAX_ZONES` polygons of `MAX_POLYGON_VERTICES` positions) before `JSON.parse`.
- **Parse (16.1, 16.4).** Path parameters go through their ID schemas, the query through the route's query schema and the body through `parseContract`. `ContractIssues` become `toErrorEnvelope(issues, correlationId)`. A nested document such as `patchSet` carries `schemaVersion`, so an unsupported version arrives as `UNSUPPORTED_SCHEMA_VERSION` from the adapter. A top-level `schemaVersion` on a request body is an undeclared property under DC-9.
- **Identity fields (6.17).** `findIdentityFields(body, query, headers)` walks every object key at any depth, every query key and every header name except `authorization`. It flags `ownerId`, `createdBy`, `userId`, `role`, `groups` and `cognito:groups`. `role` is allowed only at `/role` of an allowlist body. A hit gives `400 VALIDATION_ERROR` with `fieldErrors[].code` `UNDECLARED_PROPERTY` at the key's path.
- **Access (6.4 to 6.9).** `loadProjectAccess` makes one `BatchGetItem` with `ConsistentRead: true` for `PROJECT#p/META` and, for a non-Admin, `PROJECT#p/MEMBER#sub`. There is no membership cache, which satisfies "no cached result older than 60 s" (6.6, 6.18, 22.12). `decideAccess` then decides. Child resources live under `PK = PROJECT#<path projectId>`, or are checked through their scenario under it, so a foreign child is simply absent and returns the same 404 (6.9).
- **Idempotency.** See the next section.
- **Response (16.2, 16.5).** The body is parsed against the response contract. A failure logs `errorCode: RESPONSE_CONTRACT` and returns `500 INTERNAL_ERROR`. Every error body is `toErrorEnvelope(...)` with the `retryable` value from the table and a message from the fixed catalogue in `http/errors.ts`. The message never contains a stack trace, exception name, table name, S3 key or input value. `NOT_FOUND` always uses the single message "The requested resource was not found." (6.7, 6.15, 15.9, 27.21).

```ts
// access/decide-access.ts (6.4, 6.5, 6.7, 6.8, 6.16)
export type AccessDecision = { kind: 'ALLOW' } | { kind: 'DENY'; code: 'NOT_FOUND' | 'FORBIDDEN' };
export function decideAccess(i: { role: Role; permission: Permission; projectExists: boolean; isMember: boolean }): AccessDecision;
// 1. !projectExists → NOT_FOUND
// 2. authorize({ role, permission, isProjectMember: isMember, isRunCreator: false })
//    allowed → ALLOW; else → AUTHZ_REASON_ERROR_CODE[reason] (NOT_A_MEMBER → NOT_FOUND, ROLE_DENIED → FORBIDDEN)
```

`authorize` checks membership before the grant, so a non-member always gets 404, even for a Permission the role lacks. Admin skips the membership check without reading the membership item (6.5).

### Idempotency (`idempotency/gate.ts`, Requirement 12)

```ts
export type IdemRecord =
  | { state: 'IN_PROGRESS'; requestHash: string; reserved: ReservedIds; lockExpiresAt: number; expiresAt: number }
  | { state: 'RETRYABLE'; requestHash: string; reserved: ReservedIds; expiresAt: number }
  | { state: 'COMPLETED'; requestHash: string; status: number; body: string; expiresAt: number };
export type GateDecision =
  | { kind: 'PROCEED'; reserved: ReservedIds; takeover: boolean } | { kind: 'REPLAY'; status: number; body: string }
  | { kind: 'CONFLICT' } /* 409 IDEMPOTENCY_CONFLICT */ | { kind: 'BUSY' } /* 503, GP-9 */;
export function decideIdempotency(existing: IdemRecord | null, requestHash: string, nowEpochS: number): GateDecision;
export function requestHash(routeKey: string, pathParams: Record<string, string>, rawBody: Uint8Array): string; // sha256 hex
```

- Key: `PK = IDEMP#<sub>`, `SK = KEY#<Idempotency-Key>`. `expiresAt = createdAt + 86,400 s` (12.5), which is also the TTL attribute. TTL deletion is lazy, so an expired record counts as absent in `decideIdempotency` and in the put condition (`attribute_not_exists(PK) OR expiresAt < :now`).
- On `PROCEED`, the gate writes `IN_PROGRESS` with `lockExpiresAt = now + 60 s` before any resource write (12.2). `reserved` holds the IDs the handler will create (`projectId`, `areaId` + `networkRevisionId`, `scenarioId`, `zoneSetRevisionId`, `demandBuildId`, `versionId` with its interventions checksum). A takeover of a `RETRYABLE` record, or of an `IN_PROGRESS` record whose lock has expired, reuses them. Combined with `attribute_not_exists` item writes and `If-None-Match` object writes, a re-executed request converges on the same resources (12.6).
- Completion: 2xx and non-retryable 4xx become `COMPLETED` with the status and body, and a repeat returns exactly that (12.3, 23.9, 26.25). Retryable failures (5xx, `RATE_LIMITED`) become `RETRYABLE`.
- The record is under 400 KB, because response bodies are metadata only.

### Domain handlers

**Projects (Requirement 8).**

- `createProject` writes `PROJECT#p/META` with `GSI1PK = PROJECTS`, `GSI1SK = PROJECT#<createdAt>#<projectId>`, `createdBy = sub`, under `attribute_not_exists(PK)`. It creates no membership item (8.2).
- `listProjects`:
  - Admin: `Query GSI1 PROJECTS`, newest first (8.3).
  - Others: `Query MemberIndex MEMBER#<sub>`, newest first by `MemberSK = PROJECT#<projectCreatedAt>#<projectId>`, then `BatchGetItem` of the listed projects. A project that has vanished is dropped (8.4).
  - Cursor: `encodeCursor({ v: 1, sub, partition, lastKey })` is base64url JSON. `decodeCursor` checks the version, that `sub` equals the caller and that every `lastKey` attribute matches the expected partition and pattern. Any mismatch gives `400 VALIDATION_ERROR` (8.5). The same codec pages every list route.

**Membership (Requirement 22).**

- `addMember` resolves the target with one `ListUsers` call filtered on `sub = "<uuid>"` or `email = "<lowercased>"`. The email is first validated by the contract and checked for `"` and `\`, and nothing is called if it fails (22.3). The handler then requires exactly one user (more than one gives `AMBIGUOUS_EMAIL`, 22.8), `Enabled` true, and at least one Role_Group from `AdminListGroupsForUser` (GP-11). Otherwise it returns `404 USER_NOT_ALLOWLISTED` with one message for all three cases (22.7).
- `putMember` uses the same check with the path `userSub`.
- The membership write is `PutItem` with `attribute_not_exists(SK)` and `MemberPK = MEMBER#<userSub>`, `MemberSK = PROJECT#<project.createdAt>#<projectId>`, returning 201. On `ConditionFailed` the handler does a `GetItem` and returns 200 with the stored item unchanged (22.4, 22.5).
- `deleteMember` is a `DeleteItem` and returns 204 whether or not the item existed (22.9). `listMembers` queries `begins_with(SK, MEMBER#)` (17.5).
- No email is stored or logged (22.11).

**Study areas (Requirements 1, 2.11, 3).**

`checkCreateAreaBoundary(boundary, fixtureBoundary, maxStudyAreaKm2): FieldError[]` is the pure core of `createArea`. It maps `validateStudyAreaBox` codes to `fieldErrors` at `/boundary`, and adds `SELF_INTERSECTING` when the outer ring is well formed and `ringSelfIntersects` is true (1.2 to 1.4, 1.8).

`createArea` runs these steps:

1. Read `maxStudyAreaKm2` per request (1.3).
2. `checkCreateAreaBoundary`.
3. `canonicalBoxBytes` (1.9).
4. Reserve `areaId` and `networkRevisionId` (1.10, GP-2).
5. `putImmutable(networkBoundaryKey, bytes)` (1.5, 13.1).
6. `PutItem` the StudyArea as `PENDING` with `bboxWgs84 = boxExtent`, `boundaryS3Key` and `attribute_not_exists`.
7. `Jobs.start('networkPrep', areaId, { projectId, correlationId, jobId: areaId, inputKey })` (1.6, 18.3).
8. Return 202.

If the start fails, the item is set to `FAILED` / `PREPARATION_START_FAILED` with the `PENDING` guard, and the handler returns `503 SERVICE_UNAVAILABLE`. A failed S3 write returns 503 with no item (13.2). A failed item write leaves the object for the Orphan_Sweeper (13.3).

`getFixtureBoundary` returns the Fixture_Boundary that the build embeds from `fixtures/zona-rio/boundary.geojson`, `maxStudyAreaKm2` read per request, and `AREA_METHOD`. It reads no project item (1.14). `createArea` uses the same embedded constant and the same limit read, which is what Property 3 checks.

**Scenarios and versions (Requirements 3, 4, 5, 11, 27.15 to 27.19).** The single write path is `writeVersion(input: VersionWriteInput, deps)`. `createVersion`, `demandSwitch` and `approveCandidate` all call it (23.6, 27.15).

```ts
interface VersionWriteInput {
  projectId: string; scenario: ScenarioItem; parent: ScenarioVersion; expectedHeadVersionId: string;
  demandRevisionId: string; patchSetBytes: Uint8Array; operationCount: number;
  createdBy: CreatedBy; demandSwitch?: DemandSwitch; reserved: ReservedIds;
}
// 1. expectedHeadVersionId ≠ scenario.headVersionId → 409 VERSION_CONFLICT (message names the current head, 5.2)
// 2. versionId = reserved.versionId ?? successor(scenario.headVersionId)   (D-05, A-07; head is always the maximum)
// 3. putImmutable(scenarioInterventionsKey, patchSetBytes); KeyExists → GP-8 check, else 409 VERSION_CONFLICT (5.5)
// 4. transact([ Put ScenarioVersion attribute_not_exists,
//               Update Scenario SET headVersionId = :v IF headVersionId = :expected ])   (5.1)
//    head condition failed → 409 VERSION_CONFLICT (5.2, 5.3); other failure → error envelope, object stays (13.3)
```

The head is updated in every version transaction, so `headVersionId` is always the highest version number. `successor(head)` is therefore the gapless next number for any parent (4.6, 4.7, Property 4).

`createScenario` (11) checks, in order:

1. The area is `READY`. Otherwise it returns `409 NETWORK_NOT_READY` and names the status in the message (2.11, GP-3).
2. `resolveDemand(projectId, demandRevisionId, networkRevisionId)`: the Demand_Pointer is `READY`, its `networkRevisionId` matches, and its `zoneSetRevisionId` names a `READY` Zone_Set_Pointer with the same `networkRevisionId` (4.5, 27.23).

It then writes the empty patch set `{ schemaVersion, baseNetworkRevisionId, operations: [] }` as canonical JSON at `v000001`, followed by one transaction that puts the Scenario (with `networkRevisionId`, `createdBy`, `headVersionId: v000001`; see X-02) and the version item (11.2, 11.3).

`createVersion`:

1. Check that the parent exists (4.2).
2. `patchSet.baseNetworkRevisionId` must equal `scenario.networkRevisionId`, otherwise `409 NETWORK_REVISION_MISMATCH` (4.3, GP-3).
3. `resolveDemand` (4.5).
4. `demandRevisionId` must equal `parent.demandRevisionId`, otherwise `DEMAND_SWITCH_REQUIRED` (27.18).
5. Run the mechanical validation (4.4):
   - `checkPatchSetReferences(patchSet, networkIdIndex)` from contracts
   - `validatePatchSet(patchSet, networkContext)` from scenario-engine; any issue with severity `ERROR` stops the request and nothing is persisted
6. Call `writeVersion` with `createdBy = { kind: 'USER', userId: sub }` (4.8, 23.10).

`interventionsChecksum` is `sha256:` of the stored bytes, and `operationCount` is `operations.length`. The patch set bytes are `canonicalJson(patchSet)`. `networkContext` comes from `network-id-index.json` and `roads.geojson` (X-07).

`demandSwitch`:

1. The parent is the path version.
2. `DEMAND_REVISION_UNCHANGED` when the requested ID equals the parent's (27.16).
3. `resolveDemand` (27.17).
4. The parent's `interventions.json` bytes are read and passed through unchanged, so the checksum is equal (27.15, 27.19).
5. `demandSwitch = { fromDemandRevisionId: parent.demandRevisionId, toDemandRevisionId, selectedBy: sub, selectedAt }`.

The handler writes no Scenario, version or interventions object except through `writeVersion` (27.14).

**Approval (Requirement 23).**

1. `ApproveCandidateRequest` is exactly `{ expectedHeadVersionId }`. `patchSet`, `operations` and `parentVersionId` are undeclared, so the contract rejects them (23.4).
2. `GetItem PROJECT#p/PROPOSAL#<proposalId>` (GP-16). The item is absent when it does not exist or belongs to another project.
3. `get(aiResultKey)`, then `parseContract('PlanningProposal')`. A failure gives `400 VALIDATION_ERROR` (23.3).
4. Find the candidate. A missing candidate gives the same 404 (23.2).
5. The parent is `sourceScenarioVersionId` in the pointer's scenario.
6. Run the same mechanical validation as `createVersion` on the candidate operations (23.5).
7. Call `writeVersion` with `createdBy = { kind: 'AI_APPROVED', userId: sub, proposalId, candidateId }` and `patchSetBytes = canonicalJson({ schemaVersion, baseNetworkRevisionId, operations: candidate.operations })`. The operations are stored unchanged (23.6, 23.7).

**Zone sets (Requirement 26).** `createZoneSet` runs these steps:

1. The area is `READY`, otherwise `409 NETWORK_NOT_READY` (26.4).
2. The parent pointer, when given, exists under the same `areaId` (26.20).
3. Load `network-id-index.json` and `feature-index.json`.
4. `validateZones`. Failures give `400 VALIDATION_ERROR` with `fieldErrors` (26.5 to 26.17).
5. Build the `ZoneSet` document with the derived edges, then `writeTaz` and the `ZoneSetManifest` (with `gatewayToleranceMeters` 15 and the `sha256:` checksums and sizes of the two objects).
6. `putImmutable` `zones.geojson`, then `zones.taz.xml`, then `manifest.json` (26.21).
7. `PutItem ZONESET#<id>` with `status: READY`, the area's `networkRevisionId`, `GSI1PK = AREA#<areaId>#ZONESETS`, `GSI1SK = <createdAt>#<id>` and `attribute_not_exists` (26.22). An edit is always a new revision with `parentZoneSetRevisionId` (26.23).

`listZoneSets` queries `GSI1` backwards (26.27). `getZoneSet` returns the pointer and the parsed manifest (26.28).

**Demand inputs (Requirement 27).** `createDemandBuild` runs these steps:

1. `GetItem ZONESET#<id>` under the path project must exist and be `READY`. Otherwise it returns `409 ZONE_SET_NOT_READY` with one message for absent and foreign IDs (27.4).
2. `DemandRequest = { schemaVersion, ...body, projectId, networkRevisionId: pointer.networkRevisionId, correlationId }`, validated with `parseContract` (27.5).
3. `putImmutable(demandBuildInputsKey)`.
4. `PutItem DBUILD#<id>` as `PENDING` with `synthetic: true`, `dataLabel: SYNTHETIC_DEMAND`, `createdBy: sub` and `inputsS3Key` (27.6).
5. `Jobs.start('demandBuild', demandBuildId, { projectId, correlationId, jobId, inputKey })`, then return 202 (27.7).

If the start fails, the build is set to `FAILED` / `SERVICE_UNAVAILABLE` with the `PENDING` guard, and the handler returns 503 (27.8). The handlers read DynamoDB pointers and build items only. They never write a Scenario, version or interventions object (27.14).

**Artifact access (Requirement 15).**

```ts
export type ArtifactTarget =
  | { kind: 'network'; projectId: string; areaId: string; networkRevisionId: string; role: NetworkArtifactRole }
  | { kind: 'zoneSet'; projectId: string; areaId: string; zoneSetRevisionId: string; role: 'zonesGeojson' | 'zonesTaz' }
  | { kind: 'demand'; projectId: string; demandRevisionId: string; role: 'odInputs' }
  | { kind: 'scenarioVersion'; projectId: string; scenarioId: string; scenarioVersionId: string; role: 'interventions' };
export const ARTIFACT_ROLES: Readonly<Record<ArtifactTarget['kind'], readonly string[]>>;
export function resolveArtifactKey(kind: string, pathIds: Record<string, string>, role: string):
  { ok: true; key: string } | { ok: false; code: 'VALIDATION_ERROR'; path: string };
```

- `NetworkArtifactRole` covers `boundary`, `sourceOsm`, `roads`, `network`, `conversionSettings`, `idMapping`, `networkIdIndex`, `featureIndex` and `manifest`.
- `resolveArtifactKey` calls only Key_Builder functions, so a raw key, `..` or an unknown role is rejected before any read (15.1, 15.4, 15.8).
- The handler then checks that the parent pointer exists in the path project (15.9):
  - network: a `READY` StudyArea whose `networkRevisionId` equals the path
  - zone set: a Zone_Set_Pointer
  - demand: a Demand_Pointer
  - scenario version: the Scenario and the version item
- `head` must return an object, otherwise 404 (15.6).
- The response is `{ url, expiresAt, role }` with `presignGet(key, 900)` (15.5, 15.7).
- The feature-index route is the network route with `role = featureIndex` (7.8).
- Presigned URLs are never logged (18.5).

**Allowlist (Requirement 25).** `domain/allowlist.ts` splits each command into a pure planner and an executor:

```ts
export interface PoolUser { userSub: string; email: string; enabled: boolean; userStatus: string; createdAt: string; groups: string[] }
export type Plan = { calls: CognitoCall[]; respond: (after: PoolSnapshot) => HandlerResult };
export function planCreate(pool: PoolSnapshot, email: string, role: Role): Plan | DomainError;    // 25.6–25.9
export function planChangeRole(pool: PoolSnapshot, userSub: string, role: Role): Plan | DomainError; // 25.10–25.12, 25.16
export function planDisable(pool: PoolSnapshot, userSub: string): Plan | DomainError;            // 25.13, 25.15, 25.16
export function planEnable(pool: PoolSnapshot, userSub: string): Plan | DomainError;             // 25.14, 25.15
export function countEnabledAdmins(pool: PoolSnapshot): number;
```

- `PoolSnapshot` is loaded with `ListUsers` pages and `AdminListGroupsForUser` (GP-10).
- `planCreate`:
  - no user → `AdminCreateUser` (normalized email, `email_verified=true`, `MessageAction: SUPPRESS`, no password), then `AdminAddUserToGroup`, then 201
  - an existing user with no Role_Group (the half-failed case of 25.9) → `AdminAddUserToGroup`, then 201
  - an existing user with the same role → 200 with no write
  - an existing user with a different role → `409 ROLE_CONFLICT` with the current `userSub` and `role` (X-05)
- `planChangeRole`: add the new group first, remove every other Role_Group, then verify with `AdminListGroupsForUser` that exactly one group is held, otherwise 503 (25.10, 25.11).
- Demoting or disabling the only Enabled_Admin gives `409 LAST_ADMIN` with no write (25.16).
- A Cognito `TooManyRequestsException` gives `429 RATE_LIMITED` (25.22). `UserNotFoundException` on a path `userSub` gives 404 (25.18).
- Responses expose only the fields of 25.3 (25.19).
- Every state-changing request writes one Audit_Log_Entry with `actorSubHash` and `targetSubHash` (hex SHA-256), `action`, `role`, `outcome` and `correlationId`, and no email (25.20).

**Pre_Token_Trigger (Requirement 24).**

```ts
export function buildPreTokenResponse(groupsToOverride: readonly string[] | undefined):
  { ok: true; role: Role; response: { claimsAndScopeOverrideDetails: { groupOverrideDetails: { groupsToOverride: [Role] } } } }
  | { ok: false };
export const handler = async (event: PreTokenGenerationV2Event) => { /* calls buildPreTokenResponse; throws on ok:false */ };
```

- The handler reads only `event.request.groupConfiguration.groupsToOverride` (24.1) and calls `resolveRole` (24.2). On success it sets `event.response = response` and returns the event (24.3). On failure it throws `Error('NO_ROLE')`, so Cognito fails the sign-in (24.4).
- Every `triggerSource`, sign-in and refresh alike, takes the same path, with no environment branch (24.6, 24.7). The E2E identities are ordinary group members, so infra G-12 needs no change.
- The bundle imports no AWS SDK. A unit test replaces `globalThis.fetch`, `node:http(s)`, `node:net` and `node:dns` with throwing stubs and runs the handler (24.5).
- The log line holds `triggerSource`, `role` or `failureCategory`, and `durationMs` (24.8).

**Orphan_Sweeper (Requirements 14, 26.30).**

```ts
export type SweepDecision = 'KEEP_REFERENCED' | 'KEEP_YOUNG' | 'KEEP_UNPARSED' | 'DELETE';
export function classifyObject(obj: { key: string; ageHours: number }, refs: ReferenceLookup): Promise<SweepDecision>;
```

The sweeper lists `projects/` page by page and considers only keys whose `parseKey` kind is a network revision, zone set or scenario version key (14.1). It then classifies each key:

- younger than 24 hours → `KEEP_YOUNG`
- an unparsable key → `KEEP_UNPARSED`, logged and never deleted
- a network key → kept when `GetItem AREA#<areaId>` shows `READY` with the same `networkRevisionId`, or when the key equals the item's `boundaryS3Key`
- a zone set key → kept when `GetItem ZONESET#<id>` exists
- a scenario version key → kept when `GetItem SCENARIO#s/VERSION#v` exists

Everything else is `DELETE`, logged with key and age (14.2 to 14.4). References are memoized per run. The run stops cleanly before the 300 s timeout and logs `truncated: true`, and the next daily run starts again. Demand build inputs are outside 14.1 and are not swept (X-10).

**Job failure handlers (G-03).**

```ts
export type JobKind = 'networkPrep' | 'demandBuild';
export function planJobFailure(kind: JobKind, error: { Error: string; Cause?: string }):
  { code: string; retryable?: boolean; reasons?: [] };   // see Error Handling table
export const JOB_STATUS_GUARDS: { networkPrep: ['PENDING', 'PREPARING', 'VALIDATING']; demandBuild: ['PENDING', 'BUILDING'] };
```

### Logging (Requirement 18)

`log/logger.ts` exposes `log(fields: LogFields)`. `LogFields` is a closed TypeScript type:

- `level`, `message` (from a fixed catalogue)
- `requestId`, `correlationId`, `routeKey`
- `projectId`, `areaId`, `networkRevisionId`, `zoneSetRevisionId`, `demandBuildId`, `scenarioId`, `versionId`
- `durationMs`, `outcome`, `errorCode`, `step`, `count`, `ageHours`, `key` (sweeper only)
- the audit fields

No field accepts an object or a free string from the request. The Python logger in `simtj_geoprep.logging` has the same closed field set. A test captures all output of the handler and preparer suites and fails on any JWT-shaped string (`eyJ…\.…\.…`), `Authorization`, `X-Amz-Signature`, a test email, or any request body string fixture (18.5, 22.11, 25.20).

## Data Models

Shared shapes come from `@simtj/contracts`. Nothing below redeclares one. Shapes marked **(X-03)** or **(X-06)** are missing from the data-contracts registry. They are requested from `contracts-agent` and must merge before the code that uses them (see "Cross-spec gaps").

### Projects_Table items

Each item stores the document's contract fields as attributes plus the key attributes shown. `store/items.ts` removes the key attributes and runs `parseContract` on every read, so a corrupted item gives `500 INTERNAL_ERROR`, never a malformed response.

| Entity | PK | SK | Index keys | Contract | Writer |
|---|---|---|---|---|---|
| Project | `PROJECT#<projectId>` | `META` | `GSI1PK=PROJECTS`, `GSI1SK=PROJECT#<createdAt>#<projectId>` | `Project` | project |
| Project_Membership | `PROJECT#<projectId>` | `MEMBER#<userSub>` | `MemberPK=MEMBER#<userSub>`, `MemberSK=PROJECT#<projectCreatedAt>#<projectId>` | `ProjectMembership` | membership |
| StudyArea | `PROJECT#<projectId>` | `AREA#<areaId>` | — | `StudyArea` | area, network-prep task, network-prep-failure |
| Scenario | `PROJECT#<projectId>` | `SCENARIO#<scenarioId>` | — | `Scenario` (+ `networkRevisionId`, `createdBy`, X-02) | version |
| ScenarioVersion | `SCENARIO#<scenarioId>` | `VERSION#v000001` | — | `ScenarioVersion` | version (all three paths) |
| Zone_Set_Pointer | `PROJECT#<projectId>` | `ZONESET#<zoneSetRevisionId>` | `GSI1PK=AREA#<areaId>#ZONESETS`, `GSI1SK=<createdAt>#<zoneSetRevisionId>` | `ZoneSetPointer` (X-03) | zone-set |
| Demand_Build | `PROJECT#<projectId>` | `DBUILD#<demandBuildId>` | — | `DemandBuild` | demand-input, demand-build task, demand-build-failure |
| Demand_Pointer | `PROJECT#<projectId>` | `DEMAND#<demandRevisionId>` | `GSI1PK=ZONESET#<zoneSetRevisionId>#DEMANDS`, `GSI1SK=<createdAt>#<demandRevisionId>` | `DemandPointer` (X-03, owned by `synthetic-demand`) | demand-build task |
| Proposal pointer | `PROJECT#<projectId>` | `PROPOSAL#<proposalId>` | — | (X-09, owned by `ai-planning-agent`) | planning-worker |
| Idempotency_Record | `IDEMP#<sub>` | `KEY#<idempotencyKey>` | TTL `expiresAt` | internal | every POST function |

Every item is metadata only. The largest is a StudyArea with a 5-position boundary and up to 50 failure reasons of 100 IDs each, bounded by `MAX_METADATA_ITEM_BYTES` (32 KB), far below 400 KB (26.26). Zone polygons and edge lists live only in S3.

### Job status guards

All status writes are `UpdateItem` with `ConditionExpression: #status IN (<sources>)`.

| Item | Transition | Sources | Writer |
|---|---|---|---|
| StudyArea | → `PREPARING` | `PENDING` | network-prep task |
| StudyArea | → `VALIDATING` | `PREPARING` | network-prep task |
| StudyArea | → `READY`, `SET networkRevisionId` | `VALIDATING` | network-prep task |
| StudyArea | → `FAILED`, `SET failure`, `REMOVE networkRevisionId` | `PENDING`, `PREPARING`, `VALIDATING` | network-prep task, network-prep-failure, area (start failure) |
| Demand_Build | → `BUILDING` | `PENDING` | demand-build task (GP-7) |
| Demand_Build | → `READY`, `SET demandRevisionId` | `PENDING`, `BUILDING` | demand-build task (27.9, 27.10) |
| Demand_Build | → `FAILED`, `SET failure` | `PENDING`, `BUILDING` | demand-build task (27.11), demand-build-failure, demand-input (27.8) |

### Artifact_Bucket objects written by this spec

All keys come from the Key_Builder. All writes use `If-None-Match: *`. Bytes are canonical JSON (`canonicalJson`, JCS) plus a trailing `\n` for JSON documents.

| Key builder | Content | Writer |
|---|---|---|
| `networkBoundaryKey` | `canonicalBoxBytes(boundary)` | area |
| `networkSourceOsmKey` | clipped OSM XML | network-prep task |
| `networkConversionSettingsKey` | `ConversionSettings` (X-06) | network-prep task |
| `networkNetXmlKey` | netconvert output | network-prep task |
| `networkRoadsKey` | `RoadsFeatureCollection` (X-06) | network-prep task |
| `networkIdMappingKey` | `IdMapping` (X-06) | network-prep task |
| `networkIdIndexKey` | `NetworkIdIndex` | network-prep task |
| `networkFeatureIndexKey` | `FeatureIndex` (X-06) | network-prep task |
| `networkManifestKey` | `NetworkRevisionManifest`, last | network-prep task |
| `zoneSetGeojsonKey`, `zoneSetTazKey`, `zoneSetManifestKey` | `ZoneSet`, TAZ XML, `ZoneSetManifest` | zone-set |
| `demandBuildInputsKey` | `DemandRequest` | demand-input |
| `scenarioInterventionsKey` | `PatchSet` | version |

### Network revision artifact shapes requested from `data-contracts` (X-06)

These cross a language boundary (Python writes them, TypeScript reads them), so they belong in `packages/contracts`. This design proposes their shapes. Every object is strict and every bound is named.

```text
ConversionSettings (doc): schemaVersion, settingsVersion, projection, bufferMeters, highwayTypes[], includeTransit,
  maxUnreachableEdgeShare (0..1), vehiclePermittedClass: "passenger", netconvertVersion,
  netconvertOptions: [{ name, value }]≤MAX_ARTIFACTS*2
IdMapping (doc): schemaVersion, networkRevisionId,
  edges:     [{ edgeId, provenance: "INHERITED", osmWayIds: int[]≥1 } | { edgeId, provenance: "GENERATED", reason: GENERATED_REASON, osmWayIds: int[] }],
  junctions: [{ junctionId, provenance: "INHERITED", osmNodeIds: int[]≥1 } | { junctionId, provenance: "GENERATED", reason, osmNodeIds: int[] }]
  GENERATED_REASON = JOINED_CLUSTER | EDGE_SPLIT | RAMP_GUESS | TLS_JOIN | OTHER_NETCONVERT
RoadsFeatureCollection (doc): type FeatureCollection, schemaVersion, networkRevisionId, features:
  edge Feature LineString, id = edgeId, properties { kind: "edge", fromJunctionId, toJunctionId, laneCount,
    allowsVehicles, allowsBus, inStudyArea, speedMps, name? }
  junction Feature Point, id = junctionId, properties { kind: "junction", signalized,
    signalPhases?: [{ phaseId, durationSeconds }] }
  stop Feature Point, id = stopId, properties { kind: "stop", edgeId }
FeatureIndex (doc): schemaVersion, networkRevisionId, bboxWgs84,
  grid { originLon, originLat, cellLonDeg, cellLatDeg, cols, rows, cellSizeMeters: 50 },
  edges: [{ edgeId, allowsVehicles, bbox: BboxWgs84, coordinates: Position[2..] }],
  junctions: [{ junctionId, position }],
  cells: [{ col, row, edges: int[], junctions: int[] }]   (sparse, sorted by row then col)
```

The SUMO IDs come from netconvert's non-internal edges (`function` other than `internal`) and all junctions except internal junctions. The `edgeIds` and `junctionIds` of the Network_Id_Index, the Id_Mapping entries, the `roads.geojson` features and the Feature_Index entries are all built from this one ID set, which is what Property 10 checks. Edge provenance is `INHERITED` when netconvert wrote an `origId` of the same way without a split suffix, and otherwise `GENERATED` with a reason. Junction provenance is `INHERITED` for a single `origId` node and `GENERATED` / `JOINED_CLUSTER` for `cluster_*` junctions (10.4).

Feature_Index cell size is 50 m, the largest tolerance. That is a hypothesis, measured in Requirement 21.2. If the Feature_Index is too large, a tiled index is the fallback (R-05).

### API view shapes requested from `data-contracts` (X-03)

```text
CreateStudyAreaRequest: { name, boundary: Polygon }   ← a general Polygon, so NOT_A_BOX is reported at /boundary by
                                                         the Area_Service (1.8) instead of by RF-11b at /boundary/coordinates/0
CreateScenarioRequest:  { name, areaId, demandRevisionId }
CreateMembershipRequest: { userSub } | { email }        (exactly one, 22.2)
ApproveCandidateRequest: { expectedHeadVersionId }
FixtureBoundaryResponse: { fixtureBoundary: AxisAlignedBox, maxStudyAreaKm2: number, areaMethod: "WGS84_ELLIPSOID_GEODESIC" }
ZoneSetPointer (doc): { schemaVersion, projectId, areaId, zoneSetRevisionId, parentZoneSetRevisionId | null,
                        networkRevisionId, manifestS3Key, manifestChecksum, status: "READY", createdBy, createdAt }
DemandPointerView: { demandRevisionId, networkRevisionId, zoneSetRevisionId, synthetic: true, dataLabel: "SYNTHETIC_DEMAND", createdAt }
PresignedArtifact: { role, url (≤ 4,096), expiresAt }
Page<T>: { items: T[]≤limit, nextCursor: string | null }
```

### Zona Río fixture layout (Requirements 19, 28)

```
fixtures/zona-rio/
├── ATTRIBUTION.md           ODbL-1.0, "© OpenStreetMap contributors", extract date, source URL
├── SHA256SUMS               every other file in this directory tree except zones/ (19.1)
├── boundary.geojson         Fixture_Boundary (Axis_Aligned_Box inside SERVICE_REGION_BBOX_WGS84, 19.7)
├── source.osm.xml.gz        Fixture_Boundary + 300 m, metadata-free (19.4)
├── reference/               cli build-fixture output for the full Fixture_Boundary (19.5)
│   ├── manifest.json, conversion-settings.json, network-id-index.json, feature-index.json,
│   ├── id-mapping.json, roads.geojson, network.net.xml.gz
│   └── README.md            fixed IDs: prj-fixture-zona-rio, area-fixture-zona-rio, net-fixture-zona-rio-v1
└── zones/                   Zona_Rio_Zone_Fixture (28)
    ├── zones.geojson, zones.taz.xml, manifest.json (zones-fixture-zona-rio-v1, parent null)
    ├── ATTRIBUTION.md, SHA256SUMS
```

- `network.net.xml.gz` is stored compressed to keep the total under 10 MB (19.2). SUMO reads `.net.xml.gz` directly. The manifest checksums cover the uncompressed bytes, which are what S3 holds, and `SHA256SUMS` covers the committed `.gz`.
- `zones/` holds at least 2 Internal_Zones and the Surrounding_Zones Zona Centro, Otay and San Ysidro / El Chaparral border crossing, each with Gateway_Edges (28.3), and stays under 1 MB (28.7).
- The network-prep image bakes the fixture in at `/opt/simtj/fixtures/zona-rio/` (G-02, X-11).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Every `FOR ALL` criterion of the requirements maps to one property below. Criteria that state the same rule for a narrower input are folded into the property that covers them, as listed under "Validates". Properties 25 to 27 have no `FOR ALL` criterion. They are added because the logic they target is pure, has a large input space, and is where a silent bug would corrupt stored state. Each property names the pure function it tests. Properties 10, 15 and 25 run in Python (Hypothesis). All others run in TypeScript (fast-check).

### Property 1: The Axis_Aligned_Box check matches its definition

*For any* generated GeoJSON-like value, `isAxisAlignedBox(value)` equals `referenceIsAxisAlignedBox(value)`. The reference is a direct transcription of the glossary definition: one ring, no holes, exactly 5 positions with first equal to last, 4 distinct corners, each consecutive pair differing in exactly one coordinate, positive width and height. The generators cover:

- valid boxes in both orientations starting at any corner
- rings with 4, 5 or 6 positions
- unclosed rings and rings with holes
- rotated rectangles (rotation angle drawn from (0°, 90°))
- zero-width and zero-height boxes
- repeated corners
- non-finite positions and non-Polygon types

The Area_Service reports `NOT_A_BOX` at `/boundary` exactly when the function returns false.

**Validates: Requirements 1.11, 1.8**

### Property 2: Canonical boundary bytes do not depend on ring orientation or start corner

*For any* generated box extent and any of its 8 ring forms (4 start corners × 2 orientations), `canonicalBoxBytes` returns identical bytes. Parsing those bytes yields a counterclockwise ring that starts at the south-west corner and is still an Axis_Aligned_Box.

**Validates: Requirements 1.9**

### Property 3: The Area_Service boundary check equals the exported checks applied to the fixture-boundary response

*For any* polygon from the Property 1 generators, plus boxes that cross each Fixture_Boundary side and boxes whose geodesic area is just below, equal to and just above the cap, and *for any* `maxStudyAreaKm2` in [0.1, 10] supplied by a fake Params port, the set of `fieldErrors[].code` values at `/boundary` that `checkCreateAreaBoundary` returns, restricted to `{NOT_A_BOX, OUTSIDE_FIXTURE_BOUNDARY, AREA_TOO_LARGE}`, equals `validateStudyAreaBox(polygon, r.fixtureBoundary, r.maxStudyAreaKm2).codes`. Here `r` is the body that `getFixtureBoundary` returns with the same fake Params port. `r.areaMethod` equals `AREA_METHOD`. The "just below / equal / just above" boxes are built by bisection on `geodesicAreaKm2`, so the comparison tests the strict `>` rule.

**Validates: Requirements 1.16, 1.2, 1.3, 1.13, 1.14**

### Property 4: Version numbers are gapless, parents are earlier, and stale writers lose

*For any* generated sequence of version creation requests over one scenario in the in-memory store, the final state satisfies these invariants. The requests carry a random existing or non-existing `parentVersionId`, a random `expectedHeadVersionId` (current head or stale) and random interleavings of pairs that run concurrently, all through `writeVersion` and `createVersion`.

- The committed `versionId` values are exactly `v000001 … v00000n`, with no gaps or duplicates.
- Every `parentVersionId` names an existing version with a lower number.
- `headVersionId` equals `v00000n`.
- Of every concurrent pair with the same `expectedHeadVersionId`, exactly one commits and the other returns `VERSION_CONFLICT`.
- Every `interventions.json` written earlier keeps its bytes.
- No key outside `scenarioInterventionsKey` was written.

**Validates: Requirements 4.9, 4.6, 4.7, 5.4, 3.3**

### Property 5: Only the Approval_Endpoint writes AI_APPROVED, and stored operations equal their source

*For any* generated mix of version saves through `createVersion` and approvals through `approveCandidate` over generated valid patch sets and proposals:

- every version created by `createVersion` has `createdBy = { kind: 'USER', userId: <caller sub> }`
- every version created by `approveCandidate` has `kind: 'AI_APPROVED'` with the request's `proposalId` and `candidateId`
- every stored `interventions.json` parses to operations deep-equal to the request patch set or the candidate operations
- `interventionsChecksum` equals the SHA-256 of the stored bytes
- `operationCount` equals the number of operations

**Validates: Requirements 23.10, 4.8, 23.7**

### Property 6: A non-visible resource and a nonexistent resource are indistinguishable

*For any* generated Caller_Role, resource type and pair of IDs (one naming an existing resource in a project the caller cannot see, or a resource of another project placed under the path project, and one naming no resource), the two responses of the Http_Pipeline over the in-memory store have identical status, `code`, `message`, `retryable` and headers apart from `X-Correlation-Id`. The resource types are project, study area, network revision artifact, zone set, Demand_Build, demand revision, scenario, scenario version and proposal. The bodies differ only in `correlationId`.

**Validates: Requirements 6.15, 6.7, 6.9, 15.2, 15.9, 26.3, 27.21**

### Property 7: Access decisions follow the Permission_Matrix with 404 before 403

*For any* Role, any `projectExists` and `isMember` value, and any route of the route table, `decideAccess` returns:

- `NOT_FOUND` when the project does not exist, or when the role is not Admin and the caller is not a member
- otherwise `FORBIDDEN` when `PERMISSION_MATRIX[role][route.permission]` is `DENY`
- otherwise `ALLOW`

When the pipeline runs the same case against the in-memory store, a `FORBIDDEN` or `NOT_FOUND` outcome writes no item and no object, and an Admin request reads no `MEMBER#` key.

**Validates: Requirements 6.16, 6.4, 6.5, 6.8, 8.8, 15.3, 26.2, 27.2**

### Property 8: Spatial_Lookup equals brute-force nearest search

*For any* batch of 10 points generated inside the fixture network bbox (100 runs, so at least 1,000 points), including points on junctions, on edge vertices, at exactly the tolerance distance and outside every feature, and *for any* tolerance in [1, 50], `lookupFeature(fixtureIndex, p, t)` deep-equals `bruteForceLookup(fixtureIndex, p, t)`. The brute force applies the same junction-first, nearest-then-smallest-ID rule to every edge and junction of the Feature_Index with no grid. The same check also runs on generated synthetic Feature_Indexes with dense, overlapping and degenerate (zero-length segment) edges.

**Validates: Requirements 7.6, 7.1, 7.5**

### Property 9: Every lookup result exists in the same network revision

*For any* point generated inside the fixture network bbox, a non-null `lookupFeature` result carries `networkRevisionId` equal to the Feature_Index's. Its `edgeId` is in `network-id-index.json` `edgeIds`, or its `junctionId` is in `junctionIds`, and its geometry deep-equals the Feature_Index entry of that ID.

**Validates: Requirements 7.7, 7.2**

### Property 10: The Id_Mapping, Network_Id_Index and net.xml carry the same ID set (Python)

*For any* Sub_Portion box generated inside the Fixture_Boundary (side lengths from 200 m up to the 4 km² cap), running steps 3 to 8 of `prepare_network` locally with netconvert gives equal sets of edge and junction IDs from three sources:

- `build_id_mapping(net)`
- `build_network_id_index(net)`
- a direct `sumolib` read of the produced `network.net.xml`, keeping non-internal edges and non-internal junctions

In addition, every mapping entry with `provenance` `INHERITED` lists at least one OSM ID present in the clipped `source.osm.xml`.

**Validates: Requirements 10.5, 10.4**

### Property 11: Repeated and concurrent creations with one key create exactly one resource

*For any* POST route of this spec and any generated schedule of 2 to 6 requests, run against the in-memory store with the gate, the handler and the stores' conditional semantics:

- the requests share one `Idempotency-Key` and caller
- each has either the same body or a different body
- some run concurrently through interleaved steps
- some see a lock that has expired or a `RETRYABLE` record
- faults are injected between steps

At the end exactly one resource (item set and object set) exists for the key. Every completed same-body response deep-equals the first completed response. Every different-body request gets `IDEMPOTENCY_CONFLICT`. Every request that overlaps an unexpired lock gets `SERVICE_UNAVAILABLE` with `retryable: true`. `decideIdempotency` is the function under test, and the handler runs only as the oracle of "resource created".

**Validates: Requirements 12.6, 12.3, 12.4, 23.9, 26.25**

### Property 12: Artifact keys stay under the named revision of the path project

*For any* artifact kind, valid generated path IDs and role in `ARTIFACT_ROLES[kind]`, `resolveArtifactKey` returns `ok` with a key that:

- starts with the Key_Builder prefix of that revision in the path project (`parseKey(key)` returns the same kind and the same IDs)
- ends with the file name of that role

*For any* role outside the allowlist, any role or ID containing `/`, `..`, whitespace or a control character, and any raw S3 key passed as a role, the function returns `VALIDATION_ERROR` and the handler issues no `head` or `presignGet` call.

**Validates: Requirements 15.10, 15.1, 15.4, 15.8**

### Property 13: Invalid requests produce a valid Error_Envelope before any storage call

*For any* route and any body generated by mutating a valid request through these mutations, the Http_Pipeline response body passes `parseContract('ErrorEnvelope', …)`:

- drop a required field
- add an undeclared field
- add an identity field (`ownerId`, `createdBy`, `userId`, `role`, `groups`, `cognito:groups`) at a random depth
- change a type
- exceed a bound
- break JSON
- set an unsupported nested `schemaVersion`

The response also satisfies:

- its status equals `ERROR_CODE_TABLE[code].http`
- its `correlationId` equals the `X-Correlation-Id` response header
- its message is in the fixed message catalogue
- the body contains no `Error:` or ` at ` stack frame, table name or `projects/` key fragment
- the fake Db, Blob, Jobs and Cognito ports recorded zero calls

**Validates: Requirements 16.6, 16.1, 16.5, 18.2, 6.17**

### Property 14: WGS84 → SUMO x/y → WGS84 round trip within 0.01 m (TypeScript)

*For any* finite point inside `SERVICE_REGION_BBOX_WGS84`, `createProjection(EPSG_32611_PROJ).toWgs84(toLocal(p))` lies within 0.01 m of `p`, measured with geographiclib `Inverse`. *For any* input containing `NaN`, `±Infinity` or a non-number, `toLocal` and `toWgs84` throw `GeoValidationError`. The committed Python points in `fixtures/projection-points.json` convert to the same x/y within 1 mm.

**Validates: Requirements 20.3, 20.5**

### Property 15: WGS84 → SUMO x/y → WGS84 round trip within 0.01 m (Python)

The same statement as Property 14, for `simtj_geoprep.projection.Projection`, measured with `pyproj.Geod.inv`.

**Validates: Requirements 20.3, 20.5**

### Property 16: Repeated member additions leave exactly one membership item

*For any* generated sequence of `PUT …/members/{userSub}` and `POST …/members` requests (by `userSub` or by any letter-case variant of the user's email) for one allowlisted, enabled user and one project, the in-memory store holds exactly one `MEMBER#<userSub>` item afterwards. Its `addedBy` and `addedAt` equal those of the first successful request. Exactly one response is 201 and every later one is 200 with that item.

**Validates: Requirements 22.6, 22.5**

### Property 17: The Pre_Token_Trigger emits exactly the highest role or fails sign-in

*For any* generated list of group names drawn from subsets of the four Role_Groups mixed with arbitrary non-role strings (including near-misses such as `SIMTJ-ADMIN` and `simtj-admin `), and *for any* `triggerSource`, `buildPreTokenResponse(list)` behaves as follows:

- when the list holds a Role_Group, it returns `groupsToOverride` equal to `[resolveRole(list)]`, a single value, the highest `ROLE_RANK` present
- otherwise it returns `ok: false`, and the handler throws

The output is the same for every `triggerSource` value.

**Validates: Requirements 24.10, 24.2, 24.3, 24.4, 24.7**

### Property 18: Allowlist commands keep one Enabled_Admin and one Role_Group per user

*For any* generated sequence of create, change-role, disable and enable commands over the in-memory Cognito fake, starting from one Enabled_Admin and including commands that target the only Admin, unknown users and existing emails, and *for any* injected failure of a single Cognito call (each retried once with the same request), after each completed command:

- `countEnabledAdmins(pool) ≥ 1`
- every user holds exactly one Role_Group
- a command that would remove the last Enabled_Admin returned `LAST_ADMIN` and changed nothing

**Validates: Requirements 25.17, 25.11, 25.16**

### Property 19: Zone_Edge_Deriver equals a brute-force containment check

*For any* generated Axis_Aligned_Box, generated simple Internal_Zone polygon inside it (convex and concave, with and without holes) and generated set of edge polylines (inside, crossing, touching the boundary, collinear with polygon edges, passing through reflex vertices, and with `allowsVehicles` true or false), `deriveZoneMemberEdges(polygon, index)` equals the sorted set of `allowsVehicles` edges that `bruteForceWithin(polyline, polygon)` accepts. The brute force tests every vertex and every segment piece against every polygon edge, with no grid or bbox prefilter. Every returned edge lies entirely inside or on the polygon. Coordinates lie on a 1e-5° lattice, so the predicates are exact in double arithmetic.

**Validates: Requirements 26.31**

### Property 20: Every zone set the Zone_Validator accepts satisfies the D-14 invariants

*For any* zone set from the Property 19 generators, extended with Surrounding_Zones and generated Gateway_Edges, that `validateZones` accepts:

- every Internal_Zone lies inside the box
- every Surrounding_Zone interior is disjoint from the box (clipped area ≤ `AREA_EPSILON_DEG2`)
- every Gateway_Edge lies within `gatewayToleranceMeters` of the box ring
- every Zone has at least one source or sink edge
- every Surrounding_Zone's `sourceEdgeIds` and `sinkEdgeIds` equal its sorted `gatewayEdgeIds`

**Validates: Requirements 26.32, 26.18**

### Property 21: A single injected defect is reported with its code

*For any* zone set that `validateZones` accepts and any one defect from criteria 26.7 to 26.16 injected into one randomly chosen Zone (or into the collection, for `TOO_MANY_ZONES`), `validateZones` returns `ok: false` with a failure whose `code` is the code of that criterion and whose `path` is `/zones/features/{index}` of that Zone (or `/zones/features`). For gateway defects, the failure also carries the injected `edgeId`. The defects are:

- unclosed or short ring
- self-crossing ring
- position outside the service region
- Internal_Zone vertex outside the box
- Surrounding_Zone overlapping the box
- unknown gateway edge
- distant gateway edge
- duplicate ID
- duplicate name differing only in case or NFC form
- `MAX_ZONES` + 1 features
- Zone with no edges

**Validates: Requirements 26.33, 26.7, 26.8, 26.9, 26.10, 26.11, 26.12, 26.13, 26.14, 26.15, 26.16**

### Property 22: TAZ output round-trips and is deterministic

*For any* validated zone set from the Property 20 generators, including `zoneId` and edge IDs that use XML-special characters (`&`, `<`, `>`, `"`, `'`) allowed by `SumoId`, `parseTaz(writeTaz(zones))` returns the same `zoneId` set and the same source and sink edge sets for each Zone. `writeTaz` returns byte-identical output for the zones in any input order. The output contains no `<!--`, no digit sequence shaped like a date, and no `/` outside closing tags.

**Validates: Requirements 26.34, 26.19**

### Property 23: Demand changes happen only through recorded demand switches

*For any* generated sequence of version saves (some naming a different `demandRevisionId` than their parent) and demand switches (some naming the parent's own `demandRevisionId`) over one scenario in the in-memory store, every committed scenario version satisfies one of two cases:

- it has no `demandSwitch` and the same `demandRevisionId` as its parent
- it has a `demandSwitch` whose `fromDemandRevisionId` equals the parent's `demandRevisionId`, whose `toDemandRevisionId` equals its own, and an `interventionsChecksum` equal to the parent's

Every rejected request returned `DEMAND_SWITCH_REQUIRED` or `DEMAND_REVISION_UNCHANGED` at `/demandRevisionId` and committed nothing.

**Validates: Requirements 27.19, 27.15, 27.18**

### Property 24: Every scenario version's demand revision names a ready zone set on the same network

*For any* generated sequence of scenario creations, version saves and demand switches over a generated store containing READY, foreign-network and missing Demand_Pointers and Zone_Set_Pointers, every committed scenario version satisfies two conditions:

- its Demand_Pointer holds a `zoneSetRevisionId` naming a `READY` Zone_Set_Pointer whose `networkRevisionId` equals the version's `networkRevisionId`
- that network revision equals its scenario's `networkRevisionId`

**Validates: Requirements 27.23, 3.2**

### Property 25: The Topology_Validator reports exactly the injected gate failures (Python)

*For any* generated `NetModel` that starts strongly connected and fully resolved, and *for any* subset of injected defects, `run_gates` returns exactly one `GateFailure` per injected gate with `count` equal to the number of affected IDs and `ids` the first 50 of them in sorted order. The injectable defects are:

- an unreachable island of `inStudyArea` edges
- an edge with no connections
- a connection to a missing lane
- a traffic light with a missing program, a wrong state length or zero total duration

The SCC used by `UNREACHABLE_REGION` equals the largest set produced by a naive reachability model (forward and backward reachability from every edge).

**Validates: Requirements 9.8, 9.2, 9.3, 9.4, 9.5, 9.6**

### Property 26: The Orphan_Sweeper never deletes a referenced object

*For any* generated set of objects under area, zone set and scenario prefixes (with random ages, and some unparsable keys) and any generated set of StudyArea, Zone_Set_Pointer and ScenarioVersion items (with random statuses and references), `classifyObject` returns `DELETE` exactly for objects that satisfy all three conditions:

- older than 24 hours
- parsable by `parseKey`
- not referenced under the rules of "Orphan_Sweeper"

It never returns `DELETE` for a `boundaryS3Key`, for any object of a `READY` revision, or for an object of an existing zone set or version.

**Validates: Requirements 14.2, 14.3, 26.30**

### Property 27: Job status writes never leave a terminal state

*For any* generated current status of a StudyArea or Demand_Build and any generated transition request from any writer (preparer, Demand_Builder, failure handler, start-failure path), the guarded update applied by the in-memory store succeeds exactly when the current status is in `JOB_STATUS_GUARDS`/"Job status guards" for that transition. After any sequence of such requests, an item that reached `READY` or `FAILED` keeps that status, its `networkRevisionId` or `demandRevisionId`, and its `failure`. `planJobFailure` maps every `States.*` error name and ECS stop reason to a code in the Error Handling table.

**Validates: Requirements 2.1, 2.6, 2.7, 27.8, 27.9, 27.11**

## Error Handling

### HTTP errors

Status and `retryable` always come from `ERROR_CODE_TABLE` (GP-3). Messages come from the fixed catalogue in `http/errors.ts`.

| Situation | Code | HTTP | Notes |
|---|---|---|---|
| No `sub` | `UNAUTHENTICATED` | 401 | before any read (6.2) |
| Groups claim missing, empty or unknown | `FORBIDDEN` | 403 | before any read (6.3) |
| Body larger than `MAX_REQUEST_BODY_BYTES` | `PAYLOAD_TOO_LARGE` | 413 | before `JSON.parse` (16.3) |
| Missing or malformed `Idempotency-Key` | `VALIDATION_ERROR` | 400 | `fieldErrors[0].path = /headers/idempotency-key` (12.1) |
| Contract failure or identity field | `VALIDATION_ERROR` / `UNSUPPORTED_SCHEMA_VERSION` / `CONFLICTING_OPERATIONS` | 400 | `toErrorEnvelope(issues)` (16.1, 16.4, 6.17) |
| Boundary, zone, demand field rules | `VALIDATION_ERROR` | 400 | field codes `NOT_A_BOX`, `OUTSIDE_FIXTURE_BOUNDARY`, `AREA_TOO_LARGE`, `SELF_INTERSECTING`, zone codes, `DEMAND_SWITCH_REQUIRED`, `DEMAND_REVISION_UNCHANGED`, `AMBIGUOUS_EMAIL` |
| Project absent or not visible; child absent or foreign | `NOT_FOUND` | 404 | one message (6.7, 6.9) |
| Permission denied in a Visible_Project | `FORBIDDEN` | 403 | no write (6.8) |
| Study area not `READY` | `NETWORK_NOT_READY` | 409 | retryable (2.11, 26.4, GP-3) |
| Patch set on another network revision | `NETWORK_REVISION_MISMATCH` | 409 | (4.3, GP-3) |
| `checkPatchSetReferences` failure | `UNKNOWN_REFERENCE` / `NETWORK_REVISION_MISMATCH` | 400 / 409 | (4.4) |
| `validatePatchSet` ERROR issues | top code `VALIDATION_ERROR`, one `fieldErrors` entry per issue at `/patchSet/operations/{j}` | 400 | issue codes need registering (X-07) |
| Head moved, S3 key taken | `VERSION_CONFLICT` | 409 | message names the current head (5.2, 5.5) |
| Same key, other body | `IDEMPOTENCY_CONFLICT` | 409 | (12.4) |
| Same key, still running | `SERVICE_UNAVAILABLE` | 503 | retryable (GP-9) |
| Zone set not `READY` in project | `ZONE_SET_NOT_READY` | 409 | (27.4) |
| User not allowlisted | `USER_NOT_ALLOWLISTED` | 404 | (22.7) |
| Email exists with another role | `ROLE_CONFLICT` | 409 | not yet in `ERROR_CODES` (X-05) |
| Last Enabled_Admin | `LAST_ADMIN` | 409 | (25.16) |
| Cognito throttling | `RATE_LIMITED` | 429 | (25.22) |
| S3 write failure, DynamoDB throttling, SFN start failure, Cognito 5xx | `SERVICE_UNAVAILABLE` | 503 | (13.2, 27.8) |
| Response fails its contract, or an unexpected exception | `INTERNAL_ERROR` | 500 | logged with `errorCode` only (16.2) |

API Gateway itself answers some 401 and 429 requests without calling a Lambda, and those bodies are not Error_Envelopes. Clients map them by status (infra G-05).

### Study area failure codes (`StudyArea.failure.code`)

| Code | Raised by | `reasons` |
|---|---|---|
| `SOURCE_UNAVAILABLE`, `SOURCE_CHECKSUM_MISMATCH` | preparer step 3 (2.10) | `[]` |
| `NETCONVERT_FAILED` | preparer step 6 | `[]` (stderr in logs only) |
| `NETWORK_TOO_LARGE` | preparer step 6 (2.9) | `[{ reason: "EDGE_COUNT", ids: [], count: <measured> }]` |
| `TOPOLOGY_INVALID` | preparer step 7 (9.7) | one per failed gate: `{ reason, ids (≤50), count }` |
| `MANIFEST_INVALID` | preparer steps 8 and 9 (10.8) | `[]` |
| `PREPARATION_TIMEOUT` | preparer deadline (2.8); `network-prep-failure` on `States.Timeout` | `[]` |
| `PREPARATION_TASK_FAILED` | preparer unexpected exception; `network-prep-failure` on `States.TaskFailed` or any other `States.*` | `[]` |
| `PREPARATION_START_FAILED` | area Lambda when `StartExecution` fails; `network-prep-failure` when ECS reports a start failure (`ECS.*` errors, `CannotPullContainerError`, capacity) | `[]` |

### Demand_Build failure codes written by this spec

| Code | Writer | `retryable` |
|---|---|---|
| `SERVICE_UNAVAILABLE` | demand-input (start failure, 27.8); `demand-build-failure` for an ECS start failure | true |
| `DEMAND_BUILD_TIMEOUT` | `demand-build-failure` on `States.Timeout` | true |
| `INTERNAL_ERROR` | `demand-build-failure` on any other error | false |
| builder codes (`OD_UNKNOWN_ZONE`, `DEMAND_UNROUTABLE_THRESHOLD`, …) | Demand_Builder (27.11, GP-7) | from the table |

### Partial failures and recovery

- **S3 written, DynamoDB failed.** The object stays (13.3). An idempotent retry reuses the reserved IDs and finds the object with an equal checksum. Abandoned objects are deleted by the Orphan_Sweeper after 24 hours (14.2). GP-8 covers a stranded version object that blocks a version number.
- **Item written, job not started.** The item goes to `FAILED` with the start-failure code, and the response is 503. The client creates a new study area or Demand_Build. A failed item is never restarted, which keeps "a failed import is a failed import".
- **Job crashed or timed out.** `network-prep-failure` or `demand-build-failure` moves the item to `FAILED` (G-03). The job alarm fires through `ExecutionsFailed`.
- **Allowlist half-done.** The retry converges (25.9, 25.11) through the planners, which read the pool state first.
- **Corrupted stored item or object.** It fails `parseContract` on read, and the request returns `500 INTERNAL_ERROR` with `errorCode: STORED_CONTRACT`. Nothing is rewritten.

## Testing Strategy

PBT applies to the pure core of this spec: geometry, lookup, zones, TAZ, projection, topology gates, access decisions, idempotency, version lineage, allowlist planning, the sweeper and the job guards. It does not apply to AWS wiring, netconvert itself or Fargate, which stay example-based, fixture-based or environment-dependent (`testing.md`).

### Layers

1. **Unit and example tests** (Vitest in `packages/geospatial` and `services/api`, pytest in `packages/geospatial/prep`). These give, per requirement, one happy path with explicit input and output and one invalid input that asserts the documented code. The edge cases in `testing.md` are covered for each route: missing field, wrong network revision, duplicate idempotency key, unauthorized caller, malformed payload and timeout.
2. **Property tests.** Properties 1 to 27, one test each.
3. **Handler integration tests (CI, no credentials).** Each Lambda handler runs with `APIGatewayProxyEventV2` fixtures against the in-memory ports, which implement DynamoDB condition expressions, transactions, TTL semantics and S3 `If-None-Match` / `If-Match`. These are the fixture-based boundary tests for each requirement. Among them:
   - two scenarios share one `source.osm.xml` (3.4)
   - existing objects and items are unchanged before and after a conflict (5.3)
   - fault injection after the S3 write (13.4)
   - members A and B (8.7)
   - membership removal (6.18, 22.12; the in-memory clock advances 60 s)
4. **SDK shape tests.** `aws-sdk-client-mock` asserts the exact commands the AWS adapters send:
   - `IfNoneMatch: '*'` on every immutable `PutObject`
   - `TransactWriteItems` with `attribute_not_exists` and the head condition (5.1)
   - the `KeyConditionExpression` of each list (17.3 to 17.5)
   - `ConsistentRead` on access reads
   - `ExpiresIn: 900` on presigning
   - no Scan anywhere (17.2)
5. **Python preparer tests with real netconvert** (`eclipse-sumo` in the root dev group, same SUMO version as the image):
   - the full fixture build passes every gate
   - the checksums of every artifact recompute (10.7, local variant)
   - `inStudyArea` marks buffer edges (2.5)
   - one fixture mutation per gate fails with the removed element's ID (9.9)
   - the source checksum failure paths (2.10)
   - lowered `maxNetworkEdges` (2.9)
   - an injected clock for the deadline (2.8)
6. **Fixture tests** (`pnpm --filter @simtj/geospatial test`):
   - `SHA256SUMS` matches (19.3, 28.6)
   - sizes stay under 10 MB and 1 MB (19.2, 28.7)
   - no `user=`, `uid=` or `changeset=` attribute in the decompressed extract (19.4, 28.8)
   - the Fixture_Boundary lies inside `SERVICE_REGION_BBOX_WGS84` (19.7)
   - the reference manifest and the zone manifest pass `parseContract` (19.5, 28.2)
   - `validateZones` accepts the zone fixture (28.4)
   - regenerating `zones.taz.xml` with `deriveZoneMemberEdges` and `writeTaz` is byte-identical, and on failure both checksums are printed (28.5)
7. **Static tests:**
   - browser-safety import graph of `packages/geospatial` (1.13)
   - no update or delete route under scenarios and zone sets (4.10, 26.24)
   - the route table matches the Permission column (6.10 to 6.14, 22.1, 25.1)
   - the pre-token bundle has no SDK import and no `process.env` read (24.5, 24.6)
   - the log-scan test over the captured output of the whole suite (18.5, 22.11, 25.20)

### Property test configuration

- Libraries: `fast-check` under Vitest and `hypothesis` under pytest. Neither is reimplemented.
- Budget: 100 runs per property, set only by the repo-scaffold `vitest.setup.ts` (`PBT_NUM_RUNS`, CI seed `PBT_CI_SEED`) and the root `conftest.py` profiles. No test passes `numRuns`, `seed` or `@settings`, which the WS-PBT check enforces. Property 8 meets "at least 1,000 points" by drawing 10 points per run, not by raising the budget.
- Property 10 runs netconvert once per example. With the generator limited to Sub_Portions inside the fixture, one example is expected to take 1 to 3 s. That is a hypothesis, measured and recorded in `PERFORMANCE.md`. If 100 examples exceed the CI time limit, the generator is narrowed to smaller boxes. The budget is not lowered.
- Generators come from `@simtj/contracts/testing` for shared shapes and from `@simtj/geospatial/testing` for geometry. They are bounded by Contract_Constants.
- Tagging:
  - TS: `describe('Feature: geospatial-persistence')`, test title `Property N: <title> (Validates: Requirements X.Y, …)`.
  - Python: the docstring starts `Feature: geospatial-persistence, Property N: <title>` and contains `Validates: Requirements X.Y`.
- A shrunk counterexample becomes a committed example test once fixed.

### Environment-dependent checks (dev only, human-run, recorded in `PERFORMANCE.md` and the PR)

| Check | Local alternative in CI |
|---|---|
| Full Zona Río preparation on Fargate: per-step durations and edge and junction counts (21.1); manifest checksums recomputed from S3 (10.7) | layer 5 local build |
| Spatial_Lookup benchmark: 10,000 points, p50 and p95, Feature_Index bytes (21.2), run on a stated machine | Property 8 on the fixture index |
| Pre_Token_Trigger p95 < 100 ms over ≥ 100 sign-in and refresh invocations (24.9) | Property 17 and the no-network test |
| G2: create a Zona Río study area, wait for `READY`, reload, compare `networkRevisionId` | handler integration test with a fake job port that runs the local preparer |
| Membership removal visible within 60 s with real tokens (6.18, 22.12) | layer 3 |

Every target in `PERFORMANCE.md` without a measurement is labelled "hypothesis" (21.3). Measured numbers are recorded with date, Environment and commit SHA.

### Negative checks (run once in a scratch worktree, recorded in the PR)

| Mutation | Expected failure |
|---|---|
| Swap `[lon, lat]` in `buildRoads` | fixture test: positions outside the service region; Property 9 |
| Remove the `junctions` step from `lookupFeature` | Property 8 |
| Drop the head condition from `writeVersion` | Property 4 |
| Return `FORBIDDEN` before the existence check in `decideAccess` | Properties 6 and 7 |
| Skip the escape in `writeTaz` | Property 22 |
| Allow `READY → FAILED` in the guard table | Property 27 |
| Add `ScanCommand` to an adapter | static test 17.2 |

## Cross-spec gaps found

| ID | Owner | Gap | Proposed resolution |
|---|---|---|---|
| X-01 | `data-contracts` | No field code for a zone covering more than `MAX_EDGES_PER_ZONE` edges. `OUTSIDE_FIXTURE_BOUNDARY` and `AREA_TOO_LARGE` are not in `FIELD_ERROR_CODES` (data-contracts gap list). | Add `ZONE_TOO_MANY_EDGES`, `OUTSIDE_FIXTURE_BOUNDARY` and `AREA_TOO_LARGE` to `FIELD_ERROR_CODES`. |
| X-02 | `data-contracts` | `Scenario` has no `networkRevisionId` (3.1, 3.2) and no `createdBy` (11.1). | Add both fields as required. This is cheaper before 1.0.0. |
| X-03 | `data-contracts` | Missing API contracts: `CreateStudyAreaRequest` (with a general `Polygon` boundary, so 1.8 reports at `/boundary`), `CreateScenarioRequest`, `CreateMembershipRequest`, `ApproveCandidateRequest`, `FixtureBoundaryResponse`, `ZoneSetPointer`, `DemandPointer` and its view, `PresignedArtifact`, `Page<T>` responses, and query contracts (`limit`, `cursor`, `zoneSetRevisionId`). | One contract PR before this spec's implementation. |
| X-04 | `data-contracts` | 16.3 refers to a request size bound that does not exist. | `MAX_REQUEST_BODY_BYTES` = 2,097,152, sized for 40 zones × 1,000 positions and 12,800 OD cells (hypothesis, checked with max-size builders). |
| X-05 | `data-contracts` | Top-level code `ROLE_CONFLICT` (409, not retryable) is missing. `AllowlistUser` has no `userStatus` (25.3). | Add both. |
| X-06 | `data-contracts` | `FeatureIndex`, `IdMapping`, `ConversionSettings` and `RoadsFeatureCollection` cross the Python → TypeScript boundary with no contract. | Adopt the shapes in Data Models. |
| X-07 | `2d-editor` | `validatePatchSet` takes a Network_Context built from `roads.geojson` (from/to junctions, bus permission, signal durations, stop edges), so `roads.geojson` needs those properties. Its issue codes are not in `ERROR_CODES` or `FIELD_ERROR_CODES` (2d-editor A-05). The `version` and `approval` roles cannot read `roads.geojson` (IR-005). | `roads.geojson` carries the properties in Data Models. The editor's codes get registered. IR-005 adds `GetObject` on `networkRevision/*/roads.geojson`. |
| X-08 | `2d-editor` | The Box_Validator is "exported", but no package is named. | The editor imports `validateStudyAreaBox` from `@simtj/geospatial`. |
| X-09 | `ai-planning-agent` | The Approval_Endpoint cannot find a proposal by `proposalId`, and `PlanningProposal` carries no `scenarioId` (A-15). | The planning worker writes `PROJECT#<projectId>` / `PROPOSAL#<proposalId>` with `requestId`, `scenarioId` and `resultS3Key` (GP-16). |
| X-10 | `synthetic-demand` | The Demand_Pointer keys and `GSI1` listing (GP-4), the Demand_Build status writes (GP-7) and the zone set prefix `zone-sets/` (not `zones/`, A-30 superseded). Orphaned `demand-builds/` inputs are not swept. | `synthetic-demand` adopts GP-4 and GP-7. Sweeping `demand-builds/` is a later IR-011 change if the measured volume warrants it. |
| X-11 | `simulation-lifecycle` (infra G-02) | The `prepare-network` entrypoint must call `python -m simtj_geoprep.task`. The image must contain `simtj_geoprep` and the fixture at `/opt/simtj/fixtures/zona-rio/`. The image SUMO version must equal the `eclipse-sumo` version pinned for CI. | `simulation-agent` adds the entrypoint and fixture copy. `geo-agent` supplies the package. |
| X-12 | `infrastructure-security` | Role changes this design needs: `Query` on `projects/index/GSI1` for `zone-set` and `demand-input` (GP-4); `UpdateItem` on projects for `project`, `zone-set` and `membership` (idempotency completion); DynamoDB `GetItem`/`PutItem`/`UpdateItem` limited by `dynamodb:LeadingKeys` `IDEMP#*` for `allowlist-admin` (12.1 covers its `POST` routes); `AdminListGroupsForUser` for `membership` with a lint exception (GP-11); `artifact-access` `GetObject` on `scenarioVersion/*/interventions.json`; `version` `GetObject` on `roads.geojson` (X-07); demand-switch routed to `version` (GP-6); the ★ routes (GP-12); `demand-build-failure` owner tag `geospatial-persistence`. | One IR batch from `geo-agent` before Wave 2 implementation. |
| X-13 | `repo-scaffold` / `infra-agent` (root manifests) | A new uv member `packages/geospatial/prep` (`simtj-geoprep`) and its `testpaths` entry; `eclipse-sumo` in the root dev group; pnpm catalog entries `proj4`, `geographiclib-geodesic`, `fast-xml-parser`, `ulid`, `esbuild`, the AWS SDK v3 clients and the presigner; `services/api` `build` bundles with esbuild into `dist/<componentId>/index.mjs`. | One serialized root-manifest PR. |
| X-14 | Requirements text | 2.11 and 4.3 conflict with `ERROR_CODE_TABLE` (GP-3). A-23 says D-14 is missing from `docs/AIDLC_SPEC_MAP.md`, but it is already there. | One-line amendments. |
| X-15 | `integrated-e2e` (infra G-12) | Asks the Pre_Token_Trigger to keep native groups for E2E users. | No change needed. The trigger already resolves native Role_Groups like any other user's (24.6). Confirmed here. |

## Risks and Mitigations

| ID | Risk | Mitigation |
|---|---|---|
| R-01 | Strict topology gates (`maxUnreachableEdgeShare` 0.0) reject real Zona Río one-way dead ends. | The share is a recorded Conversion_Settings value, and `highwayTypes` filtering is recorded in `extractionOptions`. The first fixture build measures the actual share. Any non-zero tolerance is a settings version bump, documented in the manifest. |
| R-02 | netconvert ID drift between SUMO versions breaks saved operations on a rebuilt network. | IDs are scoped to a revision. Every build gets a new `networkRevisionId`, and the Id_Mapping records provenance. CI and image share one pinned SUMO version (X-11). |
| R-03 | Preparation compute or the image entrypoint is late (X-11), so G2 has no runtime preparation. | Fallback: the reference build in `fixtures/zona-rio/reference/` is seeded as the only selectable study area, labelled as such, and G2 is reported as met only for that path. |
| R-04 | `headVersionId` contention returns `VERSION_CONFLICT` often under concurrent editing. | This is intended. The message names the current head so the editor can reload and rebase. |
| R-05 | The Feature_Index is too large for a fast first click. | Measured in 21.2. The fallback is a tiled Feature_Index (per-cell objects), which needs a contract change. |
| R-06 | The Pre_Token_Trigger throws or is slow, which blocks every sign-in. | The handler is pure with no network call, Property 17 covers it, p95 is measured (24.9) and the infra alarms fire on errors and p95. The bootstrap script can always recreate an Admin. |
| R-07 | Cognito `ListUsers` and admin-call quotas are exceeded by `GET /admin/users` (one `AdminListGroupsForUser` per user) or by the admin count. | The pool is Admin-created and small. Throttling maps to `RATE_LIMITED`. The call count per page is measured. `ListUsersInGroup` (GP-10) is the cheaper path if 14.33 is amended. |
| R-08 | A removed member keeps a presigned URL for up to 900 s. | Accepted and documented. Membership reads are uncached, so new URLs stop at once. |
| R-09 | Two Admins demote or disable each other at the same moment, and both pass the last-admin check. | Accepted (GP-10). The first-Admin script restores access. |
| R-10 | Property 10 is slow because it runs netconvert per example. | Measured. The generator is narrowed if needed, and the budget stays at 100. |
| R-11 | The fixture exceeds 10 MB once `network.net.xml` and the OSM extract are included. | Both are stored gzipped. The size is measured at the first build. If it is still over, `feature-index.json` and `roads.geojson` move out of `reference/` and are regenerated by consumers' test setup with `cli build-fixture`. |
| R-12 | Degree-space containment and tangent-plane distances differ from geodesic truth near the zone and tolerance boundaries. | At ≤ 10 km the error is far below the 15 m tolerance and below 1 cm for distances. A test against geographiclib measures this. All predicates are deterministic, so the browser and the server agree exactly. |
| R-13 | GP-8 takeover overwrites an object that a slow writer is about to reference. | The takeover requires that no `ScenarioVersion` item exists, that the object is older than 120 s (4× the Lambda timeout) and an `If-Match` on its ETag. The transaction's `attribute_not_exists` still guards the item. |
