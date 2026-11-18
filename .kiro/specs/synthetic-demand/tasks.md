# Implementation Plan: synthetic-demand

> **Owner:** `geo-agent` — this spec's owned paths are in `.kiro/steering/structure.md`.
> Run these tasks as `geo-agent` (agent picker), or let `simtj-orchestrator` dispatch them.
> An agent whose owned paths differ must delegate to the owner, not edit across the
> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any
> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)

## Overview

`synthetic-demand` delivers `simtj_demand`, the Python 3.12 uv member `packages/demand` (distribution `simtj-demand`), as fixed by `design.md`. Tasks run in dependency order, and each task leaves the package in a state where its "Verify" commands exit 0:

1. Land the shared root-manifest changes (uv member, `sumo` marker, `deadline=None`, relock) and the package skeleton, with a prerequisite test that fails while a required `data-contracts` addition (A-02, X-01) is missing.
2. Build the pure core in this order: `errors`, `request`, `semantics` and `zones`, `allocation`, `odformat`, `vtypes`, `canonical_xml`, `routability`, `outcome`, `fingerprint`, `manifest`.
3. Build `sumo_tools` and `pipeline` and run them with the real `od2trips` and `duarouter` from the `eclipse-sumo` wheel against the committed Zona Río network.
4. Build the orchestrator and `persist` against in-memory fakes: `ProjectItemsPK` on every item, the `deleting` ConditionCheck in `transact_publish` (X-11 ruling), and the `FAILED` Demand_Pointer rules.
5. Add the AWS adapters, `limits`, the Fargate entrypoint and the CLI.
6. Add `read_demand_revision` and the public `check_route_file`.
7. Build the Zona_Rio_Demand_Fixture under `fixtures/zona-rio/demand/`, consuming the network and zone set fixtures read-only, and close with the gate G2 checkpoint.

**Module checklist.** Every task that adds a module under `packages/demand/src/simtj_demand/` applies these steps, and the task text does not repeat them:

- Import shared shapes, constants, `canonical_json`, `parse_contract`, `project_items_partition_value` and the Key_Builder functions from `simtj_contracts`. Never redeclare a contract shape. Internal dataclasses stay internal.
- Raise only `BuilderError` with a code from `ERROR_CODES` and a message from the `errors.py` catalogue. `retryable` always comes from `ERROR_CODE_TABLE`. Log only through `logging.py`.
- Pure-core modules (`errors`, `request`, `semantics`, `zones`, `allocation`, `odformat`, `vtypes`, `canonical_xml`, `routability`, `outcome`, `fingerprint`, `manifest`) perform no I/O and import nothing from `boto3`, `subprocess`, `os.environ`, `time` or `datetime`. `routability.load_net_graph` reads only the network path it is given. The static test of task 1.2 enforces the import rule.
- Write example tests per criterion (`testing.md`): one happy path with explicit input and output, one invalid input asserting the documented code and path, and a boundary case where one applies. Tests are colocated `test_<module>.py` files.
- Verify: `uv run pytest packages/demand`, `uv run ruff check .` and `uv run ruff format --check .` exit 0.

**Property tests.** All 17 Correctness Properties are required, never optional (`testing.md`). Each has exactly one Hypothesis test under pytest, in its own file `test_property_<nn>_<slug>.py` beside the module it targets, named `test_property_<n>_<slug>`. Its docstring starts `Feature: synthetic-demand, Property <n>: <title>` and contains `Validates: Requirements X.Y`. The budget of 100 examples and the deterministic CI profile (`derandomize=True`, `database=None`) come only from the repo-scaffold root `conftest.py`. No test uses `@settings`, `max_examples`, `deadline` or a seed of its own. The SUMO properties (1, 2, 4, 5 and 7) carry `@pytest.mark.sumo`, run in the normal `uv run pytest`, and fail, never skip, when `od2trips` or `duarouter` is missing. If they are too slow, the response is to narrow `sumo_demand_cases()` (fewer zones, fewer cells, shorter windows, fewer trips), never to lower the budget (design "CI runtime"). A shrunk counterexample becomes a committed example test once fixed.

**Path ownership.** `geo-agent` edits only `packages/demand/**`, which `structure.md` assigns to `synthetic-demand`, and `fixtures/zona-rio/demand/**`, which falls under its `fixtures/**` ownership. The network and zone set fixtures under `fixtures/zona-rio/` (outside `demand/`) are consumed read-only. Task 1.1 changes root workspace manifests owned by `infra-agent` (`repo-scaffold`). It is a shared-file task under the serialized-merge rule and needs `infra-agent` coordination before the commit lands. Contract additions (A-02, X-01) are made by `contracts-agent` in `packages/contracts`; this spec never edits them and consumes them after they merge. The image entrypoint and run-time load order (X-04) belong to `simulation-agent`. The `SHA256SUMS` exclusion and the item-table rows (X-06) are changes to `geospatial-persistence` artifacts and go through that spec.

**Infrastructure requests.** No task edits `infrastructure/cdk/**`, `.github/**` or `scripts/**`. Infrastructure needs go to `infra-agent` as rows of the Request_Register (`infrastructure/cdk/REQUESTS.md`), filed as one batch before task 10: an IR-010 amendment for the `demand-build` task (X-02: `s3:DeleteObject` on `projects/*/demand/*`, environment names `ARTIFACT_BUCKET`, `PROJECTS_TABLE` and `LIMITS_PARAMETER_PREFIX`, and a Choice on `$.Containers[0].ExitCode` ≠ 0 routing to `demand-build-failure`; X-11: `dynamodb:ConditionCheckItem` on the Projects_Table for the `PROJECT#<projectId>` / `META` check, ruled accepted and pending in infra), an IR-011 amendment so the Orphan_Sweeper covers `projects/*/demand/*` (X-03), the four Limits_Parameters of A-03 if IR-010 does not yet carry them, and an optional CI job for `-m sumo` (X-07, `.github/**`). A task that depends on a request names it; the code and its tests land against the in-memory fakes regardless, and only the dev wiring waits for the IR.

No task deploys anything, starts a watch process or a dev server. Every command is single-shot, as listed in `.kiro/steering/tech.md`.

## Tasks

- [x] 1. Shared root manifests, package skeleton and prerequisites
  - [x] 1.1 Amend the root uv workspace for `packages/demand` (X-07, shared-file task, `infra-agent` coordination)
    - One serialized PR against the root `pyproject.toml`, `conftest.py` and `uv.lock`: confirm `packages/demand` is in `[tool.uv.workspace] members`, `simtj-demand = { workspace = true }` is in `[tool.uv.sources]` and `packages/demand/src` is in pytest `testpaths` (repo-scaffold), adding any that are missing; add `markers = ["sumo: runs od2trips/duarouter"]` under `[tool.pytest.ini_options]` (required by `--strict-markers`); add `deadline=None` to both the `local` and `ci` Hypothesis profiles; confirm `eclipse-sumo` is pinned exactly in the `dev` group to the SUMO version of the `containers/sumo-runner` image (geospatial-persistence 1.2, X-13, R-B).
    - In the same PR, `packages/demand/pyproject.toml` (owned by `geo-agent`): runtime dependencies `simtj-contracts` (workspace), `sumolib` pinned to the same SUMO version, `boto3` and `python-ulid`, each pinned exactly; console script `simtj-demand = simtj_demand.cli:main`. Run `uv lock` and commit `uv.lock`.
    - The root files are owned by `infra-agent`. Get agreement before committing, confirm no other open PR touches root manifests, and follow the `agent-coordination` steering for branch naming (`feat/synthetic-demand-<task>`).
    - Verify: `uv sync --locked`, `uv run python -c "import simtj_demand, simtj_contracts, sumolib"`, `uv run od2trips --version` and `uv run duarouter --version` exit 0.
    - _Requirements: 2.7, 14.5, 15.2, 15.4; design "Package layout", "Property tests", X-07_

  - [x] 1.2 Create the package skeleton, ports, logger and static checks
    - `src/simtj_demand/__init__.py` with `__version__` (Generator_Version, semantic version) and `GENERATOR_NAME = "simtj-demand"`; `README.md` stub stating that every output is synthetic.
    - `ports.py`: the `Store`, `Blobs`, `Clock` (wall clock and monotonic), `IdSource` and `Logger` protocols exactly as in design "Orchestrator and persistence", plus `StatusUpdate`, `PublishResult` (`PUBLISHED`, `CLAIM_EXISTS`, `BUILD_NOT_ACTIVE`, `PROJECT_DELETING`) and `AlreadyExists`.
    - `logging.py`: `log(level, message, **fields)` writing one JSON object per line, messages from the fixed catalogue, the closed field set of design "Logging", `correlationId` bound once. An unknown field raises `ValueError` under tests and is dropped in production.
    - `test_static.py`: walks the imports of the pure-core modules listed in the module checklist and fails on `boto3`, `subprocess`, `os.environ`, `time` or `datetime`. The list covers modules as they land.
    - `test_logging.py`: unknown field rejected, `correlationId` on every line, catalogue-only messages.
    - _Requirements: 10.2, 10.4; design "Layers inside `simtj_demand`", "Logging"_

  - [x] 1.3 Write the contract prerequisite test
    - `test_contract_prerequisites.py` imports every contract, constant and function this spec needs from `simtj_contracts` (`DemandRequest`, `TimeProfile`, `OdCell`, `TrafficInput`, `ZoneSet`, `ZoneSetManifest`, `NetworkRevisionManifest`, `DemandRevisionManifest` with `zoneSetRevisionId`, `assumptions`, `routability`, `dataLabel`, `provenance`, the artifact roles `odInputs` and `vtypes`, `DemandBuild` with `failure.details`, `DemandPointer`, `DemandOdInputs`, `PerClassCounts`, `VEHICLE_CLASSES` without `bus`, `VTYPE_DEFAULTS` with `version`, `MAX_ZONES`, `SYNTHETIC_DEMAND`, `ERROR_CODE_TABLE` with every code of design "Error Handling", `FIELD_ERROR_CODES` with `OD_BUS_NOT_ALLOWED`, `MAX_FIELD_ERRORS`, `MAX_METADATA_ITEM_BYTES`, `MAX_TIME_SLICES`, `SLICE_SHARE_SUM_TOLERANCE`, `canonical_json`, `parse_contract`, `project_items_partition_value`, and the Key_Builder functions `demandOdInputsKey`, `demandVtypesKey`, `demandTripsKey`, `demandRoutesKey`, `demandManifestKey`, `demandBuildInputsKey`, the zone set keys, `networkManifestKey` and `networkNetXmlKey` in their Python names) and fails naming each missing one with its gap ID (A-02, X-01). It also loads the demand draft fixtures and asserts the `od-bus`, `od-bus-mixed` and `slice-not-minute-aligned` cases exist (X-01).
    - This test must pass before task 10 starts. Until then it is the only failing test allowed, and it is marked as the known blocker in the PR.
    - _Requirements: 1.1, 3.6, 7.2, 11.15, 11.16; design A-02, X-01_

- [x] 2. Errors and the schema layer
  - [x] 2.1 Implement `errors.py`
    - `BuilderIssue`, `BuilderError`, `top_level_code`, `to_error_envelope` and `to_build_failure` as in design "Errors". Issues sorted by path then code and truncated to `MAX_FIELD_ERRORS` after the top-level code is computed. The envelope never carries a `demandRevisionId`. The message catalogue names the tool for `DEMAND_TOOL_FAILED` and nothing else.
    - _Requirements: 5.5, 10.1, 10.6, 11.3, 11.15, 11.16_

  - [x] 2.2 Write unit tests for `errors.py`
    - The design "Codes raised by the builder" table agrees with `ERROR_CODE_TABLE` for status and `retryable`; `top_level_code` on all-bus, mixed and bus-free issue lists; truncation keeps the top-level code; a message never contains a planted tool-output string.
    - _Requirements: 5.5, 10.1, 11.15, 11.16_

  - [x] 2.3 Implement `request.py`
    - `load_request` over `simtj_contracts.load_json` and `parse_contract("DemandRequest")`, mapping contract issues to `BuilderIssue` and the top-level code through `top_level_code`; `DEFAULT_TIME_PROFILE` (A-07) and `apply_default_time_profile`.
    - _Requirements: 1.1, 1.2, 1.10, 5.3, 7.3, 11.2, 11.3, 11.11, 11.15, 11.16, 12.1, 12.3, 12.6_

  - [x] 2.4 Write unit tests for `request.py`
    - Every row of the design "Validation layer 1" table; `synthetic: false` at `/synthetic` and `vTypes` at `/vTypes`; `seed` −1, 0, 2,147,483,647 and 2,147,483,648; two `bus` cells give `OD_BUS_NOT_ALLOWED` with two entries; one `bus` cell and a negative `vehiclesPerHour` give `VALIDATION_ERROR` with both entries; the schema expectation of every demand draft fixture; an omitted Time_Profile gets the A-07 default.
    - _Requirements: 1.2, 1.10, 5.3, 7.3, 11.2, 11.3, 11.11, 11.15, 11.16, 12.3, 12.6_

- [x] 3. Zones and the semantic layer
  - [x] 3.1 Implement the pure test strategies
    - `testing/strategies.py`: `zone_indexes()`, `traffic_inputs_for(index)` and `valid_demand_cases()` returning a `DemandRequest` and `ZoneIndex` that pass checks 1 to 14, with Σ trips up to `maxDemandTrips`. No SUMO dependency. The package is test support and not exported.
    - _Requirements: 11.12; design "Correctness Properties"_

  - [x] 3.2 Implement `zones.py`
    - `ZoneRecord`, `ZoneIndex.from_artifacts` (element whitelist `additional`, `taz`, `tazSource`, `tazSink`, DTDs and entities refused, a TAZ/GeoJSON disagreement raises `ZONE_SET_CHECKSUM_MISMATCH`), `EffectiveZone`, `effective_zones`, `taz_aliases` and `write_districts_taz` as in design "TAZ and vType writers".
    - _Requirements: 1.8, 13.1, 13.2, 13.3, 13.4, 13.5_

  - [x] 3.3 Write property test for the districts file
    - **Property 14: The districts file narrows Surrounding_Zones to their marked inputs**
    - **Validates: Requirements 13.5**
    - Parses the output with `sumolib`, not with `zones.py` code.

  - [x] 3.4 Implement `semantics.py`
    - `DemandLimits` and `validate_semantics` with checks 1 to 14 in the order, codes and paths of design "Validation layer 2", including the skip rules (check 14 only when 1 to 13 found nothing, checks 12 and 13 only for known zones) and the `bicycle_enabled` switch (SD-14).
    - _Requirements: 5.1, 5.2, 5.3, 11.1, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, 11.10, 11.13, 11.14, 12.2_

  - [x] 3.5 Write unit tests for `semantics.py` and `zones.py`
    - `startSeconds` 25,230 and `sliceSeconds` 450 give `/timeProfile` (11.13); four shares for three slices give `/timeProfile/sliceShares` (11.14); a non-dividing `sliceSeconds` gives `/timeProfile` (11.9); window 3,599, 3,600, 7,200 and 10,800; Σ trips at `maxDemandTrips` and one more; cell count at zones² × classes and one more; `bicycle` off and on; one example per Requirement 11 code; a TAZ file with a DTD is refused; a TAZ/GeoJSON mismatch gives `ZONE_SET_CHECKSUM_MISMATCH`.
    - _Requirements: 1.8, 5.1, 5.2, 5.3, 11.1, 11.4 to 11.10, 11.13, 11.14, 12.2_

- [x] 4. Allocation, O-format and vTypes
  - [x] 4.1 Implement `allocation.py`
    - `cell_trip_total`, `slice_allocation` (largest remainder over `Fraction`, ties to the lower index, `ValueError` on invalid input) and `slice_bounds` as in design "Slice_Allocation".
    - _Requirements: 3.3, 15.1, 15.3_

  - [x] 4.2 Write property test for Slice_Allocation
    - **Property 6: Slice_Allocation sums exactly and stays within 1 of each quota**
    - **Validates: Requirements 15.3**

  - [x] 4.3 Implement `odformat.py` and the test-only O-format parser
    - `OdFile`, `plan_od_files` and `write_o_matrix` as in design "O-format writer": integer counts, factor `1.00`, `H.MM` time lines, rows sorted, files with no non-zero count omitted. `testing/odparse.py` holds `parse_o_matrix`, written independently of the writer.
    - _Requirements: 15.1_

  - [x] 4.4 Write property test for the O-format plan
    - **Property 13: The O-format plan holds exactly the integer Slice_Allocation counts**
    - **Validates: Requirements 3.3, 15.1**

  - [x] 4.5 Implement `vtypes.py`
    - `write_vtypes` in canonical form, one `vType` per class present in `VEHICLE_CLASSES` order with the `VTYPE_DEFAULTS` values.
    - _Requirements: 12.4, 12.5_

  - [x] 4.6 Write property test for the vTypes file
    - **Property 15: The vTypes file matches the versioned defaults table**
    - **Validates: Requirements 12.4**

- [x] 5. Canonical XML, routability accounting and the outcome gate
  - [x] 5.1 Implement `canonical_xml.py`
    - `canonical_xml`, `canonicalize_trips` (alias → `zoneId` mapping, merge, sort by `(Decimal(depart), id)`) and `canonicalize_routes` (leading comment `SYNTHETIC_DEMAND: generated, not observed`) with an expat parser that refuses DTDs. Numbers stay the strings SUMO wrote.
    - _Requirements: 2.1, 2.3, 7.4_

  - [x] 5.2 Write property test for canonical XML
    - **Property 12: Canonical XML is independent of machine-specific content**
    - **Validates: Requirements 2.3, 7.4**

  - [x] 5.3 Implement `routability.py` (accounting and graph)
    - `NetGraph`, `load_net_graph` (`sumolib.net.readNet(withInternal=False, withPrograms=False)`, any parse error raises `NETWORK_PARSE_FAILED`), `TripRef`, `RoutedVehicle`, `RoutabilityReport` (all eight class keys, complete sorted IDs) and `check_routability` as in design "Routability_Checker". `check_route_file` is added in task 13.3.
    - _Requirements: 4.1, 4.4, 9.5, 9.6, 14.2, 14.3, 14.4_

  - [x] 5.4 Write property test for the Routability_Checker
    - **Property 9: The Routability_Checker never loses a trip**
    - **Validates: Requirements 4.1, 4.4, 9.5, 14.2, 14.3, 14.4**

  - [x] 5.5 Write unit tests for `routability.py` with a lane-permission network
    - Hand-write `src/simtj_demand/fixtures/lane-permissions.net.xml` with a `disallow="truck trailer"` corridor and a truck-banned depart edge. Assert the expected Unroutable_Trip IDs per class (14.2, 14.3) and that an unparsable network raises `NETWORK_PARSE_FAILED` instead of returning zero unroutable trips (9.6).
    - _Requirements: 9.6, 14.2, 14.3_

  - [x] 5.6 Implement `outcome.py`
    - `decide_outcome` with `DEMAND_EMPTY` first, then `DEMAND_UNROUTABLE_THRESHOLD` by exact rationals or `unroutable > MAX_UNROUTABLE_TRIP_IDS`, with `details.totalTrips` and `details.byVehicleClass` (SD-9).
    - _Requirements: 4.3, 4.4, 4.6_

  - [x] 5.7 Write property test for the outcome gate
    - **Property 10: The outcome gate applies the limits exactly**
    - **Validates: Requirements 4.3, 4.4, 4.6**

- [x] 6. Fingerprint and manifest
  - [x] 6.1 Implement `fingerprint.py`
    - `fingerprint_inputs`, `input_fingerprint` (`sha256:` over `canonical_json`) and `od_inputs_bytes` as in design "Input_Fingerprint and `odInputs`", with the applied Time_Profile and the sort orders of 2.5.
    - _Requirements: 2.4, 2.5, 3.5, 11.11_

  - [x] 6.2 Write property test for the Input_Fingerprint
    - **Property 8: The Input_Fingerprint ignores ordering and sees every input**
    - **Validates: Requirements 2.4, 2.5, 3.5, 11.11**

  - [x] 6.3 Implement `manifest.py`
    - `DemandKeys` from the Key_Builder and `build_manifest` filling every field of the design "Manifest" table, then `parse_contract("DemandRevisionManifest")` on the wire form; a failure raises `INTERNAL_ERROR`. Serialization is `canonical_json(to_wire(manifest)) + b"\n"`.
    - _Requirements: 1.9, 3.1, 3.2, 3.3, 3.4, 3.6, 4.2, 4.5, 7.1, 7.2, 10.2_

  - [x] 6.4 Write unit tests for `manifest.py`
    - A known input gives a known manifest; `odTotalsByVehicleClass` has all eight keys; `tripCount` equals `routedTrips`; `synthetic` and `dataLabel` are fixed; an invalid field raises `INTERNAL_ERROR`; the manifest contains `provenance.correlationId` and `inputFingerprint`.
    - _Requirements: 3.1, 3.2, 3.3, 3.6, 4.2, 4.5, 7.1, 7.2, 10.2_

- [x] 7. Checkpoint: pure core
  - Ensure all tests pass, ask the user if questions arise.

- [x] 8. SUMO tools and the pipeline with real tools
  - [x] 8.1 Implement `sumo_tools.py`
    - `ToolRunner`, `SubprocessToolRunner` (`start_new_session=True`, output to files in `cwd`, `killpg(SIGKILL)` on deadline → `DEMAND_BUILD_TIMEOUT`, non-zero exit → `DEMAND_TOOL_FAILED` with `details.tool`, tool output never read into a message), `sumo_version`, `od2trips_args` and `duarouter_args` with the exact options of design "SUMO invocation", and `TOOL_OPTIONS_SNAPSHOT`. Check every `duarouter` and `od2trips` flag against `--help` of the pinned wheel and record the result in the PR.
    - _Requirements: 2.2, 5.4, 5.5, 12.5, 13.1 to 13.4, 14.1, 15.1_

  - [x] 8.2 Write unit tests for `sumo_tools.py`
    - A real `SubprocessToolRunner` on a tiny sleeping script confirms the process group is killed and the code is `DEMAND_BUILD_TIMEOUT` with `retryable` true; a script exiting 3 gives `DEMAND_TOOL_FAILED` with `details.tool` and no tool output in the message; `sumo_version` parses both tools and rejects disagreement; `TOOL_OPTIONS_SNAPSHOT` fails if the templates change while `__version__` stays the same; `--seed` is present and `--random` absent in every template.
    - _Requirements: 2.2, 5.4, 5.5_

  - [x] 8.3 Implement the SUMO test support
    - `testing/fakes.py`: `RecordingToolRunner`, a blocking runner and an exiting runner. `conftest.py` in `packages/demand/src/simtj_demand/` (session fixtures only, no Hypothesis settings): the Zona Río network decompressed once to a temp file, its `NetGraph`, and the boundary candidates (fixture zone set gateway edges plus `sumolib` fringe edges), all read-only from `fixtures/zona-rio/`. `testing/strategies.py` gains `sumo_demand_cases()` with the bounds of design "Shared generator for the SUMO properties" (`PBT_SUMO_MAX_TRIPS` = 40, at most 12 non-zero cells over at most 3 classes, `truck` or `trailer` in at least half the cases).
    - _Requirements: 2.7, 14.5, 15.2, 15.4_

  - [x] 8.4 Implement `pipeline.py`
    - `BuildOutputs` and `build_artifacts` with the five steps of design "Pipeline", the optional pre-parsed `NetGraph` argument, invalid vehicles removed from the routes before canonicalization, and no store, bucket or clock parameter.
    - _Requirements: 2.1, 2.2, 2.3, 4.4, 7.4, 12.4, 12.5, 13.5, 14.1, 15.1_

  - [x] 8.5 Write property test for byte-identical artifacts (SUMO)
    - **Property 1: Same request, byte-identical artifacts**
    - **Validates: Requirements 2.1, 2.7**

  - [x] 8.6 Write property test for truck and trailer lane permissions (SUMO)
    - **Property 4: Routed trucks and trailers use only edges that allow their class**
    - **Validates: Requirements 14.1, 14.5**
    - The oracle uses `sumolib` `Edge.allows` on the fixture network, not `NetGraph`.

  - [x] 8.7 Write property test for OD conservation per Time_Slice (SUMO)
    - **Property 5: Trips per OD_Cell and Time_Slice equal the Slice_Allocation**
    - **Validates: Requirements 12.5, 15.1, 15.2**
    - A failure from `--precision 2` rounding (R-D) is fixed by a higher precision and a generator version bump, never inside the canonicalizer.

  - [x] 8.8 Write property test for zone edge membership (SUMO)
    - **Property 7: Every trip starts and ends on its Zones' edges**
    - **Validates: Requirements 13.1, 13.2, 13.3, 13.4, 15.4**
    - The oracle recomputes the edge sets from the generated Zone_Set and Traffic_Inputs, not from `districts.taz.xml`.

- [x] 9. Checkpoint: SUMO pipeline
  - Ensure all tests pass, including `uv run pytest packages/demand -m sumo`, record the measured per-build time and the wall time of Properties 1, 4, 5 and 7 in the PR, and ask the user if questions arise.

- [x] 10. Orchestrator and persistence with fakes
  - [x] 10.1 Implement the in-memory fakes
    - `testing/fakes.py` gains `InMemoryStore` (conditional `PutItem`, `UpdateItem` with `SET` only and a rejected `REMOVE`, `transact_publish` with all-or-nothing semantics and a `PublishResult` per cancelled entry, including the `PROJECT#<projectId>` / `META` ConditionCheck), `InMemoryBlobs` (`If-None-Match` semantics, a read log, failure injection per key and per delete), `FakeClock`, `RecordingIdSource` and `CapturingLogger`.
    - _Requirements: 6.2, 6.3, 6.5; design "Orchestrator and persistence"_

  - [x] 10.2 Implement the item builders in `aws_store.py`
    - `demand_pointer_item` (`READY` with `GSI1PK = ZONESET#<zoneSetRevisionId>#DEMANDS`, `GSI1SK = <createdAt>#<demandRevisionId>`; `FAILED` with `failure.code` and no `GSI1` keys, SD-6), `fingerprint_claim_item` and `project_not_deleting_check`. Each project-owned item sets `ProjectItemsPK = project_items_partition_value(projectId)`; `strip_key_attributes` removes `PK`, `SK`, `GSI1PK`, `GSI1SK` and `ProjectItemsPK` before `parse_contract`. These builders are pure; the boto3 class is added in task 12.1.
    - _Requirements: 6.2, 6.6, 7.1, 7.2, 10.5; design "Projects_Table items written by the builder", X-11_

  - [x] 10.3 Implement `orchestrator.run_build`
    - Steps 1 to 12 of design "Orchestrator and persistence": `BUILDING` guard on `PENDING`, schema layer before any zone set or network read, zone set and area preconditions, zone set and network checksum verification (`.net.xml.gz` decompressed in local mode), limits, default profile, semantics, fingerprint reuse through `DEMANDFP#`, the zero-trip `DEMAND_EMPTY` stop, `build_artifacts` with `deadline = t0 + maxDemandBuildSeconds − 30 s`, `decide_outcome`, `persist`, and `demand.build.completed` with `durationMs` and `tripCount`. Every `BuilderError` before persistence ends in the guarded `DBUILD → FAILED` with no `demandRevisionId`; unexpected exceptions become `INTERNAL_ERROR`. A missing `correlationId` is generated as a UUID v4 once.
    - _Requirements: 1.1, 1.3 to 1.8, 5.4, 5.6, 6.4, 9.1, 10.1, 10.2, 10.3, 10.6_

  - [x] 10.4 Implement `orchestrator.persist` with the `deleting` ConditionCheck (X-11 ruling)
    - `demandRevisionId = "demand-" + ULID.lower()` from the `IdSource` before the first upload; `build_manifest`; five `put_if_absent` uploads in order, recording each key; `transact_publish` as one `TransactWriteItems` with four entries: `Put DEMAND#<id>` `READY`, `Put DEMANDFP#<fp>`, `Update DBUILD#<demandBuildId>` on `status IN (PENDING, BUILDING)`, and a `ConditionCheck` on `PROJECT#<projectId>` / `META` with `attribute_not_exists(deleting) OR deleting <> :true`.
    - On failure, delete the recorded keys in reverse order (a failed delete is logged with `demand.cleanup.failed` and its key), then: claim exists → `DBUILD → READY` with the winner's ID and no `FAILED` pointer; Demand_Build condition failed → `put_if_absent` `FAILED` pointer with the Demand_Build's `failure.code`; project deleting → no `FAILED` pointer (the ruling: a pointer written now would outlive the deletion), then the guarded `DBUILD → FAILED` with `DEMAND_PERSIST_FAILED`, a no-op if the Demand_Build is already gone or terminal; anything else, including `SIGTERM` after the ID exists (`DEMAND_BUILD_TIMEOUT`) and an invalid manifest (`INTERNAL_ERROR`) → `FAILED` pointer first, then `DBUILD → FAILED` with the same code.
    - Request: IR-010 amendment (X-02 `DeleteObject`, X-11 `ConditionCheckItem`) for dev wiring only.
    - _Requirements: 1.9, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 10.5; design X-11, SD-4, SD-5, SD-6_

  - [x] 10.5 Write unit tests for the orchestrator
    - Preconditions on the in-memory store: `NETWORK_NOT_READY`, `ZONE_SET_NOT_READY` (absent and foreign project), `ZONE_SET_NETWORK_MISMATCH`, `ZONE_SET_CHECKSUM_MISMATCH` and `NETWORK_CHECKSUM_MISMATCH`, each with no `demand/` object, no `DEMAND#` item and an envelope without `demandRevisionId`; a schema failure with a read log holding only `INPUT_KEY` (1.1); one `bus` cell plus an unknown Zone gives `OD_BUS_NOT_ALLOWED` (SD-7); the builder expectation of every demand draft fixture.
    - Tools and outcome: a blocking fake runner gives `DEMAND_BUILD_TIMEOUT`, `retryable` true and no Demand_Pointer (5.4); an exiting runner gives `DEMAND_TOOL_FAILED`; Σ trips at `maxDemandTrips` + 1 gives `DEMAND_TRIP_CAP_EXCEEDED` with `details.totalTrips` and zero runner calls (5.1).
    - Persistence: reuse returns the existing ID and writes no object (6.4); a new fingerprint after an edit creates a new revision and leaves the old one unchanged (9.2); the project-`deleting` case deletes every uploaded key, writes no `DEMAND#` and no `DEMANDFP#` item, and leaves the Demand_Build `FAILED` with `DEMAND_PERSIST_FAILED`; `ProjectItemsPK` equals `PROJECTITEMS#<projectId>` on each builder's output and stays on the Demand_Build after `BUILDING`, `READY` and `FAILED`; a maximal Demand_Pointer is below `MAX_METADATA_ITEM_BYTES` (6.6).
    - Logging: `demand.build.completed` carries `durationMs` and `tripCount` (5.6); a supplied `correlationId` appears on every line and in `provenance.correlationId`, and a missing one is generated once and used everywhere (10.2, 10.3).
    - _Requirements: 1.1, 1.3 to 1.8, 5.1, 5.4, 5.6, 6.4, 6.6, 9.2, 10.2, 10.3, 10.6, 11.15; design X-11_

  - [x] 10.6 Write property test for single injected defects
    - **Property 3: One injected defect yields its own code, and no tool runs**
    - **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.10, 11.12, 11.15**

  - [x] 10.7 Write property test for the `bus` top-level code
    - **Property 16: The top-level code for `bus` OD_Cells follows the field errors**
    - **Validates: Requirements 11.3, 11.15, 11.16**

  - [x] 10.8 Write property test for all-or-nothing persistence
    - **Property 11: Persistence publishes everything or nothing**
    - **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 9.2, 10.5**
    - The drawn failure points are those the design lists. The project-`deleting` rejection writes no `FAILED` pointer by the X-11 ruling, so it is not drawn here; task 10.5 covers it.

  - [x] 10.9 Write property test for the `demandRevisionId` lifecycle
    - **Property 17: A `demandRevisionId` exists exactly when persistence started, and then it is never left unmarked**
    - **Validates: Requirements 1.9, 10.5, 10.6**
    - Same exclusion of the project-`deleting` rejection as task 10.8.

  - [x] 10.10 Write property test for seeds and checksums (SUMO)
    - **Property 2: Each manifest records its own seed, and every checksum matches the uploaded bytes**
    - **Validates: Requirements 2.8, 3.4, 4.5, 7.1, 7.2**
    - Real tools through `build_artifacts`, in-memory `Store` and `Blobs` from task 10.1.

- [x] 11. Checkpoint: orchestrator
  - Ensure all tests pass, ask the user if questions arise.

- [x] 12. AWS adapters, limits, task entrypoint and CLI
  - [x] 12.1 Implement the boto3 `Store` in `aws_store.py`
    - `get_item`, `update_status` (`UpdateItem` with `SET` only and `status IN (:sources)`, a `REMOVE` clause rejected), `transact_publish` mapping `CancellationReasons` by entry index to `PublishResult` (`CLAIM_EXISTS`, `BUILD_NOT_ACTIVE`, `PROJECT_DELETING`, otherwise `DEMAND_PERSIST_FAILED`), and `put_if_absent`. Table name from `PROJECTS_TABLE`; region never hardcoded.
    - Request: IR-010 amendment (X-02, X-11).
    - _Requirements: 6.2, 6.4, 10.5; design X-11_

  - [x] 12.2 Implement the boto3 `Blobs` in `aws_blobs.py`
    - `get`, `put_if_absent` with `IfNoneMatch="*"` and the content types of design "Artifact_Bucket objects" (a 412 raises `AlreadyExists`), and `delete`. Bucket from `ARTIFACT_BUCKET`.
    - _Requirements: 6.1, 6.3, 6.5_

  - [x] 12.3 Implement `limits.py`
    - `load_limits` reading `maxDemandTrips`, `maxDemandWindowSeconds`, `maxDemandBuildSeconds` and `maxUnroutableFraction` under `LIMITS_PARAMETER_PREFIX` with `ssm:GetParameter`, rejecting a missing or non-numeric value with `INTERNAL_ERROR`, and a local-mode loader with the A-03 defaults.
    - _Requirements: 4.3, 5.1, 5.2, 5.4_

  - [x] 12.4 Write unit tests for the AWS adapters and limits
    - `botocore.stub.Stubber`, no network: the exact `TransactWriteItems` shape with four entries including the `META` ConditionCheck; each cancellation reason maps to its `PublishResult`; `UpdateItem` expressions contain no `REMOVE`; `PutObject` carries `IfNoneMatch="*"` and a 412 raises `AlreadyExists`; limits parsing and rejection.
    - _Requirements: 6.2, 6.3, 6.5, 10.5_

  - [x] 12.5 Implement `task.py`
    - Reads `PROJECT_ID`, `CORRELATION_ID`, `JOB_ID`, `INPUT_KEY`, `ARTIFACT_BUCKET`, `PROJECTS_TABLE`, `LIMITS_PARAMETER_PREFIX` and `SIMTJ_DEMAND_BICYCLE`; rejects an `INPUT_KEY` other than `demandBuildInputsKey(projectId, demandBuildId)` with `INTERNAL_ERROR`; a `SIGTERM` handler that kills the tool process group and drives the timeout path; a fresh `tempfile.mkdtemp()` removed in `finally`; exit 0 after a terminal status or an already-terminal build, exit 1 when no terminal status could be written.
    - Request: IR-010 amendment (X-02 environment names, exit-code Choice).
    - _Requirements: 5.4, 10.1, 10.5, 12.2; design "Fargate entrypoint"_

  - [x] 12.6 Write unit tests for `task.py`
    - With fakes injected: missing variable, wrong `INPUT_KEY`, exit codes 0 and 1, `SIGTERM` before and after the ID is assigned, temp directory removed after success and failure.
    - _Requirements: 5.4, 10.5, 10.6_

  - [x] 12.7 Implement `cli.py` (`build-local`, `rebuild-fixture`)
    - `build-local` runs `run_build` with filesystem `Blobs`, an in-memory `Store` seeded from `--network` and `--zone-set`, and optional `--demand-revision-id`, `--created-at` and `--correlation-id` through injected `IdSource` and `Clock`. `rebuild-fixture [--check]` rebuilds `fixtures/zona-rio/demand/` from its `manifest.json` and `od-inputs.json` with the committed ID, `createdAt` and `correlationId` (SD-13); `--check` writes nothing and prints `role`, expected and actual checksum for every mismatch. `--synthetic`, `--no-synthetic` and `--observed` are rejected with `VALIDATION_ERROR` at `/synthetic`.
    - _Requirements: 2.6, 7.3, 8.5, 8.6_

  - [x] 12.8 Write unit tests for `cli.py`
    - The three rejected flags give `/synthetic`; an unknown option is a usage error; `build-local` writes the five files and an Error_Envelope with `correlationId` on failure (10.1).
    - _Requirements: 7.3, 10.1_

- [x] 13. Read function and the public Routability_Checker
  - [x] 13.1 Implement `read.py`
    - `DemandRevisionView` and `read_demand_revision` as in design "Read function": `READY` pointer or `NOT_FOUND`, manifest checksum verified against `manifestChecksum` or `INTERNAL_ERROR`, key attributes including `ProjectItemsPK` stripped before `parse_contract`, `synthetic` and `dataLabel` always set.
    - _Requirements: 7.5, 9.3_

  - [x] 13.2 Write unit tests for `read.py`
    - `synthetic` and `dataLabel` returned (7.5); repeated reads return the same checksums (9.3); a tampered manifest gives `INTERNAL_ERROR`; a `FAILED` pointer gives `NOT_FOUND`.
    - _Requirements: 7.5, 9.3_

  - [x] 13.3 Implement `check_route_file` and the `check-routes` CLI command
    - `routability.check_route_file(route_xml, net_path)` with requested = the vehicles in the file, holding no store, bucket or manifest handle; `cli.py check-routes --routes --network` prints the `RoutabilityReport` as JSON.
    - _Requirements: 9.4, 9.5, 9.6_

  - [x] 13.4 Write unit tests for `check_route_file`
    - On the lane-permission network of task 5.5 against a candidate with a reversed edge: counts, per-class counts and every Unroutable_Trip ID returned (9.5); an in-memory store and bucket holding a revision are unchanged afterwards (9.4); an unparsable candidate raises `NETWORK_PARSE_FAILED` (9.6).
    - _Requirements: 9.4, 9.5, 9.6_

- [x] 14. Zona Río demand fixture
  - [x] 14.1 Build and commit the Zona_Rio_Demand_Fixture
    - Write `fixtures/zona-rio/demand/od-inputs.json` with `projectId` `prj-fixture-zona-rio`, seed `42`, the A-07 Time_Profile, and the OD content of design "Zona_Rio_Demand_Fixture" (Internal → Internal `passenger`, Zona Centro → Internal `passenger`, Internal → Otay `truck`, Otay → San Ysidro / El Chaparral `passenger` and `truck`), using Gateway_Edges of the committed zone fixture and about 300 trips. Build it with `rebuild-fixture` against `net-fixture-zona-rio-v1` and `zones-fixture-zona-rio-v1`, read-only, as `demand-fixture-zona-rio-v1`. Commit the five files, `CHECKSUMS` (`sha256:<hex>  <file>`, all five files, sorted by file name) and `README.md` (fixed IDs, the synthetic label text, the rebuild command, the SUMO version and the build architecture, R-C).
    - _Requirements: 8.1, 8.2, 8.3, 8.4_

  - [x] 14.2 Write the fixture content tests
    - All six files exist; `manifest.json` validates against `DemandRevisionManifest` and names the fixture network and zone set; `od-inputs.json` holds an Internal_Zone origin, a Surrounding_Zone with Gateway_Edges, a Through_Traffic cell, and `passenger` and `truck` cells; the total is below 1 MB; `fixtures/zona-rio/SHA256SUMS` lists no `demand/` path (X-06, fails with the gap ID until geospatial-persistence excludes it).
    - _Requirements: 8.1, 8.2, 8.3, 8.4_

  - [x] 14.3 Write the fixture rebuild test
    - `@pytest.mark.sumo`: runs `rebuild-fixture --check` and asserts every rebuilt checksum equals `CHECKSUMS`; on a difference it fails and prints the role and both checksums.
    - _Requirements: 8.5, 8.6_

  - [x] 14.4 Write the two-process rebuild test
    - `@pytest.mark.sumo`: `subprocess.run([sys.executable, "-m", "simtj_demand.cli", "build-local", …])` twice into two temporary directories from the fixture inputs, asserting equal checksums for every artifact.
    - _Requirements: 2.1, 2.6_

- [x] 15. Cross-cutting checks and documentation
  - [x] 15.1 Add the suite-wide log sanitization check
    - An autouse fixture in the package `conftest.py` captures all log output and fails on `X-Amz-Signature`, OD values from the request fixtures, the tool-output marker `Eclipse SUMO`, or any field outside the closed set.
    - _Requirements: 5.5, 10.4_

  - [x] 15.2 Add the patch-set independence check
    - `test_static.py` asserts that `build_artifacts` and `run_build` have no parameter named after a patch set or scenario version, and that no module calls a Key_Builder function for scenario or scenario version keys.
    - _Requirements: 9.1_

  - [x] 15.3 Complete `packages/demand/README.md`
    - The public API (`read_demand_revision`, `check_route_file`, the CLI), the synthetic-label rule, the run-time load order of `vtypes.add.xml` before `routes.rou.xml` (SD-12, X-04), and the measured SUMO property and fixture build times, with every unmeasured target labelled "hypothesis".
    - _Requirements: 7.5, 9.4_

- [x] 16. Gate G2 checkpoint
  - On a clean clone, run `uv sync --locked`, `uv run pytest`, `uv run pytest packages/demand -m sumo`, `uv run ruff check .` and `uv run ruff format --check .`, then `uv run simtj-demand rebuild-fixture --check`. Confirm in the PR that the seeded Zona Río demand revision was rebuilt with the identical checksum for every file in `CHECKSUMS`, and report the SUMO version of the wheel and the image, the build architecture, the fixture size, the per-build and per-property times, and the CI property seeds. List every Request_Register row and contract gap still open (X-01 to X-07, X-11) and every test not run with its blocker. Ensure all pass, and ask the user if questions arise.
- [ ] 17. Default synthetic demand builder (D-15)
  - [ ] 17.1 Extend the contract prerequisite test for the D-15 additions (A-15)
    - `test_contract_prerequisites.py` fails while `simtj_contracts` lacks `origin` and `assumptionsVersion` on the demand manifest, `DefaultDemandInputs`, `DEFAULT_DEMAND_ASSUMPTIONS_VERSION`, `DEFAULT_DEMAND_SEED` and the codes `DEFAULT_DEMAND_NO_GATEWAYS` and `DEFAULT_ZONE_SET_INVALID`. Blocked until the `contracts-agent` PR (A-15) merges and this branch rebases.
    - _Requirements: 16.2, 16.10, 16.11, 16.12_
  - [ ] 17.2 Add `default_assumptions.py` with the versioned table
    - Pure module with `DEFAULT_ASSUMPTIONS` (rates per lane by road class, Gateway_Edge cap, Vehicle_Class split, through-traffic share, intrazonal share, Time_Profile, seed 42, trip budget) and `assumptions_hash()`. A test pins the canonical hash to `assumptionsVersion` so an edit without a version bump fails (R-08), and a test asserts the version equals the Contract constant.
    - _Requirements: 16.2_
  - [ ] 17.3 Implement `build_default_request`
    - Pure module `default_request.py`: Gateway_Edge capacity from `sumolib` lanes and edge `type`, exclusion of edges with no `passenger` lane, Traffic_Inputs by direction, pair volumes of criterion 6, largest-remainder class split, budget scaling with `budgetScale`, sorted output, `DEFAULT_DEMAND_NO_GATEWAYS`. Module checklist applies; no `time`, `random` or `os.environ` import.
    - _Requirements: 16.1, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 16.9, 16.12_
  - [ ] 17.4 Carry `origin`, `assumptionsVersion` and the Default_Profile through fingerprint, manifest and persist
    - `fingerprint.py` adds `origin` and `assumptionsVersion` only for `DEFAULT`; `manifest.py` writes `origin`, `assumptionsVersion`, `assumptions.defaultProfile`, `synthetic` and `dataLabel`; `persist` and the `FAILED` Demand_Pointer carry `origin`. A test asserts every existing Zona_Rio_Demand_Fixture checksum and `USER` fingerprint is unchanged, and that a `DEFAULT` manifest without the Synthetic_Label is refused.
    - _Requirements: 16.10, 16.11, 16.13, 16.14_
  - [ ] 17.5 Add the default build entry point to the job input and the CLI
    - `JobInput` accepts a `DefaultDemandInputs` object key; `run_build` reads it, builds the Demand_Request with `build_default_request` and continues unchanged. CLI command `build-default --inputs <path> --network <path>` for local runs. Blocked: the entrypoint environment (`ARTIFACT_BUCKET`, `PROJECTS_TABLE`) is an IR-010 amendment filed to `infra-agent` with the batch before task 10.
    - _Requirements: 16.1, 16.12, 16.13_
  - [ ] 17.6 Write property tests for the default builder
    - Three Hypothesis tests, each in its own `test_property_<nn>_<slug>.py`, numbered after the last existing Correctness Property: determinism of the pure function and of the full SUMO build in two processes (`@pytest.mark.sumo`), semantic validity and the trip budget, and pair-volume conservation and scaling. Each docstring starts `Feature: synthetic-demand, Property <n>: <title>`.
    - **Validates: Requirements 16.15, 16.16, 16.17**
  - [ ] 17.7 Build and commit the default demand fixture
    - `fixtures/zona-rio/demand/default/`: the `DefaultDemandInputs` object (gateways from the `zones-default` fixture of `geospatial-persistence` Requirement 30 criterion 20, consumed read-only), the build outputs, manifest and `SHA256SUMS`, plus a rebuild test that fails on any checksum difference. Blocked on the `zones-default` fixture.
    - _Requirements: 16.9, 16.11, 16.15_
  - [ ] 17.8 Update `design.md` and `README.md`
    - Add "Default demand" to the design (module list, Correctness Properties 18 to 20 each naming its criterion, the SD decision for `DefaultDemandInputs`) and document the assumptions table, `assumptionsVersion` bump rule and the Synthetic_Label in the README, with every unmeasured number labelled "hypothesis".
    - _Requirements: 16.2, 16.11, 16.14_

## Notes

- Property-test sub-tasks are required, never optional. No sub-task in this plan is optional.
- Each task references specific criteria for traceability; the module checklist adds the per-criterion example and boundary tests of `testing.md`.
- Task 1.1 is a shared-file task and merges before any task that imports its dependencies.
- The X-11 ruling (project-`deleting` ConditionCheck, no `FAILED` pointer on that rejection) is implemented in tasks 10.2, 10.4 and 12.1. Design Properties 11 and 17 do not list that failure point, so their generators exclude it and task 10.5 covers it with examples.
- The cloud integration tests of design "Integration" (a `dev` build through `POST /demand-builds`, repeated-request reuse, a real `If-None-Match` rejection, a forced task kill) need credentials and deployed infrastructure, are human-run, and are not tasks here.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["2.1", "4.1", "4.5", "5.1"] },
    { "id": 3, "tasks": ["2.2", "2.3", "4.2", "4.6", "5.2", "5.3"] },
    { "id": 4, "tasks": ["2.4", "3.1", "5.4", "5.5", "5.6"] },
    { "id": 5, "tasks": ["3.2", "5.7", "6.1"] },
    { "id": 6, "tasks": ["3.3", "3.4", "4.3", "6.2"] },
    { "id": 7, "tasks": ["3.5", "4.4", "6.3"] },
    { "id": 8, "tasks": ["6.4", "8.1"] },
    { "id": 9, "tasks": ["8.2", "8.3"] },
    { "id": 10, "tasks": ["8.4"] },
    { "id": 11, "tasks": ["8.5", "8.6", "8.7", "8.8"] },
    { "id": 12, "tasks": ["10.1", "10.2"] },
    { "id": 13, "tasks": ["10.3"] },
    { "id": 14, "tasks": ["10.4"] },
    { "id": 15, "tasks": ["10.5", "10.6", "10.7", "10.8", "10.9", "10.10"] },
    { "id": 16, "tasks": ["12.1", "12.2", "12.3"] },
    { "id": 17, "tasks": ["12.4", "12.5", "12.7"] },
    { "id": 18, "tasks": ["12.6", "12.8", "13.1", "13.3"] },
    { "id": 19, "tasks": ["13.2", "13.4", "14.1"] },
    { "id": 20, "tasks": ["14.2", "14.3", "14.4", "15.1", "15.2"] },
    { "id": 21, "tasks": ["15.3"] },
    { "id": 22, "tasks": ["17.1", "17.2"] },
    { "id": 23, "tasks": ["17.3"] },
    { "id": 24, "tasks": ["17.4", "17.5"] },
    { "id": 25, "tasks": ["17.6", "17.8"] },
    { "id": 26, "tasks": ["17.7"] }
  ]
}
```
