# Requirements Document

## Introduction

`3d-playback` replays the stored result of a finished run in 3D over real Tijuana street geometry. It renders building extrusions from the licensed vector tiles, draws vehicles with a Three.js custom layer aligned to the MapLibre scene, and drives every vehicle from one deterministic simulation clock. It loads trajectory chunks from S3 through presigned URLs, keeps the `LIVE` and `REPLAY` labels truthful, and records measured performance instead of assumed targets.

- **Owner:** `3d-agent` (development agent).
- **Owned paths (per `structure.md`):** `apps/web/src/features/playback/**`, `packages/playback/**`.
- **Consumes read-only:** `packages/contracts` (`ResultManifest`, `RunMetrics`, `TrajectoryChunk`, `TelemetrySample`, `Run`, `ErrorEnvelope`, `VehicleClass`, `VTYPE_DEFAULTS`, the transit bus vType length constant, `MAX_FRAMES_PER_TRAJECTORY_CHUNK`, `DEFAULT_TRAJECTORY_SAMPLE_SECONDS`, `MAX_TELEMETRY_VEHICLES`, the Authorizer and Permission_Matrix); `apps/web/src/shared/` (Map_Provider, App_Event_Bus, Api_Client, Client_Logger, Live_Region, Label_Bar slot, Message_Catalog, the Session_Role, the Realtime_Host, Runtime_Config `tileStyleUrl`, `fallbackMode` and the optional `terrainSourceUrl`); the Run_Api endpoints `GET /runs/{runId}` and `GET /runs/{runId}/results` from `simulation-lifecycle`; the App_Event_Bus events `realtime.replayReady` and `realtime.telemetrySample` from `realtime-mqtt`, emitted by the Realtime_Controller that the Realtime_Host starts.
- **Depends on:** `simulation-lifecycle` (WGS84 trajectory chunks, verified result manifest, results endpoint) and `web-shell-auth` (Map_Provider, App_Event_Bus, Label_Bar, Live_Region), and transitively `data-contracts` and `infrastructure-security`.
- **AI-DLC wave:** Wave 4 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G4:** real trajectories replayed with the LIVE/REPLAY label and measured fps.
- **Merge rule:** this spec changes no shared file. A change to `TrajectoryChunk`, a Contract_Constant or a new per-edge metrics contract is requested from `contracts-agent` and merges in `packages/contracts` before dependent playback code.

**Out of scope:**

- Producing trajectories, running SUMO, projecting SUMO x/y to WGS84 and presigning URLs. These belong to `simulation-lifecycle`.
- The MQTT client, topic subscription, the Realtime_Controller and run progress display. These belong to `realtime-mqtt`. Starting and stopping the Realtime_Controller belongs to the `web-shell-auth` Realtime_Host.
- Comparing runs, comparability checks and metric deltas. These belong to `scenario-comparison`.
- Map setup, tile style loading, Label_Bar and Live_Region components, sign-in. These belong to `web-shell-auth`.
- 2D editing and the selection model in the editor. These belong to `2d-editor`.
- Contract shapes, the Permission_Matrix and the Authorizer. These belong to `data-contracts`.
- Server-side enforcement of `run.replay` on `GET /runs/{runId}` and `GET /runs/{runId}/results`, and its per-role server tests. These belong to `simulation-lifecycle`.
- Server-side enforcement of `run.viewLive` on the MQTT connection, and its per-role tests. This belongs to `realtime-mqtt` (Iot_Authorizer).
- Slope-aware simulation: elevation in the SUMO network, a slope-aware car-following model and `z` in `TrajectoryChunk`. Terrain in this spec is visual only (D-13, Assumptions A-12).
- Resolving the role into `cognito:groups`. This belongs to `geospatial-persistence` (Pre_Token_Trigger); exposing it in the web app belongs to `web-shell-auth`.

## Glossary

- **Playback_Module**: The `playback` Feature_Module in `apps/web/src/features/playback/`.
- **Playback_Core**: The pure TypeScript package `packages/playback`, with no DOM, WebGL, network or timer dependency, holding the Chunk_Decoder, Simulation_Clock and Interpolator.
- **Chunk_Decoder**: The Playback_Core function that validates one decompressed trajectory chunk against the `TrajectoryChunk` contract and returns typed vehicle tracks.
- **Simulation_Clock**: The Playback_Core state machine that holds simulation time, play state and speed, and advances only through explicit calls with a wall-time delta.
- **Interpolator**: The Playback_Core pure function that returns vehicle positions and headings at a given simulation time from decoded frames.
- **Chunk_Loader**: The Playback_Module component that fetches, decompresses and caches trajectory chunks through presigned URLs.
- **Chunk_Cache**: The Chunk_Loader in-memory store of decoded chunks.
- **Vehicle_Layer**: The Three.js MapLibre custom layer that draws vehicles as instanced meshes.
- **Vehicle_Class**, **VType_Defaults_Table**: As defined in `.kiro/specs/synthetic-demand/requirements.md` (D-14).
- **Rendered_Vehicle_Type**: One trajectory `vehicleType` value the Vehicle_Layer draws with its own mesh: a Vehicle_Class (`passenger`, `taxi`, `motorcycle`, `delivery`, `truck`, `trailer`, `coach`, and `bicycle` P1) or `bus` for transit vehicles.
- **Generic_Mesh**: The Vehicle_Layer fallback mesh for a `vehicleType` that is not a Rendered_Vehicle_Type.
- **Vehicle_Grouper**: The Playback_Core pure function that groups visible vehicles by Rendered_Vehicle_Type, with unknown `vehicleType` values grouped under the Generic_Mesh, and returns per-group instance lists and counts.
- **Building_Layer**: The MapLibre `fill-extrusion` layer built from building footprints in the licensed vector tiles.
- **Congestion_Layer**: The MapLibre line layer that colors edges from per-edge metrics in the run results.
- **Telemetry_Layer**: The MapLibre circle layer that draws `LIVE` telemetry samples as dots.
- **Terrain_Layer**: The MapLibre terrain built from a `raster-dem` source loaded from Runtime_Config `terrainSourceUrl` (MapTiler terrain RGB tiles), set through the style `terrain` property or `map.setTerrain({ source, exaggeration })`. It is a visual layer only (D-13).
- **Terrain_Toggle**: The Playback_Module control that turns the Terrain_Layer on and off.
- **Terrain_Note**: The Playback_Module text that discloses that the terrain is visual context and that the simulation does not model slopes.
- **TERRAIN_EXAGGERATION**: The Playback_Core module constant `1.0` owned by this spec, used as the Terrain_Layer exaggeration and as the multiplier in Height_Placement.
- **Elevation_Sampler**: A function passed into Height_Placement that returns the terrain elevation in meters above sea level, without exaggeration, at a `[longitude, latitude]` position, or no value when no terrain data is loaded at that position.
- **Height_Placement**: The Playback_Core pure function that takes an Elevation_Sampler, an exaggeration, a terrain on/off flag and a list of vehicle positions, and returns one base height in meters per position.
- **Playback_Controls**: The Playback_Module control bar for play, pause, seek, speed and step.
- **Scene_Summary**: The Playback_Module text panel that describes the current scene for non-visual users.
- **Map_Provider**: The shared MapLibre GL JS map setup in `apps/web/src/shared/map/` owned by `web-shell-auth`.
- **App_Event_Bus**: The typed state and event channel in `apps/web/src/shared/` owned by `web-shell-auth`.
- **Realtime_Host**: As defined in `web-shell-auth`: the shared app service that loads and starts the `realtime-mqtt` Realtime_Controller whenever the active route has a `runId` and the Session_Role holds `run.viewLive`.
- **Realtime_Controller**: As defined in `realtime-mqtt`: the headless live-connection service that emits `realtime.telemetrySample` and `realtime.replayReady` on the App_Event_Bus.
- **Playback_Route**: The route `/projects/:projectId/playback`, whose optional query parameter `runId` names the run to open.
- **Label_Bar**: The persistent truthfulness label region; the Playback_Module sets the `LIVE` or `REPLAY` value through its App_Event_Bus slot.
- **Live_Region**: The single ARIA live region in the Layout_Shell owned by `web-shell-auth`.
- **Run_Api**: The `simulation-lifecycle` handlers behind `GET /runs/{runId}` and `GET /runs/{runId}/results`.
- **Results_Response**: The `GET /runs/{runId}/results` response: the verified result manifest plus presigned S3 `GET` URLs for `metricsKey` and every `trajectoryKeys` entry, each expiring after 900 seconds.
- **Replayable_Run**: A run whose `Run.status` is `SUCCEEDED` with a `resultManifestS3Key` and whose Results_Response passes the `ResultManifest` contract.
- **Benchmark_Machine**: The desktop reference defined in `apps/web/src/features/playback/PERFORMANCE.md`: CPU, GPU, RAM, OS, browser and version, viewport 1,920 × 1,080 CSS pixels at device pixel ratio 1.
- **Shared_View_State**: The App_Event_Bus state `map.view` with `center` `[longitude, latitude]`, `zoom`, `bearing`, `pitch`, plus `scenarioVersionId`, `runId` and `selectedFeature` (`{ kind: "edge" | "junction", id }`).
- **Role**, **Permission**, **Permission_Matrix**, **Authorizer**: As defined in `.kiro/specs/data-contracts/requirements.md`. The Authorizer is `authorize({ role, permission, isProjectMember, isRunCreator })`; the four Roles are Admin, Scenario Admin, Scenario Runner and 3D Player (D-06, `docs/ACCESS_CONTROL.md`).
- **Session_Role**: The single Role the `web-shell-auth` Auth_Module reads from the validated token claim `cognito:groups`, as set by the Pre_Token_Trigger.
- **Role_Gate**: The Playback_Module function that returns whether the Session_Role holds a Permission in the active project, by calling the Authorizer with `isProjectMember` set to `true` for a project the Web_Shell has loaded.
- **Message_Catalog**: As defined in `.kiro/specs/web-shell-auth/requirements.md`; this spec's strings live in the `playback` namespace in `es-MX` and `en-US`, and every quoted UI string here is the `en-US` value.
- **Banned_Wording_List**: As defined in `scenario-comparison`: the constant list of causal and predictive phrases forbidden in user-visible copy.
- **run**, **result manifest**, **scenario version**, **network revision**, **edge**, **junction**: As defined in `.kiro/steering/glossary.md`. UI copy says "road segment" and "intersection".

## Requirements

### Requirement 1: Shared viewport between 2D and 3D (REQ-3D-PLAYBACK-01, P0)

**User Story:** As a planner, I want switching from 2D to 3D to keep my place and selection, so that I see the same intersection in both views.

#### Acceptance Criteria

1. WHEN the user switches from 2D to 3D, THE Playback_Module SHALL read Shared_View_State from the App_Event_Bus and set the map center, zoom and bearing to those values within 1e-7 degrees for center and 0.1 degrees for bearing.
2. WHEN the user switches from 2D to 3D and Shared_View_State `pitch` is below 45 degrees, THE Playback_Module SHALL set pitch to 60 degrees and keep the center unchanged.
3. IF the Map_Provider clamps the bearing or zoom to a different value, THEN THE Playback_Module SHALL use the clamped value and write it back to Shared_View_State.
4. WHEN the user switches from 2D to 3D, THE Playback_Module SHALL keep `scenarioVersionId`, `runId` and `selectedFeature` from Shared_View_State and highlight the selected edge or junction in the 3D scene.
5. WHEN the user switches from 3D to 2D, THE Playback_Module SHALL write the current center, zoom, bearing, pitch and `selectedFeature` to Shared_View_State before unmounting its layers.
6. THE Playback_Module SHALL exchange view and selection state only through the App_Event_Bus, with no import from `apps/web/src/features/editor/`, enforced by an ESLint `no-restricted-imports` rule that fails `pnpm lint`.
7. IF Shared_View_State names a `selectedFeature` whose `id` is absent from the run's network revision, THEN THE Playback_Module SHALL clear the highlight and announce "The selected road segment is not in this run's network." in the Live_Region.

### Requirement 2: Buildings and vehicles (REQ-3D-PLAYBACK-02, P0)

**User Story:** As a planner, I want buildings and moving vehicles in 3D, so that I can read the street context of the result.

#### Acceptance Criteria

1. WHEN the active tile style contains a source layer with building footprints, THE Building_Layer SHALL render those footprints as `fill-extrusion` with height from the tile `render_height` (or equivalent named in the style) and base from `render_min_height`.
2. THE Building_Layer SHALL read building geometry only from the licensed tile source configured by Runtime_Config `tileStyleUrl`, with no building data committed to git, written to S3 or stored in IndexedDB, Cache Storage or localStorage.
3. IF the active tile style has no building footprint source layer, THEN THE Playback_Module SHALL render the scene without buildings and show the text "Building footprints are not available for this map style."
4. THE Vehicle_Layer SHALL draw all visible vehicles of one `vehicleType` with one Three.js `InstancedMesh`, so that draw calls grow with the number of vehicle types and not with the number of vehicles.
5. THE Vehicle_Layer SHALL render in the same WebGL context as the Map_Provider map through the MapLibre `CustomLayerInterface`.
6. THE Playback_Module SHALL keep the tile attribution from Runtime_Config `tileAttribution` and the OSM attribution visible in the 3D view.
7. WHEN a Replayable_Run is loaded, THE Vehicle_Layer SHALL create one `InstancedMesh` for each Rendered_Vehicle_Type present in the run's decoded chunks, and none for a Rendered_Vehicle_Type absent from the run.
8. THE Vehicle_Layer SHALL size each Vehicle_Class mesh with the VType_Defaults_Table `length` of that class, and the `bus` mesh with the contract transit bus length constant, in metres scaled by `meterInMercatorCoordinateUnits()` (Assumptions A-16).
9. THE Vehicle_Layer SHALL give each Rendered_Vehicle_Type a mesh geometry that differs from every other Rendered_Vehicle_Type in silhouette or dimensions, so that classes are distinguishable without colour, verified by a unit test over every pair of meshes.
10. IF a decoded vehicle `vehicleType` is not a Rendered_Vehicle_Type, THEN THE Vehicle_Layer SHALL draw that vehicle with the Generic_Mesh, and THE Playback_Module SHALL log category `PLAYBACK_UNKNOWN_VEHICLE_TYPE` with `runId` and the count of affected vehicles, once per run.
11. FOR ALL lists of visible vehicles with generated `vehicleType` values, THE Vehicle_Grouper SHALL return one group per distinct Rendered_Vehicle_Type plus at most one Generic_Mesh group, with group counts that sum to the number of visible vehicles (property test).

### Requirement 3: Trajectory alignment (REQ-3D-PLAYBACK-03, P0)

**User Story:** As a planner, I want vehicles to sit on the streets they drove, so that I can trust what the replay shows.

#### Acceptance Criteria

1. THE Playback_Module SHALL use trajectory frame positions as WGS84 `[longitude, latitude]` from the `TrajectoryChunk` and SHALL contain no SUMO x/y conversion or projection code.
2. THE Vehicle_Layer SHALL convert each vehicle position to MapLibre `MercatorCoordinate.fromLngLat` and scale meshes with `meterInMercatorCoordinateUnits()` at that position.
3. THE Vehicle_Layer SHALL set each vehicle's rotation from the frame `headingDeg`, measured clockwise from north, and SHALL not derive heading from consecutive positions.
4. FOR ALL longitude and latitude pairs inside the network revision `bboxWgs84`, converting to mercator coordinates in the Vehicle_Layer and back with `MercatorCoordinate.toLngLat` SHALL return a point within 1e-9 degrees of the input (property test).
5. WHEN the Zona Río fixture run is replayed at the first frame of each vehicle, every rendered vehicle position SHALL fall within 2.0 m of the centerline of the edge the vehicle occupies in the SUMO output, checked against fixture lane geometry (integration test).
6. IF a frame `headingDeg` is outside [0, 360), THEN THE Chunk_Decoder SHALL normalize it to [0, 360) by modulo 360.

### Requirement 4: Deterministic simulation clock and playback controls (REQ-3D-PLAYBACK-04, P0)

**User Story:** As a planner, I want play, pause, seek, speed and step to move every vehicle on one clock, so that what I see at a time is the same every time.

#### Acceptance Criteria

1. THE Simulation_Clock SHALL expose `play()`, `pause()`, `seek(simTimeSeconds)`, `setSpeed(multiplier)`, `step(direction)` and `advance(wallDeltaSeconds)`, and SHALL read no system time itself.
2. THE Simulation_Clock SHALL accept speed multipliers 0.25, 0.5, 1, 2, 4, 8 and 16, and IF another value is given, THEN THE Simulation_Clock SHALL reject the call with error code `PLAYBACK_INVALID_SPEED` and keep the current speed.
3. WHILE playing, WHEN `advance(d)` is called, THE Simulation_Clock SHALL increase simulation time by `d` × speed, clamped to [`0`, run `durationSeconds`].
4. WHEN simulation time reaches run `durationSeconds` while playing, THE Simulation_Clock SHALL pause at `durationSeconds`.
5. WHEN `step(+1)` or `step(-1)` is called, THE Simulation_Clock SHALL pause and move simulation time to the next or previous multiple of `sampleIntervalSeconds`, clamped to [`0`, `durationSeconds`].
6. WHEN `seek(t)` is called with `t` outside [`0`, `durationSeconds`], THE Simulation_Clock SHALL clamp `t` to that range.
7. THE Interpolator SHALL compute a vehicle position at time `t` by linear interpolation between the two frames that bracket `t`, and SHALL compute heading by shortest-arc interpolation between the two frame `headingDeg` values.
8. WHILE `t` is before a vehicle's first frame or after its last frame, THE Interpolator SHALL omit that vehicle from the result.
9. FOR ALL decoded trajectories and all sequences of `seek`, `setSpeed`, `play`, `pause` and `advance` calls that end at simulation time `t`, THE Interpolator SHALL return positions equal to those returned by a single `seek(t)` from a fresh clock (property test).
10. FOR ALL decoded trajectories and all `t` between two bracketing frames, THE Interpolator SHALL return a longitude and latitude each within the closed range of the two frame values (property test).
11. FOR ALL decoded trajectories, seek times `s` and wall-delta sequences, seeking to `s` then playing until simulation time `t` SHALL yield the same positions as playing from 0 until `t` (property test).
12. FOR ALL frame times of a vehicle, THE Interpolator SHALL return exactly that frame's position and heading at that time (property test).
13. THE Playback_Module SHALL drive the Simulation_Clock from `requestAnimationFrame` wall-time deltas capped at 0.25 seconds per frame, so that the rendered simulation time does not depend on the frame rate.

### Requirement 5: Edge congestion layer (REQ-3D-PLAYBACK-05, P1)

**User Story:** As a planner, I want road segments colored by measured simulated conditions, so that I can see where the run was congested.

#### Acceptance Criteria

1. WHERE the Results_Response provides per-edge metrics validated against a `packages/contracts` contract, THE Congestion_Layer SHALL color each edge from the named metric value through a fixed, documented color ramp with stated breakpoints (Assumptions A-01).
2. WHILE the Congestion_Layer is visible, THE Playback_Module SHALL show a legend naming the metric, its unit from the contract constant unit map, and each ramp breakpoint.
3. WHILE the Congestion_Layer is visible, THE Playback_Module SHALL show the text "Simulated conditions over synthetic demand, not observed traffic." next to the legend.
4. IF an edge has no per-edge metric value, THEN THE Congestion_Layer SHALL draw that edge in a neutral gray labeled "No data" in the legend and SHALL not interpolate a value.
5. IF the Results_Response contains no per-edge metrics, THEN THE Playback_Module SHALL disable the Congestion_Layer toggle with the text "Per-road-segment metrics are not available for this run."
6. THE Congestion_Layer SHALL derive colors from no value other than the per-edge metrics in the Results_Response.
7. FOR ALL metric values and ramp definitions, THE color mapping function in Playback_Core SHALL be monotonic in the ramp order and SHALL map each breakpoint value to its stated color (property test).

### Requirement 6: Measured performance (REQ-3D-PLAYBACK-06, P0)

**User Story:** As a project owner, I want measured frame rate, memory and load time at 100 and 300 vehicles, so that performance claims come from numbers.

#### Acceptance Criteria

1. THE Playback_Module SHALL include a benchmark script under `apps/web/src/features/playback/` that replays a fixed trajectory fixture for 60 seconds of wall time at 100 and at 300 visible vehicles at speed 1.
2. THE benchmark script SHALL record fps p50 and p5 from per-frame times, JS heap used (`performance.memory.usedJSHeapSize` where the browser exposes it, else marked "not available"), and the time from presigned URL request to first decoded chunk.
3. THE Playback_Module SHALL record the Benchmark_Machine definition, the commit SHA, the date and each measured number in `apps/web/src/features/playback/PERFORMANCE.md`.
4. THE `PERFORMANCE.md` file SHALL state targets as hypotheses (starting values: fps p50 ≥ 30 and p5 ≥ 20 at 300 vehicles, first chunk ≤ 3 s) and SHALL mark each as met or not met from the recorded number.
5. IF the measured fps over the last 5 seconds of wall time is below 20, THEN THE Vehicle_Layer SHALL lower the visible vehicle count to the measured sustainable count or switch to a lower-detail mesh, and THE Playback_Module SHALL show "Showing {n} of {m} vehicles to keep playback smooth."
6. WHILE the reduced vehicle count is active, THE Scene_Summary SHALL report both the shown and total vehicle counts.

### Requirement 7: LIVE and REPLAY labels (REQ-3D-PLAYBACK-07, P0)

**User Story:** As a planner, I want to know at a glance whether I see live samples or stored replay, so that I never confuse partial progress with the verified result.

#### Acceptance Criteria

1. WHILE the Playback_Module renders vehicles from stored trajectory chunks, THE Playback_Module SHALL set the Label_Bar slot to `REPLAY` with the text "Replay of stored simulation results".
2. WHERE the Role_Gate grants `run.viewLive`, WHILE the 3D view is open and a `realtime.telemetrySample` event for the active `runId` was received within the last 10 seconds, THE Playback_Module SHALL set the Label_Bar slot to `LIVE` with the text "Live sampled progress, not the final result".
3. WHERE the Role_Gate grants `run.viewLive`, WHEN a `realtime.telemetrySample` event is received, THE Telemetry_Layer SHALL draw each sampled vehicle as a circle dot with a style distinct from Vehicle_Layer meshes in shape and color, and SHALL draw no Three.js vehicle mesh for telemetry.
4. THE Playback_Module SHALL show telemetry dots and replay vehicles in separate modes, with no frame that shows both for the same `runId`.
5. WHERE the Role_Gate grants `run.viewLive`, WHEN a `realtime.replayReady` event for the active `runId` is received, THE Playback_Module SHALL remove the Telemetry_Layer dots and offer "Open replay" to load the Replayable_Run.
6. THE Playback_Module SHALL keep the `SIMULATED`, `SYNTHETIC DEMAND` and, WHERE Runtime_Config `fallbackMode` equals `precomputed`, `PRECOMPUTED` labels in the Label_Bar unchanged while the 3D view is open.
7. WHILE the 3D view is open, THE Label_Bar slot SHALL hold exactly one of `LIVE` or `REPLAY`, or the text "No run loaded" when neither applies.

### Requirement 8: Trajectory loading with bounded memory (REQ-3D-PLAYBACK-08, P0)

**User Story:** As a planner, I want long runs to load in pieces, so that replay starts fast and the browser does not run out of memory.

#### Acceptance Criteria

1. WHEN a Replayable_Run is opened, THE Chunk_Loader SHALL call `GET /runs/{runId}/results` through the Api_Client with an `X-Correlation-Id` header and validate the response result manifest against the `ResultManifest` contract.
2. THE Chunk_Loader SHALL fetch only chunks whose time range covers the current simulation time or the next 60 seconds of simulation time, plus the chunk under a seek target.
3. THE Chunk_Cache SHALL hold at most 4 decoded chunks and SHALL evict the chunk farthest in simulation time from the current time first.
4. WHEN a chunk is fetched, THE Chunk_Loader SHALL compute its SHA-256 over the compressed bytes and compare it with the manifest `artifactChecksums` entry before decoding.
5. IF a chunk checksum does not match, THEN THE Chunk_Loader SHALL discard the chunk, stop playback and show "Replay data failed verification." with the `correlationId`, and log category `PLAYBACK_CHECKSUM_MISMATCH`.
6. WHEN a chunk passes the checksum, THE Chunk_Decoder SHALL validate it against the `TrajectoryChunk` contract and require its `runId` to equal the active run.
7. IF a chunk fails the `TrajectoryChunk` contract or has a different `runId`, THEN THE Playback_Module SHALL stop playback and show "Replay data is invalid." with the `correlationId`, and log category `PLAYBACK_CHUNK_INVALID`.
8. IF a presigned URL request returns HTTP 403 because the URL expired, THEN THE Chunk_Loader SHALL call `GET /runs/{runId}/results` again at most once per chunk and retry the fetch with the new URL.
9. WHILE the chunk for the current simulation time is not decoded, THE Simulation_Clock SHALL stay paused and THE Playback_Module SHALL show "Loading replay data" with the chunk index.
10. FOR ALL valid `TrajectoryChunk` values, decoding with the Chunk_Decoder SHALL preserve every `vehicleId`, `vehicleType` and frame value (property test).
11. THE Playback_Module SHALL log `runId`, `correlationId`, chunk index, chunk load duration and failure category through the Client_Logger, and SHALL log no presigned URL, query string or token.
12. THE Playback_Module SHALL hold presigned URLs only in memory and SHALL write them to no URL bar, log, storage API or App_Event_Bus event.

### Requirement 9: Failed and incomplete runs (REQ-3D-PLAYBACK-09, P0)

**User Story:** As a planner, I want a failed run shown as failed, so that I never watch a replay that did not happen.

#### Acceptance Criteria

1. WHEN the user opens a run in 3D, THE Playback_Module SHALL call `GET /runs/{runId}` and load trajectories only when `Run.status` is `SUCCEEDED` with a `resultManifestS3Key`.
2. IF `Run.status` is `FAILED`, THEN THE Playback_Module SHALL show "Run failed" with the user-facing copy for `failureCategory` and the `correlationId`, and SHALL render no vehicles.
3. IF `Run.status` is `CANCELLED`, THEN THE Playback_Module SHALL show "Run cancelled" and SHALL render no vehicles.
4. WHERE the Role_Gate grants `run.viewLive`, IF `Run.status` is any non-terminal status, THEN THE Playback_Module SHALL show "Run in progress. Replay is available after the run succeeds." and SHALL render no replay vehicles.
5. IF `GET /runs/{runId}` or `GET /runs/{runId}/results` responds HTTP 409, HTTP 404 `NOT_FOUND` or HTTP 403 `FORBIDDEN`, THEN THE Playback_Module SHALL show the Error_Presenter copy for the `ErrorEnvelope` with its `correlationId` and render no vehicles.
6. IF the result manifest `labels` lack `SIMULATED` or `SYNTHETIC_DEMAND`, THEN THE Playback_Module SHALL treat the run as not replayable and show "Replay data is invalid."

### Requirement 10: Accessibility (REQ-3D-PLAYBACK-10, P0)

**User Story:** As a keyboard or screen-reader user, I want to control playback and understand the scene without seeing the canvas, so that 3D replay is usable without a mouse or sight.

#### Acceptance Criteria

1. THE Playback_Controls SHALL be native buttons and a range input with accessible names "Play", "Pause", "Step back", "Step forward", "Simulation time" and "Playback speed".
2. WHILE focus is inside the Playback_Controls or on the 3D canvas, THE Playback_Module SHALL map Space to play/pause, Left/Right Arrow to step, Shift+Left/Right Arrow to seek 30 seconds and `[`/`]` to the previous or next speed.
3. THE Playback_Controls SHALL show simulation time as text in `HH:MM:SS` of `HH:MM:SS` and the speed as text such as "2x", updated at least once per simulated second while playing.
4. WHEN play state or speed changes, THE Playback_Module SHALL announce the new state in the Live_Region, at most once per user action and never on each clock tick.
5. WHERE the browser reports `prefers-reduced-motion: reduce`, THE Playback_Module SHALL open the replay paused and SHALL use instant camera transitions in place of animated ones.
6. THE Scene_Summary SHALL state as text the visible vehicle count, the simulation time, the LIVE or REPLAY mode and, WHEN an edge is selected, that edge's name and per-edge metric values with units.
7. THE Playback_Module SHALL pass automated axe-core checks with zero serious or critical violations in a Playwright test of the 3D view.
8. THE Playback_Controls SHALL keep a visible focus indicator with a contrast ratio of at least 3:1 against adjacent colors.
9. THE Scene_Summary SHALL list the visible vehicle count per Rendered_Vehicle_Type, plus an "Other vehicle" count for the Generic_Mesh group when non-zero, with the per-class counts summing to the visible vehicle count.
10. THE Scene_Summary SHALL label each class from the Message_Catalog `playback` namespace with these `en-US` / `es-MX` values: `passenger` "Car" / "Automóvil", `taxi` "Taxi" / "Taxi", `motorcycle` "Motorcycle" / "Motocicleta", `delivery` "Delivery van" / "Camioneta de reparto", `truck` "Truck" / "Camión", `trailer` "Tractor-trailer" / "Tractocamión", `coach` "Coach" / "Autobús foráneo", `bus` "Transit bus" / "Autobús de transporte público", `bicycle` "Bicycle" / "Bicicleta", Generic_Mesh "Other vehicle" / "Otro vehículo".

### Requirement 11: WebGL unavailable (REQ-3D-PLAYBACK-11, P0)

**User Story:** As a planner on a machine without WebGL, I want an explanation and a 2D alternative, so that I am not left with a blank screen.

#### Acceptance Criteria

1. WHEN the Playback_Module mounts, THE Playback_Module SHALL test for a WebGL2 or WebGL context before creating the Vehicle_Layer.
2. IF no WebGL context is available, THEN THE Playback_Module SHALL show "3D view needs WebGL, which is not available in this browser." and an action "Open 2D view" that switches to 2D with Shared_View_State unchanged.
3. IF the WebGL context is lost during playback, THEN THE Playback_Module SHALL pause the Simulation_Clock, show "3D view stopped because the graphics context was lost.", and offer "Reload 3D view" and "Open 2D view".
4. IF the Playback_Module throws during render, THEN the Feature_Boundary SHALL contain the error, and THE Playback_Module SHALL log category `PLAYBACK_RENDER_ERROR` with `runId` and `correlationId`.

### Requirement 12: Pure core package (REQ-3D-PLAYBACK-12, P0)

**User Story:** As a developer, I want decoding, clock and interpolation in a pure package, so that they can be property-tested without a browser.

#### Acceptance Criteria

1. THE Playback_Core SHALL import only from `packages/contracts` and its own modules, enforced by an ESLint rule that fails `pnpm lint` on any import of `maplibre-gl`, `three`, `react` or a DOM global.
2. THE Playback_Core SHALL import the `TrajectoryChunk` type and schema from `packages/contracts` and SHALL redeclare no shared shape.
3. THE Playback_Core property tests SHALL run under `pnpm --filter @simtj/playback test` with fast-check at a minimum of 100 runs per property.

### Requirement 13: Role-based playback view (REQ-3D-PLAYBACK-13, P0)

**User Story:** As a member of a project with any of the four roles, I want the 3D view to show exactly what my role allows, so that a 3D Player can watch replays and nobody sees a control that the server would reject.

#### Acceptance Criteria

1. THE Playback_Module SHALL take the Role only from the Session_Role and SHALL read no Role from the URL, query string, storage API, App_Event_Bus event or API response body.
2. THE Playback_Module SHALL decide every role-dependent control and layer through the Role_Gate and SHALL contain no Role name comparison outside the Role_Gate, enforced by a unit test that searches `apps/web/src/features/playback/` for the four Role token values.
3. WHEN a member with any of the four Roles opens a Replayable_Run, THE Playback_Module SHALL load and render the replay as defined in Requirements 4 and 8, because every Role holds `run.replay`.
4. WHERE the Role_Gate denies `run.viewLive`, THE Playback_Module SHALL mount no Telemetry_Layer, SHALL ignore `realtime.telemetrySample` and `realtime.replayReady` events, and SHALL set the Label_Bar slot only to `REPLAY` or "No run loaded".
5. WHERE the Role_Gate denies `run.viewLive`, IF `Run.status` is any non-terminal status, THEN THE Playback_Module SHALL show "Replay is available after the run succeeds." and SHALL render no vehicles and no telemetry dots.
6. THE Playback_Module SHALL render no control that creates, cancels or edits a run, scenario, scenario version, patch set, comparison or evaluation, for every Role.
7. WHERE the Role_Gate grants `run.create`, THE Playback_Module SHALL show a navigation link "Run simulation" to the run page of the active scenario version.
8. WHERE the Role_Gate denies `run.create`, THE Playback_Module SHALL render no "Run simulation" link.
9. WHERE the Role_Gate grants `scenarioVersion.save`, THE Playback_Module SHALL show a navigation link "Edit in 2D" to the 2D editor for the active scenario version with Shared_View_State unchanged.
10. WHERE the Role_Gate denies `scenarioVersion.save`, THE Playback_Module SHALL render no "Edit in 2D" link.
11. IF the Session_Role is absent or is not one of the four Roles, THEN THE Playback_Module SHALL render no replay, no telemetry and no navigation link, and SHALL show the Error_Presenter copy for `FORBIDDEN`.
12. IF `GET /runs/{runId}/results` responds HTTP 403 `FORBIDDEN` while the Role_Gate grants `run.replay`, THEN THE Playback_Module SHALL show the Error_Presenter copy with the `correlationId`, render no vehicles, and log category `PLAYBACK_FORBIDDEN`, because the server and not the UI is the enforcement point.
13. THE Playback_Module SHALL render every string in this requirement from the Message_Catalog `playback` namespace, with an `es-MX` value for each `en-US` key, verified by a unit test that fails on a missing key in either locale.
14. THE Playback_Module SHALL have one component test per Role (Admin, Scenario Admin, Scenario Runner, 3D Player) that opens a `SUCCEEDED` run and a `RUNNING` run with telemetry events and asserts the rendered layers, Label_Bar value, status text and navigation links for that Role.
15. FOR ALL Roles, `Run.status` values and presence or absence of telemetry events, THE set of rendered layers, Label_Bar value and navigation links SHALL equal the set derived from the Permission_Matrix grants of `run.replay`, `run.viewLive`, `run.create` and `scenarioVersion.save` (model-based property test).

### Requirement 14: Visual terrain (REQ-3D-PLAYBACK-14, P1)

**User Story:** As a user replaying a run, I want the Tijuana terrain shown in 3D, so that I can read the street layout against the real relief.

#### Acceptance Criteria

1. WHEN the 3D view opens, THE Playback_Module SHALL show the Terrain_Toggle in the off state and SHALL render the scene with no Terrain_Layer, so that terrain costs no frame time unless the user turns it on (D-13).
2. THE Terrain_Toggle SHALL be a native checkbox or a `button` with `aria-pressed`, reachable with the Tab key, operable with Space, with the accessible name "Terrain" equal to its visible label and an `es-MX` value "Relieve" in the Message_Catalog `playback` namespace.
3. WHEN the user changes the Terrain_Toggle state, THE Playback_Module SHALL announce "Terrain on" or "Terrain off" in the Live_Region, once per user action.
4. WHEN the user turns the Terrain_Toggle on, THE Playback_Module SHALL add a `raster-dem` source from Runtime_Config `terrainSourceUrl` and enable the Terrain_Layer with exaggeration `TERRAIN_EXAGGERATION`.
5. WHEN the user turns the Terrain_Toggle off, THE Playback_Module SHALL remove the Terrain_Layer and render the scene flat.
6. IF Runtime_Config has no `terrainSourceUrl`, THEN THE Playback_Module SHALL disable the Terrain_Toggle, show the text "Terrain is not available in this environment." next to the Terrain_Toggle, and continue playback with a flat scene.
7. IF the terrain TileJSON or terrain tile requests fail after the user turns the Terrain_Toggle on, THEN THE Playback_Module SHALL remove the Terrain_Layer, set the Terrain_Toggle to off, show the text "Terrain could not be loaded. Showing a flat map.", log category `PLAYBACK_TERRAIN_UNAVAILABLE` through the Client_Logger, and continue playback with a flat scene.
8. WHEN the Terrain_Toggle state changes or a terrain request fails, THE Simulation_Clock SHALL keep its simulation time, play state and speed unchanged.
9. THE Playback_Core SHALL define `TERRAIN_EXAGGERATION` as the module constant `1.0`, and THE Playback_Module SHALL use that constant as the only exaggeration value for the Terrain_Layer and for Height_Placement.
10. WHILE the Terrain_Layer is on, THE Vehicle_Layer SHALL set each rendered vehicle's base height to the Height_Placement value for that vehicle's position, within 0.01 m.
11. WHILE the Terrain_Layer is off, THE Vehicle_Layer SHALL set each rendered vehicle's base height to 0 m.
12. IF the Elevation_Sampler returns no value at a vehicle position while the Terrain_Layer is on, THEN THE Vehicle_Layer SHALL keep that vehicle's last placed base height, or 0 m when the vehicle has no placed height, and SHALL sample that position again on the next rendered frame.
13. WHEN the Zona Río fixture run is replayed with the Terrain_Layer on, every rendered vehicle base height SHALL differ from the map terrain surface height at that vehicle's position by at most 0.5 m (integration test).
14. WHILE the Terrain_Layer is on, THE Building_Layer SHALL render building extrusions on the terrain surface through MapLibre `fill-extrusion` terrain support, with no per-building height offset computed by the Playback_Module.
15. WHILE the Terrain_Layer is on, THE Playback_Module SHALL show the Terrain_Note "Terrain is shown for context only. The simulation does not model slopes." with the `es-MX` value "El relieve se muestra solo como contexto. La simulación no modela pendientes." in the Message_Catalog `playback` namespace.
16. WHILE the Terrain_Layer is on, THE Scene_Summary SHALL include the Terrain_Note text.
17. THE Playback_Module SHALL load terrain data only from MapTiler through `terrainSourceUrl` with the origin-restricted browser key (D-09), and SHALL write no terrain tile, TileJSON or elevation sample to git, S3, IndexedDB, Cache Storage, localStorage or a service worker cache.
18. WHILE the Terrain_Layer is on, THE Playback_Module SHALL keep the Runtime_Config `tileAttribution` text, the OSM attribution and the terrain source attribution from its TileJSON visible in the 3D view.
19. THE `PERFORMANCE.md` file of Requirement 6 SHALL record fps p50 and p5 at 100 and at 300 visible vehicles with the Terrain_Layer on and with the Terrain_Layer off, measured on the Benchmark_Machine with the benchmark script of Requirement 6.
20. FOR ALL vehicle position lists, Elevation_Sampler values and exaggeration values, THE Height_Placement function SHALL return, for each position with a sampled elevation, the sampled elevation × exaggeration when terrain is on and 0 when terrain is off, and SHALL return one height per input position in input order (property test).
21. THE Height_Placement function SHALL live in Playback_Core, with the Elevation_Sampler passed in as an argument and no import of `maplibre-gl`, `three`, `react` or a DOM global, as required by Requirement 12.
22. THE Playback_Module SHALL render every quoted string in this requirement from the Message_Catalog `playback` namespace, with an `es-MX` value for each `en-US` key, and the `es-MX` Terrain_Note SHALL contain no phrase from the Banned_Wording_List.

### Requirement 15: LIVE telemetry on the playback route (REQ-3D-PLAYBACK-15, P0)

**User Story:** As a project member whose role can watch live progress, I want the 3D view to show live sampled vehicles while a run is in progress, so that I can follow the run in 3D and switch to replay when it finishes (G3).

#### Acceptance Criteria

1. WHEN the Playback_Route opens with a `runId` query parameter, THE Playback_Module SHALL set the Shared_View_State `runId` to that value and open that run as defined in Requirement 9, criterion 1.
2. WHEN the Playback_Route opens with no `runId` query parameter and no Shared_View_State `runId`, THE Playback_Module SHALL set the Label_Bar slot to "No run loaded" and render no vehicles and no telemetry dots.
3. THE Playback_Module SHALL receive live telemetry only through the App_Event_Bus events `realtime.telemetrySample` and `realtime.replayReady` emitted by the Realtime_Controller that the Realtime_Host starts.
4. THE Playback_Module SHALL open no MQTT or WebSocket connection, SHALL start or stop no Realtime_Controller, and SHALL import nothing from `apps/web/src/features/realtime/`, enforced by the ESLint `no-restricted-imports` rule of `web-shell-auth`.
5. WHERE the Role_Gate grants `run.viewLive`, WHILE the Playback_Route shows a run whose `Run.status` is non-terminal, THE Playback_Module SHALL apply Requirement 7, criteria 2 and 3 to every `realtime.telemetrySample` event whose `runId` equals the Shared_View_State `runId`.
6. IF a `realtime.telemetrySample` or `realtime.replayReady` event carries a `runId` different from the Shared_View_State `runId`, THEN THE Playback_Module SHALL ignore the event.
7. WHERE the Role_Gate grants `run.viewLive`, WHEN a `realtime.replayReady` event for the Shared_View_State `runId` is received on the Playback_Route, THE Playback_Module SHALL apply Requirement 7, criterion 5, and WHEN the user selects "Open replay", THE Playback_Module SHALL call `GET /runs/{runId}` and load the replay only under Requirement 9, criterion 1.
8. WHERE the Role_Gate grants `run.viewLive`, WHILE the Playback_Route shows a non-terminal run and no `realtime.telemetrySample` event for that run was received within the last 10 seconds, THE Playback_Module SHALL show "Waiting for live samples." and leave the Label_Bar slot without `LIVE`.
9. THE Playback_Module SHALL render every quoted string in this requirement from the Message_Catalog `playback` namespace, with an `es-MX` value for each `en-US` key.
10. FOR ALL generated sequences of `realtime.telemetrySample` and `realtime.replayReady` events with generated `runId` values, `Run.status` values and Roles, THE Playback_Module SHALL draw Telemetry_Layer dots only for events whose `runId` equals the Shared_View_State `runId`, while the run is non-terminal and the Permission_Matrix grants `run.viewLive` to the Role (model-based property test with a stubbed App_Event_Bus).

## Assumptions and open decisions

- A-01: The `RunMetrics` contract holds only run-level D-02 metrics (D-02). No per-edge metrics contract exists, so Requirement 5 is P1 and blocked. Request to `contracts-agent`: an `EdgeMetrics` contract (`edgeId`, `meanSpeedMps`, `meanWaitingTimeSeconds`, `occupancyPercent`, keyed by network revision). Request to `simulation-agent`: write it from SUMO `edgeData` output, list it in the result manifest with a checksum, and presign it in the Results_Response.
- A-02: The `TelemetrySample` vehicle fields are assumed to include `vehicleId`, `longitude`, `latitude` and `headingDeg`. `realtime-mqtt` emits `realtime.telemetrySample` with `runId`, `simTimeSeconds` and the vehicle list; confirm field names in `packages/contracts`.
- A-03: Trajectory chunks are gzip JSON (`simulation-lifecycle` Requirement 12). The browser decompresses with `DecompressionStream("gzip")`; the S3 objects are assumed to be served without `Content-Encoding: gzip`, so the checksum in Requirement 8 criterion 4 is computed over the compressed bytes as stored.
- A-04: A frame-to-edge mapping for the 2.0 m alignment test (Requirement 3 criterion 5) comes from the fixture's SUMO FCD output with lane IDs. `TrajectoryChunk` carries no lane or edge ID, so the check runs only in the fixture integration test.
- A-05: The tile provider is MapTiler (user decision). Building footprints come from the MapTiler vector tiles' building layer as named in the configured style, commonly source layer `building` with `render_height` and `render_min_height`; Requirement 2 criterion 1 reads the layer name and height attributes from the style rather than hardcoding them. Building coverage for Tijuana Zona Río must be checked on the chosen MapTiler style before G4. If coverage is absent, Requirement 2 criterion 3 applies: the scene renders without buildings and states so.
- A-06: The 2D→3D pitch of 60 degrees, the 4-chunk cache, the 60-second prefetch window and the 20 fps fallback threshold are starting values to be replaced by measured values in `PERFORMANCE.md`.
- A-07: `MAX_FRAMES_PER_TRAJECTORY_CHUNK` is provisional (`data-contracts` A-09). If measured chunk decode time on the Benchmark_Machine exceeds 200 ms, `3d-agent` requests a lower value through a contract-change PR.
- A-08: Server enforcement is outside this spec (D-06). `simulation-lifecycle` returns 404 `NOT_FOUND` for a non-visible project and 403 `FORBIDDEN` for a missing `run.replay` on the run and results endpoints; `realtime-mqtt` denies the MQTT connection for a Role without `run.viewLive`. Both own the per-role server tests. Requirement 13 only hides controls.
- A-09: The Session_Role is assumed to be exposed by `web-shell-auth` from the validated ID token `cognito:groups` claim. Confirm the accessor name.
- A-10: "Open 2D view" (Requirement 11) and the 3D to 2D switch (Requirement 1) are view switches, kept for every Role. For a 3D Player the 2D view is assumed read-only, as defined by `2d-editor`. Confirm with `map-editor-agent`.
- A-11: The `PLAYBACK_FORBIDDEN` log category and the catalog keys for the new strings are added by this spec in the `playback` namespace; no contract change is needed.
- A-12: D-13 (2026-10-31): terrain is used in the 3D replay as a visual layer only (Requirement 14, P1). Slope-aware simulation is deferred and is an open item, not a requirement. It would need: a DEM such as Copernicus GLO-30 processed into the network with netconvert `--heightmap.geotiff`; a slope-aware model such as `carFollowModel="KraussPS"`; a `z` field in `TrajectoryChunk` (contract change through `contracts-agent`); and a comparability rule in `scenario-comparison` stating that runs on flat and elevation-aware network revisions are not comparable. Until then, SUMO trajectories carry no `z`, so Requirement 14 places vehicles on the terrain surface by sampling elevation at each vehicle's `[longitude, latitude]`.
- A-13: `terrainSourceUrl` is a new optional Runtime_Config field (an `https` URL of the MapTiler terrain RGB TileJSON), requested from `web-shell-auth`, which owns the Runtime_Config schema. Absent means no terrain (Requirement 14 criterion 6). The terrain tiles use the same origin-restricted MapTiler browser key as the basemap (D-09) and the same no-cache rule (Requirement 2 criterion 2).
- A-14: The MapLibre GL JS v6 `map.queryTerrainElevation(lngLat)` return value may already include the terrain exaggeration. The Elevation_Sampler is defined as returning elevation without exaggeration, so the design must confirm the v6 behavior and divide out or skip the multiplier, so that exaggeration is applied exactly once. With `TERRAIN_EXAGGERATION` at `1.0` the two readings give the same height, and the property test of Requirement 14 criterion 20 covers other values.
- A-15: The terrain-off default (Requirement 14 criterion 1) is a performance choice. If measured fps with terrain on meets the Requirement 6 targets at 300 vehicles, the default may change to on in a later PR that cites the recorded numbers.
- A-16: D-14 vehicle classes. `bus` is not a Vehicle_Class, so the VType_Defaults_Table has no bus `length`. This spec assumes `packages/contracts` provides a transit bus length constant (proposed `TRANSIT_BUS_LENGTH_METERS` 12.0), the same value `simulation-lifecycle` uses for its Transit_Bus_VType (its Assumptions A-13). Mesh widths and heights are fixed per Rendered_Vehicle_Type in the design. `simulation-lifecycle` writes `vehicleType` as the Vehicle_Class or `bus`. The `TrajectoryChunk` contract types `vehicleType` as an open, bounded string matching `^[a-z][a-z0-9_]{0,31}$` and exports the known values as `RENDERED_VEHICLE_TYPES` (user decision, 2026-10-31, D-14 follow-up; `data-contracts` Requirement 12 criteria 7 to 9 and its A-24). The Chunk_Decoder therefore accepts an unknown `vehicleType` that matches the pattern and does not reject the chunk under Requirement 8 criterion 7; Requirement 2 criterion 10 then draws that vehicle with the Generic_Mesh and logs `PLAYBACK_UNKNOWN_VEHICLE_TYPE` as a warning. Only a `vehicleType` that fails the pattern makes the chunk invalid under Requirement 8 criterion 7.
- A-17: Amended after design (2026-10-31): G3. Telemetry reaches the Playback_Module through the `web-shell-auth` Realtime_Host, which loads the `realtime-mqtt` headless Realtime_Controller whenever the active route has a `runId` and the Session_Role holds `run.viewLive`, so `LIVE` dots work on `/projects/:projectId/playback?runId=<runId>` (new Requirement 15). The `realtime-mqtt` replay link points to that route. The live route `/projects/:projectId/runs/:runId/live` is guarded by `run.replay` in the shell. The Playback_Module opens no connection of its own; Requirements 7 and 13 are unchanged.
- A-18: Resolved A-01 (2026-11-11). `EdgeMetrics` exists (`packages/contracts`) and the simulation service presigns `manifest.edgeMetricsKey` in `RunResultsView.urls` (X-02). The values are WHOLE-RUN averages per edge, not peaks, and edges that no vehicle sampled are omitted (drawn as "No data"). Measured on the real baseline (`baseline-real`, 645 edges): `occupancyPercent` p50 0.04, p90 0.30, p95 0.86, p99 6.77, max 37.54. The first ramp hypothesis (0, 10, 25, 50, 75) put 99 % of those edges within one segment of yellow, so the breakpoints are now 0, 0.5, 2, 10, 30 (hypotheses until a second measured run). Single run, single seed, synthetic demand: the distribution is not a claim about real conditions.

## Risks

- R-01: Three.js and MapLibre share one WebGL context; MapLibre version upgrades can change custom layer matrix handling and misalign vehicles. Mitigation: the fixture alignment integration test in Requirement 3.
- R-02: Some tile providers do not include building footprints in Tijuana. The scene then shows no buildings, which weakens the demo but stays truthful (Requirement 2 criterion 3).
- R-03: Linear interpolation between frames sampled at `DEFAULT_TRAJECTORY_SAMPLE_SECONDS` can cut corners at turns. A coarse sample interval makes vehicles appear off-street at junctions.
- R-04: `performance.memory` exists only in Chromium browsers, so memory numbers on other browsers are missing, not estimated.
- R-05: Without per-edge metrics (A-01), the congestion layer does not ship in MVP.
- R-06: A Role change takes effect only at the next token refresh (up to 1 hour). Until then the UI may show a link the server rejects; Requirement 13 criterion 12 shows the server error instead of failing silently.
- R-07: Vehicles drawn on visual terrain over a flat simulation can look as if slope affected their speed. The Terrain_Note (Requirement 14 criterion 15) discloses that it did not. Terrain sampling also depends on loaded tile resolution, so vehicle heights can shift slightly as zoom changes.
