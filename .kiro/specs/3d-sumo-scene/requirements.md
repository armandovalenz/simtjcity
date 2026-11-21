# Requirements Document

## Introduction

`3d-sumo-scene` makes the 3D replay look like the SUMO network that the 2D editor shows. The 3D scene draws the lanes at their real width, the junction surfaces, the lane markings and one direction arrow per lane from the `NetworkGeometry` document (DC-41, `network-geometry.json`). It animates traffic signals from the real SUMO signal output: the SUMO runner exports signal state changes as a new chunked, checksummed run artifact listed in the result manifest, and the playback draws one signal head per controlled link, colored from the state at the Simulation_Clock time. Vehicles keep their WGS84 FCD positions and headings, are drawn with one distinct 3D mesh per class (car, motorcycle, bus, truck), and sit on their lane. A new default demand assumptions version `default-demand-1.1.0` adds motorcycles to the synthetic default demand, so that the motorcycle mesh appears in default runs. Buses still come only from transit lines, and the 3D legend says so when a run has none.

This spec extends `3d-playback` (Requirements 2, 3, 6, 7 and 10) and amends `synthetic-demand` Requirement 16 (criteria 2 and 8). It does not duplicate the vehicle meshes, the Simulation_Clock, the Chunk_Loader or the Label_Bar rules of `3d-playback`; it references them.

- **Primary owner:** `3d-agent` (development agent).
- **Owned paths (per `structure.md`):** `apps/web/src/features/playback/**`, `packages/playback/**`.
- **Other owners, by task:** `contracts-agent` (`packages/contracts/**`, merges first), `simulation-agent` (`containers/sumo-runner/**`, `services/simulation/**`), `geo-agent` (`packages/demand/**`, `fixtures/zona-rio/**`), `web-shell-agent` (Message_Catalog keys and shared paths of `apps/web`), `map-editor-agent` (discoverability of the transit tool in the editor), `integration-owner` (`tests/e2e/**`), and `infra-agent` only if a storage or IAM change turns out to be needed (A-11).
- **Consumes read-only:** `packages/contracts` (`NetworkGeometry`, `ResultManifest`, `RunResultsView`, `TrajectoryChunk`, `VehicleClass`, `VTYPE_DEFAULTS`, `RENDERED_VEHICLE_TYPES`, `TRANSIT_BUS_LENGTH_METERS`, `MAX_NETWORK_GEOMETRY_BYTES`, `MAX_TLS_LINK_INDEX`, `parseContract`); the 3d-playback Chunk_Loader, Simulation_Clock, Interpolator, Vehicle_Layer, Vehicle_Grouper, Scene_Summary and Label_Bar slot; the editor artifact endpoint `GET /projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/artifacts/networkGeometry` (2d-editor Requirement 26); `apps/web/src/shared/` (Map_Provider, Api_Client, Client_Logger, Live_Region, Message_Catalog).
- **Depends on:** `data-contracts` (new contract in this spec, merged first), `simulation-lifecycle` (runner output and manifest), `3d-playback`, `2d-editor` (network geometry loading precedent), `synthetic-demand` (default demand), `web-shell-auth`.
- **Merge rule:** the `SignalStateChunk` contract, the `ResultManifest` additions, the `RunResultsView` presign additions and the default-demand version constant go through `contracts-agent` as one contracts-only PR that merges before any dependent code (`agent-coordination.md`, rule 3).

**Out of scope:**

- Changing SUMO signal behavior, signal timing editing or actuated-program logic. Signal timing edits belong to `2d-editor`; this spec only displays what SUMO output records.
- Reading SUMO local x/y in the browser. Every coordinate is WGS84 `[longitude, latitude]`.
- Per-lane vehicle positions beyond what FCD provides. The browser does not snap vehicles to lanes (Requirement 11 checks the placement; it does not move vehicles).
- Pedestrians, trams, bicycles as new demand, and any new vehicle class beyond the four in Requirement 11. Existing `3d-playback` meshes for `taxi`, `delivery`, `trailer`, `coach` and `bicycle` stay as they are.
- Changing the 2D replay icons. A motorcycle icon in 2D is an open question (A-12).
- Terrain interaction with the lane layers. Lanes are drawn flat; the visual terrain of `3d-playback` Requirement 14 is not extended to them (A-09).
- Editing the network or the scenario from the 3D view.
- Real-time (LIVE) signal states over MQTT. Signal states exist only in stored replay.
- Buckets, tables and IAM. These belong to `infra-agent` and are needed only if A-11 turns out false.

## Glossary

- **Scene_Module**: The part of the Playback_Module under `apps/web/src/features/playback/scene/` that draws the SUMO network and the signals. It is owned by `3d-agent`.
- **Scene_Core**: The pure TypeScript modules under `packages/playback/src/scene/` with no DOM, WebGL, network or timer dependency: Lane_Surface_Builder, Marking_Builder, Arrow_Builder, Signal_Head_Builder, Signal_Timeline and Signal_Color_Map.
- **NetworkGeometry**: The Contract `NetworkGeometry` (DC-41), the `network-geometry.json` artifact of one network revision: `lanes[]` with `shape`, `widthMeters` and `allow`, `connections[]` with `fromLaneId`, `toLaneId`, `viaLaneId`, `shape`, `direction`, `tlsId` and `tlsLinkIndex`, and `junctions[]` with `shape`, `position`, `signalized` and `tlsId`.
- **Lane_Surface_Builder**: The Scene_Core pure function that turns each NetworkGeometry lane and each junction polygon into one closed WGS84 polygon.
- **Lane_Surface**: One polygon of a lane or of a junction produced by the Lane_Surface_Builder, with `featureId`, `kind` (`lane`, `junction` or `connection`) and the source id.
- **Marking_Builder**: The Scene_Core pure function that returns the Lane_Markings of an edge from the lanes of that edge.
- **Lane_Marking**: One LineString between or beside lanes, with `style` `solid` (edge boundary) or `dashed` (boundary between two lanes of the same edge that both allow a motor vehicle class).
- **Arrow_Builder**: The Scene_Core pure function that returns one Direction_Arrow per lane.
- **Direction_Arrow**: One symbol placed along a lane in the lane's driving direction (first to last point of `shape`), with a turn variant from the lane's outgoing connections (`straight`, `left`, `right`, `mixed`).
- **Network_Ground_Layers**: The MapLibre layers that draw Lane_Surfaces, Lane_Markings and Direction_Arrows in the 3D scene, below the Vehicle_Layer.
- **Simplified_Roads_Layer**: The MapLibre line layer that draws one line per edge from `roads.geojson` for a network revision without NetworkGeometry.
- **Fallback_Note**: The visible text "Simplified view: this network revision does not include the SUMO geometry" shown with the Simplified_Roads_Layer (same value as the editor key `editor.network.simplifiedNote`).
- **Signal_State_String**: A SUMO traffic-light state string: one character per controlled link, in `tlsLinkIndex` order. Characters used: `r` red, `y` and `Y` yellow, `u` red-yellow, `g` and `G` green, `o` and `O` off, and any other SUMO character, treated as `unknown`.
- **Signal_State_Output**: The raw SUMO XML written by the `SaveTLSStates` timed event: one `tlsState` row per signal per simulation step with `time`, `id`, `programID`, `phase` and `state`.
- **Signal_Decimator**: The `simtj_runner` pure function that turns the Signal_State_Output rows into Signal_Change_Lists by keeping only the rows whose state differs from the previous state of the same signal, plus the initial state.
- **SignalStateChunk**: The new Contract (this spec, Requirement 5), one chunk of the signal artifact: `schemaVersion`, `runId`, `networkRevisionId`, `chunkIndex`, `startSeconds`, `endSeconds` and `signals[]`.
- **Signal_Change_List**: One `signals[]` entry of a SignalStateChunk: `tlsId`, `linkCount`, `initial` (the Signal_State_String in force at `startSeconds`) and `changes[]` of `{ t, state }`.
- **Signal_Artifact**: The set of SignalStateChunk objects of one run, stored as gzip JSON objects in the Artifact_Bucket and listed in the result manifest by `signalStateKeys` and `signalStateChunks`.
- **Signal_Timeline**: The Scene_Core pure function that returns the Signal_State_String of every signal at a simulation time from decoded SignalStateChunks: the state of the last change with `t` at or before the time, or `initial` when there is none.
- **Signal_Head_Builder**: The Scene_Core pure function that returns one Signal_Head per controlled link of NetworkGeometry (a connection with `tlsId` and `tlsLinkIndex`).
- **Signal_Head**: One point feature with `headId` (`<tlsId>:<tlsLinkIndex>`), `tlsId`, `tlsLinkIndex`, `fromLaneId`, a WGS84 position beside the stop line of `fromLane`, and a bearing along the lane.
- **Signal_Color_Map**: The Scene_Core pure function that maps a Signal_State_String character to one Head_Appearance.
- **Head_Appearance**: One of `red`, `yellow`, `green`, `off`, `unknown`, each with a color and a shape (square, triangle, circle, ring, diamond).
- **Signals_Layer**: The MapLibre GeoJSON source and symbol layer that draw Signal_Heads, updated through feature state from the Signal_Timeline.
- **Poles_Only_Mode**: The Signals_Layer mode for a run without a Signal_Artifact: Signal_Heads drawn with the `unknown` appearance, no state, and the Signals_Unavailable_Note.
- **Signals_Unavailable_Note**: The visible text "Signal states are not available for this run." shown in Poles_Only_Mode.
- **Signal_Summary_Line**: The Scene_Summary line that counts Signal_Heads per Head_Appearance at the current simulation time.
- **Vehicle_Class_Legend**: The accessible list in the 3D view that names each rendered vehicle type present in the run (car, motorcycle, bus, truck, and the other 3d-playback types) with its mesh swatch and visible vehicle count.
- **No_Transit_Note**: The visible text "There are no transit lines in this scenario." shown in the Vehicle_Class_Legend when the run has no transit lines.
- **Transit_Hint**: The visible text with a link that tells the user how to add a transit line from the editor (Requirement 13).
- **Input_Summary**: The optional `ResultManifest.inputSummary` object (this spec, Requirement 5): `transitRouteCount` and `signalizedJunctionCount` of the simulated inputs.
- **Default_Demand_1_1_0**: The assumptions table `default-demand-1.1.0` of `packages/demand`: vehicle class split 87 % `passenger`, 5 % `motorcycle`, 8 % `truck`; every other value as in `default-demand-1.0.0`.
- **Scene_Benchmark**: The benchmark script of this spec under `apps/web/src/features/playback/bench/` that measures fps with lanes, signals and vehicles at 300 and 1000 vehicles.
- **Playback_Module**, **Playback_Core**, **Vehicle_Layer**, **Vehicle_Grouper**, **Rendered_Vehicle_Type**, **Simulation_Clock**, **Interpolator**, **Chunk_Loader**, **Chunk_Cache**, **Scene_Summary**, **Replay_Session**, **Benchmark_Machine**, **Label_Bar**, **Live_Region**, **Message_Catalog**, **Results_Response**, **Replayable_Run**: As defined in `.kiro/specs/3d-playback/requirements.md`.
- **Vehicle_Class**, **VType_Defaults_Table**, **Default_Assumptions**, **Default_Profile**, **Gateway_Edge**, **Slice_Allocation**: As defined in `.kiro/specs/synthetic-demand/requirements.md`.
- **Map_Provider**, **Api_Client**, **Client_Logger**: As defined in `.kiro/specs/web-shell-auth/requirements.md`.
- **Contract**, **Contract_Constants**: As defined in `.kiro/specs/data-contracts/requirements.md`.
- **Runner**: The SUMO runner in `containers/sumo-runner` (`simulation-lifecycle`), which executes SUMO from a generated `.sumocfg`, converts `fcd.xml` to trajectory chunks and writes the result manifest.
- **study area**, **network revision**, **demand revision**, **scenario**, **scenario version**, **patch set**, **run**, **baseline**, **candidate**, **result manifest**, **edge**, **junction**: As defined in `.kiro/steering/glossary.md`. UI copy says "road segment" and "intersection".

## Requirements

### Requirement 1: Lane and junction surfaces from NetworkGeometry (REQ-3D-SUMO-SCENE-01, P0)

**User Story:** As a planner, I want the 3D replay to draw every lane at its real width and every intersection at its real shape, so that the 3D scene looks like the SUMO network I edited in 2D.

#### Acceptance Criteria

1. WHEN a Replayable_Run is opened and the NetworkGeometry of the run's network revision is loaded, THE Network_Ground_Layers SHALL draw one Lane_Surface of kind `lane` per NetworkGeometry lane whose `allow` list contains at least one motor vehicle class, filled with the asphalt color `#202124`.
2. THE Lane_Surface_Builder SHALL build each lane polygon by offsetting the lane `shape` by half of `widthMeters` on each side, in meters on the ground, with the offset converted to WGS84 at the latitude of the lane, so that the polygon width in meters equals `widthMeters` within 1 cm.
3. THE Lane_Surface_Builder SHALL build one Lane_Surface of kind `junction` per NetworkGeometry junction with a non-null `shape`, and one Lane_Surface of kind `connection` per NetworkGeometry connection from its `viaLaneId` shape and the `widthMeters` of its `fromLaneId`, so that the road surface is continuous through an intersection.
4. IF a NetworkGeometry junction has `shape` null, THEN THE Lane_Surface_Builder SHALL build no `junction` Lane_Surface for it and the Network_Ground_Layers SHALL draw the connection surfaces of that junction only.
5. WHERE a NetworkGeometry lane has an empty `allow` list or lists only non-motor classes (`pedestrian`, `bicycle`, `tram`, `rail`, `rail_urban`, `rail_electric`, `rail_fast`, `subway`, `cable_car`, `ship`, `aircraft`, `drone`, `wheelchair`, `scooter`, `container`), THE Network_Ground_Layers SHALL draw that lane in a lighter neutral color `#3C4043` and no Direction_Arrow.
6. THE Network_Ground_Layers SHALL render the Lane_Surfaces from one MapLibre GeoJSON source with one `fill` layer, so that the number of draw calls for surfaces does not grow with the number of lanes.
7. FOR ALL generated lane shapes (2 to 100 positions, inside the Tijuana latitude range) and all `widthMeters` from 1.0 to 6.0, THE Lane_Surface_Builder SHALL return a closed ring whose first and last positions are equal and whose area is within 5 % of the lane length multiplied by `widthMeters` (property test).
8. FOR ALL lanes of a NetworkGeometry, every centerline vertex of the lane `shape` SHALL lie inside or on the boundary of the lane polygon (property test).

### Requirement 2: Lane markings and direction arrows (REQ-3D-SUMO-SCENE-02, P0)

**User Story:** As a planner, I want white lane markings and an arrow on each lane, so that I can read the driving direction of every lane in 3D.

#### Acceptance Criteria

1. THE Marking_Builder SHALL return one `solid` Lane_Marking along the outer boundary of the outermost lanes of each edge and one `dashed` Lane_Marking between each pair of adjacent lanes of the same edge whose `allow` lists both contain a motor vehicle class.
2. THE Network_Ground_Layers SHALL draw Lane_Markings as white `#FFFFFF` lines whose width is 0.15 m on the ground at map zoom 17 and above, solid or dashed by `style`, and SHALL not draw them below map zoom 16.
3. THE Arrow_Builder SHALL return one Direction_Arrow per lane that allows a motor vehicle class, placed along the lane at 70 % of the lane length (or at the lane midpoint when the lane is shorter than 20 m), pointing from the first to the last position of the lane `shape`.
4. WHEN a lane has outgoing connections, THE Arrow_Builder SHALL set the arrow variant to `straight`, `left` or `right` when all outgoing connections of the lane have the same direction group (`s`; `l` and `L`; `r` and `R`), and to `mixed` otherwise, and `turn` (`t`) connections SHALL count as `left`.
5. THE Network_Ground_Layers SHALL draw Direction_Arrows as white SDF symbols aligned with the lane (`symbol-placement` `line` at the arrow position, `icon-rotation-alignment` `map`), shown from map zoom 17.
6. FOR ALL edges with 1 to 6 lanes of generated widths, THE Marking_Builder SHALL return exactly `n + 1` Lane_Markings for the `n` motor lanes of the edge, of which two are `solid` and `n - 1` are `dashed` (property test).
7. FOR ALL lanes with at least 2 shape positions, THE Direction_Arrow bearing SHALL equal the bearing of the lane `shape` segment that contains the arrow position, within 1e-6 degrees (property test).

### Requirement 3: Fallback for network revisions without NetworkGeometry (REQ-3D-SUMO-SCENE-03, P0)

**User Story:** As a planner opening an older run, I want to see the simplified roads and be told why, so that I never mistake a simplified drawing for the SUMO lanes.

#### Acceptance Criteria

1. IF the presign or the read of the `networkGeometry` artifact of the network revision answers `NOT_FOUND`, THEN THE Scene_Module SHALL draw the Simplified_Roads_Layer from `roads.geojson` and show the Fallback_Note next to the Label_Bar, and the replay SHALL continue.
2. WHILE the Simplified_Roads_Layer is shown, THE Scene_Module SHALL draw no Lane_Surface, no Lane_Marking, no Direction_Arrow and no Signal_Head, and the Signals_Layer SHALL be absent.
3. WHEN the Fallback_Note is shown, THE Scene_Module SHALL announce it once in the Live_Region.
4. IF `roads.geojson` cannot be read either, THEN THE Scene_Module SHALL show "The road network could not be loaded." with the `correlationId`, draw no network layers, and keep the vehicles replayable.
5. IF the `networkGeometry` read fails with any error other than `NOT_FOUND`, THEN THE Scene_Module SHALL show the error through the shell Error_Presenter with the `correlationId`, draw the Simplified_Roads_Layer when `roads.geojson` is readable, and log category `PLAYBACK_SCENE_GEOMETRY_FAILED`.
6. THE Scene_Module SHALL never present the Simplified_Roads_Layer without the Fallback_Note.

### Requirement 4: Loading and validating NetworkGeometry (REQ-3D-SUMO-SCENE-04, P0)

**User Story:** As a project owner, I want the geometry validated against the shared contract and bounded in size, so that a bad document cannot break the 3D scene.

#### Acceptance Criteria

1. WHEN a Replayable_Run is opened, THE Scene_Module SHALL request the artifact role `networkGeometry` of the run's network revision through the Api_Client with an `X-Correlation-Id` header, fetch the presigned URL with no credentials, reject a body larger than `MAX_NETWORK_GEOMETRY_BYTES` before `JSON.parse`, and parse it with `parseContract('NetworkGeometry', …)`.
2. IF the document fails the size check or the contract, THEN THE Scene_Module SHALL show "The network data is invalid." with the `correlationId`, log category `PLAYBACK_SCENE_GEOMETRY_INVALID`, draw the Simplified_Roads_Layer with the Fallback_Note, and continue the replay.
3. IF the document `networkRevisionId` differs from the `networkRevisionId` of the run, THEN THE Scene_Module SHALL treat the document as invalid under criterion 2.
4. THE Scene_Module SHALL parse the document and build the Lane_Surfaces, Lane_Markings, Direction_Arrows and Signal_Heads in a Web Worker, and SHALL pass the result to the main thread as transferable typed arrays or one GeoJSON string, so that the main thread blocks for no more than 50 ms in one task (measured, Requirement 15).
5. THE Scene_Module SHALL import `NetworkGeometry` types and schemas from `@simtj/contracts`, SHALL contain no SUMO local x/y conversion or projection code, and SHALL accept no coordinate that is not WGS84 `[longitude, latitude]`.
6. THE Scene_Module SHALL hold presigned URLs only in memory and SHALL write them to no URL bar, log, storage API or App_Event_Bus event.
7. THE Scene_Module SHALL log `runId`, `networkRevisionId`, `correlationId`, lane count, connection count, junction count, parse duration and build duration through the Client_Logger, and SHALL log no presigned URL, query string or token.
8. THE Scene_Module SHALL import nothing from `apps/web/src/features/editor/`, enforced by the existing ESLint `no-restricted-imports` rule of `3d-playback` Requirement 1 criterion 6, so that the geometry loader is a separate implementation over the shared contract.

### Requirement 5: SignalStateChunk contract and manifest additions (REQ-3D-SUMO-SCENE-05, P0)

**User Story:** As a developer of the runner and of the playback, I want one validated contract for signal states and the manifest entries that list them, so that both sides agree on the artifact.

#### Acceptance Criteria

1. THE `contracts-agent` SHALL add the Contract `SignalStateChunk` to `packages/contracts` with the fields `schemaVersion`, `runId`, `networkRevisionId`, `chunkIndex` (integer from 1), `startSeconds`, `endSeconds` (greater than `startSeconds`) and `signals[]` of Signal_Change_List, strict objects only, with every array and string bounded by Contract_Constants.
2. THE `SignalStateChunk` Contract SHALL require, per Signal_Change_List, `tlsId` (SUMO id), `linkCount` (integer from 1 to `MAX_TLS_LINK_INDEX` + 1), `initial` of exactly `linkCount` characters, and `changes[]` of `{ t, state }` ordered by strictly increasing `t` with `startSeconds` < `t` ≤ `endSeconds` and every `state` of exactly `linkCount` characters and different from the state before it.
3. THE `SignalStateChunk` Contract SHALL reject duplicate `tlsId` inside one chunk with `DUPLICATE` at the later occurrence, and SHALL reject a state character outside the SUMO link-state set (`CONNECTION_STATES` of NetworkGeometry) with `INVALID_VALUE`.
4. THE `contracts-agent` SHALL add to `ResultManifest` the optional fields `signalStateKeys` (unique S3 keys), `signalStateChunks` (one `{ chunkIndex, startSeconds, endSeconds }` per key, ordered, non-overlapping, within `durationSeconds`) and `inputSummary` (`transitRouteCount`, `signalizedJunctionCount`, both integers from 0), and SHALL require that every key in `signalStateKeys` has an `artifactChecksums` entry.
5. WHEN `signalStateKeys` is present and empty, THE `ResultManifest` Contract SHALL mean "signal states were exported and the network has no signalized junction", and WHEN `signalStateKeys` is absent, it SHALL mean "signal states were not recorded for this run".
6. THE `contracts-agent` SHALL add every `signalStateKeys` entry to the presigned `urls` of `RunResultsView`, within `MAX_RESULT_URLS`, and SHALL raise `MAX_RESULT_URLS` and the matching Pydantic constant when the sum of trajectory and signal keys can exceed it.
7. THE `contracts-agent` SHALL add the constants `SIGNAL_CHUNK_SECONDS` (starting value 600), `MAX_SIGNAL_STATE_KEYS`, `MAX_SIGNALS_PER_CHUNK`, `MAX_SIGNAL_CHANGES_PER_CHUNK`, `MAX_SIGNAL_CHUNK_BYTES` and `DEFAULT_SIGNAL_HEAD_LIMIT`, with the TypeScript and Python values equal (parity test), and SHALL record the starting values as hypotheses in `packages/contracts/DECISIONS.md` (A-04).
8. THE `contracts-agent` SHALL generate the JSON Schema and the Pydantic mirror, and add valid and invalid cross-language fixtures for every new field and refinement, so that TypeScript and Python accept and reject the same documents.
9. FOR ALL valid SignalStateChunk values, serializing to canonical JSON, parsing in TypeScript, serializing again and parsing in Python SHALL produce an equal value (round-trip property test, both languages).
10. THE `contracts-agent` SHALL leave every existing field of `ResultManifest` and `RunResultsView` unchanged and SHALL keep every existing fixture valid, so that a manifest without signal fields still validates.

### Requirement 6: Runner exports SUMO signal states (REQ-3D-SUMO-SCENE-06, P0)

**User Story:** As a planner, I want the signal states in the replay to be the ones SUMO simulated, so that the colors I see are real simulation output and not an animation.

#### Acceptance Criteria

1. WHERE the simulated network has at least one signalized junction, THE Runner SHALL add one constant additional file `tls-states.add.xml` to the `.sumocfg` containing the SUMO `timedEvent` of type `SaveTLSStates` for the signals, with output to a file inside the run output directory, and SHALL list that file with its checksum in the `.sumocfg` header like every other input file (A-01).
2. THE Runner SHALL run no TraCI client for signal export and SHALL write the Signal_State_Output with the same single `sumo` process that writes `fcd.xml` and `edgedata.xml`.
3. WHEN the SUMO process ends, THE Runner SHALL read the Signal_State_Output and apply the Signal_Decimator, so that each Signal_Change_List holds the initial state of the chunk and only the rows whose state differs from the previous state of the same signal.
4. THE Runner SHALL split the Signal_Change_Lists into SignalStateChunks of `SIGNAL_CHUNK_SECONDS` simulation seconds with `chunkIndex` from 1, and SHALL write the full state in force at `startSeconds` as `initial` of every chunk, so that one chunk is enough to know the state at any time inside it.
5. THE Runner SHALL write each SignalStateChunk as canonical JSON compressed with gzip with a fixed header (no modification time), validate it against the `SignalStateChunk` Contract before upload, and SHALL write byte-identical chunks for the same SUMO output.
6. IF a SignalStateChunk exceeds `MAX_SIGNAL_CHANGES_PER_CHUNK` or `MAX_SIGNAL_CHUNK_BYTES`, THEN THE Runner SHALL split the chunk time window in half until each part is within the bounds, and IF a window of one `step-length` still exceeds the bounds, THEN THE Runner SHALL fail the run with code `SIGNAL_EXPORT_TOO_LARGE`, `retryable` `false`.
7. IF the network has signalized junctions and the Signal_State_Output is missing, empty or fails parsing, THEN THE Runner SHALL fail the run with code `SIGNAL_OUTPUT_INVALID`, `retryable` `false`, and SHALL not mark the run `SUCCEEDED` (an exit code of zero is not success).
8. IF the network has no signalized junction, THEN THE Runner SHALL write no signal chunk, SHALL omit `tls-states.add.xml`, and SHALL record `signalStateKeys` as an empty array and `signalizedJunctionCount` 0 in the result manifest.
9. THE Runner SHALL give every `tlsId` in the signal chunks that is a signalized junction of the network and SHALL give every signalized junction of the network exactly one Signal_Change_List in every chunk, so that no signal is silently dropped.
10. FOR ALL generated Signal_State_Output row sequences (several signals, states over `rGgyuo`, times from 0 in steps of 1 second), THE Signal_Decimator SHALL return change lists such that replaying `initial` then `changes` reproduces the state of every signal at every input time (round-trip against a reference step function, Hypothesis property test).
11. FOR ALL generated row sequences, THE Signal_Decimator SHALL return no change whose state equals the previous state of the same signal, and the number of changes SHALL be at most the number of input rows (property test).
12. THE Runner SHALL log `runId`, `correlationId`, signal count, chunk count, change count, bytes and duration through its logger, and SHALL log no presigned URL.

### Requirement 7: Manifest listing, checksum verification and presign (REQ-3D-SUMO-SCENE-07, P0)

**User Story:** As a project owner, I want the signal artifact verified like the trajectory chunks, so that a corrupt or foreign signal file is never shown as simulated.

#### Acceptance Criteria

1. WHEN the Runner finalizes a run, THE Runner SHALL list every signal chunk key in `signalStateKeys` and `signalStateChunks` of the result manifest and SHALL add one `artifactChecksums` entry per key with the SHA-256 of the compressed bytes.
2. WHEN the simulation service validates the result manifest, THE manifest validator SHALL fail the run with code `MANIFEST_INVALID` when a `signalStateKeys` key has no `artifactChecksums` entry, when the object is missing from the Artifact_Bucket, or when its SHA-256 differs from the entry.
3. THE manifest validator SHALL check, for every signal chunk, that its `runId` equals the run, its `networkRevisionId` equals the run's network revision, and that each `tlsId` is a signalized junction of the NetworkGeometry of that network revision, and SHALL fail the run with `MANIFEST_INVALID` otherwise.
4. WHEN the results endpoint builds the Results_Response, THE simulation service SHALL include a presigned `GET` URL for every `signalStateKeys` entry, expiring after 900 seconds like the other result URLs, with no change to the authorization of `GET /runs/{runId}/results`.
5. THE Runner and the simulation service SHALL add no new IAM permission, bucket or table, and SHALL write signal chunks under the existing run results key prefix of `docs/DATA_MODEL.md` (A-11).
6. THE simulation service SHALL record `inputSummary.transitRouteCount` from the number of transit routes of the applied patch set and `inputSummary.signalizedJunctionCount` from the network, so that the playback does not read the patch set.
7. FOR ALL generated manifests with signal keys, THE manifest validator SHALL accept the manifest if and only if every key has a matching checksum entry and the chunk time ranges are ordered, non-overlapping and within `durationSeconds` (property test).

### Requirement 8: Signal timeline and chunk loading in the playback (REQ-3D-SUMO-SCENE-08, P0)

**User Story:** As a planner, I want the signal states to follow the replay clock exactly, including after a seek or a rewind, so that the colors always match the simulation time.

#### Acceptance Criteria

1. THE Signal_Timeline SHALL return, for every signal and every simulation time `t` inside a decoded chunk, the state of the last change with `changes[k].t` at or before `t`, or `initial` when no change is at or before `t`.
2. THE Scene_Module SHALL load signal chunks through the same Chunk_Loader rules as trajectory chunks (`3d-playback` Requirement 8): fetch only chunks covering the current simulation time or the next 60 seconds plus a seek target, verify SHA-256 over the compressed bytes against `artifactChecksums`, validate against `SignalStateChunk`, require `runId` and `networkRevisionId` to match, and keep at most 4 decoded signal chunks in a separate cache.
3. IF a signal chunk checksum does not match, THEN THE Scene_Module SHALL discard the chunk, switch the Signals_Layer to Poles_Only_Mode, show "Signal data failed verification." with the `correlationId`, and log category `PLAYBACK_SIGNAL_CHECKSUM_MISMATCH`, and the vehicle replay SHALL continue.
4. IF a signal chunk fails the `SignalStateChunk` Contract, has a different `runId` or `networkRevisionId`, or names a `tlsId` that is not in the NetworkGeometry, THEN THE Scene_Module SHALL treat it as invalid under criterion 3 with the message "Signal data is invalid." and category `PLAYBACK_SIGNAL_CHUNK_INVALID`.
5. WHILE the signal chunk for the current simulation time is not decoded, THE Scene_Module SHALL keep the Signals_Layer at the last verified states of the same run, marked "Loading signal states", and SHALL not pause the Simulation_Clock for it.
6. THE Scene_Module SHALL never draw a state for a time covered by no verified chunk, and SHALL draw the `unknown` appearance for a Signal_Head whose `tlsId` has no Signal_Change_List in the chunk.
7. WHEN the Simulation_Clock seeks, steps or loops, THE Signals_Layer SHALL show the Signal_Timeline states of the new time within one rendered frame after the signal chunk is decoded.
8. THE Scene_Module SHALL update only the Signal_Heads whose Head_Appearance changed since the last update, so that the cost of one frame grows with the number of changes and not with the number of Signal_Heads.
9. FOR ALL decoded signal chunks, tls ids and times `t` inside the chunk, THE Signal_Timeline SHALL return exactly the state at `t` of a reference step function built from the full row sequence (property test).
10. FOR ALL signal chunks and all sequences of seeks and advances ending at time `t`, THE Signal_Timeline SHALL return the same states as one lookup at `t` (history independence, property test).
11. FOR ALL valid SignalStateChunk values, decoding with the playback decoder SHALL preserve every `tlsId`, `initial`, change time and change state (property test).

### Requirement 9: Signal heads in the 3D scene (REQ-3D-SUMO-SCENE-09, P0)

**User Story:** As a planner, I want to see a signal head at each approach of a signalized intersection with its simulated color, so that I can see why vehicles stop and go.

#### Acceptance Criteria

1. THE Signal_Head_Builder SHALL return one Signal_Head for each NetworkGeometry connection with a non-null `tlsId` and `tlsLinkIndex`, unique by (`tlsId`, `tlsLinkIndex`), positioned 0.8 m to the right of the right edge of its `fromLane` (right-hand traffic) at the last position of the `fromLane` shape, with its bearing along the lane.
2. WHERE two or more Signal_Heads share a `fromLaneId`, THE Signal_Head_Builder SHALL offset the later heads along the lane backwards by 1.5 m per rank in the order of `tlsLinkIndex`, so that no two heads of one lane share a position.
3. THE Signals_Layer SHALL color each Signal_Head from the Signal_Color_Map at the Simulation_Clock time: `r` red `#E53935`, `y` and `Y` and `u` yellow `#FDD835`, `g` and `G` green `#43A047`, `o` and `O` off `#9E9E9E`, any other character `unknown` `#757575`.
4. THE Signals_Layer SHALL give each Head_Appearance a distinct shape in addition to its color (red square, yellow triangle, green circle, off ring, unknown diamond), so that the state is readable without color.
5. THE Scene_Summary SHALL show the Signal_Summary_Line with the number of Signal_Heads per Head_Appearance at the current simulation time, and the Signals_Layer SHALL state, in an accessible description of the layer, that the colors are simulated signal states over synthetic demand.
6. THE Signals_Layer SHALL draw Signal_Heads from map zoom 16, with a symbol size from 0.5 at zoom 16 to 1.2 at zoom 19, and SHALL not draw them below zoom 16.
7. THE Signals_Layer SHALL read the Head_Appearance of a Signal_Head from no source other than the Signal_Timeline at the Simulation_Clock time.
8. FOR ALL state-string characters of the SUMO link-state set, THE Signal_Color_Map SHALL return exactly one Head_Appearance, and FOR ALL Head_Appearance values the pair (color, shape) SHALL be distinct from every other Head_Appearance (property test over the closed set).
9. FOR ALL NetworkGeometry connections with `tlsLinkIndex` below the `linkCount` of the Signal_Change_List of its `tlsId`, the character at `tlsLinkIndex` of the state string SHALL be the state of the Signal_Head `<tlsId>:<tlsLinkIndex>` (property test).
10. IF a `tlsLinkIndex` is not below the `linkCount` of its Signal_Change_List, THEN THE Scene_Module SHALL draw that Signal_Head as `unknown` and log category `PLAYBACK_SIGNAL_LINK_OUT_OF_RANGE` with the `tlsId`, once per run.

### Requirement 10: Runs without signal states (REQ-3D-SUMO-SCENE-10, P0)

**User Story:** As a planner opening an older run, I want to see the signal positions and be told that the states are not available, so that no color is ever made up.

#### Acceptance Criteria

1. IF the result manifest has no `signalStateKeys` field, THEN THE Signals_Layer SHALL enter Poles_Only_Mode: it SHALL draw each Signal_Head from NetworkGeometry with the `unknown` appearance and SHALL show the Signals_Unavailable_Note.
2. IF the result manifest has an empty `signalStateKeys` array, THEN THE Signals_Layer SHALL draw no Signal_Head, THE Scene_Summary SHALL state "This network has no traffic signals.", and THE Scene_Module SHALL show no Signals_Unavailable_Note.
3. WHILE Poles_Only_Mode is active, THE Signals_Layer SHALL draw no red, yellow or green appearance, SHALL not animate, and SHALL keep the Signal_Summary_Line as "Signal states are not available for this run."
4. IF the NetworkGeometry is absent (Requirement 3), THEN THE Signals_Layer SHALL be absent and THE Scene_Module SHALL show no Signals_Unavailable_Note, because the Fallback_Note already states that the SUMO geometry is missing.
5. THE Scene_Module SHALL derive the mode (`STATES`, `POLES_ONLY`, `NO_SIGNALS`, `ABSENT`) in one pure function of the manifest fields and the NetworkGeometry availability, and SHALL render every error path of Requirement 8 criteria 3 and 4 as `POLES_ONLY`.
6. FOR ALL combinations of (`signalStateKeys` absent, empty, non-empty) and (NetworkGeometry present, absent), THE mode function SHALL return exactly one mode and SHALL return `STATES` only when both `signalStateKeys` is non-empty and NetworkGeometry is present and every needed chunk is verified (property test).

### Requirement 11: Vehicles per class, placed on their lane (REQ-3D-SUMO-SCENE-11, P0)

**User Story:** As a planner, I want to tell cars, motorcycles, buses and trucks apart in 3D and to see them on their lanes, so that the replay reads like the network.

#### Acceptance Criteria

1. THE Vehicle_Layer SHALL keep one distinct mesh for each of `passenger` (car), `motorcycle`, `bus` and `truck` as defined in the `3d-playback` mesh table (`3d-playback` Requirement 2 criteria 7 to 9), and THIS spec SHALL add no second mesh definition for these types.
2. THE Playback_Module test suite SHALL assert, in one unit test over the four mesh specs, that `meshSignature` of `passenger`, `motorcycle`, `bus` and `truck` are pairwise distinct, that each `lengthMeters` equals the `VTYPE_DEFAULTS` length (`passenger`, `motorcycle`, `truck`) or `TRANSIT_BUS_LENGTH_METERS` (`bus`), and that the widths are ordered `motorcycle` < `passenger` < `truck` < `bus` or equal for the last two.
3. THE Vehicle_Layer SHALL use the trajectory frame position as the front-bumper reference point of the vehicle (the SUMO FCD convention) and SHALL place the mesh so that its front face is at that position and its body extends backwards along the heading, and SHALL use the frame `headingDeg` as the rotation.
4. WHEN the Zona Río fixture run is replayed, every rendered vehicle at the first frame of each vehicle SHALL have its mesh center within half of the `widthMeters` of the lane it occupies in the SUMO output, measured against the fixture NetworkGeometry lane shapes (integration test, A-05).
5. THE Vehicle_Layer SHALL draw vehicles above the Network_Ground_Layers and SHALL draw the Network_Ground_Layers below the Building_Layer, so that no building or lane hides a vehicle (Requirement 12).
6. THE Vehicle_Class_Legend SHALL list each Rendered_Vehicle_Type present in the run with its swatch color, its label from the `3d-playback` catalog and its visible vehicle count at the current simulation time, and the counts SHALL sum to the number of visible vehicles.
7. WHERE the run has trajectory vehicles of a Rendered_Vehicle_Type, THE Vehicle_Class_Legend SHALL list that type, and WHERE it has none, THE Vehicle_Class_Legend SHALL not list it.
8. FOR ALL lists of visible vehicles over the four types, THE Vehicle_Class_Legend counts SHALL equal the Vehicle_Grouper counts (property test, reusing 3d-playback Property 1).

### Requirement 12: Layer order and visual hierarchy (REQ-3D-SUMO-SCENE-12, P0)

**User Story:** As a planner, I want the lanes to look like asphalt under the vehicles and the buildings, so that the scene stays readable and the vehicles are never covered.

#### Acceptance Criteria

1. THE Network_Ground_Layers SHALL be inserted in this order, from bottom to top: lane surfaces, junction and connection surfaces, lane markings, direction arrows, Signals_Layer; and SHALL be inserted above the base-map road and water layers and below the Building_Layer and the base-map label layers.
2. THE Vehicle_Layer SHALL stay the topmost 3D custom layer, drawn after every Network_Ground_Layer, as defined in `3d-playback`.
3. THE Network_Ground_Layers SHALL use opaque fills (opacity 1) for lane and junction surfaces, so that base-map roads under them do not show through.
4. WHEN the style has no building layer or no label layer to insert before, THE Scene_Module SHALL insert the Network_Ground_Layers above the last base-map layer and log category `PLAYBACK_SCENE_LAYER_ANCHOR_MISSING` once per run.
5. WHEN the Replay_Session ends or the map style reloads, THE Scene_Module SHALL remove its sources and layers, and re-add them after the style reload, so that no source or layer id is duplicated.
6. THE Scene_Module SHALL use fixed, documented layer and source ids with the prefix `scene-`, so that a test and the editor can tell them apart from the editor overlay ids.

### Requirement 13: Buses come from transit lines only (REQ-3D-SUMO-SCENE-13, P0)

**User Story:** As a planner, I want to be told when a scenario has no transit lines and how to add one, so that I do not expect buses that I never defined.

#### Acceptance Criteria

1. THE Playback_Module SHALL draw `bus` vehicles only from `bus` vehicles present in the trajectory chunks, and THE Playback_Module and the demand builder SHALL generate no `bus` vehicle (product rule: buses come only from transit lines).
2. WHERE the result manifest `inputSummary.transitRouteCount` is 0, THE Vehicle_Class_Legend SHALL show the No_Transit_Note and the Transit_Hint.
3. WHERE the result manifest has no `inputSummary` and the run has no `bus` vehicle in any decoded chunk, THE Vehicle_Class_Legend SHALL show "Transit lines could not be determined for this run." and SHALL not show the No_Transit_Note.
4. WHERE `inputSummary.transitRouteCount` is greater than 0 and the run has no `bus` vehicle in any decoded chunk, THE Vehicle_Class_Legend SHALL show "This scenario has transit lines, but no bus ran in the simulated window." and SHALL not show the No_Transit_Note.
5. THE Transit_Hint SHALL read "Add a transit line in the editor: choose the New bus route tool." and SHALL link to the editor for the scenario version of the run, with a link that opens the editor at the transit route tool when the editor supports it (Requests to other owners, X-07).
6. THE Scene_Summary SHALL include the No_Transit_Note when the Vehicle_Class_Legend shows it.
7. THE `2d-editor` SHALL expose the transit route tool by a visible, keyboard-reachable control with the accessible name "New bus route" in the editor toolbar, so that the Transit_Hint names a control that exists (X-07, owner `map-editor-agent`).
8. FOR ALL combinations of (`transitRouteCount` absent, 0, positive) and (bus vehicles present, absent), THE transit message function SHALL return exactly one message key, and SHALL return the No_Transit_Note key only when `transitRouteCount` is 0 (property test).

### Requirement 14: Motorcycles in the default demand (REQ-3D-SUMO-SCENE-14, P0)

**User Story:** As a planner, I want motorcycles in the default synthetic traffic, so that the motorcycle mesh shows up in a default run, with the assumption stated.

#### Acceptance Criteria

1. THE `geo-agent` SHALL add the assumptions table `default-demand-1.1.0` to `packages/demand` with `vehicle_class_split` equal to `passenger` 0.87, `motorcycle` 0.05, `truck` 0.08, and every other Default_Assumptions value equal to `default-demand-1.0.0` (the motorcycle share is taken from the passenger share).
2. THE `contracts-agent` SHALL set `DEFAULT_DEMAND_ASSUMPTIONS_VERSION` to `default-demand-1.1.0`, SHALL keep `ASSUMPTIONS_VERSION_PATTERN` valid for both versions, and SHALL update the TypeScript and Python constants and parity fixtures together.
3. THE `packages/demand` Demand_Builder SHALL keep the `default-demand-1.0.0` table, so that a rebuild with `assumptionsVersion` `default-demand-1.0.0` produces the same bytes as before, and every existing demand revision SHALL stay `default-demand-1.0.0` and immutable.
4. WHEN `build_default_request` runs with `default-demand-1.1.0`, THE Demand_Builder SHALL split each pair volume among `passenger`, `motorcycle` and `truck` by the largest-remainder method on the split, with ties broken by the order `passenger`, `motorcycle`, `truck`, so that the three class volumes add up to the pair volume.
5. WHEN `build_default_request` runs with `default-demand-1.1.0`, THE Demand_Builder SHALL emit `motorcycle` OD_Cells with the `motorcycle` vType of `VTYPE_DEFAULTS` and SHALL emit no `bus`, `taxi`, `delivery`, `trailer`, `coach` or `bicycle` OD_Cell.
6. WHEN a default build with `default-demand-1.1.0` succeeds, THE Demand_Builder SHALL record in `assumptions.defaultProfile` the class split and the motorcycle volume, `synthetic` `true`, `dataLabel` `SYNTHETIC_DEMAND`, and `assumptionsVersion` `default-demand-1.1.0`, so that any motorcycle volume answers "where did this number come from?".
7. THE 2D editor and the 3D legend SHALL show the label "synthetic" and the assumptions version next to default demand volumes, unchanged from D-15.
8. THE `geo-agent` SHALL record the D-15 successor in `docs/AIDLC_SPEC_MAP.md` (a request to the owner of that document, X-05), stating that the default split changes from 92/8 to 87/5/8 as a hypothesis, not an observation.
9. IF the share of unroutable `motorcycle` trips of a default build exceeds the `maxUnroutableFraction` Limits_Parameters value, THEN THE Demand_Builder SHALL fail the build with `DEMAND_UNROUTABLE_THRESHOLD` as for every other class.
10. FOR ALL pair volumes from 0 to 100000 vehicles per hour, THE class split SHALL return non-negative integers that sum to the pair volume, and each class volume SHALL differ from the exact share by less than 1 (property test, Hypothesis).
11. FOR ALL generated default requests, building twice with `default-demand-1.1.0` SHALL produce a byte-identical Demand_Request and equal artifact checksums (property test, extending synthetic-demand Property 18).

### Requirement 15: Measured performance (REQ-3D-SUMO-SCENE-15, P0)

**User Story:** As a project owner, I want fps, memory and load times measured with lanes, signals and vehicles, so that performance claims come from numbers.

#### Acceptance Criteria

1. THE Scene_Benchmark SHALL replay a fixed fixture for 60 seconds of wall time at speed 1 with the Network_Ground_Layers, the Signals_Layer and the Vehicle_Layer at 300 and at 1000 visible vehicles, on the Zona Río NetworkGeometry fixture and on one larger synthetic NetworkGeometry fixture with at least 5,000 lanes.
2. THE Scene_Benchmark SHALL record fps p50 and p5 from per-frame times, JS heap used (where the browser exposes it, else "not available"), the NetworkGeometry parse and build durations, the time to first lane render, and the main-thread longest task during build.
3. THE Playback_Module SHALL append the Benchmark_Machine definition, the commit SHA, the date and each measured number to `apps/web/src/features/playback/PERFORMANCE.md`, in a section "SUMO scene", without removing existing sections.
4. THE `PERFORMANCE.md` section SHALL state each target as a hypothesis with starting values (fps p50 at least 30 and p5 at least 20 at 300 and at 1000 vehicles; first lane render at most 3 s after the NetworkGeometry response; no main-thread task above 50 ms during build) and SHALL mark each as met or not met from the recorded number.
5. IF the measured fps over the last 5 seconds of wall time is below 20, THEN THE Playback_Module SHALL apply the `3d-playback` performance fallback (Requirement 6 criterion 5), and the Network_Ground_Layers SHALL stay drawn.
6. IF the Scene_Benchmark records a target as not met, THEN THE Playback_Module SHALL document the measured number and the chosen mitigation in `PERFORMANCE.md` before the spec is marked complete, and SHALL not state the target as met.
7. THE Playback_Module SHALL not claim a capacity (vehicles, lanes, signals) that no recorded benchmark number supports.

### Requirement 16: Truthfulness labels in the scene (REQ-3D-SUMO-SCENE-16, P0)

**User Story:** As a planner, I want the 3D scene to say that it shows simulated vehicles and signals over synthetic demand, so that I never read it as observed traffic.

#### Acceptance Criteria

1. THE Playback_Module SHALL keep the Label_Bar `REPLAY` label, the `SIMULATED` label and the `SYNTHETIC DEMAND` label visible while the Network_Ground_Layers and the Signals_Layer are shown, unchanged from `3d-playback` Requirement 7.
2. THE Scene_Summary SHALL state "Simulated vehicles and signals over synthetic demand, not observed traffic." whenever the Signals_Layer or the Vehicle_Class_Legend is shown.
3. THE Signals_Layer SHALL show no signal color for a run whose Signal_Artifact is absent or failed verification (Requirement 10), and the Playback_Module SHALL contain no code path that derives a signal state from vehicle positions, speeds, time of day or a fixed cycle.
4. THE Playback_Module SHALL show a failed or incomplete run as failed (`3d-playback` Requirement 9) and SHALL render no lanes, signals or vehicles from a failed run.
5. THE Playback_Module SHALL show the OSM attribution and the tile attribution while the Network_Ground_Layers are shown (`3d-playback` Requirement 2 criterion 6), because the geometry derives from OSM.
6. THE Playback_Module SHALL use no phrase of the Banned_Wording_List in any string of this spec, checked by the existing catalog test.

### Requirement 17: Accessibility, i18n and layer controls (REQ-3D-SUMO-SCENE-17, P1)

**User Story:** As a planner who uses a keyboard or a screen reader, I want the scene information as text and the layers as controls, so that the 3D scene does not hide information in the picture.

#### Acceptance Criteria

1. THE Scene_Summary SHALL describe, as text, the lane count, the number of signalized intersections, the Signal_Summary_Line and the Vehicle_Class_Legend counts, using "road segment" and "intersection" in copy.
2. THE Playback_Module SHALL offer labeled switches "Lanes and markings", "Direction arrows" and "Traffic signals", reachable by keyboard, on by default, and a switch SHALL change only the visibility of its layers.
3. THE Playback_Module SHALL announce in the Live_Region, once per user action and never per clock tick, the Fallback_Note, the Signals_Unavailable_Note, a signal verification failure and a switch change.
4. THE Playback_Module SHALL take every user-visible string of this spec from the Message_Catalog in the `playback` namespace in `es-MX` and `en-US`, and the `es-MX` No_Transit_Note SHALL read "No hay líneas de transporte en este escenario".
5. THE Vehicle_Class_Legend SHALL be a labeled list reachable by keyboard and SHALL pass an axe-core run in the browser suite with zero violations.
6. THE Signals_Layer colors SHALL meet a contrast ratio of at least 3:1 against the asphalt color `#202124` (WCAG 1.4.11), checked by a unit test over the five Head_Appearance colors.

## Assumptions and open decisions

- A-01: SUMO export method. The Runner uses the SUMO additional-file `timedEvent` of type `SaveTLSStates` (valid in the SUMO 1.28 XSD, `additional_file.xsd`, with optional `source`), which writes `tlsState` rows (`time`, `id`, `programID`, `phase`, `state`) as defined by `tlsstates_file.xsd`, instead of a TraCI loop calling `getRedYellowGreenState` each step. Reasons: the Runner already produces its outputs from one `sumo` process and file outputs (`fcd.xml`, `edgedata.xml`), so no step-coupled client is added; the output is deterministic and covered by the `.sumocfg` checksum; TraCI would add a second process or library and a per-step cost. The row count is one per signal per step, so the Signal_Decimator is required. Task 3.1 of this spec verifies on the real SUMO 1.28 binary that omitting `source` writes every signal, and falls back to one `timedEvent` per `tlsId` with one destination file each if it does not. The alternative `SaveTLSSwitchStates` (rows only at switches) is a fallback if the real output proves too large to decimate within limits.
- A-02: Right-hand traffic and lane index 0 as the rightmost lane (SUMO default) are assumed for the signal head offset (Requirement 9 criterion 1). Tijuana drives on the right.
- A-03: Signal heads are placed per controlled link at the stop line of the `fromLane`. A real intersection has signal faces mounted at corners or on mast arms; the drawing is schematic and the Scene_Summary says so.
- A-04: The bounds `SIGNAL_CHUNK_SECONDS` 600, `MAX_SIGNAL_STATE_KEYS`, `MAX_SIGNALS_PER_CHUNK`, `MAX_SIGNAL_CHANGES_PER_CHUNK` 20,000, `MAX_SIGNAL_CHUNK_BYTES` 8 MiB and `DEFAULT_SIGNAL_HEAD_LIMIT` 4,096 are starting hypotheses. `contracts-agent` sets final values from the measured size of the Zona Río fixture signal output and the 4 km² study area cap, and records them in `DECISIONS.md`.
- A-05: The 11.4 lane-alignment check uses the SUMO FCD output with lane ids of the fixture run (as `3d-playback` A-04), because `TrajectoryChunk` carries no lane id. It runs only in the fixture integration test.
- A-06: Lane polygons are built in the browser worker with a local equirectangular meter-to-degree conversion around each lane. Over the 4 km² study area cap the approximation error is expected to be small; Requirement 1 criterion 2 sets a 1 cm tolerance and the property test measures it, so the claim stays a hypothesis until that test passes. A polygon library such as `@turf/buffer` is not added (YAGNI); a property test guards the tolerance.
- A-07: The opaque lane fill covers the base-map road drawing under it. The base-map road layers are not modified.
- A-08: The 3d-playback `PERFORMANCE.md` hypotheses (fps p50 at least 30, p5 at least 20) are reused as starting values here and replaced by measured numbers.
- A-09: Lanes are flat ground layers. With the visual terrain on (`3d-playback` Requirement 14), the lanes follow the base map drape because MapLibre drapes fill and line layers over terrain, while vehicle Height_Placement stays as in `3d-playback`. If measurement shows lanes and vehicles diverge visibly on terrain, a follow-up is opened; terrain default is off.
- A-10: The `inputSummary` field is the smallest addition that lets the playback say "no transit lines" truthfully. A vehicle count of zero buses alone cannot tell "no lines" from "no bus departed in the window" (Requirement 13 criteria 2 to 4).
- A-11: Signal chunks reuse the Artifact_Bucket, the run results prefix and the existing presign path, so no IAM, bucket or table change is expected. If the existing key-prefix policy or the `MAX_RESULT_URLS` bound blocks the new keys, `infra-agent` is asked through the Request_Register.
- A-12: `3d-playback` A-21 says the default demand has no motorcycle and the 2D replay has no motorcycle icon. After `default-demand-1.1.0` motorcycles appear in default runs, and the 2D replay draws them with the `generic` icon. Whether to add a motorcycle Icon_Class to the 2D replay is an open question for the product owner; this spec does not change the 2D replay.
- A-13: Changing the Runner adds an output file to the `.sumocfg` header, which changes the `.sumocfg` checksum and therefore possibly the run fingerprint and the comparability inputs. The signal output does not change vehicle dynamics. Whether the comparability gate treats a Runner version difference as incomparable must be confirmed with `comparison-agent` before the Runner change merges (X-08).
- A-14: The network revision id of a run is available from the run record; the area id needed by the editor artifact endpoint is assumed to be available from the Playback_Route context or the run record. Confirm with `web-shell-agent` and `simulation-agent` (X-09).

## Risks

- R-01: Signal output size. One row per signal per step over a long run is large before decimation. Mitigation: streaming parse and decimation in the Runner, chunk bounds (Requirement 6 criterion 6), and the measured size recorded in `DECISIONS.md`.
- R-02: Thousands of lane polygons may exceed the fps hypothesis on the Benchmark_Machine. Mitigation: one source and one fill layer, worker build, the Requirement 15 benchmark with a larger fixture, and the existing fps fallback.
- R-03: Schematic signal heads may be read as the real signal hardware. Mitigation: A-03 and the Scene_Summary text.
- R-04: Motorcycles with `lane allow` restrictions or small gaps may produce unroutable trips on some gateway edges. Mitigation: Requirement 14 criterion 9 and the per-class routability report.
- R-05: A Runner change that alters the `.sumocfg` checksum can make old and new runs incomparable (A-13).
- R-06: The editor transit tool may not be reachable by a deep link yet (Requirement 13 criterion 5). Mitigation: the hint text works without the deep link, and the link goes to the editor for the scenario version.
