# Implementation Plan: 3d-sumo-scene

> **Primary owner:** `3d-agent`. Every task names its owner in `Owner:`. Run each task as
> that agent (agent picker), or let `simtj-orchestrator` dispatch it. An agent whose owned
> paths differ must delegate to the owner. Cross-owner needs go through "Requests to other
> owners", and the `packages/contracts` change merges first as its own PR with no feature code
> (see `agent-coordination.md`).

## Overview

`3d-sumo-scene` makes the 3D replay look like the SUMO network: lanes, junction surfaces, markings and arrows from `NetworkGeometry`; signal heads animated from real SUMO signal output; four distinct vehicle classes on their lanes; motorcycles in the default demand; and a legend that says when a run has no transit lines. Tasks run in this order, and each task leaves its workspace with its "Verify" commands at exit 0:

1. **Contracts first (`contracts-agent`, tasks 1 and 2):** `SignalStateChunk`, the `ResultManifest` and `RunResultsView` additions, the default-demand version constant, arbitraries and fixtures. One contracts-only PR; everything below rebases on it.
2. **Producers (tasks 3 to 6):** the Runner exports and decimates SUMO signal states (`simulation-agent`), the simulation service validates and presigns them (`simulation-agent`), and the default demand gets `default-demand-1.1.0` (`geo-agent`).
3. **Playback core (tasks 7 and 8, `3d-agent`):** the pure `scene/` modules in `@simtj/playback`, each followed by its property test.
4. **Feature (task 9, `3d-agent`):** geometry loader and worker, MapLibre layers, signals controller, vehicle placement, legend and switches, integration into `PlaybackView`, browser and fixture tests.
5. **Measurement (task 10, `3d-agent`):** the Scene_Benchmark and the `PERFORMANCE.md` section. A human runs the benchmark on the Benchmark_Machine; agents do not state a target as met without a recorded number.

**Module checklist.** Every task that adds a module applies these steps, and the task text does not repeat them:

- Import shared shapes, constants and `parseContract` from `@simtj/contracts` (TypeScript) or `simtj_contracts` (Python). Never redeclare a contract shape. Keep SUMO local x/y out of every browser module.
- Pure-core modules under `packages/playback/src/scene/` import nothing from `maplibre-gl`, `three`, `react`, DOM globals or timers (the purity lint of `3d-playback` task 1.1). Pure Python modules in `simtj_runner` and `simtj_demand` do no I/O.
- Take every user-visible string from the Message_Catalog through `t()` in the `playback` namespace and use "road segment" and "intersection" in copy. Never write catalog values; the keys are in the X-01 request to `web-shell-agent`. Announce only through `announce()`, once per user action, never per clock tick.
- Write example tests per criterion (`testing.md`): one happy path with explicit input and output, one invalid input asserting the documented code or message, and a boundary case where one applies.
- Verify: `pnpm --filter @simtj/playback test`, `typecheck` and `lint` for core tasks; `pnpm --filter @simtj/web test`, `typecheck` and `lint` for feature tasks; `uv run pytest <path>`, `uv run ruff check .` and `uv run ruff format --check .` for Python tasks; `pnpm --filter @simtj/contracts build` and `test` for contract tasks.

**Property tests.** All 14 Correctness Properties are required, never optional. Each has exactly one test in its own file (Property 7 has two, one per half: the contract round trip in task 1.4 and the playback decode preservation in task 7.12) (`<module>.property-<N>.test.ts` or `test_property_<nn>_<slug>.py`) beside the unit under test, tagged `// Feature: 3d-sumo-scene, Property N: <property text>` (TypeScript) or a docstring starting `Feature: 3d-sumo-scene, Property N:` (Python). The 100-example budget and the deterministic CI seed come only from the repo-wide setup; no test passes `numRuns` or a seed. Properties 1 to 3, 6 and 8 to 12 run in `@simtj/playback`; Property 4 in `containers/sumo-runner`; Property 5 in `services/simulation`; Property 7 in `packages/contracts` (TypeScript and Python); Properties 13 and 14 in `packages/demand`.

**Path ownership.** `3d-agent` edits only `packages/playback/**` and `apps/web/src/features/playback/**`. It edits nothing under `apps/web/src/shared/**`, `apps/web/src/app/**`, `apps/web/*` config files, `packages/contracts/**`, `containers/**`, `services/**`, `packages/demand/**`, `fixtures/**`, `tests/e2e/**` or the root manifests; those needs are requests below. Branches follow `feat/3d-sumo-scene-<task>`.

**Requests to other owners.** Consumed only after they merge; contract prerequisite tests (tasks 7.1 and 9.7) fail naming each missing item with its request ID.

- **X-01 `web-shell-agent` (shared paths, serialized merge):** the `playback.scene.*` Message_Catalog keys in `en-US.json` and `es-MX.json` listed in design "Message_Catalog keys", including `playback.scene.noTransit` with the exact `es-MX` value "No hay líneas de transporte en este escenario" and the `es-MX` fluent-speaker review. Also the `playback` Runtime_Config or route context that gives `areaId` for the artifact endpoint if the run record does not (A-14).
- **X-02 `contracts-agent`:** tasks 1.1 to 1.3 below, as one contracts-only PR that merges first.
- **X-03 `simulation-agent` and `geo-agent`:** a committed Zona Río run fixture with a signalized junction, signal chunks (`fixtures/zona-rio/run-baseline/signal-states-*.json.gz`), its manifest with `signalStateKeys`, `signalStateChunks`, `inputSummary` and `artifactChecksums`, and the matching `tls-states.xml` excerpt (the reference for the replay test). `geo-agent` owns the `fixtures/` path and produces it from the Runner output of task 3.4. Consumed read-only by task 9.9.
- **X-04 `comparison-agent`:** confirm whether a Runner version or `.sumocfg` checksum difference caused by the new additional file makes runs incomparable, and if so, how the gate should treat the change (A-13). Must be answered before task 3.4 merges.
- **X-05 human owner of `docs/AIDLC_SPEC_MAP.md`:** record the D-15 successor (default split 87/5/8 under `default-demand-1.1.0`, hypothesis, synthetic) and the `synthetic-demand` amendment of Requirement 16 criteria 2 and 8. `docs/` has no agent owner in `structure.md`.
- **X-06 `integration-owner` (`tests/e2e/**`):** update `tests/e2e/default-demand/default-demand.spec.ts` expectations from `default-demand-1.0.0` to `default-demand-1.1.0` for new builds, add the signal and legend steps to the replay path, and add the REQ-3D-SUMO-SCENE-01 to 17 rows to the traceability matrix.
- **X-07 `map-editor-agent`:** a visible, keyboard-reachable "New bus route" control in the editor toolbar and, optionally, a deep link (`tool=transit` query parameter) that opens the editor at that tool for a scenario version, so the Transit_Hint names a control that exists (Requirement 13 criteria 5 and 7).
- **X-08 `infra-agent`:** only if A-11 proves false (key-prefix policy or `MAX_RESULT_URLS` blocks the signal keys).
- **X-09 `web-shell-agent`:** composition in `apps/web/src/app/` needs no change, since the scene mounts inside the Playback_Module; confirm no change is needed.

No task deploys anything, starts a watch process or a dev server. Every command is single-shot.

## Tasks

- [x] 1. Contracts PR (X-02, merges first)
  - [x] 1.1 Add the `SignalStateChunk` contract and signal constants
    - **Owner:** `contracts-agent`.
    - Add `packages/contracts/src/run/signal-state-chunk.ts` with `SignalStateChunkSchema`, `SignalChangeListSchema` and the refinements of Requirement 5.2 and 5.3 (strictly increasing `t` inside `(startSeconds, endSeconds]`, state length equals `linkCount`, no repeated state, `DUPLICATE` `tlsId`, characters in `CONNECTION_STATES`). Register it in `registry.ts` with `CURRENT_SCHEMA_VERSION.SignalStateChunk`.
    - Add `packages/contracts/src/constants/signals.ts` with `SIGNAL_CHUNK_SECONDS`, `MAX_SIGNAL_STATE_KEYS`, `MAX_SIGNALS_PER_CHUNK`, `MAX_SIGNAL_CHANGES_PER_CHUNK`, `MAX_SIGNAL_CHUNK_BYTES`, `DEFAULT_SIGNAL_HEAD_LIMIT` with the starting values of A-04, and add them to the bounds table and the Python `_generated/constants.py` with the parity test.
    - Add the Python twin of every refinement in `refinements.py`, regenerate the JSON Schema and the Pydantic mirror, and add valid and invalid fixtures under `fixtures/valid|invalid/signal-state-chunk/`.
    - Add a `signalStateChunkKey(runId, chunkIndex)` Key_Builder function in TypeScript and Python with a parity fixture.
    - Verify: `pnpm --filter @simtj/contracts build`, `pnpm --filter @simtj/contracts test`, `uv run pytest packages/contracts/python`.
    - _Requirements: 5.1, 5.2, 5.3, 5.7, 5.8_
  - [x] 1.2 Extend `ResultManifest` and `RunResultsView`
    - **Owner:** `contracts-agent`.
    - Add optional `signalStateKeys`, `signalStateChunks` and `inputSummary` (`transitRouteCount`, `signalizedJunctionCount`) to `ResultManifestSchema` in `run.ts`, with the refinements: unique keys, a matching `artifactChecksums` entry per key, `signalStateChunks` aligned by position, ordered, non-overlapping and within `durationSeconds`. Keep every existing field and fixture valid.
    - Include `signalStateKeys` in the presigned `urls` rule of `RunResultsView` and raise `MAX_RESULT_URLS` (and its Python twin) so that trajectory, signal, metrics and edge-metrics keys fit.
    - Add fixtures: a manifest with signals, with `signalStateKeys: []`, without signal fields, and one invalid per refinement.
    - Verify: as task 1.1.
    - _Requirements: 5.4, 5.5, 5.6, 5.10_
  - [x] 1.3 Default-demand version, arbitraries and records
    - **Owner:** `contracts-agent`.
    - Set `DEFAULT_DEMAND_ASSUMPTIONS_VERSION` to `default-demand-1.1.0` in `constants/default-demand.ts` and the Python twin; keep `ASSUMPTIONS_VERSION_PATTERN`; keep the `default-demand-1.0.0` fixtures valid (the pattern accepts both) and add a `1.1.0` fixture of `DefaultDemandInputs`.
    - Add the `SignalStateChunk` arbitrary to `@simtj/contracts/testing` and the Hypothesis strategy to the Python testing module, and extend the `ResultManifest` arbitrary with the optional signal fields.
    - Record the starting values of A-04 and the `signalStateKeys` absent-versus-empty meaning in `packages/contracts/DECISIONS.md`, and add a `CHANGELOG.md` entry.
    - Verify: as task 1.1.
    - _Done with two recorded deviations (`packages/contracts/DECISIONS.md` DC-44):_ `DEFAULT_DEMAND_ASSUMPTIONS_VERSION` stays `default-demand-1.0.0` and the new `DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT` is `default-demand-1.1.0`, because the producers (`packages/demand`, `services/api`, `packages/geospatial`) read the constant and have no `1.1.0` table yet; a one-line contracts PR switches it after task 5. `signalStateChunkKey` takes `{ projectId, runId, chunkIndex }`, and a state character outside `CONNECTION_STATES` is `INVALID_FORMAT` (there is no `INVALID_VALUE` field code).
    - _Requirements: 5.5, 5.7, 14.2_
  - [x] 1.4 Write property test for the SignalStateChunk round trip
    - **Owner:** `contracts-agent`.
    - **Property 7: SignalStateChunk round trip and decode preservation** (contract half: TypeScript serialize, parse, serialize, Python parse, equal value; fast-check and Hypothesis).
    - **Validates: Requirements 5.9**

- [ ] 2. Checkpoint - contracts merged
  - Ensure all tests pass, ask the user if questions arise. Dependent branches rebase on `main` after the contracts PR lands.

- [x] 3. Runner signal export (`containers/sumo-runner`)
  - [x] 3.1 Add the `tls-states.add.xml` input and verify SUMO output
    - **Owner:** `simulation-agent`.
    - In `sumocfg.py` add `TLS_STATES_ADD_FILE` and `TLS_STATES_OUTPUT_FILE`, add the file to `INPUT_FILE_ORDER` (after `TLS_ADD_FILE`) and to the `additional-files` option only when present, and add `tls_states_additional(tls_ids)` writing canonical XML with `timedEvent type="SaveTLSStates"` (`source` omitted when `tls_ids` is `None`).
    - Add a real-binary test on the Zona Río fixture network with a signalized junction: run `sumo` 1.28 with the file and assert that `tls-states.xml` has `tlsState` rows for every signalized junction. If source-less output misses signals, switch the builder to one `timedEvent` per sorted `tlsId` with one `dest` each and document the result in `containers/sumo-runner/README.md` (A-01).
    - Update the `.sumocfg` header test: the header lists the new file with its checksum when present and not otherwise.
    - Verify: `uv run pytest containers/sumo-runner`, `uv run ruff check .`, `uv run ruff format --check .`.
    - _Requirements: 6.1, 6.2_
  - [x] 3.2 Implement `signals.py`: parse, decimate, chunk, write
    - **Owner:** `simulation-agent`.
    - `iter_tls_states(path)` (streaming `iterparse`, memory bounded), `decimate(rows, signals=...)`, `chunk_signals(...)` (chunk by `SIGNAL_CHUNK_SECONDS`, `initial` per chunk, one entry per signalized junction in every chunk, halving on bound overflow, `SIGNAL_EXPORT_TOO_LARGE` when a one-step window still exceeds the bounds) and `write_signal_chunks(...)` (canonical JSON, gzip with a fixed header, validated against `SignalStateChunk` before returning).
    - Signalized junction ids and link counts come from the candidate `net.xml` through `sumolib`.
    - Add `SIGNAL_OUTPUT_INVALID` and `SIGNAL_EXPORT_TOO_LARGE` to the Runner error catalogue with `retryable` false, and log `runId`, `correlationId`, signal count, chunk count, change count, bytes and duration.
    - Example tests: initial state kept, repeated state dropped, change at a chunk boundary, empty output with signalized junctions fails, no signalized junction writes nothing.
    - _Requirements: 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.12_
  - [x] 3.3 Write property test for decimation and chunking
    - **Owner:** `simulation-agent`.
    - **Property 4: Signal decimation and chunking reproduce SUMO's states exactly** (`test_property_04_signal_decimation.py`, Hypothesis rows over `rGgyuo`, several signals, generated `chunk_seconds`).
    - **Validates: Requirements 6.3, 6.4, 6.9, 6.10, 6.11**
  - [x] 3.4 Wire the export into the pipeline and the manifest
    - **Owner:** `simulation-agent`.
    - In `pipeline.py` add the file to the generated inputs when the network has signalized junctions, parse and decimate after SUMO ends, upload the chunks, and in `manifest.py` write `signalStateKeys` (empty array when no signalized junction), `signalStateChunks`, one `artifactChecksums` entry per key and `inputSummary` (`transitRouteCount` from the applied transit routes, `signalizedJunctionCount` from the network). Fail the run, not `SUCCEEDED`, on a missing or invalid signal output.
    - Bump the Runner version and keep `fcd.xml` handling unchanged. Add an end-to-end Runner test over the Zona Río fixture asserting byte-identical signal chunks for two runs and a manifest that passes the contract.
    - Produce the X-03 fixture files under a scratch path and hand them to `geo-agent` (X-03). Do not merge before X-04 is answered.
    - _Requirements: 6.1, 6.5, 6.7, 6.8, 7.1, 7.6_

- [x] 4. Simulation service validation and presign (`services/simulation`)
  - [x] 4.1 Validate signal artifacts in the manifest validator
    - **Owner:** `simulation-agent`.
    - Extend manifest validation: every `signalStateKeys` key has an `artifactChecksums` entry, the object exists, its SHA-256 matches, ranges are ordered, non-overlapping and within `durationSeconds`; each chunk's `runId` and `networkRevisionId` match the run and each `tlsId` is a signalized junction of the revision's NetworkGeometry. Failure gives `MANIFEST_INVALID` and a `FAILED` run.
    - Example tests with an in-memory store: missing checksum, wrong checksum, missing object, foreign `tlsId`, wrong `runId`, valid manifest with `signalStateKeys: []`, valid manifest without signal fields.
    - Verify: the service test command of `services/simulation` (`pnpm --filter` or `uv run pytest services/simulation`, as scaffolded), plus lint and typecheck.
    - _Requirements: 7.2, 7.3_
  - [x] 4.2 Write property test for manifest acceptance
    - **Owner:** `simulation-agent`.
    - **Property 5: A manifest with signal keys is accepted if and only if checksums and ranges are consistent**.
    - **Validates: Requirements 5.4, 7.7**
  - [x] 4.3 Presign signal keys in the results endpoint
    - **Owner:** `simulation-agent`.
    - Add every `signalStateKeys` entry to the presigned `urls` of `GET /runs/{runId}/results`, with the 900-second expiry and no change to authorization. Example tests: URLs present for each key, none for a manifest without signal fields, authorization tests unchanged.
    - _Requirements: 7.4, 7.5_

- [ ] 5. Default demand `default-demand-1.1.0` (`packages/demand`)
  - [x] 5.1 Add the 1.1.0 assumptions table and the class split
    - **Owner:** `geo-agent`.
    - Make `DEFAULT_ASSUMPTIONS` a mapping keyed by `assumptionsVersion`; keep the `default-demand-1.0.0` row byte-for-byte; add `default-demand-1.1.0` with the split 870, 50, 80 per mille and every other value as in 1.0.0. Add `split_by_class(volume, split_permille)` to `allocation.py` (largest remainder, ties to the earlier class in the order `passenger`, `motorcycle`, `truck`).
    - Example tests: the table snapshot, `split_by_class(100, …)` gives 87, 5, 8, `split_by_class(1, …)` gives 1, 0, 0, `split_by_class(0, …)` gives 0, 0, 0.
    - Verify: `uv run pytest packages/demand`, `uv run ruff check .`, `uv run ruff format --check .`.
    - _Requirements: 14.1, 14.3, 14.4_
  - [x] 5.2 Write property test for the class split
    - **Owner:** `geo-agent`.
    - **Property 13: The class split is exact and within one vehicle of the share** (`test_property_13_class_split.py`).
    - **Validates: Requirements 14.4, 14.10**
  - [ ] 5.3 Use the split in `build_default_request` and keep 1.0.0 stable
    - **Owner:** `geo-agent`.
    - `build_default_request` reads the table by `assumptionsVersion`; for 1.1.0 it emits `passenger`, `motorcycle` and `truck` OD_Cells with the `VTYPE_DEFAULTS` motorcycle vType and no other class; for 1.0.0 it is unchanged. Record the class split and the motorcycle volume in `assumptions.defaultProfile`, keep `origin` `DEFAULT`, `synthetic` true and `dataLabel` `SYNTHETIC_DEMAND`.
    - Add a rebuild test: the Zona Río fixture with `default-demand-1.0.0` keeps its committed checksums; a 1.1.0 build adds a fixture under `fixtures/zona-rio/demand-1.1.0/` with checksums. Add an unroutable-motorcycle threshold example (`DEMAND_UNROUTABLE_THRESHOLD`).
    - _Requirements: 14.3, 14.5, 14.6, 14.7, 14.9_
  - [x] 5.4 Write property test for default request determinism
    - **Owner:** `geo-agent`.
    - **Property 14: The default request is deterministic under `default-demand-1.1.0`** (extends the synthetic-demand determinism test; no new fixture network).
    - **Validates: Requirements 14.5, 14.11**
  - [x] 5.5 Amend the `synthetic-demand` spec text and hand off the D-15 record
    - **Owner:** `geo-agent`.
    - In `.kiro/specs/synthetic-demand/requirements.md` amend Requirement 16 criterion 2 (the split values per version) and criterion 8 (motorcycle allowed from `default-demand-1.1.0`), in its own spec PR. Prepare the D-15 successor text for X-05 and include it in the PR description.
    - _Requirements: 14.8_

- [ ] 6. Checkpoint - producers merged
  - Ensure all tests pass, ask the user if questions arise. Confirm X-03 fixture, X-04 answer and the contract prerequisites exist before task 7.1 and task 9.9.

- [x] 7. Playback core (`packages/playback/src/scene/`)
  - [x] 7.1 Constants, local meters and the contract prerequisite test
    - **Owner:** `3d-agent`.
    - `scene/constants.ts` per design, `scene/local-meters.ts` (`localFrame`, `toLocal`, `toLngLat`), and `scene/contract-prerequisites.test.ts` importing `NetworkGeometry`, `SignalStateChunk`, `SIGNAL_CHUNK_SECONDS`, `MAX_SIGNAL_CHANGES_PER_CHUNK`, `CONNECTION_STATES`, `ResultManifest.signalStateKeys` (through a valid fixture), and failing with the request ID (X-02) of each missing name.
    - Export `scene/` additively from `@simtj/playback`.
    - _Requirements: 1.2, 4.5_
  - [x] 7.2 Testing arbitraries for the scene
    - **Owner:** `3d-agent`.
    - In `@simtj/playback/testing` add arbitraries for lane shapes and widths, edges with 1 to 6 lanes, NetworkGeometry with traffic-light connections, decoded signal chunks with a reference step function, and visible vehicle lists, using `@simtj/contracts/testing` for shared shapes.
    - _Requirements: 1.7, 2.6, 8.9, 9.9, 11.8_
  - [x] 7.3 Implement the Lane_Surface_Builder
    - **Owner:** `3d-agent`.
    - `offsetPolyline` with bounded mitre, `laneSurface`, `connectionSurface`, `junctionSurface`, `isMotorLane`. Example tests: a straight 3.2 m lane gives a 3.2 m wide rectangle; a lane with `allow` `[]` gives `motor` false; a junction with `shape` null gives `null`; a 90 degree bend does not spike beyond the mitre limit.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_
  - [x] 7.4 Write property test for lane polygons
    - **Owner:** `3d-agent`.
    - **Property 1: Lane polygons are closed, have the lane width and contain the centerline** (`lane-surface.property-1.test.ts`).
    - **Validates: Requirements 1.2, 1.7, 1.8**
  - [x] 7.5 Implement the Marking_Builder and Arrow_Builder
    - **Owner:** `3d-agent`.
    - `edgeMarkings`, `laneArrow`, `arrowVariant` per design. Example tests: two motor lanes give 3 markings (2 solid, 1 dashed); a bus-only lane next to a car lane counts as motor; a 15 m lane puts the arrow at the midpoint; a lane with `l` and `s` connections gives `mixed`; `t` gives `left`.
    - _Requirements: 2.1, 2.3, 2.4_
  - [x] 7.6 Write property test for the markings count
    - **Owner:** `3d-agent`.
    - **Property 2: Markings count matches the motor lanes**.
    - **Validates: Requirements 2.1, 2.6**
  - [x] 7.7 Write property test for the arrow bearing
    - **Owner:** `3d-agent`.
    - **Property 3: Arrow bearing follows the lane**.
    - **Validates: Requirements 2.3, 2.7**
  - [x] 7.8 Implement the Signal_Head_Builder and Signal_Color_Map
    - **Owner:** `3d-agent`.
    - `buildSignalHeads`, `appearanceOf`, `APPEARANCE_STYLES` per design (colors `#E53935`, `#FDD835`, `#43A047`, `#9E9E9E`, `#BDBDBD`; shapes square, triangle, circle, ring, diamond). Example tests: a head sits 0.8 m right of the lane edge at the stop line; two heads on one lane are 1.5 m apart along the lane; duplicate (`tlsId`, `tlsLinkIndex`) gives one head; `appearanceOf('G')` is green and `appearanceOf('?')` is unknown; contrast of the five colors against `#202124` is at least 3:1.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 17.6_
  - [x] 7.9 Write property test for the color map
    - **Owner:** `3d-agent`.
    - **Property 8: The Signal_Color_Map is total and distinct**.
    - **Validates: Requirements 9.3, 9.4, 9.8**
  - [x] 7.10 Implement the signal decoder and Signal_Timeline
    - **Owner:** `3d-agent`.
    - `decodeSignalChunk` (contract, `runId`, `networkRevisionId`, known `tlsId` checks), `stateAt` (binary search on `Float64Array` times), `statesAt`, `diffHeads`. Example tests: state before the first change is `initial`; state at a change time is the new state; an unknown `tlsId` fails with `UNKNOWN_TLS`; a wrong `runId` fails with `RUN_MISMATCH`.
    - _Requirements: 8.1, 8.4, 8.6, 8.8_
  - [x] 7.11 Write property test for the Signal_Timeline
    - **Owner:** `3d-agent`.
    - **Property 6: The Signal_Timeline equals the reference step function and has no history**.
    - **Validates: Requirements 8.1, 8.9, 8.10**
  - [x] 7.12 Write property test for the head-to-state mapping and decoder preservation
    - **Owner:** `3d-agent`.
    - **Property 9: A Signal_Head shows the state character at its link index** (`signal-heads.property-9.test.ts`), and the playback half of **Property 7** (decode preserves every `tlsId`, `initial`, change time and state; `signal-decoder.property-7.test.ts`).
    - **Validates: Requirements 8.11, 9.1, 9.9, 9.10**
  - [x] 7.13 Implement the scene mode and transit message functions
    - **Owner:** `3d-agent`.
    - `deriveSceneMode` and `transitMessage` per design. Example tests for each of the nine and six input combinations respectively, and the contradictory case (bus seen, count 0) giving `none`.
    - _Requirements: 10.1, 10.2, 10.4, 10.5, 13.2, 13.3, 13.4_
  - [x] 7.14 Write property test for the scene mode
    - **Owner:** `3d-agent`.
    - **Property 10: The scene mode is total and `STATES` needs every condition**.
    - **Validates: Requirements 10.1, 10.2, 10.4, 10.5, 10.6**
  - [x] 7.15 Write property test for the transit message
    - **Owner:** `3d-agent`.
    - **Property 12: The transit message is total and the No_Transit_Note needs a count of zero**.
    - **Validates: Requirements 13.2, 13.3, 13.4, 13.8**
  - [x] 7.16 Implement the legend model
    - **Owner:** `3d-agent`.
    - `buildLegend(groups)` over the 3d-playback `groupVehicles`, in `RENDERED_VEHICLE_TYPES` order with the generic group last, only non-empty groups. Add the four-class mesh test: `meshSignature` of `passenger`, `motorcycle`, `bus` and `truck` pairwise distinct, lengths from `VTYPE_DEFAULTS` and `TRANSIT_BUS_LENGTH_METERS`, widths ordered `motorcycle` < `passenger` < `truck` ≤ `bus`.
    - _Requirements: 11.1, 11.2, 11.6, 11.7_
  - [x] 7.17 Write property test for the legend counts
    - **Owner:** `3d-agent`.
    - **Property 11: Legend counts equal the Vehicle_Grouper counts**.
    - **Validates: Requirements 11.6, 11.7, 11.8**
  - [x] 7.18 Implement `build-scene.ts`
    - **Owner:** `3d-agent`.
    - `buildScene(geometry)` returns the four collections and counts, in document order, with `featureId` equal to the source id. Example tests: the Zona Río NetworkGeometry fixture gives the counts of the document (lanes, connections, junctions) and one head per tls link; a geometry without traffic-light connections gives an empty heads collection.
    - _Requirements: 1.1, 1.3, 2.1, 2.3, 9.1_

- [x] 8. Checkpoint - playback core
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 9. Playback feature (`apps/web/src/features/playback/scene/`)
  - [x] 9.1 Geometry loader and worker
    - **Owner:** `3d-agent`.
    - Add the `networkGeometry` artifact endpoint to `endpoints.ts`, `geometry-loader.ts` and `geometry.worker.ts` per design: presign through the Api_Client with `X-Correlation-Id`, fetch without credentials, size check before `JSON.parse`, `parseContract('NetworkGeometry', …)`, `networkRevisionId` check, `buildScene` in the worker, result union `ready | absent | invalid | failed`. Fallback to `roads.geojson` with the Fallback_Note; log `PLAYBACK_SCENE_GEOMETRY_INVALID` and `PLAYBACK_SCENE_GEOMETRY_FAILED`; no presigned URL in logs, storage or events.
    - Example tests: `NOT_FOUND` gives `absent`; an oversized body gives `invalid` without calling `JSON.parse`; a revision mismatch gives `invalid`; a 500 gives `failed`; `roads.geojson` unreadable gives the road-network error and the replay continues.
    - _Requirements: 3.1, 3.2, 3.4, 3.5, 3.6, 4.1, 4.2, 4.3, 4.4, 4.6, 4.7_
  - [x] 9.2 MapLibre scene layers
    - **Owner:** `3d-agent`.
    - `scene-layers.ts`: sources and layers of the design table, `beforeId` search for the first building extrusion or base-map symbol layer, fallback anchor with `PLAYBACK_SCENE_LAYER_ANCHOR_MISSING`, idempotent `removeScene`, `ensureScene` after a style reload, the three visibility switches, the SDF arrow and head icons registered with `map.addImage` from the Playback_Module. Tests with a fake map recording `addSource`/`addLayer` order: bottom-to-top order, `vehicle-layer` added last, ids prefixed `scene-`, no duplicate ids after reload, anchor missing case.
    - Add the Simplified_Roads_Layer from `roads.geojson`, shown only with the Fallback_Note.
    - _Requirements: 1.6, 2.2, 2.5, 3.2, 9.6, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 17.2_
  - [x] 9.3 Signals controller
    - **Owner:** `3d-agent`.
    - `signals-controller.ts` per design: plan signal chunks with the existing `planChunks`, load through the shared chunk worker parameterized with `kind: 'signal'` (SHA-256, `DecompressionStream`, URL refresh), a separate cache of 4, `statesAt` per frame, `diffHeads`, `setFeatureState` for changed heads only, `POLES_ONLY` on checksum or contract failure, "Loading signal states" while the chunk is missing, the out-of-range link log once per run. Appearance is read only through the Signal_Timeline.
    - Tests: a seek shows the new time's states after the chunk decodes; only changed heads are updated in one frame; checksum mismatch gives `POLES_ONLY` and the clock keeps running; a run without `signalStateKeys` gives `POLES_ONLY` with no red, yellow or green; a static test asserts no module under `scene/` derives a state from vehicles, time of day or a fixed cycle.
    - _Requirements: 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 9.7, 9.10, 10.1, 10.3, 10.5, 16.3_
  - [x] 9.4 Place vehicles by their front bumper
    - **Owner:** `3d-agent`.
    - In `placement.ts` apply `-length / 2` along the heading so that the frame position is the front face of the mesh. Keep rotation from `headingDeg`. Example tests: a heading of 0 degrees moves the mesh center `length / 2` metres south of the frame position; the offset scales with each class length (motorcycle 2.2 m, truck 7.1 m, bus 12.0 m).
    - _Requirements: 11.3_
  - [x] 9.5 Scene controls, notes, legend and summary
    - **Owner:** `3d-agent`.
    - `SceneControls.tsx` (three labeled switches, keyboard reachable, default on), `SceneNotes.tsx` (Fallback_Note, Signals_Unavailable_Note, errors, "Loading signal states"), `VehicleClassLegend.tsx` (rows, No_Transit_Note and Transit_Hint per `transitMessage`, link to the editor for the scenario version), and the extension of `scene-summary.ts`: lane count, signalized intersections, Signal_Summary_Line, legend counts, the simulated-and-synthetic sentence, the schematic-heads sentence and the No_Transit_Note. Announce notes once per user action.
    - Tests in both locales: each mode of `deriveSceneMode`, each `transitMessage`, the `es-MX` No_Transit_Note equals "No hay líneas de transporte en este escenario", the legend lists only present types, a switch changes only its layers.
    - _Requirements: 3.3, 9.5, 10.2, 10.3, 11.6, 11.7, 13.2, 13.3, 13.4, 13.5, 13.6, 16.2, 17.1, 17.2, 17.3, 17.4_
  - [x] 9.6 Integrate the scene into `PlaybackView`
    - **Owner:** `3d-agent`.
    - Mount the scene on a Replayable_Run after the map style loads, wire the loader, layers, controller and controls to the Replay_Session clock, keep the Label_Bar `REPLAY`, `SIMULATED` and `SYNTHETIC DEMAND` unchanged, keep attributions visible, render nothing for failed runs, remove the scene on Replay_Session end. Add no import from `features/editor`.
    - Tests: failed run renders no lanes, signals or vehicles; labels present; unmount removes sources and layers; a scenario with `inputSummary.transitRouteCount` 0 shows the No_Transit_Note.
    - _Requirements: 4.8, 12.5, 16.1, 16.4, 16.5_
  - [x] 9.7 Catalog key and prerequisite test
    - **Owner:** `3d-agent`.
    - Extend the playback catalog test: every `playback.scene.*` key of design exists in `en-US` and `es-MX` (failing with the X-01 request ID per missing key), uses no Banned_Wording_List phrase, and the head appearance labels exist. Extend the feature contract-prerequisite test with the `ResultManifest` signal fields and `RunResultsView` signal URLs.
    - _Requirements: 16.6, 17.4_
  - [x] 9.8 Browser tests
    - **Owner:** `3d-agent`.
    - In `pnpm --filter @simtj/web test:browser`: the real MapLibre style gets `scene-*` layers below the building layer with the Vehicle_Layer last, an axe-core run over the legend, switches and notes with zero violations, and the worker parses the Zona Río NetworkGeometry off the main thread.
    - _Requirements: 4.4, 12.1, 12.2, 17.5_
  - [ ] 9.9 Fixture integration tests
    - **Owner:** `3d-agent`.
    - Read-only over the X-03 fixture: (a) at the first frame of each vehicle, the mesh center is within half of the occupied lane's `widthMeters` of the lane shape; (b) signal replay: at sampled times the head appearances equal the characters of the `tls-states.xml` excerpt; (c) an older manifest fixture without signal fields shows poles only with the Signals_Unavailable_Note; (d) a fixture without NetworkGeometry shows the fallback note.
    - _Requirements: 3.1, 8.1, 10.1, 11.4_

- [ ] 10. Measurement
  - [ ] 10.1 Scene_Benchmark script
    - **Owner:** `3d-agent`.
    - Add `bench/scene-benchmark` under `apps/web/src/features/playback/bench/` that replays the fixed fixture for 60 s of wall time at 300 and 1000 vehicles, on the Zona Río NetworkGeometry and on a synthetic fixture with at least 5,000 lanes, recording fps p50 and p5, JS heap, parse and build duration, time to first lane render and the longest main-thread task during build. Unit-test the statistics code with fixed frame-time arrays. Agents write and unit-test it; a human runs it. The `bench` script entry and Playwright config are a request to `web-shell-agent` if the existing `bench:playback` script cannot take a `--scene` flag.
    - _Requirements: 15.1, 15.2_
  - [ ] 10.2 `PERFORMANCE.md` section and document test
    - **Owner:** `3d-agent`.
    - Add the "SUMO scene" section to `apps/web/src/features/playback/PERFORMANCE.md` with the Benchmark_Machine, the hypotheses of Requirement 15.4, and the result table with every cell "not measured" until a human records numbers. Extend `performance-doc.test.ts`: the section exists, no target is marked met without a number, and a target marked not met names a mitigation.
    - _Requirements: 15.3, 15.4, 15.6, 15.7_

- [ ] 11. Final checkpoint - ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise. Confirm X-01, X-03, X-04, X-06 and X-07 landed, and that the human-run benchmark numbers are recorded before the spec is marked complete.

## Notes

- All 14 property tests are required. No sub-task in this plan is optional.
- Task 1 is a shared-file task and merges first; tasks 3 to 5 and 7 rebase on it. Tasks 3.4 and 5.3 produce fixtures that `geo-agent` commits under `fixtures/` (X-03).
- Task 3.1 settles the A-01 question about `SaveTLSStates` without a `source` attribute on the real SUMO 1.28 binary before 3.2 depends on the output shape.
- Task 9.4 is the only change to the existing Vehicle_Layer; the meshes themselves stay as defined in `3d-playback`.
- The Scene_Benchmark is human-run on the Benchmark_Machine; no target is stated as met without a recorded number (Requirement 15).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["1.4"] },
    { "id": 4, "tasks": ["3.1", "5.1", "7.1"] },
    { "id": 5, "tasks": ["3.2", "5.2", "5.3", "7.2", "7.3", "7.5", "7.8", "7.10", "7.13", "7.16"] },
    { "id": 6, "tasks": ["3.3", "3.4", "4.1", "5.4", "7.4", "7.6", "7.7", "7.9", "7.11", "7.12", "7.14", "7.15", "7.17", "7.18"] },
    { "id": 7, "tasks": ["4.2", "4.3", "5.5", "9.1", "9.2", "9.3", "9.4"] },
    { "id": 8, "tasks": ["9.5"] },
    { "id": 9, "tasks": ["9.6", "9.7"] },
    { "id": 10, "tasks": ["9.8", "9.9", "10.1"] },
    { "id": 11, "tasks": ["10.2"] }
  ]
}
```
