# Design Document: 3d-playback

## Overview

`3d-playback` replays the stored result of a finished run in 3D. It has two parts:

1. **Playback_Core** (`packages/playback`, `@simtj/playback`). Pure TypeScript with no DOM, WebGL, network or timer. It holds the Chunk_Decoder, the Simulation_Clock, the Interpolator with shortest-arc heading, Height_Placement, the Vehicle_Grouper, the vehicle mesh specs, the chunk planner, the congestion color ramp (P1), the role view model and the Scene_Summary model. Every `FOR ALL` criterion of the requirements targets a function in this package, except the Mercator round trip, which targets the placement module of the feature because Requirement 3.2 names `MercatorCoordinate`.
2. **Playback_Module** (`apps/web/src/features/playback`). The React feature. It owns the Vehicle_Layer (a Three.js MapLibre custom layer in the map's WebGL2 context), the Building_Layer, the Telemetry_Layer, the highlight and Congestion_Layer, the Chunk_Loader with its Web Worker, the Terrain_Toggle, the Playback_Controls, the Scene_Summary panel, the WebGL fallback, the role-based view and the benchmark with `PERFORMANCE.md`.

**Post-design amendment (2026-10-31, commit d40750b).** The requirements changed after this design was first written: the Realtime_Host, Realtime_Controller and Playback_Route enter the glossary, the out-of-scope list gives the controller to `realtime-mqtt` and its start and stop to the `web-shell-auth` Realtime_Host, new Requirement 15 adds LIVE telemetry on `/projects/:projectId/playback?runId=` (G3), and new A-17 records that the live route is guarded by `run.replay`. Cross-spec rulings applied in place: playback opens no MQTT connection and reads `realtime.runState` (`RunStateSnapshot = { runId, displayedState, connection } | null`), `realtime.telemetrySample` and `realtime.replayReady` from the App_Event_Bus (G3, `web-shell-auth` G-11); a project with `deleting = true` answers 404 on every project route, which playback treats as not found (geo X-18/X-19). Already in the design and unchanged: the LIVE/REPLAY label on every path (7.7), the open `vehicleType` with `RENDERED_VEHICLE_TYPES` and the Generic_Mesh (A-16), visual-only terrain (D-13) with the v6 exaggeration divided out (PB-2), and `es-MX` values for every key. Gaps X-06 and X-09 and risk R-04 are resolved by these amendments; PB-14 and PB-15 and Property 20 are new.

**Amendment (Replay 2D, Requirements 16 to 20).** The same trajectories can be replayed top-down in 2D with oriented vehicle icons, with no Three.js, over the editor's read-only `SumoNetworkView`. The design adds a Replay_Session (one Chunk_Loader and one Simulation_Clock above both views), a Vehicle_Layer_2D, an Icon_Class model, a Repeat (loop) mode in the clock and a 2D/3D switch. See "Replay 2D mode" below for the boundary decision (PB-16), the interface and the owners. Clock and chunk-planner changes are additive; Properties 12 and 14 are amended and Properties 21 to 24 are new.

The design changes no shared file. Every shared shape is imported from `@simtj/contracts`. The shell pieces (Map_Provider, App_Event_Bus, Api_Client, Client_Logger, `announce`, Label_Bar slot, Message_Catalog, Error_Presenter, `useCurrentRole`) are imported from `apps/web/src/shared`. Requests to other owners are listed in "Cross-spec gaps".

### Research findings that shape the design

| Finding | Source | Design consequence |
|---|---|---|
| `map.queryTerrainElevation(lngLat)` returns `null` when terrain is off. Otherwise it returns the elevation **already multiplied by the terrain exaggeration**. The docs say so, and the source calls `terrain.getElevationForLngLat`, whose `getElevation` returns `getDEMElevation(...) * this.exaggeration`. It returns `0` where no DEM data has loaded, and the internal `getElevationAndDEMStateForLngLat` distinguishes that `0` from 0 m. | [MapLibre `Map` API](https://maplibre.org/maplibre-gl-js/docs/API/classes/Map/), `src/ui/map.ts` and `src/render/terrain.ts` on `maplibre-gl-js` `main` (package version 6.16.0, read 2026-10-31) | Resolves A-14. The Elevation_Sampler divides the query result by the active exaggeration, so Height_Placement applies `TERRAIN_EXAGGERATION` exactly once. A `0` reading with DEM not loaded is "no value" (14.12). The check is repeated against the version pinned at implementation (PB-2). |
| The v6 custom layer `render` signature is `render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput)`, with `options.modelViewProjectionMatrix`. `renderingMode: '3d'` shares the depth buffer. | `src/style/style_layer/custom_style_layer.ts` on `main` | The Vehicle_Layer uses the two-argument form. The skill's one-argument example is corrected here. |
| Three.js removed WebGL 1 support in r163. MapLibre v6 owns a WebGL2 context. | Three.js release notes r163, `maplibre-threejs-overlay` skill | Detection requires WebGL2. A browser with only WebGL 1 gets the Requirement 11.2 fallback (PB-3). |
| MapLibre `fill-extrusion` layers render on the terrain surface when terrain is on. No per-building offset is needed. | `maplibre-terrain-rendering` skill, MapLibre examples | 14.14 needs no code beyond keeping the Building_Layer a `fill-extrusion` layer. |
| MapLibre keeps tiles in memory and uses the browser HTTP cache only. The shell bans service workers, Cache Storage and IndexedDB. | `web-shell-auth` design, research row and 8.3 | 2.2 and 14.17 hold if this feature writes nothing to storage, which a unit test and the shell's bundle scan check. |
| `chunk_frames` gzips `canonical_json(chunk) + "\n"` with `mtime=0`, `compresslevel=6`. `endSimTimeSeconds` of chunk k equals `startSimTimeSeconds` of chunk k+1. Checksums are `sha256:<hex>` over the stored bytes. | `simulation-lifecycle` design, Trajectories section; `data-contracts` `Sha256ChecksumSchema` | The Chunk_Loader hashes the fetched compressed bytes and decompresses them with `DecompressionStream('gzip')`. Contiguity lets one decoded chunk reveal its neighbor's start time (PB-4). |
| `GET /runs/{runId}/results` returns `RunResultsView { run, manifest, urls: [{ s3Key, url, expiresAt }] }`, with `expiresIn` 900, and returns 409 `VALIDATION_ERROR` for a run that is not `SUCCEEDED`. | `simulation-lifecycle` design | The Chunk_Loader maps `trajectoryKeys` to URLs by `s3Key` and uses `expiresAt` for refresh. |
| The shell route `/projects/:projectId/playback` is guarded by `run.replay`, which all four Roles hold. The live route `/projects/:projectId/runs/:runId/live` is also guarded by `run.replay` (A-17). The shell Realtime_Host starts the headless Realtime_Controller whenever the route has an Active_Run_Id (the live route or `/playback?runId=`) and `can('run.viewLive')`, keeps it for the same `runId`, and stops it before another run. The controller publishes `realtime.runState` and emits `realtime.telemetrySample` (`{ runId } & TelemetrySample`) and `realtime.replayReady` (`{ runId, projectId, correlationId }`). | `web-shell-auth` design (Realtime_Host WS-16, event map), `realtime-mqtt` design (Requirement 14, RT-17, Run_State_Channel payload) | Playback never depends on the live route and never starts a controller. It only reads the bus. See "Routes and the 3D Player" and "Live feed". |
| While `deleting` is `true`, every project route returns 404 `NOT_FOUND`. A project with an active run cannot be deleted (`409 PROJECT_HAS_ACTIVE_RUNS`), so deletion can only meet a replay session, not a live one. | `web-shell-auth` design research row (geo Requirement 29), cross-spec notes geo X-18/X-19 | A 404 at any point of a session ends it as not found (PB-15). |

### Routes and the 3D Player (realtime-mqtt X-06)

`realtime-mqtt` X-06 reports that its Player view can never render, because the shell guards its route with `run.viewLive`. Playback avoids the same problem in four ways:

1. **One route for every Role.** Playback mounts only under `/projects/:projectId/playback`, which the shell guards with `run.replay`. All four Roles hold `run.replay`, so the Route_Guard renders the module for a 3D Player.
2. **The run comes from a search parameter, not a route segment.** The active run is `?runId=run-…`, validated with `ID_PATTERNS.run`, and is written into `map.view.runId` (15.1). When the parameter is absent, it comes from `map.view.runId`, and the module writes it back into the URL with a `replace` navigation, so the Realtime_Host sees the same Active_Run_Id (PB-14). No new route is needed, and no route carries a live-only permission (PB-1).
3. **Live versus stored is decided inside the module.** The Role_Gate checks `run.viewLive` and the view model (`derivePlaybackView`) picks the layers. A Player who opens a non-terminal run gets "Replay is available after the run succeeds." on the same route (13.5). Nothing redirects the Player to the live route.
4. **"Open replay" stays on the playback route.** After `realtime.replayReady`, the action changes the module's mode in place (7.5). Playback renders no link to `/runs/:runId/live`.

Playback depends on the `realtime` module for telemetry events, but only through the bus. Resolved by A-17 (formerly gap X-06): the shell Realtime_Host starts the Realtime_Controller on `/playback?runId=` when the Session_Role holds `run.viewLive`, so the events arrive while the playback route is open (15.3). Playback opens no MQTT or WebSocket connection, starts or stops no controller and imports nothing from `features/realtime` (15.4).

## Architecture

```mermaid
flowchart LR
  subgraph shell["apps/web/src/shared (web-shell-auth)"]
    mp["Map_Provider useMap() + simtj-terrain"]
    bus["App_Event_Bus map.view, labels.dataMode, realtime.runState, realtime.* events"]
    host["Realtime_Host (starts Realtime_Controller, not playback)"]
    api["Api_Client"]
    log["Client_Logger"]
    ann["announce / Live_Region"]
    i18n["Message_Catalog t()"]
    role["useCurrentRole()"]
  end
  subgraph feature["apps/web/src/features/playback"]
    view["PlaybackView (session reducer)"]
    gate["Role_Gate"]
    loader["Chunk_Loader"]
    worker["chunk-worker (verify, gunzip, parse, decode)"]
    vl["Vehicle_Layer (custom, Three.js)"]
    bl["Building_Layer (fill-extrusion)"]
    tl["Telemetry_Layer (circle)"]
    hl["Highlight + Congestion layers (line)"]
    terr["Terrain_Controller + Elevation_Sampler"]
    ui["Playback_Controls, Scene_Summary, Terrain_Toggle, fallbacks"]
    loop["Playback_Loop (rAF → clock.advance)"]
  end
  subgraph core["packages/playback (pure)"]
    dec["decodeChunk"]
    clk["Simulation_Clock"]
    itp["Interpolator"]
    hp["placeHeights"]
    grp["groupVehicles"]
    plan["planChunks / chooseEvictions"]
    vm["derivePlaybackView"]
    lf["reduceLiveFeed / liveDots"]
    ss["buildSceneSummary"]
    ramp["colorForValue"]
    specs["VEHICLE_MESH_SPECS"]
  end
  contracts["@simtj/contracts"]
  s3[("S3 via presigned GET")]
  runapi["Run_Api GET /runs/{runId}, /results"]

  view --> gate --> contracts
  view --> vm
  view --> loader --> api --> runapi
  loader -->|fetch bytes| s3
  loader --> worker --> dec --> contracts
  loader --> plan
  loop --> clk
  vl --> itp & hp & grp & specs
  vl --> terr
  view --> bl & tl & hl
  hl --> ramp
  ui --> ss
  view --> bus & log & ann & i18n & role
  host -->|"controller emits"| bus
  view -->|"bus events → live-feed binding"| lf
  tl --> lf
  vl & bl & tl & hl & terr --> mp
```

### Open-run sequence

```mermaid
sequenceDiagram
  participant U as User
  participant V as PlaybackView
  participant A as Api_Client
  participant L as Chunk_Loader
  participant W as chunk-worker
  participant C as Simulation_Clock
  participant VL as Vehicle_Layer
  U->>V: open /projects/p/playback?runId=r
  V->>V: Role_Gate(run.replay) else FORBIDDEN copy (13.11)
  V->>A: GET /runs/{runId} (X-Correlation-Id)
  alt status SUCCEEDED with resultManifestS3Key
    V->>L: open(run)
    L->>A: GET /runs/{runId}/results
    A-->>L: RunResultsView (parsed, labels checked 9.6)
    V->>C: createSimulationClock(durationSeconds), blocked=true
    L->>L: planChunks(t=0)
    L->>W: fetch(url) bytes → verify sha256 → gunzip → parseContract → decode
    W-->>L: DecodedChunk (transferable typed arrays)
    L-->>V: chunk ready → clock.setBlocked(false)
    V->>VL: setTrackWindow(window)
    loop each animation frame while playing
      V->>C: advance(frameDelta)
      VL->>VL: interpolateAt(t), placeHeights, groupVehicles, setMatrixAt
    end
  else FAILED / CANCELLED / non-terminal / error
    V->>V: status copy, no vehicles (9.2–9.5, 13.5)
  end
```

### Live-telemetry sequence (Requirement 15)

```mermaid
sequenceDiagram
  participant U as User
  participant H as Realtime_Host (shell)
  participant RC as Realtime_Controller (realtime-mqtt)
  participant B as App_Event_Bus
  participant V as PlaybackView
  participant LF as live-feed binding + reduceLiveFeed
  participant TL as Telemetry_Layer
  U->>V: open /projects/p/playback?runId=r
  V->>B: set map.view.runId = r (15.1)
  H->>H: route has runId and can(run.viewLive)
  H->>RC: start({ projectId: p, runId: r })
  V->>V: GET /runs/r → non-terminal, grants viewLive (15.5)
  RC-->>B: emit realtime.telemetrySample { runId, ...sample }
  B-->>LF: event (runId ≠ r → ignored, 15.6)
  LF-->>V: lastSampleAtMs, dots
  V->>TL: setData(liveDots) and Label_Bar LIVE (7.2, 7.3)
  Note over V: no sample for 10 s → "Waiting for live samples.", NO_RUN (15.8)
  RC-->>B: set realtime.runState { runId: r, displayedState.status }
  B-->>LF: terminal status → dots cleared (15.10)
  RC-->>B: emit realtime.replayReady { runId: r }
  LF-->>V: replayReadyReceived → dots removed, "Open replay" (7.5)
  U->>V: Open replay
  V->>V: GET /runs/r → Requirement 9.1 → replay load (15.7)
```

The module never calls the Realtime_Host or the controller. When the Session_Role lacks `run.viewLive`, the Host starts nothing and the module subscribes to nothing (13.4).

### Simulation_Clock states

```mermaid
stateDiagram-v2
  [*] --> Paused
  Paused --> Playing: play() [not blocked]
  Paused --> PlayPending: play() [blocked]
  PlayPending --> Playing: setBlocked(false)
  Playing --> PlayPending: setBlocked(true)
  Playing --> Paused: pause() / step() / reaches durationSeconds
  PlayPending --> Paused: pause() / step()
  Playing --> Playing: advance(d), seek(t), setSpeed(m)
  Paused --> Paused: seek(t), setSpeed(m), step(±1)
```

`PlayPending` is the 8.9 state: the user wants playback, but the chunk for the current time is not decoded, so time does not advance. The UI shows "Loading replay data" with the chunk index. `isPlaying` is true only in `Playing`.

### Module layout

```text
packages/playback/
├── package.json                 @simtj/playback; deps: @simtj/contracts; devDeps: fast-check, vitest
└── src/
    ├── index.ts
    ├── constants.ts             TERRAIN_EXAGGERATION, PLAYBACK_SPEEDS, timing and cache constants
    ├── decoder.ts               decodeChunk, normalizeHeading
    ├── clock.ts                 createSimulationClock, frameDeltaTicks
    ├── track-window.ts          buildTrackWindow
    ├── interpolator.ts          interpolateAt, createInterpolator, interpolateHeading
    ├── height.ts                placeHeights, resolveBaseHeights
    ├── grouper.ts               groupVehicles, GENERIC_GROUP
    ├── vehicle-meshes.ts        VEHICLE_MESH_SPECS, meshSignature
    ├── chunk-plan.ts            planChunks, chooseEvictions, chunkDistance
    ├── congestion-ramp.ts       DEFAULT_CONGESTION_RAMP, rampPosition, colorForValue (P1)
    ├── view-model.ts            derivePlaybackView, isTelemetryFresh
    ├── live-feed.ts             reduceLiveFeed, liveDots, effectiveRunStatus (Requirement 15)
    ├── camera.ts                deriveEntryCamera, reconcileCamera
    ├── detail.ts                decideVisibleCount, selectShownVehicles
    ├── scene-summary.ts         buildSceneSummary, formatSimTime
    ├── icon-class.ts            ICON_CLASSES, iconClassFor, legendEntries (Requirement 17)
    ├── replay-frame.ts          buildReplayFeatures (Requirement 16)
    ├── view-switch.ts           ReplayState, switchViewMode (Requirement 19)
    ├── *.test.ts                colocated unit and property tests
    └── testing/arbitraries.ts   fast-check arbitraries built on @simtj/contracts/testing

apps/web/src/features/playback/
├── index.tsx                    default export PlaybackFeature(FeatureEntryProps)
├── PlaybackView.tsx             composition, session reducer, Feature_Boundary-safe error relay
├── endpoints.ts                 defineEndpoint: runs.get, runs.results, scenarios.get, network artifact
├── role-gate.ts                 createRoleGate
├── session/                     playback-session.ts (reducer), use-run-session.ts, shared-view.ts,
│                                route-run.ts, live-feed-binding.ts
├── chunks/                      chunk-loader.ts, chunk-worker.ts, worker-protocol.ts, checksum.ts
├── layers/                      vehicle-layer.ts, placement.ts, mesh-factory.ts, building-layer.ts,
│                                telemetry-layer.ts, highlight-layer.ts, congestion-layer.ts, layer-ids.ts
├── terrain/                     terrain-controller.ts, elevation-sampler.ts, attribution-html.ts,
│                                TerrainToggle.tsx, TerrainNote.tsx, TerrainAttribution.tsx
├── controls/                    PlaybackControls.tsx (incl. Repeat_Toggle), keymap.ts, playback-loop.ts
├── summary/                     SceneSummary.tsx
├── fallback/                    detect-webgl.ts, WebGLFallback.tsx, ContextLostPanel.tsx
├── replay/                      replay-session.ts, ReplaySessionProvider.tsx, use-replay-session.ts (Requirements 16, 19)
├── layers2d/                    vehicle-icons.ts, vehicle-layer-2d.ts, Replay2DLayer.tsx, ReplayLegend.tsx,
│                                ReplayDisclosure.tsx, ViewModeSwitch.tsx, layer-ids-2d.ts
├── logging.ts                   PLAYBACK_LOG_CATEGORIES, buildPlaybackLog
├── bench/                       playback.bench.ts (Playwright), synthetic-fixture.ts, report.ts
└── PERFORMANCE.md
```

## Components and Interfaces

All Playback_Core signatures below are exported from `@simtj/playback`. Contract types come from `@simtj/contracts`: `TrajectoryChunk`, `ResultManifest`, `Run`, `RunStatus`, `TelemetrySample`, `ErrorEnvelope`, `Role`, `Permission`, `RunId`, `SumoId`, `parseContract`, `authorize`, `ROLES`, `PERMISSION_MATRIX`, `RENDERED_VEHICLE_TYPES`, `VEHICLE_CLASSES`, `VTYPE_DEFAULTS`, `TRANSIT_BUS_LENGTH_METERS`, `DEFAULT_TRAJECTORY_SAMPLE_SECONDS`, `MAX_FRAMES_PER_TRAJECTORY_CHUNK`, `MAX_VEHICLES_PER_TRAJECTORY_CHUNK`, `MAX_TELEMETRY_VEHICLES_PER_PART`, `MAX_TELEMETRY_PARTS`, `ID_PATTERNS`, `SIMULATED`, `SYNTHETIC_DEMAND`.

### Constants (`constants.ts`)

```ts
export const TERRAIN_EXAGGERATION = 1.0;                       // 14.9, the only exaggeration value
export const PLAYBACK_SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16] as const;   // 4.2
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];
export const TICKS_PER_SECOND = 1_000_000;                     // integer microseconds (PB-6)
export const MAX_FRAME_DELTA_SECONDS = 0.25;                   // 4.13
export const SEEK_JUMP_SECONDS = 30;                           // 10.2
export const PREFETCH_WINDOW_SECONDS = 60;                     // 8.2, A-06 hypothesis
export const CHUNK_CACHE_CAPACITY = 4;                         // 8.3, A-06 hypothesis
export const LIVE_FRESHNESS_MS = 10_000;                       // 7.2
export const ENTRY_PITCH_MIN_DEGREES = 45;                     // 1.2
export const ENTRY_PITCH_DEGREES = 60;                         // 1.2, A-06 hypothesis
export const FPS_FALLBACK_THRESHOLD = 20;                      // 6.5, A-06 hypothesis
export const FPS_WINDOW_SECONDS = 5;                           // 6.5
export const CAMERA_CENTER_TOLERANCE_DEG = 1e-7;               // 1.1
export const CAMERA_BEARING_TOLERANCE_DEG = 0.1;               // 1.1
```

### Chunk_Decoder (`decoder.ts`, Requirements 3.6, 8.6, 8.7, 8.10, 12.2)

```ts
export interface DecodedTrack {
  readonly vehicleId: string;
  readonly vehicleType: string;           // open, pattern-checked by the contract (A-16)
  readonly times: Float64Array;           // seconds, strictly increasing (RF-10)
  readonly lon: Float64Array;
  readonly lat: Float64Array;
  readonly speedMps: Float64Array;
  readonly headingDeg: Float64Array;      // normalized to [0, 360)
}
export interface DecodedChunk {
  readonly runId: RunId; readonly chunkIndex: number;
  readonly startSimTimeSeconds: number; readonly endSimTimeSeconds: number;
  readonly sampleIntervalSeconds: number; readonly frameCount: number;
  readonly tracks: readonly DecodedTrack[];
}
export type DecodeResult =
  | { ok: true; chunk: DecodedChunk; unknownVehicleTypes: ReadonlyMap<string, number> }
  | { ok: false; category: 'PLAYBACK_CHUNK_INVALID'; reason: 'CONTRACT' | 'RUN_MISMATCH'; issues?: ContractIssues };

export function normalizeHeading(deg: number): number;      // ((deg % 360) + 360) % 360, -0 → 0
export function decodeChunk(input: unknown, expectedRunId: RunId): DecodeResult;
export function encodeDecodedChunk(c: DecodedChunk, schemaVersion: string): TrajectoryChunk;  // test inverse
```

- `decodeChunk` runs a heading pre-pass, then `parseContract('TrajectoryChunk', input)`, then the `runId` check, then the copy into typed arrays.
- The pre-pass exists because the contract rejects `headingDeg` outside `[0, 360)` (`.lt(360)`), so a 3.6 normalization after parsing would never see such a value. The pre-pass replaces each finite frame heading with `normalizeHeading(h)` in a shallow copy. Then the contract runs, so a non-finite heading, a bad pattern or a time defect still fails as `CONTRACT`. This normalization is the only deviation from strict contract parsing, and the requirement asks for it.
- `unknownVehicleTypes` counts vehicles whose `vehicleType` is not in `RENDERED_VEHICLE_TYPES`. The loader logs it once per run (2.10).
- `encodeDecodedChunk` exists only so that Property 8 can compare in both directions. Production code does not call it.

### Simulation_Clock (`clock.ts`, Requirement 4)

```ts
export type ClockResult = { ok: true } | { ok: false; code: 'PLAYBACK_INVALID_SPEED' };
export interface ClockSnapshot { timeTicks: number; timeSeconds: number; speed: PlaybackSpeed; loop: boolean;
  playIntent: boolean; blocked: boolean; isPlaying: boolean; durationSeconds: number }
export interface SimulationClock {
  play(): void;                           // at durationSeconds: seek(0) first (PB-8)
  pause(): void;
  seek(simTimeSeconds: number): void;     // clamp to [0, duration] (4.6); NaN ignored
  setSpeed(multiplier: number): ClockResult;   // 4.2; speed unchanged on error
  step(direction: 1 | -1): void;          // pause, next/previous multiple of sample interval (4.5)
  advance(wallDeltaSeconds: number): void;     // 4.3, 4.4; no-op unless isPlaying; d ≤ 0 or non-finite ignored
  setBlocked(blocked: boolean): void;     // 8.9 PlayPending
  setLoop(on: boolean): void;             // Requirement 18; time, play state and speed unchanged
  setSampleInterval(seconds: number): void;    // from the first decoded chunk
  snapshot(): ClockSnapshot;
  subscribe(fn: (s: ClockSnapshot) => void): () => void;   // fires on state change, not per advance
}
export function createSimulationClock(o: { durationSeconds: number; sampleIntervalSeconds?: number;
  speed?: PlaybackSpeed }): SimulationClock;
export function frameDeltaTicks(prevTimestampMs: number | null, nowTimestampMs: number): number;
```

- **Integer time (PB-6).** Time is held as integer microseconds (`timeTicks`). `advance(d)` converts `d` to `wallTicks = Math.round(d × 1e6)`. It multiplies by the speed expressed in quarters (`q = speed × 4`, an integer from 1 to 64) and keeps the remainder of the division by 4 in an accumulator. Simulation time is therefore an exact integer function of total wall ticks, whatever the frame split. Rounding cannot drift over a long replay, and `seek(t)` from a fresh clock lands on the same tick as any operation sequence that ends at `t`.
- `seek` rounds `t × 1e6` to the nearest tick and clamps. The remainder accumulator resets on `seek`, `step` and `setSpeed`.
- `advance` clamps at `durationTicks` while `loop` is off. On reaching it, `playIntent` becomes false (4.4).
- **Loop (Requirement 18, PB-17).** With `loop` on and `durationTicks > 0`, `advance` computes `raw = timeTicks + ⌊(wallTicks × q + remainder) / 4⌋` as before, then stores `timeTicks = raw mod durationTicks` and keeps `playIntent`. The remainder accumulator is untouched by the wrap, so the overshoot carries into the next pass and the result stays an exact integer function of total wall ticks: `time = (t0 + ⌊totalWallTicks × q / 4⌋) mod durationTicks` for any frame split. Reaching `durationTicks` exactly gives 0. With `durationTicks = 0`, `loop` is ignored. `setLoop` neither seeks nor changes play state, and `seek` and `step` clamp as before. `play()` at `durationSeconds` while `loop` is off restarts at 0 (PB-8, unchanged). The wrap fires no `subscribe` callback and no announcement; the 4 Hz chronometer simply shows `00:00:00`.
- `step(+1)` sets `tick = min(duration, (⌊tick / s⌋ + 1) × s)`, and `step(-1)` sets `tick = max(0, (⌈tick / s⌉ − 1) × s)`, with `s` the sample interval in ticks. Both clear `playIntent` (4.5).
- The clock never reads time. The Playback_Loop passes deltas from `requestAnimationFrame` timestamps through `frameDeltaTicks`. That function rounds each timestamp to integer microseconds before subtracting, so consecutive deltas telescope exactly. It caps each delta at `MAX_FRAME_DELTA_SECONDS` (4.13) and returns 0 for the first frame.
- `subscribe` fires on play state, speed, seek, step and block changes. The controls re-render the time text from a 4 Hz throttled snapshot (10.3), not on every frame.

### Track window and Interpolator (`track-window.ts`, `interpolator.ts`, Requirements 4.7, 4.8, 4.10, 4.12)

```ts
export interface TrackWindow { readonly tracks: readonly DecodedTrack[];   // one per vehicleId, frames merged
  readonly startSimTimeSeconds: number; readonly endSimTimeSeconds: number; readonly chunkIndexes: readonly number[] }
export function buildTrackWindow(chunks: readonly DecodedChunk[]): TrackWindow;   // contiguous chunks only

export interface VehicleState { vehicleId: string; vehicleType: string; lon: number; lat: number;
  headingDeg: number; trackIndex: number }
export function interpolateHeading(h0: number, h1: number, f: number): number;   // shortest arc, result in [0, 360)
export function interpolateAt(w: TrackWindow, t: number): VehicleState[];          // reference, stateless
export interface Interpolator { sample(t: number, out: VehicleState[]): number }   // returns count
export function createInterpolator(w: TrackWindow): Interpolator;                  // per-track cursor cache
```

- `buildTrackWindow` merges the decoded chunks currently in the cache that form one contiguous index run around the current time, concatenating each vehicle's frames. A vehicle crossing a chunk boundary therefore keeps its bracketing frames.
- For each track, `interpolateAt` finds `i` with `times[i] ≤ t ≤ times[i+1]` by binary search. If `t` equals a frame time, it returns that frame's values unchanged (4.12). Otherwise it uses `f = (t − times[i]) / (times[i+1] − times[i])`, `lon = lon[i] + f × (lon[i+1] − lon[i])` (and the same for `lat`), and `interpolateHeading(h[i], h[i+1], f)` (4.7). A track with `t < times[0]` or `t > times[n−1]` is omitted (4.8).
- `interpolateHeading` computes `Δ = ((h1 − h0 + 540) % 360) − 180` and returns `normalizeHeading(h0 + f × Δ)`. For `Δ = −180` (exactly opposite headings), the arc is taken clockwise.
- `createInterpolator` caches the last bracket index per track and walks forward or back from it, which is O(1) per vehicle during normal playback. Property 3 checks it against `interpolateAt`, so the cache cannot change results.
- **Required chunks.** If `t` lies after the last frame of the chunk that contains `t` but before that chunk's `endSimTimeSeconds`, the next chunk is required too. Without it, a vehicle that continues into the next chunk would vanish. `planChunks` marks both as required (below).

### Height_Placement (`height.ts`, Requirements 14.10 to 14.12, 14.20, 14.21)

```ts
export type LngLat = readonly [longitude: number, latitude: number];
export type ElevationSampler = (p: LngLat) => number | undefined;   // metres, no exaggeration
export function placeHeights(sampler: ElevationSampler, exaggeration: number, terrainOn: boolean,
  positions: readonly LngLat[]): (number | undefined)[];
export function resolveBaseHeights(placed: readonly (number | undefined)[], vehicleIds: readonly string[],
  last: Map<string, number>): Float64Array;                          // mutates `last`
```

- `placeHeights` returns one entry per input position, in input order. With terrain off, every entry is `0` and the sampler is not called (14.11). With terrain on, each entry is `sampler(p) × exaggeration`, or `undefined` when the sampler returns `undefined` (14.20).
- `resolveBaseHeights` fills each `undefined` with `last.get(vehicleId) ?? 0`, records every defined value in `last`, and leaves `last` unchanged for undefined entries (14.12). The Vehicle_Layer clears `last` when terrain turns off.
- Neither function imports `maplibre-gl`, `three`, `react` or a DOM global (14.21, 12.1).

### Vehicle_Grouper and mesh specs (`grouper.ts`, `vehicle-meshes.ts`, Requirements 2.4, 2.7 to 2.11, 10.9)

```ts
export const GENERIC_GROUP = '__generic' as const;   // cannot collide: vehicleType must start with [a-z]
export type RenderedVehicleType = (typeof RENDERED_VEHICLE_TYPES)[number];
export type GroupKey = RenderedVehicleType | typeof GENERIC_GROUP;
export interface VehicleGroups { readonly order: readonly GroupKey[];            // RENDERED_VEHICLE_TYPES order, generic last
  readonly members: ReadonlyMap<GroupKey, readonly number[]>;                    // indexes into the input
  readonly counts: ReadonlyMap<GroupKey, number>; readonly unknownTypes: ReadonlySet<string> }
export function groupKeyFor(vehicleType: string): GroupKey;
export function groupVehicles(vehicles: readonly { vehicleType: string }[]): VehicleGroups;

export interface MeshPart { length: number; width: number; height: number; offsetForward: number; offsetUp: number }
export interface VehicleMeshSpec { key: GroupKey; lengthMeters: number; parts: readonly MeshPart[];
  color: `#${string}`; labelKey: MessageKey }
export const VEHICLE_MESH_SPECS: Readonly<Record<GroupKey, VehicleMeshSpec>>;
export function meshSignature(s: VehicleMeshSpec): string;   // canonical string of sorted part dimensions
```

`groupVehicles` returns groups only for keys with at least one member. `lengthMeters` is read from `VTYPE_DEFAULTS[key].length` for Vehicle_Classes, and from `TRANSIT_BUS_LENGTH_METERS` for `bus` (2.8). The body parts scale along the length. Widths and heights are fixed here (A-16). Every mesh points its nose along +y (forward) and sits on z = 0.

| Key | Length (m, source) | Width × height (m) | Parts (silhouette cue) | Color | Scene_Summary label |
|---|---|---|---|---|---|
| `passenger` | 5.0 `VTYPE_DEFAULTS` | 1.8 × 1.5 | body + cabin set back | `#0072B2` | Car |
| `taxi` | 5.0 | 1.8 × 1.75 | body + cabin + roof sign | `#F0E442` | Taxi |
| `motorcycle` | 2.2 | 0.8 × 1.4 | one narrow box | `#CC79A7` | Motorcycle |
| `delivery` | 6.5 | 2.0 × 2.6 | short cab + tall box | `#E69F00` | Delivery van |
| `truck` | 7.1 | 2.4 × 3.2 | cab + box with gap | `#D55E00` | Truck |
| `trailer` | 16.5 | 2.55 × 4.0 | tractor + long trailer | `#8B4513` | Tractor-trailer |
| `coach` | 14.0 | 2.55 × 3.6 | one long box, high | `#009E73` | Coach |
| `bus` | 12.0 `TRANSIT_BUS_LENGTH_METERS` | 2.55 × 3.2 | one long box, lower | `#56B4E9` | Transit bus |
| `bicycle` (P1) | 1.6 | 0.6 × 1.7 | one thin tall box | `#999933` | Bicycle |
| `__generic` | 4.0 | 2.0 × 2.0 | one cube-like box | `#BBBBBB` | Other vehicle |

The colors follow the Okabe-Ito palette, but color is never the only cue: each row differs from every other row in part count or dimensions (2.9). A unit test asserts `meshSignature` is distinct for every pair of the ten specs.

### Chunk planner (`chunk-plan.ts`, Requirements 8.2, 8.3, 8.9)

```ts
export interface ChunkRange { chunkIndex: number; startSimTimeSeconds: number; endSimTimeSeconds: number }
export interface ChunkKnowledge { chunkCount: number; durationSeconds: number;
  known: ReadonlyMap<number, ChunkRange>;                   // from decoded chunks (or X-01 manifest ranges)
  lastFrameTime: ReadonlyMap<number, number> }              // max frame time per decoded chunk
export interface ChunkPlan { required: readonly number[]; seek: readonly number[];
  prefetch: readonly number[]; probes: readonly number[] }
export function planChunks(k: ChunkKnowledge, t: number, seekTarget?: number, loop?: boolean): ChunkPlan;
export function chunkDistance(r: ChunkRange, t: number): number;   // 0 inside [start, end), else gap to the nearer bound
export function chooseEvictions(cached: readonly ChunkRange[], t: number, capacity: number,
  pinned: ReadonlySet<number>): number[];                   // farthest first, never pinned
```

- **Chunk time ranges are not in the manifest (PB-4, gap X-01).** `ResultManifest.trajectoryKeys` lists keys only. Until `contracts-agent` adds per-chunk ranges, the planner learns them from decoded chunks. Contiguity gives two facts: chunk k's range is known after it is decoded, and chunk k+1 starts at chunk k's end. For an unknown `t`, the planner bounds the index between the nearest known ranges and probes an index interpolated by time. Each probe is a normal chunk load and enters the cache. That is at most ⌈log₂ 9,999⌉ = 14 probes for a cold seek, and usually one or two. When X-01 lands, `known` is filled from the manifest and `probes` is always empty.
- `required` is the chunk containing `t`, plus the next chunk when `t` is past that chunk's last frame (the bridge case above). `seek` is the chunk under `seekTarget`. `prefetch` holds the chunks overlapping `(t, t + PREFETCH_WINDOW_SECONDS]`. The plan is truncated so that `|required ∪ seek ∪ prefetch| ≤ CHUNK_CACHE_CAPACITY`, keeping that priority order.
- **Loop-aware prefetch (18.8).** With `loop` true and `t + PREFETCH_WINDOW_SECONDS > durationSeconds`, `prefetch` also holds the chunks overlapping `[0, t + PREFETCH_WINDOW_SECONDS − durationSeconds]`, after the chunks of the unwrapped window, within the same cache bound. Without it, a wrap would block the clock (8.9) until chunk 0 loads again. `loop` omitted or false leaves the plan exactly as before.
- `chooseEvictions` returns the indexes to drop, so that the cache plus incoming chunks fits `capacity`. It sorts unpinned chunks by `chunkDistance` descending, then by `chunkIndex` descending as a tiebreak. Required and seek chunks are pinned.

### Role view model (`view-model.ts`, Requirements 7, 9, 13)

```ts
export interface RoleGrants { replay: boolean; viewLive: boolean; create: boolean; save: boolean }
export type RunView = { kind: 'none' } | { kind: 'error' } | { kind: 'run'; status: RunStatus; hasManifestKey: boolean };
export type ReplayState = 'idle' | 'loading' | 'ready' | 'invalid';
export interface PlaybackViewInputs { roleKnown: boolean; grants: RoleGrants; run: RunView;
  replay: ReplayState; telemetryFresh: boolean; replayReadyReceived: boolean; buildingsAvailable: boolean }
export type PlaybackLayer = 'buildings' | 'vehicles' | 'telemetry' | 'highlight';
export type StatusKey = 'forbidden' | 'error' | 'invalid' | 'failed' | 'cancelled' | 'inProgressLive'
  | 'inProgressNoLive' | 'loading' | 'noRun' | null;
export type NavLink = 'open2d' | 'runSimulation' | 'editIn2d';
export interface PlaybackViewModel { layers: ReadonlySet<PlaybackLayer>; dataMode: 'LIVE' | 'REPLAY' | 'NO_RUN';
  status: StatusKey; links: ReadonlySet<NavLink>; offerOpenReplay: boolean; acceptTelemetry: boolean;
  liveNotice: 'waitingForLiveSamples' | null }                                       // 15.8
export function derivePlaybackView(i: PlaybackViewInputs): PlaybackViewModel;
export function isTelemetryFresh(lastSampleAtMs: number | null, nowMs: number): boolean;  // < LIVE_FRESHNESS_MS
```

`derivePlaybackView` applies these rules in order. The first rule that matches sets `status`.

1. `!roleKnown` or `!grants.replay`: no layers, `NO_RUN`, status `forbidden`, no links, telemetry not accepted (13.11).
2. Links: `open2d` always (A-10), `runSimulation` iff `create` (13.7, 13.8), `editIn2d` iff `save` (13.9, 13.10). No link creates, cancels or edits anything (13.6).
3. `buildings` is present iff `buildingsAvailable` (2.3). `highlight` is present whenever a run view is shown.
4. `acceptTelemetry = grants.viewLive` (13.4). Without it, `telemetryFresh` and `replayReadyReceived` are ignored.
5. Run `SUCCEEDED` with a manifest key and `replay` in `loading` or `ready`: `REPLAY` (7.1, PB-12). `vehicles` only in `ready`. Status `loading` while loading. No telemetry layer (7.4).
6. `replay = invalid`: `NO_RUN`, status `invalid`, no vehicles (8.7, 9.6).
7. `FAILED`: status `failed`. `CANCELLED`: status `cancelled`. Both `NO_RUN`, no vehicles (9.2, 9.3).
8. Non-terminal status with `viewLive`: status `inProgressLive` (9.4). When `telemetryFresh && !replayReadyReceived`, `telemetry` is added and the mode is `LIVE` (7.2, 7.3, 15.5). Otherwise the mode is `NO_RUN`, and `liveNotice` is `waitingForLiveSamples` while `!replayReadyReceived` (15.8). The `RunStatus` used here is `effectiveRunStatus` from the live feed, so a terminal status published on `realtime.runState` ends the LIVE mode before `GET /runs/{runId}` is repeated.
9. Non-terminal status without `viewLive`: status `inProgressNoLive`, `NO_RUN`, no vehicles or dots (13.5).
10. `SUCCEEDED` with `replayReadyReceived` and `replay = idle` (a LIVE session that just finished): `offerOpenReplay` true, no telemetry (7.5).
11. Run `error`: status `error`, `NO_RUN`. No run: status `noRun`, `NO_RUN` (7.7, 15.2).

`liveNotice` is `null` in every rule other than 8.

`vehicles` and `telemetry` never appear together (7.4), and `dataMode` always holds exactly one value (7.7).

### Live feed (`live-feed.ts`, Requirements 7.2 to 7.5, 13.4, 15.3 to 15.8, 15.10)

The live feed is the pure fold of the three bus inputs that Requirement 15 allows. Playback_Core cannot import `apps/web/src/shared`, so the binding maps `RunStateSnapshot` to the minimal `LiveRunState` before it reaches the core.

```ts
export type LiveRunState = { runId: RunId; status: RunStatus | null } | null;   // projection of RunStateSnapshot
export type LiveEvent =
  | { kind: 'telemetrySample'; runId: RunId; atMs: number; sample: TelemetrySample }
  | { kind: 'replayReady'; runId: RunId; atMs: number }
  | { kind: 'runState'; state: LiveRunState; atMs: number };
export interface LiveFeedContext { activeRunId: RunId | null; viewLive: boolean; fetchedStatus: RunStatus | null }
export interface LiveFeedState { runId: RunId | null; lastSampleAtMs: number | null;
  lastSample: TelemetrySample | null; replayReadyReceived: boolean; liveStatus: RunStatus | null }
export interface TelemetryDot { vehicleId: string; position: readonly [number, number] }
export function emptyLiveFeed(runId: RunId | null): LiveFeedState;
export function reduceLiveFeed(s: LiveFeedState, e: LiveEvent, ctx: LiveFeedContext): LiveFeedState;
export function effectiveRunStatus(fetched: RunStatus | null, live: RunStatus | null): RunStatus | null;
export function liveDots(s: LiveFeedState, ctx: LiveFeedContext, nowMs: number): readonly TelemetryDot[];
```

- **Run filter (15.6).** `reduceLiveFeed` returns `s` unchanged (the same object) for any event whose `runId` (for `runState`, `state.runId`) differs from `ctx.activeRunId`, when `ctx.activeRunId` is `null`, or when `!ctx.viewLive` (13.4). A `runState` of `null` (controller stopped or never started) sets `liveStatus` to `null` and keeps the rest. When `activeRunId` changes, the binding replaces the state with `emptyLiveFeed(newRunId)`.
- **Samples (15.5).** An accepted sample sets `lastSample` and `lastSampleAtMs = atMs`. Samples after `replayReadyReceived` are dropped (7.4, 7.5).
- **Status.** `effectiveRunStatus` returns the terminal one of the two inputs when either is terminal, the fetched one otherwise. Terminal is absorbing, so a stale non-terminal snapshot never revives LIVE. A live terminal status of `FAILED` or `CANCELLED` makes the view repeat `GET /runs/{runId}` once, so Requirement 9.2 and 9.3 copy comes from the authoritative `Run` with its `correlationId`. `SUCCEEDED` waits for `replayReady`, and the replay itself loads only after "Open replay" and `GET /runs/{runId}` (15.7).
- **Dots (15.10).** `liveDots` returns `lastSample.vehicles` mapped to `{ vehicleId, position }` when, and only when, `ctx.viewLive`, `ctx.activeRunId !== null`, `effectiveRunStatus(ctx.fetchedStatus, s.liveStatus)` is non-terminal, `isTelemetryFresh(s.lastSampleAtMs, nowMs)` and `!s.replayReadyReceived`. Otherwise it returns `[]`. The view model input `telemetryFresh` is the same freshness test, so the Label_Bar `LIVE` and the dots switch together.
- **Binding (`session/live-feed-binding.ts`).** `bindLiveFeed(bus, getContext, onChange): () => void` subscribes to `realtime.telemetrySample` and `realtime.replayReady` with `bus.on` and to the `realtime.runState` slot with `bus.subscribe`, maps each payload to a `LiveEvent` with `atMs` from an injected `nowMs`, folds it with `reduceLiveFeed` and calls `onChange` only when the state object changed. It subscribes only while `vm.acceptTelemetry`, and returns one unsubscribe for all three. It imports the bus types and `RunStateSnapshot` from `apps/web/src/shared/events`, never from `features/realtime` (15.4). It has no `connect`, `start` or `stop` member and constructs no MQTT client, `WebSocket` or `EventSource`.

### Camera, detail and summary (`camera.ts`, `detail.ts`, `scene-summary.ts`)

```ts
export interface CameraView { center: LngLat; zoom: number; bearing: number; pitch: number }
export function deriveEntryCamera(v: CameraView): CameraView;            // pitch < 45 → 60, rest unchanged (1.1, 1.2)
export function reconcileCamera(requested: CameraView, actual: CameraView): CameraView | null;  // write-back value when clamped (1.3)

export function decideVisibleCount(i: { frameTimesMs: readonly number[]; shown: number; total: number }): number;
export function selectShownVehicles(vehicleIds: readonly string[], n: number): ReadonlySet<string>;

export interface SceneSummaryModel { mode: 'LIVE' | 'REPLAY' | 'NO_RUN'; timeText: string; durationText: string;
  shownCount: number; totalCount: number; perGroup: readonly { key: GroupKey; count: number }[];
  selected: { kind: 'edge' | 'junction'; id: SumoId; name: string | null; metrics: readonly EdgeMetricItem[] | 'unavailable' } | null;
  terrainNote: boolean }
export function buildSceneSummary(i: { groups: VehicleGroups; totalCount: number; timeSeconds: number;
  durationSeconds: number; mode: SceneSummaryModel['mode']; selected: SceneSummaryModel['selected']; terrainOn: boolean }): SceneSummaryModel;
export function formatSimTime(seconds: number): string;                  // HH:MM:SS, floor, up to 24:00:00 (10.3)
```

- `decideVisibleCount` computes fps over the frames in the last `FPS_WINDOW_SECONDS`. When that fps is below `FPS_FALLBACK_THRESHOLD`, it returns `max(min(total, 25), ⌊shown × fps / 24⌋)`. The divisor 24 is the threshold plus a 20% margin, so the new count is not right at the edge. When the fps has been ≥ 40 for a full window, it returns `min(total, ⌈shown × 1.25⌉)`. Otherwise it returns `shown` (6.5). The result is always in `[0, total]`.
- `selectShownVehicles` picks the `n` vehicle IDs with the smallest FNV-1a hash. The shown subset is stable from frame to frame, so a reduced scene does not flicker.
- `buildSceneSummary` lists `perGroup` in `VehicleGroups.order`, with Other last and only when non-zero. Labels resolve through `playback.vehicleType.<key>` (10.10). `shownCount` is the sum of `perGroup` (10.9). `totalCount` differs from it only while the reduced count is active (6.6).

### Congestion ramp (`congestion-ramp.ts`, Requirement 5, P1; A-01 resolved by A-18)

```ts
export interface ColorStop { value: number; color: `#${string}` }    // values strictly increasing, ≥ 2 stops
export interface ColorRamp { metric: string; stops: readonly ColorStop[]; noDataColor: '#9E9E9E' }
export const DEFAULT_CONGESTION_RAMP: ColorRamp;   // occupancyPercent: 0 #FDE725, 0.5 #5EC962, 2 #21918C, 10 #3B528B, 30 #440154 (A-18)
export function rampPosition(r: ColorRamp, value: number): number;   // clamp to [0, n−1], linear inside each segment
export function colorForValue(r: ColorRamp, value: number | undefined): `#${string}`;
```

- `colorForValue` returns `noDataColor` for `undefined` or a non-finite value (5.4). Otherwise it interpolates each sRGB channel between the two stops around `rampPosition`. A breakpoint value returns its stop color exactly (5.7).
- The ramp is the viridis sequential scale, which is readable under the common color-vision deficiencies. Dark means more congested, which reads well on a light basemap. The breakpoints are hypotheses (A-18): the metrics are whole-run averages and the measured baseline tops out at 37.54 %, so the first 0 to 75 % ramp could not tell 0.04 % from 6.8 %. The loader (`session/edge-metrics.ts`) checks the SHA-256 against `artifactChecksums`, parses with the `EdgeMetrics` contract and requires the run's `networkRevisionId`; any failure keeps the toggle disabled and logs `PLAYBACK_CHECKSUM_MISMATCH` or `PLAYBACK_EDGE_METRICS_UNAVAILABLE`.
- The Congestion_Layer computes one color per edge with `colorForValue` and writes it into a `color` property of the roads GeoJSON. The paint uses `['get', 'color']`, so the tested function is the function that draws, and no other input reaches the color (5.6).

### Playback_Module components

#### Role_Gate (`role-gate.ts`, Requirements 13.1, 13.2)

```ts
export type RoleGate = (permission: Permission) => boolean;
export function createRoleGate(role: Role | null): RoleGate;
// = (p) => role !== null && authorize({ role, permission: p, isProjectMember: true, isRunCreator: false }).allowed
export function grantsFor(gate: RoleGate): RoleGrants;   // run.replay, run.viewLive, run.create, scenarioVersion.save
```

The role comes only from `useCurrentRole()` (13.1). `isProjectMember: true` is valid because the shell's `ProjectContext` renders the module only after `GET /projects/{projectId}` succeeds. This gives the same answer as the shell's `useCan`. A unit test reads every non-test file under `features/playback/` and fails if any of `simtj-admin`, `simtj-scenario-admin`, `simtj-scenario-runner` or `simtj-player` appears, except in `role-gate.ts`. That file contains no role literal either, since it delegates to `authorize` (13.2).

#### Endpoints (`endpoints.ts`)

```ts
export const runsGet = defineEndpoint<never, Run>({ id: 'runs.get', method: 'GET', path: '/runs/{runId}',
  params: { runId: RunIdSchema }, response: 'Run', success: [200] });
export const runsResults = defineEndpoint<never, RunResultsView>({ id: 'runs.results', method: 'GET',
  path: '/runs/{runId}/results', params: { runId: RunIdSchema }, response: 'RunResultsView', success: [200] });
export const scenariosGet = /* GET /projects/{projectId}/scenarios/{scenarioId} → Scenario (areaId) */;
export const networkArtifact = /* GET /projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/artifacts/{role} → PresignedArtifact */;
```

None of these endpoints sets `cache: true`, so presigned URLs never enter the Api_Client cache (8.12). The roads artifact (`role: 'roads'`, `RoadsFeatureCollection`) supplies geometry for the selection highlight, edge names for the Scene_Summary, the membership check of 1.7 and the Congestion_Layer geometry. It is fetched once per network revision, when a selection exists or the Congestion_Layer is turned on. All four Roles hold `project.view`.

#### PlaybackView and session reducer (`PlaybackView.tsx`, `session/`)

```ts
type SessionAction =
  | { type: 'runLoaded'; run: Run } | { type: 'runFailed'; error: ClientError }
  | { type: 'resultsLoaded'; view: RunResultsView } | { type: 'replayInvalid'; category: PlaybackFailureCategory; correlationId: string }
  | { type: 'telemetry'; atMs: number } | { type: 'replayReady' } | { type: 'openReplay' } | { type: 'contextLost' };
export function playbackSessionReducer(s: PlaybackSession, a: SessionAction): PlaybackSession;   // pure
```

- On mount: `detectWebGL2()` runs first. Without WebGL2, the module renders `WebGLFallback` and mounts no Map_Provider (11.1, 11.2). Otherwise it renders `<MapProvider initialView={deriveEntryCamera(map.view)}>`.
- Run resolution (`session/route-run.ts`, 15.1, 15.2): `runId` from the `runId` search parameter, then from `map.view.runId`, then none. An invalid ID string is treated as none (PB-1). A valid search parameter is written into `map.view.runId` before `GET /runs/{runId}`. A `runId` taken from `map.view` is written into the search parameter with a `replace` navigation (PB-14). With none, the view model gives `noRun`: the Label_Bar slot shows "No run loaded" and no layer with vehicles or dots is mounted.
- `GET /runs/{runId}` runs first. Trajectories load only for `SUCCEEDED` with `resultManifestS3Key` (9.1).
- **Not found, including a deleting project (9.5, PB-15).** A 404 `NOT_FOUND` from `GET /runs/{runId}`, from `GET /runs/{runId}/results` (first call or the 8.8 refresh) or from the roads artifact endpoint ends the session: the view dispatches `runFailed`, the Chunk_Loader is disposed, the Chunk_Cache and URL map are cleared, the clock is paused, the live feed is reset and the Error_Presenter shows the `NOT_FOUND` copy with its `correlationId`. Already decoded chunks are not drawn after that, because the server no longer shows the project. The shell `ProjectContext` handles a 404 from `GET /projects/{projectId}` before the module mounts.
- The view model drives everything visible. `setDataModeLabel('playback', vm.dataMode)` runs on every change and `null` on unmount. `claimSimulatedLabel('playback')` is claimed while a run view is shown, and the module never touches the `SYNTHETIC_DEMAND` or `PRECOMPUTED` labels (7.6).
- Telemetry (15.3 to 15.8): `bindLiveFeed` (see "Live feed") is active only when `vm.acceptTelemetry`, and folds `realtime.telemetrySample`, `realtime.replayReady` and the `realtime.runState` slot. Events for another `runId` are ignored (15.6). A 1 s interval, injected for tests, re-evaluates `isTelemetryFresh` and `liveDots`. While `vm.liveNotice` is set, the status area shows `t('playback.waitingForLiveSamples')`. "Open replay" dispatches `openReplay`, which re-runs `GET /runs/{runId}` and the 9.1 gate (15.7).
- Render errors: layers report errors through `onLayerError(e)`. The view stores the error, logs `PLAYBACK_RENDER_ERROR` with `runId` and `correlationId`, then throws it during its next React render, so the shell Feature_Boundary contains it (11.4). Errors raised outside React (in `requestAnimationFrame` or the custom layer) would otherwise escape the boundary.

#### Shared view (`session/shared-view.ts`, Requirement 1)

- **Entry (1.1 to 1.4).** The module reads `bus.get('map.view')` and calls `map.jumpTo(deriveEntryCamera(view))`. After `idle`, it reads `getCenter`, `getZoom`, `getBearing` and `getPitch`. When `reconcileCamera` returns a value (the Map_Provider clamped something), it writes that value back with `bus.set('map.view', …)`. `scenarioVersionId`, `runId` and `selectedFeature` are kept unchanged.
- **Highlight (1.4, 1.7).** If `selectedFeature` is set, the roads artifact is loaded and the feature with that `id` is drawn in `simtj-pb-highlight` (a 6 px line for an edge, a ringed circle for a junction). An ID absent from the roads collection clears the highlight and calls `announce(t('playback.selectionNotInNetwork'))`.
- **Exit (1.5).** Before the layers are removed, the module writes the current center, zoom, bearing, pitch and `selectedFeature` with `bus.set('map.view', …)`. This runs in the cleanup that executes before `MapProvider` unmounts.
- **Isolation (1.6).** The scaffold's `featureBoundary('playback')` ESLint rule already rejects imports from `features/editor`. A fixture lint test asserts it.

#### Chunk_Loader and worker (`chunks/`, Requirement 8)

```ts
export interface ChunkLoaderDeps { api: ApiClient; fetchFn: typeof fetch; worker: ChunkWorkerPort;
  logger: ClientLogger; nowMs: () => number; run: Run; correlationId: string }
export interface ChunkLoader {
  open(): Promise<{ ok: true; view: RunResultsView } | { ok: false; failure: PlaybackFailure }>;
  ensure(t: number, seekTarget?: number): void;          // plan, evict, fetch
  window(): TrackWindow | null;                            // contiguous window around the last ensure() time
  status(): { requiredReady: boolean; waitingChunkIndex: number | null };
  onChange(fn: () => void): () => void;
  dispose(): void;                                         // aborts fetches, terminates nothing shared
}
export function createChunkLoader(d: ChunkLoaderDeps): ChunkLoader;

// worker-protocol.ts
export type WorkerRequest = { id: number; bytes: ArrayBuffer; expectedChecksum: string; runId: RunId };
export type WorkerResponse =
  | { id: number; ok: true; chunk: DecodedChunk; unknownVehicleTypes: [string, number][]; decodeMs: number }
  | { id: number; ok: false; category: 'PLAYBACK_CHECKSUM_MISMATCH' | 'PLAYBACK_CHUNK_INVALID' };
export function sha256Checksum(bytes: ArrayBuffer): Promise<string>;   // 'sha256:' + lowercase hex
```

1. **Open (8.1).** `api.send(runsResults, { params: { runId }, correlationId })`. The Api_Client parses `RunResultsView`, which includes `ResultManifest`. The loader also checks `manifest.runId` and `manifest.labels ⊇ {SIMULATED, SYNTHETIC_DEMAND}` (9.6). The contract already requires both labels (RF-08); the check is repeated so that a contract change cannot silently weaken it. URLs are held in a module-local `Map<s3Key, { url, expiresAt }>` (8.12).
2. **Fetch.** `fetchFn(url, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal })`. A non-2xx response other than 403 fails with `PLAYBACK_CHUNK_FETCH_FAILED`.
3. **Expired URL (8.8).** On HTTP 403, if the chunk has no refresh recorded in `refreshedChunks: Set<number>`, the loader records one and calls `runsResults` again, single-flighted across chunks. It replaces the URL map and retries once. The refreshed manifest must have the same `runFingerprint` and `trajectoryKeys`, or the replay becomes invalid. A second 403 for the same chunk fails with `PLAYBACK_CHUNK_FETCH_FAILED`.
4. **Verify and decode (8.4 to 8.7)** in `chunk-worker.ts`, a module Web Worker created with `new Worker(new URL('./chunk-worker.ts', import.meta.url), { type: 'module' })`, which the shell CSP `worker-src 'self' blob:` allows. Steps:
   - Compute `sha256Checksum(bytes)` and compare it with the manifest `artifactChecksums` entry whose `s3Key` matches. A mismatch, a missing entry or bytes that do not start with the gzip magic `1f 8b` give `PLAYBACK_CHECKSUM_MISMATCH`. The magic check catches an object served with `Content-Encoding: gzip`, which the browser would already have decompressed (A-03, X-07).
   - Decompress with `new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()`, then `JSON.parse`, then `decodeChunk(json, runId)`. A failure in any step gives `PLAYBACK_CHUNK_INVALID`.
   - Return the typed arrays as transferables.

   Decoding runs off the main thread because full Zod validation of a 200,000-frame chunk may take hundreds of milliseconds (`data-contracts` R-12, A-07). The decode time is measured and recorded.
5. **Failure.** Checksum or contract failure discards the chunk, calls `clock.pause()`, and dispatches `replayInvalid` with the category and the run `correlationId`. The view shows "Replay data failed verification." or "Replay data is invalid." with `t('errors.reference', { correlationId })` (8.5, 8.7).
6. **Cache (8.3).** Decoded chunks live in a `Map<number, DecodedChunk>` with at most `CHUNK_CACHE_CAPACITY` entries, managed by `planChunks` and `chooseEvictions`. On change, the loader rebuilds the `TrackWindow` and the Vehicle_Layer swaps its Interpolator.
7. **Blocking (8.9).** After each `ensure`, `clock.setBlocked(!status().requiredReady)`. While blocked, the controls show `t('playback.loadingChunk', { index })`.
8. **Logging (8.11).** Each load logs `buildPlaybackLog('PLAYBACK_CHUNK_LOADED', { runId, correlationId, chunkIndex, durationMs })`. Failures log their category. `buildPlaybackLog` accepts only a closed field set, so no URL, query string or token can be passed.

#### Vehicle_Layer (`layers/vehicle-layer.ts`, `placement.ts`, `mesh-factory.ts`)

The layer implements the `maplibre-threejs-overlay` skill rules. Its interface:

```ts
export interface VehicleLayerOptions { id: 'simtj-pb-vehicles'; origin: LngLat;   // study area bbox centre
  clock: Pick<SimulationClock, 'snapshot'>; elevation: () => ElevationSampler | null;
  onError: (e: unknown) => void; onUnknownTypes: (m: ReadonlyMap<string, number>) => void;
  onFrameStats: (s: { shownCount: number; totalCount: number; groups: VehicleGroups }) => void }
export interface VehicleLayer extends CustomLayerInterface {
  setTrackWindow(w: TrackWindow | null): void;
  setShownLimit(n: number | null): void;
  setTerrainOn(on: boolean): void;
  setHighlightVehicle?(id: string | null): void;   // not used in MVP
}
export function createVehicleLayer(o: VehicleLayerOptions): VehicleLayer;

// placement.ts (imports MercatorCoordinate from 'maplibre-gl' through a named import, v6 ESM)
export interface Placement { origin: MercatorCoordinate; metersToMercator: number; originMatrix: Matrix4Like }
export function createPlacement(origin: LngLat): Placement;
export function lngLatToLocal(p: Placement, lngLat: LngLat, heightM: number, out: Float64Array): void;  // east, north, up metres
export function localToLngLat(p: Placement, local: ArrayLike<number>): LngLat;
export function scaleAt(p: Placement, lngLat: LngLat): number;   // meterInMercatorCoordinateUnits at p / at origin
export function headingToRotationZ(headingDeg: number): number; // −heading × π / 180
```

- **Context (2.5).** The layer has `type: 'custom'` and `renderingMode: '3d'`. `onAdd(map, gl)` creates `new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true })`, sets `autoClear = false`, and builds a `THREE.Scene` with one hemisphere light and one directional light, plus a plain `THREE.Camera` with `matrixAutoUpdate = false`.
- **Render.** `render(gl, { modelViewProjectionMatrix })` sets `camera.projectionMatrix = mvp × originMatrix`, calls `renderer.resetState()` and then `renderer.render(scene, camera)`, all inside `try/catch` that forwards to `onError` (11.4).
- **Prerender (per frame).**
  1. Read `t` from `clock.snapshot()`. Skip all work if `t`, the track window, the terrain state and the shown limit are unchanged since the last frame.
  2. Call `interpolator.sample(t, buffer)`, then apply `selectShownVehicles` when a limit is set.
  3. Call `groupVehicles`, then `placeHeights` (terrain sampler or flat), then `resolveBaseHeights`.
  4. For each group, set `mesh.count`, then for each instance compose translation `lngLatToLocal(...)`, rotation `headingToRotationZ`, and scale `scaleAt(...)` into one scratch `Matrix4`, `setMatrixAt`, and set `instanceMatrix.needsUpdate = true`.
  5. Call `onFrameStats` at most 4 times per second.
- **Positions (3.1 to 3.3).** Frames are already WGS84 (3.1). There is no SUMO x/y code anywhere in the feature; a lint test greps for `sumolib`, `convertXY`, `netOffset` and `proj4`. Translation uses `MercatorCoordinate.fromLngLat` relative to one origin, in metres (3.2). `scaleAt` multiplies each instance by the local `meterInMercatorCoordinateUnits()` ratio, so a mesh has its true length at its own latitude. Rotation comes from the frame `headingDeg` only (3.3).
- **Meshes (2.4, 2.7 to 2.10).** `mesh-factory.ts` builds one merged `BufferGeometry` per `VehicleMeshSpec` (parts merged with `mergeGeometries`, so one group is one draw call) and one `MeshLambertMaterial` per group. It creates one `InstancedMesh` per group key present in the track window, with `DynamicDrawUsage`, `frustumCulled = false`, and capacity equal to the maximum concurrent vehicles of that key in the window, rounded up to a multiple of 64. A key absent from the run gets no mesh (2.7). When a new window needs more capacity, the mesh is rebuilt and the old one disposed. Unknown types use the `__generic` spec, and `onUnknownTypes` lets the view log `PLAYBACK_UNKNOWN_VEHICLE_TYPE` once per run with the affected vehicle count (2.10).
- **Draw calls.** A unit test with a fake map and a stubbed `gl` asserts that `renderer.info.render.calls` after one render equals the number of group keys, for 10 and 300 vehicles.
- **Disposal and context loss.** `onRemove` disposes every geometry and material, calls `renderer.dispose()`, and drops references. A test compares `renderer.info.memory` before mounting and after removing two consecutive replays. Context loss is handled by `ContextLostPanel` (below).

#### Building_Layer (`layers/building-layer.ts`, Requirement 2.1 to 2.3, 14.14)

```ts
export interface BuildingSpec { source: string; sourceLayer: string; heightExpr: unknown; baseExpr: unknown;
  beforeId: string | undefined }
export function findBuildingSpec(style: StyleSpecification): BuildingSpec | null;   // pure
```

- `findBuildingSpec` looks for a style layer whose `source-layer` is `building`. If the style already has a `fill-extrusion` layer on it, it copies that layer's `fill-extrusion-height` and `fill-extrusion-base` expressions. Otherwise it uses `['coalesce', ['get', 'render_height'], 0]` and `['coalesce', ['get', 'render_min_height'], 0]` (2.1, A-05). `beforeId` is the first `symbol` layer, so labels stay on top.
- The module adds `simtj-pb-buildings` (`fill-extrusion`, opacity 0.85, a neutral color) from the style's own vector source and hides an existing style extrusion layer while the 3D view is mounted, restoring it on unmount. No building data is stored anywhere (2.2).
- With no spec, `buildingsAvailable = false` and the view shows "Building footprints are not available for this map style." (2.3).
- Layer order, bottom to top: basemap, `simtj-pb-congestion`, `simtj-pb-highlight`, `simtj-pb-buildings`, `simtj-pb-vehicles`, `simtj-pb-telemetry`, then symbols. The vehicle layer shares the depth buffer, so buildings hide vehicles behind them.
- With terrain on, MapLibre drapes the extrusions on the terrain (14.14). The module computes no per-building offset.

#### Telemetry_Layer (`layers/telemetry-layer.ts`, Requirement 7.3 to 7.5)

A GeoJSON source `simtj-pb-telemetry` is updated with `setData` from `liveDots(...)` (`vehicles[].position`, A-02 corrected) after each accepted `realtime.telemetrySample` and each 1 s freshness tick. It is drawn by a `circle` layer of radius 5 px, fill `#FFFFFF`, stroke 2 px `#C2185B`. That is a flat ringed dot, unlike any vehicle mesh in shape and color (7.3). The layer exists only when the view model includes `telemetry`. It is removed, and its data cleared, on `replayReady`, on mode change and on unmount (7.4, 7.5). No Three.js object is created for telemetry.

#### Terrain (`terrain/`, Requirement 14)

```ts
export function createElevationSampler(map: MlMap): ElevationSampler;
export interface TerrainController { state(): 'unavailable' | 'off' | 'on' | 'failed';
  setOn(on: boolean): void; onChange(fn: () => void): () => void; dispose(): void }
export function createTerrainController(map: MlMap, terrainSourceId: string | null, logger: ClientLogger): TerrainController;
export function parseAttributionHtml(html: string): AttributionSegment[];   // pure: text + https hrefs only
```

- **Default off (14.1).** The controller starts in `off`, or in `unavailable` when `useMap().terrainSourceId` is `null`, which happens when Runtime_Config has no `terrainSourceUrl` (14.6). In `unavailable`, the toggle is disabled with "Terrain is not available in this environment." next to it.
- **Source (14.4).** The shell's `registerTerrainSource` already added the `raster-dem` source `simtj-terrain` from `terrainSourceUrl`, with the MapTiler key, `encoding: 'mapbox'` and `tileSize: 512`. Turning on calls `map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: TERRAIN_EXAGGERATION })`. Turning off calls `map.setTerrain(null)` (14.5).
- **Failure (14.7).** The controller listens to map `error` events whose `sourceId` is `simtj-terrain`. An error while `on`, or an earlier TileJSON error when the user turns terrain on, calls `setTerrain(null)`. The state goes to `failed`, the toggle shows off, the view shows "Terrain could not be loaded. Showing a flat map.", and `PLAYBACK_TERRAIN_UNAVAILABLE` is logged. The controller never calls the clock (14.8).
- **Elevation_Sampler (A-14 resolved, PB-2).**

  ```ts
  (p) => {
    const spec = map.getTerrain(); if (!spec) return undefined;
    const raw = map.queryTerrainElevation(p); if (raw === null) return undefined;
    if (raw === 0 && demState(map, p) !== 'loaded') return undefined;     // 0 means "no DEM yet"
    return raw / (spec.exaggeration ?? 1);                                  // v6 already multiplies
  }
  ```

  `demState` uses `map.terrain.getElevationAndDEMStateForLngLat` when the pinned version exposes it. Otherwise it falls back to `map.isSourceLoaded(TERRAIN_SOURCE_ID) ? 'loaded' : 'loading'`. Zona Río lies above sea level, so a real 0 m reading does not occur inside the service region.
- **Sampling cost.** The Vehicle_Layer samples only on frames where the simulation time, the terrain state or the loaded terrain tiles (map `data` event for `simtj-terrain`) changed. Positions without a value are sampled again on the next rendered frame (14.12).
- **Note and attribution (14.15 to 14.18).** `TerrainNote` renders `playback.terrainNote` while on, and the Scene_Summary includes it. `TerrainAttribution` renders `parseAttributionHtml(map.getSource('simtj-terrain').attribution)` next to the shell `MapAttribution` while on. It renders text and `https` links only, never raw HTML. Terrain tiles, TileJSON and elevation samples are kept only in MapLibre memory and in the `last` height map (14.17).
- **Toggle (14.2, 14.3).** `<button aria-pressed>` with the visible label `t('playback.terrain')`. Each user change calls `announce(t(on ? 'playback.terrainOn' : 'playback.terrainOff'))` once.

#### Playback_Controls and keyboard (`controls/`, Requirement 10)

```ts
export type KeyAction = { kind: 'togglePlay' } | { kind: 'step'; dir: 1 | -1 } | { kind: 'seekBy'; seconds: number }
  | { kind: 'speed'; dir: 1 | -1 };
export function keyToAction(e: { key: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }): KeyAction | null;
export function startPlaybackLoop(o: { clock: SimulationClock; map: MlMap; raf: typeof requestAnimationFrame;
  caf: typeof cancelAnimationFrame }): () => void;
```

- Native `<button>` elements for "Play"/"Pause" (one toggle whose name follows the state), "Step back" and "Step forward". A `<input type="range">` named "Simulation time" uses `step` equal to the sample interval. A `<select>` named "Playback speed" (10.1).
- `keyToAction` maps Space, Left/Right, Shift+Left/Right (±`SEEK_JUMP_SECONDS`) and `[`/`]`. It returns `null` when Ctrl, Alt or Meta is held. A `keydown` handler on the controls container and on the map canvas container calls `preventDefault` for mapped keys only (10.2). On the range input, the mapped arrows replace the native step.
- Time is shown as `formatSimTime(t)` of `formatSimTime(duration)` and speed as `t('playback.speedValue', { speed })` ("2x"), refreshed at 4 Hz (10.3).
- Announcements run inside the action handlers, once per user action: "Playing at 2x", "Paused", "Speed 4x" (10.4). The clock subscription never announces. Step and seek do not announce, because the time text is visible and the Scene_Summary holds it.
- `prefers-reduced-motion: reduce` (read through `matchMedia` at mount) opens paused and uses `jumpTo` instead of `easeTo` (10.5). Without it, a `SUCCEEDED` run also opens paused, so the user starts playback. The clock never autoplays (PB-8).
- The focus ring uses the shell token `--focus-ring`, which the shell's contrast check tests at ≥ 3:1. A playback test asserts the controls use that token (10.8).
- `startPlaybackLoop` runs one `requestAnimationFrame` chain. Each callback calls `clock.advance(frameDeltaTicks(prev, now) / 1e6)` and then `map.triggerRepaint()`. The chain runs only while `isPlaying` or while a one-shot repaint is pending (seek, step, terrain change), and stops otherwise (4.13).

#### Scene_Summary (`summary/SceneSummary.tsx`, Requirements 6.6, 10.6, 10.9, 10.10, 14.16)

A `<section aria-labelledby>` with a heading "Scene summary". It renders `buildSceneSummary` as a definition list: mode, time, vehicles shown (and "of {total}" when reduced), per-class counts, the selected road segment or intersection name with metric values and units (or "Per-road-segment metrics are not available for this run."), and the Terrain_Note when terrain is on. It is not an ARIA live region, so it does not interrupt screen readers on each tick. It updates at 1 Hz.

#### Fallbacks (`fallback/`, Requirement 11)

```ts
export function detectWebGL2(create: () => HTMLCanvasElement = () => document.createElement('canvas')): boolean;
```

- `WebGLFallback` shows "3D view needs WebGL, which is not available in this browser." and the action "Open 2D view". The action navigates to `/projects/:projectId/editor` and leaves `map.view` unchanged (11.2).
- `ContextLostPanel`: the view listens for `webglcontextlost` on `map.getCanvas()` and calls `event.preventDefault()`, so the browser may restore the context. It then calls `clock.pause()`, logs `PLAYBACK_CONTEXT_LOST`, and shows "3D view stopped because the graphics context was lost." with "Reload 3D view" and "Open 2D view" (11.3). "Reload 3D view" remounts the `MapProvider` subtree under a new React `key`. Decoded chunks, the clock and the session live above that subtree, so the replay resumes at the same simulation time with no refetch (PB-9).

#### Performance fallback (Requirement 6.5, 6.6)

The Playback_Loop records frame timestamps in a ring buffer of the last `FPS_WINDOW_SECONDS`. Once per second it calls `decideVisibleCount`. When the count is below the total, the layer gets `setShownLimit(n)` and the view shows "Showing {n} of {m} vehicles to keep playback smooth." The Scene_Summary reports both counts. Lower-detail meshes are not used, because the meshes are already 1 to 3 boxes (PB-7).

#### Benchmark and `PERFORMANCE.md` (Requirements 6.1 to 6.4, 14.19)

- `bench/synthetic-fixture.ts` generates a deterministic trajectory set, seeded by `BENCH_SEED = 20261031`. It contains 100 or 300 concurrent vehicles moving along the Zona Río roads fixture polylines, with the class mix of the D-14 defaults. It covers 120 s of simulation time at the 1 s sample interval, and is written as gzip `chunk-*.json.gz` in a temporary directory, never committed. It is labeled synthetic in the report.
- `bench/playback.bench.ts` is a Playwright script, run with `pnpm --filter @simtj/web bench:playback` (gap X-05), against `vite preview` of the test build. It intercepts `GET /runs/{runId}`, `GET /runs/{runId}/results` and the presigned URLs with `page.route`, serving the fixture. For the G4 record it is pointed at a real `dev` run and real presigned S3 URLs instead.
- The script plays 60 s of wall time at speed 1 for each of: 100 and 300 vehicles, terrain off and on. It collects `requestAnimationFrame` timestamps through `page.evaluate`. It records fps p50 (`1000 / median frame ms`), fps p5 (`1000 / p95 frame ms`), `performance.memory.usedJSHeapSize` or "not available" (R-04), and the time from the results request to the first `PLAYBACK_CHUNK_LOADED`. It also records decode time per chunk (A-07).
- `bench/report.ts` writes a Markdown table to stdout. A human pastes it into `PERFORMANCE.md` with the Benchmark_Machine definition (CPU, GPU, RAM, OS, browser and version, viewport 1,920 × 1,080 at DPR 1), the commit SHA and the date. Targets are listed as hypotheses (fps p50 ≥ 30 and p5 ≥ 20 at 300 vehicles, first chunk ≤ 3 s), each marked met or not met from the recorded number. Nothing is marked met without a recorded number.

#### Logging (`logging.ts`)

```ts
export const PLAYBACK_LOG_CATEGORIES = ['PLAYBACK_UNKNOWN_VEHICLE_TYPE', 'PLAYBACK_CHECKSUM_MISMATCH',
  'PLAYBACK_CHUNK_INVALID', 'PLAYBACK_CHUNK_FETCH_FAILED', 'PLAYBACK_CHUNK_LOADED', 'PLAYBACK_RESULTS_REFRESHED',
  'PLAYBACK_RENDER_ERROR', 'PLAYBACK_CONTEXT_LOST', 'PLAYBACK_FORBIDDEN', 'PLAYBACK_TERRAIN_UNAVAILABLE'] as const;
export type PlaybackLogCategory = (typeof PLAYBACK_LOG_CATEGORIES)[number];
export interface PlaybackLogFields { runId?: RunId; projectId?: string; scenarioVersionId?: string;
  correlationId?: string; chunkIndex?: number; durationMs?: number; count?: number; httpStatus?: number }
export function buildPlaybackLog(category: PlaybackLogCategory, f: PlaybackLogFields): LogEntry;   // pure, closed keys
```

`buildPlaybackLog` copies only the listed keys. It accepts numbers only for numeric fields, and an ID only when it matches `ID_PATTERNS` or `UuidSchema`. Any other value is dropped, and the shell `sanitizeEntry` still runs in the logger. So a presigned URL, query string or token cannot reach the log (8.11).

### Replay 2D mode (Requirements 16 to 20)

#### Boundary decision (PB-16)

The 2D replay must draw vehicles inside the map of the editor's `SumoNetworkView`, which owns its `MapProvider` and exposes only `projectId`, `areaId`, `networkRevisionId` and `livePoints`. Features cannot import each other (`structure.md`), and `apps/web/src/app` may reach a feature only through `registry.ts` with a dynamic `import()` and structural types (as `live-parts.ts` does for the live run page). Three boundaries were compared:

| Option | How it works | Verdict |
|---|---|---|
| A. Props down | The app calls a playback hook, gets a GeoJSON collection every frame, and passes it as `livePoints` to `SumoNetworkView`. | Rejected. `livePoints` is closed to `vehicleId`, `speedMps`, `headingDeg` (no vehicle type, so no icons by type). A React render per frame for thousands of points is the wrong channel. The editor would have to change its point layer into an icon layer, which duplicates this spec. |
| B. Playback draws its own map | Playback mounts its own `MapProvider` and re-draws the network from the roads artifact. | Rejected. It duplicates the SUMO-faithful lane rendering that `2d-editor` owns and would drift from it. |
| C. Slot plus map-context overlay (chosen) | `SumoNetworkView` gains an additive `children?: ReactNode` rendered inside its `MapProvider`, after its overlay and live layer are installed. Playback exports a component `Replay2DLayer` that renders `null` and reads the map through the shared `useMap()`. The app composes `<SumoNetworkView …><Replay2DLayer /></SumoNetworkView>`. | Chosen. The editor learns nothing about playback. Playback learns nothing about the editor. Per-frame data never goes through React: `Replay2DLayer` pulls from the Replay_Session inside the rAF loop and calls `GeoJSONSource.setData` directly. |

The change to the editor is one optional prop and is backward compatible: every existing caller (`LiveRunPage`) omits it. Because the `SumoNetworkView` wrapper has `role="img"`, nothing focusable or textual renders inside the slot (A-25): the controls, legend, disclosure and View_Mode_Switch render in the app layout around the map.

```mermaid
flowchart TB
  subgraph app["apps/web/src/app (web-shell-agent)"]
    route["ReplayRoute: reads ?runId= and ?view=; resolves areaId (as use-live-run-target)"]
  end
  subgraph editor["features/editor (map-editor-agent)"]
    snv["SumoNetworkView (+ children slot, X-11) → MapProvider → network overlay"]
  end
  subgraph pb["features/playback (3d-agent)"]
    prov["ReplaySessionProvider (Replay_Session: Chunk_Loader, Chunk_Cache, Simulation_Clock, Repeat)"]
    v3["PlaybackView3D (existing view, now reads the session)"]
    l2["Replay2DLayer → Vehicle_Layer_2D (symbol + circle layers)"]
    ctl["ReplayControls (Playback_Controls + Repeat_Toggle)"]
    leg["ReplayLegend, ReplayDisclosure"]
    sw["ViewModeSwitch (presentational)"]
  end
  subgraph core["packages/playback (pure)"]
    clk["Simulation_Clock (+ loop)"]
    itp["Interpolator"]
    ic["iconClassFor, legendEntries"]
    rf["buildReplayFeatures"]
    vs["switchViewMode"]
  end
  route --> prov
  route -->|"view=3d"| v3
  route -->|"view=2d"| snv
  snv -->|"children"| l2
  route --> ctl & leg & sw
  prov --> clk
  l2 --> itp & rf --> ic
  sw --> vs
  l2 -.->|"useMap()"| snv
  v3 --> prov
  l2 --> prov
```

#### Ownership of each piece

| Piece | Path | Owner |
|---|---|---|
| Clock loop, Icon_Class, legend entries, Replay_Frame_Builder, `switchViewMode`, loop-aware `planChunks`, arbitraries | `packages/playback/**` | `3d-agent` |
| Replay_Session, `ReplaySessionProvider`, `useReplaySession`, `Replay2DLayer`, Vehicle_Layer_2D, vehicle icons, `ReplayControls`, `ReplayLegend`, `ReplayDisclosure`, `ViewModeSwitch`, Repeat_Toggle, `PlaybackView` refactor, benchmark extension, `PERFORMANCE.md` | `apps/web/src/features/playback/**` | `3d-agent` |
| `children?: ReactNode` slot on `SumoNetworkView`, rendered inside `MapProvider` after the overlay and live layer, with a test that existing callers are unchanged | `apps/web/src/features/editor/live/SumoNetworkView.tsx` | `map-editor-agent` (request X-11) |
| `ReplayRoute` composition, `?view=` parameter, `ReplayParts` structural type, registry entry (`import()` of the named exports), catalog keys, `bench:playback` mode flag, Playwright e2e of the 2D page | `apps/web/src/app/**`, `apps/web/src/shared/**` | `web-shell-agent` (requests X-12, X-13) |
| G4-style end-to-end for 2D (run fixture, REPLAY label, loop) | `tests/e2e/**` | `integration-owner` |

#### Playback feature exports (additive, named, from `features/playback/index.tsx`)

The default export (`PlaybackFeature`, the 3D route entry) is unchanged, so the current route keeps working until the app composes the new parts.

```ts
export function ReplaySessionProvider(p: { projectId: string; runId: string | null; children: ReactNode }): ReactElement;
export function useReplaySession(): ReplaySessionView;   // coarse state only; 4 Hz at most for time
export function PlaybackView3D(): ReactElement;           // the existing view, reading the session
export function Replay2DLayer(): null;                    // child of SumoNetworkView; needs useMap() and the session
export function ReplayControls(): ReactElement;           // Playback_Controls incl. Repeat_Toggle, chronometer
export function ReplayLegend(): ReactElement;             // Icon_Legend
export function ReplayDisclosure(): ReactElement;         // Replay_Disclosure + label text
export function ViewModeSwitch(p: { mode: '2d' | '3d'; replayable: boolean; disabledReason: 'none' | 'notSucceeded';
  onChange(mode: '2d' | '3d'): void }): ReactElement;     // presentational; the app owns the route

export interface ReplaySessionView {
  status: 'idle' | 'loading' | 'ready' | 'blocked' | 'error';
  vm: PlaybackViewModel;                                  // derivePlaybackView, same as 3D
  run: { projectId: string; scenarioId: string; scenarioVersionId: string; networkRevisionId: string } | null;
  replayable: boolean;                                    // vm allows replay vehicles
  errorCorrelationId: string | null;
}
```

The app declares a structural `ReplayParts` interface for these exports (as `LiveParts`), so it never imports a feature type. `ReplayRoute` is the only place that names `SumoNetworkView` together with `Replay2DLayer`. It resolves `areaId` from the run's scenario exactly as `use-live-run-target.ts` does.

#### Replay_Session (`replay/replay-session.ts`)

The session extracts, without behavior change, what `PlaybackView` created per mount: the run gate (`GET /runs/{runId}`), the `playbackSessionReducer`, the Chunk_Loader and its worker, the Simulation_Clock, the track window, the visible-count decision and the Role_Gate result. `ReplaySessionProvider` creates it once per `runId` and disposes it when the run changes or the route leaves the playback feature. Both views receive it by context. Switching the view therefore re-mounts only layers and the rAF loop, never the loader, so there is no refetch (19.3) and context loss in 3D does not touch it (19.10). `PlaybackView3D` keeps the `MapProvider` remount of PB-9 for "Reload 3D view".

Replay state for the switch is `{ mode, timeTicks, playIntent, speed, loop, runId, scenarioVersionId, selectedFeature }`. The clock owns the first four, the bus owns `selectedFeature` and `map.view` (A-24). `switchViewMode(state, mode)` is the pure function the route uses to compute the next state, and Property 24 states that it changes only `mode`.

#### Vehicle_Layer_2D (`layers2d/vehicle-layer-2d.ts`, Requirements 16, 17, 20)

```ts
export interface Vehicle2DMap { addSource/addLayer/removeLayer/removeSource/getSource/hasImage/addImage/removeImage/
  getZoom/on/off/…: MapPort subset }   // structural subset of the maplibre-gl Map; faked in tests
export interface VehicleLayer2DOptions { map: Vehicle2DMap; sample: (t: number, out: VehicleState[]) => number;
  onStats: (s: { shown: number; total: number; counts: ReadonlyMap<IconClass, number> }) => void;
  onError: (e: unknown) => void }
export interface VehicleLayer2D {
  update(timeSeconds: number): void;      // skips when t, window version and limit are unchanged (16.5)
  setShownLimit(n: number | null): void;  // 20.4, same stable-subset rule as the 3D layer
  dispose(): void;                        // removes every source, layer, listener and image it added (16.13)
}
export function createVehicleLayer2D(o: VehicleLayer2DOptions): VehicleLayer2D;
```

- **One source, two layers.** A GeoJSON source `simtj-pb2d-vehicles` (`promoteId` is not needed, features carry `vehicleId`), a `symbol` layer `simtj-pb2d-icons` (`minzoom: ICON_MIN_ZOOM`) and a `circle` layer `simtj-pb2d-circles` (`maxzoom: ICON_MIN_ZOOM`). MapLibre hides a layer outside its zoom range, so exactly one is visible at any zoom (17.8) with no JS zoom listener. Both layers are added with no `beforeId`, so they sit above the network because the editor slot renders children after its overlay is installed (X-11).
- **Icon layer.** `icon-image: ['get','iconClass']` (the image IDs are `simtj-pb2d-car`, `…-truck`, `…-bus`, `…-generic`, so the property value is `iconClass` mapped by a `concat` expression), `icon-rotate: ['get','headingDeg']`, `icon-rotation-alignment: 'map'`, `icon-pitch-alignment: 'map'`, `icon-allow-overlap: true`, `icon-ignore-placement: true`, `icon-size: ['interpolate',['linear'],['zoom'], 15, 0.35, 17, 0.6, 19, 1.0]` (A-20, hypotheses), and paint `icon-color` by `match` on `iconClass` using the Okabe-Ito colors of the 3D mesh specs for the same classes, plus a thin `icon-halo-color` for contrast against the dark lane asphalt (`maplibre-cartography`). Color is never the only cue: silhouettes differ (17.4).
- **Circle layer.** `circle-radius` interpolated by zoom (2 px at zoom 11 to 4 px at `ICON_MIN_ZOOM`), `circle-color` by `match` on `iconClass`, a 1 px stroke.
- **Icons (`layers2d/vehicle-icons.ts`).** `iconMask(iconClass, size)` is a pure function that rasterizes a north-up top-down silhouette (car: short rounded body; truck: long box with a cab step; bus: longest, narrow box with a window strip; generic: a plain arrowhead) into a coverage mask and converts it to a distance field in the alpha channel (Euclidean distance transform with an 8 px buffer). `registerVehicleIcons(map)` calls `map.addImage(id, { width, height, data }, { sdf: true, pixelRatio: 2 })` for the four IDs and nothing else. No sprite file and no external image (17.3, `maplibre-sprites-icons`). Following `maplibre-v6-migration`, a missing image is recovered with the v6 `setMissingStyleImageResolver` and not with the removed `styleimagemissing` flow; the same function re-registers after a style change (17.9). Because `iconMask` is pure, the pairwise-distinct-silhouette test (17.4) needs no canvas.
- **Per-frame update.** `update(t)`: if `t`, the track-window version and the limit equal the last values, return (16.5). Otherwise call `sample(t, out)` (the Interpolator, so positions and headings are interpolated at the frame's time, 16.4), apply `selectShownVehicles` when a limit is set, call `buildReplayFeatures(states)`, and `source.setData(featureCollection)`. Counts per `IconClass` come from the same pass and go to `onStats` at most 4 times per second (legend and Scene_Summary update at 1 Hz). Scratch arrays are reused to limit garbage. If measurement shows `setData` cost dominates at 5,000 vehicles, the fallback is `GeoJSONSource.updateData` with feature diffs, chosen from numbers (R-09), not assumed.
- **Loop ownership.** The existing `startPlaybackLoop` takes `map: { triggerRepaint() }`. In 2D the view passes `{ triggerRepaint: () => layer.update(clock.snapshot().timeSeconds) }`, so one rAF chain advances the clock and updates the source, and no change to the loop's signature is needed. At most one chain exists, owned by the visible view (19.4).
- **Camera and selection.** On mount `Replay2DLayer` reads `bus.get('map.view')`, calls `map.jumpTo` with `{ center, zoom, bearing, pitch: 0 }` (16.8) after the `SumoNetworkView` `fitBounds`, and when `map.view` has no center keeps the `fitBounds` result. On cleanup it writes `center`, `zoom`, `bearing`, `pitch` and `selectedFeature` back to `map.view` (19.5). The existing highlight layer module (`layers/highlight-layer.ts`) is reused for `selectedFeature` (19.6, 1.7). The 2D view is read-only: it registers no click or hover handler, so selection is carried, not changed, in MVP (requirements A-22).
- **Disposal.** `dispose()` removes the three map objects, the images it added (checking `hasImage` first), and any `map.on` handler. A test mounts and unmounts twice with a fake map and compares the object lists (16.13).

#### Icon classes, legend and frame builder (Playback_Core)

```ts
export const ICON_CLASSES = ['car', 'truck', 'bus', 'generic'] as const;
export type IconClass = (typeof ICON_CLASSES)[number];
export function iconClassFor(vehicleType: string): IconClass;
//   passenger, taxi → car; delivery, truck, trailer → truck; bus, coach → bus; anything else → generic
export interface LegendEntry { iconClass: IconClass; count: number }
export function legendEntries(counts: ReadonlyMap<IconClass, number>): LegendEntry[];   // order car, truck, bus, generic; count > 0 only
export function countByIconClass(vehicleTypes: Iterable<string>): Map<IconClass, number>;

export interface ReplayPointFeature { type: 'Feature'; id: string;
  geometry: { type: 'Point'; coordinates: [number, number] };
  properties: { vehicleId: string; iconClass: IconClass; headingDeg: number } }
export function buildReplayFeatures(states: readonly VehicleState[]): ReplayPointFeature[];   // input order, [lon, lat]

export type ViewMode = '2d' | '3d';
export interface ReplayState { mode: ViewMode; timeTicks: number; playIntent: boolean; speed: PlaybackSpeed; loop: boolean;
  runId: string | null; scenarioVersionId: string | null; selectedFeature: { kind: 'edge' | 'junction'; id: string } | null }
export function switchViewMode(s: ReplayState, mode: ViewMode): ReplayState;
```

- **No motorcycle icon (17.1, 17.2, A-21).** `ICON_CLASSES` has no motorcycle member and `iconClassFor('motorcycle')` is `generic`. The default demand contains only `passenger`, `truck` and transit `bus`, so the legend, which lists only classes with at least one vehicle, shows only what was simulated. The 3D `motorcycle` mesh (Requirement 2) is untouched.
- `headingDeg` is the Interpolator's value, already in [0, 360) (`interpolateHeading` normalizes it), so the builder copies it and `icon-rotate` receives it as is. The builder never derives heading from positions (3.3 applies).
- The legend and the Scene_Summary use the same pass counts, so they cannot disagree. The Scene_Summary keeps its per-`Rendered_Vehicle_Type` list (10.9) while the legend groups by Icon_Class.

#### Controls, Repeat and keyboard (Requirements 10, 18)

- `PlaybackControls` gains a `<button aria-pressed>` "Repeat" next to the speed select. Its handler calls `clock.setLoop(!snapshot.loop)` and `announce(t(on ? 'playback.repeatOn' : 'playback.repeatOff'))`, once per user action (18.7).
- `keyToAction` gains `{ kind: 'toggleRepeat' }` for the key `l` or `L` without Ctrl, Alt or Meta. The handler is attached where Space and the arrows already are (controls container and map canvas container), so it works in 2D and 3D.
- The wrap does not call `announce`, and the 4 Hz time text simply shows `00:00:00` after the wrap. Reduced motion opens paused whether Repeat is on or off (18.9).
- The Replay_Session resets `loop` to off when a different `runId` opens (18.10).

#### Truthfulness in 2D (Requirements 7.8, 19.7)

`ReplayDisclosure` renders `playback.replay2dDisclosure` next to the map and the `REPLAY` text from `playback.replayLabel`. The Label_Bar slot is set from `vm.dataMode` as in 3D; because the 2D view never calls `bindLiveFeed`, it cannot show `LIVE`. The `SIMULATED` claim and the shell-owned `SYNTHETIC_DEMAND` and `PRECOMPUTED` labels are handled as in 7.6.

#### Performance and measurement (Requirement 20)

The benchmark gains a `--view 2d` mode that mounts the same fixture through the Replay_Session and the Vehicle_Layer_2D on a plain MapProvider with a blank style (no network overlay), and measures: fps p50 and p5 at 1,000 and 5,000 vehicles, in icon mode (zoom 16) and circle mode (zoom 13); the per-frame update time (Interpolator, `buildReplayFeatures`, `setData` call, measured with `performance.now()` around the three calls, p50 and p95); heap; first chunk. `generateBenchFixture` accepts 1,000 and 5,000 (within `MAX_VEHICLES_PER_TRAJECTORY_CHUNK`, 20,000). The 5,000-vehicle run measures the vehicle layer alone, without the editor's network overlay, so it is an upper bound on layer cost, not on the composed page; a second row with the overlay is recorded when the app composition exists (R-10). Targets are hypotheses and are marked "not measured" until recorded (20.5).

### Message_Catalog keys (`playback` namespace)

The `en-US` values are the quoted strings of the requirements, and each key has an `es-MX` value. The catalog files are shared (`web-shell-auth` WS-5), so the keys are added through the serialized shell PR (gap X-05). Key groups:

- Labels: `replayLabel`, `liveLabel`, `noRun` ("No run loaded" / "No hay una corrida cargada", 7.7, 15.2).
- Status: `runFailed`, `runCancelled`, `inProgressLive`, `inProgressNoLive`, `loadingChunk`, `verificationFailed`, `invalid`, `fetchFailed`, `waitingForLiveSamples` ("Waiting for live samples." / "Esperando muestras en vivo.", 15.8).
- Scene: `noBuildings`, `selectionNotInNetwork`, `showingReduced`, `sceneSummary.*`, `vehicleType.{passenger,taxi,motorcycle,delivery,truck,trailer,coach,bus,bicycle,generic}` (10.10 values).
- Controls: `play`, `pause`, `stepBack`, `stepForward`, `simTime`, `speed`, `speedValue`, `announce.playing`, `announce.paused`, `announce.speed`.
- Terrain: `terrain` ("Terrain" / "Relieve"), `terrainOn`, `terrainOff`, `terrainUnavailable`, `terrainFailed`, `terrainNote` (14.15 values).
- Congestion: `congestion.disclaimer`, `congestion.noData`, `congestion.unavailable`.
- Fallback and navigation: `webglUnavailable`, `contextLost`, `reload3d`, `open2d`, `openReplay`, `runSimulation`, `editIn2d`.
- Replay 2D (Requirements 16 to 19): `repeat` ("Repeat" / "Repetir"), `repeatOn` ("Repeat on" / "Repetición activada"), `repeatOff` ("Repeat off" / "Repetición desactivada"), `viewMode` ("View mode" / "Modo de vista"), `view2d` ("2D"), `view3d` ("3D"), `viewAnnounce2d` ("2D view" / "Vista 2D"), `viewAnnounce3d` ("3D view" / "Vista 3D"), `replay2dUnavailable` ("2D replay is available after the run succeeds." / "La repetición en 2D está disponible cuando la corrida termina correctamente."), `replay2dDisclosure` ("Simulated vehicles over synthetic demand, not observed traffic." / "Vehículos simulados con demanda sintética, no tráfico observado."), `legend.title` ("Vehicles on the map" / "Vehículos en el mapa"), `legend.car`, `legend.truck`, `legend.bus`, `legend.generic` (17.11 values), `legend.count` ("{count} vehicles" / "{count} vehículos").

The shell's `checkCatalogs` (kinds `MISSING_KEY`, `BANNED_WORDING`) fails a missing locale value and a Banned_Wording_List phrase. A playback unit test runs it on the `playback` namespace (13.13, 14.22, 15.9).

## Data Models

This spec declares no wire shape. It reads these contracts.

| Contract (owner) | Fields this spec reads | Use |
|---|---|---|
| `TrajectoryChunk` (data-contracts) | `runId`, `chunkIndex`, `startSimTimeSeconds`, `endSimTimeSeconds`, `sampleIntervalSeconds`, `vehicles[{ vehicleId, vehicleType, frames[[t, lon, lat, speedMps, headingDeg]] }]` | Decoded into `DecodedChunk`. `vehicleType` is open, matching `^[a-z][a-z0-9_]{0,31}$` (A-24). |
| `ResultManifest` (data-contracts) | `runId`, `status`, `durationSeconds`, `labels`, `trajectoryKeys`, `artifactChecksums[{ s3Key, checksum }]`, `runFingerprint`, `correlationId`, `networkRevisionId`, `scenarioVersionId` | Chunk list, checksums, clock duration, labels check (9.6). |
| `RunResultsView` (simulation-lifecycle view, X-01 there) | `run`, `manifest`, `urls[{ s3Key, url, expiresAt }]` | Presigned URL map, held in memory only. |
| `Run` (data-contracts) | `status`, `resultManifestS3Key`, `failure.category`, `correlationId`, `projectId`, `scenarioId`, `networkRevisionId`, `durationSeconds` | Gate before loading (9.1 to 9.4). |
| `TelemetrySample` + `runId` (bus event `realtime.telemetrySample`, emitted by the Realtime_Controller that the Realtime_Host starts) | `simTimeSeconds`, `part`, `partCount`, `vehicles[{ vehicleId, position, speedMps, headingDeg, vehicleType? }]` ≤ `MAX_TELEMETRY_VEHICLES_PER_PART` (260) per part, ≤ `MAX_TELEMETRY_PARTS` (80) parts per sample (DC-45, ADR-013). Parts of one sample are consecutive with equal `simTimeSeconds`; `liveDots` accumulates them and draws the fleet only once the last part arrives. The Telemetry_Layer ring color follows `vehicleType` | Telemetry dots through `liveDots`. A-02 assumed `longitude`/`latitude`; the contract uses `position: [lon, lat]`. |
| `realtime.replayReady` (bus event) | `runId`, `projectId`, `correlationId` | 7.5, 15.7. |
| `RunStateSnapshot` (`realtime.runState` slot; schema from `realtime-mqtt`, file in `apps/web/src/shared/events`) | `runId`, `displayedState.status` only. `connection`, warnings, progress and `latestTelemetry` are not read. | Projected to `LiveRunState` for `effectiveRunStatus`. Dots come only from `realtime.telemetrySample` (15.3). |
| `SharedViewState` (`map.view`, shell) | `center`, `zoom`, `bearing`, `pitch`, `scenarioVersionId?`, `runId?`, `selectedFeature?` | Requirement 1. |
| `DataModeClaims` (`labels.dataMode`, shell) | `playback: 'LIVE' \| 'REPLAY' \| 'NO_RUN' \| null` | Written through `setDataModeLabel('playback', …)`. |
| `RoadsFeatureCollection` (geospatial-persistence) | edge `id`, geometry, `name?`; junction `id`, geometry | Highlight, edge names, 1.7 membership, congestion geometry. |
| `Scenario` (data-contracts) | `areaId` | Builds the roads artifact path. |
| Constants (data-contracts) | `RENDERED_VEHICLE_TYPES`, `VTYPE_DEFAULTS` (1.0.0), `TRANSIT_BUS_LENGTH_METERS` (12.0), `DEFAULT_TRAJECTORY_SAMPLE_SECONDS` (1), `MAX_FRAMES_PER_TRAJECTORY_CHUNK` (200,000), `MAX_VEHICLES_PER_TRAJECTORY_CHUNK` (20,000), `MAX_TELEMETRY_VEHICLES_PER_PART` (260), `MAX_TELEMETRY_PARTS` (80), `MAX_SAMPLE_INTERVAL_SECONDS` (60), `MAX_TRAJECTORY_KEYS` (9,999) | Mesh lengths, generator bounds, capacities. |
| `EdgeMetrics` (A-01, resolved by A-18) | `edgeId`, `meanSpeedMps`, `meanWaitingTimeSeconds`, `occupancyPercent` | Congestion_Layer, P1. |

### In-memory models (Playback_Module)

| Model | Holds | Lifetime | Bound |
|---|---|---|---|
| URL map | `s3Key → { url, expiresAt }` | the replay session | `MAX_TRAJECTORY_KEYS + 1` entries, never persisted or emitted (8.12) |
| Chunk_Cache | `chunkIndex → DecodedChunk` | the replay session, survives "Reload 3D view" | `CHUNK_CACHE_CAPACITY` chunks, about 8 MB each at the frame maximum (200,000 frames × 5 Float64) |
| `ChunkKnowledge` | learned ranges and last frame times | the replay session | one entry per chunk seen |
| Height memory `last` | `vehicleId → metres` | while terrain is on | vehicles in the current window |
| Live feed state | `runId`, last accepted sample and its time, `replayReadyReceived`, `liveStatus` | the active `runId`; reset on change, not found and unmount | one sample being assembled plus the last complete sample (≤ `MAX_TELEMETRY_PARTS` × `MAX_TELEMETRY_VEHICLES_PER_PART` vehicles each), never persisted |
| Roads cache | `RoadsFeatureCollection` | per network revision | one revision |

The decoded memory bound is about 32 MB for four chunks at the frame maximum, plus one chunk in transit from the worker. The benchmark records the measured heap.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Properties 1 to 10 are the ten `FOR ALL` criteria of the requirements, one property each, in requirement order. Properties 11 to 19 cover other criteria that hold over a wide input space and target pure functions. They follow the prework reflection: overlapping criteria are merged into one property. Every property names the function it targets. Generators come from `@simtj/contracts/testing` where a contract shape is involved, bounded by Contract_Constants and kept small for speed (at most 50 vehicles and 400 frames per generated chunk, unless a property says otherwise).

### Property 1: Vehicle grouping is a partition by rendered type

*For any* list of visible vehicles whose `vehicleType` values are drawn from `RENDERED_VEHICLE_TYPES` and from random strings matching `^[a-z][a-z0-9_]{0,31}$`, `groupVehicles` returns exactly one group for each distinct Rendered_Vehicle_Type present, plus one `__generic` group only when at least one type is unknown. Every input index appears in exactly one group, the group counts sum to the input length, and `unknownTypes` equals the set of input types not in `RENDERED_VEHICLE_TYPES`.

Target: `groupVehicles`. **Validates: Requirements 2.11** (and 2.7, 2.10)

### Property 2: Mercator placement round trip

*For any* longitude and latitude pair inside a generated network revision `bboxWgs84` within `SERVICE_REGION_BBOX_WGS84`, and any placement origin inside the same box, `localToLngLat(p, lngLatToLocal(p, x, 0))` returns a point within 1e-9 degrees of `x` on both axes.

Target: `lngLatToLocal`, `localToLngLat` in `layers/placement.ts` (uses `MercatorCoordinate.fromLngLat` and `toLngLat`). **Validates: Requirements 3.4**

### Property 3: Playback position depends only on simulation time

*For any* generated track window and any sequence of `seek`, `setSpeed`, `play`, `pause` and `advance` calls on a clock, ending at simulation time `t`, the positions and headings returned at `t` equal those returned after a single `seek(t)` on a fresh clock. This holds for both `interpolateAt` and a `createInterpolator` instance sampled after every call, so the cursor cache cannot change results.

Target: `createSimulationClock`, `interpolateAt`, `createInterpolator`. **Validates: Requirements 4.9**

### Property 4: Interpolated positions stay between the bracketing frames

*For any* generated track window and any `t` strictly between two consecutive frame times of a vehicle, the vehicle's interpolated longitude and latitude each lie in the closed range of the two frame values. *For any* `t` before a vehicle's first frame or after its last frame, the vehicle is absent from the result.

Target: `interpolateAt`. **Validates: Requirements 4.10** (and 4.8)

### Property 5: Seeking then playing equals playing from the start

*For any* generated track window, speed in `PLAYBACK_SPEEDS`, seek time `s`, target time `t ≥ s`, and wall-delta sequence (each delta ≤ `MAX_FRAME_DELTA_SECONDS`, with a final delta computed in ticks so that both clocks land on `t`), seeking to `s` and playing to `t` yields the same positions and headings as playing from 0 to `t`.

Target: `createSimulationClock`, `interpolateAt`. **Validates: Requirements 4.11**

### Property 6: Frame times are reproduced exactly

*For any* generated track window, vehicle and frame `i` of that vehicle, `interpolateAt(w, times[i])` returns exactly `lon[i]`, `lat[i]` and `headingDeg[i]` for that vehicle, with no interpolation error.

Target: `interpolateAt`, `createInterpolator`. **Validates: Requirements 4.12**

### Property 7: The congestion ramp is monotonic and exact at breakpoints

*For any* generated ramp (2 to 8 stops, strictly increasing finite values, random hex colors) and any two finite values `a ≤ b`, `rampPosition(r, a) ≤ rampPosition(r, b)`, and both lie in `[0, stops.length − 1]`. *For any* stop `k`, `colorForValue(r, stops[k].value)` equals `stops[k].color`. *For any* `undefined` or non-finite value, `colorForValue` returns `noDataColor`.

Target: `rampPosition`, `colorForValue`. **Validates: Requirements 5.7** (and 5.1, 5.4)

### Property 8: Decoding preserves every vehicle and frame value

*For any* valid `TrajectoryChunk` from the contracts arbitrary, with `runId` equal to the expected run, `decodeChunk` returns `ok: true`. The decoded chunk has the same header fields, the same `vehicleId` and `vehicleType` in the same order, and for every frame the same `t`, `lon`, `lat`, `speedMps` and `headingDeg`. `encodeDecodedChunk` of the result is canonical-JSON equal to the input.

Target: `decodeChunk`, `encodeDecodedChunk`. **Validates: Requirements 8.10** (and 8.6)

### Property 9: The rendered view equals the Permission_Matrix model

*For any* Role in `ROLES` or a missing role, any `RunStatus` or no run or a run error, presence or absence of a manifest key, any `ReplayState`, presence or absence of fresh telemetry, and presence or absence of `replayReady`, `derivePlaybackView` with grants from `createRoleGate` returns layers, `dataMode`, `status` and links equal to an independent oracle written in the test from `PERMISSION_MATRIX` rows `run.replay`, `run.viewLive`, `run.create` and `scenarioVersion.save`. In every case `vehicles` and `telemetry` are never both present, and `dataMode` is exactly one of `LIVE`, `REPLAY` or `NO_RUN`.

Target: `derivePlaybackView`, `createRoleGate`, `grantsFor`. **Validates: Requirements 13.15** (and 7.1, 7.2, 7.4, 7.5, 7.7, 9.1, 9.4, 13.3 to 13.11)

### Property 10: Height_Placement scales samples once, in order

*For any* list of positions, any sampler (a generated map from position index to a finite elevation in −50..3,000 m or `undefined`), any exaggeration in (0, 10] and any terrain flag, `placeHeights` returns a list of the same length in input order. With terrain off, every entry is 0. With terrain on, each entry is `sample × exaggeration` for a defined sample and `undefined` otherwise.

Target: `placeHeights`. **Validates: Requirements 14.20** (and 14.11)

### Property 11: Headings normalize and interpolate along the shorter arc

*For any* finite heading `h`, `normalizeHeading(h)` lies in `[0, 360)` and differs from `h` by a multiple of 360 (within 1e-9). *For any* `h0`, `h1` in `[0, 360)` and `f` in `[0, 1]`, `interpolateHeading(h0, h1, f)` lies in `[0, 360)`, equals `h0` at `f = 0` and `h1` at `f = 1`, and its angular distance from `h0` is `f` times the shortest angular distance from `h0` to `h1` (within 1e-9). *For any* valid chunk with frame headings shifted by random multiples of 360, `decodeChunk` returns the normalized headings.

Target: `normalizeHeading`, `interpolateHeading`, `decodeChunk`. **Validates: Requirements 3.6, 4.7**

### Property 12: The clock matches its reference model

*For any* duration in 60..7,200 s, sample interval in (0, 60] s on whole ticks, and sequence of up to 200 calls (`play`, `pause`, `seek` with any finite or non-finite number, `setSpeed` with any number, `step(±1)`, `advance` with any number, `setBlocked`), the clock's snapshot after each call equals a reference model written in the test with plain integer arithmetic. In particular:

- time stays in `[0, duration]`;
- Loop is off in every generated sequence (the generator never calls `setLoop(true)`); Property 21 covers Loop on;
- `setSpeed` with a value outside `PLAYBACK_SPEEDS` returns `PLAYBACK_INVALID_SPEED` and keeps the speed;
- `step` pauses and lands on a multiple of the sample interval, or on 0 or `duration`;
- `seek` clamps;
- reaching `duration` while playing pauses there;
- `advance` while blocked or paused leaves time unchanged.

Target: `createSimulationClock`. **Validates: Requirements 4.2, 4.3, 4.4, 4.5, 4.6, 8.9**

### Property 13: Simulation time does not depend on the frame rate

*For any* speed in `PLAYBACK_SPEEDS`, and any two increasing sequences of `requestAnimationFrame` timestamps with the same first and last timestamp and consecutive gaps of at most 250 ms, driving two fresh playing clocks with `advance(frameDeltaTicks(prev, now) / 1e6)` gives the same final `timeTicks`. That value equals `min(durationTicks, ⌊wallTicks × q / 4⌋)`, where `q = 4 × speed` and `wallTicks` is the last timestamp minus the first, in integer microseconds. *For any* gap over 250 ms, the delta used is exactly 250 ms.

Target: `frameDeltaTicks`, `createSimulationClock`. **Validates: Requirements 4.13, 4.3**

### Property 14: Chunk plans cover the playhead and the cache stays bounded

*For any* generated contiguous chunk layout (1 to 40 chunks over a duration), any subset of known ranges, any current time `t` and optional seek target, and any sequence of up to 50 `ensure` steps driven through `planChunks` and `chooseEvictions` against an in-memory cache:

- the cache never holds more than `CHUNK_CACHE_CAPACITY` chunks;
- every fetched chunk is a required, seek, prefetch or probe chunk for its step;
- every prefetch chunk overlaps `(t, t + PREFETCH_WINDOW_SECONDS]`;
- when the cache is full, the evicted chunk has the largest `chunkDistance` to `t` among the unpinned chunks;
- once all probes have resolved, `required` contains the chunk whose range contains `t`, plus the next chunk when `t` is past that chunk's last frame;
- with `loop` true and `t + PREFETCH_WINDOW_SECONDS > durationSeconds`, `prefetch` also overlaps `[0, t + PREFETCH_WINDOW_SECONDS − durationSeconds]` within the cache bound, and with `loop` false or omitted the plan equals the plan without the parameter.

Target: `planChunks`, `chooseEvictions`, `chunkDistance`. **Validates: Requirements 8.2, 8.3** (and 18.8)

### Property 15: Entering 3D keeps the place and raises a flat pitch

*For any* `CameraView` with center inside the service region, zoom 0..24, bearing −180..180 and pitch 0..85, `deriveEntryCamera` returns the same center, zoom and bearing. Its pitch is 60 when the input pitch is below 45, and the input pitch otherwise. *For any* requested and actual views, `reconcileCamera` returns `null` exactly when center differs by at most 1e-7 degrees, bearing by at most 0.1 degrees and zoom and pitch are equal. Otherwise it returns the actual view.

Target: `deriveEntryCamera`, `reconcileCamera`. **Validates: Requirements 1.1, 1.2, 1.3**

### Property 16: Missing elevations keep the last height

*For any* sequence of frames, each a list of (vehicle ID, height or `undefined`) pairs over a pool of 20 IDs, applying `resolveBaseHeights` frame by frame with one shared `last` map gives each vehicle its own most recent defined height when the current value is `undefined`, or 0 when it never had one. A defined value is always used as is.

Target: `resolveBaseHeights`. **Validates: Requirements 14.12**

### Property 17: The reduced vehicle count is bounded and stable

*For any* frame-time window, shown count and total (0 ≤ shown ≤ total ≤ 20,000), `decideVisibleCount` returns a value in `[0, total]`. The value is below `shown` only when the window's fps is below `FPS_FALLBACK_THRESHOLD`. *For any* ID list and `n ≤ m ≤` list length, `selectShownVehicles(ids, n)` has `n` members and is a subset of `selectShownVehicles(ids, m)`.

Target: `decideVisibleCount`, `selectShownVehicles`. **Validates: Requirements 6.5**

### Property 18: Scene_Summary counts add up

*For any* vehicle list grouped by `groupVehicles` and any `totalCount ≥` its length, `buildSceneSummary` lists one entry per non-empty group, in `RENDERED_VEHICLE_TYPES` order with `__generic` last and only when non-zero. The entries sum to `shownCount`, which equals the list length, and `totalCount` is reported unchanged.

Target: `buildSceneSummary`. **Validates: Requirements 10.9, 6.6**

### Property 19: Playback logs carry only allowed fields

*For any* category in `PLAYBACK_LOG_CATEGORIES` and any field object whose values are drawn from valid IDs, numbers, presigned-URL-shaped strings (`https://…?X-Amz-Signature=…`), JWT-shaped strings and arbitrary extra keys, `buildPlaybackLog` returns an entry whose keys are a subset of `event`, `failureCategory`, `runId`, `projectId`, `scenarioVersionId`, `correlationId`, `chunkIndex`, `durationMs`, `count` and `httpStatus`. No value contains `https://`, `X-Amz-`, `?` or a JWT-shaped string.

Target: `buildPlaybackLog`. **Validates: Requirements 8.11**

### Property 20: Telemetry dots follow only the active run, its status and the Role

*For any* Role in `ROLES` or a missing role, any active `runId` or none, any fetched `Run.status` or none, and any sequence of up to 200 steps drawn from `realtime.telemetrySample` and `realtime.replayReady` events and `realtime.runState` snapshots (each with a `runId` equal to the active one, another valid run ID or a fresh one, any `RunStatus` or `null` status, or a `null` snapshot) and clock advances of 0 to 15,000 ms, driving `bindLiveFeed` through a stubbed App_Event_Bus with grants from `createRoleGate` gives, after every step, Telemetry_Layer dots equal to an oracle written in the test: the vehicles of the most recent sample for the active `runId` when `PERMISSION_MATRIX` grants `run.viewLive` to the Role, the active `runId` is set, neither the fetched status nor any snapshot seen for that `runId` is terminal, that sample arrived less than 10,000 ms before, and no `replayReady` for that `runId` was received; otherwise no dots. An event whose `runId` differs from the active one leaves the live feed state unchanged. `liveNotice` is `waitingForLiveSamples` exactly when the Role holds `run.viewLive`, the effective status is non-terminal, no `replayReady` was received and the latest sample is absent or stale, and in that case `dataMode` is not `LIVE`.

Target: `bindLiveFeed`, `reduceLiveFeed`, `liveDots`, `effectiveRunStatus`, `derivePlaybackView`. **Validates: Requirements 15.10** (and 7.2, 7.3, 7.5, 13.4, 15.5, 15.6, 15.8)

### Property 21: A looping clock equals modular time and is deterministic

*For any* duration in 60..7,200 s, sample interval in whole ticks, start time, speed in `PLAYBACK_SPEEDS` and sequence of up to 200 calls (`play`, `pause`, `seek`, `setSpeed`, `step(±1)`, `setLoop(true | false)`, `advance` with any finite non-negative number, `setBlocked`), the clock's snapshot after each call equals a reference model written in the test with plain integer arithmetic that applies `time = (time + ⌊wallTicks × q / 4⌋ with carried remainder) mod durationTicks` while Loop is on and playing, and the clamp-and-pause of Requirement 4 while Loop is off. In particular:

- while Loop is on and the clock is playing after an `advance`, time is in `[0, durationTicks)` and `isPlaying` is still true;
- for a fresh playing clock at `t0` with Loop on and any split of one total wall delta into frames, the final `timeTicks` equals `(t0 + ⌊totalWallTicks × q / 4⌋) mod durationTicks` (frame-rate independence with wrap);
- `setLoop` changes no other snapshot field;
- two fresh clocks given the same call sequence return identical snapshots after every call;
- with `durationTicks = 0`, Loop has no effect.

Target: `createSimulationClock`. **Validates: Requirements 18.3, 18.4, 18.5, 18.6, 18.11** (and 4.4)

### Property 22: Icon classes partition vehicle types and the legend lists only what is present

*For any* string matching `^[a-z][a-z0-9_]{0,31}$`, `iconClassFor` returns exactly one member of `ICON_CLASSES`; for every `RENDERED_VEHICLE_TYPES` value it returns the class of the mapping table; no input maps to a class outside `ICON_CLASSES`. *For any* list of visible `vehicleType` values, `legendEntries(countByIconClass(list))` has one entry per Icon_Class with a count above zero in the fixed order `car`, `truck`, `bus`, `generic`, and the counts sum to the list length.

Target: `iconClassFor`, `countByIconClass`, `legendEntries`. **Validates: Requirements 17.1, 17.13, 17.14** (and 17.2, 17.10, 17.12)

### Property 23: The replay frame builder keeps position, heading and class

*For any* list of interpolated `VehicleState` values with finite coordinates, headings in `[0, 360)` and any `vehicleType` from `arbVehicleTypes`, `buildReplayFeatures` returns a list of the same length and order in which each feature is a `Point` with `coordinates` equal to `[lon, lat]` of the state, `properties.headingDeg` equal to the state's heading, `properties.vehicleId` equal to the state's `vehicleId` and `properties.iconClass` equal to `iconClassFor(vehicleType)`. Applied to the Interpolator's output for any track window and time, the result is the same list as applying it to the output of a fresh `seek(t)` (the 2D view depends on time only).

Target: `buildReplayFeatures`. **Validates: Requirements 16.14** (and 16.4, 16.6, 17.5, 17.6)

### Property 24: Switching the view changes only the mode

*For any* `ReplayState` and any sequence of up to 50 requests for `2d` or `3d`, folding `switchViewMode` returns after each step a state whose `mode` equals the last requested mode and whose `timeTicks`, `playIntent`, `speed`, `loop`, `runId`, `scenarioVersionId` and `selectedFeature` equal the input's; requesting the current mode returns an equal state.

Target: `switchViewMode`. **Validates: Requirements 19.12** (and 19.3, 19.6)

## Error Handling

Every user-visible error renders through the shell `ErrorMessage` (Error_Presenter) or a `playback` catalog string, with `t('errors.reference', { correlationId })` where a correlation ID exists. Every error path renders no vehicles and no telemetry dots, and sets the data-mode slot to `NO_RUN`.

| Condition | Detection | User sees | Log category | Clock |
|---|---|---|---|---|
| No WebGL2 | `detectWebGL2()` false at mount | "3D view needs WebGL, which is not available in this browser." + "Open 2D view" | none | not created |
| Role absent or unknown | `useCurrentRole()` null or not in `ROLES` | Error_Presenter `FORBIDDEN` copy | none | not created |
| `GET /runs/{runId}` 404 / 403 / 409 | `ApiResult.ok` false | Error_Presenter copy + reference (9.5) | `PLAYBACK_FORBIDDEN` for 403 | not created |
| 404 during a session (project now `deleting`, run gone) from `/results`, its 8.8 refresh or the roads artifact | `ApiResult` code `NOT_FOUND` | Error_Presenter `NOT_FOUND` copy + reference; cache, URL map and live feed cleared (9.5, PB-15) | none | paused, then dropped |
| No `runId` in the route or `map.view` | `route-run` | "No run loaded" in the Label_Bar slot (7.7, 15.2) | none | not created |
| Non-terminal run, `run.viewLive`, no sample in the last 10 s | `liveNotice` | "Waiting for live samples." + 9.4 text, no `LIVE` (15.8) | none | not created |
| `realtime.runState` reports `FAILED` or `CANCELLED` for the active run | `effectiveRunStatus` | dots removed, then 9.2 or 9.3 copy after one `GET /runs/{runId}` | none | not created |
| Telemetry or `replayReady` for another `runId` | `reduceLiveFeed` | nothing (15.6) | none | not created |
| Run `FAILED` | `run.status` | "Run failed" + `playback.failure.<category>` + reference (9.2) | none | not created |
| Run `CANCELLED` | `run.status` | "Run cancelled" (9.3) | none | not created |
| Run non-terminal | `run.status` | 9.4 text (viewLive) or 13.5 text | none | not created |
| `GET /results` 403 while gate grants `run.replay` | `ApiResult` | Error_Presenter + reference (13.12) | `PLAYBACK_FORBIDDEN` | not created |
| `GET /results` 409 (status changed) | `ApiResult` | Error_Presenter + reference | none | not created |
| Manifest labels incomplete or `runId` mismatch | loader check | "Replay data is invalid." + reference (9.6) | `PLAYBACK_CHUNK_INVALID` | paused |
| Chunk checksum mismatch, missing entry or not gzip | worker | "Replay data failed verification." + reference (8.5) | `PLAYBACK_CHECKSUM_MISMATCH` | paused |
| Chunk contract failure or wrong `runId` | worker `decodeChunk` | "Replay data is invalid." + reference (8.7) | `PLAYBACK_CHUNK_INVALID` | paused |
| Presigned URL 403 (first time for a chunk) | fetch status | nothing; refresh and retry (8.8) | `PLAYBACK_RESULTS_REFRESHED` (info) | blocked while waiting |
| Second 403, network error or other non-2xx | fetch | "Replay data could not be loaded." + reference, with "Try again" | `PLAYBACK_CHUNK_FETCH_FAILED` with `httpStatus` | paused |
| Chunk not yet decoded | `requiredReady` false | "Loading replay data" + chunk index (8.9) | none | blocked |
| Unknown `vehicleType` | decoder count | nothing; Generic_Mesh, "Other vehicle" in summary | `PLAYBACK_UNKNOWN_VEHICLE_TYPE` (warn, once per run, `count`) | unchanged |
| Selected ID not in network | roads lookup | announcement 1.7 | none | unchanged |
| No building layer in style | `findBuildingSpec` null | 2.3 text | none | unchanged |
| Terrain source absent | `terrainSourceId` null | toggle disabled + 14.6 text | none | unchanged |
| Terrain TileJSON or tile failure | map `error` with `sourceId` | toggle off + 14.7 text | `PLAYBACK_TERRAIN_UNAVAILABLE` | unchanged (14.8) |
| Low fps | `decideVisibleCount` | 6.5 text | none | unchanged |
| 2D map slot not available (the `SumoNetworkView` `children` slot missing or the network failed to load) | `ReplayRoute` composition, `SumoNetworkView` `failed` state | The editor's own failure text; Replay 2D draws nothing and the switch stays on 3D | none | session unchanged |
| Vehicle icon missing from the style | `hasImage` false before `update` | nothing; icons are registered again (17.9) | none | unchanged |
| `GeoJSONSource.setData` throws in 2D | `try/catch` in `update` → `onError` | Feature_Boundary fallback (11.4) | `PLAYBACK_RENDER_ERROR` with `runId`, `correlationId` | paused |
| 2D requested for a non-`SUCCEEDED` run | `vm.replayable` false | 2D option disabled with the 16.11 text | none | unchanged |
| WebGL context lost | `webglcontextlost` | 11.3 text + "Reload 3D view" + "Open 2D view" | `PLAYBACK_CONTEXT_LOST` | paused |
| Exception in render or prerender | layer `try/catch` → `onLayerError` → React rethrow | Feature_Boundary fallback (11.4) | `PLAYBACK_RENDER_ERROR` with `runId`, `correlationId` | unmounted |

Rules that apply across the table:

- **No fabricated success.** A failure never shows a cached or partial replay as complete. A chunk that fails verification is never decoded or drawn, even when earlier chunks were fine.
- **No internal details.** Messages come from the catalog only. The worker returns a category, never an error message or stack.
- **Correlation IDs.** API calls send the session `correlationId`. Chunk failures show the manifest `correlationId`, which is the run's ID across API, Step Functions, ECS and S3.
- **Retry.** The API retry policy belongs to the Api_Client (`MAX_RETRIES` 3 with jitter, retryable codes only). The loader adds only the single 8.8 refresh. "Try again" on a fetch failure re-runs `ensure` for the current time.

## Testing Strategy

PBT applies to Playback_Core and to the placement and logging modules, because they are pure functions over large input spaces. UI rendering, WebGL output and map wiring are tested with examples, fakes and browser tests, as `testing.md` requires.

### Property-based tests

- **Library and budget.** `fast-check` with the repo's central configuration (`fc.configureGlobal` in `vitest.setup.ts`, 100 runs, seed reported on failure). No property overrides the budget. Each of Properties 1 to 20 is one test.
- **Naming.** Each test is named `Property N: <title>` and carries a comment `Feature: 3d-playback, Property N: <property text>` and `Validates: Requirements X.Y`.
- **Location.** Properties 1, 3 to 18 run in `packages/playback/src/*.test.ts` under `pnpm --filter @simtj/playback test` (12.3). Properties 21 to 24 run in `packages/playback/src/*.test.ts` under `pnpm --filter @simtj/playback test` (`clock.property-21`, `icon-class.property-22`, `replay-frame.property-23`, `view-switch.property-24`). Property 2 runs in `apps/web/src/features/playback/layers/placement.test.ts`, Property 19 in `logging.test.ts` and Property 20 in `session/live-feed-binding.test.ts` (stubbed App_Event_Bus with `on`, `subscribe` and `get`), under `pnpm --filter @simtj/web test`. The placement test imports `MercatorCoordinate` from `maplibre-gl`. If the v6 ESM build cannot load in the Vitest `jsdom` environment, the test moves to `test:browser`, which is Vitest browser mode in the shell (WS-8).
- **Generators.** `packages/playback/src/testing/arbitraries.ts` builds the track-window, clock-op, chunk-layout and ramp arbitraries. They use the `TrajectoryChunk`, `TelemetrySample` and `BboxWgs84` arbitraries from `@simtj/contracts/testing`, so generated documents are contract-valid. Generators include unknown `vehicleType` strings, headings outside `[0, 360)` before the pre-pass, and fractional sample intervals.
- **Counterexamples.** A shrunk failure is fixed and committed as an example test, never deleted or weakened.

### Example and unit tests (per requirement: happy path, invalid input with its code, fixture boundary)

| Area | Tests |
|---|---|
| Decoder | Zona Río chunk fixture decodes. A chunk with `vehicleType` `"Car"` fails `PLAYBACK_CHUNK_INVALID` with reason `CONTRACT`. A wrong `runId` fails with `RUN_MISMATCH`. |
| Clock | `setSpeed(3)` returns `PLAYBACK_INVALID_SPEED`. `play()` at the end restarts at 0. `step` at 0 stays at 0. |
| Chunk_Loader | With a fake fetch and a fake worker: checksum mismatch stops playback with the 8.5 text and log. 403 then 200 refreshes once. 403 twice fails. A refreshed manifest with different keys becomes invalid. Bytes without gzip magic fail verification. Spies on `localStorage`, `sessionStorage`, `indexedDB`, `caches`, `history.pushState` and `bus.emit` find no URL (8.12). |
| Worker | Runs in Vitest browser mode with a real `DecompressionStream` and `crypto.subtle` against a gzip fixture produced by the Python `chunk_frames`. That makes it the cross-language boundary test of 8.4. |
| Vehicle_Layer | Fake map and stubbed `gl`: one `InstancedMesh` per present key. Draw calls equal the key count. `mesh.count` equals the visible counts. Heights in the matrices equal `placeHeights` within 0.01 m (14.10). `onRemove` releases geometries and materials across two replays. `headingToRotationZ(90) = −π/2`. |
| Mesh specs | Every pair of the 10 specs has distinct `meshSignature` (2.9). Lengths equal `VTYPE_DEFAULTS` and `TRANSIT_BUS_LENGTH_METERS` (2.8). |
| Building_Layer | `findBuildingSpec` over a MapTiler-like style fixture, a style with an existing extrusion layer, and a style without buildings (2.1, 2.3). |
| Telemetry | Sample for the active run draws dots. Sample for another run is ignored. `replayReady` clears dots and shows "Open replay". With a Player role, no layer is mounted and no handler is subscribed. |
| Playback_Route (15.1, 15.2, 15.7) | `?runId=run-…` sets `map.view.runId` and calls `GET /runs/{runId}`. No parameter and no `map.view.runId` shows "No run loaded" with no vehicle or dot layer. A `map.view.runId` fallback is written to the search parameter with `replace`. "Open replay" after `replayReady` calls `GET /runs/{runId}` before any `/results` request. A 404 from `/results` after chunks were decoded clears the cache and draws no vehicles. |
| Role view | One component test per Role (Admin, Scenario Admin, Scenario Runner, 3D Player) for a `SUCCEEDED` run and a `RUNNING` run with telemetry, asserting layers, Label_Bar value, status text and links (13.14). The grep test for role literals (13.2). |
| Shared view | Entry from `map.view`. A clamped zoom is written back. Exit writes the view before unmount. Absent `selectedFeature` announces 1.7. |
| Terrain | Default off. A missing `terrainSourceId` disables the toggle. Toggle on calls `setTerrain({ source: 'simtj-terrain', exaggeration: 1 })`. A source `error` turns it off with text and log. The clock snapshot is unchanged across toggles (14.8). `createElevationSampler` divides by exaggeration: with a fake map returning 200 at exaggeration 2, the sampler returns 100. A 0 with DEM not loaded returns `undefined`. `parseAttributionHtml` drops `javascript:` links. |
| Controls | `keyToAction` table. Announcements once per action and not on ticks (spy on `announce`). Reduced motion opens paused and uses `jumpTo`. `formatSimTime(3,725) = "01:02:05"`. |
| Catalog | `checkCatalogs` on the `playback` namespace reports no `MISSING_KEY` or `BANNED_WORDING` (13.13, 14.22). |
| Fallbacks | No WebGL2 shows 11.2 and "Open 2D view" keeps `map.view`. A simulated `webglcontextlost` pauses and shows 11.3. A layer throw reaches the Feature_Boundary and logs `PLAYBACK_RENDER_ERROR`. |
| Purity and isolation | Lint fixtures: an import of `three` in `packages/playback` fails `pnpm lint` (12.1, after X-04). An import from `features/editor` fails (1.6). An import from `features/realtime` fails the `web-shell-auth` `no-restricted-imports` rule (15.4). A grep test finds no `mqtt`, `aws-iot-device-sdk`, `new WebSocket`, `EventSource` or `createRealtimeController` in `features/playback` (15.4). A grep test finds no SUMO projection code (3.1). |
| Catalog (15.9) | `waitingForLiveSamples` and `noRun` have `en-US` and `es-MX` values. |
| Replay 2D layer (16, 17) | Fake map: `createVehicleLayer2D` adds one source and two layers, `icon-rotate` reads `headingDeg`, `icon-rotation-alignment` is `map`, icon layer `minzoom` equals circle layer `maxzoom`, `update(t)` twice with equal `t` calls `setData` once, a changed `t` calls it again; `dispose` twice-mounted leaves the object lists as before (16.13). `registerVehicleIcons` adds exactly four SDF images and no other. `iconMask` of every pair of the four classes differs (17.4). A `motorcycle` track renders with `generic`, no `motorcycle` image exists (17.2). A grep test finds no `three` import under `layers2d/` and `replay/` (16.2). |
| Repeat (18) | The control is a `button` with `aria-pressed` named "Repeat" in both locales. `L` toggles and announces once; the wrap announces nothing (spy on `announce`). Loop on at 119.9 s of a 120 s run with a 0.25 s frame gives time 0.15 s and still playing. Loop off at the same point pauses at 120 s (4.4 unchanged). Loop-aware `planChunks` prefetches chunk 0 inside the final window. |
| Switch (19) | `ViewModeSwitch` is a labeled group; the app test (X-12) asserts that a switch triggers no `runsResults` call and no `fetch` (spies), that one rAF chain exists after the switch, and that focus stays on the control. |

### Browser and integration tests

- **Alignment (3.5, integration).** Vitest browser mode, Zona Río fixture run (X-08): each vehicle's first-frame position is within 2.0 m of the centerline of the lane in the fixture FCD lane mapping. The distance is computed in metres with the fixture's lane geometry.
- **Terrain surface (14.13, integration).** Browser mode with a local `raster-dem` fixture served through `page.route`, so no paid tiles are needed: every rendered vehicle base height is within 0.5 m of `queryTerrainElevation` at its position (divided by exaggeration, times `TERRAIN_EXAGGERATION`).
- **Accessibility (10.7, 10.11).** A Playwright test of the 3D view with axe-core: zero serious or critical violations, for a `SUCCEEDED` replay and for the WebGL fallback. The same test runs on the Replay 2D controls, legend and disclosure (the map slot is `role="img"`, A-25).
- **Replay 2D fixture test.** In `test:browser` with real MapLibre: the Vehicle_Layer_2D on a blank style replays `fixtures/zona-rio/run-baseline/` (X-08): at the first frame every vehicle feature coordinate equals the decoded frame position, the `REPLAY` label is set and no `LIVE` is possible, and Loop on wraps at the run duration and keeps playing. The composed page with the real `SumoNetworkView` is tested by `web-shell-agent` (X-12) once X-11 merges.
- **E2E boundary.** `tests/e2e` (owned by `integration-owner`) covers the G4 path. This spec supplies the page objects.

### Performance evidence (Requirements 6, 14.19)

The benchmark measures and does not assert. CI runs it in local-fixture mode only to check that the script works. The G4 record in `PERFORMANCE.md` is a real `dev` run on the Benchmark_Machine, with fps p50 and p5 at 100 and 300 vehicles, terrain off and on, heap (or "not available"), first-chunk latency and chunk decode time. Targets stay hypotheses until those numbers are recorded.

### Commands

```bash
pnpm --filter @simtj/playback test     # Playback_Core units + Properties 1, 3–18
pnpm --filter @simtj/web test          # feature units + Properties 2, 19, 20
pnpm --filter @simtj/web test:browser  # worker, alignment, terrain surface, axe
pnpm lint && pnpm typecheck
pnpm --filter @simtj/web bench:playback   # benchmark (X-05), never in watch mode
pnpm --filter @simtj/web bench:playback -- --view 2d   # Replay 2D benchmark (Requirement 20; X-13)
```

## Decisions needing confirmation

| ID | Decision | Choice | Alternative |
|---|---|---|---|
| PB-1 | How the run is selected | `?runId=` on the existing `/projects/:projectId/playback` route (guarded by `run.replay`), else `map.view.runId`. No route change. | A `/playback/:runId` route, which changes the shared route table. |
| PB-2 | A-14 exaggeration | The Elevation_Sampler divides `queryTerrainElevation` by the active exaggeration. That function multiplies (verified on `maplibre-gl-js` main 6.16.0). A `0` reading with DEM not loaded is "no value". Re-verify on the pinned version. | Use the raw value and skip the multiplier in Height_Placement. That contradicts 14.20, where the sampler returns elevation without exaggeration. |
| PB-3 | WebGL 1 | Treated as unavailable (Three.js ≥ r163 and MapLibre v6 need WebGL2). | Keep an old Three.js release for WebGL 1. Rejected: an unmaintained dependency. |
| PB-4 | Chunk time ranges | Learned from decoded chunks with bounded probes until X-01 adds them to the manifest. | Fetch every chunk header at open, which is a full download. |
| PB-5 | Where decoding runs | A module Web Worker with full contract validation. | Main thread. That risks long frames during playback (R-12). |
| PB-6 | Clock time representation | Integer microseconds with an exact quarter-speed remainder. | Float seconds. That makes Properties 3, 5 and 13 approximate. |
| PB-7 | Low-fps fallback | Reduce the vehicle count with a stable hash subset. No lower-detail mesh. | A second mesh level. Little gain for 1 to 3 box meshes. |
| PB-8 | Autoplay and end | Replays open paused for everyone. `play()` at the end restarts from 0. | Autoplay when reduced motion is off. |
| PB-9 | Context restore | "Reload 3D view" remounts the map subtree and keeps chunks and clock. | Rebuild the renderer in place on `webglcontextrestored`. |
| PB-10 | Congestion colors | Precomputed per edge with `colorForValue` into a GeoJSON property. | A MapLibre `interpolate` expression, which would leave the drawn color untested. |
| PB-11 | Telemetry source | Listen to bus events and the `realtime.runState` slot only, emitted by the Realtime_Controller that the shell Realtime_Host starts (A-17, 15.3, 15.4). Show LIVE only when samples arrive. | Playback opens its own MQTT client or starts the controller. Rejected: it duplicates `realtime-mqtt` and breaks 15.4. |
| PB-12 | Label while loading | `REPLAY` from the moment a Replayable_Run is opened, with "Loading replay data" status. | `NO_RUN` until the first chunk decodes. |
| PB-13 | Benchmark fixture | A seeded synthetic fixture generated at run time (not committed) for local runs, and a real `dev` run for G4 evidence. | A committed fixture of about 10 to 30 MB, which `.gitignore` rules discourage. |
| PB-14 | Run from `map.view` without a query parameter | Write it into `?runId=` with a `replace` navigation, so the Realtime_Host, which reads only the route, starts the controller for the run the module shows. A terminal status on `realtime.runState` ends LIVE at once; failure copy still comes from a repeated `GET /runs/{runId}`. | Leave the URL bare. A non-terminal run opened that way would never get LIVE dots. |
| PB-15 | 404 mid-session (project `deleting`) | End the session as not found and drop decoded chunks, so nothing from a project the server hides stays on screen. | Keep showing decoded chunks until the user leaves. Rejected: it shows data of a project that no longer resolves. |
| PB-16 | Where the 2D vehicles are drawn | A map-context overlay `Replay2DLayer` rendered through an additive `children` slot of `SumoNetworkView`, composed by the app. See "Boundary decision". | Props-down `livePoints` (no vehicle type, a React render per frame) or a second map that redraws the network. |
| PB-17 | Loop semantics at the end | Modular time with carried overshoot: `(t + Δ) mod duration`, integer ticks. Reaching `duration` exactly gives 0. | Hard restart at 0 and discard the overshoot. That makes time depend on the frame split near the end and breaks frame-rate independence. |
| PB-18 | Where session state lives across the 2D/3D switch | A Replay_Session above both views, with the clock inside. The bus keeps `map.view` and `selectedFeature`. | Mirror time, speed and loop into a new bus slot: a shared-file change in `web-shell-auth` for no gain. |
| PB-19 | Icon technology | Runtime SDF images from a pure `iconMask` through `addImage`, tinted with `icon-color`. | A committed sprite sheet, an external file to version and review. |
| PB-20 | Low-zoom fallback | Two layers on one source with complementary `minzoom`/`maxzoom` at `ICON_MIN_ZOOM`. | A JS zoom listener toggling visibility, which can lag a frame. |
| PB-21 | Per-frame data path | `source.setData` called from the rAF loop, outside React. Switch to `updateData` diffs only if the measured cost at 5,000 vehicles requires it. | `livePoints` through React state. |
| PB-22 | Who runs the rAF chain | The visible view, through the existing `startPlaybackLoop` with a `{ triggerRepaint }` adapter. | A second loop implementation for 2D. |

## Cross-spec gaps

| ID | Owner | Request | Why |
|---|---|---|---|
| X-01 | `contracts-agent`, then `simulation-agent` | Add `ResultManifest.trajectoryChunks: [{ chunkIndex, startSimTimeSeconds, endSimTimeSeconds }]`, written by `build_result_manifest` from `chunk_frames`. | 8.2 needs time ranges to fetch only the window. Without them seeks need probe fetches (PB-4). |
| X-02 | `contracts-agent`, `simulation-agent` | `EdgeMetrics` contract and SUMO `edgeData` output, presigned in `RunResultsView` (A-01, unchanged). | Resolved 2026-11-11 (A-18): the contract and the presigned `edge-metrics.json` exist. |
| X-03 | `contracts-agent` (record only) | Requirements A-02 assumed `longitude`/`latitude` on telemetry vehicles. The contract has `position: [lon, lat]`. Playback uses the contract. | Wording fix in requirements A-02. Still open: commit d40750b did not change A-02. |
| X-04 | `infra-agent` | Add an `eslint.config.js` block for `packages/playback/**`: `no-restricted-imports` for `maplibre-gl`, `three`, `react`, `react-dom`, and `no-restricted-globals` for `window`, `document`, `navigator`, `performance`, `requestAnimationFrame`, `fetch`, `setTimeout`, `setInterval`, `Date`. | 12.1 requires a lint failure. Root ESLint config is a root manifest. |
| X-05 | `web-shell-agent` | The `playback` catalog keys in `en-US.json` / `es-MX.json`; a `bench:playback` script in `apps/web/package.json`; the playback Playwright config entry. | Shared files, serialized PRs (WS-5). |
| X-06 | `web-shell-agent`, `realtime-agent` | **Resolved (A-17, G3, Requirement 15).** The shell Realtime_Host starts the headless Realtime_Controller on `/playback?runId=` when `run.viewLive` is granted; `realtime-mqtt` Requirement 14 defines the controller and the `realtime.runState` schema. Playback consumes the bus only. | Original issue: the events were emitted only while `/runs/:runId/live` was mounted. |
| X-07 | `simulation-agent` | Confirm chunks are uploaded with `ContentType: application/gzip` and no `ContentEncoding`, and that `RunResultsView` is in the contract registry. | A-03 checksum over stored bytes. Api_Client response parsing. |
| X-08 | `simulation-agent`, `geo-agent` | A committed Zona Río run trajectory fixture (`fixtures/zona-rio/run-baseline/chunk-*.json.gz`, manifest, FCD lane mapping per frame). | 3.5 alignment and 14.13 terrain tests (A-04). |
| X-09 | `realtime-agent` | **Resolved (`realtime-mqtt` 6.3, 13.7).** The "Open replay" link targets `/projects/{projectId}/playback?runId={runId}`. | Keeps the 3D Player path on a `run.replay` route. |
| X-10 | `web-shell-agent` | Confirm `useCurrentRole()` is the Session_Role accessor (A-09) and that `--focus-ring` is the focus token. | 13.1, 10.8. |
| X-11 | `map-editor-agent` | Add an optional `children?: ReactNode` prop to `SumoNetworkView`, rendered inside its `MapProvider` after the network overlay and live layer are installed (when the network is `ready`). Existing callers unchanged; a test proves it. | PB-16, A-19. Without it the 2D page cannot be composed (R-10). |
| X-12 | `web-shell-agent` | `ReplayRoute` in `apps/web/src/app/`: `?view=2d|3d` (default `3d`), `ReplayParts` structural type and registry `import()` of the named exports, `areaId` resolution as in `use-live-run-target`, layout that puts controls, legend, disclosure and `ViewModeSwitch` outside the `role="img"` map, the `playback` catalog keys of "Replay 2D" and an app test for 19.3, 19.4 and 19.8. | PB-16, 19. Shared paths, serialized PR (WS-5). |
| X-13 | `web-shell-agent` | The `--view 2d` flag of `bench:playback` and the Playwright config entry for it. | 20.1. |

## Risks

| ID | Risk | Mitigation |
|---|---|---|
| R-01 | A MapLibre upgrade changes custom layer matrices or `queryTerrainElevation` semantics and misaligns vehicles. | The 3.5 alignment test and the sampler unit test run on every upgrade. PB-2 is re-verified at pinning. |
| R-02 | Zod validation of a 200,000-frame chunk is too slow even in a worker, so first-chunk latency exceeds 3 s. | Measure decode time (A-07). If it exceeds 200 ms, request a lower `MAX_FRAMES_PER_TRAJECTORY_CHUNK`. Do not skip validation. |
| R-03 | Without X-01, a cold seek to the end of a long run probes up to 14 chunks. | Probes enter the cache and are bounded. X-01 removes them. |
| R-04 | **Resolved by A-17.** Without X-06, LIVE never appeared in 3D, so the G4 exit gate "LIVE/REPLAY label" was half-demonstrated. | The Realtime_Host now feeds the playback route. Remaining risk: the Host fails to start (`REALTIME_HOST_START_FAILED`); playback then shows "Waiting for live samples." and never LIVE, which is truthful. |
| R-05 | The `0` "no DEM" heuristic misreads a real 0 m elevation if the service region ever includes sea-level terrain. | Prefer the DEM state API. Zona Río is above sea level. Revisit if the region grows. |
| R-06 | Linear interpolation at 1 s samples cuts corners at junctions (requirements R-03). | Visible only at high zoom. The alignment test uses frame positions, not interpolated ones. |
| R-07 | Building coverage for Zona Río in the MapTiler style is incomplete (A-05). | Check before G4. 2.3 shows the truthful message. |
| R-08 | Visual terrain suggests slope effects (requirements R-07). | Terrain_Note in the view and in the Scene_Summary. |
| R-09 | `GeoJSONSource.setData` at 5,000 vehicles per frame may be the frame-time limit, with a worker serialization cost that grows with the count. | Update only when time changed, circle layer at low zoom, the reduced count of 20.4, and `updateData` diffs if the pinned MapLibre version has them. Decide from the recorded numbers (Requirement 20). |
| R-10 | The 2D page depends on X-11 (editor slot) and X-12 (app composition). Until both merge, only the playback pieces can be built and tested, against a fake map. | Report the end-to-end 2D page as blocked, never simulated. The fake-map and blank-style fixture tests are labeled as such. |
| R-11 | The loop wrap is a jump in simulated time that a viewer may read as a new run. | The chronometer returns to `00:00:00`, the `REPLAY` label and the disclosure stay visible, and nothing announces the wrap. |
| R-12 | Splitting `PlaybackView` into a session plus a view can regress 3D behavior (labels, PB-9 remount, 404 handling). | The extraction is a task of its own with no behavior change, and the existing component, property and browser tests must pass before any 2D code is added. |
