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
- Simulating pedestrians, crossings, pedestrian signals or any pedestrian metric. The Pedestrian_Layer of Requirement 23 is decoration with no simulation behind it.
- Time-resolved per-edge metrics and an edge or lane ID on trajectory frames. Requirement 22 works without them; they are optional requests to `contracts-agent` (X-15, X-16).
- Producing sidewalk geometry. `geo-agent` publishes `sidewalks.geojson` per network revision (X-17, resolved); Requirement 23 only reads it, and falls back to edge geometry when a revision has none. Drawing sidewalks as a map layer is not part of this spec.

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
- **Camera_Controller**: The Playback_Module component that changes the MapLibre camera (`jumpTo`, `easeTo`, `panBy` and `setFreeCameraOptions` only through the Map_Provider map). It never moves the Three.js camera, which the map's projection matrix drives (`maplibre-threejs-overlay`), and never calls the Simulation_Clock.
- **Camera_Mode**: One of `free`, `follow` or `focus`. `free` is user-driven orbit, zoom and pan. `follow` tracks one vehicle. `focus` is the state after a Focus_Target jump, which behaves as `free` and keeps the target highlighted until the user moves the camera.
- **Camera_Rig**: The Playback_Core pure functions that compute the next camera view: smoothing, Deadzone, Look_Ahead, Pitch_Limits and Study_Area_Bounds clamping. It imports neither MapLibre nor Three.js.
- **Camera_Panel**: The Playback_Module group of native buttons that perform every camera operation without a pointer.
- **Camera_Key_Help**: The Playback_Module visible text that lists the camera keys and is the accessible description of the 3D canvas container.
- **Reduced_Motion**: The effective setting that is true when the browser reports `prefers-reduced-motion: reduce` or the user turned on the in-module "Reduce camera motion" control.
- **Follow_Target**: The one vehicle, identified by `vehicleId`, that the Camera_Controller tracks in `follow` mode.
- **Deadzone**: The box, in metres around the camera focus, inside which Follow_Target movement does not move the camera.
- **Look_Ahead**: The offset of the camera focus from the Follow_Target position along the frame `headingDeg`, in metres.
- **Pitch_Limits**: `CAMERA_PITCH_MIN_DEGREES` and `CAMERA_PITCH_MAX_DEGREES`, the closed range every camera pitch stays in.
- **Study_Area_Bounds**: The `bboxWgs84` of the run's network revision, which the camera center never leaves.
- **Focus_Target**: A camera destination derived from data already loaded for the run: `busiestEdge`, `slowestEdge` or `stoppedCluster`.
- **Focus_Ranker**: The Playback_Core pure function that returns ranked Focus_Targets from the per-edge metrics (`EdgeMetrics`, A-18), the roads artifact geometry and the track window at the clock time.
- **Stopped_Vehicle**: A vehicle whose interpolated frame `speedMps` is below `STOPPED_SPEED_MPS` at the clock time.
- **Focus_Panel**: The Playback_Module control that holds the single "Show busiest area" button and the reason line for the chosen Focus_Target.
- **Pedestrian_Layer**: The Three.js MapLibre custom layer `simtj-pb-pedestrians`, separate from the Vehicle_Layer, that draws Ambient_Pedestrians.
- **Ambient_Pedestrian**: A decorative low-poly walking figure. It is not simulated by SUMO, appears in no trajectory chunk and has no effect on any metric.
- **Pedestrian_Path**: The polyline an Ambient_Pedestrian walks: an edge centerline from the roads artifact, offset sideways by `PEDESTRIAN_SIDEWALK_OFFSET_METERS`, walked forward and back.
- **Pedestrian_Seed**: The 32-bit integer the Playback_Core derives from the `runId` string with FNV-1a, the only random input of Pedestrian_Path generation.
- **Pedestrian_Toggle**: The Playback_Module control that turns the Pedestrian_Layer on and off.
- **Pedestrian_Label**: The persistent text "Ambient pedestrians, not simulated" shown while the Pedestrian_Layer is on.
- **MAX_AMBIENT_PEDESTRIANS**: The Playback_Core constant that caps the number of Ambient_Pedestrians (A-33).
- **Model_Asset**: One approved glTF binary (`.glb`) under `apps/web/src/features/playback/assets/{vehicles,people,animals}/`, listed in `assets/LICENSES.md` (ADR-014).
- **Model_Catalogue**: The Playback_Core data generated from the shipped Model_Assets by `assets/pipeline/people/catalog.mjs`: per vehicle model its class, forward axis, native size and paint materials (`VEHICLE_MODELS`), per person its slots, height and measured walk clips (`PEOPLE`).
- **Model_Variant**: One Model_Catalogue entry as drawn: a vehicle model of one Rendered_Vehicle_Type, or one person. A file may back two variants (the `rgsdev-bus` file is the coach and a second city bus).
- **Body_Paint**: The material primitives of a vehicle model that take the per-instance body colour; every other primitive (glass, lights, tyres, trim) keeps its authored colour.
- **Bone_Texture**: A float texture holding the bone matrices of a skinned model for every baked frame of its walk clips, one row per frame, read by the vertex shader of the instanced figures.
- **Dog_Walker**: An adult Ambient_Pedestrian that walks a dog on a leash; the dog is decoration like the figure and is counted apart from it.
- **Box_Fallback**: The box meshes of Requirement 2 (`VEHICLE_MESH_SPECS`) and the plain figures of Requirement 23, drawn when the Model_Assets did not load.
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

### Requirement 21: Free camera, keyboard and screen-reader access, reduced motion (REQ-3D-PLAYBACK-21, P0)

**User Story:** As a planner, I want to orbit, zoom and pan the 3D scene with a pointer, the keyboard or on-screen buttons, and to turn camera motion down, so that I can inspect any street without a mouse, without sight of the canvas, or without motion discomfort.

#### Acceptance Criteria

1. WHILE Camera_Mode is `free`, THE Camera_Controller SHALL let the user orbit (change bearing and pitch), zoom and pan with the pointer (criterion 17), with the Camera_Panel and with the camera keys of criterion 4.
2. THE Camera_Controller SHALL keep every camera pitch inside Pitch_Limits and every zoom inside the Map_Provider `minZoom` and `maxZoom`, and WHEN a request would leave a range, THE Camera_Controller SHALL clamp it to the nearest limit.
3. THE Camera_Controller SHALL keep the camera center inside Study_Area_Bounds, so that the view never centers outside the loaded study area, and WHEN a pan, a follow or a Focus_Target would leave it, THE Camera_Controller SHALL clamp the center to the bounds.
4. WHILE focus is on the 3D canvas container or inside the Camera_Panel, THE Playback_Module SHALL map W, A, S, D to pan up, left, down and right on the screen by `CAMERA_PAN_STEP_VIEWPORT_FRACTION` of the viewport, Q and E to rotate the bearing by `CAMERA_ROTATE_STEP_DEGREES` left and right, R and F to raise and lower the pitch by `CAMERA_PITCH_STEP_DEGREES`, `+` and `-` to zoom by `CAMERA_ZOOM_STEP`, `0` to reset to north-up at `ENTRY_PITCH_DEGREES`, V to start or stop following (Requirement 22), G to show the busiest area (Requirement 22) and Escape to stop following, with no mapped key changing the Requirement 10 playback keys and no mapped key acting when Ctrl, Alt or Meta is held.
5. THE Camera_Panel SHALL provide a native `<button>` for every operation in criterion 4 with the accessible names "Pan up", "Pan down", "Pan left", "Pan right", "Rotate left", "Rotate right", "Tilt up", "Tilt down", "Zoom in", "Zoom out", "Reset view", "Follow nearest vehicle" (or "Stop following" while following), "Resume follow" (criterion 22 below) and "Show busiest area", so that no camera operation needs a pointer or a letter key.
6. THE Playback_Module SHALL expose the 3D canvas container with `tabindex="0"`, `role="application"`, the accessible name "3D replay scene" and `aria-describedby` pointing at the Camera_Key_Help, and SHALL show the Camera_Key_Help as visible text that lists every key of criterion 4.
7. WHEN the user starts or stops a camera mode, resets the view or activates a Focus_Target, THE Playback_Module SHALL announce the result in the Live_Region once per user action, and SHALL announce nothing on a pan, rotate, tilt or zoom step or on any frame.
8. THE Scene_Summary SHALL state the Camera_Mode and, in `follow` mode, the Follow_Target class label, its speed and, WHEN known, the road segment name, and, in `focus` mode, the Focus_Target description.
9. WHILE Reduced_Motion is true, THE Camera_Controller SHALL apply every camera change with `jumpTo` or `panBy` with `animate: false`, SHALL call neither `easeTo` nor `flyTo` with a duration, and SHALL apply no smoothing, inertia or look-ahead.
10. THE Playback_Module SHALL read `prefers-reduced-motion: reduce` through `matchMedia` and SHALL update Reduced_Motion when the preference changes while the 3D view is open.
11. THE Playback_Module SHALL provide a toggle button named "Reduce camera motion" with `aria-pressed`, which turns Reduced_Motion on for the session, and WHILE the browser reports `prefers-reduced-motion: reduce`, THE toggle SHALL show as pressed and disabled with the text "Your system asks for reduced motion."
12. THE Camera_Controller SHALL write center, zoom, bearing and pitch to Shared_View_State on `moveend` and before the Playback_Module unmounts its layers (extends 1.5), and not on every frame, and IF the Map_Provider or criteria 2 and 3 clamp a value, THEN THE Camera_Controller SHALL write the clamped value (extends 1.3).
13. WHEN the 3D view mounts, THE Camera_Controller SHALL start in `free` mode, and `follow` and `focus` states SHALL not be stored in Shared_View_State, so that returning from 2D never resumes a follow.
14. FOR ALL camera views inside Study_Area_Bounds and all sequences of free-camera operations in 3D, switching to 2D and back to 3D SHALL reproduce the last written center, zoom and bearing within `CAMERA_CENTER_TOLERANCE_DEG` and `CAMERA_BEARING_TOLERANCE_DEG`, and a pitch equal to the last written pitch when that pitch is at least `ENTRY_PITCH_MIN_DEGREES` and `ENTRY_PITCH_DEGREES` otherwise (property test).
15. THE Camera_Controller SHALL never call the Simulation_Clock, never change the Label_Bar slot and never write to vehicle instance matrices, so that the clock snapshot, the `LIVE` or `REPLAY` label and the vehicle positions are identical before and after any camera operation.
16. THE Playback_Module SHALL render every quoted string in this requirement and in Requirements 22 and 23 from the Message_Catalog `playback` namespace, with an `es-MX` value for each `en-US` key and no phrase from the Banned_Wording_List.
17. (Agreed UX, pointer controls.) THE Camera_Controller SHALL map pointer input as follows: primary-button drag or one-finger trackpad drag orbits (bearing and pitch), right-button drag or Shift-drag pans, scroll or trackpad pinch zooms, and double-click or double-tap on the map centers the camera on the clicked ground point, keeping zoom, bearing and pitch, clamped to Study_Area_Bounds, with `easeTo` of at most `CAMERA_EASE_DURATION_MS` or `jumpTo` while Reduced_Motion is true. The default MapLibre double-click zoom is turned off for this purpose. Every pointer operation has a keyboard or button equivalent in criteria 4 and 5.
18. (Camera smoothing time.) THE Camera_Controller SHALL drive every smoothing, ease and follow computation from the real (wall-clock) frame delta, capped at `CAMERA_MAX_DT_SECONDS` per frame, and SHALL NOT use the Simulation_Clock's scaled delta. The only inputs the camera takes from the clock are the clock time (to sample the Interpolator) and the playback speed multiplier (Requirement 22 criterion 4).
19. (Camera stays interactive while paused.) WHILE the Simulation_Clock is paused, THE Camera_Controller SHALL keep every pointer, keyboard, button, preset and follow-convergence operation active, and a camera operation SHALL NOT start, stop or seek the clock.
20. THE Camera_Panel SHALL provide a preset control named "Camera presets" with the four options "Overview", "Street level", "Top-down" and "Follow", each a native `<button>` with its own accessible name. "Overview" frames the Study_Area_Bounds at `PRESET_OVERVIEW_PITCH_DEGREES` and bearing 0. "Street level" sets pitch `PRESET_STREET_PITCH_DEGREES` (inside Pitch_Limits) and zoom `PRESET_STREET_ZOOM` at the current center. "Top-down" sets pitch 0 and bearing 0. "Follow" behaves as "Follow nearest vehicle" and is disabled with the text "No vehicle to follow at this simulation time." when no vehicle is visible. A preset moves the camera only after a user action, with `easeTo` of at most `CAMERA_EASE_DURATION_MS` or `jumpTo` while Reduced_Motion is true, and is announced once (criterion 7).
21. (Visual polish, P1.) THE Vehicle_Layer SHALL draw each vehicle with a smoothed visual heading that is a pure function of the clock time: the circular mean, along the shortest arc, of the Interpolator headings over the preceding `HEADING_SMOOTH_WINDOW_SECONDS` of simulation time, so that a heading change at a corner is spread over that window instead of stepping. The smoothed heading SHALL change no vehicle position, SHALL lie between the smallest and largest heading of the window along the shortest arc (no overshoot), SHALL equal the raw heading for a constant-heading window, SHALL be identical after a seek to the same time, and SHALL NOT alter the decoded `headingDeg` or any value in the Scene_Summary (3.3 remains). It is visual only, and the exact heading in the data stays the source of truth.
22. WHEN the user ends `follow` by dragging or panning (Requirement 22 criterion 8), THE Camera_Panel SHALL show a visible "Resume follow" button next to the camera controls, and WHEN the user activates it, THE Camera_Controller SHALL re-enter `follow` on the same Follow_Target if the Interpolator still has it at the clock time, with the follow view of Requirement 22 criterion 7, and otherwise SHALL hide the button and announce "The followed vehicle left the scene." The button SHALL be hidden in `follow` mode, after "Stop following" or Escape, and after a seek that removes the target.
23. (Realism, P2, only if it fits.) WHERE the measured fps budget of Requirement 6 allows, lighting and shadows MAY be added to the Vehicle_Layer as a realism option. It is a consideration, not a requirement: no lighting or shadow work SHALL start before a measurement on the Benchmark_Machine shows the budget holds with it on (Assumptions A-30), and the default SHALL stay off until that number is recorded.

### Requirement 22: Follow a vehicle and focus on the action (REQ-3D-PLAYBACK-22, P1)

**User Story:** As a planner, I want the camera to follow one vehicle, and one button that glides to the busiest part of the replay and says why, so that I can find where the simulated traffic piles up without searching the whole map and without the camera ever moving on its own.

#### Acceptance Criteria

1. WHEN the user activates "Follow nearest vehicle" or presses V, THE Camera_Controller SHALL set the Follow_Target to the visible vehicle nearest to the map center at the clock time, with ties broken by ascending `vehicleId`, and enter `follow` mode.
2. WHEN the user clicks the canvas in `free` mode and a visible vehicle lies within `VEHICLE_PICK_RADIUS_PIXELS` of the click in screen space, THE Camera_Controller SHALL set the nearest such vehicle as the Follow_Target and enter `follow` mode.
3. WHILE Camera_Mode is `follow`, THE Camera_Controller SHALL read the Follow_Target position and `headingDeg` from the Interpolator at the clock time, and SHALL read no position from a rendered mesh.
4. WHILE Camera_Mode is `follow` and Reduced_Motion is false, THE Camera_Rig SHALL move the camera focus toward the target with the factor `1 - exp(-rate × dt)`, where `dt` is the real (wall-clock) frame delta in seconds capped at `CAMERA_MAX_DT_SECONDS` (Requirement 21 criterion 18), never the clock's scaled delta, and `rate = followRateForSpeed(speedMultiplier)` rises from `FOLLOW_RATE_AT_1X` at speed 1 (gentle) to `FOLLOW_RATE_AT_16X` at speed 16 (tighter), interpolated linearly on `log2(speed)` and clamped outside 1 to 16. THE Camera_Rig SHALL use no constant per-frame blend factor, and the target position SHALL be the Interpolator position at the clock time (criterion 3).
5. THE Camera_Rig SHALL move the focus only by the part of the target's offset that exceeds the Deadzone half-extents of `FOLLOW_DEADZONE_METERS` on each axis.
6. THE Camera_Rig SHALL offset the focus ahead of the target along its frame `headingDeg` by at most `FOLLOW_LOOKAHEAD_MAX_METERS`, eased with the same smoothing, and SHALL use an offset of zero while the target speed is below `STOPPED_SPEED_MPS`.
7. WHEN `follow` starts, THE Camera_Controller SHALL place the camera behind and above the Follow_Target: bearing equal to the target heading, pitch `FOLLOW_PITCH_DEGREES` (inside `FOLLOW_PITCH_MIN_DEGREES` to `FOLLOW_PITCH_MAX_DEGREES`, 45 to 60) and the zoom unchanged, with `easeTo` of at most `CAMERA_EASE_DURATION_MS` or `jumpTo` while Reduced_Motion is true. WHILE Camera_Mode is `follow` and Reduced_Motion is false, THE Camera_Rig SHALL turn the bearing toward the target heading at no more than `FOLLOW_MAX_ROTATION_DEG_PER_SECOND` of wall time (so a junction turn is followed gradually), SHALL never apply roll, SHALL change the pitch and zoom only on a user action, and SHALL limit the camera's vertical (terrain height) motion with a speed cap `FOLLOW_MAX_VERTICAL_SPEED_MPS` and an acceleration cap `FOLLOW_MAX_VERTICAL_ACCEL_MPS2`. WHILE Reduced_Motion is true, the bearing SHALL stay as set at the start of follow. A user zoom (scroll, keys or buttons) and a keyboard rotate or tilt SHALL keep following with the new value.
8. WHEN the user drags to orbit or pans by pointer, or pans by a pan key or button, while following, THE Camera_Controller SHALL return to `free` mode and the Camera_Panel SHALL show the "Resume follow" button (Requirement 21 criterion 22).
9. WHEN the user seeks or scrubs the clock, THE Camera_Controller SHALL cut to the target with `jumpTo` and reset the smoothing state, with no glide. WHEN the clock steps so that the Follow_Target moves more than `FOLLOW_SNAP_DISTANCE_METERS` from the camera focus, THE Camera_Controller SHALL cut the same way. The camera SHALL not sweep across the map in either case.
10. WHEN the Interpolator omits the Follow_Target at the clock time, THE Camera_Controller SHALL return to `free` mode, keep the camera where it is and announce "The followed vehicle left the scene." in the Live_Region.
11. WHILE Camera_Mode is `follow` and Reduced_Motion is true, THE Camera_Controller SHALL re-center on the target with `jumpTo` only when the target leaves the Deadzone, at most once per wall second, with no Look_Ahead.
12. THE Camera_Controller SHALL start `follow` and `focus` only from a user action, and SHALL move the camera on its own in no other case.
13. THE Focus_Ranker SHALL read only the validated `EdgeMetrics` document (A-18), the roads artifact geometry and the track window at the clock time, with no new contract and no value computed by a model or invented.
14. THE Focus_Ranker SHALL rank `busiestEdge` targets by descending `occupancyPercent` and `slowestEdge` targets by ascending `meanSpeedMps`, over the edges that have a value, breaking ties by ascending `edgeId`.
15. THE Focus_Ranker SHALL form `stoppedCluster` targets from Stopped_Vehicles at the clock time that lie within `STOPPED_CLUSTER_RADIUS_METERS` of each other, keep clusters of at least `STOPPED_CLUSTER_MIN_VEHICLES` vehicles, rank them by descending vehicle count and break ties by ascending smallest `vehicleId`.
16. WHERE a `stoppedCluster` lies within `CLUSTER_EDGE_SNAP_METERS` of an edge of the roads artifact, THE Focus_Ranker SHALL name that edge as "near", and otherwise THE Focus_Ranker SHALL give no edge name.
17. THE Focus_Panel SHALL be one native `<button>` named "Show busiest area" with a reason line beside it, and SHALL list no per-kind target lists. It is opt-in: THE Camera_Controller SHALL move the camera to a Focus_Target only after the user activates it (criterion 12).
18. WHEN the user activates "Show busiest area" or presses G, THE Camera_Controller SHALL pick the first `stoppedCluster` at the clock time when one exists, otherwise the first `slowestEdge`, otherwise the first `busiestEdge`, and SHALL frame that target's extent inside Study_Area_Bounds, keeping bearing and pitch, with a glide of `FOCUS_GLIDE_DURATION_MS` (about 1.5 s) through `easeTo`, or a `jumpTo` cut while Reduced_Motion is true. Activation SHALL end `follow` mode and SHALL be announced once (21.7).
19. WHEN a `busiestEdge` or `slowestEdge` target is activated, THE Playback_Module SHALL set `selectedFeature` in Shared_View_State to that edge, so that the highlight (1.4), the Scene_Summary and the 2D view show the same road segment, and a `stoppedCluster` activation SHALL leave `selectedFeature` unchanged.
20. AFTER the user activates "Show busiest area", THE Focus_Panel SHALL show the reason for the chosen target in the reason line, in the words of the target kind: "Most stopped vehicles at this simulation time, simulated" for a `stoppedCluster`, "Slowest average speed, simulated" for a `slowestEdge` and "Highest occupancy, simulated" for a `busiestEdge`. Beneath it THE Focus_Panel SHALL show the road segment name or ID, the value with its unit, the scope ("Whole-run average, synthetic demand" for an edge target, "At this simulation time" for a cluster) and the `runId` and network revision as provenance. The reason line SHALL stay until the user moves the camera or activates the button again.
21. IF the run has no validated per-edge metrics and no cluster meets criterion 15 at the clock time, THEN THE Focus_Panel SHALL disable "Show busiest area" with the text "Per-road-segment metrics are not available for this run."
22. IF no cluster meets criterion 15 at the clock time but edge metrics exist, THEN "Show busiest area" SHALL use the edge fallback of criterion 18 and the reason line SHALL name the edge reason, so that it never claims stopped vehicles that are not there.
23. FOR ALL step sizes of at most `CAMERA_MAX_DT_SECONDS` that split the same total `dt` with a constant target and a constant speed multiplier, THE Camera_Rig smoothing SHALL return the same focus within 1e-9 metres, `followRateForSpeed` SHALL be non-decreasing in the speed multiplier and equal `FOLLOW_RATE_AT_1X` and `FOLLOW_RATE_AT_16X` at 1 and 16, and FOR ALL targets, speeds and headings the converged Camera_Rig center SHALL stay within `FOLLOW_DEADZONE_METERS` plus `FOLLOW_LOOKAHEAD_MAX_METERS` of the target on each of the east and north axes, except where Study_Area_Bounds clamp it, and SHALL leave bearing, pitch and zoom unchanged, with every pitch inside Pitch_Limits and every center inside Study_Area_Bounds (property tests).
24. FOR ALL inputs, THE Focus_Ranker SHALL return every target value, `edgeId` and `vehicleId` from its inputs only, in a total order that does not depend on input order, with a repeated call on the same input returning an equal result (property test).
25. FOR ALL follow bearing sequences with generated target headings, `dt` values of at most `CAMERA_MAX_DT_SECONDS` and any speed multiplier, THE Camera_Rig bearing step SHALL be at most `FOLLOW_MAX_ROTATION_DEG_PER_SECOND × dt` along the shortest arc, SHALL converge to the target heading on a constant heading, SHALL change by zero when Reduced_Motion is true, and the vertical offset SHALL respect `FOLLOW_MAX_VERTICAL_SPEED_MPS` and `FOLLOW_MAX_VERTICAL_ACCEL_MPS2` (property test).
26. FOR ALL heading sequences, THE smoothed vehicle heading of Requirement 21 criterion 21 SHALL lie on the shortest arc between the smallest and largest window heading, SHALL equal the raw heading for a constant window, and SHALL be unchanged by a repeated call or by a seek to the same time (property test).

### Requirement 23: Ambient pedestrians, decorative and not simulated (REQ-3D-PLAYBACK-23, P1)

**User Story:** As a user replaying a run, I want small walking figures on the streets so that the scene feels lived in, and I want the screen to say plainly that they are decoration, so that I never read them as simulated or observed pedestrians.

#### Acceptance Criteria

1. THE Pedestrian_Layer SHALL be a MapLibre custom layer separate from the Vehicle_Layer, with the ID `simtj-pb-pedestrians`, `renderingMode: '3d'`, drawn in the map's WebGL2 context, with no second canvas or context.
2. THE Pedestrian_Layer SHALL draw Ambient_Pedestrians as instanced low-poly walking figures with a walk animation, using at most 3 `InstancedMesh` objects, so that draw calls do not grow with the number of figures.
3. THE Pedestrian_Layer SHALL compute each figure's position, heading and walk-cycle phase as a pure function of the Pedestrian_Seed, the Pedestrian_Path and the Pedestrian_Time of criterion 25, which follows the Simulation_Clock, so that a paused clock freezes the figures and a seek moves them to the same state every time.
4. THE Playback_Core SHALL derive the Pedestrian_Seed from the `runId` string only, and SHALL generate Pedestrian_Paths and phases from that seed with a seeded generator, with no `Math.random`, no system time and no input from the frame rate.
5. THE Playback_Core SHALL build each Pedestrian_Path from one sidewalk line (a feature of kind `sidewalk`) of the Sidewalks_Artifact of the run's network revision, with no offset, and SHALL walk it forward and back at `PEDESTRIAN_WALK_SPEED_MPS`. It SHALL pick lines with the seeded generator over the feature IDs sorted ascending, so the pick does not depend on input order. WHEN no usable sidewalk line exists (the revision has no `sidewalks` artifact because its manifest lacks the role or is a 1.0.x manifest, the artifact failed to load or validate under criterion 28, or no line is at least `PEDESTRIAN_MIN_EDGE_METERS` long), THE Playback_Core SHALL instead build each Pedestrian_Path from one edge centerline of the roads artifact, offset sideways by `PEDESTRIAN_SIDEWALK_OFFSET_METERS` to the right or the left of the travel direction as the seeded generator decides (the Centerline_Fallback, A-34), and the plan SHALL record which of the two it used.
6. THE Playback_Core SHALL create at most `MAX_AMBIENT_PEDESTRIANS` figures and at most `PEDESTRIANS_PER_KILOMETER` per kilometre of the roads artifact edge length, and a lower cap SHALL yield a subset of the figures of a higher cap for the same `runId` and roads artifact.
7. THE Pedestrian_Layer SHALL take as input only the `runId`, the roads artifact geometry, the Pedestrian_Time, the clock playback speed multiplier (only to advance Pedestrian_Time), the map zoom (only for the fade of criterion 26), the density cap, the terrain heights from Height_Placement and Reduced_Motion, and SHALL take no vehicle position, speed, signal state, edge metric or telemetry, so that the figures do not react to traffic.
8. THE Playback_Module SHALL pass no Ambient_Pedestrian to the Scene_Summary vehicle counts, the Congestion_Layer, the Focus_Ranker, the `decideVisibleCount` input, the benchmark vehicle counts, the logs beyond the count of criterion 17, the App_Event_Bus or any metric, and the Playback_Core pedestrian modules SHALL import none of the Interpolator, track window, Vehicle_Grouper or view-model modules, enforced by an ESLint `no-restricted-imports` rule that fails `pnpm lint`.
9. WHILE the Pedestrian_Layer is on, THE Playback_Module SHALL show the Pedestrian_Label "Ambient pedestrians, not simulated" as persistent text over the 3D view, and SHALL show the same text in the Scene_Summary with the figure count, separate from the vehicle counts.
10. THE Pedestrian_Toggle SHALL be a native `<button>` with `aria-pressed`, the visible name "Ambient pedestrians (decorative)", and a default of off for every Role, which the session keeps in memory only and writes to no storage API.
11. THE Pedestrian_Toggle SHALL be available to every Role that holds `run.replay`, and SHALL be disabled with the text "Ambient pedestrians are not available for this run." WHEN the roads artifact is not loaded or has no edge long enough for a figure.
12. THE Pedestrian_Layer SHALL be mounted only while the Vehicle_Layer shows a Replayable_Run in `REPLAY` mode, and SHALL be removed when the mode becomes `LIVE`, the run is not replayable or the Playback_Module shows an error (extends 7.4).
13. WHILE Reduced_Motion is true, THE Pedestrian_Layer SHALL draw each figure at its simulation-time-zero position and phase and SHALL not move or animate it.
14. THE Pedestrian_Layer SHALL be non-interactive: not pickable, not in the tab order, with no Live_Region announcement beyond the toggle action.
15. WHERE terrain is on, THE Pedestrian_Layer SHALL place each figure's base height with Height_Placement and the Elevation_Sampler, reusing the last height when no elevation is loaded (14.12).
16. WHEN the user turns the Pedestrian_Toggle on or off, THE Playback_Module SHALL announce "Ambient pedestrians on, decorative and not simulated." or "Ambient pedestrians off." once in the Live_Region.
17. THE Playback_Module SHALL log category `PLAYBACK_PEDESTRIANS_AUTO_OFF` with `runId`, `count` (the figure count) and `durationMs`, category `PLAYBACK_SIDEWALKS_UNAVAILABLE` under criterion 28, and SHALL log no other pedestrian data.
18. THE benchmark of Requirement 6 SHALL also record fps p50, fps p5 and JS heap with the Pedestrian_Layer off and on at `MAX_AMBIENT_PEDESTRIANS` figures, at 100 and at 300 visible vehicles, on the Benchmark_Machine, and `PERFORMANCE.md` SHALL record each number with its pass or fail against the hypothesis fps p50 ≥ 30 and p5 ≥ 20 at 300 vehicles with figures on (A-33), marked "not measured" until a number exists.
19. IF the measured fps over the last `FPS_WINDOW_SECONDS` seconds of wall time is below `FPS_FALLBACK_THRESHOLD` while the Pedestrian_Layer is on, THEN THE Playback_Module SHALL turn the Pedestrian_Layer off before it applies any vehicle-count reduction under 6.5, show "Ambient pedestrians turned off to keep playback smooth.", announce it once, and log `PLAYBACK_PEDESTRIANS_AUTO_OFF`.
20. WHEN the Pedestrian_Layer is turned off under criterion 19, THE Playback_Module SHALL discard the frame times collected before the turn-off for the 6.5 decision and SHALL keep the layer off until the user turns it on again, with no automatic re-enable.
21. THE Pedestrian_Layer SHALL dispose every geometry, material and texture and its renderer in `onRemove`, rebuild them after a restored context from retained data, and keep `renderer.info.memory` at its pre-mount values after two consecutive replays.
22. FOR ALL `runId` values, roads artifacts and sidewalk line sets (including the empty set), generating Pedestrian_Paths twice SHALL return equal results, also for another input order, every path SHALL be a sidewalk line when the plan reports `SIDEWALKS` and a centerline offset when it reports `CENTERLINE_FALLBACK`, every figure position at any time SHALL lie on its Pedestrian_Path within 1e-6 metres, the figure count SHALL not exceed `MAX_AMBIENT_PEDESTRIANS`, and a lower cap SHALL return a subset of a higher cap (property test).
23. FOR ALL vehicle lists and all ambient figure counts, `buildSceneSummary` SHALL return the same vehicle `perGroup`, `shownCount` and `totalCount`, with the figure count reported only in its separate field (property test).
24. FOR ALL frame-time windows and layer states, THE pedestrian fallback decision SHALL turn the layer off exactly when the layer is on and the window's fps is below `FPS_FALLBACK_THRESHOLD`, and SHALL never turn it on by itself (property test).
25. (Walking at high speed.) THE Playback_Core SHALL define Pedestrian_Time τ as the simulation time of the clock at a seek, scrub or step, and, while the clock plays, SHALL advance τ by `simDelta × min(1, PEDESTRIAN_MAX_VISUAL_SPEED / speedMultiplier)`, so that at speeds above `PEDESTRIAN_MAX_VISUAL_SPEED` (hypothesis 4) the figures walk at a capped visual speed. WHILE the clock plays at any speed, τ SHALL strictly increase (figures SHALL never be frozen at 8x or 16x), and WHILE the clock is paused τ SHALL not change. This is visual only and SHALL change no vehicle value.
26. (Fade at distance.) THE Pedestrian_Layer SHALL multiply its opacity by `pedestrianOpacity(zoom)`, a pure function that is 0 at or below `PEDESTRIAN_FADE_ZOOM_START`, 1 at or above `PEDESTRIAN_FADE_ZOOM_END`, linear between, so that the figures fade out when the camera is high or at overview zoom. WHEN the opacity is 0, THE Pedestrian_Layer SHALL skip its draw calls. The fade follows the zoom directly, with no time-based animation, so it needs no separate Reduced_Motion rule. The Pedestrian_Label SHALL stay visible while the layer is on, even when the figures are faded out.
27. FOR ALL speed multipliers in the clock's allowed set, simulation deltas and seeks, THE Pedestrian_Time SHALL be non-decreasing between seeks, SHALL equal the clock time at a seek, SHALL advance at no more than `PEDESTRIAN_MAX_VISUAL_SPEED` times the wall rate, and SHALL strictly increase while the clock plays, and `pedestrianOpacity` SHALL be non-decreasing in zoom and bounded in [0, 1] (property test).

28. (Sidewalk data.) THE Playback_Module SHALL request the Sidewalks_Artifact (role `sidewalks`, through the same presigned artifact endpoint as the roads) only when the Pedestrian_Toggle is turned on for a run, never on the default load. It SHALL use the document only when `readSidewalks` accepts it: it parses as `SidewalksFeatureCollection`, carries the run's `networkRevisionId`, has unique feature IDs, and every `hostEdgeId` resolves to an edge of the roads artifact. A 404 means the revision has no sidewalk data (absent). Any other API, network, parse or validation failure means failed. In both cases the Playback_Module SHALL use the Centerline_Fallback, SHALL say so in the Scene_Summary and next to the Pedestrian_Label ("No sidewalk data for this network revision" or "Sidewalk data could not be loaded", each followed by the approximate-position note), and SHALL log `PLAYBACK_SIDEWALKS_UNAVAILABLE` with `runId`, `correlationId` and `httpStatus` only, never a URL. The figures start only after that load has finished, so the plan does not change while it is on.
29. (Approximate positions.) WHILE the Pedestrian_Layer is on and any drawn path has a source other than `OSM_FOOTWAY` (a `DERIVED_OFFSET` or `OSM_SIDEWALK_TAG` sidewalk), THE Playback_Module SHALL show "Sidewalk positions are approximate." in the Scene_Summary and next to the Pedestrian_Label. WHILE the Centerline_Fallback is in use, the notes of criterion 28 take that place, and each says that positions are approximate. These notes are in addition to the Pedestrian_Label text of criterion 9, which stays unchanged and persistent.
30. (Crossings.) THE Playback_Core SHALL build paths only from features of kind `sidewalk`. A feature of kind `crossing` (source `OSM_NODE`) SHALL never become a path, a position or an input of the plan, and the Playback_Module SHALL create no crossing of its own: figures walk their sidewalk line forward and back and do not cross a road.

### Requirement 24: Vehicles drawn from approved 3D models (REQ-3D-PLAYBACK-24, P1)

**User Story:** As a planner replaying a run, I want cars, buses, trucks, motorcycles and bicycles that look like the vehicles they stand for, so that the replay is easier to read than boxes, without the models changing any simulated value.

Governed by ADR-014 (`docs/ARCHITECTURE_V2.md`) and the `maplibre-threejs-overlay` skill. Requirements 2, 3, 14 and 21.21 stay in force except where a criterion below says it amends them.

#### Acceptance Criteria

1. THE Vehicle_Layer SHALL draw every vehicle of a Rendered_Vehicle_Type with a Model_Variant of that type, from the Model_Assets under `assets/vehicles/`, and SHALL load them only when the Vehicle_Layer is added to the map (when 3D playback opens), never at app start, through Vite asset URLs (`?url`) that are hashed and served from the app's own origin.
2. THE Vehicle_Layer SHALL keep rendering in the map's WebGL2 context through the MapLibre `CustomLayerInterface` with no second canvas or context (2.5 unchanged).
3. THE Vehicle_Layer SHALL scale each model to the SUMO vType length of its class (2.8 unchanged: `VTYPE_DEFAULTS` length, `TRANSIT_BUS_LENGTH_METERS` for `bus`), scale its width to the class target width (passenger 1.85 m, taxi 1.8 m, delivery 2.0 m, truck 2.4 m, trailer, coach and bus 2.55 m, motorcycle 0.8 m, bicycle 0.6 m) within 0.6 to 1.6 times the length scale, and scale its height by the length scale clamped into the class height range of `VEHICLE_HEIGHT_RANGE_METERS`.
4. (Amends 2.4.) WHILE models are drawn, THE Vehicle_Layer SHALL draw one `InstancedMesh` per Model_Variant and material primitive, with all meshes of a variant sharing one instance matrix attribute, so that draw calls grow with the variants present and not with the number of vehicles, and SHALL report the draw calls, instances and variants of the last frame through a test hook.
5. THE Vehicle_Layer SHALL give each vehicle a per-instance body colour on its Body_Paint only (a flat paint material is drawn white times the instance colour; a textured paint swaps only the texels that match the model's authored paint texel), SHALL keep glass, lights and tyres in their authored colours, and SHALL keep taxis in their authored colours.
6. FOR ALL `vehicleId` strings and variant counts, THE Model_Variant index and the body colour SHALL be pure functions of the `vehicleId` and the class, in range, and equal on every call, so a vehicle keeps its model and colour for its whole life, across seeks and replays (property test).
7. (Amends 2.9.) THE Vehicle_Layer SHALL keep each Rendered_Vehicle_Type distinguishable without colour: the class size signature (SUMO length, target width and height range) SHALL differ for every pair of classes, verified by a unit test, and the box meshes keep the existing 2.9 test.
8. FOR ALL Model_Variants and positive lengths, THE scaled model SHALL measure exactly that length along the heading and a height inside its class range (property test).
9. FOR ALL forward axes of the Model_Catalogue (`+x`, `-x`, `+z`, `-z` in glTF Y-up), THE forward basis SHALL be a proper rotation that maps the declared nose to scene `+y`, so that `headingDeg` turns the nose as it turns the box meshes (3.3 unchanged) (property test).
10. THE Playback_Module SHALL ship only Model_Assets approved under ADR-014 (CC0 1.0) and listed in `assets/LICENSES.md` with source, author, licence, URL, original file, modifications and an existing licence evidence file, and SHALL ship no model that no Model_Variant draws, verified by a unit test over the files on disk.
11. WHILE the models load, THE Vehicle_Layer SHALL draw the Box_Fallback. (Amended by 26: the Loading_Overlay covers the map instead of the 400 ms status text.)
12. IF a model fails to load or to bake, THEN THE Vehicle_Layer SHALL draw the other variants of that class, or the Box_Fallback for a class with none, and THE Playback_Module SHALL log category `PLAYBACK_MODELS_UNAVAILABLE` with `runId`, `correlationId`, the failed `count` and `durationMs`; a complete load SHALL log `PLAYBACK_MODELS_LOADED` with the loaded `count` and `durationMs`. No URL or error text is logged.
13. THE Vehicle_Layer SHALL keep the Generic_Mesh box for a `vehicleType` that is not a Rendered_Vehicle_Type (2.10 unchanged), the terrain base height of Height_Placement (14.10 to 14.12 unchanged) and the smoothed visual heading (21.21 unchanged).
14. THE Vehicle_Layer SHALL dispose every geometry, material and texture of the models in `onRemove`, including on context loss, and SHALL return `renderer.info.memory` to zero geometries and textures after removal.
15. THE Playback_Module SHALL load the Model_Assets with no Draco, meshopt or KTX2 decoder, and SHALL decode textures embedded in a GLB through an `<img>` element (allowed by the deployed `img-src blob:`) instead of `fetch()` of a `blob:` URL (not allowed by the deployed `connect-src`), so that no Content-Security-Policy change is needed (A-45).

### Requirement 25: Ambient people and pets drawn from approved 3D models (REQ-3D-PLAYBACK-25, P1)

**User Story:** As a user replaying a run, I want the ambient figures to look like a mix of real people, some walking a dog, so that the street feels lived in, while the screen keeps saying that they are decoration.

Requirement 23 stays in force except where a criterion below says it amends it.

#### Acceptance Criteria

1. THE Pedestrian_Layer SHALL draw Ambient_Pedestrians with the 28 MakeHuman people under `assets/people/` and dogs with the Quaternius dog under `assets/animals/`, and SHALL load them only when the Pedestrian_Toggle turns the layer on, and then only the people of the run's subset (criterion 4) and the dog only when the plan has a Dog_Walker.
2. (Amends 23.2.) WHILE models are drawn, THE Pedestrian_Layer SHALL animate the figures from a Bone_Texture per model with instanced skinning in the vertex shader: one `InstancedMesh` per Model_Variant and material primitive, a per-instance clip row and cycle phase, plus one mesh per dog primitive and one line mesh for all leashes, so that draw calls are bounded by the variants and do not grow with the figure count. No skeleton or animation mixer runs per figure or per frame.
3. THE Playback_Core SHALL choose each figure's person, clip, tints and Dog_Walker flag from the Pedestrian_Seed and the figure index only, from a seeded stream separate from the path stream of 23.4, so that the appearance adds no randomness of its own and moves no path.
4. THE Playback_Core SHALL pick `PEDESTRIAN_VARIANTS_PER_RUN` (12) people per run from the seed, independent of catalogue order, with at least one adult, so the draw calls and downloaded bytes stay bounded.
5. THE Playback_Core SHALL walk each figure at the measured `nativeSpeedMps` of its clip (`Walk` or `WalkSlow` from `people.manifest.json`) times its height scale, and SHALL advance the walk-cycle phase by the distance walked over the clip's stride, so the feet do not slide; the capped visual speed of 23.25 applies unchanged at 8x and 16x.
6. THE Pedestrian_Layer SHALL tint the `top`, `bottom`, `shoes` and `hair` slots per figure from curated palettes by moving the authored colour toward the tint (a lerp with a per-slot strength, keeping the texture's shading), never by a plain multiply, and SHALL keep skin, eyes and brows authored; elder figures take grey hair.
7. THE Playback_Core SHALL make `PEDESTRIAN_DOG_WALKER_FRACTION` (8%) of adult figures Dog_Walkers, and THE Scene_Summary SHALL count the dogs apart from the people and from every vehicle count ("Ambient pets, not simulated: {count}").
8. FOR ALL path bearings, away sides and walking directions, THE dog of a Dog_Walker SHALL stand within 1 m of the walker, on the side of the path away from the road (the `L`/`R` side of a derived sidewalk, the seeded side otherwise), and keep that physical side when the walker turns round, with a leash drawn from the walker's hand bone on that side to the dog's neck bone (property test).
9. (Amends A-33.) `MAX_AMBIENT_PEDESTRIANS` SHALL be 600; the per-kilometre cap of 23.6 still applies.
10. THE Playback_Module SHALL ship the people and the dog under the same licence rule as 24.10.
11. WHILE the people and dog load, THE Pedestrian_Layer SHALL draw no figure, and THE Loading_Overlay of 26.2 covers the map meanwhile (amends 24.11); the Pedestrian_Label stays visible while the layer is on.
12. IF a person fails to load, THEN THE Pedestrian_Layer SHALL draw its figures with another loaded person in neutral tints; IF no model loads, THEN it SHALL draw the plain figures of Requirement 23; both log as in 24.12.
13. THE Pedestrian_Layer SHALL keep the zoom fade (23.26), the fps auto-off (23.19, 23.20), determinism from the `runId` (23.4), the isolation lint (23.8), the Pedestrian_Label text (23.9), disposal and memory return (23.21), and SHALL draw only figures that project within the viewport plus a margin.

### Requirement 26: Loading overlay while the replay and the 3D models load (REQ-3D-PLAYBACK-26, P1)

**User Story:** As a planner opening a replay, I want a clear loading dialog over the map until the replay data and the 3D models are ready, so that I never watch boxes turn into vehicles or figures pop in, and I can see that the wait is real.

Amends 24.11 and 25.11: the status text "Loading 3D models…" after 400 ms is replaced by the Loading_Overlay below. Truthfulness: the dialog says "Simulated traffic · Replay" and its flavour lines claim nothing about real data.

#### Acceptance Criteria

1. WHEN 3D playback opens a replay, THE Loading_Overlay SHALL cover the map until (a) the chunk for the current time is decoded and (b) the vehicle model library finished, loaded or failed, and THE Simulation_Clock SHALL not advance while it covers the map (`setHeld`, independent of the chunk loader's `setBlocked`). LIVE mode SHALL NOT be gated by vehicle models. A seek SHALL NOT show the dialog: the replay-data step is latched once done and the existing "Loading replay data" state stays.
2. WHEN the Pedestrian_Toggle turns the layer on, THE Loading_Overlay SHALL cover the map in compact form until the run's people subset and the dog (when the plan has a Dog_Walker) finished loading or failed.
3. THE Loading_Overlay SHALL list the steps "Replay data", "Vehicles" and, when toggled, "People and pets", each `pending`, `in progress`, `done` or `failed`, with the bytes as "x.x of y.y MB" (decimal MB), or "x.x MB" when the total is unknown.
4. THE displayed progress SHALL be a determinate bar driven by bytes actually read (the response body stream of the chunk, GLTFLoader's progress events), with totals from `models.manifest.json` and the chunk `Content-Length` (unknown when absent or encoded). It SHALL never show 100% before every step is done or failed and SHALL never be driven by a timer.
5. IF an unfinished step has no known total, THEN THE bar SHALL be indeterminate (no `aria-valuenow`) and keep its last value.
6. FOR ALL histories in which steps only advance, THE displayed progress SHALL be non-decreasing and SHALL equal 1 exactly when every step is `done` or `failed` (property test).
7. IF the vehicle or people models fail, THEN THE dialog SHALL stop waiting for them, the boxes or plain figures SHALL be drawn, and THE Playback_Module SHALL show "3D models could not be loaded. Showing simple shapes." as a non-blocking line and one announcement. IF the replay data fails, THEN the existing error behaviour applies and the dialog closes.
8. AFTER 8 s THE dialog SHALL offer "Show now", which closes it (focus returns to the map region) while loading continues.
9. THE dialog SHALL be `role="dialog"` with `aria-modal="false"`, SHALL set `aria-busy` on the map region, SHALL not trap focus, SHALL give its progress bar `role="progressbar"` with `aria-valuemin`, `aria-valuemax`, `aria-valuenow` (when determinate) and `aria-valuetext`, SHALL make one announcement at its start and one at its end and none per flavour line, SHALL show a visible focus ring on "Show now", and SHALL have zero serious or critical axe violations in en-US and es-MX.
10. THE dialog SHALL show a SimTJ City title, the subline "Simulated traffic · Replay", and one of 12 to 16 flavour lines that changes every 2.5 s in an order that is a pure function of the `runId` (property test).
11. WHILE Reduced_Motion is effective, THE dialog SHALL show a static indicator, no spin or pulse and no transition, and SHALL change the flavour text without animation.
12. THE dialog SHALL use a light, semi-transparent surface (`bg-map-overlay` at 85% and 90%, with a small blur) from the shared Tailwind tokens, no inline style, and all its strings SHALL come from the playback catalog in en-US and es-MX.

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
- A-31: Camera starting values are hypotheses to tune in use, held as Playback_Core constants: `CAMERA_PITCH_MIN_DEGREES` 0, `CAMERA_PITCH_MAX_DEGREES` 70, `CAMERA_PAN_STEP_VIEWPORT_FRACTION` 0.2, `CAMERA_ROTATE_STEP_DEGREES` 15, `CAMERA_PITCH_STEP_DEGREES` 5, `CAMERA_ZOOM_STEP` 0.5, `CAMERA_EASE_DURATION_MS` 600, `FOLLOW_RATE_AT_1X` 3 per second and `FOLLOW_RATE_AT_16X` 10 per second (replacing a single `FOLLOW_SMOOTHING_RATE`), `CAMERA_MAX_DT_SECONDS` 0.1, `FOLLOW_PITCH_DEGREES` 55 with `FOLLOW_PITCH_MIN_DEGREES` 45 and `FOLLOW_PITCH_MAX_DEGREES` 60, `FOLLOW_MAX_ROTATION_DEG_PER_SECOND` 30, `FOLLOW_MAX_VERTICAL_SPEED_MPS` 6, `FOLLOW_MAX_VERTICAL_ACCEL_MPS2` 4, `FOCUS_GLIDE_DURATION_MS` 1500, `PRESET_OVERVIEW_PITCH_DEGREES` 30, `PRESET_STREET_PITCH_DEGREES` 70, `PRESET_STREET_ZOOM` 18, `HEADING_SMOOTH_WINDOW_SECONDS` 0.6, `FOLLOW_DEADZONE_METERS` 8, `FOLLOW_LOOKAHEAD_MAX_METERS` 15, `FOLLOW_SNAP_DISTANCE_METERS` 200, `VEHICLE_PICK_RADIUS_PIXELS` 24, `STOPPED_SPEED_MPS` 0.5, `STOPPED_CLUSTER_RADIUS_METERS` 20, `STOPPED_CLUSTER_MIN_VEHICLES` 3, `CLUSTER_EDGE_SNAP_METERS` 10 and `FOCUS_LIST_SIZE` 5. The 1.2 entry pitch of 60 degrees stays inside the pitch range. Superseded by the agreed UX (2026-11): follow now places the camera behind and above the vehicle and turns the bearing toward the heading, because a chase camera that never turns loses the vehicle at corners. The motion-sickness risk that `game-camera-systems` names is handled by the rotation-rate cap, no roll, the vertical speed and acceleration caps, the small Deadzone, user-only start, cut on seek, and no bearing following under Reduced_Motion. Whether 30 degrees per second is comfortable is a hypothesis for the comfort check (task 45).
- A-32 (resolved, OQ-1): All camera smoothing uses the real (wall-clock) frame delta, capped per frame at `CAMERA_MAX_DT_SECONDS`, not the clock's scaled delta. The `game-camera-systems` adapter says to drive follow from the clock `dt`; this spec deliberately overrides that for the camera. A scaled `dt` would make the camera snap at 16x, and while paused it would never converge. The follow rate scales with the speed multiplier through `followRateForSpeed` (gentle at 1x, tighter at 16x) so that the camera keeps up with faster vehicles. The follow target is the interpolated vehicle position at the clock time, so the camera stays a presentation of clock state and feeds nothing back into it. Seek and scrub cut. The camera stays interactive while paused.
- A-33: Pedestrian starting values are hypotheses: `MAX_AMBIENT_PEDESTRIANS` 300, `PEDESTRIANS_PER_KILOMETER` 12, `PEDESTRIAN_WALK_SPEED_MPS` 1.3, `PEDESTRIAN_SIDEWALK_OFFSET_METERS` 5.0. The default of the Pedestrian_Toggle is off. Reasons: the figures have no data behind them and so need the least chance of being read as observed pedestrians (product.md rules 1 and 2), and their frame cost is not measured yet. The default may change to on in a later PR that cites the recorded numbers of Requirement 23 criterion 18, the same rule as A-15 for terrain.
- A-34 (amended 2026-11, sidewalk-geometry P-1): The roads artifact holds edge centerlines and no sidewalk geometry. Since manifest 1.1.0 a network revision may also list a `sidewalks` artifact (`SidewalksFeatureCollection`, DC-46), written by `geo-agent`. Pedestrian_Paths walk its `sidewalk` lines when present (criterion 5). Those lines are still not surveyed: the committed Zona Río reference holds 1,089 `DERIVED_OFFSET` and 244 `OSM_SIDEWALK_TAG` lines and no `OSM_FOOTWAY` line, so every figure there is on an approximate position and the note of criterion 29 shows. A revision built before 1.1.0 never gains the artifact (its manifest is immutable); for it, and whenever the artifact fails to load or validate, Pedestrian_Paths stay centerlines shifted sideways by a fixed offset. They may cross buildings on wide or curved roads, and the label says they are decoration. The fallback is disclosed, not silent (criterion 28). The roads artifact still has no road class, so the fallback cannot skip motorway-class edges.
- A-35: Edge targets of Requirement 22 are whole-run averages (A-18), so "busiest" and "slowest" mean the whole run, not the clock time. The time-local view comes only from Stopped_Vehicle clusters. A time-resolved edge ranking needs the optional contract request X-15. The trajectory frames carry no edge or lane ID (A-04), so a cluster is attributed to an edge only by nearest-edge snapping, shown as "near"; X-16 would remove the heuristic.
- A-36 (resolved, OQ-2): Ambient figures keep walking at 8x and 16x and are never frozen, but their visual speed is capped by Pedestrian_Time (Requirement 23 criterion 25, `PEDESTRIAN_MAX_VISUAL_SPEED` 4), so they do not sprint. Pedestrian_Time equals the clock time at every seek, scrub or step, so those stay deterministic; between seeks it can lag the clock at 8x and 16x. This is a visual rule and the figures are still decoration. Figures also fade out when the camera is high (criterion 26, `PEDESTRIAN_FADE_ZOOM_START` 14.5 and `PEDESTRIAN_FADE_ZOOM_END` 16, hypotheses).
- A-37: The in-module "Reduce camera motion" control can only add reduction. The system `prefers-reduced-motion: reduce` setting always wins, so the control shows pressed and disabled while it is set. Reduced_Motion applies to the camera and the pedestrian animation only; it does not change simulation speed, which the user sets with the speed control.
- A-38 (ADR-014, human approval 2026-11-22): Approved Model_Assets are the Kenney Car Kit picks, the Quaternius bus, school bus (drawn as the coach) and two bicycles, the 14 vehicles of `vehicles2.json` with `recommended: true` (including `alicecassie-motorcycle`, `rgsdev-bus` as the coach and a second city bus, and `rgsdev-truck-with-trailer` as the trailer), the 28 MakeHuman people and the Quaternius dog. Every file is CC0 1.0. Not approved: the other `vehicles2` candidates, every CC-BY candidate and the chibi people of round one, which are removed. A-21 is superseded for 3D: a motorcycle model now exists.
- A-39: Models load lazily, never at app start: vehicles when the Vehicle_Layer is added, people and the dog when the Pedestrian_Toggle turns on. The GLBs are separate hashed files fetched on demand from the app's origin, not bundled into JavaScript. While vehicle models load, the boxes are drawn, so no vehicle is ever hidden by a load.
- A-40: Sizes are not measured on real vehicles: the class target widths are the request of the product owner, the height ranges are plausible values per class (passenger 1.35 to 1.95 m, truck 2.5 to 3.6 m, bus 2.9 to 3.3 m, …). The dog is drawn about 0.9 m nose to tail (`DOG_SCALE` 0.105 per model unit) with a 1.8 m gait cycle; both are visual hypotheses.
- A-41 (method for animated figures): instanced skinning from a Bone_Texture was chosen over one shared animated skeleton per variant. A shared skeleton would put every figure of a variant in the same pose (or need one mixer and skeleton per figure, which scales with the count); the Bone_Texture gives each instance its own phase for one texture fetch per bone per vertex, bakes once on load, and runs no animation on the CPU per frame. Computed from the catalogue (not a GPU measurement): a person's Bone_Texture is 212 texels wide (53 bones × 4) by its Walk + WalkSlow frames, RGBA float, 151,671 bytes on average; all 28 together are 4,246,784 bytes and a run's 12 about 1.8 MB, the dog 76,800 bytes. A vertex animation texture of positions was rejected because its size grows with the vertex count (about 7,500 triangles per person).
- A-42: The model and colour of a vehicle are a hash of its `vehicleId`; the person, clip and tints of a figure come from the Pedestrian_Seed. Neither uses `Math.random`, time or the frame rate.
- A-43: Box_Fallback on failure: the model path never hides a vehicle or blocks the replay. A failed variant is skipped; a class with no loaded model keeps its box; a failed person borrows another loaded person in neutral tints.
- A-44: `MAX_AMBIENT_PEDESTRIANS` rises from 300 to 600 (A-33 amended). The per-kilometre density, the fps auto-off and the off-by-default toggle are unchanged. The fps cost of 600 skinned figures is not measured yet.
- A-45 (CSP): the deployed policy (`infrastructure/cdk/lib/csp.ts`) has `connect-src 'self' …` without `blob:` and `img-src 'self' data: blob: …`. GLTFLoader's default ImageBitmapLoader reads a GLB's embedded images with `fetch(blob:…)`, which that `connect-src` blocks; a browser test shows the violation. The Playback_Module therefore registers a GLTFLoader plugin that decodes embedded images with TextureLoader (an `<img>`, allowed by `img-src blob:`). No shipped file uses Draco, meshopt or KTX2, so no `'wasm-unsafe-eval'` is needed. No CSP change is requested; adding `blob:` to `connect-src` would allow the faster ImageBitmap path and is optional.
- A-46: The Pedestrian_Label stays "Ambient pedestrians, not simulated" until the shell catalog has a key for "Ambient pedestrians and pets, not simulated" (request X-20). "Loading 3D models…" and "Ambient pets, not simulated: {count}" are held in `scene/scene-catalog.ts` until the shell catalog adds them (X-20).
- A-26: Agreed UX decisions (2026-11): the pointer mapping is drag orbits, right-drag or Shift-drag pans, scroll zooms, double-click centers (Requirement 21 criterion 17); this swaps MapLibre's default left-drag pan and right-drag rotate, so it needs a custom pointer handler and is a risk (R-18). A manual orbit or pan drag ends follow and shows "Resume follow"; keyboard and scroll zoom, rotate and tilt keep following. "Show busiest area" picks a stopped cluster first, then the slowest edge, then the busiest edge (the first two were the spec's order; slowest is placed before busiest to match the agreed reason text "slowest average speed, simulated").
- A-30: Lighting and shadows are a P2 realism consideration (Requirement 21 criterion 23). The existing `game-vehicle-feel` and `maplibre-threejs-overlay` rules apply: one shared WebGL2 context, no shake. Shadows on 300 instanced vehicles in a shared MapLibre context may cost more fps than the 15.0 fps already measured with terrain on at 300 vehicles (`PERFORMANCE.md`). No lighting work starts until a measurement on the Benchmark_Machine shows headroom.
- OQ-1 (resolved): Camera smoothing uses capped wall `dt`, with the follow rate scaled by playback speed (A-32).
- OQ-2 (resolved): Ambient figures keep walking at 8x and 16x with a capped visual speed, never frozen (A-36).
- OQ-3 (resolved): The pedestrian toggle default is off (A-33, PB-31).
- OQ-4 (open, for the user): Review the camera keys (WASD, Q/E, R/F, +/-, 0, V, G, Escape) with a screen-reader user before G4. Which keys change is cheap; the buttons stay.
- OQ-5 (partly resolved, sidewalk-geometry P-1): A network revision can publish sidewalk geometry (X-17): `sidewalks.geojson`, which already excludes motorway, trunk, ramp and service hosts, so the sidewalk path needs no road class. The roads artifact still carries no road class, so the Centerline_Fallback still gives a figure to every edge long enough. Open: a `highwayClass` on roads edges (proposal C-2) would let the fallback skip motorway-class edges.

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
- R-19: Ambient figures could be read as simulated or observed pedestrian activity. Mitigation: default off, the persistent Pedestrian_Label, the separate Scene_Summary line, no pedestrian value in any metric, and the isolation lint of Requirement 23 criterion 8.
- R-20: A second Three.js renderer on the map's shared WebGL context (Pedestrian_Layer next to the Vehicle_Layer) can leave GL state that corrupts the other layer. Mitigation: `resetState()` before each render in both layers, a browser test that draws both and checks for GL errors, and the 23.21 memory check.
- R-21: Follow and focus add camera motion. Mitigation: they start only from a user action, Reduced_Motion cuts instead of easing and turns off bearing following, the follow bearing rotation rate, vertical speed and acceleration are capped with no roll, and a seek cuts rather than sweeps. Because follow now turns the bearing, comfort is checked with people (task 45).
- R-23: Swapping MapLibre's pointer mapping (drag orbits, right or Shift-drag pans) needs a custom handler and may conflict with trackpad gestures, touch input and the built-in `dragPan` and `dragRotate`. Mitigation: a keyboard and button equivalent for every operation, a browser test per input, and a first-time-user check (task 45).
- R-24: Download and GPU cost of the models (ADR-014). The vehicles are 3,349,036 bytes over 29 files and load with 3D playback; the people are 16,182,936 bytes over 28 files, of which one run loads 12 (about 7 MB) when the toggle turns on. fps with models and with 600 skinned figures is not measured. Mitigation: lazy loading, boxes while loading, the fps auto-off of 23.19 for the figures, and the `PERFORMANCE.md` rows that stay "not measured" until the Benchmark_Machine run.
- R-25: Realistic models can make simulated output look observed. Mitigation: the SIMULATED/REPLAY labels, the "not simulated" Pedestrian_Label and pets line are unchanged, and no model changes a position, speed or count.
- R-26: The textured-paint swap matches texels by hue and saturation; a model whose glass or lights share the paint's hue would be recoloured too. Mitigation: the paint key is measured per textured model by `catalog.mjs`, and the Kenney models whose paint key failed review (taxi, garbage truck, flat truck) keep their authored colours.
- R-22: Single-letter camera keys can collide with screen-reader browse-mode keys. Mitigation: `role="application"` on the focused canvas container only, a button for every operation, and a key review with a screen-reader user before G4 (OQ-4).
