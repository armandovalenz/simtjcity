# Changelog — @simtj/contracts and simtj-contracts

Every Contract `schemaVersion` change is recorded here with its reason
(Requirement 18.7). MINOR adds optional fields or enum members; MAJOR removes,
renames or retypes a field, or tightens a bound. The full compatibility policy
and the decision record behind these shapes are in `DECISIONS.md`.

`src/changelog.test.ts` asserts that every `CURRENT_SCHEMA_VERSION` value has an
entry here, so a new document Contract (or a version bump) cannot land without a
line in this file.

## 1.0.0

Initial release. Every document Contract starts at `1.0.0` (Requirement 18.1).
One line per document Contract — the contracts that carry `schemaVersion` because
they are written to S3 or DynamoDB, or published to MQTT (DC-9) — with why the
shape exists.

### Access and project

- **ProjectMembership** — membership item tying a user `sub` to a project, keyed
  for member-based access; carries `schemaVersion` to satisfy 18.1 (A-13).
- **Project** — project metadata; `createdBy` replaces the former owner field
  (A-14) and `deleting` is optional with no default so a stored project
  round-trips byte-exact (DC-18).
- **ProjectDeletionRecord** — the authoritative record of a project deletion
  request and its lifecycle, one valid shape per `status` (Requirement 26, A-26).

### Study area and network
- **StudyArea** — `failure` bounds tightened (reasons 50 to 5, ids per reason 100 to 16, reason length 500 to 100 via new `MAX_FAILURE_REASON_LENGTH`) so a worst-case FAILED item fits `MAX_METADATA_ITEM_BYTES` (DC-26). No version bump: 1.0.0 is unreleased.

- **StudyArea** — bounded study geography; `boundary` is an Axis_Aligned_Box
  (DC-4) and the status values are the producer's (DC-5), with `networkRevisionId`
  required iff `READY` and `failure` iff `FAILED`.
- **NetworkRevisionManifest** — immutable network-revision build record,
  including `idMappingS3Key` and the DC-11 network keys.
- **NetworkIdIndex** — the OSM→SUMO edge/junction id index for a network
  revision, preserving ID provenance.

### Zones and demand

- **ZoneSet** — the set of Admin-drawn demand zones for a network revision
  (RF-17).
- **ZoneSetManifest** — immutable zone-set build record (RF-18, RF-28).
- **DemandRequest** — synthetic-demand build inputs; stored as `inputs.json` in
  S3, so it carries `schemaVersion` (DC-9).
- **DemandBuild** — demand build state and result; `failure.details` is an
  optional strict object for the synthetic-demand counts and tool name (DC-10),
  and `failure.code` accepts the DEMAND_* codes (DC-2).
- **DemandOdInputs** — the `od-inputs.json` artifact (`odInputs` role): Traffic_Inputs,
  OD_Matrix and the *applied* Time_Profile, which is required here (synthetic-demand
  gap X-01). Same RF-19, RF-20, RF-21 and `OD_BUS_NOT_ALLOWED` behaviour as `DemandRequest`.
- **DemandPointer** — the DynamoDB pointer to a demand revision (gap X-01); `READY`
  carries `manifestS3Key` and `manifestChecksum`, `FAILED` carries only
  `failure.code`; `synthetic` and `dataLabel` are literals. `DemandPointerView`
  is unchanged.
- **PerClassCounts** (embedded, no `schemaVersion`) — registered as its own Contract:
  one non-negative count per `VehicleClass`, no `bus` key. The shape was already
  used by `failure.details.byVehicleClass` and `odTotalsByVehicleClass`; no
  existing document changes (gap X-01).
- **DemandRevisionManifest** — immutable synthetic demand build record; `synthetic`
  is fixed to literal `true` for major version 1 so no document can describe
  demand as observed (Requirement 17.6, product truthfulness rule 1).

### Scenario and patch set

- **Scenario** — a named line of versions over one study area.
- **ScenarioVersion** — one immutable saved state; `status` is the single value
  `READY` (DC-6) and the id is the `v000001` form (D-05), referenced as
  `scenarioVersionId` elsewhere (D-04).
- **PatchSet** — the change document of a scenario version; carries
  `baseNetworkRevisionId` tying operations to an exact network revision (19.6).

### Run, events and trajectories

- **Run** — one SUMO execution's state; `createdBy` is required so `authorize()`
  can compute `isRunCreator` for `run.cancel` (DC-7).
- **ResultManifest** — the authoritative record of a finished run; RF-08 ties
  `metricsKey`/`trajectoryKeys`/`artifactChecksums` to `SUCCEEDED` and requires
  the SIMULATED and SYNTHETIC_DEMAND labels, and `sumoVersion` rejects
  placeholders (10.9).
- **RunMetrics** — the five D-02 metrics as finite, non-negative numbers with a
  fixed unit map.
- **RunEvent** — the MQTT run-event union discriminated by `type`; `run.stage`
  carries `fromStatus`/`toStatus` lifecycle values checked against the transition
  table (A-05, RF-09), replacing the free-text `stage` field.
- **TrajectoryChunk** — a bounded chunk of replay frames per vehicle (RF-10);
  over-limit bound fixtures are committed as recipes (DC-23).

### Comparison and AI

- **ComparisonResult** — the deterministic baseline-vs-candidate comparison with
  its comparability gate and metric deltas; `labels` carry SIMULATED and
  SYNTHETIC_DEMAND for major version 1.
- **PlanningProposal** — an AI planning proposal; `requiresUserApproval` is the
  literal `true`, candidates reuse the `PatchSet` operation schemas (RF-14), and
  it carries `baseNetworkRevisionId`.
- **EvaluationReport** — an AI evaluation report citing computed metrics;
  `numericDeltasSource` is the literal `computed-tool`, `comparable: false` forbids
  findings, and at least one `limitations` entry starts with
  `SYNTHETIC_DEMAND_LIMITATION` (RF-13).
- **Demand draft fixtures** — `valid`, `zone-has-no-sink` and `zone-has-no-source`
  now carry the Traffic_Inputs that give the Surrounding_Zone its source/sink role
  (D-14, DC-28). Fixture-only; no schema change.

### Geospatial persistence (gaps X-02, X-03, X-06; DC-25)
Added before 1.0.0 ships, so these are part of the initial release rather than a
MINOR or MAJOR change to a published version.
- **Scenario** — `networkRevisionId` (the revision every version of the scenario
  is built on) and `createdBy` (Cognito `sub`, audit only) are now required (X-02).
- **ZoneSetPointer** — the DynamoDB pointer to an immutable zone set manifest;
  `status` is the single value `READY` (X-03).
- **ConversionSettings** — `conversion-settings.json`: projection, buffer,
  highway filter, netconvert options and version, and transit headway sources
  (X-06).
- **IdMapping** — `id-mapping.json`: OSM to SUMO edge, junction and transit stop
  mapping; `provenance` is a discriminated union, and a `GENERATED` entry
  requires a `reason` (X-06).
- **FeatureIndex** — `feature-index.json`: the 50 m grid index over edges and
  junctions of one network revision (X-06).

### Web shell gaps (web-shell-auth G-1, G-2, G-3; DC-29)
Added before 1.0.0 ships. Neither addition carries `schemaVersion`, so no
document version moves.
- **ProjectPage** — response view of `GET /projects`: `{ items: Project[],
  nextCursor }`, `items` bounded by `MAX_PAGE_LIMIT` (G-1, X-03).
- **AllowlistUserPage** — response view of `GET /admin/users`:
  `{ items: AllowlistUser[], nextCursor }`, same bounds (G-1, X-03).
- **PRECOMPUTED** — data label of a run record seeded from a stored run
  (infrastructure-security A-09). Exported next to `SIMULATED` and
  `SYNTHETIC_DEMAND`, not part of `DATA_LABELS` (G-2).
- **AMBIGUOUS_EMAIL** — `fieldErrors` code on `/email` under `VALIDATION_ERROR`
  when more than one user has the email (web-shell-auth 18.14,
  geospatial-persistence 22.8). Joins `FIELD_ERROR_CODES` (19 codes) and so
  `FIELD_ERROR_ENTRY_CODES`; non-retryable, not a top-level code (G-3).
### Simulation lifecycle (gaps X-01, A-03, A-13; DC-30)
Added before 1.0.0 ships, so these are part of the initial release rather than a
MINOR or MAJOR change to a published version.
- **Run** — optional `measurements` (wall-clock, queue and estimated cost, with
  `costIsEstimate` fixed to `true`), `resultManifestChecksum` and `cancelRequestedAt`
  (A-03). `CreateRunRequest` gains optional `telemetry` (X-01).
- **ResultManifest** — now requires `sumoConfigChecksum`, `routability` (totals and
  `byVehicleClass`, never `bus`, with the RF-25 balance rules), `teleportCount`,
  `vehicleCounts`, `stageTimings` and `candidateIdMapKey`; `unroutableTripsKey` is
  optional (A-03, A-13).
- **RunInputManifest** — `inputs/run-input.json`, the API's hand-off to the runner:
  run identity, seed, duration, limits and one verified artifact per role (RF-28).
- **CandidateIdMap** — `candidate-id-map.json`: the IDs a patch set removed, added,
  reversed or regenerated, with the operations that caused them.
- **UnroutableTrips** — `unroutable-trips.json`: the sorted IDs of the demand trips the
  candidate network could not route.
- **RunnerFailureReport** — `runner-failure.json`: why the runner exited 2 to 6, as a
  failure category, an error code and a detail code.
- **RunResultsView** (view) — the run, its manifest and presigned download URLs.
- Constants `DEFAULT_RUN_SEED`, `DEFAULT_RUN_DURATION_SECONDS`,
  `DEFAULT_TRAJECTORY_SAMPLE_SECONDS`, `TRANSIT_BUS_LENGTH_METERS`, `RUN_STATUS_RANK`;
  Key_Builder `runOutputKey` / `run_output_key`.
### Comparison, playback and realtime gaps (scenario-comparison CR-03 to CR-07, CR-13; 3d-playback A-01, X-02, A-16, X-07; realtime-mqtt X-17; DC-31)
Added before 1.0.0 ships, so these are part of the initial release rather than a
MINOR or MAJOR change to a published version.
- **EdgeMetrics** — per-edge `meanSpeedMps`, `meanWaitingTimeSeconds` and
  `occupancyPercent`, keyed by `networkRevisionId`, with unique `edgeId` (3d-playback
  A-01). The shape only: the SUMO `edgeData` output, the manifest entry and the
  presigned URL belong to `simulation-lifecycle` (X-02).
- **ComparisonResult** — `deltas[].deltaPercent` is now bounded by `MAX_DELTA_PERCENT`
  (1e15) and a delta gains the optional `deltaPercentReason` (`ZERO_BASELINE` or
  `OUT_OF_RANGE`). A percentage that is not finite or exceeds the bound is `null` with
  `OUT_OF_RANGE`, never clamped (CR-04).
- **CreateComparisonRequest** (request), **ComparisonSummary** and
  **ComparisonListResponse** (views) — the comparison service's body and list page
  (CR-03, CR-06). The list uses `nextToken`.
- Constants `COMPARISON_ALGORITHM_VERSION`, `DEMAND_COMPARABILITY_FIELDS`,
  `LIMITATION_CODES` (`COMPARISON_LIMITATION_CODES` stays as a deprecated alias),
  `DELTA_PERCENT_REASONS`, `MAX_COMPARISON_LIST_PAGE`, `MAX_LINEAGE_DEPTH`,
  `MAX_DELTA_PERCENT`, `MAX_OCCUPANCY_PERCENT`, `PROJECT_ITEMS_PK_ATTRIBUTE`.
- `FIELD_ERROR_CODES` gains `RUN_PROJECT_MISMATCH`, `RUN_NOT_SUCCEEDED`,
  `DEMAND_REVISION_NOT_DIFFERENT` and `COMPARABILITY_MISMATCH` (23 codes).
- TypeScript: `RunId` type and `bboxWgs84Arbitrary` in `@simtj/contracts/testing`.
  Python: the package root now exports `MAX_MQTT_PAYLOAD_BYTES`,
  `MAX_TELEMETRY_VEHICLES`, `MAX_SUMO_ID_LENGTH`, `SERVICE_REGION_BBOX_WGS84`,
  `to_wire`, `to_error_envelope`, `ContractIssues`, `canonical_json` and
  `PROJECT_ITEMS_PK_ATTRIBUTE`.

### Playback gaps (3d-playback X-01, X-02; DC-32)
- **ResultManifest** — optional `trajectoryChunks` (`chunkIndex`, `startSimTimeSeconds`,
  `endSimTimeSeconds`, one per trajectory key, ordered, non-overlapping, within
  `durationSeconds`) so playback fetches only the window it needs, and optional
  `edgeMetricsKey` (the `EdgeMetrics` document, checksummed on a SUCCEEDED manifest). Old
  manifests still parse; no version bump while 1.0.0 is unreleased.
- **RunResultsView** — shape unchanged; `urls` may list the edge metrics file, so
  `MAX_RESULT_URLS` is now 10,001.
### AI request contracts, report additions and page contracts (scenario-comparison CR-13, G-08; ai-evaluation-agent X-02; ai-planning-agent; DC-33)
- **RunPage**, **ScenarioPage** (views) — `{ items, nextCursor }` for the runs-by-scenario
  and scenarios lists. The page field is `nextCursor` (G-09), like every list route.
- **CreateEvaluationRequest** (request), **EvaluationRequestAccepted**,
  **EvaluationRequestView** (views) — the evaluation request routes, with status couplings
  and `insufficientRuns`/`usage`. **PlanningRequestAccepted**, **PlanningRequestView**
  (views) — the planning request routes.
- **EvaluationReport** — optional `numericDeltasRef`, `goal`, `locale`, `scenarioVersionIds`,
  `comparabilityNotes`, `caveats`, `recommendation`, `modelId`, `promptVersion`,
  `toolSetVersion`; **EvaluationFinding** — optional `outcome`. `checkReportAgainstComparison`
  compares a present `outcome`. Earlier reports still parse; no version bump while 1.0.0 is
  unreleased.
- **PlanningProposal** — optional `locale`; **PlanningCandidate** — optional `risks` and
  `expectedDirection`.
- Constants `MAX_REPORT_TEXT_LENGTH`, `MAX_CAVEATS`, `MAX_AI_VERSION_STRING_LENGTH`,
  `MAX_INSUFFICIENT_RUNS`, `MAX_AI_ATTEMPTS`, `MAX_AI_TOKENS`, `MAX_AGENT_LATENCY_MS`,
  `MAX_RISKS`, `GOAL_METRIC`, `EVALUATION_REQUEST_STATUSES`, `PLANNING_REQUEST_STATUSES`,
  `INSUFFICIENT_RUN_REASONS`, `EVALUATION_SUGGESTED_ACTIONS`, `EXPECTED_DIRECTIONS`.
  Arbitraries for the new contracts in `@simtj/contracts/testing`.
### Contracts wave 6: product-agent prerequisites and 2d-editor views (ai-planning-agent A-06, A-14, G-12; ai-evaluation-agent A-02, X-08; 2d-editor G-03; DC-34 to DC-36)
- **CreateScenarioResponse**, **ZoneSetWithManifest** (views) — `{ scenario, version }` and
  `{ pointer, manifest }`. **StudyAreaPage**, **ZoneSetPage**, **DemandRevisionPage** (views) —
  `{ items, nextCursor }` for the study-area, zone-set and demand-revision lists. No
  `schemaVersion` of an existing contract moves.
- `FIELD_ERROR_CODES` gains `SIGNAL_CYCLE_OUT_OF_RANGE`, `TRANSIT_ROUTE_UNROUTABLE`,
  `TOPOLOGY_DEAD_END`, `INVALID_OPERATION_TARGET` and `TRIPS_MAY_REROUTE`.
- Constants `PLANNING_FAILURE_CATEGORIES` and `EVALUATION_FAILURE_CATEGORIES` (TypeScript,
  generated JSON, Python re-export). Key builder `evaluationReportKey` / `evaluation_report_key`
  (`projects/{projectId}/ai/evaluations/{reportId}/report.json`; not yet an `S3KeyKind`, DC-34).
- **Behavior change:** a missing required enum is now `REQUIRED` in TypeScript, as it already was in
  Python (it was `INVALID_ENUM` in TypeScript). An unknown value is still `INVALID_ENUM`.
- Python `simtj_contracts.strategies` (Hypothesis, test support). Shared fixtures
  `fixtures/wording/banned-wording.json` and `fixtures/network/ed1-twin-pairs.json`.
- **Wave 7 (DC-37 to DC-39), no `schemaVersion` moves.** `evaluationReport` is now an `S3KeyKind`
  (`parseKey` recognises `projects/{projectId}/ai/evaluations/{reportId}/report.json`; `infra-agent`
  must add its ownership row). `will cut` added to the en-US banned wording. `simtj_contracts`
  re-exports every `MAX_*`/`MIN_*` bound, `PLANNING_*`, `ID_PATTERNS`, `PERMISSION_MATRIX`,
  `PERMISSIONS`, `ROLES`, `D02_METRICS` and `CURRENT_SCHEMA_VERSION`. New shared fixture
  `fixtures/idempotency/request-hash.json`. `AI_OUTPUT_INVALID` and `INVOKE_FAILED` not added (DC-39).
- **DC-40, no `schemaVersion` moves.** New shared fixture `fixtures/wording/winner-wording.json`
  (Winner_Wording_List, integrated-e2e R-EV-2).
### Network geometry (contracts-network-geometry, requirement 28, DC-41)
- **NetworkGeometry** — new document `network-geometry.json` per network revision: every lane
  (`shape`, `widthMeters`, `speedMps`, `allow`, `lengthMeters`), every turn movement along its
  internal lane (`direction`, `state`, `tlsId`, `tlsLinkIndex`) and every junction (`type`,
  `position`, closed `shape` or `null`, `signalized`, `tlsId`), so the 2D editor can draw the network
  as SUMO understands it. Starts at 1.0.0, no existing `schemaVersion` moves.
- `NETWORK_ARTIFACT_ROLES` gains the optional role `networkGeometry` (a manifest without it stays
  valid). `S3KeyKind` gains `networkGeometry`; key builder `networkGeometryKey` /
  `network_geometry_key` (`.../revisions/{networkRevisionId}/network-geometry.json`).
- Constants `MAX_NETWORK_GEOMETRY_LANES`, `MAX_NETWORK_GEOMETRY_CONNECTIONS`,
  `MAX_NETWORK_GEOMETRY_JUNCTIONS`, `MAX_NETWORK_GEOMETRY_BYTES`, `MAX_LANES_PER_EDGE`,
  `MAX_LANE_WIDTH_METERS`, `MAX_LANE_LENGTH_METERS`, `MAX_SUMO_VCLASSES`, `MAX_TLS_LINK_INDEX`; lists
  `SUMO_VEHICLE_CLASSES`, `NETWORK_JUNCTION_TYPES`, `CONNECTION_DIRECTIONS`, `CONNECTION_STATES`.
### Network quality (contracts-network-geometry, DC-42)
- **ConversionSettings** — optional `qualityGates` (`maxVehicleComponents`, `maxDeadEndShare`,
  `minNameCoverage`, `maxServiceEdgeShare`, `maxExtentToBoxDiagonalRatio`; an absent threshold means
  the gate is off) and optional `extractRules` (`clipWaysToBufferPlusNodes`, `excludedServiceValues`,
  optional `roadGapBoundMeters`). Records settings 1.3.0 of geospatial-persistence.
- **NetworkRevisionManifest** — optional `quality` (`vehicleComponents`, `deadEndShare`,
  `nameCoverageAll?`, `nameCoverageStudy?`, `serviceEdgeShare`, `extentRatio`, `edges`, `lengthKm`).
- Constants `MAX_QUALITY_COMPONENTS`, `MAX_QUALITY_RATIO`, `MAX_ROAD_GAP_METERS`,
  `MAX_NETWORK_LENGTH_KM`. All additions are optional, so every existing revision stays valid; no
  `schemaVersion` moves (DC-25, DC-41 precedent).
### Default synthetic demand (contracts-default-demand, requirement 29, DC-43)
- **DefaultDemandInputs** — new document: the inputs object of a default demand build
  (`networkRevisionId`, `zoneSetRevisionId`, `assumptionsVersion`, `internalZoneId`, and the
  Gateway_Edge list with `edgeId`, `zoneId`, `direction` `IN`, `OUT` or `BOTH`). It holds no volume.
  Starts at 1.0.0, no existing `schemaVersion` moves.
- **ZoneSetManifest, ZoneSetPointer, DemandBuild, DemandPointer, DemandPointerView,
  DemandRevisionManifest** — optional `origin` (`DEFAULT` or `USER`; absent means `USER`) and optional
  `assumptionsVersion`, coupled by RF-37. On the three carriers with `createdBy`, a `DEFAULT` document
  has the system actor (`SYSTEM_ACTOR_ID`, the nil UUID) as `createdBy`; `createdBy` keeps its UUID
  type. `DemandRevisionManifest.assumptions.defaultProfile` is optional and present exactly when
  `origin` is `DEFAULT` (RF-38).
- **StudyArea** — optional `defaultDemand` (the new `DefaultDemand` view: `status` `PENDING`,
  `BUILDING`, `READY` or `FAILED`, `assumptionsVersion`, `zoneSetRevisionId`, `demandRevisionId`,
  `failure`), valid only when `status` is `READY`. `DefaultDemand` is also the response of
  `POST /projects/{projectId}/areas/{areaId}/default-demand`.
- Error codes `DEFAULT_DEMAND_NO_GATEWAYS` (422) and `DEFAULT_ZONE_SET_INVALID` (500), neither
  retryable. Constants `DEFAULT_DEMAND_ASSUMPTIONS_VERSION`, `DEFAULT_DEMAND_SEED`, `DEMAND_ORIGINS`,
  `DEFAULT_DEMAND_STATUSES`, `GATEWAY_DIRECTIONS`, `SYSTEM_ACTOR_ID`, `ASSUMPTIONS_VERSION_PATTERN`; key
  function `defaultDemandIdempotencyKey` / `default_demand_idempotency_key`.
  All additions are optional or new, so every existing document stays valid; no `schemaVersion`
  moves (DC-25, DC-41, DC-42 precedent).
### 3D scene gaps (3d-sumo-scene Requirements 5 and 14.2; DC-44)
- **SignalStateChunk** — new document `signal-states-NNNN.json.gz`: the SUMO traffic-light states of one
  simulation-time window as a change list per signalized junction (`tlsId`, `linkCount`, `initial`,
  `changes[]`), with strictly increasing change times inside `(startSeconds, endSeconds]`, state strings of
  `linkCount` link-state characters, no repeated state and a unique `tlsId` per chunk.
- **ResultManifest** — optional `signalStateKeys` (absent: not recorded; empty: exported, no signalized
  junction), `signalStateChunks` (one window per key, ordered, non-overlapping, within `durationSeconds`) and
  `inputSummary` (`transitRouteCount`, `signalizedJunctionCount`); a SUCCEEDED manifest checksums every
  signal key. `artifactChecksums` is now bounded by `MAX_ARTIFACT_CHECKSUMS` (10,101) instead of
  `MAX_TRAJECTORY_KEYS`. Old manifests still parse; no version bump while 1.0.0 is unreleased.
- **RunResultsView** — shape unchanged; `urls` may list the signal-state keys, so `MAX_RESULT_URLS` is now
  10,101.
- Constants `SIGNAL_CHUNK_SECONDS`, `DEFAULT_SIGNAL_HEAD_LIMIT`, `MAX_SIGNAL_STATE_KEYS`,
  `MAX_SIGNALS_PER_CHUNK`, `MAX_SIGNAL_CHANGES_PER_CHUNK`, `MAX_SIGNAL_CHUNK_BYTES` (starting hypotheses),
  `MAX_TLS_LINK_COUNT`, `MAX_ARTIFACT_CHECKSUMS`, and Python `CONNECTION_STATES`. Key_Builder
  `signalStateChunkKey` / `signal_state_chunk_key`. New `DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT`
  (`default-demand-1.1.0`); `DEFAULT_DEMAND_ASSUMPTIONS_VERSION` stays `default-demand-1.0.0` until
  `packages/demand` has the `1.1.0` table, and both versions are valid.

### Default profile motorcycle (DC-44 addendum)
- **DemandRevisionManifest** — `assumptions.defaultProfile.vehicleClassSplit` accepts an optional
  `motorcycle` share (the sum-to-1 check includes it) and `defaultProfile` an optional
  `motorcycleVehiclesPerHour`. Both are valid only when `assumptionsVersion` is `default-demand-1.1.0` or
  later. MINOR-compatible: optional fields, no `schemaVersion` change, existing fixtures unchanged.
### Live telemetry carries every vehicle (DC-45, ADR-013)
- **TelemetrySample** — required `part` (1-based) and `partCount` so one sample can be split across several
  `run.telemetry` events that share the sim time; RF-41 requires `part` ≤ `partCount`, reported at `/part`
  (`/sample/part` on the event). Both are bounded by the new `MAX_TELEMETRY_PARTS` (80).
- **TelemetryVehicle** — optional `vehicleType`, the open `^[a-z][a-z0-9_]{0,31}$` pattern of `TrajectoryChunk`;
  optional so a message without it still parses and the browser draws a generic marker.
- **Constants** — `MAX_TELEMETRY_VEHICLES` (200) is removed. `MAX_TELEMETRY_VEHICLES_PER_PART` (260) replaces it,
  sized so a worst-case part serializes to 119,208 bytes. `MAX_MQTT_PAYLOAD_BYTES` rises from 65,536 to 131,072
  (the AWS IoT Core limit). The Python root exports the two new names in place of the old one.
- Breaking for consumers of the old name and for any producer or consumer that builds a `TelemetrySample`
  without `part`/`partCount`. No `schemaVersion` change while 1.0.0 is unreleased.
### Default demand 1.1.0 activated (DC-44 follow-up)
- `DEFAULT_DEMAND_ASSUMPTIONS_VERSION` is now `default-demand-1.1.0` (was `1.0.0`); `DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT`
  remains as an alias. No schema change and no `schemaVersion` bump; both versions stay valid under
  `ASSUMPTIONS_VERSION_PATTERN`. New default builds are labeled `1.1.0`.


### Sidewalk geometry (sidewalk-geometry proposal C-1; DC-46)
- **SidewalksFeatureCollection** — the `sidewalks.geojson` document of one network revision:
  decorative sidewalk lines and mapped crossings for the 3D pedestrian layer. `visualOnly` is
  the literal `true` and `dataLabel` the literal `DECORATIVE_SIDEWALKS`. A feature's `source` is
  `DERIVED_OFFSET`, `OSM_SIDEWALK_TAG`, `OSM_FOOTWAY` or (crossings only) `OSM_NODE`, and the
  source decides the kind, geometry type, ID prefix (`sw:`, `fw:`, `cr:`) and properties.
- Constants `MAX_SIDEWALK_FEATURES`, `MAX_SIDEWALK_FEATURE_ID_LENGTH`,
  `MAX_SIDEWALK_OFFSET_METERS`, `MAX_OSM_TAG_VALUE_LENGTH`; key builder `networkSidewalksKey`
  (`network_sidewalks_key` in Python); arbitrary `sidewalksFeatureCollectionArbitrary`.

### Transit stop catalog (DC-48)
- **TransitStopCatalogManifest** — `manifest.json` of one citywide stop catalog: the version
  (`transit-stops-<12 hex>`), the route catalog it was cut from, `spacingMeters` (100 to 2000),
  `method` `ALONG_ORIGINAL_LINE`, counts, a checksum per file, `dataLabel` `SYNTHETIC_STOPS`, and
  the source attribution and license status of the drawn map.
- **TransitStopCatalogStops** — `stops.geojson`: Point features with `stopId`
  (`cstop-<routeKey>-<nnn>`), `routeId`, `sequence`, `distanceAlongMeters` and `terminal`.
- Constants `MIN_STOP_SPACING_METERS`, `MAX_STOP_SPACING_METERS`, `MAX_STOP_CATALOG_ROUTES`,
  `MAX_STOP_CATALOG_STOPS`, `MAX_STOP_CATALOG_STOP_ID_LENGTH`, `MAX_CATALOG_ROUTE_ID_LENGTH`,
  `MAX_CATALOG_LINE_METERS`; patterns `TRANSIT_STOP_CATALOG_VERSION_PATTERN`,
  `CATALOG_ROUTE_ID_PATTERN`, `CATALOG_STOP_ID_PATTERN`, `CATALOG_BASE_ROUTE_ID_PATTERN`; keys
  `transitCatalogOriginalRoutesKey`, `transitStopCatalogManifestKey`, `transitStopCatalogStopsKey`.
## 1.1.0
- **ConversionSettings** — optional `transitCatalog` provenance (`catalogVersion`,
  `stopCatalogVersion`, `spacingMeters`), optional `excludedCatalogRoutes` (`catalogRouteId` and
  one of four `CATALOG_*` reasons), headway source `CATALOG_DEFAULT`, and a base `routeId` may be
  `catalog-route-<catalogRouteId>` (DC-48). MINOR: 1.0.x documents still parse. A reader built
  before this change rejects the new enum member and the new fields, so producers must not write
  them until consumers are rebuilt.
- **IdMapping** — a transit stop may carry `catalogRef` (`stopCatalogVersion`, `stopId`). From
  1.1.0 a stop with empty `osmRefs` must have a `catalogRef` (`REQUIRED` at
  `/transitStops/{k}/catalogRef`); 1.0.x documents are exempt, so existing ones still parse (DC-48).
- **NetworkRevisionManifest** — new optional artifact role `sidewalks` (the
  `sidewalks.geojson` of the revision, DC-46). MINOR: 1.0.x manifests, which never list the
  role, still parse, and a manifest without it means the revision has no sidewalk data. A
  reader must not treat that as an error. The other nine roles (including `networkGeometry`, DC-41) are unchanged.

- **PatchSet** — two new operation types, `ADD_TRAFFIC_SIGNAL` and `REMOVE_TRAFFIC_SIGNAL`
  (strict `{opId, type, junctionId}`), with target key `signalProgram` + `junctionId` so one
  junction cannot carry both (`CONFLICTING_OPERATIONS`) (DC-56). MINOR: a 1.0.x patch set still
  parses. A reader built before this change rejects the new types, so deploy consumers before
  producers. `OperationSchema` is shared, so `PlanningProposal` candidates and the Helper
  proposal actions accept the new types without a version of their own.
- **PlanningProposal** — optional `origin` (`PLANNING_REQUEST` or `HELPER_CHAT`) and `goal` now
  optional, coupled by RF-14b: `goal` is present exactly when `origin` is absent or
  `PLANNING_REQUEST`, and a `HELPER_CHAT` proposal has exactly one candidate with
  `validated: true` (DC-55). MINOR: a 1.0.x proposal (no `origin`, with `goal`) still parses
  unchanged. The TypeScript and Python type of `goal` widens to optional, so every reader of
  `proposal.goal` must narrow it. A reader built before this change rejects a stored `origin` as
  undeclared, so the Helper_API must not write a Helper proposal until its readers are rebuilt.
### AI Helper chat and memory (DC-49)
- **HelperChatRequest** (request), **HelperChatResponse** (view) — one chat turn with the
  planning product agent's Helper extension, read-only in slice 1. The reply carries
  `citations`, a closed `uiActions` union (`highlightTransitRoutes`) and `disclosure: "AI"`.
  **HelperChatContext** (embedded) — the editor selection and active tool.
- **HelperMemoryRecord** (embedded), **HelperMemoryListRequest** (request),
  **HelperMemoryListResponse** (view), **HelperMemoryClearRequest** (request),
  **HelperMemoryClearResponse** (view) — list and clear the caller's long-term memory in one
  project. Memory is `contextOnly: true`.
- Constants `MAX_HELPER_MESSAGE_LENGTH`, `MIN_HELPER_SESSION_ID_LENGTH`,
  `MAX_HELPER_SESSION_ID_LENGTH`, `MAX_HELPER_ID_LIST`, `MAX_HELPER_CITATIONS`,
  `MAX_HELPER_UI_ACTIONS`, `MAX_HELPER_MEMORY_TEXT_LENGTH`, `MAX_HELPER_MEMORY_ID_LENGTH`,
  `MAX_HELPER_MEMORY_PAGE`, `HELPER_DISCLOSURE`, `HELPER_ACTIVE_TOOLS`,
  `HELPER_UI_ACTION_TYPES`, `HELPER_CITATION_SOURCES`, `HELPER_CITATION_TYPES`,
  `HELPER_MEMORY_KINDS`, `HELPER_MEMORY_CLEAR_SCOPES`. Arbitraries in
  `@simtj/contracts/testing`. Additive: no existing contract changes, no `schemaVersion` moves.

### Access: `helper.use` permission (DC-50)

No `schemaVersion` change. `PERMISSIONS` gains `helper.use` (23 permissions), a
Write_Permission granted to `simtj-admin` and `simtj-scenario-admin` only. It gates AI Helper
chat and memory list and clear. MINOR for consumers that enumerate permissions: an exhaustive
`Record<Permission, ...>` needs the new key.
### AI Helper scenario context (DC-51)
No `schemaVersion` change (the Helper contracts are unversioned, DC-9).
- **HelperChatRequest** — new optional `scenarioId`; required whenever `scenarioVersionId` is
  present (`INVARIANT_VIOLATED` at `/scenarioId`). MINOR for new clients; a request that sent
  `scenarioVersionId` alone is now rejected.
- **HelperChatResponse** citations — six new members of the `type` union: `scenario`,
  `scenarioVersion`, `demandRevision`, `zoneSet`, `run`, `metric`. A `metric` citation carries a
  D-02 `metric` and a `runId`, and its `source` is only `RESULT_MANIFEST`. Existing citations
  parse unchanged.
- `HELPER_CITATION_SOURCES` gains `SCENARIO`, `SCENARIO_VERSION`, `DEMAND_REVISION`,
  `ZONE_SET`, `RUN`, `RESULT_MANIFEST`; `HELPER_CITATION_TYPES` gains the six type names.
  Memory is still not a source.
### AI Helper replay context (DC-52)
No `schemaVersion` change (request views carry none, DC-9). `HelperChatRequest` gains optional
`runId`; `HelperChatContext` gains optional `playback` (`HelperPlaybackContext`: `mode`, `view`,
`simTimeSeconds`, `durationSeconds`, `playbackRate`, `paused`, `layers`, optional
`followedVehicleId`). `runId` requires `scenarioId`; `playback` requires `runId`. Both are
`INVARIANT_VIOLATED`. A request without either field parses as before. New constants
`HELPER_PLAYBACK_MODES`, `HELPER_PLAYBACK_VIEWS`,
`HELPER_PLAYBACK_LAYERS` and the bounds `MAX_HELPER_PLAYBACK_LAYERS`,
`MIN_HELPER_PLAYBACK_RATE` (0.25) and `MAX_HELPER_PLAYBACK_RATE` (16). No new citation type: no
per-time-step series exists to cite.
### AI Helper selected signals and map focus (DC-53)
No `schemaVersion` change (request and view shapes carry none, DC-9). `HelperChatContext` gains
optional `selectedSignalIds` (SUMO traffic-light IDs, at most `MAX_HELPER_ID_LIST`) and optional
`focus` (`HelperMapFocus`: `center`, `zoom`, optional `bearing`, `pitch` and `bounds`).
`networkRevisionId` is now also required when a signal is selected or a focus is present
(`INVARIANT_VIOLATED`). `HelperCitation` gains the `trafficSignal` type (`NETWORK_REVISION` or
`PATCH_SET` source only). New constants `HELPER_SIGNAL_CITATION_SOURCES`,
`MAX_HELPER_FOCUS_ZOOM` (24), `MAX_HELPER_FOCUS_BEARING` (360), `MAX_HELPER_FOCUS_PITCH` (85) and
`MAX_HELPER_FOCUS_SPAN_DEGREES` (0.2). A request without the new fields parses as before.
### Access: `helper.use` granted to all roles (DC-54)
No `schemaVersion` change. `helper.use` is now `ALLOW` for `simtj-scenario-runner` and
`simtj-player` as well. Consumers that asserted a Runner or Player `DENY` must update.
### AI Helper scenario edit proposals (DC-55)
Only `PlanningProposal` moves to `1.1.0` (above). `HelperChatResponse` is a view and carries no
`schemaVersion` (DC-9), so it has no version to raise; its change is the new action member below.
- **HelperChatResponse** — `uiActions` gains `reviewScenarioProposal`
  (`HelperReviewScenarioProposalAction`): `proposalId`, `candidateId`, `scenarioId`,
  `sourceScenarioVersionId`, `networkRevisionId`, 1 to `MAX_HELPER_PROPOSAL_OPERATIONS` operations,
  `rationale`, `assumptions`, optional `risks`, optional `computedChange`, and the literals
  `requiresUserApproval: true`, `validated: true`, `simulated: false`. At most one per reply
  (`INVARIANT_VIOLATED` at `/uiActions/{i}` of the second). A client built before this change
  rejects the unknown `type` (DC-49), so ship the schema before the agent change.
- **HelperAgentChatResponse** (view, new) — agent to Helper_API only: the same fields with
  `uiActions` of `highlightTransitRoutes` or `proposeScenarioEdit` (`HelperProposeScenarioEditAction`:
  operations, text, optional `computedChange` and `expectedDirection`; no IDs). At most one draft.
  The public schema rejects `proposeScenarioEdit` and this schema rejects `reviewScenarioProposal`.
- **HelperComputedChange** (embedded, new) — `opId`, `field` (`HELPER_COMPUTED_CHANGE_FIELDS`),
  `before` (nullable), `after`, `delta` (nullable).
- **RejectCandidateRequest** (request, new, empty and strict) and **CandidateDecision** (view,
  new: `proposalId`, `candidateId`, `decision`, `decidedAt`, `correlationId`).
- **Error code** `PROPOSAL_DECIDED` (409, not retryable).
- **Constants** `HELPER_UI_ACTION_TYPES` (+ `reviewScenarioProposal`), `HELPER_AGENT_UI_ACTION_TYPES`,
  `HELPER_PROPOSAL_FAILURES` (five keys, incl. `PROPOSAL_RATE_LIMITED`),
  `HELPER_COMPUTED_CHANGE_FIELDS`, `PROPOSAL_ORIGINS`, `PROPOSAL_DECISIONS`,
  `MAX_HELPER_PROPOSAL_OPERATIONS` (20).

## 1.2.0

### Spín agent delegation and recommendations (spin-agent-delegation, DC-57)
Additive MINOR. `PlanningProposal` moves to `1.2.0` (above `1.1.0` from DC-55). `EvaluationReport`
moves to `1.1.0`. `Recommendation` is a new document Contract that starts at `1.0.0`. The Helper
chat contracts are views and carry no `schemaVersion` (DC-9).
- **PlanningProposal** — each candidate gains optional `targets` (1 to `MAX_RECOMMENDATION_TARGETS`
  `RecommendationTarget`s). MINOR: a 1.1.x proposal still parses. A reader built before this change
  rejects a stored `targets` as undeclared, so the Helper_API must not write a candidate with
  `targets` until its readers are rebuilt.
- **PlanningProposal** — optional `sourceRequestId` (`req-`), the request a stored recommendation
  came from (task 4a.4). Set by the server. No further bump: `1.2.0` is not released yet, so the
  field joins it. **CreatePlanningRequest** (request, no `schemaVersion`) gains the same optional
  field, which the Helper_API sets and the planning worker copies into the proposal. Same reader
  rule as `targets`.
- **EvaluationReport** — optional `recommendationTargets` (same shape and cap), the places the
  `recommendation` text names. `recommendation` stays a string. MINOR: a 1.0.x report still parses.
  Same reader rule as above. Announced in the `ai-evaluation-agent` Request Register.
- **Recommendation** (document, new) — the durable, immutable record of the recommendations of one
  completed delegated request: `recommendationId` (`rec-`), `projectId`, `sourceAgent`
  (`planning` or `evaluation`), `sourceRequestId`, `scenarioId`, `scenarioVersionId`, `runIds`
  (none for `planning`), 1 to `MAX_RECOMMENDATIONS_PER_RECORD` items, `createdAt`, `createdBy`. Each
  item has `text` (1 to `MAX_RECOMMENDATION_TEXT_LENGTH`), optional `targets`, optional `truncated`
  and optional `candidateId`. The worst case fits `MAX_METADATA_ITEM_BYTES`.
- **RecommendationTarget** (embedded, new) — `kind` (`ROAD_SEGMENT`, `INTERSECTION`,
  `TRAFFIC_SIGNAL`), `id`, `networkRevisionId`, optional `displayName` (absent for an unnamed
  feature), optional `crossStreets` (road segments only). **RecommendationItem** (embedded, new).
- **HelperChatResponse** — `uiActions` gains `showDelegation` (`target`, `requestId`), at most one
  per reply (`INVARIANT_VIOLATED` at `/uiActions/{i}` of the second). New optional `delegation`
  object (`HelperDelegation`, discriminated on `target`: `planning` or `evaluation`, with the
  request inputs and, once complete, optional `recommendationId` and `recommendations`). A reply
  without them parses as before. A client built before this change rejects the unknown action
  `type` and the unknown `delegation` field, so ship the schema before the agent change.
- **HelperAgentChatResponse** — `uiActions` gains `delegateToPlanning` (`goal`,
  `scenarioVersionId`, optional `note`) and `delegateToEvaluation` (one of `comparisonId` or
  `baselineRunId` with `comparisonRunIds`, optional `goal`), at most one of the two per reply. The
  public schema rejects both and the agent schema rejects `showDelegation`.
- **Helper memory** — `HELPER_MEMORY_KINDS` gains `DELEGATION_RECOMMENDATION`. A client that
  rejects an unknown `kind` must be rebuilt before the Helper_API lists such an entry.
- **HelperDelegateToPlanningAction** — optional `recommendationId` (`rec-`), the stored
  `Recommendation` a plan starts from ("create a scenario from that"). Additive MINOR on an
  embedded view with no `schemaVersion`. The Helper_API re-reads the record and ignores the
  agent's `note` when it is present. A reader built before this change rejects the unknown field,
  so ship the schema before the agent change.
- **Constants** `HELPER_DELEGATION_TARGETS`, `HELPER_DELEGATION_FAILURES`,
  `RECOMMENDATION_TARGET_KINDS`, `MAX_RECOMMENDATION_TARGET_NAME_LENGTH` (100),
  `MAX_RECOMMENDATION_CROSS_STREETS` (2), `MAX_RECOMMENDATION_TARGETS` (4),
  `MAX_RECOMMENDATION_TEXT_LENGTH` (600), `MAX_RECOMMENDATIONS_PER_RECORD` (4); ID prefix `rec`.
