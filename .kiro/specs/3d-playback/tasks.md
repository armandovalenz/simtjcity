# Implementation Plan: 3d-playback

> **Owner:** `3d-agent` — this spec's owned paths are in `.kiro/steering/structure.md`.
> Run these tasks as `3d-agent` (agent picker), or let `simtj-orchestrator` dispatch them.
> An agent whose owned paths differ must delegate to the owner, not edit across the
> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any
> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)

## Overview

`3d-playback` builds the pure `@simtj/playback` package and the playback Feature_Module under `apps/web/src/features/playback/`, following the module layout in `design.md`. Tasks run in dependency order, and each task leaves its workspace in a state where its "Verify" commands exit 0:

1. Build `@simtj/playback`: package setup with the purity lint, the constants, the Chunk_Decoder with its heading pre-pass, the Simulation_Clock on integer microsecond ticks, the track window and Interpolator, Height_Placement, the Vehicle_Grouper and the mesh specs including the Generic_Mesh, the chunk planner and evictions, the congestion ramp (P1), the role view model, the live-feed reducer, the camera, detail and Scene_Summary models, and the `./testing` arbitraries. Close with the core checkpoint.
2. Build the feature: the `endpoints.ts` table, the closed log builder, the Role_Gate, the session reducer and `route-run.ts` with the `?runId=` write-back, the Chunk_Loader and its worker (SHA-256 verify, `DecompressionStream`, transferables, presigned URL refresh), the Vehicle_Layer (Three.js custom layer in the map's WebGL2 context, one `InstancedMesh` per group, Mercator placement, disposal, context loss), the Building_Layer, the Telemetry_Layer with the live-feed binding (bus only, no MQTT), the highlight and Congestion_Layer (P1), the terrain controller with the Elevation_Sampler, toggle, note and attribution, the Playback_Controls with keymap and loop, the Scene_Summary, the WebGL fallback, the mid-session 404 for a deleting project, the LIVE/REPLAY label and the `en-US`/`es-MX` catalog key check. Close with the feature checkpoint.
3. Finish with the axe browser test, the benchmark (Playwright script, seeded synthetic fixture, report) and `PERFORMANCE.md`, the replay integration tests over the committed Local_Runner_Mode run fixture, and the gate G4 checkpoint.
4. Tasks 37 to 44 (amendment) add the camera, the focus ranker and the ambient pedestrians (Requirements 21 to 23): the pure core first (camera rig and mode reducer, focus ranker, pedestrian plan and fallback, Properties 25 to 31), then the feature (Camera_Controller, keys, panel, Focus_Panel, Pedestrian_Layer, toggle and label), then catalog, axe and benchmark rows, then a checkpoint. They touch only `packages/playback/**` and `apps/web/src/features/playback/**`.

4. Replay 2D (tasks 26 to 36, Requirements 16 to 20): the clock loop and the pure Replay 2D models in `@simtj/playback`, the hoisted Replay_Session, the Vehicle_Layer_2D with SDF icons, the legend, Repeat and the 2D/3D switch in the feature, the two requests to `map-editor-agent` and `web-shell-agent` that make the composed page possible, the 2D benchmark and the 2D checkpoint. The tasks are in the `Replay 2D` block after task 25.

**Copy checklist.** Every task that renders user-visible text applies these steps, and the task text does not repeat them:

- Take every string from the Message_Catalog through `useT()` or `t()`, in the `playback` namespace. The feature never writes catalog values; every key goes into the X-05 request to `web-shell-agent` (see "Requests to other owners") and task 20.6 checks the key list.
- Use "road segment" and "intersection" in copy, never "edge" or "junction" (glossary exception 1). Keep `edge` and `junction` in code, types and logs.
- Announce only through `announce()` with a `Translated` value, once per user action and never per clock tick. Show errors only through the shell's `ErrorMessage` (Error_Presenter), with `t('errors.reference', { correlationId })` where a correlation ID exists. Render vehicles only from a verified, decoded chunk; every error path renders no vehicles and no dots and sets the data-mode slot to `NO_RUN`.
- Render a control the Role_Gate denies not at all: no hidden or disabled element in the DOM (13.4, 13.8, 13.10, 13.11).
- Write example tests per criterion (`testing.md`): one happy path with explicit input and output, one invalid input asserting the documented code or message, and, where they apply, missing field, unauthorized caller, malformed payload and timeout. Render each view in both Supported_Locales at least once.
- Verify: `pnpm --filter @simtj/web test`, `pnpm --filter @simtj/web typecheck` and `pnpm --filter @simtj/web lint` exit 0 for feature tasks; `pnpm --filter @simtj/playback test`, `pnpm --filter @simtj/playback typecheck` and `pnpm --filter @simtj/playback lint` for core tasks.

**Property tests.** All 34 Correctness Properties are required, never optional (`testing.md`). Properties 1 to 20 shipped with tasks 1 to 25 and Properties 21 to 24 with the Replay 2D tasks 26 to 36; Properties 25 to 34 belong to tasks 37 to 39, Properties 35 to 37 to task 47, Properties 38 to 40 to tasks 46 and 48 and Properties 41 to 48 to task 49.2; all run in `pnpm --filter @simtj/playback test` (task 39.6 is a core test too, in `scene-summary.property-30.test.ts`). Each has exactly one test, in TypeScript with fast-check under Vitest, in its own file named `<module>.property-<N>.test.ts` beside the unit under test. Properties 1, 3 to 8, 10 to 18 and 21 to 24 run in `pnpm --filter @simtj/playback test` (12.3); Properties 2, 9, 19 and 20 run in the jsdom suite of `pnpm --filter @simtj/web test`. Property 9 sits in the feature because it drives `derivePlaybackView` (core) with grants from `createRoleGate` and `grantsFor` (feature), and only the feature can import both; the design's location list puts it with the core properties. Property 2 moves to `pnpm --filter @simtj/web test:browser` only if the v6 ESM build of `maplibre-gl` cannot load under jsdom (design, Testing Strategy). Tests sit in `describe('Feature: 3d-playback')` with the title `Property N: <title> (Validates: Requirements X.Y)` and the tag comment `// Feature: 3d-playback, Property N: <property text>`. The budget of 100 runs and the deterministic CI seed come only from repo-scaffold's root `vitest.setup.ts` (`PBT_NUM_RUNS`, `PBT_CI_SEED`, `fc.configureGlobal`). No test passes `numRuns` or `seed`, which the WS-PBT check enforces. Generators for shared shapes (`TrajectoryChunk`, `TelemetrySample`, `BboxWgs84`, IDs) come from `@simtj/contracts/testing`; track windows, clock operations, chunk layouts, ramps, camera views, frame-time windows and live-event sequences come from `@simtj/playback/testing` (task 11.1). Clocks, `requestAnimationFrame`, `fetch`, the worker, the App_Event_Bus and the Api_Client are injected; no test reads wall-clock time or the network. A shrunk counterexample becomes a committed example test once fixed. Browser-only checks (real `DecompressionStream` and `crypto.subtle`, real MapLibre and WebGL2, axe) run in `pnpm --filter @simtj/web test:browser`, never in the jsdom suite.

**Path ownership.** `3d-agent` edits only `packages/playback/**` and `apps/web/src/features/playback/**`. It edits nothing under `apps/web/src/shared/**`, `apps/web/src/app/**`, the `apps/web/*` config files (including `package.json`, `vitest.browser.config.ts` and any Playwright config), `packages/contracts/**`, `fixtures/**`, `tests/e2e/**`, the root workspace manifests or `eslint.config.js`; those needs are requests below. `packages/playback/**` is not a serialized shared file. Follow the `agent-coordination` steering for branch naming (`feat/3d-playback-<task>`).

**Requests to other owners.** These are consumed only after they merge; the contract prerequisite tests (tasks 1.1 and 13.1) fail naming each missing item with its gap ID.

- `web-shell-agent` (shared paths, serialized merge): the `playback` namespace Message_Catalog values in `en-US.json` and `es-MX.json` for every key listed in design "Message_Catalog keys", including the 10.10 vehicle labels, the 14.2 and 14.15 terrain values, `noRun` and `waitingForLiveSamples` (X-05, with `es-MX` fluent-speaker review); the `playback` claim in the Label_Bar `labels.dataMode` slot (`setDataModeLabel('playback', 'LIVE' | 'REPLAY' | 'NO_RUN' | null)`) and `claimSimulatedLabel('playback')`; `@simtj/playback` (`workspace:*`), `three` and `@types/three` in `apps/web/package.json`; a `bench:playback` script and a playback benchmark Playwright config with a single-shot `vite preview` web server (X-05); the `src/features/**/*.browser.test.ts(x)` glob in `vitest.browser.config.ts` including the playback worker, alignment, terrain and axe tests; the optional Runtime_Config `terrainSourceUrl` and the `registerTerrainSource` / `useMap().terrainSourceId` surface (A-13); confirmation of `useCurrentRole()` and the `--focus-ring` token (X-10, A-09); the playback entry in `src/app/features/registry.ts` if the scaffold placeholder does not already register it.
- `contracts-agent` (`packages/contracts/**`): `RENDERED_VEHICLE_TYPES` and the open `vehicleType` pattern (A-16), `TRANSIT_BUS_LENGTH_METERS` 12.0, `RunResultsView` in the contract registry (X-07), the `TrajectoryChunk`, `TelemetrySample` and `BboxWgs84` arbitraries in `@simtj/contracts/testing`; `ResultManifest.trajectoryChunks` time ranges (X-01, optional: the planner works without it through probes); the `EdgeMetrics` contract (X-02, A-01, blocks Requirement 5); the A-02 wording record (X-03).
- `infra-agent`: the root `eslint.config.js` block for `packages/playback/**` (X-04) if `pnpm lint` does not load the package-local config of task 1.1.
- `simulation-agent` and `geo-agent`: the committed Zona Río Local_Runner_Mode run fixture `fixtures/zona-rio/run-baseline/` with `chunk-*.json.gz` produced by `chunk_frames`, its result manifest with `artifactChecksums`, the FCD lane mapping per first frame and the lane geometry (X-08, A-04); confirmation that chunks are stored with `ContentType: application/gzip` and no `ContentEncoding` (X-07, A-03). Consumed read-only.
- `map-editor-agent` (Replay 2D, X-11): the optional `children?: ReactNode` prop of `SumoNetworkView`, rendered inside its `MapProvider` after the overlay and live layer are installed. Task 33.1 below, tracked here as a request and not edited by `3d-agent`.
- `web-shell-agent` (Replay 2D, X-12, X-13): `ReplayRoute`, the `view` parameter, `ReplayParts` and the registry entry, the Replay 2D catalog keys, and the `--view 2d` benchmark flag. Task 33.2 below.
- Amendment (tasks 37 to 44), all optional or additive, none blocks a task:
  - `web-shell-agent` (X-14, extends X-05): the new `playback` catalog keys with `es-MX` review; and, only if the feature ESLint config is an `apps/web/*` config file, the isolation block of task 42.6.
  - `contracts-agent` (X-15, optional): time-sliced `EdgeMetrics` plus a per-edge `sampleCount` or `sampledSeconds`. (X-16, optional): an `edgeId` per vehicle in `TrajectoryChunk` frames, or a vehicle-to-edge index artifact. Neither is edited here; the Focus_Ranker works without them (A-35).
  - `geo-agent` (X-17): sidewalk geometry is delivered (`sidewalks.geojson`, G-2 and G-3) and consumed by task 46. A road class property in the roads artifact (OQ-5, proposal C-2) is still optional and open. Pedestrian paths keep working without sidewalks (A-34 fallback).
  - `web-shell-agent` (X-14, extended by task 46): the new `pedestrians.note.*` and `pedestrians.sidewalks.*` keys, now in the shell Message_Catalog (merged).
- `realtime-agent`: the `realtime.telemetrySample`, `realtime.replayReady` and `realtime.runState` payload types in `apps/web/src/shared/events` (A-17). `integration-owner`: the G4 path in `tests/e2e/**` using the page objects this spec exports (design, E2E boundary).

No task deploys anything, starts a watch process or a dev server. Every command is single-shot, as listed in `.kiro/steering/tech.md`. The repo-scaffold Playwright config (`tests/e2e/playwright.config.ts`, `projects: []`) defines no web server, so the benchmark run (task 22.4) and the G4 fps record are human-run measurements on the Benchmark_Machine; agents write and unit-test the benchmark code but do not run it.

## Current status (checked 2026-11)

Tasks 1 to 25 are all marked `[x]`. This section was written by reading the checkbox state, listing the source files and grepping the mesh table. I did not run any test, build or benchmark for this update.

**Do Rendered_Vehicle_Type meshes exist? Yes, in code, as low-poly box meshes.**

| Piece | Task | Marked | File found |
|---|---|---|---|
| `VEHICLE_MESH_SPECS` for ten keys (`passenger`, `taxi`, `motorcycle`, `delivery`, `truck`, `trailer`, `coach`, `bus`, `bicycle`, `__generic`), lengths from `VTYPE_DEFAULTS` and `TRANSIT_BUS_LENGTH_METERS` | 6.2 | `[x]` | `packages/playback/src/vehicle-meshes.ts` (112 lines, one `spec(...)` entry per key) |
| `groupVehicles` and the Generic_Mesh group | 6.1 | `[x]` | `packages/playback/src/grouper.ts` |
| Mesh signature distinctness and length tests | 6.3 | `[x]` | `packages/playback/src/vehicle-meshes.test.ts` |
| One merged `BufferGeometry` and `InstancedMesh` per group | 21.3 | `[x]` | `apps/web/src/features/playback/layers/mesh-factory.ts` (51 lines) |
| `VehicleLayer` custom layer drawing the groups | 21.4 | `[x]` | `apps/web/src/features/playback/layers/vehicle-layer.ts` (333 lines) |
| Vehicle_Layer tests | 21.5 | `[x]` | `layers/vehicle-layer.browser.test.ts`, `layers/layers.test.tsx` |
| Replay of the committed run fixture with real WebGL2 | 23.1 | `[x]` | `integration/` |

Not verified by this update: whether those tests pass today, and whether the meshes look right on screen. The meshes are boxes by design (the `maplibre-threejs-overlay` skill says no GLB models for MVP); there is no walking-figure geometry yet, which is what tasks 42.1 and 42.2 add.

`PERFORMANCE.md` exists and holds recorded rows (for example fps p50 59.9 with terrain off and 15.0 with terrain on at 300 vehicles) with the hypotheses still marked "not measured". It has no pedestrian column; task 43.3 adds it. I did not audit those numbers or the machine they came from.

Tasks 37 to 45 below are new and all open (`[ ]`). They implement Requirements 21 to 23 as amended by the agreed UX decisions (2026-11): wall-clock camera time with a speed-scaled follow rate, a behind-and-above follow camera with a "Resume follow" button, one "Show busiest area" button, the pointer mapping and presets, capped-speed and fading pedestrians, smoothed vehicle heading, and a manual comfort check (task 45). Open questions OQ-1 to OQ-3 are resolved; OQ-4 (key bindings with a screen-reader user) and OQ-5 (sidewalk geometry) stay open.

## Tasks

- [x] 1. `@simtj/playback` package setup and purity lint
  - [x] 1.1 Configure `packages/playback`
    - Extend the repo-scaffold member: `package.json` named `@simtj/playback` with `exports` for `.` and `./testing`, dependency `@simtj/contracts` (`workspace:*`), dev dependency `fast-check` (`catalog:`); `vitest.config.ts` with the root `vitest.setup.ts` in `setupFiles`, `environment: node`, `watch: false`.
    - `eslint.config.js`: root config plus, for `src/**` except `*.test.ts` and `testing/**`, `no-restricted-imports` for `maplibre-gl`, `three`, `react`, `react-dom`, `@simtj/web/**` and `node:*`, and `no-restricted-globals` for `window`, `document`, `navigator`, `performance`, `requestAnimationFrame`, `fetch`, `setTimeout`, `setInterval` and `Date` (X-04). Ignore `eslint-fixtures/` in the normal lint run.
    - `src/contract-prerequisites.test.ts` imports `TrajectoryChunk`, `ResultManifest`, `Run`, `RunStatus`, `TelemetrySample`, `Role`, `Permission`, `parseContract`, `authorize`, `ROLES`, `PERMISSION_MATRIX`, `RENDERED_VEHICLE_TYPES`, `VEHICLE_CLASSES`, `VTYPE_DEFAULTS`, `TRANSIT_BUS_LENGTH_METERS`, `DEFAULT_TRAJECTORY_SAMPLE_SECONDS`, `MAX_FRAMES_PER_TRAJECTORY_CHUNK`, `MAX_VEHICLES_PER_TRAJECTORY_CHUNK`, `MAX_TELEMETRY_VEHICLES_PER_PART`, `MAX_TELEMETRY_PARTS`, `ID_PATTERNS`, `SIMULATED` and `SYNTHETIC_DEMAND` from `@simtj/contracts`, failing with the gap ID (A-16, X-07) of each missing name.
    - Verify: `pnpm install --frozen-lockfile` and `pnpm --filter @simtj/playback test` exit 0.
    - _Requirements: 12.1, 12.2, 12.3_

  - [x] 1.2 Write the purity lint fixture test
    - `eslint-fixtures/imports-three.ts` (imports `three`), `eslint-fixtures/imports-maplibre.ts`, `eslint-fixtures/uses-window.ts` and `eslint-fixtures/uses-date.ts`. `src/purity-lint.test.ts` runs the ESLint Node API with the package config on each fixture and asserts the rule IDs; one clean fixture asserts zero messages.
    - _Requirements: 12.1, 14.21_

  - [x] 1.3 Implement `src/constants.ts`
    - `TERRAIN_EXAGGERATION = 1.0`, `PLAYBACK_SPEEDS`, `PlaybackSpeed`, `TICKS_PER_SECOND`, `MAX_FRAME_DELTA_SECONDS`, `SEEK_JUMP_SECONDS`, `PREFETCH_WINDOW_SECONDS`, `CHUNK_CACHE_CAPACITY`, `LIVE_FRESHNESS_MS`, `ENTRY_PITCH_MIN_DEGREES`, `ENTRY_PITCH_DEGREES`, `FPS_FALLBACK_THRESHOLD`, `FPS_WINDOW_SECONDS`, `CAMERA_CENTER_TOLERANCE_DEG`, `CAMERA_BEARING_TOLERANCE_DEG`, with the values in design. A-06 hypotheses carry a comment naming `PERFORMANCE.md`.
    - `src/constants.test.ts` asserts `TERRAIN_EXAGGERATION === 1.0` and the exact speed list.
    - _Requirements: 4.2, 4.13, 7.2, 8.2, 8.3, 14.9_

- [x] 2. Chunk_Decoder
  - [x] 2.1 Implement `src/decoder.ts`
    - `DecodedTrack`, `DecodedChunk`, `DecodeResult`, `normalizeHeading` (`((deg % 360) + 360) % 360`, `-0` → `0`), `decodeChunk(input, expectedRunId)` and `encodeDecodedChunk` as in design.
    - Order: heading pre-pass on a shallow copy (each finite frame `headingDeg` normalized, non-finite left for the contract to reject), then `parseContract('TrajectoryChunk', …)`, then the `runId` check (`RUN_MISMATCH`), then the copy into `Float64Array` columns. Any contract failure returns `{ ok: false, category: 'PLAYBACK_CHUNK_INVALID', reason: 'CONTRACT' }`; a `vehicleType` matching the pattern but not in `RENDERED_VEHICLE_TYPES` is accepted and counted in `unknownVehicleTypes`.
    - Import the `TrajectoryChunk` type and schema from `@simtj/contracts`; redeclare no shared shape.
    - _Requirements: 3.6, 8.6, 8.7, 8.10, 2.10, 12.2_

  - [x] 2.2 Write decoder example tests
    - A contract-valid chunk decodes with the expected columns. `vehicleType: "Car"` fails with reason `CONTRACT`. A wrong `runId` fails with `RUN_MISMATCH`. A heading of `-90` decodes to `270` and `720` to `0`. A `NaN` heading fails with `CONTRACT`. An unknown `vehicleType` `"rickshaw"` decodes with `unknownVehicleTypes` `{ rickshaw → 1 }`.
    - _Requirements: 3.6, 8.6, 8.7, 2.10_

  - [x] 2.3 Write property test for decoding preservation
    - **Property 8: Decoding preserves every vehicle and frame value**
    - File `src/decoder.property-8.test.ts`; arbitrary `TrajectoryChunk` from `@simtj/contracts/testing`, kept to at most 50 vehicles and 400 frames.
    - **Validates: Requirements 8.10** (and 8.6)

- [x] 3. Simulation_Clock
  - [x] 3.1 Implement `src/clock.ts`
    - `ClockResult`, `ClockSnapshot`, `SimulationClock`, `createSimulationClock` and `frameDeltaTicks` as in design, with the `Paused`, `PlayPending` and `Playing` states.
    - Integer time (PB-6): `timeTicks` in microseconds; `advance(d)` uses `wallTicks = Math.round(d × 1e6)`, speed in quarters (`q = speed × 4`) and a remainder accumulator reset on `seek`, `step` and `setSpeed`. `advance` is a no-op unless `isPlaying`, and ignores `d ≤ 0` or non-finite `d`. Reaching `durationTicks` clears `playIntent` (4.4). `seek` rounds and clamps, ignoring `NaN` (4.6). `step(±1)` pauses and lands on the next or previous multiple of the sample interval, clamped (4.5). `setSpeed` outside `PLAYBACK_SPEEDS` returns `PLAYBACK_INVALID_SPEED` and keeps the speed (4.2). `play()` at `durationSeconds` seeks to 0 first; the clock itself never autoplays, and the only autoplay is the view's "Open replay" action (PB-8, amended 2026-12-02). `setBlocked` drives `PlayPending` (8.9).
    - `frameDeltaTicks(prev, now)` rounds each timestamp to integer microseconds before subtracting, returns 0 for the first frame and caps at `MAX_FRAME_DELTA_SECONDS` (4.13).
    - `subscribe` fires on play state, speed, seek, step and block changes, not on each `advance`. The clock reads no system time (4.1).
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.13, 8.9_

  - [x] 3.2 Write clock example tests
    - `setSpeed(3)` returns `PLAYBACK_INVALID_SPEED` with the speed unchanged. `play()` at the end restarts at 0. `step(-1)` at 0 stays at 0. `advance` while blocked leaves time unchanged and `isPlaying` is false. `subscribe` does not fire on `advance` within the same play state.
    - _Requirements: 4.2, 4.4, 4.5, 8.9_

  - [x] 3.3 Write property test for the clock reference model
    - **Property 12: The clock matches its reference model**
    - File `src/clock.property-12.test.ts`; reference model in the test with plain integer arithmetic; sequences of up to 200 calls including non-finite arguments.
    - **Validates: Requirements 4.2, 4.3, 4.4, 4.5, 4.6, 8.9**

  - [x] 3.4 Write property test for frame-rate independence
    - **Property 13: Simulation time does not depend on the frame rate**
    - File `src/clock.property-13.test.ts`; two timestamp sequences with equal endpoints and gaps ≤ 250 ms, plus a gap > 250 ms case asserting exactly 250 ms is used.
    - **Validates: Requirements 4.13, 4.3**

- [x] 4. Track window and Interpolator
  - [x] 4.1 Implement `src/track-window.ts`
    - `TrackWindow` and `buildTrackWindow(chunks)` as in design: merges one contiguous chunk-index run, concatenating each `vehicleId`'s frames in time order, so a vehicle crossing a boundary keeps its bracketing frames. Rejects a non-contiguous input by building from the contiguous run only.
    - _Requirements: 4.7, 4.8_

  - [x] 4.2 Implement `src/interpolator.ts`
    - `VehicleState`, `interpolateHeading` (`Δ = ((h1 − h0 + 540) % 360) − 180`, `Δ = −180` taken clockwise, result through `normalizeHeading`), `interpolateAt(w, t)` (binary search bracket, exact frame values when `t` equals a frame time, linear `lon` and `lat`, omit a track outside its first and last frame) and `createInterpolator(w)` with a per-track cursor cache and a caller-provided `out` buffer.
    - _Requirements: 4.7, 4.8, 4.12_

  - [x] 4.3 Write property test for time-only dependence
    - **Property 3: Playback position depends only on simulation time**
    - File `src/interpolator.property-3.test.ts`; check both `interpolateAt` and a `createInterpolator` instance sampled after every call.
    - **Validates: Requirements 4.9**

  - [x] 4.4 Write property test for bracketing bounds
    - **Property 4: Interpolated positions stay between the bracketing frames**
    - File `src/interpolator.property-4.test.ts`.
    - **Validates: Requirements 4.10** (and 4.8)

  - [x] 4.5 Write property test for seek-then-play equivalence
    - **Property 5: Seeking then playing equals playing from the start**
    - File `src/interpolator.property-5.test.ts`; final delta computed in ticks so both clocks land on `t`.
    - **Validates: Requirements 4.11**

  - [x] 4.6 Write property test for exact frame reproduction
    - **Property 6: Frame times are reproduced exactly**
    - File `src/interpolator.property-6.test.ts`; strict equality, for `interpolateAt` and `createInterpolator`.
    - **Validates: Requirements 4.12**

  - [x] 4.7 Write property test for heading normalization and shortest arc
    - **Property 11: Headings normalize and interpolate along the shorter arc**
    - File `src/interpolator.property-11.test.ts`; covers `normalizeHeading`, `interpolateHeading` and `decodeChunk` with headings shifted by random multiples of 360.
    - **Validates: Requirements 3.6, 4.7**

- [x] 5. Height_Placement
  - [x] 5.1 Implement `src/height.ts`
    - `LngLat`, `ElevationSampler`, `placeHeights(sampler, exaggeration, terrainOn, positions)` (terrain off: all `0`, sampler not called; on: `sample × exaggeration` or `undefined`, in input order) and `resolveBaseHeights(placed, vehicleIds, last)` (fills `undefined` from `last` or 0, records defined values, leaves `last` unchanged for undefined entries). No import of `maplibre-gl`, `three`, `react` or a DOM global.
    - _Requirements: 14.10, 14.11, 14.12, 14.20, 14.21_

  - [x] 5.2 Write property test for Height_Placement
    - **Property 10: Height_Placement scales samples once, in order**
    - File `src/height.property-10.test.ts`; include an assertion that the sampler is never called with terrain off.
    - **Validates: Requirements 14.20** (and 14.11)

  - [x] 5.3 Write property test for last-height memory
    - **Property 16: Missing elevations keep the last height**
    - File `src/height.property-16.test.ts`; frames over a pool of 20 vehicle IDs with one shared `last` map.
    - **Validates: Requirements 14.12**

- [x] 6. Vehicle_Grouper and mesh specs
  - [x] 6.1 Implement `src/grouper.ts`
    - `GENERIC_GROUP = '__generic'`, `RenderedVehicleType`, `GroupKey`, `VehicleGroups`, `groupKeyFor` and `groupVehicles` as in design: groups only for keys with members, `order` in `RENDERED_VEHICLE_TYPES` order with `__generic` last, `members` as input indexes, `counts`, `unknownTypes`.
    - _Requirements: 2.4, 2.7, 2.10, 2.11, 10.9_

  - [x] 6.2 Implement `src/vehicle-meshes.ts`
    - `MeshPart`, `VehicleMeshSpec`, `VEHICLE_MESH_SPECS` for the ten keys of the design table (eight Vehicle_Classes with `bicycle` P1, `bus`, and the `__generic` Generic_Mesh), and `meshSignature` (canonical string of sorted part dimensions). `lengthMeters` reads `VTYPE_DEFAULTS[key].length` for Vehicle_Classes and `TRANSIT_BUS_LENGTH_METERS` for `bus`; parts scale along the length; widths, heights, part layouts, Okabe-Ito colors and `playback.vehicleType.<key>` label keys as in design. Nose along +y, base at z = 0.
    - _Requirements: 2.8, 2.9, 2.10, 10.10_

  - [x] 6.3 Write mesh spec example tests
    - Every pair of the ten specs has a distinct `meshSignature` (2.9). Each Vehicle_Class `lengthMeters` equals `VTYPE_DEFAULTS[key].length`, and `bus` equals `TRANSIT_BUS_LENGTH_METERS` (2.8). `VEHICLE_MESH_SPECS` has a key for every `RENDERED_VEHICLE_TYPES` entry plus `__generic`.
    - _Requirements: 2.8, 2.9_

  - [x] 6.4 Write property test for vehicle grouping
    - **Property 1: Vehicle grouping is a partition by rendered type**
    - File `src/grouper.property-1.test.ts`; `vehicleType` values from `RENDERED_VEHICLE_TYPES` and random strings matching `^[a-z][a-z0-9_]{0,31}$`.
    - **Validates: Requirements 2.11** (and 2.7, 2.10)

- [x] 7. Chunk planner and evictions
  - [x] 7.1 Implement `src/chunk-plan.ts`
    - `ChunkRange`, `ChunkKnowledge`, `ChunkPlan`, `planChunks(k, t, seekTarget?)`, `chunkDistance` and `chooseEvictions(cached, t, capacity, pinned)` as in design.
    - `required` holds the chunk containing `t` plus the next chunk when `t` is past that chunk's last frame; `seek` the chunk under `seekTarget`; `prefetch` the chunks overlapping `(t, t + PREFETCH_WINDOW_SECONDS]`; `probes` a time-interpolated index bounded between the nearest known ranges while a range is unknown (PB-4, X-01). The union is truncated to `CHUNK_CACHE_CAPACITY` in that priority order. Evictions sort unpinned chunks by `chunkDistance` descending, then `chunkIndex` descending.
    - _Requirements: 8.2, 8.3, 8.9_

  - [x] 7.2 Write property test for chunk planning
    - **Property 14: Chunk plans cover the playhead and the cache stays bounded**
    - File `src/chunk-plan.property-14.test.ts`; 1 to 40 contiguous chunks, any subset of known ranges, up to 50 `ensure` steps against an in-memory cache.
    - **Validates: Requirements 8.2, 8.3**

- [x] 8. Congestion ramp (P1; A-01 resolved by A-18, breakpoints re-measured)
  - [x] 8.1 Implement `src/congestion-ramp.ts` (superseded by task 50: four discrete levels)
    - `ColorStop`, `ColorRamp`, `DEFAULT_CONGESTION_RAMP` (viridis stops on `occupancyPercent` as in design, `noDataColor '#9E9E9E'`), `rampPosition` (clamped, linear inside each segment) and `colorForValue` (`noDataColor` for `undefined` or non-finite; per-channel sRGB interpolation; exact stop color at a breakpoint).
    - _Requirements: 5.1, 5.4, 5.6, 5.7_

  - [x] 8.2 Write property test for the congestion ramp
    - **Property 7: The congestion ramp is monotonic and exact at breakpoints**
    - File `src/congestion-ramp.property-7.test.ts`; 2 to 8 stops, strictly increasing finite values, random hex colors.
    - **Validates: Requirements 5.7** (and 5.1, 5.4)

- [x] 9. Role view model and live feed
  - [x] 9.1 Implement `src/view-model.ts`
    - `RoleGrants`, `RunView`, `ReplayState`, `PlaybackViewInputs`, `PlaybackLayer`, `StatusKey`, `NavLink`, `PlaybackViewModel`, `derivePlaybackView` applying the eleven ordered rules of design (forbidden, links, buildings and highlight, `acceptTelemetry`, `REPLAY` from open while loading (PB-12), invalid, failed and cancelled, non-terminal with and without `run.viewLive`, `offerOpenReplay`, error and no run) with `liveNotice` only in rule 8, and `isTelemetryFresh(lastSampleAtMs, nowMs)` (`< LIVE_FRESHNESS_MS`). `vehicles` and `telemetry` never coexist; `dataMode` is always exactly one value.
    - _Requirements: 2.3, 7.1, 7.2, 7.4, 7.5, 7.7, 9.1, 9.2, 9.3, 9.4, 9.6, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.11, 15.2, 15.5, 15.8_

  - [x] 9.2 Write view-model example tests
    - One example per rule: missing role gives `forbidden` with no links; a `SUCCEEDED` run in `loading` gives `REPLAY` with status `loading` and no `vehicles`; `FAILED` gives `failed` and `NO_RUN`; a `RUNNING` run with `viewLive` and fresh telemetry gives `LIVE` with `telemetry`; the same run with stale telemetry gives `liveNotice: 'waitingForLiveSamples'` and not `LIVE`; a Player on a `RUNNING` run gives `inProgressNoLive`; `offerOpenReplay` after `replayReady`. `isTelemetryFresh` at 9,999 ms and 10,000 ms.
    - _Requirements: 7.1, 7.2, 7.5, 7.7, 9.2, 9.4, 13.5, 13.11, 15.8_

  - [x] 9.3 Implement `src/live-feed.ts`
    - `LiveRunState`, `LiveEvent`, `LiveFeedContext`, `LiveFeedState`, `TelemetryDot`, `emptyLiveFeed`, `reduceLiveFeed` (returns the same object for another `runId`, a `null` active run or `!viewLive`; a `null` snapshot clears `liveStatus` only; samples after `replayReadyReceived` dropped), `effectiveRunStatus` (terminal is absorbing) and `liveDots` (vehicles of `lastSample` mapped to `{ vehicleId, position }` only when `viewLive`, active run set, effective status non-terminal, fresh and no `replayReady`).
    - _Requirements: 7.2, 7.3, 7.4, 7.5, 13.4, 15.5, 15.6, 15.8, 15.10_

  - [x] 9.4 Write live-feed example tests
    - A sample for another run returns the identical state object. A terminal `runState` followed by a non-terminal one keeps the terminal status. `liveDots` is empty 10,000 ms after the last sample and after `replayReady`. A `null` snapshot keeps `lastSample`.
    - _Requirements: 7.5, 15.6, 15.8, 15.10_

- [x] 10. Camera, detail and Scene_Summary models
  - [x] 10.1 Implement `src/camera.ts`
    - `CameraView`, `deriveEntryCamera` (pitch below `ENTRY_PITCH_MIN_DEGREES` → `ENTRY_PITCH_DEGREES`, center, zoom and bearing unchanged) and `reconcileCamera(requested, actual)` (`null` within `CAMERA_CENTER_TOLERANCE_DEG` and `CAMERA_BEARING_TOLERANCE_DEG` with equal zoom and pitch, else `actual`).
    - _Requirements: 1.1, 1.2, 1.3_

  - [x] 10.2 Write property test for entry camera
    - **Property 15: Entering 3D keeps the place and raises a flat pitch**
    - File `src/camera.property-15.test.ts`.
    - **Validates: Requirements 1.1, 1.2, 1.3**

  - [x] 10.3 Implement `src/detail.ts`
    - `decideVisibleCount({ frameTimesMs, shown, total })` (fps over the last `FPS_WINDOW_SECONDS`; below `FPS_FALLBACK_THRESHOLD` → `max(min(total, 25), ⌊shown × fps / 24⌋)`; ≥ 40 for a full window → `min(total, ⌈shown × 1.25⌉)`; else `shown`; always in `[0, total]`) and `selectShownVehicles(ids, n)` (the `n` IDs with the smallest FNV-1a hash). No lower-detail mesh (PB-7).
    - _Requirements: 6.5, 6.6_

  - [x] 10.4 Write property test for the reduced vehicle count
    - **Property 17: The reduced vehicle count is bounded and stable**
    - File `src/detail.property-17.test.ts`.
    - **Validates: Requirements 6.5**

  - [x] 10.5 Implement `src/scene-summary.ts`
    - `SceneSummaryModel`, `buildSceneSummary` (per-group entries in `VehicleGroups.order`, `__generic` last and only when non-zero, `shownCount` as the sum, `totalCount` unchanged, `selected` with name and metrics or `'unavailable'`, `terrainNote` from `terrainOn`) and `formatSimTime` (`HH:MM:SS`, floor, up to `24:00:00`).
    - _Requirements: 6.6, 10.3, 10.6, 10.9, 14.16_

  - [x] 10.6 Write property test for Scene_Summary counts
    - **Property 18: Scene_Summary counts add up**
    - File `src/scene-summary.property-18.test.ts`.
    - **Validates: Requirements 10.9, 6.6**

  - [x] 10.7 Write Scene_Summary and time-format example tests
    - `formatSimTime(3725) === "01:02:05"`, `formatSimTime(0) === "00:00:00"`, `formatSimTime(86400) === "24:00:00"`. A summary with terrain on sets `terrainNote`. A selection with `'unavailable'` metrics is kept.
    - _Requirements: 10.3, 10.6, 14.16_

- [x] 11. Arbitraries and public API
  - [x] 11.1 Implement `src/testing/arbitraries.ts` and `src/testing/index.ts`
    - Built on `@simtj/contracts/testing`: `arbDecodedChunk`, `arbTrackWindow` (contiguous chunks, at most 50 vehicles and 400 frames, fractional sample intervals, vehicles entering and leaving), `arbClockOps` (including non-finite arguments and invalid speeds), `arbFrameTimestamps`, `arbChunkLayout` with known-range subsets, `arbColorRamp`, `arbCameraView` (service region center), `arbVehicleTypes` (rendered plus pattern-matching unknown), `arbFrameTimeWindow`, `arbLiveEventSequence` (samples, `replayReady`, `runState` snapshots with active, other and fresh `runId` values, `null` snapshots and clock advances of 0 to 15,000 ms) and headings outside `[0, 360)` for the pre-pass. Stay inside Contract_Constants bounds. Exported through `./testing`.
    - _Requirements: 12.3_

  - [x] 11.2 Export the public API from `src/index.ts` and write `packages/playback/README.md`
    - Re-export every symbol named in design "Components and Interfaces" for the core modules. `src/index.test.ts` asserts the export name list, so an accidental removal fails. The README lists modules, the purity rule and the test commands.
    - _Requirements: 12.1, 12.3_

- [x] 12. Checkpoint: Playback_Core
  - Run `pnpm --filter @simtj/playback test`, `pnpm --filter @simtj/playback typecheck` and `pnpm --filter @simtj/playback lint`. Confirm Properties 1, 3 to 8 and 10 to 18 ran at 100 runs each. Ensure all pass, and ask the user if questions arise.

- [x] 13. Feature skeleton, endpoints, logging and Role_Gate
  - [x] 13.1 Create the feature skeleton and isolation tests
    - `apps/web/src/features/playback/index.tsx` with a placeholder default export `PlaybackFeature(FeatureEntryProps)`.
    - `contract-prerequisites.test.ts` imports from `apps/web/src/shared` `useMap`, `MapProvider`, the App_Event_Bus types including `RunStateSnapshot`, `defineEndpoint`, `ApiClient`, `ClientLogger`, `announce`, `useT`, `ErrorMessage`, `setDataModeLabel`, `claimSimulatedLabel`, `useCurrentRole`, `checkCatalogs` and `registerTerrainSource`, and `RunResultsView` from `@simtj/contracts`, failing with the gap ID (X-05, X-07, X-10, A-13, A-17) of each missing name.
    - `isolation.test.ts`: ESLint Node API on fixture files under `features/playback/eslint-fixtures/` asserts that an import from `features/editor` (1.6) and from `features/realtime` (15.4) fail the shell `featureBoundary('playback')` and `no-restricted-imports` rules. A source scan of every non-test file finds no `sumolib`, `convertXY`, `netOffset` or `proj4` (3.1), and no `mqtt`, `aws-iot-device-sdk`, `new WebSocket`, `EventSource` or `createRealtimeController` (15.4).
    - _Requirements: 1.6, 3.1, 15.3, 15.4_

  - [x] 13.2 Implement `endpoints.ts`
    - `runsGet`, `runsResults`, `scenariosGet` and `networkArtifact` with `defineEndpoint` as in design; none sets `cache: true` (8.12). Example test: each endpoint's path, method and response contract; no endpoint has `cache`.
    - _Requirements: 8.1, 8.12, 9.1_

  - [x] 13.3 Implement `logging.ts`
    - `PLAYBACK_LOG_CATEGORIES`, `PlaybackLogCategory`, `PlaybackLogFields` and `buildPlaybackLog` with the closed key set; numbers only for numeric fields; IDs only when they match `ID_PATTERNS` or `UuidSchema`; everything else dropped.
    - _Requirements: 2.10, 8.5, 8.7, 8.11, 11.4, 13.12, 14.7_

  - [x] 13.4 Write property test for log field safety
    - **Property 19: Playback logs carry only allowed fields**
    - File `logging.property-19.test.ts`; values include presigned-URL-shaped strings with `X-Amz-Signature`, JWT-shaped strings and arbitrary extra keys.
    - **Validates: Requirements 8.11**

  - [x] 13.5 Implement `role-gate.ts` and the role-literal scan
    - `RoleGate`, `createRoleGate(role)` (`role !== null && authorize({ role, permission, isProjectMember: true, isRunCreator: false }).allowed`) and `grantsFor(gate)` for `run.replay`, `run.viewLive`, `run.create` and `scenarioVersion.save`. The role comes only from `useCurrentRole()`.
    - `role-literals.test.ts` reads every non-test file under `features/playback/` and fails if `simtj-admin`, `simtj-scenario-admin`, `simtj-scenario-runner` or `simtj-player` appears anywhere, `role-gate.ts` included. Example test: an unknown role string and `null` deny every permission.
    - _Requirements: 13.1, 13.2, 13.11_

  - [x] 13.6 Write property test for the role view model
    - **Property 9: The rendered view equals the Permission_Matrix model**
    - File `role-view.property-9.test.ts`; the oracle reads `PERMISSION_MATRIX` rows directly; grants come from `createRoleGate` and `grantsFor`.
    - **Validates: Requirements 13.15** (and 7.1, 7.2, 7.4, 7.5, 7.7, 9.1, 9.4, 13.3 to 13.11)

- [x] 14. Session, route run and shared view
  - [x] 14.1 Implement `session/playback-session.ts`
    - `PlaybackSession`, `SessionAction` and the pure `playbackSessionReducer` as in design: `runLoaded`, `runFailed` (including a 404 `NOT_FOUND` at any point, which clears the replay state, PB-15), `resultsLoaded`, `replayInvalid` with category and `correlationId`, `telemetry`, `replayReady`, `openReplay` and `contextLost`. The reducer output feeds `derivePlaybackView`.
    - _Requirements: 7.5, 8.5, 8.7, 9.1, 9.2, 9.3, 9.5, 11.3, 13.12, 15.7_

  - [x] 14.2 Implement `session/route-run.ts`
    - `resolveRunId(search, mapView)`: the `runId` search parameter validated with `ID_PATTERNS.run`, then `map.view.runId`, then none; an invalid string is none (PB-1). A valid search parameter is written into `map.view.runId` before any request (15.1). A `runId` from `map.view` is written into the search parameter with a `replace` navigation (PB-14). No run gives the `noRun` view (15.2).
    - _Requirements: 15.1, 15.2_

  - [x] 14.3 Implement `session/shared-view.ts`
    - Entry: read `bus.get('map.view')`, `map.jumpTo(deriveEntryCamera(view))`, then after `idle` compare with `getCenter`, `getZoom`, `getBearing` and `getPitch` through `reconcileCamera`, writing a clamped value back with `bus.set('map.view', …)` while keeping `scenarioVersionId`, `runId` and `selectedFeature` (1.1 to 1.4). Highlight the selected edge or junction through the highlight layer of task 17.5; an ID absent from the roads collection clears the highlight and announces `playback.selectionNotInNetwork` (1.7). Exit: write center, zoom, bearing, pitch and `selectedFeature` before the layers are removed (1.5).
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.7_

  - [x] 14.4 Implement `session/use-run-session.ts`
    - Hook that runs `GET /runs/{runId}` with the session `correlationId`, opens the Chunk_Loader only for `SUCCEEDED` with `resultManifestS3Key` (9.1), maps 404 `NOT_FOUND`, 403 `FORBIDDEN` and 409 to `runFailed` (9.5), logs `PLAYBACK_FORBIDDEN` for a 403 from `/results` while the gate grants `run.replay` (13.12), and on any later 404 (results refresh or roads artifact) disposes the loader, clears the Chunk_Cache and URL map, pauses the clock and resets the live feed (PB-15). A live terminal `FAILED` or `CANCELLED` repeats `GET /runs/{runId}` once. "Open replay" re-runs `GET /runs/{runId}` and the 9.1 gate before `/results` (15.7).
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 13.3, 13.12, 15.7_

  - [x] 14.5 Write session, route and shared-view example tests
    - Reducer: each action from each relevant state. Route: `?runId=run-…` sets `map.view.runId` before `GET /runs/{runId}`; no parameter and no `map.view.runId` gives `noRun`; a `map.view.runId` fallback is written with `replace`; `?runId=bogus` is none. Shared view: entry from `map.view`, a clamped zoom written back, exit writes before unmount, an absent `selectedFeature` announces 1.7. Session: a 404 from `/results` after chunks were decoded clears the cache and draws no vehicles; "Open replay" calls `GET /runs/{runId}` before any `/results` request.
    - _Requirements: 1.1, 1.3, 1.5, 1.7, 9.5, 15.1, 15.2, 15.7_

- [x] 15. Chunk_Loader and worker
  - [x] 15.1 Implement `chunks/checksum.ts`, `chunks/worker-protocol.ts` and `chunks/chunk-worker.ts`
    - `sha256Checksum(bytes)` with `crypto.subtle.digest` returning `'sha256:' + lowercase hex`. `WorkerRequest` and `WorkerResponse` as in design.
    - Worker steps: hash the compressed bytes and compare with the expected `artifactChecksums` entry; a mismatch, missing entry or bytes not starting with `1f 8b` give `PLAYBACK_CHECKSUM_MISMATCH` (8.4, 8.5, A-03). Decompress with `new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()`, `JSON.parse`, `decodeChunk(json, runId)`; any failure gives `PLAYBACK_CHUNK_INVALID` (8.6, 8.7). Post the typed-array buffers as transferables with `decodeMs`. Return categories only, never a message or stack.
    - `ChunkWorkerPort` wraps `new Worker(new URL('./chunk-worker.ts', import.meta.url), { type: 'module' })` and is injectable for tests.
    - _Requirements: 8.4, 8.5, 8.6, 8.7_

  - [x] 15.2 Implement `chunks/chunk-loader.ts`
    - `ChunkLoaderDeps`, `ChunkLoader` and `createChunkLoader` as in design. `open()` calls `runsResults` with `X-Correlation-Id`, checks `manifest.runId` and `labels ⊇ {SIMULATED, SYNTHETIC_DEMAND}` (9.6), and holds URLs in a module-local `Map<s3Key, { url, expiresAt }>` only (8.12). `ensure(t, seekTarget?)` runs `planChunks` and `chooseEvictions`, fetches with `credentials: 'omit'`, `cache: 'no-store'`, `referrerPolicy: 'no-referrer'` and an `AbortSignal`, and posts bytes to the worker.
    - On a 403 the first time for a chunk: single-flighted `runsResults` refresh, same `runFingerprint` and `trajectoryKeys` required, one retry, `PLAYBACK_RESULTS_REFRESHED` logged; a second 403 or other non-2xx fails `PLAYBACK_CHUNK_FETCH_FAILED` with `httpStatus` (8.8). A checksum or contract failure discards the chunk and reports the category for `replayInvalid` (8.5, 8.7). After each change, rebuild the `TrackWindow` and call `clock.setBlocked(!status().requiredReady)` (8.9). Log `PLAYBACK_CHUNK_LOADED` with `runId`, `correlationId`, `chunkIndex`, `durationMs`, and `PLAYBACK_UNKNOWN_VEHICLE_TYPE` once per run with `count` (2.10, 8.11). `dispose()` aborts fetches and clears the cache and URL map.
    - _Requirements: 2.10, 8.1, 8.2, 8.3, 8.5, 8.7, 8.8, 8.9, 8.11, 8.12, 9.6_

  - [x] 15.3 Write Chunk_Loader example tests
    - With a fake fetch and a fake worker port: checksum mismatch stops playback with `verificationFailed` and `PLAYBACK_CHECKSUM_MISMATCH`; 403 then 200 refreshes once; 403 twice fails `PLAYBACK_CHUNK_FETCH_FAILED`; a refreshed manifest with different `trajectoryKeys` becomes invalid; manifest labels missing `SYNTHETIC_DEMAND` become invalid; the cache never exceeds 4 chunks; `requiredReady` false blocks the clock and exposes `waitingChunkIndex`. Spies on `localStorage`, `sessionStorage`, `indexedDB`, `caches`, `history.pushState`, `history.replaceState`, `bus.emit` and the logger find no presigned URL or query string (8.11, 8.12, 2.2, 14.17).
    - _Requirements: 2.2, 8.3, 8.5, 8.8, 8.9, 8.11, 8.12, 9.6, 14.17_

  - [x] 15.4 Write the worker browser test
    - `chunks/chunk-worker.browser.test.ts` in `test:browser` with a real `DecompressionStream` and `crypto.subtle` against a gzip chunk from the X-08 fixture produced by the Python `chunk_frames`: the checksum matches the manifest entry and the decode succeeds; a flipped byte gives `PLAYBACK_CHECKSUM_MISMATCH`; an already-decompressed body gives `PLAYBACK_CHECKSUM_MISMATCH` through the gzip magic check. The decoded buffers arrive detached on the worker side (transferables).
    - _Requirements: 8.4, 8.5, 8.6_

- [x] 16. Vehicle_Layer
  - [x] 16.1 Implement `layers/placement.ts`
    - Named import of `MercatorCoordinate` from `maplibre-gl` (v6 ESM). `Placement`, `createPlacement(origin)`, `lngLatToLocal` (east, north, up metres relative to the study area origin through `MercatorCoordinate.fromLngLat`), `localToLngLat` (through `toLngLat`), `scaleAt` (local `meterInMercatorCoordinateUnits()` over the origin's) and `headingToRotationZ` (`−heading × π / 180`). No SUMO x/y code.
    - _Requirements: 3.1, 3.2, 3.3_

  - [x] 16.2 Write property test for Mercator placement
    - **Property 2: Mercator placement round trip**
    - File `layers/placement.property-2.test.ts`; points and origins inside generated `bboxWgs84` values within `SERVICE_REGION_BBOX_WGS84`; tolerance 1e-9 degrees.
    - **Validates: Requirements 3.4**

  - [x] 16.3 Implement `layers/mesh-factory.ts`
    - One merged `BufferGeometry` per `VehicleMeshSpec` (parts merged with `mergeGeometries`), one `MeshLambertMaterial` per group, and `createGroupMesh(key, capacity)` returning an `InstancedMesh` with `DynamicDrawUsage`, `frustumCulled = false` and capacity rounded up to a multiple of 64. Meshes are sized in metres; the layer scales them per instance.
    - _Requirements: 2.4, 2.8, 2.9, 2.10_

  - [x] 16.4 Implement `layers/vehicle-layer.ts`
    - Follow `.kiro/skills/maplibre-threejs-overlay/SKILL.md`. `VehicleLayerOptions`, `VehicleLayer` and `createVehicleLayer` as in design: `type: 'custom'`, `renderingMode: '3d'`; `onAdd(map, gl)` creates `THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true })` with `autoClear = false`, one scene with a hemisphere and a directional light, and a `THREE.Camera` with `matrixAutoUpdate = false` (2.5).
    - `render(gl, { defaultProjectionData })` sets `camera.projectionMatrix = defaultProjectionData.mainMatrix × originMatrix` (Vehicle_Layer and Pedestrian_Layer), `renderer.resetState()`, `renderer.render(scene, camera)`, inside `try/catch` forwarding to `onError` (11.4).
    - `prerender`: read `t` from the injected clock snapshot (never frame time), skip when `t`, window, terrain state and shown limit are unchanged; `interpolator.sample`, `selectShownVehicles` when limited, `groupVehicles`, `placeHeights` with the Elevation_Sampler or flat, `resolveBaseHeights`; per group set `mesh.count`, compose `lngLatToLocal`, `headingToRotationZ` and `scaleAt` into one scratch `Matrix4`, `setMatrixAt`, `instanceMatrix.needsUpdate = true`; `onFrameStats` at most 4 times per second (2.4, 3.2, 3.3, 14.10 to 14.12).
    - `setTrackWindow` creates one `InstancedMesh` per group key present in the window and none for an absent key (2.7), rebuilds a mesh whose capacity is exceeded and disposes the old one, and reports unknown types through `onUnknownTypes` (2.10). `setTerrainOn(false)` clears the `last` height map. `onRemove` disposes every geometry and material, calls `renderer.dispose()` and drops references.
    - _Requirements: 2.4, 2.5, 2.7, 2.8, 2.10, 3.2, 3.3, 6.5, 11.4, 14.10, 14.11, 14.12_

  - [x] 16.5 Write Vehicle_Layer example tests
    - Fake map and stubbed `gl`: one `InstancedMesh` per present key and none for an absent key; `renderer.info.render.calls` after one render equals the group-key count at 10 and at 300 vehicles; `mesh.count` equals the visible counts; instance heights equal `placeHeights` within 0.01 m with terrain on and 0 with terrain off; `renderer.info.memory` returns to its pre-mount values after two consecutive replays are removed; `headingToRotationZ(90) === −π/2`; a throw in `render` reaches `onError`; positions are read from the clock snapshot, so two renders at the same `t` produce identical matrices.
    - _Requirements: 2.4, 2.7, 3.3, 11.4, 14.10, 14.11_

- [x] 17. Building, telemetry, live-feed binding, highlight and congestion layers
  - [x] 17.1 Implement `layers/layer-ids.ts` and `layers/building-layer.ts`
    - Layer IDs `simtj-pb-congestion`, `simtj-pb-highlight`, `simtj-pb-buildings`, `simtj-pb-vehicles`, `simtj-pb-telemetry` and the bottom-to-top order before the first `symbol` layer.
    - `findBuildingSpec(style)` (pure): style layer with `source-layer` `building`; copy an existing `fill-extrusion` layer's height and base expressions, else `['coalesce', ['get', 'render_height'], 0]` and `['coalesce', ['get', 'render_min_height'], 0]`; `beforeId` the first `symbol` layer; `null` when absent (2.1, 2.3, A-05). `mountBuildingLayer(map, spec)` adds `simtj-pb-buildings` (`fill-extrusion`, opacity 0.85) from the style's own vector source, hides an existing style extrusion layer and restores it on unmount. No building data is copied or stored (2.2). No per-building terrain offset (14.14).
    - _Requirements: 2.1, 2.2, 2.3, 14.14_

  - [x] 17.2 Implement `layers/telemetry-layer.ts`
    - GeoJSON source `simtj-pb-telemetry` updated with `setData` from `liveDots(...)`, drawn by a `circle` layer of radius 5 px, fill `#FFFFFF`, stroke 2 px `#C2185B`. Mounted only while the view model includes `telemetry`; removed and cleared on `replayReady`, mode change and unmount. No Three.js object.
    - _Requirements: 7.3, 7.4, 7.5, 13.4_

  - [x] 17.3 Implement `session/live-feed-binding.ts`
    - `bindLiveFeed(bus, getContext, onChange)` subscribes with `bus.on` to `realtime.telemetrySample` and `realtime.replayReady` and with `bus.subscribe` to `realtime.runState`, projects `RunStateSnapshot` to `LiveRunState`, stamps `atMs` from an injected `nowMs`, folds with `reduceLiveFeed` and calls `onChange` only when the state object changed. Returns one unsubscribe for all three. Subscribes only while `vm.acceptTelemetry`. Replaces state with `emptyLiveFeed(newRunId)` when the active run changes. Imports types only from `apps/web/src/shared/events`; no `connect`, `start` or `stop` member and no MQTT client, `WebSocket` or `EventSource`. A 1 s injected interval re-evaluates freshness and dots.
    - _Requirements: 7.2, 7.5, 13.4, 15.3, 15.4, 15.5, 15.6, 15.8, 15.10_

  - [x] 17.4 Write property test for telemetry dots
    - **Property 20: Telemetry dots follow only the active run, its status and the Role**
    - File `session/live-feed-binding.property-20.test.ts`; stubbed App_Event_Bus with `on`, `subscribe` and `get`; grants from `createRoleGate`; oracle from `PERMISSION_MATRIX`; up to 200 steps from `arbLiveEventSequence`.
    - **Validates: Requirements 15.10** (and 7.2, 7.3, 7.5, 13.4, 15.5, 15.6, 15.8)

  - [x] 17.5 Implement `layers/highlight-layer.ts`
    - `simtj-pb-highlight`: a 6 px line for an edge or a ringed circle for a junction, from the roads artifact (`networkArtifact` with `role: 'roads'`, fetched once per network revision when a selection exists). `setSelected(feature | null)` returns `false` when the ID is absent from the roads collection, so the caller announces 1.7.
    - _Requirements: 1.4, 1.7_

  - [x] 17.6 Implement `layers/congestion-layer.ts` and the legend (P1)
    - Mounted only when the Results_Response provides contract-validated per-edge metrics (X-02); otherwise the toggle is disabled with `playback.congestion.unavailable` (5.5). Writes `colorForValue(ramp, value)` into a `color` property of the roads GeoJSON; paint `['get', 'color']`, so no other input reaches the color (5.1, 5.6, PB-10). An edge with no value uses `noDataColor` and "No data" in the legend (5.4). `CongestionLegend.tsx` names the metric, its unit from the contract unit map and each breakpoint, with `playback.congestion.disclaimer` next to it (5.2, 5.3).
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6_

  - [x] 17.7 Write layer example tests
    - `findBuildingSpec` over a MapTiler-like style fixture, a style with an existing extrusion layer and a style without buildings (2.1, 2.3). Telemetry: a sample for the active run draws dots; a sample for another run is ignored; `replayReady` clears dots and offers "Open replay"; with a 3D Player role no telemetry layer is mounted and no bus handler is subscribed (7.3, 7.5, 13.4). Highlight: an absent ID returns `false`. Congestion: a missing value draws `#9E9E9E`; no metrics disables the toggle with the 5.5 text; the legend shows the 5.3 text.
    - _Requirements: 2.1, 2.3, 5.3, 5.4, 5.5, 7.3, 7.5, 13.4_

- [x] 18. Terrain
  - [x] 18.1 Implement `terrain/elevation-sampler.ts` and `terrain/terrain-controller.ts`
    - `createElevationSampler(map)`: `undefined` without `getTerrain()` or for a `null` query; `undefined` for a `0` reading while the DEM state is not `loaded` (`getElevationAndDEMStateForLngLat` when exposed, else `isSourceLoaded`); otherwise `raw / (spec.exaggeration ?? 1)`, because v6 already multiplies (PB-2, A-14). Re-verify the multiplier against the pinned `maplibre-gl` version in a code comment with the version.
    - `createTerrainController(map, terrainSourceId, logger)`: starts `off`, or `unavailable` when `terrainSourceId` is `null` (14.1, 14.6). `setOn(true)` calls `map.setTerrain({ source: 'simtj-terrain', exaggeration: TERRAIN_EXAGGERATION })`; `setOn(false)` calls `map.setTerrain(null)` (14.4, 14.5, 14.9). A map `error` whose `sourceId` is `simtj-terrain` while on, or an earlier TileJSON error when turning on, calls `setTerrain(null)`, sets `failed` and logs `PLAYBACK_TERRAIN_UNAVAILABLE` (14.7). The controller never calls the clock (14.8). Nothing is persisted (14.17).
    - _Requirements: 14.1, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9, 14.12, 14.17_

  - [x] 18.2 Implement `terrain/attribution-html.ts`, `TerrainToggle.tsx`, `TerrainNote.tsx` and `TerrainAttribution.tsx`
    - `parseAttributionHtml(html)` (pure): text segments and `https` links only, never raw HTML. `TerrainToggle`: `<button aria-pressed>` with visible label `t('playback.terrain')`, disabled with `playback.terrainUnavailable` next to it when `unavailable`, `playback.terrainFailed` after a failure, and `announce(t(on ? 'playback.terrainOn' : 'playback.terrainOff'))` once per user change. `TerrainNote` renders `playback.terrainNote` while on. `TerrainAttribution` renders the terrain source attribution next to the shell `MapAttribution` while on, keeping `tileAttribution` and OSM attribution visible.
    - _Requirements: 2.6, 14.2, 14.3, 14.6, 14.7, 14.15, 14.18, 14.22_

  - [x] 18.3 Write terrain example tests
    - Default off with no `setTerrain` call. `null` `terrainSourceId` disables the toggle with the 14.6 text. Toggle on calls `setTerrain({ source: 'simtj-terrain', exaggeration: 1 })`. A source `error` turns it off with the 14.7 text and log. The clock snapshot is identical before and after toggles and failures (14.8). A fake map returning 200 at exaggeration 2 gives a sampler value of 100; a `0` with DEM not loaded gives `undefined`. `parseAttributionHtml` drops `javascript:` links and tags. Spies find no terrain data in `localStorage`, `sessionStorage`, `indexedDB` or `caches` (14.17).
    - _Requirements: 14.1, 14.4, 14.6, 14.7, 14.8, 14.17, 14.18_

- [x] 19. Playback_Controls, keymap and loop
  - [x] 19.1 Implement `controls/keymap.ts`
    - `KeyAction` and `keyToAction(e)`: Space → `togglePlay`, Left/Right → `step`, Shift+Left/Right → `seekBy ±SEEK_JUMP_SECONDS`, `[`/`]` → `speed ∓1`; `null` with Ctrl, Alt or Meta.
    - _Requirements: 10.2_

  - [x] 19.2 Implement `controls/playback-loop.ts`
    - `startPlaybackLoop({ clock, map, raf, caf })`: one `requestAnimationFrame` chain calling `clock.advance(frameDeltaTicks(prev, now) / 1e6)` and `map.triggerRepaint()`; runs while `isPlaying` or a one-shot repaint is pending (seek, step, terrain change) and stops otherwise. Records frame timestamps in a ring buffer of `FPS_WINDOW_SECONDS` and once per second calls `decideVisibleCount`, passing the result to `setShownLimit` and to the view for `playback.showingReduced`.
    - _Requirements: 4.13, 6.5, 6.6_

  - [x] 19.3 Implement `controls/PlaybackControls.tsx`
    - Native `<button>` toggle "Play"/"Pause" whose name follows the state, "Step back", "Step forward", `<input type="range">` "Simulation time" with `step` equal to the sample interval, `<select>` "Playback speed" (10.1). `keydown` on the controls container and the canvas container calls `preventDefault` for mapped keys only; mapped arrows replace the native range step (10.2). Time text `formatSimTime(t)` of `formatSimTime(duration)` and speed `t('playback.speedValue', { speed })`, refreshed at 4 Hz (10.3). Announcements in action handlers only (10.4). `prefers-reduced-motion: reduce` read through `matchMedia` opens paused and uses `jumpTo` (10.5). Focus ring uses `--focus-ring` (10.8). `playback.loadingChunk` with the chunk index while blocked (8.9).
    - _Requirements: 8.9, 10.1, 10.2, 10.3, 10.4, 10.5, 10.8_

  - [x] 19.4 Write controls example tests
    - `keyToAction` table including modifiers. Announcements once per action and never on ticks (spy on `announce`). Reduced motion opens paused and uses `jumpTo`. Accessible names of the six controls in both locales. The controls' focus style uses `--focus-ring`. The loop with a fake `raf` stops when paused, caps a 1 s gap at 0.25 s and calls `setShownLimit` when fps drops below 20.
    - _Requirements: 4.13, 6.5, 10.1, 10.2, 10.4, 10.5, 10.8_

- [x] 20. Scene_Summary, fallbacks, composition and catalog
  - [x] 20.1 Implement `summary/SceneSummary.tsx`
    - `<section aria-labelledby>` with heading "Scene summary", not a live region, updated at 1 Hz from `buildSceneSummary`: mode, time, vehicles shown and "of {total}" when reduced, per-class counts with `playback.vehicleType.<key>` labels and "Other vehicle" when non-zero, the selected road segment or intersection with metric values and units or the "not available" text, and the Terrain_Note when terrain is on.
    - _Requirements: 6.6, 10.6, 10.9, 10.10, 14.16_

  - [x] 20.2 Implement `fallback/detect-webgl.ts`, `WebGLFallback.tsx` and `ContextLostPanel.tsx`
    - `detectWebGL2(create)` returns true only for a WebGL2 context (PB-3). `WebGLFallback` shows `playback.webglUnavailable` and "Open 2D view", navigating to `/projects/:projectId/editor` with `map.view` unchanged. `ContextLostPanel`: a `webglcontextlost` listener on `map.getCanvas()` calls `preventDefault()`, `clock.pause()`, logs `PLAYBACK_CONTEXT_LOST` and shows `playback.contextLost` with "Reload 3D view" (remounts the `MapProvider` subtree under a new `key`, keeping chunks, clock and session, PB-9) and "Open 2D view".
    - _Requirements: 11.1, 11.2, 11.3_

  - [x] 20.3 Implement `PlaybackView.tsx`
    - Composition: `detectWebGL2()` first, then `<MapProvider initialView={deriveEntryCamera(map.view)}>`; `route-run`, `use-run-session`, `shared-view`, the Chunk_Loader, the clock, the loop, the layers in the design order, the terrain controller, controls, Scene_Summary and status area, all driven by `derivePlaybackView`. `setDataModeLabel('playback', vm.dataMode)` on every change and `null` on unmount, so the slot holds exactly `LIVE`, `REPLAY` or "No run loaded" (7.1, 7.2, 7.7); `claimSimulatedLabel('playback')` while a run view is shown, never touching `SYNTHETIC_DEMAND` or `PRECOMPUTED` (7.6). Status copy for `forbidden`, `error`, `invalid`, `failed` (with `playback.failure.<category>`), `cancelled`, `inProgressLive`, `inProgressNoLive`, `loading`, `noRun`, `waitingForLiveSamples`, `noBuildings` and `showingReduced`. Links "Open 2D view" always, "Run simulation" iff `run.create`, "Edit in 2D" iff `scenarioVersion.save`; no control that creates, cancels or edits anything (13.6 to 13.10). "Open replay" when `offerOpenReplay`. Layer errors from `onLayerError` are stored, logged as `PLAYBACK_RENDER_ERROR` with `runId` and `correlationId`, and rethrown in the next render so the Feature_Boundary contains them (11.4). Tile and OSM attribution stay visible (2.6).
    - _Requirements: 2.3, 2.6, 6.5, 7.1, 7.2, 7.4, 7.5, 7.6, 7.7, 9.2, 9.3, 9.4, 9.5, 11.4, 13.3, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.11, 15.2, 15.8_

  - [x] 20.4 Wire `index.tsx`
    - Replace the placeholder: `PlaybackFeature(FeatureEntryProps)` reads `useCurrentRole()`, builds the Role_Gate and renders `PlaybackView` with injected production dependencies (Api_Client, `fetch`, worker port, logger, `requestAnimationFrame`, `nowMs`). Export the page objects for `integration-owner` from `features/playback/testing/page-objects.ts`.
    - _Requirements: 13.1, 13.3_

  - [x] 20.5 Write composition and role component tests
    - One component test per Role (Admin, Scenario Admin, Scenario Runner, 3D Player) opening a `SUCCEEDED` run and a `RUNNING` run with telemetry events on a stubbed bus, asserting rendered layers, Label_Bar value, status text and links (13.14). No WebGL2 shows 11.2 and "Open 2D view" keeps `map.view`. A simulated `webglcontextlost` pauses and shows 11.3; "Reload 3D view" resumes at the same simulation time without a refetch. A layer throw reaches the Feature_Boundary and logs `PLAYBACK_RENDER_ERROR`. A 404 from the roads artifact mid-session ends the session as not found. The `SYNTHETIC_DEMAND` and `PRECOMPUTED` labels are untouched. Every view renders in `en-US` and `es-MX`.
    - _Requirements: 7.6, 7.7, 9.5, 11.2, 11.3, 11.4, 13.14_

  - [x] 20.6 Write the catalog key check
    - `catalog.test.ts` runs the shell `checkCatalogs` on the `playback` namespace and lists every key the feature uses (collected from `t('playback.…')` calls by a source scan); it fails on a `MISSING_KEY` in either locale or a `BANNED_WORDING` hit, and asserts the exact 10.10 vehicle labels, "Terrain" / "Relieve", the 14.15 Terrain_Note values, `noRun` and `waitingForLiveSamples` in both locales.
    - _Requirements: 10.10, 13.13, 14.2, 14.15, 14.22, 15.9_

- [x] 21. Checkpoint: playback feature
  - Run `pnpm --filter @simtj/web test`, `pnpm --filter @simtj/web typecheck`, `pnpm --filter @simtj/web lint`, `pnpm --filter @simtj/playback test` and `pnpm lint`. Confirm Properties 2, 9, 19 and 20 ran at 100 runs each. Ensure all pass, and ask the user if questions arise.

- [x] 22. Accessibility, benchmark and `PERFORMANCE.md`
  - [x] 22.1 Write the axe browser test
    - `PlaybackView.axe.browser.test.tsx` in `test:browser` (Vitest browser mode, Chromium through Playwright, WS-8): axe-core with `color-contrast` reports zero serious or critical violations for a `SUCCEEDED` replay with stubbed endpoints and for the WebGL fallback.
    - _Requirements: 10.7, 10.8_

  - [x] 22.2 Implement `bench/synthetic-fixture.ts` and `bench/report.ts`
    - `generateBenchFixture({ vehicles: 100 | 300, seed: BENCH_SEED })` with `BENCH_SEED = 20261031`: deterministic contract-valid chunks of 100 or 300 concurrent vehicles along the Zona Río roads fixture polylines, D-14 class mix, 120 s at 1 s samples, gzipped with checksums, written to a temporary directory and never committed; labeled synthetic. `report.ts`: from frame timestamps, heap readings and load timings, compute fps p50 (`1000 / median frame ms`), fps p5 (`1000 / p95 frame ms`), heap or "not available", first-chunk latency and per-chunk decode time, and print a Markdown table with each hypothesis marked "met", "not met" or "not measured".
    - _Requirements: 6.1, 6.2, 6.4, 14.19_

  - [x] 22.3 Write benchmark helper example tests
    - The same seed gives byte-identical fixture chunks and checksums; chunks pass `decodeChunk`. `report.ts` on fixed frame-time arrays gives the expected p50 and p5; a missing heap gives "not available"; a hypothesis without a number is "not measured", never "met".
    - _Requirements: 6.2, 6.4_

  - [x] 22.4 Implement `bench/playback.bench.ts`
    - Playwright script for `pnpm --filter @simtj/web bench:playback` (X-05) with two sources: the synthetic fixture, or the committed Local_Runner_Mode run fixture (X-08) for the G4 record. It intercepts `GET /runs/{runId}`, `GET /runs/{runId}/results` and the presigned URLs with `page.route`, plays 60 s of wall time at speed 1 for 100 and 300 visible vehicles with terrain off and on (terrain from a local `raster-dem` fixture), collects `requestAnimationFrame` timestamps and `PLAYBACK_CHUNK_LOADED` timings through `page.evaluate`, and pipes the result to `report.ts`. The script asserts nothing about fps. The run is a human-run measurement on the Benchmark_Machine: the repo-scaffold e2e config has no web server, and agents do not start one.
    - _Requirements: 6.1, 6.2, 14.19_

  - [x] 22.5 Create `apps/web/src/features/playback/PERFORMANCE.md`
    - Sections: Benchmark_Machine definition (CPU, GPU, RAM, OS, browser and version, viewport 1,920 × 1,080 at DPR 1), commit SHA, date, the command, the fixture source (synthetic or Local_Runner_Mode, labeled), a results table for 100 and 300 vehicles × terrain off and on with fps p50, fps p5, heap, first-chunk latency and decode time, and the hypotheses (fps p50 ≥ 30 and p5 ≥ 20 at 300 vehicles, first chunk ≤ 3 s, decode ≤ 200 ms per A-07, plus the A-06 starting values) each marked "not measured" until a recorded number exists. A `performance-doc.test.ts` asserts the sections exist and that no row is marked "met" without a number.
    - _Requirements: 6.3, 6.4, 14.19_

- [x] 23. Replay integration over the committed Local_Runner_Mode run fixture
  - [x] 23.1 Write the fixture replay and alignment browser test
    - `integration/fixture-replay.browser.test.tsx` in `test:browser` with real MapLibre and WebGL2: serve `fixtures/zona-rio/run-baseline/` (X-08, read-only) through stubbed `GET /runs/{runId}` and `/results`; the chunks pass checksum and decode; the Label_Bar slot is `REPLAY` while vehicles render; at each vehicle's first frame the rendered position is within 2.0 m of the centerline of its FCD-mapped lane, computed in metres from the fixture lane geometry (3.5). Then feed telemetry samples from the same fixture through a stubbed bus on a `RUNNING` run with an Admin role: the slot is `LIVE`, dots render and no vehicle mesh renders in the same frame (7.2, 7.4).
    - _Requirements: 3.5, 7.1, 7.2, 7.4, 7.7, 8.4, 8.6_

  - [x] 23.2 Write the terrain surface browser test
    - `integration/terrain-surface.browser.test.tsx`: the fixture run with a local `raster-dem` fixture served through route interception, terrain on; every rendered vehicle base height is within 0.5 m of `queryTerrainElevation` at its position divided by the active exaggeration and multiplied by `TERRAIN_EXAGGERATION`. Toggle off returns all heights to 0.
    - _Requirements: 14.10, 14.11, 14.13_

- [x] 24. Checkpoint: gate G4
  - Run `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm --filter @simtj/playback test` and `pnpm --filter @simtj/web test:browser`. Confirm that tasks 23.1 and 23.2 passed against the committed Local_Runner_Mode run fixture: real SUMO trajectories replayed with the `REPLAY` label, `LIVE` shown for fixture telemetry, alignment within 2.0 m. A human runs `pnpm --filter @simtj/web bench:playback` against the same fixture on the Benchmark_Machine and pastes the measured fps p50 and p5 (100 and 300 vehicles, terrain off and on), heap, first-chunk latency and decode time into `PERFORMANCE.md`, marking each hypothesis met or not met. Nothing is deployed. Ensure all pass, and ask the user if questions arise.

- [x] 25. Congestion_Layer end to end over the real baseline (Requirement 5, X-02, A-18)
  - [x] 25.1 `session/edge-metrics.ts` + `use-edge-metrics.ts`: checksum against `artifactChecksums`, `EdgeMetrics` contract, network revision match; `PlaybackView` passes the validated document to `SceneLayers`, toggle enabled only then (5.1, 5.5, 5.6). Unit tests in `session/edge-metrics.test.ts`.
  - [x] 25.2 Re-measure the ramp on `baseline-real` (645 edges, max 37.54 %) and set breakpoints 0, 0.5, 2, 10, 30 (A-18); legend and `playback.congestion.wholeRun` label the values as whole-run averages (5.2, 5.3).
  - [x] 25.3 `integration/congestion.browser.test.tsx`: the layer mounts with 3,027 features (645 with data), the legend shows; a flipped byte or a missing URL keeps the toggle disabled.
  - [x] 25.4 Re-checked the playback references to `baseline-real` after the regeneration: the trajectory chunk is byte-identical and `first-frame-lanes.json` re-derives to identical data.
## Replay 2D (Requirements 16 to 20)

Owner of every task below is `3d-agent` unless the task names another owner. Tasks owned by another agent are requests; `3d-agent` does not edit those paths and the dependent playback tasks use a fake map until they merge. Every test sub-task is required, never optional, as in the rest of this plan (`testing.md`). A blocked end-to-end check is reported as blocked, not simulated.

- [x] 26. Clock loop (Playback_Core)
  - [x] 26.1 Add Loop to `src/clock.ts`
    - Add `setLoop(on)` and `loop` in `ClockSnapshot` (default false). In `advance`, with `loop` on and `durationTicks > 0`, store `raw mod durationTicks`, keep `playIntent` and leave the remainder accumulator untouched, as in design "Simulation_Clock". `durationTicks = 0` ignores Loop. `setLoop` changes no other field. `seek`, `step`, `play` and the loop-off pause (4.4) are unchanged. No `subscribe` callback fires on a wrap.
    - _Requirements: 4.1, 4.3, 4.4, 18.2, 18.3, 18.4, 18.5, 18.6_
    - Depends on: 3.1.

  - [x] 26.2 Write loop example tests
    - Loop on at 119.9 s of a 120 s run, `advance(0.25)` at speed 1: time 0.15 s, still playing. Loop off at the same point: paused at 120 s. Reaching 120 s exactly with Loop on gives 0. `setLoop(true)` while paused at 120 s then `play()` restarts at 0. Duration 0 ignores Loop. `setLoop` leaves time, play state and speed unchanged. A wrap fires no subscriber callback.
    - _Requirements: 18.2, 18.3, 18.4, 18.6_
    - Depends on: 26.1.

  - [x] 26.3 Write property test for the looping clock
    - **Property 21: A looping clock equals modular time and is deterministic**
    - File `src/clock.property-21.test.ts`; reference model in the test with plain integer arithmetic; sequences of up to 200 calls including `setLoop`; the frame-split case from a fresh playing clock; two fresh clocks fed the same sequence compared after every call.
    - **Validates: Requirements 18.11** (and 18.3, 18.4, 18.5, 18.6, 4.4)
    - Depends on: 26.1, 11.1.

  - [x] 26.4 Amend Property 12 and the clock arbitraries
    - `src/clock.property-12.test.ts`: assert the generator never calls `setLoop(true)`. `src/testing/arbitraries.ts` `arbClockOps` gains an option that includes `setLoop`; the default stays off so Property 12 is unchanged.
    - _Requirements: 4.2, 4.3, 4.4, 18.11_
    - Depends on: 26.1.

  - [x] 26.5 Make `planChunks` loop-aware
    - Add the optional fourth parameter `loop` to `planChunks` as in design "Chunk planner": with `loop` true and `t + PREFETCH_WINDOW_SECONDS > durationSeconds`, `prefetch` also holds the chunks overlapping the wrapped window, within `CHUNK_CACHE_CAPACITY`. Omitted or false returns the same plan as before. Extend `src/chunk-plan.property-14.test.ts` with the loop clause (Property 14 amended); add one example test for the wrapped prefetch.
    - _Requirements: 8.2, 8.3, 18.8_
    - Depends on: 7.1.

- [x] 27. Replay 2D models (Playback_Core)
  - [x] 27.1 Implement `src/icon-class.ts`
    - `ICON_CLASSES`, `IconClass`, `iconClassFor`, `countByIconClass`, `LegendEntry` and `legendEntries` as in design. No motorcycle member; `motorcycle`, `bicycle` and unknown types map to `generic`.
    - _Requirements: 17.1, 17.2, 17.10, 17.12, 17.13, 17.14_
    - Depends on: 6.1.

  - [x] 27.2 Write property test for icon classes and the legend
    - **Property 22: Icon classes partition vehicle types and the legend lists only what is present**
    - File `src/icon-class.property-22.test.ts`; `vehicleType` values from `RENDERED_VEHICLE_TYPES` and random strings matching `^[a-z][a-z0-9_]{0,31}$`.
    - **Validates: Requirements 17.1, 17.13, 17.14** (and 17.2, 17.10, 17.12)
    - Depends on: 27.1, 11.1.

  - [x] 27.3 Write icon-class example tests
    - Each `RENDERED_VEHICLE_TYPES` value maps as in 17.1; `iconClassFor('motorcycle')` is `generic`; `ICON_CLASSES` has exactly four members and no `motorcycle`; a run of only `passenger` and `truck` gives a legend of `car` and `truck`; `generic` is absent from the legend when its count is 0.
    - _Requirements: 17.1, 17.2, 17.10_
    - Depends on: 27.1.

  - [x] 27.4 Implement `src/replay-frame.ts`
    - `ReplayPointFeature` and `buildReplayFeatures(states)`: one `Point` feature per `VehicleState`, in input order, `coordinates [lon, lat]`, properties `vehicleId`, `iconClass`, `headingDeg` copied from the state. No heading derived from positions.
    - _Requirements: 16.6, 16.14, 17.5, 17.6_
    - Depends on: 27.1, 4.2.

  - [x] 27.5 Write property test for the frame builder
    - **Property 23: The replay frame builder keeps position, heading and class**
    - File `src/replay-frame.property-23.test.ts`; states from `arbTrackWindow` through `interpolateAt` at generated times, and arbitrary `VehicleState` lists; includes the fresh-`seek` equivalence.
    - **Validates: Requirements 16.14** (and 16.4, 16.6, 17.5, 17.6)
    - Depends on: 27.4, 11.1.

  - [x] 27.6 Implement `src/view-switch.ts`
    - `ViewMode`, `ReplayState`, `switchViewMode(s, mode)` as in design: returns a new state with only `mode` replaced, and the same object when `mode` already equals `s.mode`.
    - _Requirements: 19.3, 19.12_
    - Depends on: 3.1.

  - [x] 27.7 Write property test for the view switch
    - **Property 24: Switching the view changes only the mode**
    - File `src/view-switch.property-24.test.ts`; arbitrary `ReplayState` and sequences of up to 50 mode requests.
    - **Validates: Requirements 19.12** (and 19.3, 19.6)
    - Depends on: 27.6, 11.1.

  - [x] 27.8 Extend arbitraries and the public API
    - `arbVehicleStates` and `arbReplayState` in `src/testing/arbitraries.ts`; re-export `ICON_CLASSES`, `IconClass`, `iconClassFor`, `countByIconClass`, `legendEntries`, `buildReplayFeatures`, `switchViewMode`, `ReplayState`, `ViewMode` from `src/index.ts`; update the export-list test of 11.2 and `README.md`.
    - _Requirements: 12.1, 12.3_
    - Depends on: 27.1, 27.4, 27.6.

- [x] 28. Checkpoint: Replay 2D core
  - Run `pnpm --filter @simtj/playback test`, `pnpm --filter @simtj/playback typecheck` and `pnpm --filter @simtj/playback lint`. Confirm Properties 21 to 24 ran at 100 runs each and Properties 12 and 14 still pass. Ensure all pass, and ask the user if questions arise.

- [x] 29. Replay_Session extraction (no behavior change)
  - [x] 29.1 Extract `replay/replay-session.ts` from `PlaybackView`
    - Move the run gate, `playbackSessionReducer`, Chunk_Loader and worker, clock, track window, visible-count decision and Role_Gate result into `createReplaySession(deps)`; add `ReplaySessionProvider`, `useReplaySession` and `ReplaySessionView` as in design. `PlaybackView` becomes `PlaybackView3D` and reads the session. The session resets `loop` to off when `runId` changes (18.10). `PlaybackFeature` (default export) renders `ReplaySessionProvider` plus `PlaybackView3D`, so the current route behaves exactly as before.
    - `PlaybackView3D` keeps the PB-9 remount and PB-15 not-found handling. No 2D code in this task.
    - _Requirements: 16.1, 18.10, 19.3, 19.10_
    - Depends on: 20.3, 20.4, 26.1.

  - [x] 29.2 Confirm the 3D suite is unchanged
    - Run the existing `PlaybackView.test.tsx`, `role-view.property-9.test.ts`, the 13.14 role tests and `test:browser` playback tests unmodified. If a test needed edits only for the new file layout, edit paths and imports only, and list each such edit in the PR. Add a session test: the loader and clock are created once across two mounts of the 3D view under one provider (spy on `createChunkLoader`).
    - _Requirements: 13.14, 19.3_
    - Depends on: 29.1.

- [x] 30. Vehicle_Layer_2D
  - [x] 30.1 Implement `layers2d/vehicle-icons.ts`
    - `iconMask(iconClass, size)` (pure: top-down north-up silhouettes for `car`, `truck`, `bus`, `generic`, converted to a distance field in alpha with an 8 px buffer) and `registerVehicleIcons(map)` (four `addImage(..., { sdf: true, pixelRatio: 2 })` calls, `hasImage` check, no other image, no external file). The v6 `setMissingStyleImageResolver` re-registers a missing image (`maplibre-sprites-icons`, `maplibre-v6-migration`).
    - _Requirements: 17.3, 17.4, 17.9_
    - Depends on: 27.1.

  - [x] 30.2 Write icon tests
    - Every pair of the four masks differs (17.4). Masks have the same width and height. `registerVehicleIcons` on a fake map adds exactly four images and none twice; a second call after the fake map drops an image adds only that one. No `fetch` or `Image` use (spy).
    - _Requirements: 17.3, 17.4, 17.9_
    - Depends on: 30.1.

  - [x] 30.3 Implement `layers2d/layer-ids-2d.ts`, `constants-2d.ts` and `vehicle-layer-2d.ts`
    - IDs `simtj-pb2d-vehicles`, `simtj-pb2d-icons`, `simtj-pb2d-circles`; constants `ICON_MIN_ZOOM` 15, icon-size and circle-radius stops (A-20, comment naming `PERFORMANCE.md`). `createVehicleLayer2D` as in design: one source, the symbol layer (`icon-rotate` from `headingDeg`, rotation and pitch alignment `map`, overlap allowed, no text, `icon-color` `match`, halo), the circle layer, `update(t)` with the skip rule, `setShownLimit`, `onStats` at most 4 per second, `dispose`. Layers are added with no `beforeId`. Errors go to `onError`.
    - _Requirements: 16.2, 16.4, 16.5, 16.6, 16.13, 17.5, 17.6, 17.7, 17.8, 20.4_
    - Depends on: 30.1, 27.4, 26.1.

  - [x] 30.4 Write Vehicle_Layer_2D tests
    - Fake map: one source and two layers; `icon-rotate` reads `headingDeg`; `icon-rotation-alignment` is `map`; `minzoom` of the icon layer equals `maxzoom` of the circle layer; `update` twice with equal inputs calls `setData` once and a changed time calls it again; `setShownLimit(n)` shows `n` features with the stable subset of 10.3; mount and unmount twice leaves the fake map's source, layer and image lists as before (16.13); a `motorcycle` track gets `iconClass: generic` and no `motorcycle` image is registered (17.2); a grep test finds no `three` import under `layers2d/` and `replay/` (16.2); a fixture lint test shows the ESLint rule rejecting `three` in `layers2d/`.
    - _Requirements: 16.2, 16.4, 16.5, 16.13, 17.2, 17.5, 17.8, 20.4_
    - Depends on: 30.3.

  - [x] 30.5 Implement `layers2d/Replay2DLayer.tsx`
    - Component rendering `null`: reads `useMap()` and `useReplaySession()`; registers icons and creates the layer when the map is `ready` and the session `vm` allows replay vehicles; starts `startPlaybackLoop` with the `{ triggerRepaint }` adapter (design "Loop ownership"); reads `map.view` and applies `jumpTo` with `pitch: 0` (16.8); reuses `layers/highlight-layer.ts` for `selectedFeature` (19.6, 1.7); on cleanup writes `center`, `zoom`, `bearing`, `pitch` and `selectedFeature` to `map.view` (19.5), stops the loop and disposes the layer. Layer errors go through the session's `onLayerError` (11.4). Renders no DOM (A-25).
    - _Requirements: 16.1, 16.3, 16.4, 16.8, 16.9, 16.10, 19.4, 19.5, 19.6_
    - Depends on: 30.3, 29.1.

  - [x] 30.6 Write Replay2DLayer component tests
    - On a fake `MapProvider` and fake session: mount creates the layer once; an unreplayable `vm` (failed, cancelled, non-terminal, forbidden) creates none; unmount writes `map.view` before disposal; a wrong-network `selectedFeature` announces 1.7; no network call, no `fetch` and no `localStorage` use; one rAF chain while playing, none while paused.
    - _Requirements: 16.8, 16.9, 16.10, 19.4, 19.5, 19.6_
    - Depends on: 30.5.

- [x] 31. Controls, legend, disclosure and switch
  - [x] 31.1 Add the Repeat_Toggle and `L` key
    - `controls/keymap.ts`: `{ kind: 'toggleRepeat' }` for `l`/`L` without Ctrl, Alt or Meta; `controls/PlaybackControls.tsx`: a `<button aria-pressed>` "Repeat" calling `clock.setLoop`, `announce` once per toggle from the handler; the wrap announces nothing; reduced motion still opens paused (18.9). The control renders in both views.
    - _Requirements: 10.1, 10.2, 18.1, 18.7, 18.9, 18.12_
    - Depends on: 19.1, 19.3, 26.1.

  - [x] 31.2 Write Repeat control tests
    - Accessible name "Repeat" and `es-MX` "Repetir"; Tab reaches it, Space toggles; `L` toggles from the controls and from the canvas container and `preventDefault` is called; `announce` is called once per toggle with `playback.repeatOn` or `playback.repeatOff` and never on a wrap (spy and a fake clock that wraps); `keyToAction` table gains `L`, `Ctrl+L` returns `null`; reduced motion with Repeat on opens paused.
    - _Requirements: 10.2, 18.1, 18.7, 18.9_
    - Depends on: 31.1.

  - [x] 31.3 Implement `ReplayControls`, `layers2d/ReplayLegend.tsx` and `ReplayDisclosure.tsx`
    - `ReplayControls`: the existing `PlaybackControls` bound to the session clock (chronometer `HH:MM:SS de HH:MM:SS`). `ReplayLegend`: a list titled `playback.legend.title`, one item per `legendEntries` entry with an inline drawing of the icon (from `iconMask`), the label and the count; shows shown and total when the count is reduced (17.12). `ReplayDisclosure`: `playback.replay2dDisclosure` and the `REPLAY` text. Updates at 1 Hz, not a live region.
    - _Requirements: 7.8, 16.7, 17.10, 17.11, 17.12, 19.7_
    - Depends on: 31.1, 27.1, 30.1.

  - [x] 31.4 Implement `layers2d/ViewModeSwitch.tsx`
    - Presentational labeled group "View mode" with "2D" and "3D" (`aria-pressed` buttons), the 2D option disabled with `playback.replay2dUnavailable` when `disabledReason` is `notSucceeded`, `onChange(mode)` plus one `announce` per user action (`viewAnnounce2d` or `viewAnnounce3d`). It owns no route logic.
    - _Requirements: 16.11, 19.1, 19.8, 19.9_
    - Depends on: 29.1.

  - [x] 31.5 Write legend, disclosure and switch tests
    - Legend: lists only present classes with counts that sum to the visible count; no `motorcycle` entry for a run of `passenger`, `truck` and `bus`; `generic` entry only when non-zero; shows "of {total}" when reduced; both locales. Disclosure: exact text in both locales, no Banned_Wording_List phrase. Switch: roles and names in both locales, disabled reason, one announcement per action, focus stays on the control after `onChange`.
    - _Requirements: 16.11, 17.10, 17.11, 17.12, 19.1, 19.7, 19.8_
    - Depends on: 31.3, 31.4.

  - [x] 31.6 Export the Replay parts and extend the catalog check
    - Add the named exports of design "Playback feature exports" to `index.tsx` (the default export is unchanged). Extend `catalog.test.ts` for the keys of design "Message_Catalog keys, Replay 2D": every key has `en-US` and `es-MX`, the 17.11 labels and the 19.7 disclosure match exactly, and no `BANNED_WORDING`. List the keys for the X-12 request.
    - _Requirements: 17.11, 18.12, 19.11_
    - Depends on: 30.5, 31.3, 31.4.

- [x] 32. Replay 2D accessibility and fixture test (feature level)
  - [x] 32.1 Write the 2D axe browser test
    - `layers2d/Replay2D.axe.browser.test.tsx` in `test:browser`: the `ReplayControls`, `ReplayLegend`, `ReplayDisclosure` and `ViewModeSwitch` around a blank-style `MapProvider` with `Replay2DLayer` and a stubbed session: axe-core with `color-contrast` reports zero serious or critical violations (10.11).
    - _Requirements: 10.8, 10.11_
    - Depends on: 31.3, 31.4, 30.5.

  - [x] 32.2 Write the Replay 2D fixture browser test
    - `integration/replay-2d-fixture.browser.test.tsx`: real MapLibre on a blank style, `fixtures/zona-rio/run-baseline/` served through the stubbed endpoints of 23.1 (X-08, read-only). At time 0 each rendered feature coordinate equals the decoded first-frame position of that vehicle; the Label_Bar slot is `REPLAY`; the source feature count equals `interpolateAt` at several clock times; with Loop on, advancing past `durationSeconds` wraps to the carried time and playing continues, with Loop off it pauses at `durationSeconds`. Labeled: this uses a blank style, not the editor network.
    - _Requirements: 4.4, 7.8, 16.4, 16.6, 18.3, 18.4_
    - Depends on: 30.5, 29.2.

- [ ] 33. Requests to other owners (not edited by `3d-agent`)
  - [ ] 33.1 `SumoNetworkView` children slot (X-11)
    - **Owner: `map-editor-agent`** (`apps/web/src/features/editor/live/SumoNetworkView.tsx`, spec `2d-editor`). Add `children?: ReactNode` to `SumoNetworkViewProps`; render it inside the `MapProvider`, after `NetworkLayers` has installed the overlay and live layer (when `load.kind === 'ready'`). A test shows that omitting it changes nothing for `LiveRunPage` and that a child's effects run after the overlay layers exist.
    - _Requirements: 16.3_ (design PB-16, X-11)
    - Depends on: none.

  - [ ] 33.2 App composition, route and catalog (X-12, X-13)
    - **Owner: `web-shell-agent`** (`apps/web/src/app/**`, `apps/web/src/shared/**`). `ReplayRoute` with `?view=2d|3d` (default `3d`), `ReplayParts` structural type and registry `import()`, `areaId` as in `use-live-run-target`, layout with controls, legend, disclosure and `ViewModeSwitch` outside the `role="img"` map; the Replay 2D catalog keys; the `--view 2d` benchmark flag. App tests for 19.2, 19.3 (no `runsResults` call and no `fetch` on a switch, spies), 19.4 (one rAF chain) and 19.8. Serialized shared-file PR.
    - _Requirements: 16.3, 19.1, 19.2, 19.3, 19.4, 19.8, 20.1_ (design PB-16, X-12, X-13)
    - Depends on: 33.1, 31.6.

  - [ ] 33.3 Composed page end to end
    - **Owner: `integration-owner`** (`tests/e2e/**`). Open a `SUCCEEDED` run in 2D with the real `SumoNetworkView`: `REPLAY` label, disclosure, icons by type, Repeat wrap, switch to 3D and back with time, speed, Repeat and selection unchanged. Reported as blocked until 33.1 and 33.2 merge; no simulated result stands in for it.
    - _Requirements: 16.1, 16.3, 18.3, 19.3_
    - Depends on: 33.2.

- [x] 34. Replay 2D benchmark and `PERFORMANCE.md`
  - [x] 34.1 Extend `bench/synthetic-fixture.ts` and `bench/report.ts`
    - `generateBenchFixture({ vehicles: 100 | 300 | 1000 | 5000, seed: BENCH_SEED })`, never committed, labeled synthetic, within `MAX_VEHICLES_PER_TRAJECTORY_CHUNK`. `report.ts` adds the per-frame update time p50 and p95 and the icon-mode and circle-mode rows. Example tests as in 22.3: same seed gives byte-identical chunks; a hypothesis without a number is "not measured".
    - _Requirements: 20.2, 20.5, 20.6_
    - Depends on: 22.2, 22.3.

  - [x] 34.2 Extend `bench/playback.bench.ts` with `--view 2d`
    - Mount the Vehicle_Layer_2D on a blank-style map through the session; 60 s of wall time at speed 1 for 1,000 and 5,000 vehicles in icon mode (zoom 16) and circle mode (zoom 13); time Interpolator, `buildReplayFeatures` and `setData` with `performance.now()`; pipe to `report.ts`. The script asserts nothing about fps. A human runs it on the Benchmark_Machine; agents write and unit-test it but do not run it.
    - _Requirements: 20.1, 20.2_
    - Depends on: 34.1, 30.5.

  - [x] 34.3 Add the "Replay 2D" section to `PERFORMANCE.md`
    - Sections: Benchmark_Machine, commit, date, command, fixture source, results table (1,000 and 5,000 vehicles × icon and circle mode, fps p50 and p5, update time p50 and p95, heap, first chunk) and hypotheses (fps p50 ≥ 30 and p5 ≥ 20 at 1,000 in icon mode; fps p50 ≥ 30 at 5,000 in circle mode) all "not measured". Extend `performance-doc.test.ts`: the section exists and no row is "met" without a number. The document and the PR state no Replay 2D vehicle capacity until a recorded number exists.
    - _Requirements: 20.3, 20.5_
    - Depends on: 34.1.

- [ ] 35. Replay 2D integration in the feature (after X-11 and X-12 merge)
  - [ ] 35.1 Add a composed-page smoke test where the shell allows it
    - If `apps/web` has a browser test harness that can render the app route (`web-shell-agent`), add a Playwright check of the 2D page over the committed fixture with the real `SumoNetworkView`: layer order (vehicles above the network), `REPLAY` label, Repeat wrap. If not available, record the blocker in the PR and skip, with the reason.
    - _Requirements: 16.3, 16.12, 18.3_
    - Depends on: 33.2.

- [ ] 36. Checkpoint: Replay 2D
  - Run `pnpm --filter @simtj/playback test`, `pnpm --filter @simtj/web test`, `pnpm --filter @simtj/web typecheck`, `pnpm --filter @simtj/web lint`, `pnpm --filter @simtj/web test:browser` and `pnpm lint`. Confirm Properties 21 to 24 ran at 100 runs each, and that Properties 2, 9, 19 and 20 and the whole 3D suite pass unchanged after task 29. Report which of tasks 33.1 to 33.3 and 35.1 are merged or blocked. A human runs `pnpm --filter @simtj/web bench:playback -- --view 2d` on the Benchmark_Machine and pastes the numbers into `PERFORMANCE.md`, marking each hypothesis met or not met. Nothing is deployed. Ensure all pass, and ask the user if questions arise.

## Camera, focus and ambient pedestrians (Requirements 21 to 23)

- [x] 37. Playback_Core: camera constants, rig and mode reducer (Requirements 21, 22)
  - [x] 37.1 Add the camera, focus and pedestrian constants to `src/constants.ts`
    - Every constant of design "New constants" with the A-31, A-33 and A-36 values (including `CAMERA_MAX_DT_SECONDS`, `FOLLOW_RATE_AT_1X`, `FOLLOW_RATE_AT_16X`, the follow pitch, rotation and vertical caps, `FOCUS_GLIDE_DURATION_MS`, the preset values, `HEADING_SMOOTH_WINDOW_SECONDS`, `PEDESTRIAN_MAX_VISUAL_SPEED` and the fade zooms). Each carries a comment that names it a hypothesis and where it is tuned (comfort check of task 45, or `PERFORMANCE.md`). `src/constants.test.ts` asserts the pitch range contains `ENTRY_PITCH_DEGREES`, `ENTRY_PITCH_MIN_DEGREES` and the 45 to 60 follow pitch range, `PRESET_STREET_PITCH_DEGREES ≤ CAMERA_PITCH_MAX_DEGREES`, `FOLLOW_RATE_AT_1X < FOLLOW_RATE_AT_16X`, `PEDESTRIAN_FADE_ZOOM_START < PEDESTRIAN_FADE_ZOOM_END`, and that `FOLLOW_DEADZONE_METERS < FOLLOW_SNAP_DISTANCE_METERS`.
    - _Requirements: 21.2, 21.18, 21.20, 22.5, 22.6, 22.7, 22.9, 23.5, 23.6, 23.25, 23.26_

  - [x] 37.2 Implement `src/camera-rig.ts`
    - `RigView`, `RigLimits`, `CameraOp`, `clampView`, `applyCameraOp`, `FollowParams`, `FollowTargetState`, `FollowState`, `FollowStep`, `followRateForSpeed` and `stepFollow` as in design. Local east-north plane helpers are private to the module. `stepFollow(s, t, wallDt, speed, …)`: clamp `wallDt` to `maxDtSeconds` (the clock's scaled delta never reaches it), Deadzone stage on the focus, single exponential `1 − exp(−followRateForSpeed(speed) × dt)` toward `focus + lookAhead`, look-ahead along the frame `headingDeg` scaled by speed and zero below `stoppedSpeedMps`, bearing eased toward the heading by the shortest arc and limited to `maxRotationDegPerSecond × dt`, a vertical offset with speed and acceleration caps, clamp to bounds, `cut` when the first step or the distance exceeds `snapDistanceMeters`, and the reduced-motion branch with no easing, no look-ahead and an unchanged bearing. It returns a center, a bearing and a vertical offset, never a pitch or zoom, and has no roll. No import of `maplibre-gl`, `three` or a DOM global (purity lint of task 1.1).
    - _Requirements: 21.2, 21.3, 21.4, 21.18, 22.4, 22.5, 22.6, 22.7, 22.9, 22.11_

  - [x] 37.3 Implement `src/camera-mode.ts`
    - `CameraModeState` (with `resumeVehicleId`), `CameraModeEvent` and `reduceCameraMode` as in design. `src/camera-mode.test.ts`: `followStart` then `userDrag` or `userPan` gives `free` with `resumeVehicleId` set; `resumeFollow` returns to `follow` on that vehicle and is ignored when `resumeVehicleId` is `null`; `followStop`, `targetLost`, `seekRemovedTarget` and `focusActivated` clear `resumeVehicleId`; `userMoved` for zoom, keyboard rotate or tilt keeps `follow`; the initial state is `free` with `null`; `followStart`, `resumeFollow` and `focusActivated` are accepted only as explicit events (no event derives them from data).
    - _Requirements: 21.13, 21.22, 22.1, 22.8, 22.10, 22.12_

  - [x] 37.4 Write camera-rig example tests
    - `applyCameraOp` pan by a viewport fraction at bearing 0 and at bearing 90 moves the center along different map axes (screen-relative). `reset` gives bearing 0 and pitch 60. A pitch request of 90 clamps to 70. A center outside the bounds clamps to the bounds. `stepFollow`: first step is a cut; a target inside the Deadzone leaves the focus unchanged; a speed of 0 gives zero look-ahead; a target 300 m away cuts; with `reducedMotion` and a target inside the Deadzone nothing moves. `followRateForSpeed` returns the 1x rate at 1, the 16x rate at 16, an intermediate rate at 4, and the 1x rate below 1. The same 16 ms wall step gives the same camera at speed 1 and 16 except for the rate, never a 16x larger step. A 359 to 1 degree heading change turns 2 degrees, not 358. A turn of 90 degrees at 30 degrees per second needs at least 3 s of steps. Under `reducedMotion` the bearing stays fixed.
    - _Requirements: 21.2, 21.3, 21.4, 21.18, 22.4, 22.5, 22.6, 22.7, 22.9, 22.11_

  - [x] 37.5 Write property test for follow smoothing
    - **Property 25: Follow smoothing does not depend on the frame rate**
    - File `src/camera-rig.property-25.test.ts`; constant targets inside the service region, any allowed speed multiplier, two random partitions of one total wall `dt` (each step at most `CAMERA_MAX_DT_SECONDS`), tolerance 1e-9 m, the closed-form check with `followRateForSpeed`, the monotone rate check, and the over-cap step equals a cap step check.
    - **Validates: Requirements 22.4, 22.23**

  - [x] 37.6 Write property test for camera limits
    - **Property 26: Camera views and follow steps stay inside the limits**
    - File `src/camera-rig.property-26.test.ts`; sequences of up to 100 `CameraOp` and `stepFollow` calls; the converged-offset assertion uses a target far from the bounds so no clamp applies.
    - **Validates: Requirements 21.2, 21.3, 22.5, 22.6, 22.7, 22.23**

  - [x] 37.7 Write property test for the Shared_View_State round trip
    - **Property 28: The camera view survives a trip through 2D**
    - File `src/camera-rig.property-28.test.ts`; composes `applyCameraOp`, `clampView`, `deriveEntryCamera`, `reconcileCamera` and `reduceCameraMode` as the model in design.
    - **Validates: Requirements 21.14** (and 21.12, 21.13)

  - [x] 37.8 Write property test for follow orientation limits
    - **Property 33: Follow orientation changes are rate-limited**
    - File `src/camera-rig.property-33.test.ts`; heading sequences with 359 to 1 wraparound, terrain heights, wall `dt` of 1 to 250 ms and allowed speeds; rotation, vertical speed and vertical acceleration caps; bearing fixed under `reducedMotion`; convergence on a constant heading.
    - **Validates: Requirements 22.7, 22.25**

  - [x] 37.9 Implement `src/heading-smooth.ts` and its tests
    - `smoothHeading` (circular mean by unit vectors, normalized to [0, 360), newest heading when the resultant is zero) and `sampleSmoothedHeading(w, vehicleId, t, windowSeconds, samples)` over the Interpolator headings, clamped to the vehicle's first frame, stateless. Example tests: 350 and 10 average to 0, not 180; a constant window returns the raw heading; a 90 degree corner over 0.6 s gives a heading strictly between the two sides; a repeat call and a fresh clock `seek(t)` agree. Position and decoded `headingDeg` are untouched. Property test file `src/heading-smooth.property-34.test.ts` for **Property 34: Smoothed vehicle heading does not overshoot and depends only on time**.
    - **Validates: Requirements 21.21, 22.26**

- [x] 38. Playback_Core: focus ranker (Requirement 22)
  - [x] 38.1 Implement `interpolateSpeeds` and `rankFocusTargets` in `src/focus-targets.ts`
    - `FocusKind`, `RoadEdge`, `FocusTarget`, `FocusRanking`, `interpolateSpeeds(w, t)` (linear `speedMps` with the same bracketing and omission rules as `interpolateAt`; `VehicleState` and `interpolateAt` stay unchanged), `rankFocusTargets` (edge lists from the validated `EdgeMetrics` rows, hash-grid single-linkage clusters in ascending `vehicleId` order, nearest-edge snap within `CLUSTER_EDGE_SNAP_METERS`, extent padding and minimum extent) and `nearestByScreen`.
    - Also `pickBusiestArea(ranking)` (first `stoppedCluster`, else first `slowestEdge`, else first `busiestEdge`, else `null`) and `reasonKey(target)` (`focus.reason.cluster`, `focus.reason.slowest`, `focus.reason.busiest`).
    - The module reads only its arguments: no clock, no network, no contract fetch. The `EdgeMetrics` shape is imported from `@simtj/contracts`; this task changes no contract.
    - _Requirements: 22.2, 22.13, 22.14, 22.15, 22.16, 22.18, 22.20, 22.22_

  - [x] 38.2 Write focus-ranker example tests
    - Edge metrics from the `baseline-real` fixture (`edge-metrics.json`, 645 edges): the top busiest edge is the document's maximum `occupancyPercent`, the top slowest the minimum `meanSpeedMps`, ties by `edgeId`. A hand-built vehicle set gives one cluster of 3, one of 2 (dropped) and a chain of 5 that forms one cluster. A cluster 6 m from an edge gets `edgeRelation: 'near'`; one 40 m away gets `'none'`. `edgeMetrics: null` gives empty edge lists. A road edge missing from `roads` is skipped. `nearestByScreen` returns `null` outside the radius and the lower `id` on a tie. `pickBusiestArea` picks a cluster when one exists, the slowest edge when only edge metrics exist (reason `focus.reason.slowest`), the busiest edge when only occupancy exists, and `null` with neither.
    - _Requirements: 22.13, 22.14, 22.15, 22.16, 22.2, 22.18, 22.22_

  - [x] 38.3 Write property test for focus ranking
    - **Property 27: Focus ranking is grounded, ordered and independent of input order**
    - File `src/focus-targets.property-27.test.ts`.
    - **Validates: Requirements 22.14, 22.15, 22.24** (and 22.13)

- [x] 39. Playback_Core: ambient pedestrians, fallback, summary fields (Requirement 23)
  - [x] 39.1 Implement `src/pedestrians.ts`
    - `pedestrianSeed` (FNV-1a over UTF-8), `seededRandom(seed, index)` (mulberry32 over a hash of both), `PedestrianPath`, `PedestrianPlan`, `planPedestrians` (eligible edges sorted by `edgeId`, length-weighted pick per figure from its own stream, side, start distance, `heightScale`, offset polyline with a miter clamp, `N = min(maxCount, floor(km × perKilometer))`) and `pedestrianStateAt` (triangle-wave fold, heading from the segment, `cycle`, `reducedMotion` gives `t = 0`, writes into `out`; `t` is Pedestrian_Time). Also `advancePedestrianTime(τ, simΔ, speed, cap)` (`τ + simΔ × min(1, cap / max(speed, 1))`) and `pedestrianOpacity(zoom, start, end)` (0 at or below start, 1 at or above end, linear). No `Math.random`, `Date` or `performance`.
    - _Requirements: 23.3, 23.4, 23.5, 23.6, 23.13, 23.25, 23.26_

  - [x] 39.2 Implement `src/pedestrian-fallback.ts` and export `fpsOverWindow` from `src/detail.ts`
    - Extract the fps computation of `decideVisibleCount` into an exported `fpsOverWindow(frameTimesMs): number | undefined` with no behavior change (the existing `detail.test.ts` and Property 17 pass unchanged). `decidePedestrians({ layerOn, frameTimesMs })` returns `turnOff` exactly when `layerOn` and the fps is defined and below `FPS_FALLBACK_THRESHOLD`, else `keep`.
    - _Requirements: 23.19, 23.20, 6.5_

  - [x] 39.3 Extend `src/scene-summary.ts` with the camera and ambient fields
    - `buildSceneSummary` gains optional `ambientCount: number | null` and `camera` inputs and returns `ambient: { count } | null` and `camera`. `perGroup`, `shownCount` and `totalCount` never read `ambientCount`. Existing tests and Property 18 pass unchanged.
    - _Requirements: 21.8, 23.9, 23.23_

  - [x] 39.4 Add the isolation lint and fixtures to `packages/playback/eslint.config.js`
    - A block for `src/pedestrian*.ts` with `no-restricted-imports` for `./interpolator`, `./track-window`, `./grouper`, `./view-model`, `./live-feed`, `./detail`, `./scene-summary`, `./focus-targets` and `./camera-rig`. Fixtures `eslint-fixtures/pedestrian-imports-interpolator.ts` and one clean fixture; `src/purity-lint.test.ts` asserts the rule ID and zero messages.
    - _Requirements: 23.7, 23.8_

  - [x] 39.5 Write pedestrian example tests
    - A fixture `runId` and the Zona Río roads give the same plan twice and a different plan for another `runId`. Plan count with a 100-figure cap and with 5 km of roads at 12 per km is 60. `pedestrianStateAt` at `t` and at `t + 2L / speed` returns the same position. `reducedMotion` equals `t = 0`. An edge shorter than 20 m has no figure. Zero eligible edges give `count` 0. At speed 16 and cap 4, 10 s of wall time (160 s of simulation) advances `τ` by 40 s; at speed 1 it advances by 10 s; a paused step advances nothing; every playing step at 8x and 16x is strictly positive. `pedestrianOpacity` is 0 at zoom 14.5 and below, 1 at 16 and above, 0.5 at 15.25.
    - _Requirements: 23.3, 23.5, 23.6, 23.13, 23.25, 23.26_

  - [x] 39.6 Write property tests for pedestrians
    - **Property 29: Pedestrian plans are deterministic, contained and cap-stable**, file `src/pedestrians.property-29.test.ts`. **Validates: Requirements 23.3, 23.4, 23.6, 23.13, 23.22**
    - **Property 30: Ambient pedestrians never change the vehicle summary**, file `src/scene-summary.property-30.test.ts`. **Validates: Requirements 23.23** (and 23.8, 23.9)
    - **Property 31: The pedestrian fallback only turns the layer off, and only at low fps**, file `src/pedestrian-fallback.property-31.test.ts`. **Validates: Requirements 23.24** (and 23.19)
    - **Property 32: Pedestrian time is capped, never frozen while playing, and the fade is monotone**, file `src/pedestrians.property-32.test.ts`. **Validates: Requirements 23.25, 23.26, 23.27**

  - [x] 39.7 Extend `src/testing/arbitraries.ts` and the public API
    - Add `arbCameraOps`, `arbRigLimits`, `arbFollowTarget`, `arbFocusInputs` (edge rows, roads, vehicles with speeds, shuffles), `arbRoadEdges`, `arbRunId` and a frame-time window with a controllable fps. Export every new symbol from `src/index.ts`; `src/index.test.ts` asserts the new names. Stay inside Contract_Constants bounds.
    - _Requirements: 12.3_

- [x] 40. Checkpoint: Playback_Core camera, focus and pedestrians
  - Run `pnpm --filter @simtj/playback test`, `pnpm --filter @simtj/playback typecheck` and `pnpm --filter @simtj/playback lint`. Confirm Properties 25 to 34 ran at 100 runs each and that Properties 1, 3 to 8, 10 to 18 still pass. Ensure all pass, and ask the user if questions arise.

- [x] 41. Playback_Module: camera controller, keys, panel and Focus_Panel (Requirements 21, 22)
  - [x] 41.1 Implement `camera/use-reduced-motion.ts` and `camera/ReduceMotionToggle.tsx`
    - Extend `deps.matchMedia` in `deps.ts` with `addEventListener` and `removeEventListener` on the returned object. The hook returns `{ system, user, effective, setUser }`, subscribes to `change` and unsubscribes on unmount. `ReduceMotionToggle` is a `<button aria-pressed>`, pressed and disabled while `system` is true, with the `camera.reduceMotionSystem` text as its description (21.11). Replace the one-time `prefersReducedMotion(deps.matchMedia)` read in `SceneLayers.tsx` and in the loop with the hook value; the open-paused rule of 10.5 keeps using the value at mount.
    - _Requirements: 21.9, 21.10, 21.11, 10.5_

  - [x] 41.2 Implement `camera/camera-keymap.ts`
    - `cameraKeyToAction` as in design, with the key table, case-insensitive letters, Shift ignored on `+`, and `null` with Ctrl, Alt or Meta. A test runs every key of `keyToAction` and `cameraKeyToAction` and asserts that no key has an action in both.
    - _Requirements: 21.4_

  - [x] 41.3 Implement `camera/camera-controller.ts`
    - `CameraControllerDeps`, `CameraController` and `createCameraController` as in design, including `applyPreset`, `centerOn`, `resumeFollow`, `showBusiestArea`, `onSeek` and `onFrame(wallDt, speed)`. One private `apply(view, { animated, durationMs })` is the only code that touches the map camera: `jumpTo` or `panBy(…, { animate: false })` when reduced, else `easeTo` of at most `CAMERA_EASE_DURATION_MS` (`FOCUS_GLIDE_DURATION_MS` for "Show busiest area"). Camera operations stay live while the clock is paused and never call `play`, `pause` or `seek`. Follow start places the camera behind and above the target at `FOLLOW_PITCH_DEGREES` (cut under reduced motion). `setMinPitch` and `setMaxPitch` at mount. `moveend` clamps a pointer pan that left the bounds and then calls `writeView`; `dispose` writes the view once more before removal (extends 1.5). `startFollowNearest` and `startFollow` take positions from the Interpolator at the clock time; `onFrame(dt)` runs `stepFollow`, applies `jumpTo` on `cut`, ends follow on a missing target with the 22.10 announcement and honors `FOLLOW_REDUCED_MIN_INTERVAL_MS` with the injected `nowMs`. `showBusiestArea()` picks with `pickBusiestArea`, frames the extent with `cameraForBounds`, keeps bearing and pitch, clamps, ends follow, and sets `selectedFeature` for edge targets only; it runs only from the button or G. The controller type has no method of the Simulation_Clock except `snapshot`, and writes no instance matrix and no Label_Bar slot (21.15). Study_Area_Bounds come from the network artifact `bboxWgs84`, else the roads extent (PB-34).
    - _Requirements: 21.1, 21.2, 21.3, 21.9, 21.12, 21.13, 21.15, 21.18, 21.19, 21.20, 21.22, 22.1, 22.3, 22.7, 22.8, 22.9, 22.10, 22.11, 22.12, 22.17, 22.18, 22.19_

  - [x] 41.4 Hook the controller into `controls/playback-loop.ts`
    - After `clock.advance(...)` and before `map.triggerRepaint()`, call `camera.onFrame(wallDt, speed)` with the raw wall delta in seconds clamped to `CAMERA_MAX_DT_SECONDS` and the clock snapshot speed, never the scaled simulation delta (A-32, PB-29). The loop keeps running while `follow` is active so a paused clock still lets the camera converge, and stops when the camera has converged and nothing else is pending. The seek and scrub controls call `camera.onSeek()` (cut, reset smoothing). Test: with a 16x clock and 16 ms wall frames the camera step equals the 16 ms step.
    - _Requirements: 4.13, 21.18, 22.4, 22.9_

  - [x] 41.5 Implement `camera/vehicle-pick.ts`
    - On a MapLibre `click` in `free` mode, project the visible vehicles with `map.project`, call `nearestByScreen` with `VEHICLE_PICK_RADIUS_PIXELS` and start follow on a hit. A drag does not produce a `click`, so a pan never starts a follow.
    - _Requirements: 22.2_

  - [x] 41.6 Implement `camera/CameraPanel.tsx` and `camera/CameraKeyHelp.tsx`, and wire the canvas container
    - A `<fieldset>` with a `<legend>`, native buttons for every operation with the names of 21.5 (the follow button switches to "Stop following"; "Resume follow" appears exactly when `mode === 'free'` and `resumeVehicleId` is set), a nested "Camera presets" `<fieldset>` with Overview, Street level, Top-down and Follow (21.20; "Follow" disabled with "No vehicle to follow at this simulation time."), and the Reduce camera motion toggle. `CameraKeyHelp` also lists the pointer mapping of 21.17. `CameraKeyHelp` renders the key list as visible text with a stable id. The canvas container gets `tabindex="0"`, `role="application"`, the name "3D replay scene" and `aria-describedby` (21.6). `keydown` listeners only on the container and the panel; mapped keys call `preventDefault`. Announcements through `announce()`, once per action, none on steps (21.7). Controls the Role_Gate denies stay out of the DOM as before; the camera controls need only `run.replay`.
    - _Requirements: 21.4, 21.5, 21.6, 21.7, 21.17, 21.20, 21.22_

  - [x] 41.7 Implement `camera/FocusPanel.tsx`
    - One native "Show busiest area" `<button>` (also G) with a reason line, no per-kind lists, opt-in only. After activation the reason line shows the `reasonKey` text ("Slowest average speed, simulated" and the cluster and busiest equivalents) with the road segment name or ID, value with unit, scope label (22.20), and `runId` and network revision as provenance text; the 22.21 disabled text when `pickBusiestArea` is `null`; the edge reason, never a stopped-vehicle claim, when only edge metrics exist (22.22). Glide of `FOCUS_GLIDE_DURATION_MS`, cut under reduced motion. Edge ranking is computed once per loaded edge-metrics document; the cluster ranking on panel open, on seek, step and pause, and at most once per wall second while playing. It reads the edge metrics document that `session/edge-metrics.ts` already validates and adds no fetch.
    - _Requirements: 22.12, 22.13, 22.17, 22.18, 22.19, 22.20, 22.21, 22.22_

  - [x] 41.10 Implement `camera/pointer-controls.ts`
    - One pointer handler on the map canvas (design "Pointer mapping", R-23): turn off MapLibre `dragPan`, `dragRotate` and `doubleClickZoom` at mount and restore them on `dispose`; primary drag changes bearing and pitch (clamped), right-button or Shift-drag pans with `panBy`, scroll and pinch keep `scrollZoom`, double-click or double-tap calls `centerOn` with `map.unproject`. A drag started in `follow` dispatches `userDrag` (shows "Resume follow"). Everything goes through `apply`, so Reduced_Motion and the limits hold. No pointer operation is the only way to do anything (buttons and keys exist for each).
    - Tests with a spy map: each gesture maps to the documented call; the handlers are restored on `dispose`; a drag never starts a follow; a click without drag still picks a vehicle (41.5).
    - _Requirements: 21.1, 21.17, 22.8_

  - [x] 41.8 Extend `summary/SceneSummary.tsx` with the camera section
    - Show the Camera_Mode, the followed vehicle class label, speed and road segment name when known, and the focus target description, from `buildSceneSummary`. Still not a live region, still 1 Hz.
    - _Requirements: 21.8_

  - [x] 41.9 Write camera and focus component tests
    - Per the design test table rows "Camera keys and panel", "Reduced motion", "Camera and clock isolation", "Follow", "Focus" and "Camera controls and follow" (resume follow, seek cut, camera live while paused, presets, wall-dt time base). Include a `matchMedia` `change` event without remount, a spy map that must never receive `easeTo` or `flyTo` while reduced, the clock snapshot, Label_Bar slot and instance matrices unchanged across a scripted camera session, and `en-US` and `es-MX` renders.
    - _Requirements: 21.1 to 21.15, 22.1 to 22.22_

- [x] 42. Playback_Module: Pedestrian_Layer, toggle, label and fallback (Requirement 23)
  - [x] 42.1 Extend `layers/layer-ids.ts` and implement `layers/pedestrian-mesh-factory.ts`
    - Add `simtj-pb-pedestrians` to the layer ID table and to the bottom-to-top order between `simtj-pb-buildings` and `simtj-pb-vehicles`. Three geometries: torso and head merged, left leg and right leg pivoted at the hip, about 1.7 m tall, low-poly, one neutral palette not used by a vehicle class. `createPedestrianMeshes(capacity)` returns three `InstancedMesh` objects with `DynamicDrawUsage` and `frustumCulled = false`.
    - _Requirements: 23.1, 23.2_

  - [x] 42.2 Implement `layers/pedestrian-layer.ts`
    - Follow `.kiro/skills/maplibre-threejs-overlay/SKILL.md`. `createPedestrianLayer(opts)`: `type: 'custom'`, `renderingMode: '3d'`, its own `THREE.WebGLRenderer({ canvas, context: gl })` with `autoClear = false` and `resetState()` before each render (PB-30), `render` in `try/catch` to `onError`. `prerender` keeps its own Pedestrian_Time `τ` (set to the clock time on a seek, scrub or step, else advanced with `advancePedestrianTime` from the clock delta and speed, so figures keep walking at 8x and 16x at the capped visual speed and freeze while paused), reads `map.getZoom()` once and applies `pedestrianOpacity` to the three materials (opacity 0: `visible = false`, no draw calls, no matrix update), skips when `τ`, plan, terrain state, opacity and reduced-motion are unchanged, calls `pedestrianStateAt`, `placeHeights` and `resolveBaseHeights` (own `last` map), and composes body and leg matrices with `lngLatToLocal`, `headingToRotationZ`, `scaleAt`, the leg swing of `±LEG_SWING_DEGREES × sin(2π × cycle)` and the bob. No event handler, no raycast. `onRemove` disposes geometries, materials and the renderer; the context-loss path matches the Vehicle_Layer. The module imports nothing from `vehicle-layer`, `telemetry-layer`, `congestion-layer` or any traffic module (lint rule added in task 39.4's feature counterpart, see 42.6).
    - _Requirements: 23.1, 23.2, 23.3, 23.7, 23.13, 23.14, 23.15, 23.21, 23.25, 23.26_

  - [x] 42.3 Implement `pedestrians/PedestrianToggle.tsx`, `PedestrianLabel.tsx` and `use-pedestrian-session.ts`
    - Session state default `off`, in memory only. The toggle is a native `<button aria-pressed>` named by `playback.pedestrians.toggle`, disabled with `playback.pedestrians.unavailable` when the plan count is 0 or the roads artifact is missing. The layer mounts only while the view model includes `vehicles` (REPLAY), the toggle is on and the plan is non-empty; it unmounts in `LIVE`, on a non-replayable run and on error. `PedestrianLabel` shows `playback.pedestrians.label` as persistent visible text while mounted. One announcement per user toggle. The label stays visible while the toggle is on, even when the figures have faded out at overview zoom. The plan is built once per `runId` and roads artifact, from the roads collection the highlight layer already fetches (no extra request).
    - _Requirements: 23.9, 23.10, 23.11, 23.12, 23.16, 23.26_

  - [x] 42.4 Extend `controls/playback-loop.ts` and `logging.ts` for the fallback
    - In the once-per-second tick: call `decidePedestrians` first; on `turnOff`, call `onPedestriansAutoOff()` (layer off, `playback.pedestrians.autoOff` text, one announcement, log), clear the frame-time ring buffer and skip `decideVisibleCount` for that tick. The loop never turns the layer on. Add `PLAYBACK_PEDESTRIANS_AUTO_OFF` to `PLAYBACK_LOG_CATEGORIES` (level info) and allow `count` and `durationMs` (already allowed fields); `logging.test.ts` and Property 19 run unchanged over the longer list.
    - _Requirements: 23.17, 23.19, 23.20_

  - [x] 42.5 Write pedestrian layer and fallback tests
    - Per the design test table rows "Pedestrians" and "Pedestrian fallback loop": fake map and stubbed `gl`, 3 meshes and constant draw calls at 10 and 300 figures, disposal across two replays, label visible while on and absent while off, default off, no mount in `LIVE`, no storage writes, the fallback order, no automatic re-enable, `en-US` and `es-MX`.
    - _Requirements: 23.1, 23.2, 23.9 to 23.12, 23.16, 23.17, 23.19, 23.20, 23.21_

  - [x] 42.6 Add the feature-side isolation lint
    - In the feature's ESLint config, `no-restricted-imports` for `layers/pedestrian-*` and `pedestrians/**` against `layers/vehicle-layer`, `layers/telemetry-layer`, `layers/congestion-layer`, `session/edge-metrics`, `session/live-feed-binding` and `chunks/**`. Lint fixtures for one failing and one clean import. If the feature lint config is an `apps/web/*` config file owned by `web-shell-agent`, request the block (X-05 style) and keep a grep test in `isolation.test.ts` meanwhile.
    - _Requirements: 23.7, 23.8_

  - [x] 42.7 Use the smoothed heading in the Vehicle_Layer (P1)
    - In the existing `layers/vehicle-layer.ts` matrix update, call `sampleSmoothedHeading` for each visible vehicle and use it only for the instance rotation (`headingToRotationZ`). Position, the raw decoded heading, the follow target heading and the Scene_Summary stay unchanged. Add a `smoothHeading` on/off switch in the benchmark options so the cost is measured, and fall back to the raw heading if a human run records an fps failure (not measured until then). Unit test: the instance rotation for a 90 degree corner changes in steps smaller than the raw jump, and positions equal those with smoothing off.
    - _Requirements: 21.21, 6.1_

  - [x] 42.8 Record lighting and shadows as a P2 consideration only
    - No code. Add a "Lighting and shadows (P2, not started)" row to `PERFORMANCE.md` with the hypothesis "headroom exists at 300 vehicles" marked "not measured", and do not start the work until a measured number on the Benchmark_Machine shows headroom (A-30). Note that terrain on at 300 vehicles already measured 15.0 fps p50.
    - _Requirements: 21.23_

- [x] 43. Catalog, accessibility and benchmark
  - [x] 43.1 Catalog keys
    - The keys are in the shell `en-US.json` and `es-MX.json` (X-14, merged) and the feature reads them with the shared `useT` as `playback.<key>`. `catalog.test.ts` scans `camera/**` and `pedestrians/**`, asserts the `pedestrians.label` values "Ambient pedestrians, not simulated" and "Peatones ambientales, no simulados", and fails naming each key missing from either locale. The feature writes no catalog values.
    - _Requirements: 21.16, 23.9_

  - [x] 43.2 Extend the axe browser test
    - `PlaybackView.axe.browser.test.tsx`: add the states "camera panel, presets and Show busiest area open", "follow active", "follow ended with Resume follow shown" and "pedestrians on with label". Zero serious or critical violations, including `color-contrast` on the label and the focus ring on every new button.
    - _Requirements: 10.7, 10.8, 21.5, 21.6, 23.9_

  - [x] 43.3 Extend the benchmark and `PERFORMANCE.md`
    - `bench/playback.bench.ts` grid: vehicles {100, 300} × terrain {off, on} × pedestrians {off, on at `MAX_AMBIENT_PEDESTRIANS`}; the pedestrian plan comes from the Zona Río roads fixture. `report.ts` adds the pedestrian column and the hypothesis "fps p50 ≥ 30 and p5 ≥ 20 at 300 vehicles with pedestrians on" (A-33). `PERFORMANCE.md` gets the new rows and the hypothesis marked "not measured" until a human run records numbers; `performance-doc.test.ts` asserts no row is "met" without a number. Agents write and unit-test this code; they do not run the benchmark.
    - _Requirements: 6.1, 6.2, 6.4, 23.18_

  - [x] 43.4 Write the camera and two-renderer browser tests
    - `integration/camera-follow.browser.test.tsx`: with real MapLibre and WebGL2 over the committed run fixture, start follow, advance the clock, assert the map center converges toward the vehicle within the Deadzone and Look_Ahead bounds and that the clock snapshot was never changed by the camera. `integration/pedestrians.browser.test.tsx`: draw the Vehicle_Layer and the Pedestrian_Layer together, assert `gl.getError()` is `NO_ERROR`, tiles still draw, the vehicle instance matrices equal those with the pedestrians off, and `renderer.info.memory` returns to its pre-mount values after two replays (R-14).
    - _Requirements: 21.15, 22.3, 22.4, 23.1, 23.8, 23.21_

- [ ] 44. Checkpoint: camera, focus and ambient pedestrians
  - **Not closed.** Run on 2026-11: `pnpm --filter @simtj/playback test/typecheck/lint`, `pnpm --filter @simtj/web typecheck/lint`, root `pnpm typecheck` and `pnpm lint`, and `test:browser` (16 files) all pass. `pnpm --filter @simtj/web test` has 2 failures in `features/editor/contract-prerequisites.test.ts` (map-editor-agent, G-03 stale expectations). Task 43.1 is done (X-14 merged). The human steps (benchmark run, screen-reader review, `es-MX` review) are open.
  - Run `pnpm install --frozen-lockfile`, `pnpm --filter @simtj/playback test`, `pnpm --filter @simtj/web test`, `pnpm --filter @simtj/web test:browser`, `pnpm lint` and `pnpm typecheck`. Confirm Properties 25 to 34 ran at 100 runs each. A human runs `pnpm --filter @simtj/web bench:playback` on the Benchmark_Machine and pastes the pedestrian rows into `PERFORMANCE.md`, marks each hypothesis met or not met, and decides whether the default of A-33 stays off. A human also reviews the camera keys with a screen-reader user (OQ-4, still open) and the `es-MX` strings with a fluent speaker, and runs the comfort check of task 45. Nothing is deployed. Ensure all pass, and ask the user if questions arise.

- [ ] 45. Manual comfort check and first-time-user test (human, not automated)
  - [ ] 45.1 Comfort check at 1x, 4x and 16x, with and without reduced motion
    - A human replays the committed run fixture on the Benchmark_Machine (or a stated equivalent) at 1x, 4x and 16x, each with `prefers-reduced-motion` off and on, and for each combination does: follow a vehicle through a junction turn, scrub the time slider, pause and orbit while paused, "Show busiest area", each preset, and pedestrians on at overview and street zoom. Record in the PR, per combination: any discomfort, any camera snap or lag, whether the bearing rotation cap (30 degrees per second), follow rates (3 and 10 per second), Deadzone and glide (1.5 s) feel right, and the fps at that moment from the app's own telemetry. Tune the A-31 constants only from these notes and record each changed value with its reason. An agent writes the checklist template (`apps/web/src/features/playback/COMFORT_CHECK.md`); it does not fill in results and does not mark the check done.
    - _Requirements: 21.9, 21.18, 22.4, 22.7, 22.9, 23.25, 23.26_

  - [ ] 45.2 Short test with a first-time user
    - One person who has not used the 3D view completes, unprompted and with the screen shared or observed: find the busiest area, follow a vehicle, stop following by dragging and get it back with "Resume follow", and switch to a preset. Record what they tried first, where they hesitated, whether the pointer mapping (drag orbits, right or Shift-drag pans, double-click centers) surprised them, whether the "Ambient pedestrians, not simulated" label was understood, and whether the reason line was understood. Add findings to `COMFORT_CHECK.md` and open follow-up items rather than changing requirements silently.
    - _Requirements: 21.17, 21.22, 22.17, 22.20, 23.9_

- [ ] 46. Sidewalk geometry for ambient pedestrians (proposal `docs/proposals/sidewalk-geometry.md` P-1; Requirements 23.5, 23.17, 23.22, 23.28 to 23.30)
  - [x] 46.1 Update the spec first
    - Requirement 23.5, 23.17 and 23.22 amended, criteria 23.28 to 23.30 added, A-34 amended, OQ-5 partly resolved, X-17 status, the "Out of scope" bullet, design "Path" notes and Property 29 text.
    - _Requirements: 23.5, 23.17, 23.22, 23.28, 23.29, 23.30_
  - [x] 46.2 Extend `src/pedestrians.ts` with sidewalk lines and the fallback record
    - `planPedestrians` gains `sidewalks`, paths gain `featureId` (renamed from `edgeId`) and `source`, the plan gains `basis` and `approximate`. Seeded pick over IDs sorted ascending; no crossing input; the isolation lint stays unchanged and green.
    - _Requirements: 23.5, 23.6, 23.30_
  - [x] 46.3 Write the core tests and update Property 29
    - Example tests over the committed `fixtures/zona-rio/reference/sidewalks.geojson` (read only): paths are sidewalk lines, deterministic across input order, prefix rule on the real document, no crossing in any path, fallback for undefined, empty and too-short input, `approximate` false only for `OSM_FOOTWAY`. Property 29 now quantifies over sidewalk sets, including the empty set. `arbPedestrianSidewalks` is added to `src/testing/arbitraries.ts`.
    - _Requirements: 23.5, 23.6, 23.22, 23.30_
  - [x] 46.4 Implement `session/sidewalks.ts`
    - `loadSidewalks` (presigned URL through the existing `networkArtifact` endpoint with role `sidewalks`, then the document) and `sidewalksToPedestrianLines` (kind `sidewalk` only). Validation with `readSidewalks`. 404 is absent, anything else failed, no URL in any result or log.
    - _Requirements: 23.28, 23.30_
  - [x] 46.5 Load on toggle in `pedestrians/use-pedestrian-session.ts`
    - Request only after the toggle turns on, once per network revision and run; hold the plan back while loading; fall back on absent or failed; log `PLAYBACK_SIDEWALKS_UNAVAILABLE`.
    - _Requirements: 23.5, 23.17, 23.28_
  - [x] 46.6 Disclosure copy
    - `pedestrians.note.*` notes next to the Pedestrian_Label and in the Scene_Summary; keys are in the shell Message_Catalog (X-14, merged) and read with `useT` as `playback.pedestrians.note.*`.
    - _Requirements: 23.9, 23.28, 23.29_
  - [x] 46.7 Write the feature tests
    - Happy path, malformed file, missing role (404) fallback, wrong network revision, failed fetch without URL in logs, no request before the toggle, crossing features never in a plan, notes shown. 
    - _Requirements: 23.5, 23.17, 23.28, 23.29, 23.30_
  - [x] 46.8 Re-label the benchmark rows
    - `PERFORMANCE.md` states that the sidewalk case is "not measured" for every pedestrian row; the benchmark was not run for this task.
    - _Requirements: 23.18_
  - [ ] 46.9 Re-measure the pedestrian rows (human)
    - A human runs `pnpm --filter @simtj/web bench:playback` with the sidewalk plan on the Benchmark_Machine and records the numbers. An agent must not mark this complete or invent numbers.
    - _Requirements: 23.18_

- [ ] 47. 3D models for vehicles, people and pets (ADR-014; Requirements 24, 25)
  - [x] 47.1 Update the spec first
    - Requirements 24 and 25, glossary terms (Model_Asset, Model_Catalogue, Model_Variant, Body_Paint, Bone_Texture, Dog_Walker, Box_Fallback), A-38 to A-46, R-24 to R-26, design section "3D models for vehicles, people and pets", Properties 35 to 38, testing strategy rows and cross-spec rows X-20 to X-22.
    - _Requirements: 24, 25_
  - [x] 47.2 Final asset folders and licences
    - Approved files moved to `assets/vehicles/`, `assets/people/`, `assets/animals/`; unapproved round-two vehicles and the chibi people removed; evidence in `assets/licenses/`; one `assets/LICENSES.md` row per shipped file with source, author, licence, URL, original file, modifications, evidence, bytes and SHA-256, plus credits; selection records in `assets/pipeline/vehicles/`. `pipeline/people/catalog.mjs` generates `models.manifest.json` and the Playback_Core catalogue data from the files.
    - _Requirements: 24.10, 25.10_
  - [x] 47.3 Playback_Core: vehicle model rules and pedestrian appearance
    - `vehicle-models.ts` (`VEHICLE_MODELS`, `modelScale`, `scaledSize`, `forwardBasis`, `variantIndexFor`, `bodyColourFor`, `classSizeSignature`) and `pedestrian-appearance.ts` (`PEOPLE`, `pickPeopleSubset`, `appearanceFor`, `dogOffsetMeters`, `awaySideOf`, `tintHex`); `planPedestrians` gains `people`, `dogCount`, per path `appearance`, `strideMeters`, `awaySide`, and walks at the clip speed; `MAX_AMBIENT_PEDESTRIANS` 600; Scene_Summary gains the dog count. Isolation lint unchanged and green.
    - _Requirements: 24.3, 24.6, 24.8, 24.9, 25.3 to 25.9_
  - [x] 47.4 Property tests 35 to 38
    - `vehicle-models.properties-35-37.test.ts` (Properties 35, 36, 37) and `pedestrian-appearance.property-38.test.ts` (Property 38), default budget, no seed or run overrides.
    - _Requirements: 24.6, 24.8, 24.9, 25.8_
  - [x] 47.5 Vehicle_Layer from models
    - `models/vehicle-model-library.ts` (load, bake, merge per texture, Body_Paint mask or paint key), `paint-material.ts`, `gltf-scene.ts` (CSP-safe loader), `model-urls.ts`; the layer draws one InstancedMesh per variant, boxes while loading and on failure, logs `PLAYBACK_MODELS_LOADED` / `PLAYBACK_MODELS_UNAVAILABLE`, and frees everything in `onRemove`.
    - _Requirements: 24.1 to 24.5, 24.11 to 24.15_
  - [x] 47.6 Pedestrian_Layer from models
    - `models/skinned-asset.ts` (Bone_Texture bake), `skinned-material.ts` (instanced skinning, tint lerp), `people-library.ts`; the layer draws one InstancedMesh per variant and primitive, dogs and leashes, culls to the viewport, keeps fade, auto-off and disposal, and falls back to stand-ins or the plain figures.
    - _Requirements: 25.1, 25.2, 25.6, 25.7, 25.11 to 25.13_
  - [x] 47.7 Loading state and summary
    - `ModelsLoadingNote` shows "Loading 3D models…" after 400 ms; the Scene_Summary shows the pets line; strings held in `scene/scene-catalog.ts` until X-20.
    - _Requirements: 24.11, 25.7, 25.11_
  - [x] 47.8 Unit and browser tests
    - Unit: `vehicle-models.test.ts`, `pedestrian-appearance.test.ts`, `models/vehicle-model-library.test.ts`, `assets-licences.test.ts`. Browser (real WebGL2): `layers/vehicle-layer.models.browser.test.ts`, `models/people-library.browser.test.ts`, `models/gltf-csp.browser.test.ts`, `integration/vehicle-models.browser.test.tsx` (models at the replay fixture, forced failure falls back to boxes), `integration/pedestrians.browser.test.tsx` updated (models at zoom 17 project in the viewport, memory back to zero after two toggles). Existing box tests run with `useModels: false`.
    - _Requirements: 24.1 to 24.15, 25.1 to 25.13_
  - [x] 47.9 Real-app screenshots (supporting material)
    - `integration/app-shots.browser.test.tsx`, opt-in with `VITE_SIMTJ_APP_SHOTS=1`: traffic at the entry pitch and a street-level view with people and a dog walker, 1600 × 900, over the committed fixture.
    - _Requirements: 24.1, 25.1_
  - [x] 47.10 Benchmark grid and `PERFORMANCE.md` rows
    - The benchmark records a `models` column; `PERFORMANCE.md` gains model rows marked "not measured", the load-time and draw-call numbers observed in the browser tests (software WebGL, not a benchmark), and the asset bytes. The benchmark was not run.
    - _Requirements: 6, 23.18_
  - [ ] 47.11 Requests to other owners (not edited by `3d-agent`)
    - X-20 (`web-shell-agent`): catalog keys and the new Pedestrian_Label value. X-21 (`web-shell-agent`): `optimizeDeps.include` gains `three/addons/loaders/GLTFLoader.js` in `vitest.browser.config.ts`. X-22 (`infra-agent`, optional): `blob:` in `connect-src`.
    - _Requirements: 24.11, 24.15, 25.7, 25.11_
  - [ ] 47.12 Measure the model rows (human)
    - A human runs `pnpm --filter @simtj/web bench:playback` on the Benchmark_Machine with models on, pedestrians off and on at 600 figures, and records fps p50, p5, heap, model load time and draw calls. An agent must not mark this complete or invent numbers.
    - _Requirements: 6, 23.18, 24.4, 25.2_

- [x] 48. Loading overlay (Requirement 26)
  - [x] 48.1 Update the spec first: Requirement 26, amend 24.11 and 25.11, Properties 39 and 40, design section.
  - [x] 48.2 Playback_Core: `loading-progress.ts`, `Simulation_Clock.setHeld`, Properties 39 and 40 (`loading-progress.property-39.test.ts`), clock hold tests.
    - _Requirements: 26.1, 26.4 to 26.6, 26.10_
  - [x] 48.3 Real byte progress: chunk loader stream counter, `LoadScene` progress, `model-bytes.ts`, layer states.
    - _Requirements: 26.4, 26.5_
  - [x] 48.4 `LoadingOverlay`, `PlaybackLoadingGate`, `loading-catalog.ts`, wiring in `PlaybackView3D`; remove `ModelsLoadingNote`.
    - _Requirements: 26.1 to 26.3, 26.7 to 26.12_
  - [x] 48.5 Example tests (`loading/*.test.ts(x)`, chunk loader and model library progress).
  - [x] 48.6 Browser tests (`integration/loading-overlay.browser.test.tsx`, axe in both locales) and opt-in screenshot `c-loading-dialog.png` in `app-shots.browser.test.tsx`.
  - [ ] 48.7 Requests to `web-shell-agent` (X-23): catalog keys of `loading-catalog.ts` and the three pending X-20 values; (the failure line already uses the replay Snackbar of `ui/Snackbar.tsx`). `infra-agent` (optional): S3 CORS `ExposeHeaders: Content-Length` so the replay-data total is known cross-origin.

- [x] 49. Select a vehicle, the Vehicle_Card and the SimCity-style follow (Requirement 27)
  - [x] 49.1 Update the spec first: Requirement 27, amend 22.2 and 22.7, glossary terms, Properties 41 to 48, design section.
  - [x] 49.2 Playback_Core: `vehicle-selection.ts` (eligibility, selection reducer, card state, speed display, text throttle), `nearest-edge.ts`, `card-anchor.ts`, `selection-ring.ts`, `followEntryZoom` and the follow entry constants; Properties 41 to 48 (`vehicle-selection.property-41.test.ts`, `vehicle-selection.property-42.test.ts`, `nearest-edge.property-43.test.ts`, `card-anchor.property-44.test.ts`, `card-anchor.property-45.test.ts`, `selection-ring.property-46.test.ts`, `follow-entry.property-47.test.ts`, `vehicle-selection.property-48.test.ts`) and the public API list.
    - _Requirements: 27.1, 27.5 to 27.8, 27.10, 27.12, 27.13_
  - [x] 49.3 Camera_Controller: `selectVehicle`, `clearSelection`, `focusSelected`, `selection`, `selectedInfo`, `selectedPosition`, presence and `vehicleBack` notice, switch of target with the glide, eligibility in `startFollow` and `startFollowNearest`, follow entry zoom, resume from the selection; `vehicle-pick.ts` picks in every mode; Escape on the canvas clears the selection. Tests: `camera-controller.test.ts`, `pointer-and-pick.test.ts`.
    - _Requirements: 27.1 to 27.5, 27.9, 27.12, 27.13_
  - [x] 49.4 Vehicle_Layer: Selection_Ring and inner disc in the same update as the instance, pulse on wall time and off under Reduced_Motion, disposal in `onRemove`; `SceneLayers` pushes the selection from the controller.
    - _Requirements: 27.6_
  - [x] 49.5 `VehicleCard`, `SelectionCard` (road branch kept), `card-anchor-host.ts`, `use-input-modality.ts`, `selection-notices.ts`, overlay catalog keys `ui.vehicle.*` and `ui.snack.*` in both locales, wiring and one-source snackbars in `PlaybackView3D`. Tests: `VehicleCard.test.tsx`, `selection-notices.test.ts`, `replay-overlays.test.tsx`, `PlaybackCamera.test.tsx`, `overlay-catalog.test.ts`.
    - _Requirements: 27.2 to 27.4, 27.7 to 27.11, 27.13, 27.14_
  - [x] 49.6 Browser test `layers/vehicle-layer.selection.browser.test.ts` (ring placement, pulse, Reduced_Motion, disposal). **Written, not run**: no browser in the authoring session; run it with `pnpm --filter @simtj/web test:browser`.
  - [ ] 49.7 Human checks, not automated: the comfort check of the follow entry constants (zoom 17.5, threshold 16.5), the visual check of the ring and card on the benchmark machine, and the fps cost of the ring (record in `PERFORMANCE.md`; no number is claimed here).
- [x] 50. Subtle traffic-level congestion overlay (Requirement 28, amends Requirement 5)
  - [x] 50.1 Update the spec first: Requirement 28, amend 5.1, 5.2, 5.4 and 5.7, A-18, the design "Congestion levels" section, Property 7 (in place) and Property 49, PB-10.
  - [x] 50.2 Playback_Core: `congestion-ramp.ts` becomes four discrete levels (`levelForValue`, `colorForValue`, `opacityForValue`, `relativeLuminance`, `DEFAULT_CONGESTION_RAMP` with breakpoints 0, 2, 10, 25); `arbColorRamp` generates levels; Property 7 updated in place (`congestion-ramp.property-7.test.ts`); Property 49 in `congestion-levels.property-49.test.ts`.
    - _Requirements: 5.1, 5.4, 5.7, 28.1, 28.3, 28.5_
  - [x] 50.3 Layers and controls: thin zoom-width, semi-transparent, low-blur paint with `color` and `opacity` from the GeoJSON, `chooseCongestionAnchor` (below markings), `moveLayer` in `mountScene`, `CongestionSwitch`, `CongestionLegend` with level rows, `ui.congestion.*` catalog keys in en-US and es-MX.
    - _Requirements: 5.2, 5.5, 28.2, 28.4, 28.6, 28.7, 28.8_
  - [x] 50.4 Tests: `layers.test.tsx` (paint, order, legend rows, switch), `scene-layers.test.ts` (overlay moved under markings), `replay-overlays.test.tsx` and `congestion.browser.test.tsx` updated to the switch and the levels. **The browser test was updated but not run** (no browser in this session).
  - [ ] 50.5 Human check, not automated: the look of the overlay over the roads, the lane markings and the 3D buildings at zoom 13 to 18 (width, opacity, color on the real basemap), the tint of the colors under a color-vision-deficiency simulator, and whether 2 %, 10 % and 25 % read well on a second measured run (A-18).

- [x] 51. Vehicle data status, map cards, card insets and hover (Requirement 29, amends Requirement 27.10)
  - [x] 51.1 Update the spec first: Requirement 29, the design bullets and Properties 50 to 52, Property 44 amended for insets.
    - _Requirements: 29.1 to 29.5_
  - [x] 51.2 Playback_Core: `vehicle-data-status.ts` (`vehicleDataStatus`, `windowCoversTime`), `vehicle-hover.ts` (`hoverHitFor`, `cursorFor`, `effectiveHoverId`, `brightenRgb`, hover constants), `anchorCard` `insets`; property tests 50, 51, 52 and the amended 44; `index.test.ts` export list.
    - _Requirements: 27.10, 29.1, 29.3, 29.4, 29.5_
  - [x] 51.3 Loading pill: `ui/VehicleDataIndicator.tsx`, `use-delayed-flag.ts`, `PlaybackLoadingGate` `onVisibleChange`, `StatusChips` children, catalog `ui.vehicles.*` (en-US and es-MX), `loadingOverlayVisible` in the view.
    - _Requirements: 29.1_
  - [x] 51.4 `MAP_CARD` and the reduced-transparency fallback; applied to the Vehicle_Card, selection card, focus card and ambient-people label card; contrast test.
    - _Requirements: 29.2_
  - [x] 51.5 Card insets: `data-card-avoid` and `data-card-frame` markers, `measureInsets`, `CardAnchorHost.insets`, `VehicleCard` passes them to `anchorCard`.
    - _Requirements: 27.10, 29.3_
  - [x] 51.6 Hover: `camera/vehicle-hover.ts`, `mountCamera` `hover` option, `SceneLayers` wiring, `VehicleLayer.setHover` and `hoverState`, hover ring and paint brightening.
    - _Requirements: 29.4_
  - [x] 51.7 Tests: `VehicleDataIndicator.test.tsx`, `vehicle-data-view.test.tsx`, `vehicle-hover.test.ts`, `vehicle-hover.mount.test.ts`, `classes.test.ts`, `card-anchor-host.test.ts`, the VehicleCard inset tests. `vehicle-layer.hover.browser.test.ts` is written and **not run** (no browser in the authoring session).
    - _Requirements: 29.1 to 29.5_
  - [ ] 51.8 Human check, not automated: the look of the translucent cards over light and dark basemaps, the hover brightness on dark cars, the pill placement beside the chips, and fps with hover active. An agent must not mark this complete.

- [x] 52. Road_Guard: vehicles are drawn only on roads (Requirement 30, with 3.7 and 4.14)
  - [x] 52.1 Gap guard and front-bumper anchor: `maxGapSeconds` on `DecodedTrack` (decoder, track-window), guard in `evaluate`; mesh `offsetForward` shifted by −length/2 with every silhouette on z = 0.
    - **Property 53: A vehicle is never drawn inside a gap larger than the threshold**, file `src/interpolator.property-53.test.ts`.
    - _Requirements: 3.7, 4.14_
  - [x] 52.2 `packages/playback/src/road-guard.ts`: bounded grid index in local metres over drivable edges and junction areas, `onRoad`, `computeTrackGuard`; constants documented (3.2 m per lane, shared with `congestion-flow.ts` `DEFAULT_LANE_WIDTH_METERS`, 1.5 m margin, 40 m/s, 5 m probes, junction radius [6, 40] m) (30.1 to 30.4).
  - [x] 52.3 `track-window.ts` precomputes `guards` when `roadIndex` is passed; `interpolator.ts` hides invalid frames and stretches, `interpolateAtDetailed` and `Interpolator.hiddenByRoadGuard` report the count; `scene-summary.ts` carries `hiddenByRoadGuard` (30.3, 30.5, 30.6, 30.11).
  - [x] 52.4 Property tests: Property 54 (`road-guard.property-54.test.ts`), Property 55 (`road-guard.property-55.test.ts`), Property 56 (`road-guard.property-56.test.ts`), arbitraries in `testing/road-guard-arbitraries.ts` (30.7 to 30.9).
  - [x] 52.5 Example and fixture tests: `road-guard.test.ts` (tolerance boundaries, junction, non-drivable, speed, chord, gap, RangeError, Zona Río roads fixture, measured precompute cost) and `road-guard.real-run.test.ts` (real baseline-real chunk over the real roads).
  - [x] 52.6 Feature wiring: `session/roads.ts` keeps `allowsBus` beside the existing edge attributes, `session/road-guard-index.ts`, roads loaded and required for every replay, `ChunkLoader.window(roadIndex)` with one cached window per index, `SceneLayers` draws nothing until the index exists and gives the Camera_Controller the same guarded window, failure through the replay-data path, Scene_Summary line and note, catalog keys in `en-US` and `es-MX` (30.10, 30.11, 30.12).
  - [x] 52.7 Web tests: `session/road-guard-index.test.ts` and the Road_Guard cases of `PlaybackView.test.tsx` (roads fetched for replay, visible failure, hidden count shown). The harness now serves a one-edge roads document under the fake vehicle by default (`roads: 'missing' | 'pending'` for the other paths); `scene-integration.test.tsx` 3.4 now expects the visible failure (30.10).
  - [ ] 52.8 Not done: guard the Replay 2D layer (`layers2d/Replay2DLayer.tsx`) and decide whether the vehicle data status counts guarded or unguarded vehicles; amend `3d-sumo-scene` Requirement 3 criterion 4 (A-47).
## Notes

- Property-test sub-tasks are required, never optional. No sub-task in this plan is optional.
- Each task references specific criteria for traceability; the copy checklist adds the per-criterion example and boundary tests of `testing.md`.
- Core property and example tests (wave 6) run after `src/testing/arbitraries.ts` (task 11.1) even though they sit under the module they test; the dependency graph encodes that order.
- Property 9 runs in the web suite (task 13.6) because it needs `createRoleGate` from the feature; the design's location list puts it with the core properties.
- The G4 fps record comes from the committed Local_Runner_Mode run fixture (X-08), not a deployed `dev` run as the design's benchmark section describes, because this plan deploys nothing. The benchmark run and the `es-MX` fluent-speaker review are human steps recorded in the PR, not automated.
- Requirement 5 (P1) is wired end to end (task 25): the view fetches, checksums and validates `edge-metrics.json` from the results view; see A-18 for the measured ramp. `bicycle` is P1 and needs no separate task: its mesh spec is in task 6.2.
- Replay 2D (tasks 26 to 36) amends Requirements 4.1, 4.3, 4.4, 10.1 and 10.2 and Properties 12 and 14 in place; all earlier tasks stay checked because their behavior is unchanged when Loop is off and `loop` is omitted. Tasks 33.1 to 33.3 belong to other agents and are requests, not work for `3d-agent`. Task 29 must land, with the 3D suite green, before any task that mounts a 2D layer.
- Feature tasks that import pending contracts or shell surfaces start only after the owning PR merges and this branch rebases; the core can proceed against the published shapes in parallel.

- Tasks 37 to 45 implement the amendment (Requirements 21 to 23). Task 45 is a human check; an agent must not mark it complete or invent its results. Their property tests are required like the rest. The camera never calls the Simulation_Clock and the pedestrian modules import no traffic module; both rules are lint- and test-enforced, not conventions.
- Task 47 implements ADR-014 (Requirements 24, 25). Task 47.12 is a human measurement; an agent must not mark it complete. Task 47.11 lists requests to other owners; the code works without them (A-45, A-46).
- The pedestrian default stays off until a recorded benchmark number supports changing it (A-33). Tasks 43.3 and 44 are where that number comes from; an agent must not mark the hypothesis met without it.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["2.1", "3.1", "5.1", "6.1", "7.1", "8.1", "9.1", "10.1", "10.3"] },
    { "id": 3, "tasks": ["4.1", "6.2", "9.3", "10.5"] },
    { "id": 4, "tasks": ["4.2"] },
    { "id": 5, "tasks": ["11.1"] },
    { "id": 6, "tasks": ["2.2", "2.3", "3.2", "3.3", "3.4", "4.3", "4.4", "4.5", "4.6", "4.7", "5.2", "5.3", "6.3", "6.4", "7.2", "8.2", "9.2", "9.4", "10.2", "10.4", "10.6", "10.7", "11.2"] },
    { "id": 7, "tasks": ["13.1"] },
    { "id": 8, "tasks": ["13.2", "13.3", "13.5", "14.2", "15.1", "16.1", "17.1", "19.1", "20.2"] },
    { "id": 9, "tasks": ["13.4", "13.6", "14.1", "15.2", "16.2", "16.3", "17.2", "17.3", "17.5", "18.1", "19.2"] },
    { "id": 10, "tasks": ["14.3", "14.4", "15.3", "15.4", "16.4", "17.4", "17.6", "18.2", "19.3"] },
    { "id": 11, "tasks": ["14.5", "16.5", "17.7", "18.3", "19.4", "20.1"] },
    { "id": 12, "tasks": ["20.3"] },
    { "id": 13, "tasks": ["20.4"] },
    { "id": 14, "tasks": ["20.5", "20.6", "22.1", "22.2"] },
    { "id": 15, "tasks": ["22.3", "22.4", "22.5"] },
    { "id": 16, "tasks": ["23.1", "23.2"] },
    { "id": 17, "tasks": ["26.1", "27.1", "27.6", "33.1"] },
    { "id": 18, "tasks": ["26.2", "26.3", "26.4", "26.5", "27.2", "27.3", "27.4", "27.7", "29.1", "30.1"] },
    { "id": 19, "tasks": ["27.5", "27.8", "29.2", "30.2", "30.3", "31.1", "31.4"] },
    { "id": 20, "tasks": ["28", "30.4", "30.5", "31.2", "31.3", "34.1"] },
    { "id": 21, "tasks": ["30.6", "31.5", "31.6", "32.1", "34.2", "34.3"] },
    { "id": 22, "tasks": ["32.2", "33.2"] },
    { "id": 23, "tasks": ["33.3", "35.1"] },
    { "id": 24, "tasks": ["36"] },
    { "id": 25, "tasks": ["37.1"] },
    { "id": 26, "tasks": ["37.2", "37.3", "38.1", "39.1", "39.2", "39.3"] },
    { "id": 27, "tasks": ["39.4", "39.7"] },
    { "id": 28, "tasks": ["37.4", "37.5", "37.6", "37.7", "38.2", "38.3", "39.5", "39.6"] },
    { "id": 29, "tasks": ["41.1", "41.2", "42.1"] },
    { "id": 30, "tasks": ["41.3", "41.5", "42.2", "42.4", "42.6"] },
    { "id": 31, "tasks": ["41.4", "41.6", "41.7", "41.8", "42.3"] },
    { "id": 32, "tasks": ["41.9", "42.5", "43.1", "43.2", "43.3"] },
    { "id": 33, "tasks": ["43.4"] },
    { "id": 34, "tasks": ["46.1"] },
    { "id": 35, "tasks": ["46.2", "46.4"] },
    { "id": 36, "tasks": ["46.3", "46.5", "46.6"] },
    { "id": 37, "tasks": ["46.7", "46.8"] },
    { "id": 38, "tasks": ["46.9"] },
    { "id": 39, "tasks": ["47.1"] },
    { "id": 40, "tasks": ["47.2", "47.11"] },
    { "id": 41, "tasks": ["47.3"] },
    { "id": 42, "tasks": ["47.4", "47.5", "47.6"] },
    { "id": 43, "tasks": ["47.7", "47.8"] },
    { "id": 44, "tasks": ["47.9", "47.10"] },
    { "id": 45, "tasks": ["47.12"] },
    { "id": 46, "tasks": ["48.1"] },
    { "id": 47, "tasks": ["48.2", "48.3"] },
    { "id": 48, "tasks": ["48.4", "48.5", "48.6", "48.7"] },
    { "id": 49, "tasks": ["49.1"] },
    { "id": 50, "tasks": ["49.2"] },
    { "id": 51, "tasks": ["49.3", "49.4"] },
    { "id": 52, "tasks": ["49.5", "49.6", "49.7"] },
    { "id": 53, "tasks": ["50.1", "50.2", "50.3", "50.4", "50.5"] },
    { "id": 54, "tasks": ["51.1"] },
    { "id": 55, "tasks": ["51.2"] },
    { "id": 56, "tasks": ["51.3", "51.4", "51.5", "51.6"] },
    { "id": 57, "tasks": ["51.7", "51.8"] },
    { "id": 58, "tasks": ["52.1", "52.2"] },
    { "id": 59, "tasks": ["52.3", "52.4", "52.5"] },
    { "id": 60, "tasks": ["52.6", "52.7", "52.8"] }
  ]
}
```
