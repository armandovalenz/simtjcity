# Design Document: 3d-playback

## Overview

`3d-playback` replays the stored result of a finished run in 3D. It has two parts:

1. **Playback_Core** (`packages/playback`, `@simtj/playback`). Pure TypeScript with no DOM, WebGL, network or timer. It holds the Chunk_Decoder, the Simulation_Clock, the Interpolator with shortest-arc heading, Height_Placement, the Vehicle_Grouper, the vehicle mesh specs, the chunk planner, the congestion level scale (P1), the role view model and the Scene_Summary model. Every `FOR ALL` criterion of the requirements targets a function in this package, except the Mercator round trip, which targets the placement module of the feature because Requirement 3.2 names `MercatorCoordinate`.
2. **Playback_Module** (`apps/web/src/features/playback`). The React feature. It owns the Vehicle_Layer (a Three.js MapLibre custom layer in the map's WebGL2 context), the Building_Layer, the Telemetry_Layer, the highlight and Congestion_Layer, the Chunk_Loader with its Web Worker, the Terrain_Toggle, the Playback_Controls, the Scene_Summary panel, the WebGL fallback, the role-based view and the benchmark with `PERFORMANCE.md`.

**Post-design amendment (2026-10-31, commit d40750b).** The requirements changed after this design was first written: the Realtime_Host, Realtime_Controller and Playback_Route enter the glossary, the out-of-scope list gives the controller to `realtime-mqtt` and its start and stop to the `web-shell-auth` Realtime_Host, new Requirement 15 adds LIVE telemetry on `/projects/:projectId/playback?runId=` (G3), and new A-17 records that the live route is guarded by `run.replay`. Cross-spec rulings applied in place: playback opens no MQTT connection and reads `realtime.runState` (`RunStateSnapshot = { runId, displayedState, connection } | null`), `realtime.telemetrySample` and `realtime.replayReady` from the App_Event_Bus (G3, `web-shell-auth` G-11); a project with `deleting = true` answers 404 on every project route, which playback treats as not found (geo X-18/X-19). Already in the design and unchanged: the LIVE/REPLAY label on every path (7.7), the open `vehicleType` with `RENDERED_VEHICLE_TYPES` and the Generic_Mesh (A-16), visual-only terrain (D-13) with the v6 exaggeration divided out (PB-2), and `es-MX` values for every key. Gaps X-06 and X-09 and risk R-04 are resolved by these amendments; PB-14 and PB-15 and Property 20 are new.

**Amendment (Replay 2D, Requirements 16 to 20).** The same trajectories can be replayed top-down in 2D with oriented vehicle icons, with no Three.js, over the editor's read-only `SumoNetworkView`. The design adds a Replay_Session (one Chunk_Loader and one Simulation_Clock above both views), a Vehicle_Layer_2D, an Icon_Class model, a Repeat (loop) mode in the clock and a 2D/3D switch. See "Replay 2D mode" below for the boundary decision (PB-16), the interface and the owners. Clock and chunk-planner changes are additive; Properties 12 and 14 are amended and Properties 21 to 24 are new.

The design changes no shared file. Every shared shape is imported from `@simtj/contracts`. The shell pieces (Map_Provider, App_Event_Bus, Api_Client, Client_Logger, `announce`, Label_Bar slot, Message_Catalog, Error_Presenter, `useCurrentRole`) are imported from `apps/web/src/shared`. Requests to other owners are listed in "Cross-spec gaps".

### Research findings that shape the design

| Finding | Source | Design consequence |
|---|---|---|
| `map.queryTerrainElevation(lngLat)` returns `null` when terrain is off. Otherwise it returns the elevation **already multiplied by the terrain exaggeration**. The docs say so, and the source calls `terrain.getElevationForLngLat`, whose `getElevation` returns `getDEMElevation(...) * this.exaggeration`. It returns `0` where no DEM data has loaded, and the internal `getElevationAndDEMStateForLngLat` distinguishes that `0` from 0 m. | [MapLibre `Map` API](https://maplibre.org/maplibre-gl-js/docs/API/classes/Map/), `src/ui/map.ts` and `src/render/terrain.ts` on `maplibre-gl-js` `main` (package version 6.16.0, read 2026-10-31) | Resolves A-14. The Elevation_Sampler divides the query result by the active exaggeration, so Height_Placement applies `TERRAIN_EXAGGERATION` exactly once. A `0` reading with DEM not loaded is "no value" (14.12). The check is repeated against the version pinned at implementation (PB-2). |
| The v6 custom layer `render` signature is `render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput)`, with `options.defaultProjectionData.mainMatrix` (Mercator units; `options.modelViewProjectionMatrix` takes world pixels on v6 and draws nothing here). `renderingMode: '3d'` shares the depth buffer. | `src/style/style_layer/custom_style_layer.ts` on `main` | The Vehicle_Layer uses the two-argument form. The skill's one-argument example is corrected here. |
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
    ├── congestion-ramp.ts       DEFAULT_CONGESTION_RAMP, levelForValue, colorForValue, opacityForValue, relativeLuminance (P1)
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
├── replay/                      replay-session.ts, ReplaySessionProvider.tsx, use-replay-session.ts (Requirements 16, 19), use-open-replay-autoplay.ts (PB-8)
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
- **Gap guard (4.14).** `decodeChunk` sets `DecodedTrack.maxGapSeconds = GAP_FACTOR × sampleIntervalSeconds` (`GAP_FACTOR` = 1.5); `buildTrackWindow` keeps the largest value across the chunks a track spans. When `times[i+1] − times[i] > maxGapSeconds`, `evaluate` returns false for `t` strictly inside the gap (the frames at `times[i]` and `times[i+1]` still render exactly). Both `interpolateAt` and `createInterpolator` go through `evaluate`, so they agree. The field is optional: a hand-built track without it is never guarded. The distance and road checks are the opt-in Road_Guard below (Requirement 30).
- `createInterpolator` caches the last bracket index per track and walks forward or back from it, which is O(1) per vehicle during normal playback. Property 3 checks it against `interpolateAt`, so the cache cannot change results.
- **Required chunks.** If `t` lies after the last frame of the chunk that contains `t` but before that chunk's `endSimTimeSeconds`, the next chunk is required too. Without it, a vehicle that continues into the next chunk would vanish. `planChunks` marks both as required (below).

### Road_Guard (`road-guard.ts`, `track-window.ts`, `interpolator.ts`, Requirement 30)
```ts
export function createRoadIndex(i: { edges: RoadGuardEdge[]; junctions: RoadGuardJunction[] }): RoadIndex; // throws RangeError past the bounds
export interface RoadIndex { onRoad(lng: number, lat: number): boolean; toLocal(lng: number, lat: number, out: Float64Array): void }
export function computeTrackGuard(track: DecodedTrack, index: RoadIndex): { pointOk: Uint8Array; segmentOk: Uint8Array };
export function buildTrackWindow(chunks, options?: { roadIndex?: RoadIndex }): TrackWindow;   // adds `guards` when an index is given
export function interpolateAtDetailed(w, t): { vehicles: VehicleState[]; hiddenByRoadGuard: number };
export interface Interpolator { sample(t, out): number; hiddenByRoadGuard(): number }
```
- **Reference geometry** is the `roads.geojson` of the run's network revision (read by `session/roads.ts`), never the basemap tiles. It carries, per edge, `laneCount`, `speedMps`, `allowsVehicles`, `allowsBus`, `fromJunctionId`, `toJunctionId` and a LineString; per junction a Point and `signalized`. It carries no lane width and no junction polygon. Edges with `allowsVehicles = false` and `allowsBus = false` (1,563 of 3,027 in the Zona Río fixture) are excluded.
- **Index.** Uniform grid of 32 m cells over local metres (east and north of the bounding-box centre, WGS84 series for metres per degree). Each edge segment and each junction area is a capsule (a degenerate one for a junction) inserted into every cell its bounding box touches, inflated by its tolerance. Bounds: 200,000 segments, 4,000,000 cell entries; past either, `createRoadIndex` throws `RangeError` and the view treats it as a failed guard.
- **Tolerance.** `laneCount × 3.2 / 2 + 1.5` m per edge (3.2 m is SUMO's default lane width; 1.5 m absorbs lane-shape offset and rounding). A junction area has radius `max distance from the junction point to an incident drivable edge end + 1.5 m`, clamped to [6, 40] m, because the artifact's edges stop short of the junction point (Zona Río: median 5.0 m, p95 12.3 m, maximum 45.7 m). A junction no drivable edge meets is not indexed.
- **Per-track flags**, computed in `buildTrackWindow` when an index is given (cost is paid per window, not per frame): `pointOk[i]`; `segmentOk[i] = 0` when an endpoint is off-road, the implied speed exceeds `MAX_PLAUSIBLE_SPEED_MPS` (40 m/s, 1.44 times the fastest edge limit of the fixture, 27.78 m/s), or any of up to 31 interior probes (odd count, so the midpoint is included, at most 5 m apart) is off-road. A segment over the time-gap threshold is left to the gap rule and flagged 1, so the hidden count never includes a legitimate absence.
- **Interpolator.** `evaluate` returns inactive, drawn or guard-hidden. Order: frame time (hidden if `pointOk[i] = 0`), after last frame, time gap, `segmentOk[i] = 0`. Only the stretch is hidden: the next valid frame draws again. The trade-off against hiding the rest of the trip: a vehicle that reappears can look like a teleport, but hiding the rest would also remove vehicles that drove legally after a bad sample, and a hidden stretch is never a wrong drawing. Hiding the stretch is chosen and the hidden count discloses it.
- **Guarantee and its limit.** Positions at frame times are exactly the frame (on-road). Between frames, a drawn point lies on a chord whose probes are at most 5 m apart and all on-road, so it is within 2.5 m of an on-road probe. A chord can still cut a corner by up to that distance; this is a bound, not an exactness claim.
- **Opt-in.** Without an index `guards` is absent and every result equals the unguarded interpolator (Property 56).
- **Feature wiring.** `useRoads` fetches the roads for every replay, and a roads failure is then required, so it ends the replay. `PlaybackView3D` builds the index once per roads document (`session/road-guard-index.ts`) and passes it to `SceneLayers`, which gives the Vehicle_Layer and the Camera_Controller a guarded window only when the index exists (`ChunkLoader.window(roadIndex)` keeps one cached window per index, so the unguarded readers such as the Replay 2D layer, the vehicle data status and the scene's bus check do not rebuild the guarded one). The Replay 2D layer (Requirement 16) is not guarded yet. No index means no window, so no vehicle is drawn, with `playback.roadGuardLoading` shown. A failed fetch or index build reuses the replay-data failure path. `FrameStats.hiddenByRoadGuard` feeds `SceneSummaryModel.hiddenByRoadGuard`.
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

`groupVehicles` returns groups only for keys with at least one member. `lengthMeters` is read from `VTYPE_DEFAULTS[key].length` for Vehicle_Classes, and from `TRANSIT_BUS_LENGTH_METERS` for `bus` (2.8). The body parts scale along the length. Widths and heights are fixed here (A-16). Every mesh has its origin at the front bumper, nose along +y, and sits on z = 0. SUMO's fcd-output x/y is the front-bumper reference point, so `part()` shifts each `offsetForward` by −`lengthMeters`/2 and the parts lie within y ∈ [−length, 0] (3.7).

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

### Congestion levels (`congestion-ramp.ts`, Requirements 5 and 28, P1; A-01 resolved by A-18)
```ts
export interface CongestionLevel { id: string; from: number; color: `#${string}`; opacity: number }   // from strictly increasing, ≥ 2 levels
export interface ColorRamp { metric: string; levels: readonly CongestionLevel[]; noDataColor: '#9E9E9E'; noDataOpacity: number }
export const DEFAULT_CONGESTION_RAMP: ColorRamp;   // occupancyPercent: free 0 #84D89E, moderate 2 #E8B84A, heavy 10 #EE8F45, congested 25 #D94A4F; opacity 0.55 / 0.62 / 0.68 / 0.70; no data #9E9E9E at 0.25 (A-18)
export function levelForValue(r: ColorRamp, value: number | undefined): number | undefined;   // last level with from ≤ value, 0 below the first, undefined for missing or non-finite
export function colorForValue(r: ColorRamp, value: number | undefined): `#${string}`;
export function opacityForValue(r: ColorRamp, value: number | undefined): number;
export function relativeLuminance(hex: string): number;   // WCAG, for the lightness-order check
```
- The type keeps the name `ColorRamp` and the constant `DEFAULT_CONGESTION_RAMP` so that consumers and the spec IDs stay stable, but the scale is discrete: `rampPosition` and the per-channel interpolation are gone. `colorForValue` and `opacityForValue` return the color and opacity of `levelForValue`, or `noDataColor` and `noDataOpacity` for `undefined` or a non-finite value (5.4). A breakpoint value belongs to the level that starts there (5.7, 28.1).
- Four levels on the same metric, `occupancyPercent`, a whole-run mean per edge (A-18). Free-flowing is green, Moderate yellow, Heavy orange and Congested red, in muted navigation-app tones. WCAG relative luminance falls strictly with the level (0.565, 0.519, 0.383, 0.202), so the order reads under red/green deficiencies, and the legend names every level and its range in text; color is never the only carrier (28.3). The breakpoints (2, 10, 25 %) are hypotheses (A-18): with whole-run averages, 628 of the 645 measured edges are Free-flowing, so a mostly green map is the expected result.
- **Paint (28.2).** `line-width` is `['interpolate', ['linear'], ['zoom'], 13, 1.5, 18, 4]`, `line-color` is `['get', 'color']`, `line-opacity` is `['get', 'opacity']` (0.55 to 0.7 per level, 0.25 for No data), `line-blur` is 0.4, `line-cap` and `line-join` are `round`. No casing, no glow, no animation, no per-frame work.
- **Layer order (28.4).** Bottom to top: base map, scene lane and junction surfaces, **congestion**, scene markings (solid, dashed), arrows, signal heads, highlight, buildings, pedestrians, vehicles, telemetry, base-map symbols. `chooseCongestionAnchor` inserts the overlay before the first of `scene-marking-solid`, `scene-marking-dashed`, `scene-arrows` and the playback layers that exists. `mountScene` calls `moveLayer(congestion, scene-marking-solid)` after it adds layers below an already mounted overlay (the scene anchors below the lowest playback layer, which is the overlay).
- **Controls (28.6, 28.7).** `CongestionSwitch` is a `Button` with `role="switch"`, `aria-checked`, `aria-labelledby` the "Congestion overlay" label and a visible On or Off pill; it is disabled, Off and `aria-checked="false"` without per-edge metrics. `CongestionLegend` lists one row per level (line swatch in the level color and opacity, name, range), No data, the whole-run note and the disclaimer. Strings are `ui.congestion.*` in `ui/overlay-catalog.ts`. No second legend chip is added: the existing `StatusChips` badge "Congestion layer on" already shows on the map.
- The Congestion_Layer computes one color and one opacity per edge with `colorForValue` and `opacityForValue` and writes them into `color` and `opacity` properties of the roads GeoJSON. The paint uses `['get', 'color']`, so the tested function is the function that draws, and no other input reaches the color (5.6).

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
- **Render.** `render(gl, { defaultProjectionData })` sets `camera.projectionMatrix = defaultProjectionData.mainMatrix × originMatrix` (Vehicle_Layer and Pedestrian_Layer), calls `renderer.resetState()` and then `renderer.render(scene, camera)`, all inside `try/catch` that forwards to `onError` (11.4).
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
- `prefers-reduced-motion: reduce` (read through `matchMedia` at mount) opens paused and uses `jumpTo` instead of `easeTo` (10.5). Without it, a replay reached by page load or by a link also opens paused, so the user starts playback. The one exception is "Open replay" in the playback view (7.5, 15.7): it starts playback automatically from 0 at the current speed once the chunk for the current time is decoded and the vehicle models have loaded, because the Loading_Overlay holds the clock until then (26.1). There is no autoplay when the run, results or chunk load fails (the failure shows as before, and a later "Try again" opens paused), and none when the system `prefers-reduced-motion` setting is on (10.5, `motion.system` from `camera/use-reduced-motion.ts`). Autoplay fires once per "Open replay", so a pause stays paused. `replay/use-open-replay-autoplay.ts` implements it; the clock itself never autoplays (PB-8, amended 2026-12-02).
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
- Road guard: `roadGuardLoading`, `sceneSummary.hiddenByRoadGuard`, `sceneSummary.hiddenNote` (30.10, 30.11).
- Scene: `noBuildings`, `selectionNotInNetwork`, `showingReduced`, `sceneSummary.*`, `vehicleType.{passenger,taxi,motorcycle,delivery,truck,trailer,coach,bus,bicycle,generic}` (10.10 values).
- Controls: `play`, `pause`, `stepBack`, `stepForward`, `simTime`, `speed`, `speedValue`, `announce.playing`, `announce.paused`, `announce.speed`.
- Terrain: `terrain` ("Terrain" / "Relieve"), `terrainOn`, `terrainOff`, `terrainUnavailable`, `terrainFailed`, `terrainNote` (14.15 values).
- Congestion: `congestion.disclaimer`, `congestion.noData`, `congestion.unavailable`.
- Fallback and navigation: `webglUnavailable`, `contextLost`, `reload3d`, `open2d`, `openReplay`, `runSimulation`, `editIn2d`.
- Replay 2D (Requirements 16 to 19): `repeat` ("Repeat" / "Repetir"), `repeatOn` ("Repeat on" / "Repetición activada"), `repeatOff` ("Repeat off" / "Repetición desactivada"), `viewMode` ("View mode" / "Modo de vista"), `view2d` ("2D"), `view3d` ("3D"), `viewAnnounce2d` ("2D view" / "Vista 2D"), `viewAnnounce3d` ("3D view" / "Vista 3D"), `replay2dUnavailable` ("2D replay is available after the run succeeds." / "La repetición en 2D está disponible cuando la corrida termina correctamente."), `replay2dDisclosure` ("Simulated vehicles over synthetic demand, not observed traffic." / "Vehículos simulados con demanda sintética, no tráfico observado."), `legend.title` ("Vehicles on the map" / "Vehículos en el mapa"), `legend.car`, `legend.truck`, `legend.bus`, `legend.generic` (17.11 values), `legend.count` ("{count} vehicles" / "{count} vehículos").

The shell's `checkCatalogs` (kinds `MISSING_KEY`, `BANNED_WORDING`) fails a missing locale value and a Banned_Wording_List phrase. A playback unit test runs it on the `playback` namespace (13.13, 14.22, 15.9).

## Camera, focus and ambient pedestrians (Requirements 21 to 23)

**Amendment (2026-11).** Three requirements extend the shipped playback with a controllable camera, a data-grounded opt-in "Show busiest area" button, and decorative pedestrians. The design adds no wire shape and changes no shared file. Two optional contract requests (X-15, X-16) and one optional geospatial request (X-17) would improve it; none blocks it.

```mermaid
flowchart LR
  subgraph core["packages/playback (pure)"]
    rig["camera-rig: stepFollow, applyCameraOp, clampView"]
    mode["camera-mode: reduceCameraMode"]
    focus["focus-targets: rankFocusTargets, interpolateSpeeds, nearestByScreen"]
    ped["pedestrians: pedestrianSeed, planPedestrians, pedestrianStateAt"]
    pfb["pedestrian-fallback: decidePedestrians"]
    ss["scene-summary (+ camera, ambient fields)"]
  end
  subgraph feature["apps/web/src/features/playback"]
    cc["Camera_Controller"]
    km["camera-keymap"]
    cp["Camera_Panel + Key_Help + Reduce motion"]
    fp["Focus_Panel"]
    pl["Pedestrian_Layer (custom layer, own renderer)"]
    pt["Pedestrian_Toggle + Pedestrian_Label"]
    loop["Playback_Loop"]
  end
  clock["Simulation_Clock (read only)"]
  itp["Interpolator"]
  map["MapLibre camera (Map_Provider)"]
  bus["App_Event_Bus map.view"]
  km --> cc
  cp --> cc
  fp --> cc
  loop -->|"dt (capped wall), after clock.advance"| cc
  cc --> rig & mode
  cc -->|"jumpTo, easeTo, panBy"| map
  cc -->|"moveend, unmount"| bus
  clock -->|"snapshot t"| cc & pl
  itp --> cc
  fp --> focus
  pl --> ped
  loop --> pfb --> pt
  pt --> pl
  ss --> ped
```

The Camera_Controller never calls the clock, never writes vehicle matrices, and never moves the Three.js camera. The Pedestrian_Layer never reads the Interpolator, the track window or any traffic data.

### Camera_Rig (`packages/playback/src/camera-rig.ts`, Requirements 21.2, 21.3, 22.3 to 22.11, 22.23)

```ts
export interface RigView { center: LngLat; zoom: number; bearing: number; pitch: number }   // = CameraView
export interface RigLimits { minZoom: number; maxZoom: number; pitchMin: number; pitchMax: number; bounds: BboxWgs84 }
export type CameraOp =
  | { kind: 'pan'; dxViewport: number; dyViewport: number }      // fractions of the viewport, screen-relative (+x right, +y down)
  | { kind: 'rotate'; degrees: number } | { kind: 'tilt'; degrees: number }
  | { kind: 'zoom'; delta: number } | { kind: 'reset' };
export function clampView(v: RigView, l: RigLimits): RigView;            // pitch, zoom, center inside bounds; bearing wrapped to (-180, 180]
export function applyCameraOp(v: RigView, op: CameraOp, l: RigLimits, viewportPx: { w: number; h: number }): RigView;

export interface FollowParams { rateAt1x: number; rateAt16x: number; deadzoneMeters: number; lookAheadMaxMeters: number;
  lookAheadFullSpeedMps: number; snapDistanceMeters: number; stoppedSpeedMps: number; maxDtSeconds: number;
  maxRotationDegPerSecond: number; maxVerticalSpeedMps: number; maxVerticalAccelMps2: number }
export interface FollowTargetState { position: LngLat; headingDeg: number; speedMps: number; groundHeightM: number }
export interface FollowState { focus: LngLat | null; camera: LngLat | null;     // null before the first step
  bearing: number | null; verticalOffsetM: number; verticalSpeedMps: number }
export interface FollowStep { state: FollowState; center: LngLat; bearing: number; verticalOffsetM: number; cut: boolean }
export function followRateForSpeed(speedMultiplier: number, p: Pick<FollowParams, 'rateAt1x' | 'rateAt16x'>): number;
export function stepFollow(s: FollowState, t: FollowTargetState, wallDtSeconds: number, speedMultiplier: number,
  p: FollowParams, l: RigLimits, reducedMotion: boolean): FollowStep;
```

- **Frame of reference.** Distances use a local east-north plane at the camera center (`metersPerDegreeLat`, `metersPerDegreeLon = … × cos(lat)`). The area is capped at 4 km², so the error against geodesic distance is far below the 8 m deadzone.
- **Time base (21.18, 22.4, PB-29).** `wallDtSeconds` is the real frame delta, clamped inside `stepFollow` to `[0, maxDtSeconds]`. The clock's scaled delta never reaches the rig. `followRateForSpeed(s)` is `rateAt1x + (rateAt16x − rateAt1x) × clamp(log2(s) / 4, 0, 1)`, so the camera is gentle at 1x and tighter at 16x, and non-decreasing in `s`. Speeds below 1 use the 1x rate.
- **Orientation (22.7).** The returned `bearing` eases toward `headingDeg` by the shortest arc with `α` of the same exponential, then is limited to `maxRotationDegPerSecond × dt` per step, so a junction turn is followed gradually. The first step of a follow sets bearing to the heading (behind the vehicle) as a cut. No roll exists in the type (a `RigView` has no roll). `verticalOffsetM` follows `groundHeightM` with speed and acceleration caps (semi-implicit step: clamp the acceleration, then the speed, then integrate), so a terrain step does not jerk the camera. With `reducedMotion` the bearing is returned unchanged and the vertical offset is set directly.
- **Smoothing (22.4).** `stepFollow` works in two stages. Stage 1 is the Deadzone: `focus` moves only by the overflow of the target offset beyond `deadzoneMeters` on each axis, immediately and idempotently. Stage 2 eases the camera toward `goal = focus + lookAhead` with `α = 1 − exp(−rate × dt)` with `rate = followRateForSpeed(speed)` and `dt` the capped wall delta. The look-ahead is part of the goal, scaled by `min(1, speedMps / lookAheadFullSpeedMps)` and zero below `stoppedSpeedMps`, and it is applied along the frame `headingDeg`, never along consecutive positions (3.3). Because the stage-2 ease is a single exponential on a goal that is constant for a constant target, splitting `dt` into any parts gives the same camera (Property 25). Stage 1 then adds nothing after its first call. Chaining a separate eased look-ahead would break that equality, so it is not done.
- **Clamps.** The goal and the result are clamped by `clampView` rules to `bounds`. `stepFollow` returns a center, a bearing and a vertical offset, never a pitch or zoom (22.7). The follow pitch (`FOLLOW_PITCH_DEGREES`, 55, inside 45 to 60) is applied once by the controller when follow starts, then belongs to the user.
- **Cut (22.9).** If the distance from the camera to the goal exceeds `snapDistanceMeters`, the camera is set to the goal and `cut` is `true`; the controller then uses `jumpTo`. The first step (null state) is also a cut. A seek or scrub is a cut at any distance: the controller calls `resetFollow()` on `onSeek()` so that the next step sees a null state. A one-frame step is a cut only past the snap distance.
- **Reduced motion (22.11).** With `reducedMotion`, no easing and no look-ahead: the camera stays where it is while the target is within the Deadzone around it, and otherwise is set to the target with `cut: true`. The once-per-second limit uses wall time, so the controller owns it, with an injected `nowMs`.
- **Keyboard and button steps (21.4).** `applyCameraOp` converts a pan fraction to metres with `metersPerPixel = 156543.03392 × cos(lat) / 2^zoom` and the viewport size, rotates the offset by the bearing so that the pan is screen-relative, then clamps. `reset` returns bearing 0 and pitch `ENTRY_PITCH_DEGREES` at the current center and zoom.

### Camera_Mode reducer (`camera-mode.ts`, Requirements 21.13, 22.1, 22.8, 22.10, 22.12)

```ts
export type CameraModeState =
  | { mode: 'free'; resumeVehicleId: string | null }       // set only when a manual drag or pan ended follow
  | { mode: 'follow'; vehicleId: string } | { mode: 'focus'; targetId: string };
export type CameraModeEvent =
  | { type: 'followStart'; vehicleId: string } | { type: 'followStop' } | { type: 'targetLost' }
  | { type: 'userDrag' }                                    // pointer orbit or pointer/keyboard pan
  | { type: 'userPan' } | { type: 'focusActivated'; targetId: string } | { type: 'userMoved' } | { type: 'reset' }
  | { type: 'resumeFollow' } | { type: 'seekRemovedTarget' };
export function reduceCameraMode(s: CameraModeState, e: CameraModeEvent): CameraModeState;
```

`followStart`, `resumeFollow` and `focusActivated` come only from user actions. `userDrag` and `userPan` end `follow` and keep the vehicle ID in `resumeVehicleId`, which drives the visible "Resume follow" button (21.22, 22.8). Zoom, keyboard rotate and keyboard tilt keep `follow`. `followStop` (button or Escape), `targetLost` and `seekRemovedTarget` end `follow` with `resumeVehicleId: null`, and `focusActivated` ends it too. `resumeFollow` is accepted only when `resumeVehicleId` is set. The initial state is `{ mode: 'free', resumeVehicleId: null }` and is never restored from storage or Shared_View_State (21.13).

### Focus_Ranker (`focus-targets.ts`, Requirements 22.1, 22.2, 22.13 to 22.16, 22.24)

```ts
export type FocusKind = 'busiestEdge' | 'slowestEdge' | 'stoppedCluster';
export interface RoadEdge { id: string; name: string | null; coords: readonly LngLat[] }
export interface FocusTarget {
  kind: FocusKind; id: string;                       // edgeId, or `cluster:<smallest vehicleId>`
  value: number; unit: 'percent' | 'metersPerSecond' | 'vehicles';
  extent: BboxWgs84; center: LngLat;
  edgeId: string | null; edgeName: string | null; edgeRelation: 'is' | 'near' | 'none';
  vehicleIds: readonly string[];                     // empty for edge targets
  scope: 'wholeRun' | 'atSimulationTime';
}
export interface FocusRanking { busiestEdge: FocusTarget[]; slowestEdge: FocusTarget[]; stoppedCluster: FocusTarget[] }
export function interpolateSpeeds(w: TrackWindow, t: number): Map<string, number>;   // linear speedMps, same bracketing as interpolateAt
export function rankFocusTargets(i: { edgeMetrics: readonly EdgeMetricRow[] | null; roads: readonly RoadEdge[];
  vehicles: readonly VehicleState[]; speeds: ReadonlyMap<string, number>; params: FocusParams }): FocusRanking;
export function nearestByScreen(points: readonly { id: string; x: number; y: number }[],
  click: { x: number; y: number }, radiusPx: number): string | null;
```

- **Inputs only (22.13).** `EdgeMetricRow` is the `EdgeMetrics` row the Congestion_Layer already validates (A-18). `vehicles` and `speeds` come from the Interpolator at the clock time. `interpolateSpeeds` is a new function beside `interpolateAt`, so `VehicleState` and Properties 3 to 6 stay as they are.
- **Edge targets (22.14).** Whole-run averages only (A-35). Rows without a value, or whose `edgeId` is absent from `roads`, are skipped. Sort keys: busiest by `occupancyPercent` descending, slowest by `meanSpeedMps` ascending, then `edgeId` ascending. Each list is cut to `FOCUS_LIST_SIZE`.
- **Stopped clusters (22.15, 22.16).** Vehicles with `speed < stoppedSpeedMps` are placed in a hash grid of cell size `STOPPED_CLUSTER_RADIUS_METERS` and joined by single linkage within that radius, processed in ascending `vehicleId` order so that the result does not depend on input order. Clusters smaller than `STOPPED_CLUSTER_MIN_VEHICLES` are dropped. `extent` is the member bounding box padded by `FOCUS_PADDING_METERS` (15). The nearest road edge within `CLUSTER_EDGE_SNAP_METERS` of the cluster center, by point-to-polyline distance in the local plane, gives `edgeId`, `edgeName` and `edgeRelation: 'near'`; otherwise `'none'`. Single linkage can chain a long queue into one cluster, which is what a queue is.
- **Edge extent.** The bounding box of the edge coordinates, grown to at least `FOCUS_MIN_EXTENT_METERS` (60) on each axis so a short edge does not cause an extreme zoom.
- **Pick (22.2).** `nearestByScreen` returns the nearest point inside the radius, ties by ascending `id`. The Camera_Controller builds the points by `map.project` for visible vehicles at click time only.
- **"Show busiest area" (22.17 to 22.22).** `pickBusiestArea(ranking): FocusTarget | null` returns the first `stoppedCluster`, else the first `slowestEdge`, else the first `busiestEdge`, else `null`. `reasonKey(target)` returns `focus.reason.cluster`, `focus.reason.slowest` or `focus.reason.busiest` ("Most stopped vehicles at this simulation time, simulated", "Slowest average speed, simulated", "Highest occupancy, simulated"). The ranker still produces the three ordered lists (Property 27); the panel shows only the button, the reason line after activation and the provenance, not the lists. The button is disabled with the 22.21 text when `pickBusiestArea` is `null`.

### Camera_Controller (`features/playback/camera/`, Requirements 21.1 to 21.15, 22)

```ts
export interface CameraControllerDeps {
  map: CameraMapPort;                              // jumpTo, easeTo, panBy, getCenter/Zoom/Bearing/Pitch, project, cameraForBounds, setMinPitch/MaxPitch, on('moveend'|'click')
  clock: { snapshot(): ClockSnapshot };            // read only; the controller has no other clock method in its type
  interpolator: { sample(t: number, out: VehicleState[]): number };
  limits: () => RigLimits;
  reducedMotion: () => boolean;
  nowMs: () => number;
  writeView: (v: CameraView) => void;             // Shared_View_State write (extends 1.5)
  announce: (key: MessageKey, values?: Record<string, string | number>) => void;
  setSelectedFeature: (f: { kind: 'edge'; id: string } | null) => void;
}
export interface CameraController {
  perform(op: CameraOp): void;                     // keys, buttons
  applyPreset(p: 'overview' | 'streetLevel' | 'topDown'): void;   // 21.20; 'follow' is startFollowNearest()
  centerOn(point: LngLat): void;                   // double-click (21.17), ease or cut, clamped, ends follow
  startFollowNearest(): void; startFollow(vehicleId: string): void; stopFollow(): void; resumeFollow(): void;
  showBusiestArea(): void;                         // 22.17 to 22.22; picks via pickBusiestArea, glide FOCUS_GLIDE_DURATION_MS
  onSeek(): void;                                  // from the playback controls on seek or scrub; resets follow smoothing, cut (22.9)
  onFrame(wallDtSeconds: number, speedMultiplier: number): void;  // from Playback_Loop after clock.advance (late update)
  state(): CameraModeState;
  dispose(): void;
}
```

- **Late update and time base (PB-29).** The Playback_Loop calls `onFrame(wallDt, speed)` after `clock.advance` and before `map.triggerRepaint()`. `wallDt` is the raw wall delta clamped to `CAMERA_MAX_DT_SECONDS`, not the `frameDeltaTicks` value the clock gets and not the scaled simulation delta; `speed` is the clock snapshot multiplier. A paused clock still lets the camera converge, and all pointer, key, preset and follow operations stay live while paused (21.19). The controller never calls `play`, `pause` or `seek`. The seek control calls `camera.onSeek()` itself, so the controller still reads the clock through `snapshot()` only (21.15).
- **Pointer mapping (21.17, R-23).** At mount the controller turns off MapLibre's `dragPan` and `dragRotate` handlers and `doubleClickZoom`, and installs one pointer handler on the map canvas: primary drag changes bearing (horizontal) and pitch (vertical, clamped), right-button or Shift-drag calls `panBy`, scroll and pinch keep MapLibre's `scrollZoom`. Any drag that started in `follow` dispatches `userDrag`. A double-click calls `centerOn` with the clicked ground point (`map.unproject`). All of them go through the single `apply` path, so Reduced_Motion rules hold. The handler removes its listeners and re-enables the MapLibre handlers on `dispose`. If trackpad or touch gestures conflict in the browser test, the keyboard and buttons remain the supported path and the mapping is revisited with OQ-4.
- **Presets (21.20).** `overview` frames Study_Area_Bounds with `cameraForBounds` at bearing 0 and pitch `PRESET_OVERVIEW_PITCH_DEGREES`; `streetLevel` sets pitch `PRESET_STREET_PITCH_DEGREES` and zoom `PRESET_STREET_ZOOM` at the current center; `topDown` sets pitch 0 and bearing 0. Each calls `clampView`, ends `follow`, ease or cut via `apply`, and announces once.
- **Resume follow (21.22).** `resumeFollow()` runs only when `state().resumeVehicleId` is set and the Interpolator still has the vehicle at the clock time; it re-enters `follow` with the 22.7 start view (behind and above, ease or cut). Otherwise it dispatches `seekRemovedTarget` and announces the 22.10 text. The Camera_Panel shows the button exactly when `mode === 'free'` and `resumeVehicleId !== null`.
- **Show busiest area (22.18).** `showBusiestArea()` calls `pickBusiestArea`, frames `target.extent` with `cameraForBounds`, keeps bearing and pitch, and uses `easeTo` with `FOCUS_GLIDE_DURATION_MS` or `jumpTo` when reduced, dispatches `focusActivated`, sets `selectedFeature` for edge targets only (22.19), and stores the reason key for the Focus_Panel. It is invoked only by the button or G, never by a data change.
- **Reduced motion (21.9).** One private `apply(view, { animated })` is the only function that touches the map camera. With `reducedMotion()` true it calls `jumpTo` (or `panBy(…, { animate: false })`) and never `easeTo` or `flyTo`. A unit test replaces the map port with a spy and drives every public method with reduced motion on and asserts that `easeTo` and `flyTo` are never called. MapLibre's own `essential: false` default would also skip eases for a user who prefers reduced motion; the explicit rule covers the in-module toggle as well.
- **Reduced motion source (21.10, 21.11).** `use-reduced-motion.ts` subscribes to `matchMedia('(prefers-reduced-motion: reduce)')` `change` events, and combines it with the session toggle: `effective = system || userToggle`. This replaces the one-time read of `prefersReducedMotion(matchMedia)` in `SceneLayers.tsx`; `deps.matchMedia` gets `addEventListener` and `removeEventListener` in its type.
- **Pointer limits.** At mount, the controller calls `map.setMinPitch(CAMERA_PITCH_MIN_DEGREES)` and `map.setMaxPitch(CAMERA_PITCH_MAX_DEGREES)`. A pointer pan that leaves Study_Area_Bounds is brought back on `moveend` by `clampView` (a `jumpTo` when reduced, an `easeTo` of at most `CAMERA_EASE_DURATION_MS` otherwise). `setMaxBounds` is not used, because it limits the whole viewport and so forbids zooming out over the study area.
- **Study_Area_Bounds source.** The feature reads no bounding box today. The controller takes `NetworkRevision.bboxWgs84` from the same network artifact request the highlight layer uses; if that is not in the response, the extent of the roads FeatureCollection is used (PB-34).
- **Shared_View_State (21.12 to 21.14).** `writeView` runs on `moveend` (MapLibre fires it once per gesture or animation) and in the unmount path before the layers are removed. `follow` and `focus` are component state only. Focusing an edge calls `setSelectedFeature({ kind: 'edge', id })`, which `shared-view.ts` writes to `map.view.selectedFeature`; a cluster focus leaves it unchanged (22.19). The round trip is Property 28.
- **Provenance.** The Focus_Panel shows, under each list, the `runId` and `networkRevisionId` as plain text and the scope label of 22.20. The cluster list shows the clock time it was computed at.
- **Frame cost.** `rankFocusTargets` for edges runs once per run (inputs do not change). The cluster pass runs on the user opening the Focus_Panel and on seek, step and pause, at most once per second while playing, over the visible vehicles, which is O(n) with the grid.

### Camera keys, panel and accessibility (Requirements 21.4 to 21.8, 21.11)

```ts
export type CameraKeyAction =
  | { type: 'op'; op: CameraOp } | { type: 'toggleFollow' } | { type: 'showBusiestArea' } | { type: 'escape' };
export function cameraKeyToAction(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey'>): CameraKeyAction | null;
```

- Table: `w`/`a`/`s`/`d` pan by `CAMERA_PAN_STEP_VIEWPORT_FRACTION` (up, left, down, right); `q`/`e` rotate by `∓CAMERA_ROTATE_STEP_DEGREES`; `r`/`f` tilt by `±CAMERA_PITCH_STEP_DEGREES`; `+`, `=` and `-` zoom by `±CAMERA_ZOOM_STEP` (Shift is ignored, so `+` works on US layouts); `0` reset; `v` follow toggle; `g` show busiest area; `Escape` stop following. The visible Camera_Key_Help also lists the pointer mapping (drag orbit, right or Shift-drag pan, scroll zoom, double-click center), so the help text matches 21.17. Keys compare case-insensitively through `e.key.toLowerCase()`. A modifier of Ctrl, Alt or Meta returns `null`, so browser and screen-reader shortcuts pass through.
- **No collision with 10.2.** The existing `keyToAction` uses Space, arrows and brackets. A unit test runs every key of both tables through both functions and asserts that no key maps in both.
- **Where it listens.** One `keydown` on the 3D canvas container and on the Camera_Panel container, never on `document`. A mapped key calls `preventDefault`; unmapped keys are untouched.
- **Container semantics.** The canvas container is `tabindex="0"`, `role="application"`, named "3D replay scene" and described by the Camera_Key_Help element id. `role="application"` makes a screen reader pass letter keys to the page instead of using them for browse-mode navigation, and it stays on the one container, not on the page (R-15). Pointer-only users keep the MapLibre handlers.
- **Camera_Panel.** A `<fieldset>` with a `<legend>` "Camera" holds native buttons only (no `<select>`, so single letters never type into a control). The preset menu is a nested `<fieldset>` "Camera presets" with four buttons: Overview, Street level, Top-down, Follow. The "Resume follow" button appears beside "Stop following" only in the state of 21.22 and takes focus order right after it. "Show busiest area" sits with its reason line (`aria-live` off; the action is announced once through `announce`). The Reduce camera motion control is a `<button aria-pressed>`, disabled and pressed while the system setting is on, with `aria-describedby` for "Your system asks for reduced motion."
- **Announcements (21.7).** Through `announce`, once per user action, with a `Translated` value: follow started (class label and, if known, road segment), follow stopped, target lost, focus activated (target description), view reset. Pan, rotate, tilt and zoom steps and every frame are silent, because a screen reader reading each step is noise.
- **Scene_Summary (21.8).** `SceneSummaryModel` gains `camera: { mode; followed?: { key: GroupKey; speedMps: number; edgeName: string | null }; focus?: { kind: FocusKind; id: string; edgeName: string | null } }`. The Scene_Summary stays at 1 Hz and is not a live region.

### Vehicle visual heading (`heading-smooth.ts`, Requirement 21.21, P1)

```ts
export function smoothHeading(headingsDeg: readonly number[]): number;   // circular mean along the shortest arc, input in time order
export function sampleSmoothedHeading(w: TrackWindow, vehicleId: string, t: number, windowSeconds: number, samples: number): number | undefined;
```

- **Pure and seek-safe.** `sampleSmoothedHeading` calls the Interpolator's heading at `samples` evenly spaced times in `[t − windowSeconds, t]` (default 4 samples over `HEADING_SMOOTH_WINDOW_SECONDS` = 0.6) and returns their circular mean, so it depends only on the track window and `t`. It keeps no state, so a seek to the same time gives the same heading, and a paused clock gives a fixed heading. Times before the vehicle's first frame are clamped to it.
- **Circular mean, no overshoot.** `smoothHeading` averages unit vectors and returns `atan2(Σ sin, Σ cos)` in degrees normalized to [0, 360). For headings within a half circle this lies between the smallest and largest; for a constant window it returns the same value (normalized). A zero-length resultant (opposing headings) falls back to the newest heading.
- **Visual only.** The Vehicle_Layer writes the smoothed value into the instance matrix rotation. Position, the decoded `headingDeg`, the follow target heading (the rig reads the raw Interpolator heading) and the Scene_Summary are unchanged. It adds `samples − 1` extra Interpolator reads per visible vehicle per frame, so it is measured: the benchmark grid gets a column for smoothing on and off, and the layer falls back to the raw heading if the measured fps hypothesis fails (A-06 style, "not measured" until a human run).
- **Lighting and shadows (21.23, A-30).** Not designed here. A P2 consideration: directional light and a blob or shadow-map option on the instanced meshes, gated behind a measured fps result, default off.

### Pedestrian_Layer (`pedestrians.ts`, `pedestrian-fallback.ts`, `layers/pedestrian-layer.ts`, Requirement 23)

```ts
export function pedestrianSeed(runId: RunId): number;            // FNV-1a 32-bit over the UTF-8 bytes
export function seededRandom(seed: number, index: number): () => number;   // mulberry32 over hash(seed, index); a pure closure
export interface PedestrianPath { index: number; edgeId: string; points: readonly LngLat[]; cumulativeMeters: Float64Array;
  lengthMeters: number; startMeters: number; walkSpeedMps: number; heightScale: number }
export interface PedestrianPlan { seed: number; count: number; paths: readonly PedestrianPath[] }
export function planPedestrians(i: { runId: RunId; edges: readonly RoadEdge[]; maxCount: number; perKilometer: number;
  offsetMeters: number; walkSpeedMps: number; minEdgeMeters: number }): PedestrianPlan;
export interface PedestrianState { index: number; lon: number; lat: number; headingDeg: number; cycle: number; heightScale: number }
export function pedestrianStateAt(plan: PedestrianPlan, timeSeconds: number, reducedMotion: boolean, out: PedestrianState[]): number;

export function advancePedestrianTime(tau: number, simDeltaSeconds: number, speedMultiplier: number, maxVisualSpeed: number): number;
export function pedestrianOpacity(zoom: number, fadeStart: number, fadeEnd: number): number;   // 0 at or below start, 1 at or above end, linear

export type PedestrianDecision = 'keep' | 'turnOff';
export function decidePedestrians(i: { layerOn: boolean; frameTimesMs: readonly number[] }): PedestrianDecision;
```

- **Seeding (23.4).** `pedestrianSeed` is FNV-1a over the `runId` string. Figure `i` draws all its random values from `seededRandom(seed, i)`, so figure `i` is the same whatever the count `N` (23.6 subset rule, Property 29). There is no `Math.random`, `Date` or `performance` (the existing purity lint covers it).
- **Sidewalk lines (23.5, 23.28, 23.30, P-1).** `planPedestrians` takes optional `sidewalks: { id, coords, source }[]`, built by the feature from `kind: 'sidewalk'` features only. When at least one line has `minEdgeMeters` of length, the lines replace the edges below: the same sort, length-weighted pick and `seededRandom(seed, i)` streams, no offset (the artifact holds the position), and the plan reports `basis: 'SIDEWALKS'`. Otherwise `basis: 'CENTERLINE_FALLBACK'` and the text below applies unchanged. `approximate` is true for the fallback and whenever a drawn path's `source` is not `OSM_FOOTWAY`. The side draw is consumed in both modes so the other draws keep their stream positions. The feature loads the document only when the toggle first turns on (`session/sidewalks.ts`, `readSidewalks` from `@simtj/geospatial` with the roads edge IDs as host edges) and holds the plan back until that load has finished.
- **Eligible edges.** Edges of the roads artifact with at least `minEdgeMeters` (20) of length, sorted by `edgeId`. Figure `i` picks an edge by length-weighted selection from its own random stream (cumulative length, binary search), so long streets get more figures, then a start distance, a side (left or right of travel) and a `heightScale` in 0.92 to 1.08.
- **Count (23.6).** `N = min(maxCount, floor(totalEligibleKm × perKilometer))`.
- **Path.** The edge centerline is converted to the local plane, offset by `offsetMeters` along the averaged vertex normals (a miter clamp of 2× the offset limits the spike at sharp corners), and converted back to WGS84. `cumulativeMeters` is the polyline distance along the offset path. A path whose offset polyline collapses below `minEdgeMeters` is skipped and the next figure index is used, which keeps the sequence deterministic.
- **State (23.3).** (`t` below is Pedestrian_Time τ, see the next bullet.) With `d = startMeters + walkSpeedMps × t` and period `2L`, the travelled distance is the triangle wave `x = d mod 2L` folded to `x ≤ L ? x : 2L − x`. Position is interpolated along `cumulativeMeters`; heading is the segment bearing, reversed on the return half. `cycle = frac(distanceWalkedTotal / PEDESTRIAN_STRIDE_METERS)` with the unfolded `d`. With `reducedMotion`, `t` is 0 (23.13). Output is written into `out`, allocating nothing per call.
- **Pedestrian_Time and speed cap (23.25, 23.27, OQ-2).** `advancePedestrianTime(τ, simΔ, speed, cap)` returns `τ + simΔ × min(1, cap / max(speed, 1))`. The layer keeps one `τ` in its own state: it sets `τ` to the clock time on a seek, scrub or step (detected from the clock snapshot's time jump larger than one frame at the current speed, or the same `onSeek` signal the camera gets), and advances it from the clock delta otherwise. A paused clock gives `simΔ = 0`, so `τ` and the figures freeze. At 8x and 16x `τ` still advances every playing frame, so the figures keep walking at no more than `cap` times wall speed (4x). Because `τ` lags the clock between seeks at 8x and 16x, figure state is a pure function of `τ`, not of the clock time alone; the determinism claim of 23.3 is therefore "same `runId` and same `τ` give the same figures", and `τ` equals the clock time at every seek.
- **Fade (23.26, 23.27).** `pedestrianOpacity` is applied as the material opacity of the three meshes (`transparent: true`, `depthWrite: false` only while `0 < opacity < 1`). At opacity 0 the layer sets `visible = false` and skips the draw calls and the matrix update. The value comes from `map.getZoom()` read once per `render`. It is not time-smoothed, so it needs no Reduced_Motion branch. The Pedestrian_Label and toggle state do not depend on it.
- **Isolation (23.7, 23.8).** The module's imports are `constants`, `height` types and `RoadEdge`/`LngLat` types. An ESLint block for `packages/playback/src/pedestrian*.ts` forbids imports of `interpolator`, `track-window`, `grouper`, `view-model`, `live-feed`, `detail`, `scene-summary`; and a block for the feature forbids `layers/pedestrian-*` from importing `vehicle-layer`, `telemetry-layer` and `congestion-layer`. The lint fixtures of task 1.2 style cover both.
- **Layer (23.1, 23.2, 23.15, 23.21).** `createPedestrianLayer(opts)` returns a `CustomLayerInterface` with `id: 'simtj-pb-pedestrians'`, `type: 'custom'`, `renderingMode: '3d'`, drawn before `simtj-pb-vehicles`. It creates its own `THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl })` with `autoClear = false` and calls `renderer.resetState()` before each render (PB-30). It uses three `InstancedMesh` objects: torso and head (one merged geometry), left leg and right leg (geometry pivoted at the hip). Each frame it writes the body matrix from `lngLatToLocal`, `headingToRotationZ`, `scaleAt` and the height; each leg matrix is the body matrix times a rotation about the local x axis of `±LEG_SWING_DEGREES × sin(2π × cycle)`, and the torso gets a vertical bob of `0.03 m × |sin(2π × cycle)|`. Draw calls are 3 for any count. Capacity is `plan.count` rounded up to a multiple of 64. Height uses `placeHeights` and `resolveBaseHeights` with a separate `last` map, and re-samples only when the clock time, terrain state or plan changed (23.15). `onRemove` disposes geometries, materials and the renderer; context loss follows the Vehicle_Layer path (PB-9).
- **Figures.** Low-poly boxes and a sphere-like head (8 segments), a neutral grey-brown palette not used by any vehicle class, roughly 1.7 m tall. They are not pickable: no event handlers and no raycast.
- **Label (23.9, 23.10, 23.16).** `PedestrianToggle` is a `<button aria-pressed>` named by `playback.pedestrians.toggle`. `PedestrianLabel` renders `playback.pedestrians.label` as visible text in the corner of the 3D view whenever the layer is mounted, and does not depend on hover or focus. The Scene_Summary line reads `playback.pedestrians.summary` with the count.
- **Default (A-33, PB-31).** Off. The state is a `useState` in the session and is not persisted. The layer mounts only when `vm` includes `vehicles` (REPLAY) and the toggle is on and the plan has at least one figure; otherwise the toggle is disabled with `playback.pedestrians.unavailable` (23.11, 23.12).
- **Fallback (23.19, 23.20).** `decidePedestrians` is `turnOff` exactly when `layerOn` and `fpsOverWindow(frameTimesMs) < FPS_FALLBACK_THRESHOLD`, else `keep`; it has no output that turns the layer on (Property 31). `fpsOverWindow` is extracted from `decideVisibleCount` in `detail.ts` and exported, with no behavior change. In the Playback_Loop's once-per-second tick, the order is: `decidePedestrians` first; on `turnOff` the loop calls `onPedestriansAutoOff()`, clears the frame-time ring buffer and skips `decideVisibleCount` for that tick, so the vehicle count is judged on frames drawn without the figures. The loop never turns the layer on. The user toggle is the only way back. If fps is still low afterwards, the existing 6.5 reduction applies.
- **Scene_Summary (23.9, 23.23).** `buildSceneSummary` gets an optional input `ambientCount: number | null` and returns `ambient: { count: number } | null`. `perGroup`, `shownCount` and `totalCount` are computed exactly as before and never read `ambientCount`.
- **Measurement (23.18).** The bench grid becomes vehicles {100, 300} × terrain {off, on} × pedestrians {off, on at `MAX_AMBIENT_PEDESTRIANS`}. `report.ts` prints the new column, and `PERFORMANCE.md` gets rows and hypotheses marked "not measured" until a human run records numbers.

### Module layout additions

```text
packages/playback/src/
├── camera-rig.ts          clampView, applyCameraOp, followRateForSpeed, stepFollow
├── heading-smooth.ts      smoothHeading, sampleSmoothedHeading
├── camera-mode.ts         reduceCameraMode
├── focus-targets.ts       interpolateSpeeds, rankFocusTargets, nearestByScreen
├── pedestrians.ts         pedestrianSeed, seededRandom, planPedestrians, pedestrianStateAt
├── pedestrian-fallback.ts decidePedestrians
├── detail.ts              (existing) exports fpsOverWindow
└── scene-summary.ts       (existing) gains camera and ambient fields

apps/web/src/features/playback/
├── camera/                camera-controller.ts, camera-keymap.ts, CameraPanel.tsx, CameraKeyHelp.tsx,
│                          ReduceMotionToggle.tsx, use-reduced-motion.ts, FocusPanel.tsx, vehicle-pick.ts
├── layers/                pedestrian-layer.ts, pedestrian-mesh-factory.ts   (layer-ids.ts gains simtj-pb-pedestrians)
├── pedestrians/           PedestrianToggle.tsx, PedestrianLabel.tsx, use-pedestrian-session.ts
└── controls/playback-loop.ts   (existing) calls camera.onFrame(dt) and the pedestrian fallback
```

### New constants (`constants.ts`)

`CAMERA_PITCH_MIN_DEGREES` 0, `CAMERA_PITCH_MAX_DEGREES` 70, `CAMERA_PAN_STEP_VIEWPORT_FRACTION` 0.2, `CAMERA_ROTATE_STEP_DEGREES` 15, `CAMERA_PITCH_STEP_DEGREES` 5, `CAMERA_ZOOM_STEP` 0.5, `CAMERA_EASE_DURATION_MS` 600, `FOCUS_GLIDE_DURATION_MS` 1500, `CAMERA_MAX_DT_SECONDS` 0.1, `FOLLOW_RATE_AT_1X` 3, `FOLLOW_RATE_AT_16X` 10, `FOLLOW_PITCH_DEGREES` 55, `FOLLOW_PITCH_MIN_DEGREES` 45, `FOLLOW_PITCH_MAX_DEGREES` 60, `FOLLOW_MAX_ROTATION_DEG_PER_SECOND` 30, `FOLLOW_MAX_VERTICAL_SPEED_MPS` 6, `FOLLOW_MAX_VERTICAL_ACCEL_MPS2` 4, `PRESET_OVERVIEW_PITCH_DEGREES` 30, `PRESET_STREET_PITCH_DEGREES` 70, `PRESET_STREET_ZOOM` 18, `HEADING_SMOOTH_WINDOW_SECONDS` 0.6, `PEDESTRIAN_MAX_VISUAL_SPEED` 4, `PEDESTRIAN_FADE_ZOOM_START` 14.5, `PEDESTRIAN_FADE_ZOOM_END` 16, `FOLLOW_DEADZONE_METERS` 8, `FOLLOW_LOOKAHEAD_MAX_METERS` 15, `FOLLOW_LOOKAHEAD_FULL_SPEED_MPS` 10, `FOLLOW_SNAP_DISTANCE_METERS` 200, `FOLLOW_REDUCED_MIN_INTERVAL_MS` 1000, `VEHICLE_PICK_RADIUS_PIXELS` 24, `STOPPED_SPEED_MPS` 0.5, `STOPPED_CLUSTER_RADIUS_METERS` 20, `STOPPED_CLUSTER_MIN_VEHICLES` 3, `CLUSTER_EDGE_SNAP_METERS` 10, `FOCUS_LIST_SIZE` 5, `FOCUS_PADDING_METERS` 15, `FOCUS_MIN_EXTENT_METERS` 60, `MAX_AMBIENT_PEDESTRIANS` 300, `PEDESTRIANS_PER_KILOMETER` 12, `PEDESTRIAN_WALK_SPEED_MPS` 1.3, `PEDESTRIAN_SIDEWALK_OFFSET_METERS` 5.0, `PEDESTRIAN_MIN_EDGE_METERS` 20, `PEDESTRIAN_STRIDE_METERS` 1.4. All are hypotheses (A-31, A-33), each with a comment naming `PERFORMANCE.md` or the usability review.

### Message_Catalog keys added (`playback` namespace)

The same rules as the existing key groups: `en-US` values are the quoted strings of Requirements 21 to 23, each has an `es-MX` value, and they are requested from `web-shell-agent` with X-05.

- Camera: `camera.group` ("Camera" / "Cámara"), `camera.keyHelp`, `camera.sceneName` ("3D replay scene" / "Escena de reproducción 3D"), `camera.pan{Up,Down,Left,Right}`, `camera.rotate{Left,Right}`, `camera.tilt{Up,Down}`, `camera.zoom{In,Out}`, `camera.reset`, `camera.reduceMotion`, `camera.reduceMotionSystem`, `announce.camera.{followStarted,followStopped,targetLost,focused,reset}`.
- Focus: `focus.followNearest`, `focus.stopFollowing`, `focus.resumeFollow`, `focus.showBusiest` ("Show busiest area" / "Mostrar el área más activa"), `focus.reason.{cluster,slowest,busiest}`, `focus.scope.{wholeRun,atTime}`, `focus.noEdgeMetrics`, `focus.near`, `focus.provenance`, `camera.presets.{group,overview,streetLevel,topDown,follow,noVehicle}`. The removed per-kind list keys (`focus.kind.*`, `focus.noStopped`, `focus.action`) are not added.
- Pedestrians: `pedestrians.toggle`, `pedestrians.label` ("Ambient pedestrians, not simulated" / "Peatones ambientales, no simulados"), `pedestrians.summary`, `pedestrians.unavailable`, `pedestrians.autoOff`, `announce.pedestrians.{on,off}`.

The wording avoids the Banned_Wording_List and any count that reads as demand ("pedestrian flow", "foot traffic") (21.16, 23.9).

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

## 3D models for vehicles, people and pets (Requirements 24, 25; ADR-014)

### Files and data

```
apps/web/src/features/playback/
  assets/
    vehicles/*.glb, people/*.glb, animals/quaternius-dog.glb   approved Model_Assets (A-38)
    licenses/                       licence evidence per pack
    LICENSES.md                     one row per shipped file (24.10)
    models.manifest.json            bytes + SHA-256 per file, written by catalog.mjs
    pipeline/people/                MakeHuman generator (unchanged) + catalog.mjs
    pipeline/vehicles/              candidates.json, vehicles2.json (selection record)
  models/
    model-urls.ts                   import.meta.glob('…/*.glb', { query: '?url', eager: true }): URLs only
    gltf-scene.ts                   CSP-safe GLTFLoader (24.15), disposeScene
    paint-material.ts               Lambert copies; Body_Paint key shader for textured paint (24.5)
    vehicle-model-library.ts        loadVehicleModelLibrary, prepareVehicle (24.1 to 24.5, 24.12)
    skinned-asset.ts                bakeSkinnedAsset: clips → Bone_Texture (25.2)
    skinned-material.ts             installSkinning: instanced bone-texture skinning + tint lerp (25.2, 25.6)
    people-library.ts               loadPeopleLibrary for a plan's subset and the dog (25.1, 25.12)
    model-bytes.ts                  manifest sizes and byte tracker (26.4)
packages/playback/src/
  vehicle-models.ts (+ vehicle-models-data.ts, generated)      VEHICLE_MODELS, modelScale, forwardBasis,
                                                               variantIndexFor, bodyColourFor
  pedestrian-appearance.ts (+ pedestrian-people-data.ts)       PEOPLE, pickPeopleSubset, appearanceFor,
                                                               dogOffsetMeters, awaySideOf
```

The pure rules live in Playback_Core so they can be property-tested without WebGL. The catalogue data is generated from the shipped files (`catalog.mjs` reads bounds, forward axes and paint texels with glTF-Transform), so no size is typed by hand.

### Vehicle_Layer with models

- `onAdd` starts `loadVehicleModelLibrary()`; until it resolves, every class draws its box (24.11). Each model is fetched once (a file shared by two variants is fetched once), baked into the scene frame (metres, nose `+y`, base `z = 0`, centred) at the class length with `modelScale`, and its glTF materials are copied to Lambert. The loaded glTF scenes are freed; the baked geometry, materials and textures belong to the library and are freed in `onRemove`.
- A group key's slot holds one `Draw` per variant: `parts.length` InstancedMeshes sharing one `InstancedBufferAttribute` of matrices and, for Body_Paint parts, one of colours. `update(t)` puts each visible vehicle into `draws[variantIndexFor(vehicleId, n)]`, writes the same matrix as before (position, front-bumper offset, smoothed heading, latitude scale) and the body colour. Draw calls per frame = Σ over drawn variants of their primitives (24.4).
- Body_Paint: a flat paint material is set to white so the instance colour is the paint; a textured atlas (Kenney, Kay Lousberg) gets a fragment patch that replaces only texels within a hue and saturation window of the model's authored paint texel, scaled by the texel's brightness (24.5, R-26).
- Failure: a model that fails to load or bake is skipped; a class with no model keeps its box draw. `modelsState()` and `drawStats()` are test hooks; the view logs `PLAYBACK_MODELS_LOADED` or `PLAYBACK_MODELS_UNAVAILABLE` (24.12).

### Pedestrian_Layer with models

- Method (A-41): `bakeSkinnedAsset` plays each catalogue clip with an `AnimationMixer` once at load, and writes, per frame and bone, the matrix `A · meshWorld · bindInverse · boneWorld · boneInverse · bindMatrix` into a float texture (`A` = forward basis and anchor). The patched Lambert vertex shader reads four bone matrices per vertex at two neighbouring rows (`texelFetch`) and blends them by the instance's phase. Per instance: the matrix (position, heading, height scale) and `aAnim = (first row, rows, phase)`.
- Appearance (25.3 to 25.7): `planPedestrians` now also picks the run's `people` subset and, per path, `appearanceFor(seed, index, subset, heightScale)` from a separate stream: person, clip, tints and Dog_Walker. The path's walk speed is the clip's `nativeSpeedMps × heightScale` and its phase advances by distance over stride.
- Dogs (25.7, 25.8): `dogOffsetMeters(heading, awaySide, forward)` places the dog 0.75 m to the away side and 0.45 m ahead. `awaySideOf` reads the `L`/`R` of an `sw:` sidewalk ID and otherwise keeps the seeded side. The leash is one `LineSegments` for all dogs, from the baked hand position on the dog's side to the baked neck position.
- Culling: figures are drawn only when they project within the canvas plus 96 px, so off-screen figures cost no instance.
- Fallback (25.12): a failed person borrows a loaded one (neutral tints); with nothing loaded the plain figures of Requirement 23 are built.

### Content-Security-Policy (24.15, A-45)

The GLBs are same-origin (`connect-src 'self'`). Embedded images are decoded with TextureLoader through a GLTFLoader plugin, because the default ImageBitmapLoader `fetch()`es the `blob:` URL and the deployed `connect-src` has no `blob:`; `img-src` has `blob:` and `data:`. `gltf-csp.browser.test.ts` shows the default loader's violation and the plugin's clean load. No Draco, meshopt or KTX2 extension is used (`assets-licences.test.ts`).

## Loading overlay (Requirement 26)

- Pure rules in `packages/playback/src/loading-progress.ts`: `LoadStep`, `advanceProgress(previous, steps)` (byte-weighted, capped at 0.99 until every step is finished, indeterminate when an unfinished step has no total, never below `previous`), `isGateOpen`, `megabytes`, `flavourOrder(seed, count)` (FNV-1a + mulberry32 Fisher-Yates) and `flavourIndexAt`. `SimulationClock.setHeld` holds time without touching the loader's `setBlocked`.
- Real bytes: `ChunkLoader.progress()/onProgress()` read the chunk body stream (`Content-Length` total, none when `Content-Encoding` is set); `LoadScene` takes `onProgress(loadedBytes)` fed by GLTFLoader; `models/model-bytes.ts` reads `models.manifest.json` for totals; the layers publish `loadedBytes/totalBytes` in `ModelsState`.
- `loading/PlaybackLoadingGate.tsx` derives the steps (replay latched), runs `useOverlaySession` (skip timer 8 s, flavour tick 2.5 s, progress ref) for the main and the compact dialog, holds the clock, announces start/end, and hands the failure line to the replay Snackbar (`onModelsFailed`, `silent`, so it is announced once by the gate). The overlay sits at z-40 over the floating panels, player bar and snackbars (the status chips stay above it at z-50 so LIVE / REPLAY is always visible); while it is up the covered controls take no pointer input, the clock is held, and they are untouched when it closes. `LoadingOverlay.tsx` is presentational (native `<progress>` when determinate, `role="progressbar"` div otherwise). Strings: `loading/loading-catalog.ts` until X-23.
- `ModelsLoadingNote` and `use-slow-flag` are removed.

## Vehicle selection, card and follow entry (Requirement 27)
- **Selection is outside the Camera_Mode reducer.** `reduceCameraMode` (Properties 21 and 22 family) says what starts and ends a follow; a selection is a second fact that must survive a drag, a pan, a focus view and a seek that removes the vehicle. Folding it into the reducer would make each of those transitions answer two questions and risk the existing properties. `packages/playback/src/vehicle-selection.ts` holds a small separate reducer (`select`, `clear`, `presence`, `returnAcknowledged`) and `syncSelection(selection, mode)`, the only link: following implies selected. The controller calls it after every mode dispatch. Property 42 runs random sequences of both event kinds against the real mode reducer.
- **One decision point for a pick.** `vehicle-pick.ts` only finds the nearest vehicle inside `VEHICLE_PICK_RADIUS_PIXELS` in any mode and calls `CameraController.selectVehicle`. That method decides: not selectable (`isSelectableVehicleType`, Property 41) gives a `notSelectable` notice; following gives a switch of the target (`beginFollow` with the user's zoom and pitch); otherwise a plain selection with a `selected` notice. `startFollow` and `startFollowNearest` apply the same eligibility, so a bus can never be followed or selected through another path.
- **Presence.** `refreshPresence` runs on every controller frame and seek: an absent selected vehicle sets `present: false` (and `lostWhileFollowing` when it was followed). The selection stays, the card shows "Not in the scene at this time", and when the vehicle returns after a followed absence one `vehicleBack` notice is emitted (once per absence) with a "Resume follow" action. `resumeFollow` falls back to the selected vehicle when the mode has no pending resume id, because `seekRemovedTarget` clears it by design.
- **Follow entry.** `followEntryZoom` (Property 47): zoom `FOLLOW_ENTRY_ZOOM` (17.5) below `FOLLOW_ENTRY_ZOOM_THRESHOLD` (16.5), else the user's zoom. Pitch stays `FOLLOW_PITCH_DEGREES`. A switch of target keeps the current zoom and pitch. The constants are hypotheses until the comfort check (task 45).
- **Nearest road.** `nearest-edge.ts`: `createEdgeIndex(roads)` projects to a local metric plane at the mean latitude of the edges and buckets every segment into 50 m grid cells, so a query visits the cells around the point (a very large radius scans all segments once). `nearest(point, 15)` returns the edge, its name and the distance, or `null`. It is exact against a brute-force scan on the same plane (Property 43). `SceneLayers` hands the controller the same edge array for the same `RoadsIndex`, so the index is built once per roads load.
- **Selection ring.** `selection-ring.ts` holds the math (Property 46). `vehicle-layer.ts` owns two unit meshes (a `RingGeometry` and a `CircleGeometry`, `MeshBasicMaterial`, transparent, `depthWrite` off, small polygon offset) created in `onAdd` and disposed in `onRemove`. `update()` sets their position from the same local coordinates as the selected instance's matrix (the vehicle centre, scaled by `scaleAt`), and `render()` sets pulse, opacity and scale from the wall clock (`nowMs`) before `renderer.render`, so a paused replay shows a still ring and no loop is kept alive for the pulse. The pulse is decoration on wall time, not simulation time; it never touches an instance matrix. `setSelection` marks the layer dirty and repaints.
- **Vehicle_Card.** `ui/VehicleCard.tsx` renders inside the map notices slot. While the vehicle is on screen the card gets `data-docked="false"` and becomes absolutely positioned with `transform: translate3d(var(--card-x), var(--card-y), 0)`; the two custom properties are written with `style.setProperty` from the map's `render` event (`card-anchor-host.ts`). `render` fires for the playback loop's repaint and for every camera move, so a paused replay still tracks a pan or zoom. `anchorCard` (Property 44) picks right, left, above or below; `smoothCardPosition` (Property 45) applies the follow camera's exponential form on the wall `dt`. Text refreshes through a card-local state tick gated by `textUpdateDue` (250 ms, Property 48), so the view does not re-render per frame. CSSOM writes are allowed by `style-src 'self'`; there is no inline `<style>` and no `style` attribute in the markup the card renders.
- **One source for snackbars and announcements.** Camera announcements keep `onCameraAnnounce` (Live_Region once, silent snackbar): follow started ("Following Car #id."), switched, stopped, left. Everything else goes through `selectionNoticeEffect` (`ui/selection-notices.ts`): `notSelectable` is a snackbar, `selected` is a Live_Region message only, `vehicleBack` is a snackbar with Resume. No message takes both paths.
- **Vehicle data status (Requirement 29.1).** `vehicle-data-status.ts` (Property 50) is fed by `ui/VehicleDataIndicator.tsx` from `ChunkLoader.status().requiredReady`, `window()`, `failure()`, the manifest's chunk count and the interpolator's count at the clock time. It re-reads on a clock event (a seek, a step, a block change), on a loader change and every 250 ms. The pill shows after 300 ms of `loading` (`useDelayedFlag`), lives inside the status chip row (`StatusChips` children) as a `role="status"` region that is always mounted, is suppressed while `PlaybackLoadingGate` reports its overlay visible (`onVisibleChange`), and shows nothing on `failed`, where the replay failure path already acts. A window covers a time before its start only when it holds chunk 1, because a run's first chunk may start at its first departure.

- **Map cards (Requirement 29.2).** `ui/classes.ts` has `MAP_CARD` next to `SURFACE`. Changed: the Vehicle_Card, the selection card, the focus card and the ambient-people label card. Unchanged: the floating panels and the player bar (`SURFACE`). Worst case for the strong text token (#202124) over 75 % white on a black map is above 7:1 (`classes.test.ts`); `text-muted` inside a card is raised to the strong token because muted grey falls below 4.5:1 there. `overlay.css` makes `.simtj-map-card` opaque under `prefers-reduced-transparency`.

- **Card insets (Requirement 29.3).** Elements marked `data-card-avoid="left|right|top|bottom"` (the floating panels, the player bar, the status chips) inside the `data-card-frame` map frame are measured by `measureInsets` on each map frame, and `anchorCard` takes them as `insets`. Property 44 is amended in place to "inside the viewport minus the insets".

- **Hover (Requirement 29.4).** `camera/vehicle-hover.ts` runs the click's pick once per animation frame from `pointermove` on the canvas, skips presses and touch, re-picks on the map's frames only while something is hovered, and calls `setCursor` and `setHover` only on a change. `mountCamera` wires the cursor to `canvas.style.cursor` and the id to `VehicleLayer.setHover`. The layer draws a second thin ring (`HOVER_RING_INNER_RATIO`, `HOVER_RING_OPACITY`) and, for glTF models with a paint colour attribute, writes the brightened paint (`brightenRgb`, cached per colour) into that vehicle's instance colour. Box meshes have no per-instance colour and show the ring only; this avoids a shader rebuild.

- **No destination.** The trajectory contract (`vehicleId`, `vehicleType`, position, heading, speed) has no destination, route, lane or edge, so the card has no such row and a code comment in `VehicleCard.tsx` says why.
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

### Property 7: The congestion level scale is monotonic and exact at breakpoints

*For any* generated scale (2 to 8 levels, strictly increasing finite lower bounds, random hex colors and opacities) and any two finite values `a ≤ b`, `levelForValue(r, a) ≤ levelForValue(r, b)`, and both lie in `[0, levels.length − 1]`. *For any* level `k`, the value `levels[k].from` maps to level `k` with exactly `levels[k].color` and `levels[k].opacity`, and the largest double below it maps to level `max(0, k − 1)`. *For any* value, `colorForValue` returns one of the level colors (no blend). *For any* `undefined` or non-finite value, `levelForValue` is `undefined` and `colorForValue` and `opacityForValue` return `noDataColor` and `noDataOpacity`.

Target: `levelForValue`, `colorForValue`, `opacityForValue`. **Validates: Requirements 5.7** (and 5.1, 5.4, 28.5). Amended in place from the interpolated ramp version; the properties it asserted (monotonic, exact at breakpoints, no data) all still hold and are checked on discrete levels, plus the "just under" and "no blend" checks.

### Property 49: The default traffic levels are ordered, exact at their boundaries and semi-transparent

*For any* two finite values `a ≤ b`, the default scale puts `a` on a level not above `b`'s, paints `b` with its level's color and opacity, never paints the higher value lighter (WCAG relative luminance does not increase with the value), draws every level below opacity 1, and draws No data fainter than every level; and 1.999, 2, 9.999, 10, 24.999 and 25 fall on levels 0, 1, 1, 2, 2 and 3.

Target: `levelForValue`, `colorForValue`, `opacityForValue`, `relativeLuminance` with `DEFAULT_CONGESTION_RAMP`. **Validates: Requirements 28.1, 28.3, 28.5**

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

### Property 25: Follow smoothing does not depend on the frame rate

*For any* constant target state (position, heading, speed), any starting camera and focus, any speed multiplier in the clock's allowed set, and any two partitions of the same total wall `dt` into steps of 1 ms to `CAMERA_MAX_DT_SECONDS`, repeated `stepFollow` calls with `reducedMotion` false end at the same camera within 1e-9 metres. The result also equals the closed form `goal + (start − goal) × exp(−rate × totalDt)` within 1e-9 metres with `rate = followRateForSpeed(speed)`, after the first step has set the focus. `followRateForSpeed` is non-decreasing in speed and equals `FOLLOW_RATE_AT_1X` at 1 and `FOLLOW_RATE_AT_16X` at 16. A step larger than `CAMERA_MAX_DT_SECONDS` gives the same result as a step of exactly that cap.

Target: `stepFollow`, `followRateForSpeed`. **Validates: Requirements 22.4, 22.23**

### Property 26: Camera views and follow steps stay inside the limits

*For any* `RigView`, `RigLimits` (pitch 0 to 70, zoom range, a bounds box inside the service region) and sequence of up to 100 `CameraOp` values and `stepFollow` calls with random targets and `dt`, every result has pitch in `[pitchMin, pitchMax]`, zoom in `[minZoom, maxZoom]`, a center inside `bounds`, and a bearing in (−180, 180]. `stepFollow` returns a center, a bearing and a vertical offset and never a pitch or zoom, so pitch and zoom are unchanged by it (bearing is covered by Property 33). After convergence on a constant target inside the bounds, the east and north offsets from the target are each at most `deadzoneMeters + lookAheadMaxMeters`, and the look-ahead is zero when `speedMps < stoppedSpeedMps`.

Target: `clampView`, `applyCameraOp`, `stepFollow`. **Validates: Requirements 21.2, 21.3, 22.5, 22.6, 22.7, 22.23**

### Property 27: Focus ranking is grounded, ordered and independent of input order

*For any* generated edge-metric rows, roads edges, vehicle states with speeds and shuffled copies of the same inputs, `rankFocusTargets` returns equal results for every shuffle, repeated calls return equal results, each list has at most `FOCUS_LIST_SIZE` entries, and `busiestEdge` is sorted by `occupancyPercent` descending then `edgeId` ascending, `slowestEdge` by `meanSpeedMps` ascending then `edgeId` ascending, `stoppedCluster` by size descending then smallest `vehicleId` ascending. Every `value`, `edgeId` and `vehicleId` appears in the inputs. Every cluster member has `speed < stoppedSpeedMps`, every cluster has at least `STOPPED_CLUSTER_MIN_VEHICLES` members, and a cluster `extent` contains all its members.

Target: `rankFocusTargets`. **Validates: Requirements 22.14, 22.15, 22.24** (and 22.13)

### Property 28: The camera view survives a trip through 2D

*For any* `RigView` inside the bounds and any sequence of up to 50 `CameraOp` values applied in 3D, the model "write the clamped view to Shared_View_State, switch to 2D, switch back to 3D" (`clampView`, then `deriveEntryCamera`, then `reconcileCamera` against an unclamped map) returns the last written center and zoom exactly, a bearing within 0.1 degrees, and a pitch equal to the last written pitch when that pitch is at least 45 and 60 otherwise. The restored Camera_Mode is `free` in every case.

Target: `applyCameraOp`, `clampView`, `deriveEntryCamera`, `reconcileCamera`, `reduceCameraMode`. **Validates: Requirements 21.14** (and 21.12, 21.13, 1.1, 1.2)

### Property 29: Pedestrian plans are deterministic, contained and cap-stable

*For any* `runId`, roads edges (1 to 200 edges of 5 to 2,000 m), a sidewalk line set (empty, or 1 to 200 lines with any of the three sources), `maxCount` in 0..`MAX_AMBIENT_PEDESTRIANS` and `perKilometer`, `planPedestrians` called twice returns equal plans, also when the edges are given in another order. `plan.count ≤ maxCount`. For `n ≤ m`, the paths of the plan with cap `n` are the first `n` paths of the plan with cap `m`. For any time `t`, every `pedestrianStateAt` position lies within 1e-6 metres of its path polyline, `headingDeg` is in `[0, 360)` and `cycle` is in `[0, 1)`. For two different `runId` values the first path differs for at least one of 50 sampled pairs (the seed matters). With `reducedMotion` true the state at any `t` equals the state at `t = 0`.

Target: `pedestrianSeed`, `planPedestrians`, `pedestrianStateAt`. **Validates: Requirements 23.3, 23.4, 23.6, 23.13, 23.22**

### Property 30: Ambient pedestrians never change the vehicle summary

*For any* vehicle list grouped by `groupVehicles`, any `totalCount ≥` its length and any `ambientCount` in `null` or 0..`MAX_AMBIENT_PEDESTRIANS`, `buildSceneSummary` returns the same `perGroup`, `shownCount` and `totalCount` as with `ambientCount = null`, and returns `ambient` with that count only when it is not `null`.

Target: `buildSceneSummary`. **Validates: Requirements 23.23** (and 23.8, 23.9)

### Property 31: The pedestrian fallback only turns the layer off, and only at low fps

*For any* frame-time window and `layerOn` flag, `decidePedestrians` returns `turnOff` exactly when `layerOn` is true and `fpsOverWindow` is defined and below `FPS_FALLBACK_THRESHOLD`, and `keep` otherwise. It never returns a value that turns an off layer on, and `layerOn = false` always gives `keep`.

Target: `decidePedestrians`, `fpsOverWindow`. **Validates: Requirements 23.24** (and 23.19)

### Property 32: Pedestrian time is capped, never frozen while playing, and the fade is monotone

*For any* sequence of up to 100 steps of `advancePedestrianTime` with `simΔ ≥ 0` and speed multipliers from the clock's allowed set (including 8 and 16), and `cap` in [1, 8], `τ` is non-decreasing; each step advances `τ` by at most `cap × wallDt` where `simΔ = speed × wallDt`; each step with `simΔ > 0` strictly increases `τ`; a step with `simΔ = 0` leaves `τ` unchanged; and `τ` after a seek equals the seek time. For any zoom values `z1 ≤ z2`, `pedestrianOpacity(z1) ≤ pedestrianOpacity(z2)`, the value is in [0, 1], is 0 at or below the fade start and 1 at or above the fade end.
Target: `advancePedestrianTime`, `pedestrianOpacity`. **Validates: Requirements 23.25, 23.26, 23.27**

### Property 33: Follow orientation changes are rate-limited

*For any* sequence of up to 100 `stepFollow` calls with generated target headings (including 359 → 1 wraparound), terrain heights, wall `dt` in 1 ms to 250 ms and speeds, each bearing step is at most `FOLLOW_MAX_ROTATION_DEG_PER_SECOND × min(dt, CAMERA_MAX_DT_SECONDS)` along the shortest arc (plus 1e-9); on a constant heading the bearing converges to it; with `reducedMotion` true the bearing never changes after the first step; the vertical speed never exceeds `FOLLOW_MAX_VERTICAL_SPEED_MPS` and its change per step never exceeds `FOLLOW_MAX_VERTICAL_ACCEL_MPS2 × dt`.
Target: `stepFollow`. **Validates: Requirements 22.7, 22.25**

### Property 34: Smoothed vehicle heading does not overshoot and depends only on time

*For any* generated track window, vehicle and time `t`, `sampleSmoothedHeading` returns a value on the shortest arc between the smallest and largest of the sampled window headings when those lie within a half circle, equals the raw heading for a window of constant heading, returns the same value on a repeated call and after a fresh clock `seek(t)`, and `smoothHeading` of a constant list returns that heading normalized to [0, 360).
Target: `smoothHeading`, `sampleSmoothedHeading`. **Validates: Requirements 21.21, 22.26**

### Property 35: Model variant and body colour depend only on the vehicle ID
*For any* `vehicleId` string of up to 24 characters, variant count in [1, 40] and model class, `variantIndexFor` returns the same integer on every call, in [0, count), and `bodyColourFor` returns the same value on every call: `null` for a class with an empty palette (taxi), otherwise a colour of that class's palette.
Target: `variantIndexFor`, `bodyColourFor`. **Validates: Requirements 24.6**
### Property 36: A scaled model measures the SUMO length and a plausible height
*For any* Model_Variant of the catalogue and length in [0.5, 30] m, `scaledSize` returns that length (within 1e-6) and a height inside the class range of `VEHICLE_HEIGHT_RANGE_METERS`, and every scale factor is positive.
Target: `modelScale`, `scaledSize`. **Validates: Requirements 24.8**
### Property 37: The forward basis is a rotation that puts the nose on +y
*For any* forward axis in `+x`, `-x`, `+z`, `-z` and vector with components in [-10, 10], `applyForwardBasis` keeps the vector's length (within 1e-6) and maps the unit forward axis to `(·, 1, ·)`.
Target: `forwardBasis`, `applyForwardBasis`. **Validates: Requirements 24.9**
### Property 38: A dog stays beside its walker on the side away from the road
*For any* path bearing in [0, 360), away side ±1 and walking direction, the walker's heading being the bearing (forward) or the bearing + 180 (back), `dogOffsetMeters` is at most 1 m from the walker and its component along the path's away normal (the right normal times the away side, built independently in the test) equals `DOG_LATERAL_METERS`.
Target: `dogOffsetMeters`. **Validates: Requirements 25.8**
### Property 39: Loading progress never decreases and reaches 1 only when every step is finished

*For any* steps whose statuses and byte counts only advance, `advanceProgress` returns a non-decreasing fraction in [0, 1], at most 0.99 while a step is unfinished, and exactly 1 when every step is `done` or `failed`. **Validates: Requirements 26.4, 26.5, 26.6**

### Property 40: The flavour order is a seeded permutation

*For any* seed and count, `flavourOrder` is a permutation of `0 … count - 1`, equal for equal seeds, and `flavourIndexAt` cycles it. **Validates: Requirements 26.10**

### Property 41: Only cars and motorcycles are selectable

*For any* vehicle type string, `isSelectableVehicleType` is true exactly when `groupKeyFor` gives `passenger`, `taxi` or `motorcycle`, so every other rendered type and every unknown type is not selectable, and `selectionIconFor` gives the motorbike only for `motorcycle`. **Validates: Requirements 27.1**

### Property 42: Following implies selected, and selected never implies following

*For any* sequence of Camera_Mode events and selection events, with `syncSelection` applied after each, whenever the mode is `follow` the selected vehicle is the follow target; a camera event never clears or changes a selection except to select the follow target; a selection event never changes the mode; and `selectionCardState` is `none`, `absent`, `following` or `selected` consistently with both. **Validates: Requirements 27.5, 27.13**

### Property 43: The nearest road is never farther than any other road

*For any* set of edges, point and maximum distance, `EdgeIndex.nearest` returns `null` exactly when every edge is farther than the maximum, and otherwise an edge whose distance is not greater than any other edge's (within a micrometre), whose reported distance is its true distance. **Validates: Requirements 27.8**

### Property 44: The card is placed beside the vehicle, inside the viewport minus the insets, or docked

*For any* vehicle position, card size, viewport and insets (the player bar and the open panels), `anchorCard` is docked when the vehicle is outside the viewport, and otherwise is docked or gives a rectangle inside the viewport minus the insets and the margins that does not overlap the clearance box around the vehicle. **Validates: Requirements 27.10, 29.3**

### Property 45: Card smoothing stays between the old and the new position and is frame-rate independent

*For any* previous and target positions and `dt`, `smoothCardPosition` stays on the segment between them, returns the previous position for `dt = 0`, the target under Reduced_Motion or without a previous position, and gives the same position when `dt` is split into equal parts. **Validates: Requirements 27.10**

### Property 46: The selection ring is sized from the vehicle and does not pulse under Reduced_Motion

*For any* lengths and times, `ringRadiusMeters` is at least the minimum and non-decreasing in the length, `pulseFactor` is in [0, 1], the ring opacity never exceeds `SELECTION_RING_OPACITY`, the inner disc is non-zero exactly while following, and under Reduced_Motion the appearance is equal at every time with scale 1. **Validates: Requirements 27.6**

### Property 47: A follow never zooms out, and only zooms in from a wide view

*For any* zoom, `followEntryZoom` is at least the zoom, equals `FOLLOW_ENTRY_ZOOM` below `FOLLOW_ENTRY_ZOOM_THRESHOLD`, and equals the zoom otherwise. **Validates: Requirements 27.12**

### Property 48: The card shows consistent speeds in m/s and km/h, and its text is throttled

*For any* speed, `speedDisplay` is non-negative, its km/h is 3.6 times its m/s within the rounding of one decimal on each, and a negative or non-finite speed shows as 0; *for any* last and current times, `textUpdateDue` is true for the first update and otherwise exactly when at least `SELECTION_TEXT_INTERVAL_MS` has passed. **Validates: Requirements 27.7, 27.10**

### Property 50: The vehicle data status never says ready or empty before the data is there

*For any* loader failure flag, time, decoded window (or none), required-chunks-ready flag, chunk count and vehicle count, `vehicleDataStatus` is `failed` exactly when the failure flag is set; otherwise it is `loading` unless the required chunks are decoded and the window covers the time (inside its span, before it only with chunk 1, after it only with the last chunk), and then it is `empty` exactly when the count is 0 and `ready` otherwise. **Validates: Requirements 29.1, 29.5**

### Property 51: The cursor and the hovered vehicle follow what a click would do

*For any* vehicle type, `hoverHitFor` is `selectable` exactly when `isSelectableVehicleType` is true and `none` for no pick; *for any* hit and interaction state `cursorFor` is the empty string (the map's own cursor) while interacting or over nothing, `pointer` over a selectable vehicle and `default` over another; *for any* hit, picked id and selected id, `effectiveHoverId` is the picked id only for a selectable pick that is not the selected vehicle, else `null`. **Validates: Requirements 29.4, 29.5**

### Property 52: Hover brightens a colour without darkening it or leaving the range

*For any* colour with channels in 0 to 1, `brightenRgb` returns channels in 0 to 1 whose HSL lightness is at least the input's and equals the smaller of 1 and the input's plus `HOVER_BRIGHTEN_LIGHTNESS`. The hover ring is fainter (`HOVER_RING_OPACITY` below `SELECTION_RING_OPACITY`) and thinner (`HOVER_RING_INNER_RATIO` above `SELECTION_RING_INNER_RATIO`) than the selection ring. **Validates: Requirements 29.4, 29.5**

### Property 53: A vehicle is never drawn inside a gap larger than the threshold

*For any* track with generated frame times (consecutive differences drawn both within and beyond `GAP_FACTOR` × `sampleIntervalSeconds`), any `t` strictly between two consecutive frames: the vehicle is absent from `interpolateAt(w, t)` when the difference exceeds the track's `maxGapSeconds`, and present (with position within the bracketing range) otherwise. `createInterpolator(w).sample` returns the same set and values as `interpolateAt`.
Target: `interpolateAt`, `createInterpolator`. **Validates: Requirements 4.14**

### Property 54: A drawn vehicle is on a road
*For any* grid road network (1 to 4 lanes per edge), any tracks with frames on, near and away from the roads, and any time `t`, every vehicle in `interpolateAt` of the guarded window lies inside the network inflated by half the probe spacing (2.5 m), and a vehicle drawn at its own frame time lies inside the network itself.
Target: `createRoadIndex`, `computeTrackGuard`, `interpolateAt`. **Validates: Requirements 30.7** (and 30.1, 30.2)
### Property 55: No vehicle is drawn on an invalid segment or frame
*For any* grid road network, tracks and `t`, a vehicle is absent at a frame time exactly when its frame point is off-road, absent strictly inside any segment the guard marked invalid or any time gap, and every vehicle drawn strictly inside a segment has both endpoints on-road and an implied speed within the cap. The vehicle is drawn again at the next valid frame. `createInterpolator.sample` returns the same vehicles and the same hidden count as `interpolateAtDetailed`.
Target: `computeTrackGuard`, `interpolateAtDetailed`, `createInterpolator`. **Validates: Requirements 30.8** (and 30.4, 30.5)
### Property 56: The guard only removes vehicles; without an index nothing changes
*For any* network, tracks and `t`, a window built without an index has no `guards`, reports 0 hidden and equals the unguarded result, and the guarded result equals the unguarded result with the hidden vehicles removed, values unchanged, drawn plus hidden equal to the unguarded count.
Target: `buildTrackWindow`, `interpolateAtDetailed`, `createInterpolator`. **Validates: Requirements 30.9** (and 30.6)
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
| Low fps with ambient pedestrians on | `decidePedestrians` returns `turnOff` | "Ambient pedestrians turned off to keep playback smooth." and one announcement (23.19); no vehicle reduction on that tick | `PLAYBACK_PEDESTRIANS_AUTO_OFF` (`runId`, `count`, `durationMs`) | unchanged |
| Roads artifact missing or no edge long enough | plan `count` 0 | pedestrian toggle disabled with the 23.11 text | none | unchanged |
| Follow target no longer in the scene | `interpolateAt` omits it | camera stays, mode `free`, "The followed vehicle left the scene." (22.10) | none | unchanged |
| No per-edge metrics for the run | `edgeMetrics` null | edge lists disabled with the 5.5 text (22.21) | none | unchanged |
| No stopped vehicles at the clock time | empty cluster list | "No stopped vehicles at this simulation time." (22.22) | none | unchanged |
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

- **Library and budget.** `fast-check` with the repo's central configuration (`fc.configureGlobal` in `vitest.setup.ts`, 100 runs, seed reported on failure). No property overrides the budget. Each of Properties 1 to 38 and 53 to 56 is one test.
- **Naming.** Each test is named `Property N: <title>` and carries a comment `Feature: 3d-playback, Property N: <property text>` and `Validates: Requirements X.Y`.
- **Location.** Properties 1, 3 to 18 run in `packages/playback/src/*.test.ts` under `pnpm --filter @simtj/playback test` (12.3). Properties 21 to 24 run in `packages/playback/src/*.test.ts` under `pnpm --filter @simtj/playback test` (`clock.property-21`, `icon-class.property-22`, `replay-frame.property-23`, `view-switch.property-24`). Properties 25 to 29 and 31 to 34 run in `packages/playback/src/*.test.ts` (`camera-rig`, `focus-targets`, `pedestrians`, `pedestrian-fallback`, `heading-smooth`, and `camera-mode` for Property 28), and Property 30 in `scene-summary.property-30.test.ts`, all under `pnpm --filter @simtj/playback test`. Properties 35 to 37 run in `vehicle-models.properties-35-37.test.ts` and Property 38 in `pedestrian-appearance.property-38.test.ts`, under the same command. Property 53 runs in `interpolator.property-53.test.ts` and Properties 54 to 56 in `road-guard.property-N.test.ts` (Road_Guard, Requirement 30), under the same command. Property 2 runs in `apps/web/src/features/playback/layers/placement.test.ts`, Property 19 in `logging.test.ts` and Property 20 in `session/live-feed-binding.test.ts` (stubbed App_Event_Bus with `on`, `subscribe` and `get`), under `pnpm --filter @simtj/web test`. The placement test imports `MercatorCoordinate` from `maplibre-gl`. If the v6 ESM build cannot load in the Vitest `jsdom` environment, the test moves to `test:browser`, which is Vitest browser mode in the shell (WS-8).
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
| Camera keys and panel (21.4 to 21.7) | `cameraKeyToAction` table including modifiers and Shift on `+`. No key is mapped by both `keyToAction` and `cameraKeyToAction`. Every key action has a Camera_Panel button with the same effect (assert the same `CameraOp`). The canvas container has `tabindex`, `role="application"`, the accessible name and `aria-describedby` to the key help. Announcements once per action, none on steps (spy on `announce`). Names in both locales. |
| Reduced motion (21.9 to 21.11) | With reduced motion on (system or toggle), a spy map receives only `jumpTo` and `panBy` with `animate: false` for every public controller method, never `easeTo` or `flyTo`. A `matchMedia` `change` event flips the effective value without a remount. The toggle is pressed and disabled while the system setting is on. |
| Camera and clock isolation (21.15) | The clock snapshot, the Label_Bar slot value and the vehicle instance matrices are identical before and after a scripted camera session. The `CameraControllerDeps.clock` type has `snapshot` only. |
| Follow (22.1 to 22.12) | Nearest vehicle by ties on `vehicleId`. A click inside and outside the pick radius. Pan ends follow; rotate and zoom do not. A seek of more than 200 m cuts with `jumpTo`. The target leaving the scene returns to `free` and announces. Reduced motion re-centers at most once per second with an injected `nowMs`. Follow starts only from a user action. |
| Focus (22.13 to 22.22) | "Show busiest area" over the `baseline-real` edge metrics fixture and the committed run chunk: the reason line and the shown value equal the document value for the picked edge. A cluster is picked at a time with stopped vehicles; at a time with none the slowest edge is picked and the reason line names the edge reason, never stopped vehicles. No edge metrics and no cluster disables the button with the 22.21 text. The glide duration is `FOCUS_GLIDE_DURATION_MS` and a spy map sees `jumpTo`, never `easeTo`, under Reduced_Motion. Nothing moves until the button is activated (22.12). Activating an edge target sets `selectedFeature`; a cluster does not. Framing stays inside the bounds. |
| Camera controls and follow (21.17 to 21.22, 22.4 to 22.9) | A spy map: drag orbits, right and Shift drag pan, scroll zooms, double-click calls `centerOn`; `dragPan`, `dragRotate` and `doubleClickZoom` are off and restored on `dispose`. Camera operations work with the clock paused and never call `play`, `pause` or `seek`. A seek or scrub cuts (`jumpTo`), at any distance. A drag ends follow and shows "Resume follow"; zoom does not; "Resume follow" re-enters the same vehicle or hides with the 22.10 announcement. `onFrame` receives the wall delta and speed, and a test with a 16x clock and 16 ms wall frames shows a camera step equal to the 16 ms step, not 256 ms. Presets set the documented pitch, zoom and bearing, "Follow" is disabled with no visible vehicle, and each preset announces once. |
| Pedestrians (23.1 to 23.17) | The plan for a fixture `runId` and the Zona Río roads is byte-identical across two builds and differs for another `runId`. A fake map: the layer id, `renderingMode: '3d'`, 3 `InstancedMesh` objects, `mesh.count` equal to the plan count at 10 and at 300 figures, `renderer.info.render.calls` constant. `onRemove` and two replays leave `renderer.info.memory` at its pre-mount values. Toggle default off, `aria-pressed`, label text visible while on, not shown while off, not mounted in `LIVE` or on error. No pedestrian module imports a traffic module (lint fixture). No storage API is touched by the toggle. The 23.16 and 23.19 announcements fire once. |
| Pedestrian speed and fade (23.25 to 23.27) | At 16x for 10 s of wall time the figure positions change every frame and the `τ` advance equals 4 s, not 160 s. Paused: no change. After a seek the state equals the state at the clock time. Zoom 12 gives opacity 0 and no draw calls, zoom 17 gives opacity 1, the Pedestrian_Label stays visible at zoom 12 with the toggle on. |
| Vehicle models (24) | `vehicle-models.test.ts`: every class has a model and the generic group none; the coach and second city bus share one file; taxis keep their paint; every model draws at its SUMO length with a passenger width in 1.7 to 2.1 m; each class has a distinct size signature (24.7); 1,000 IDs cover every variant. `vehicle-model-library.test.ts` (jsdom): `prepareVehicle` on an in-memory scene for each forward axis puts the nose on `+y`, the base on `z = 0` and the length on the SUMO length; only paint is marked paint and turned white; a rejecting loader is counted as failed and never throws; a shared file is fetched once. `vehicle-layer.models.browser.test.ts` (real WebGL2, injected library): draw calls equal drawn variants × primitives at 10 and 300 vehicles and equal `renderer.info.render.calls`; each vehicle sits in the variant its ID picks; only the paint mesh has an instance colour and all meshes of a variant share one matrix attribute; an unknown type keeps its box; `onRemove` returns memory to zero. |
| Model files (24.10, 25.10, 24.15) | `assets-licences.test.ts`: every shipped GLB has one CC0 row in `LICENSES.md` with an existing evidence file; `models.manifest.json` matches the bytes and SHA-256 on disk; only drawn files are shipped; no Draco, meshopt or KTX2 extension. |
| People and pets (25) | `pedestrian-appearance.test.ts`: 28 people with a Walk clip; a run's subset has 12 people and an adult; appearance is deterministic with speed and stride from the clip; tints are in the palettes, elders grey; about 8% of adults walk a dog and no child does; `awaySideOf` reads `L`/`R`; the plan caps at 600 and counts dogs. `people-library.browser.test.ts` (real WebGL2): a person and the dog load and bake; a red tint on the garments shows red pixels; all 28 people bake; a rejecting loader is counted. |
| Pedestrian fallback loop (23.19, 23.20) | With a fake `raf` and frame times at 15 fps with the layer on: the first tick turns it off, clears the ring buffer and does not change the vehicle count; the next tick with low fps and the layer off applies 6.5. The layer never turns on again without the toggle. |

### Browser and integration tests

- **Alignment (3.5, integration).** Vitest browser mode, Zona Río fixture run (X-08): each vehicle's first-frame position is within 2.0 m of the centerline of the lane in the fixture FCD lane mapping. The distance is computed in metres with the fixture's lane geometry.
- **Terrain surface (14.13, integration).** Browser mode with a local `raster-dem` fixture served through `page.route`, so no paid tiles are needed: every rendered vehicle base height is within 0.5 m of `queryTerrainElevation` at its position (divided by exaggeration, times `TERRAIN_EXAGGERATION`).
- **Accessibility (10.7, 10.11).** A Playwright test of the 3D view with axe-core: zero serious or critical violations, for a `SUCCEEDED` replay and for the WebGL fallback. The same test runs on the Replay 2D controls, legend and disclosure (the map slot is `role="img"`, A-25).
- **Replay 2D fixture test.** In `test:browser` with real MapLibre: the Vehicle_Layer_2D on a blank style replays `fixtures/zona-rio/run-baseline/` (X-08): at the first frame every vehicle feature coordinate equals the decoded frame position, the `REPLAY` label is set and no `LIVE` is possible, and Loop on wraps at the run duration and keeps playing. The composed page with the real `SumoNetworkView` is tested by `web-shell-agent` (X-12) once X-11 merges.
- **Vehicle models over the replay fixture (24.1, 24.4, 24.12).** `integration/vehicle-models.browser.test.tsx`, real MapLibre and WebGL2 over the committed baseline: the models load, every drawn instance is a vehicle of the frame and draw calls stay within the variant meshes; with the loader forced to fail, the boxes draw (one mesh per key) and `PLAYBACK_MODELS_UNAVAILABLE` is logged.
- **People and dogs over the replay fixture (25.1, 25.2, 23.21).** `integration/pedestrians.browser.test.tsx`: at zoom 17 the models are drawn (`drawStats().mode === 'models'`) with no GL error and at least one figure projects inside the viewport through the layer's own camera; renderer memory returns to zero after two toggles; the vehicle matrices are unchanged by the figures.
- **CSP (24.15).** `models/gltf-csp.browser.test.ts`: under a meta CSP with the deployed `connect-src` and `img-src`, the CSP-safe loader loads textured vehicles and people with no violation, and the default loader produces the `connect-src` `blob:` violation that motivates it.
- **Screenshots (supporting material only).** `integration/app-shots.browser.test.tsx`, opt-in with `VITE_SIMTJ_APP_SHOTS=1`, captures two 1600 × 900 views of the real PlaybackView over the fixture to `apps/web/test-results/app-shots/`.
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
| PB-8 | Autoplay and end | A replay reached by page load or by a link opens paused. "Open replay" in the playback view starts playback from 0 at the current speed once the current chunk is decoded and the vehicle models have loaded. No autoplay after a run, results or chunk load failure, or while the system `prefers-reduced-motion` setting is on (10.5). A pause stays paused. `play()` at the end restarts from 0. Amended 2026-12-02: autoplay after "Open replay" moved from the alternative into the decision, because choosing "Open replay" is the user's request to watch the run (`replay/use-open-replay-autoplay.ts`). | Replays open paused for everyone, including after "Open replay" (the earlier choice, superseded 2026-12-02). Autoplay on page load or a link when reduced motion is off. Rejected: playback would start without a user action. |
| PB-9 | Context restore | "Reload 3D view" remounts the map subtree and keeps chunks and clock. | Rebuild the renderer in place on `webglcontextrestored`. |
| PB-10 | Congestion colors | Precomputed per edge with `colorForValue` (and `opacityForValue`) into GeoJSON properties; the paint reads `['get', 'color']` and `['get', 'opacity']`. The level scale is discrete (Requirement 28). | A MapLibre `interpolate` or `step` expression, which would leave the drawn color untested. Zoom-dependent width stays a MapLibre `interpolate` because it is geometry, not data. |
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
| PB-29 | Camera smoothing `dt` (resolved, OQ-1) | The real wall delta capped at `CAMERA_MAX_DT_SECONDS`, never the clock's scaled delta. The follow rate scales with playback speed (`followRateForSpeed`, gentle at 1x, tighter at 16x). The target position is the interpolated vehicle position at the clock time. Seek and scrub cut. The camera stays interactive while paused (A-32). | The scaled simulation delta, as the `game-camera-systems` adapter says. It snaps at 16x and never converges while paused. Rejected by the agreed UX decision. |
| PB-30 | Renderer for the Pedestrian_Layer | Its own `THREE.WebGLRenderer` on the map's `gl`, with `resetState()` before each render, in a separate custom layer. | One shared Three.js host for vehicles and pedestrians. That changes the shipped Vehicle_Layer and couples their disposal. |
| PB-31 | Pedestrian default (resolved, OQ-3) | Off for every Role, session memory only (A-33). | On by default. It adds an unmeasured frame cost and invites reading figures as data. |
| PB-32 | Reduced motion source | System `prefers-reduced-motion` OR the in-module toggle; the toggle can only add reduction (A-37). | An in-module setting that can override the system setting. Rejected: it can undo an accessibility preference. |
| PB-33 | Follow ends on manual drag | A pointer orbit or pan drag, or a pan key or button, returns to `free` and shows "Resume follow"; zoom, keyboard rotate and keyboard tilt keep following (agreed UX; supersedes "orbit keeps following"). | Keep following until Escape. Users then fight the camera when they try to look elsewhere. |
| PB-25 | Follow camera orientation | Behind and above the vehicle, pitch 45 to 60, bearing eased to heading with a rotation-rate cap, no roll, vertical speed and acceleration caps; bearing fixed under Reduced_Motion (supersedes "follow never rotates the bearing"). | A fixed-bearing chase camera, which loses the vehicle at corners. Comfort is verified in the manual check (task 45). |
| PB-26 | Pedestrian speed at 8x and 16x (resolved, OQ-2) | Keep walking with a capped visual speed (`PEDESTRIAN_MAX_VISUAL_SPEED`), never frozen; fade out at overview zoom. | Freeze above 4x. Rejected: a frozen figure reads as a broken scene. |
| PB-27 | Focus entry point | One "Show busiest area" button with a reason line, glide 1.5 s, cut under Reduced_Motion, opt-in only (supersedes the three per-kind lists). | Ranked lists per kind. More choice, more clutter, and a list invites reading it as a leaderboard. |
| PB-28 | Pointer mapping | Drag orbits, right or Shift-drag pans, scroll zooms, double-click centers, through one custom handler. | MapLibre defaults (left drag pans, right drag rotates). Rejected by the agreed UX decision, at the cost of a custom handler (R-23). |
| PB-34 | Study_Area_Bounds source | `NetworkRevision.bboxWgs84` from the network artifact request, else the roads collection extent. The feature reads no bounding box today. | The study-area `boundary`, which needs another request. |
| PB-35 | Focus targets | Whole-run edge metrics for edges, time-local stopped clusters for the current time (A-35). | A time-resolved edge ranking, which needs X-15. |
| PB-23 | Fallback order | Turn the pedestrians off first, reset the frame window, and only then reduce vehicles. The layer never re-enables itself. | Reduce vehicles first. That removes data to keep decoration. |
| PB-24 | Pan keys | Screen-relative "up, down, left, right" (matches MapLibre keyboard pan). | Geographic north-south-east-west, which flips meaning when the bearing is not 0. |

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
| X-15 | `contracts-agent` (optional, not blocking) | Time-sliced per-edge metrics: `EdgeMetrics` per interval (for example 60 s), plus a per-edge `sampleCount` or `sampledSeconds`. `simulation-agent` writes it from SUMO `edgeData` with a period. | 22.14 ranks whole-run averages (A-35). A ranking at the clock time, and a guard against an edge averaged over very few vehicles, need it. Not an edit by this spec. |
| X-16 | `contracts-agent`, `simulation-agent` (optional, not blocking) | An `edgeId` per vehicle in `TrajectoryChunk` frames, or a vehicle-to-edge index artifact. | 22.16 attributes a stopped cluster to an edge only by nearest-edge snapping. Not an edit by this spec. |
| X-17 | `geo-agent` (resolved for sidewalks, P-1; road class still open) | Sidewalk geometry per network revision (`sidewalks.geojson`, manifest role `sidewalks`, DC-46, G-2 and G-3 merged on `feat/3d-playback-sidewalks`). A road class property in the roads artifact (OQ-5, proposal C-2) is still open. | 23.5 walks the sidewalk lines when the revision has them and falls back to offset centerlines otherwise (23.28). The fallback still cannot skip motorway-class edges. |
| X-14 | `web-shell-agent` | The new `playback` catalog keys (section "Message_Catalog keys added") with `es-MX` review, added to the X-05 request. | Shared files, serialized PRs. |
| X-20 | `web-shell-agent` | Shell catalog keys (`es-MX`, `en-US`): `playback.scene.modelsLoading` "Loading 3D models…" / "Cargando modelos 3D…", `playback.scene.ambientPets` "Ambient pets, not simulated: {count}" / "Mascotas ambientales, no simuladas: {count}", and a new value for `playback.pedestrians.label` "Ambient pedestrians and pets, not simulated" / "Peatones y mascotas ambientales, no simulados" (also used by `playback.pedestrians.summary` as its prefix). Until then the first two are held in `scene/scene-catalog.ts` and the label keeps its current text. | 24.11, 25.7, 25.11, A-46 |
| X-21 | `web-shell-agent` | `apps/web/vitest.browser.config.ts` `optimizeDeps.include`: add `three/addons/loaders/GLTFLoader.js`, so a browser test that loads a model never triggers a late dependency re-optimization. The tests pass today without it. | 24, 25 tests |
| X-22 | `infra-agent` (optional, not blocking) | `connect-src` may gain `blob:` (only `blob:`, no host) in `infrastructure/cdk/lib/csp.ts` so GLTFLoader can decode embedded textures with ImageBitmap off the main thread. Not required: the TextureLoader plugin works under today's policy (A-45). | 24.15 |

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
| R-13 | Ambient figures are read as simulated or observed pedestrians. | Default off, the persistent Pedestrian_Label, a separate Scene_Summary line, no value in any metric, the isolation lint (23.8). |
| R-14 | A second Three.js renderer on the shared WebGL context corrupts GL state for the Vehicle_Layer, or the reverse. | `resetState()` in both layers, a browser test that draws both and reads `gl.getError()`, the memory check of 23.21. Fall back to a shared host (PB-30 alternative) if the test fails. |
| R-15 | Single-letter camera keys collide with screen-reader browse keys. | `role="application"` only on the focused canvas container, a button for every operation, a key review with a screen-reader user (OQ-4). |
| R-16 | Follow and focus add camera motion that can cause discomfort. | They start only from a user action, follow turns the bearing at a capped rate with no roll and capped vertical motion, a seek cuts instead of sweeping, the camera uses capped wall time, comfort is checked with people (task 45), Reduced_Motion replaces every ease with a cut. |
| R-17 | An edge with very low average speed over a handful of vehicles ranks as "slowest" and misleads. | The panel labels values as whole-run simulated averages; X-15 adds a sample count so low-sample edges can be filtered. |
