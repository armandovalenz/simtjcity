# Requirements Document

## Introduction

`3d-playback` replays the stored result of a finished run in 3D over real Tijuana street geometry. It renders building extrusions from the licensed vector tiles, draws vehicles with a Three.js custom layer aligned to the MapLibre scene, and drives every vehicle from one deterministic simulation clock. It loads trajectory chunks from S3 through presigned URLs, keeps the `LIVE` and `REPLAY` labels truthful, and records measured performance instead of assumed targets.

**Amendment (Replay 2D).** The same stored trajectories can also be replayed top-down in 2D (Requirements 16 to 20): all vehicles drawn as oriented icons by vehicle type in a MapLibre symbol layer, with no Three.js, over the read-only SUMO network view of `2d-editor`. The 2D and 3D views share one Replay_Session (one Chunk_Loader, one Simulation_Clock), so switching keeps time, speed, repeat and selection. A Repeat toggle is added to the Playback_Controls for both views. Requirements 4.1, 4.3, 4.4, 10.1 and 10.2 are amended in place; Requirements 7.8 and 10.11 are added.

- **Owner:** `3d-agent` (development agent).
- **Owned paths (per `structure.md`):** `apps/web/src/features/playback/**`, `packages/playback/**`.
- **Consumes read-only:** `apps/web/src/features/editor` `SumoNetworkView` (read-only SUMO network map), reached only through the `apps/web/src/app` composition and never imported by this module (Requirement 16); `packages/contracts` (`ResultManifest`, `RunMetrics`, `TrajectoryChunk`, `TelemetrySample`, `Run`, `ErrorEnvelope`, `VehicleClass`, `VTYPE_DEFAULTS`, the transit bus vType length constant, `MAX_FRAMES_PER_TRAJECTORY_CHUNK`, `DEFAULT_TRAJECTORY_SAMPLE_SECONDS`, `MAX_TELEMETRY_VEHICLES_PER_PART`, `MAX_TELEMETRY_PARTS`, the Authorizer and Permission_Matrix); `apps/web/src/shared/` (Map_Provider, App_Event_Bus, Api_Client, Client_Logger, Live_Region, Label_Bar slot, Message_Catalog, the Session_Role, the Realtime_Host, Runtime_Config `tileStyleUrl`, `fallbackMode` and the optional `terrainSourceUrl`); the Run_Api endpoints `GET /runs/{runId}` and `GET /runs/{runId}/results` from `simulation-lifecycle`; the App_Event_Bus events `realtime.replayReady` and `realtime.telemetrySample` from `realtime-mqtt`, emitted by the Realtime_Controller that the Realtime_Host starts.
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
- Composing the Playback_Module and the editor `SumoNetworkView` into the 2D replay page, the `view` route parameter and the registry entry for the replay parts. These belong to `web-shell-auth` (`web-shell-agent`), in `apps/web/src/app/`.
- The additive `children` slot of `SumoNetworkView`, so that a map overlay can render inside its map. This belongs to `2d-editor` (`map-editor-agent`).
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
- **Shared_View_State**: The App_Event_Bus state `map.view` with `center` `[longitude, latitude]`, `zoom`, `bearing`, `pitch`, plus `scenarioVersionId`, `runId` and `selectedFeature` (`{ kind: "edge" | "junction", id }`). For the 2D/3D switch (Requirement 19) it is read together with the Replay_Session state: simulation time, play state, speed and Repeat.
- **Replay_Session**: The Playback_Module object, created once per opened run and mounted above both views, that holds the run, the Chunk_Loader, the Chunk_Cache and the Simulation_Clock (including simulation time, play state, speed and Repeat). Neither view owns these.
- **Replay_2D_View**: The top-down 2D replay: the editor `SumoNetworkView` network map with the Vehicle_Layer_2D drawn inside its map and the Playback_Module controls, legend and disclosure around it.
- **Replay_3D_View**: The existing 3D view of Requirements 1 to 15.
- **View_Mode_Switch**: The control that selects `2d` or `3d` for the open run. The mode is held in the Playback_Route query parameter `view`.
- **Vehicle_Layer_2D**: The MapLibre GeoJSON source plus symbol layer and circle layer that draw vehicles in the Replay_2D_View. It uses no Three.js.
- **Replay_Frame_Builder**: The Playback_Core pure function that turns interpolated vehicle states into one GeoJSON point feature per vehicle, with `iconClass` and `headingDeg` properties.
- **Icon_Class**: One of `car`, `truck`, `bus`, `generic`. The Vehicle_Layer_2D draws each vehicle with the icon of its Icon_Class.
- **Vehicle_Icon**: The SDF image registered with `map.addImage` for one Icon_Class.
- **Icon_Legend**: The accessible list in the Replay_2D_View that names each Icon_Class present in the run, with its icon and visible vehicle count.
- **Repeat_Toggle**: The Playback_Controls toggle with the accessible name "Repeat" that turns the Simulation_Clock loop on and off.
- **Loop**: The Simulation_Clock mode in which time wraps from `durationSeconds` to 0 while playing.
- **Replay_Disclosure**: The Replay_2D_View text "Simulated vehicles over synthetic demand, not observed traffic." shown next to the map.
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

1. THE Simulation_Clock SHALL expose `play()`, `pause()`, `seek(simTimeSeconds)`, `setSpeed(multiplier)`, `step(direction)`, `advance(wallDeltaSeconds)` and `setLoop(on)`, and SHALL read no system time itself.
2. THE Simulation_Clock SHALL accept speed multipliers 0.25, 0.5, 1, 2, 4, 8 and 16, and IF another value is given, THEN THE Simulation_Clock SHALL reject the call with error code `PLAYBACK_INVALID_SPEED` and keep the current speed.
3. WHILE playing, WHEN `advance(d)` is called, THE Simulation_Clock SHALL increase simulation time by `d` × speed, clamped to [`0`, run `durationSeconds`] while Loop is off. While Loop is on, Requirement 18 criterion 3 applies instead of the clamp.
4. WHILE Loop is off, WHEN simulation time reaches run `durationSeconds` while playing, THE Simulation_Clock SHALL pause at `durationSeconds`. While Loop is on, the Simulation_Clock SHALL NOT pause at `durationSeconds` and Requirement 18 criterion 3 applies (amended from the earlier unconditional pause).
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
8. WHILE the Replay_2D_View is open, criteria 1, 6 and 7 apply to it as they do to the 3D view: the Label_Bar slot SHALL hold `REPLAY` with the text "Replay of stored simulation results", and the `SIMULATED`, `SYNTHETIC DEMAND` and `PRECOMPUTED` labels SHALL stay unchanged. The Replay_2D_View SHALL show no `LIVE` value and no Telemetry_Layer.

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

1. THE Playback_Controls SHALL be native buttons and a range input with accessible names "Play", "Pause", "Step back", "Step forward", "Simulation time", "Playback speed" and, for the Repeat_Toggle, "Repeat" (`es-MX` "Repetir").
2. WHILE focus is inside the Playback_Controls or on the 3D canvas, THE Playback_Module SHALL map Space to play/pause, Left/Right Arrow to step, Shift+Left/Right Arrow to seek 30 seconds, `[`/`]` to the previous or next speed and `L` to toggle Repeat.
3. THE Playback_Controls SHALL show simulation time as text in `HH:MM:SS` of `HH:MM:SS` and the speed as text such as "2x", updated at least once per simulated second while playing.
4. WHEN play state or speed changes, THE Playback_Module SHALL announce the new state in the Live_Region, at most once per user action and never on each clock tick.
5. WHERE the browser reports `prefers-reduced-motion: reduce`, THE Playback_Module SHALL open the replay paused and SHALL use instant camera transitions in place of animated ones.
6. THE Scene_Summary SHALL state as text the visible vehicle count, the simulation time, the LIVE or REPLAY mode and, WHEN an edge is selected, that edge's name and per-edge metric values with units.
7. THE Playback_Module SHALL pass automated axe-core checks with zero serious or critical violations in a Playwright test of the 3D view.
8. THE Playback_Controls SHALL keep a visible focus indicator with a contrast ratio of at least 3:1 against adjacent colors.
9. THE Scene_Summary SHALL list the visible vehicle count per Rendered_Vehicle_Type, plus an "Other vehicle" count for the Generic_Mesh group when non-zero, with the per-class counts summing to the visible vehicle count.
10. THE Scene_Summary SHALL label each class from the Message_Catalog `playback` namespace with these `en-US` / `es-MX` values: `passenger` "Car" / "Automóvil", `taxi` "Taxi" / "Taxi", `motorcycle` "Motorcycle" / "Motocicleta", `delivery` "Delivery van" / "Camioneta de reparto", `truck` "Truck" / "Camión", `trailer` "Tractor-trailer" / "Tractocamión", `coach` "Coach" / "Autobús foráneo", `bus` "Transit bus" / "Autobús de transporte público", `bicycle` "Bicycle" / "Bicicleta", Generic_Mesh "Other vehicle" / "Otro vehículo".
11. THE Replay_2D_View SHALL meet criteria 1 to 4, 6 and 8 of this requirement with the map canvas in place of the 3D canvas, and SHALL pass automated axe-core checks with zero serious or critical violations in a Playwright test, with the Icon_Legend and the Repeat_Toggle present.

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

### Requirement 16: Replay 2D mode (REQ-3D-PLAYBACK-16, P0)

**User Story:** As a planner, I want to watch every vehicle of a finished run moving top-down over the SUMO network, so that I can read flows and queues without the 3D scene.

#### Acceptance Criteria

1. WHEN the user selects the 2D mode with a Replayable_Run open, THE Replay_2D_View SHALL draw vehicles from the same Replay_Session as the Replay_3D_View, so that the Chunk_Loader, Chunk_Decoder, Chunk_Cache, Simulation_Clock and Interpolator exist once per run and the Playback_Module contains no second implementation of any of them.
2. THE Vehicle_Layer_2D SHALL draw vehicles with MapLibre layers only, SHALL import neither `three` nor any module of the Vehicle_Layer (3D), and SHALL create no WebGL context other than the map's own, enforced by an ESLint `no-restricted-imports` rule that fails `pnpm lint`.
3. THE Replay_2D_View SHALL draw the Vehicle_Layer_2D inside the map of the `2d-editor` `SumoNetworkView` for the run's study area and network revision, and THE Playback_Module SHALL import nothing from `apps/web/src/features/editor/` (Requirement 1 criterion 6 applies).
4. WHILE the Simulation_Clock is playing, THE Vehicle_Layer_2D SHALL, on every animation frame in which simulation time changed, call the Interpolator at that time and update the vehicle source with the result, and SHALL NOT move vehicles only when a new trajectory sample time is reached.
5. WHILE simulation time has not changed since the previous update, THE Vehicle_Layer_2D SHALL NOT update the vehicle source.
6. THE Vehicle_Layer_2D SHALL place each vehicle at the Interpolator's WGS84 `[longitude, latitude]` and SHALL contain no SUMO x/y conversion or projection code (Requirement 3 criterion 1 applies).
7. THE Replay_2D_View SHALL show the Playback_Controls (play, pause, step back, step forward, seek, speed, Repeat_Toggle and the chronometer `HH:MM:SS de HH:MM:SS`, in `en-US` `HH:MM:SS of HH:MM:SS`) from the same component as the Replay_3D_View.
8. WHEN the Replay_2D_View opens, THE Playback_Module SHALL set the map pitch to 0 and keep the Shared_View_State center, zoom and bearing within the tolerances of Requirement 1 criterion 1.
9. THE Playback_Module SHALL apply Requirements 8 and 9 unchanged to the Replay_2D_View: the same load, verification and failure states, the same copy, and no vehicles on any error path.
10. THE Playback_Module SHALL apply Requirement 13 to the Replay_2D_View: the Role comes only from the Session_Role, every Role that holds `run.replay` sees the replay, and no control that creates, cancels or edits anything is rendered.
11. WHERE the Role_Gate grants `run.viewLive`, WHILE `Run.status` is non-terminal, THE View_Mode_Switch SHALL keep the 2D option disabled and show "2D replay is available after the run succeeds."
12. THE Replay_2D_View SHALL keep the tile attribution, the OSM attribution and the SUMO network view's attribution visible.
13. WHEN the Replay_2D_View unmounts, THE Vehicle_Layer_2D SHALL remove every source, layer, listener and image it added, verified by a test that mounts and unmounts it twice and compares the style's layer, source and image lists with those before the first mount.
14. FOR ALL lists of interpolated vehicle states, THE Replay_Frame_Builder SHALL return one point feature per state, in input order, with coordinates `[longitude, latitude]` equal to the state's, a `headingDeg` property in [0, 360) equal to the state's heading, a `vehicleId` property and an `iconClass` property equal to the Icon_Class of the state's `vehicleType` (property test).

### Requirement 17: Vehicle icons and legend (REQ-3D-PLAYBACK-17, P0)

**User Story:** As a planner, I want each vehicle drawn as an icon that shows its type and direction, so that I can tell cars, trucks and buses apart and see which way they go.

#### Acceptance Criteria

1. THE Playback_Core SHALL define Icon_Class as exactly `car`, `truck`, `bus` and `generic`, and the function `iconClassFor(vehicleType)` SHALL return `car` for `passenger` and `taxi`, `truck` for `delivery`, `truck` and `trailer`, `bus` for `bus` and `coach`, and `generic` for every other value, including `motorcycle`, `bicycle` and any unknown `vehicleType`.
2. THE Playback_Module SHALL NOT define a motorcycle icon, and THE Icon_Legend SHALL NOT list a class that has no vehicle in the run, because the default synthetic demand (`default-demand-1.0.0`, `synthetic-demand` Requirement on default OD cells) contains no motorcycle and the product shows no vehicle class that was not simulated.
3. THE Vehicle_Layer_2D SHALL register one Vehicle_Icon per Icon_Class with `map.addImage` as an SDF image drawn at runtime, SHALL load no sprite file or other external image, and SHALL tint it with the `icon-color` property.
4. THE four Vehicle_Icons SHALL differ from each other in silhouette, not only in color, verified by a unit test over every pair of icon pixel masks.
5. THE Vehicle_Layer_2D SHALL draw icons with a `symbol` layer whose `icon-rotate` reads each feature's `headingDeg` property, clockwise from north, with `icon-rotation-alignment` and `icon-pitch-alignment` set to `map`, `icon-allow-overlap` and `icon-ignore-placement` set to `true`, and no text label.
6. THE Vehicle_Layer_2D SHALL give the icon art a north-up orientation, so that a vehicle with `headingDeg` 90 points east at map bearing 0 and rotates with the map when the bearing changes.
7. THE Vehicle_Layer_2D SHALL set `icon-size` from the map zoom with an `interpolate` expression whose stops are module constants (Assumptions A-20), so that icons grow as the user zooms in and stay within a stated minimum and maximum size.
8. WHILE the map zoom is below `ICON_MIN_ZOOM`, THE Vehicle_Layer_2D SHALL draw vehicles with a `circle` layer on the same source, colored by Icon_Class, and the icon layer SHALL be hidden. At or above `ICON_MIN_ZOOM` the icon layer SHALL be shown and the circle layer hidden, so that exactly one of the two is visible at any zoom.
9. IF a Vehicle_Icon image is missing from the style (for example after a style change), THEN THE Vehicle_Layer_2D SHALL register it again before the next frame, and a vehicle SHALL never be drawn as an empty symbol.
10. THE Icon_Legend SHALL list each Icon_Class that has at least one visible vehicle, with a drawing of its Vehicle_Icon, its text label and its visible vehicle count, as a list with text content, so that no information is conveyed by color alone.
11. THE Icon_Legend SHALL label the classes from the Message_Catalog `playback` namespace with these `en-US` / `es-MX` values: `car` "Car or taxi" / "Automóvil o taxi", `truck` "Truck, delivery van or tractor-trailer" / "Camión, camioneta de reparto o tractocamión", `bus` "Bus or coach" / "Autobús", `generic` "Other vehicle" / "Otro vehículo", and SHALL show the `generic` entry only when its count is not zero.
12. THE Icon_Legend counts SHALL sum to the number of visible vehicles, and WHEN the reduced vehicle count of Requirement 20 criterion 4 is active, THE Icon_Legend SHALL show shown and total counts.
13. FOR ALL `vehicleType` strings matching the contract pattern `^[a-z][a-z0-9_]{0,31}$`, `iconClassFor` SHALL return exactly one Icon_Class, SHALL return the class stated in criterion 1 for every `RENDERED_VEHICLE_TYPES` value, and SHALL never return a value outside the four Icon_Classes (property test).
14. FOR ALL lists of visible vehicles with generated `vehicleType` values, THE Playback_Core legend function SHALL return entries only for Icon_Classes with a count above zero, with counts that sum to the number of visible vehicles (property test).

### Requirement 18: Repeat (REQ-3D-PLAYBACK-18, P1)

**User Story:** As a planner, I want the replay to start again by itself when it ends, so that I can leave a run playing while I study a junction.

#### Acceptance Criteria

1. THE Playback_Controls SHALL include a Repeat_Toggle in the Replay_3D_View and the Replay_2D_View: a native `button` with `aria-pressed` (or a checkbox), accessible name "Repeat", visible label equal to the accessible name, reachable with the Tab key and operable with Space, in the off state when a run opens.
2. THE Simulation_Clock SHALL expose `setLoop(on)` and report `loop` in its snapshot, and `setLoop` SHALL leave simulation time, play state and speed unchanged.
3. WHILE Loop is on and the clock is playing, WHEN `advance(d)` would take simulation time to or past `durationSeconds`, THE Simulation_Clock SHALL set simulation time to the new time modulo `durationSeconds` in integer ticks, so that the overshoot carries into the next pass, and SHALL stay playing. Reaching `durationSeconds` exactly SHALL give time 0.
4. WHILE Loop is off, THE Simulation_Clock SHALL pause at `durationSeconds` as in Requirement 4 criterion 4.
5. WHILE Loop is on, THE Simulation_Clock SHALL keep simulation time inside [0, `durationSeconds`) during `advance`, and `seek` and `step` SHALL keep their behavior from Requirement 4 criteria 5 and 6.
6. IF `durationSeconds` is 0, THEN THE Simulation_Clock SHALL ignore Loop and pause as in criterion 4.
7. WHEN the user toggles Repeat with the pointer or with the key `L` while focus is inside the Playback_Controls or on the map canvas, THE Playback_Module SHALL announce "Repeat on" or "Repeat off" in the Live_Region once per toggle, and SHALL announce nothing when the clock wraps.
8. WHILE Loop is on and playing, THE Chunk_Loader SHALL plan the chunks of the next pass: WHEN the remaining simulation time is at most `PREFETCH_WINDOW_SECONDS`, THE Chunk_Loader SHALL treat the chunks overlapping the start of the run, up to the wrapped end of the window, as prefetch chunks, so that a wrap does not wait for chunk 0 when it is already loadable.
9. WHERE the browser reports `prefers-reduced-motion: reduce`, THE Playback_Module SHALL still open the replay paused when Repeat is on, and turning Repeat on SHALL NOT start playback.
10. THE Repeat state SHALL belong to the Replay_Session, so that it survives the 2D/3D switch (Requirement 19) and resets to off when another run opens.
11. FOR ALL durations, sample intervals, start times, speeds and sequences of `advance`, `setSpeed`, `pause`, `play`, `seek` and `setLoop` calls, a clock with Loop on SHALL have, after each call, a simulation time equal to a reference model that applies the same operations with integer ticks and modulo `durationTicks`, SHALL keep time in [0, `durationTicks`) while playing, and two fresh clocks given the same sequence SHALL return identical snapshots (property test).
12. THE Playback_Module SHALL render every quoted string in this requirement from the Message_Catalog `playback` namespace, with an `es-MX` value for each `en-US` key ("Repeat" / "Repetir", "Repeat on" / "Repetición activada", "Repeat off" / "Repetición desactivada").

### Requirement 19: 2D/3D switch and shared state (REQ-3D-PLAYBACK-19, P0)

**User Story:** As a planner, I want to move between the 2D and 3D replay without losing my place, so that I can read the same moment in both views.

#### Acceptance Criteria

1. WHEN a Replayable_Run is open on the Playback_Route, THE View_Mode_Switch SHALL offer "2D" and "3D", as a native radio group or two buttons with `aria-pressed`, with the group's accessible name "View mode" (`es-MX` "Modo de vista"), and the mode SHALL be held in the query parameter `view` with the values `2d` and `3d`.
2. WHEN the Playback_Route opens with no `view` parameter, THE Playback_Module SHALL open the 3D view, and WHEN it opens with `view=2d` and a Replayable_Run, THE Playback_Module SHALL open the Replay_2D_View.
3. WHEN the user switches between the 2D and 3D views, THE Playback_Module SHALL keep the simulation time, play state, speed, Repeat state, `runId`, `scenarioVersionId` and `selectedFeature` unchanged, and SHALL keep the Chunk_Cache, so that no `GET /runs/{runId}/results` call and no chunk fetch happens because of the switch.
4. WHEN the user switches views while the clock is playing, THE Playback_Module SHALL keep exactly one animation-frame chain, owned by the visible view, and the first frame after the switch SHALL advance simulation time by 0 (Requirement 4 criterion 13).
5. WHEN the user switches from 3D to 2D, Requirement 1 criterion 5 applies, and WHEN the user switches from 2D to 3D, Requirement 1 criteria 1 to 4 apply, with the Replay_2D_View writing its center, zoom, bearing and `selectedFeature` to Shared_View_State before it unmounts.
6. WHEN the user switches views, THE selected road segment or intersection SHALL be highlighted in the new view, and an ID absent from the network revision SHALL be handled as in Requirement 1 criterion 7.
7. WHILE either view is open, THE Label_Bar slot SHALL hold `REPLAY` or "No run loaded" as in Requirement 7 criterion 7, the Label_Bar `SIMULATED` and `SYNTHETIC DEMAND` labels SHALL stay unchanged, and THE Replay_2D_View SHALL show the Replay_Disclosure "Simulated vehicles over synthetic demand, not observed traffic." (`es-MX` "Vehículos simulados con demanda sintética, no tráfico observado.") next to the map, without any Banned_Wording_List phrase.
8. WHEN the user changes the view mode, THE Playback_Module SHALL announce "2D view" or "3D view" in the Live_Region once per user action, and focus SHALL stay on the View_Mode_Switch control.
9. THE View_Mode_Switch SHALL render outside both views, so that it stays mounted and keeps focus while a view is replaced.
10. IF the Replay_3D_View shows the context-lost panel (Requirement 11 criterion 3), THEN THE View_Mode_Switch SHALL keep the 2D option available, and WHEN the user selects it, THE Replay_2D_View SHALL resume at the same simulation time with no refetch.
11. THE Playback_Module SHALL render every quoted string in this requirement from the Message_Catalog `playback` namespace, with an `es-MX` value for each `en-US` key.
12. FOR ALL replay states (time, play state, speed, Repeat, run, selection) and all sequences of mode switches, THE Playback_Core function `switchViewMode` SHALL return a state whose mode equals the last requested mode and whose time, play state, speed, Repeat, run and selection equal the input's, and switching to the current mode SHALL return an equal state (property test).

### Requirement 20: Replay 2D performance (REQ-3D-PLAYBACK-20, P0)

**User Story:** As a project owner, I want measured frame rate and per-frame cost at 1,000 and 5,000 vehicles in the 2D replay, so that claims about how many vehicles it handles come from numbers.

#### Acceptance Criteria

1. THE Playback_Module SHALL extend the benchmark script of Requirement 6 so that it replays a fixed trajectory fixture in the Replay_2D_View for 60 seconds of wall time at 1,000 and at 5,000 visible vehicles at speed 1, in icon mode (zoom at or above `ICON_MIN_ZOOM`) and in circle mode (zoom below it).
2. THE benchmark script SHALL record fps p50 and p5 from per-frame times, JS heap used (or "not available"), the per-frame update time (Interpolator call, Replay_Frame_Builder and source update) p50 and p95, and the time from the results request to the first decoded chunk.
3. THE Playback_Module SHALL record the Benchmark_Machine definition, the commit SHA, the date and each measured number in a "Replay 2D" section of `apps/web/src/features/playback/PERFORMANCE.md`.
4. IF the measured fps over the last 5 seconds of wall time is below 20, THEN THE Vehicle_Layer_2D SHALL lower the visible vehicle count with the same rule and stable subset as Requirement 6 criterion 5, and THE Playback_Module SHALL show "Showing {n} of {m} vehicles to keep playback smooth."
5. THE `PERFORMANCE.md` Replay 2D section SHALL state its targets as hypotheses (starting values: fps p50 ≥ 30 and p5 ≥ 20 at 1,000 vehicles in icon mode, fps p50 ≥ 30 at 5,000 vehicles in circle mode) and SHALL mark each "not measured" until a number is recorded, then "met" or "not met" from that number. No document, commit message or UI text SHALL state a Replay 2D vehicle capacity that is not backed by a recorded number.
6. THE benchmark fixture for 1,000 and 5,000 vehicles SHALL be generated with the seed and generator of Requirement 6, labeled synthetic, never committed, and within `MAX_VEHICLES_PER_TRAJECTORY_CHUNK`.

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
- A-19: Replay 2D composition (2026-11-12). `SumoNetworkView` creates its own `MapProvider` and accepts only `projectId`, `areaId`, `networkRevisionId` and `livePoints` today, so a Playback_Module overlay cannot reach its map. The chosen boundary is an additive `children` prop of `SumoNetworkView` (request to `map-editor-agent`, design X-11) that renders inside its `MapProvider`; the Playback_Module exports a map-context component `Replay2DLayer` that reads the map through the shared `useMap()` and draws the Vehicle_Layer_2D. `apps/web/src/app` (`web-shell-agent`) composes the two, because a feature may not import another. `livePoints` is not used: it is closed to `vehicleId`, `speedMps`, `headingDeg`, has no vehicle type, and would re-render React on every frame. Confirm with `map-editor-agent` and `web-shell-agent`.
- A-20: Starting values to be replaced by `PERFORMANCE.md` numbers: `ICON_MIN_ZOOM` 15, `icon-size` stops (zoom 15 → 0.35, 17 → 0.6, 19 → 1.0), circle radius stops (zoom 11 → 2 px, 14.99 → 4 px). They are visual hypotheses, not capacity claims.
- A-21: No motorcycle icon. The default demand (`default-demand-1.0.0`) emits only `passenger` and `truck` OD cells plus `bus` from transit lines (`synthetic-demand`). A vehicle with `vehicleType` `motorcycle` or `bicycle` in a run (not in the default demand) is drawn with the `generic` icon and listed as "Other vehicle" in the Icon_Legend; the Scene_Summary still names it by its class (Requirement 10 criterion 10). The 3D mesh set keeps its `motorcycle` mesh (Requirement 2), because that is an existing criterion about rendering a class if present. Confirm with the user whether the 3D `motorcycle` mesh should also be dropped.
- A-22: Replay 2D shows stored replay only. LIVE sampled vehicles in 2D already exist on the shell live run page (`/projects/:projectId/runs/:runId/live`, `SumoNetworkView` with `livePoints`). Replay 2D adds no LIVE mode, so Requirement 7 criterion 8 forbids a `LIVE` value there.
- A-23: The Replay_2D_View uses MapLibre and therefore still needs the map's WebGL2 context. Removing Three.js removes the custom layer and its context sharing, not the WebGL requirement. Requirement 11 is unchanged: its "Open 2D view" action still goes to the editor view.
- A-24: Replay_Session state (time, play state, speed, Repeat) is held by the Replay_Session object, which the app mounts above both views, and not on the App_Event_Bus. The bus keeps `map.view` as before. The alternative of mirroring replay state into a new bus slot would add a shared-file change to `web-shell-auth` and is not needed for the switch.
- A-25: The `SumoNetworkView` wrapper has `role="img"`, which makes its descendants presentational for assistive technology. The Playback_Module therefore renders no focusable or textual element inside the map slot: `Replay2DLayer` renders `null`, and the controls, legend, disclosure and View_Mode_Switch render outside it.

## Risks

- R-01: Three.js and MapLibre share one WebGL context; MapLibre version upgrades can change custom layer matrix handling and misalign vehicles. Mitigation: the fixture alignment integration test in Requirement 3.
- R-02: Some tile providers do not include building footprints in Tijuana. The scene then shows no buildings, which weakens the demo but stays truthful (Requirement 2 criterion 3).
- R-03: Linear interpolation between frames sampled at `DEFAULT_TRAJECTORY_SAMPLE_SECONDS` can cut corners at turns. A coarse sample interval makes vehicles appear off-street at junctions.
- R-04: `performance.memory` exists only in Chromium browsers, so memory numbers on other browsers are missing, not estimated.
- R-05: Without per-edge metrics (A-01), the congestion layer does not ship in MVP.
- R-06: A Role change takes effect only at the next token refresh (up to 1 hour). Until then the UI may show a link the server rejects; Requirement 13 criterion 12 shows the server error instead of failing silently.
- R-07: Vehicles drawn on visual terrain over a flat simulation can look as if slope affected their speed. The Terrain_Note (Requirement 14 criterion 15) discloses that it did not. Terrain sampling also depends on loaded tile resolution, so vehicle heights can shift slightly as zoom changes.
- R-08: Updating a GeoJSON source every frame with thousands of points serializes the whole collection to the MapLibre worker each time. At 5,000 vehicles this may be the limit. Mitigations, chosen from the measured numbers (Requirement 20): update at the display rate only when time changed, the circle fallback at low zoom, the reduced vehicle count of Requirement 20 criterion 4, and `GeoJSONSource.updateData` (feature diffs) if the pinned MapLibre version supports it.
- R-09: Users may read icon motion at 16x speed or the loop wrap as observed traffic. The Replay_Disclosure and the `REPLAY` label stay visible in 2D (Requirement 19 criterion 7), and the loop wrap is a jump in simulated time, labeled by the chronometer returning to 00:00:00.
- R-10: The additive `children` slot of `SumoNetworkView` and the app composition are owned by other agents. Until both merge, only the Playback_Module pieces (clock loop, icon classes, frame builder, layer against a fake map) can be built and tested; the end-to-end 2D page is blocked and must be reported as blocked, not simulated.
