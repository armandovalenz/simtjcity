# Design Document: 3d-sumo-scene

## Overview

`3d-sumo-scene` has four parts that meet in the 3D replay:

1. **Network ground layers.** The playback loads the `NetworkGeometry` artifact (DC-41) of the run's network revision and draws lanes, junction and connection surfaces, lane markings and direction arrows as MapLibre ground layers below the Three.js Vehicle_Layer (Requirements 1 to 4, 12).
2. **Real signal states.** The Runner asks SUMO to write its signal states with the `SaveTLSStates` timed event, decimates them to state changes, and stores them as chunked, gzip, checksummed `SignalStateChunk` objects listed in the result manifest. The playback decodes them and colors one Signal_Head per controlled link from the Simulation_Clock time (Requirements 5 to 10).
3. **Vehicles per class.** The meshes of `3d-playback` stay as the only mesh definitions. This spec adds an assertion over the four classes, the front-bumper placement rule, a lane-alignment test and a legend (Requirement 11).
4. **Motorcycles and buses in the demand story.** `default-demand-1.1.0` adds motorcycles to the default synthetic demand, and the legend states when a run has no transit lines (Requirements 13, 14).

The design changes no behavior of the Simulation_Clock, the Chunk_Loader, the Interpolator or the Label_Bar. Everything pure goes into `packages/playback` (`scene/`), everything with MapLibre, workers or React goes into `apps/web/src/features/playback/scene/`.

### Research findings that shape the design

- **Signal output method (A-01).** The SUMO 1.28 XSD in the project virtualenv (`sumo_data/data/xsd/additional_file.xsd`) lists `timedEvent` types `SaveTLSProgram`, `SaveTLSStates`, `SaveTLSSwitchTimes` and `SaveTLSSwitchStates`, with `source` optional and `dest` required. `tlsstates_file.xsd` defines `tlsState` with `time`, `id`, `programID`, `phase` and `state`, where `state` is one character per controlled link. The Runner already lists additional files in the `.sumocfg` (`sumocfg.py`: `TLS_ADD_FILE`, `EDGEDATA_ADD_FILE`) and takes outputs from files (`fcd.xml`, `edgedata.xml`). A `SaveTLSStates` additional file fits that pattern. TraCI `getRedYellowGreenState` would need a step loop, a client library and coupling to the step clock; it gives the same strings, so it adds cost and no information. Decision: `SaveTLSStates`, decimated in the Runner.
- **State string to link.** Index `i` of a signal state string is the controlled link with `tlsLinkIndex` `i`. NetworkGeometry connections carry `tlsId` and `tlsLinkIndex` (both set or both null, refined in the contract), so a Signal_Head needs no network parse beyond NetworkGeometry.
- **Contract precedent.** `TrajectoryChunk` plus `ResultManifest.trajectoryKeys`, `trajectoryChunks` and `artifactChecksums` is the pattern for chunked, checksummed run artifacts (`packages/contracts/src/run/run.ts`, DC-32). The signal artifact copies it: `signalStateKeys`, `signalStateChunks`, `artifactChecksums`.
- **Geometry loader precedent.** The editor loads `networkGeometry` through the artifact endpoint, checks `MAX_NETWORK_GEOMETRY_BYTES` before `JSON.parse`, parses with `parseContract('NetworkGeometry', …)` and falls back to `roads.geojson` with the `editor.network.simplifiedNote` text (2d-editor Requirement 26). The playback cannot import the editor, so it reimplements the same steps over the shared contract (Requirement 4).
- **Lane width on the ground.** A MapLibre `line-width` is a screen quantity and a zoom-only interpolation cannot carry a per-feature width in meters. Polygons built in meters on the ground give exact lane width at every zoom and in pitched views. Decision: lane and junction fills are polygons built in Playback_Core (A-06).
- **Layer ordering.** MapLibre draws layers in style order and the Three.js custom layer draws where it is inserted. Fill, line, symbol and circle layers of `scene-` ids are inserted before the building and label layers and the custom Vehicle_Layer is added last (`maplibre-source-wiring`, `maplibre-threejs-overlay`).
- **Signal updates.** Symbol layers with an SDF icon and a feature-state expression for `icon-color` and `icon-image` selection by state update without re-uploading the source. `promoteId` on `headId` makes feature state addressable (`maplibre-source-wiring`).

## Architecture

```mermaid
flowchart LR
  subgraph Runner["containers/sumo-runner (simulation-agent)"]
    SUMO["sumo process<br/>fcd.xml, edgedata.xml,<br/>tls-states.xml"]
    DEC["Signal_Decimator<br/>+ chunker (signals.py)"]
    MAN["manifest.py<br/>signalStateKeys,<br/>inputSummary"]
    SUMO --> DEC --> MAN
  end
  subgraph S3["Artifact_Bucket (existing prefix)"]
    SC["signal-states-NNNN.json.gz"]
    NG["network-geometry.json"]
    TJ["trajectory chunks"]
  end
  MAN --> SC
  subgraph Svc["services/simulation"]
    VAL["manifest validator"]
    RES["GET /runs/{id}/results<br/>+ presign signal keys"]
  end
  SC --> VAL --> RES
  subgraph Web["apps/web playback"]
    GL["geometry-loader + worker"]
    SL["signal chunk loader<br/>(verify, decode, cache 4)"]
    CORE["packages/playback scene/<br/>surfaces, markings, arrows,<br/>heads, timeline, mode"]
    LAY["MapLibre ground layers<br/>scene-*"]
    VL["Vehicle_Layer (3d-playback)"]
    CLK["Simulation_Clock (3d-playback)"]
  end
  NG --> GL --> CORE --> LAY
  RES --> SL --> CORE
  CLK --> CORE
  TJ --> VL
  LAY --> VL
```

### Open-scene sequence

```mermaid
sequenceDiagram
  participant U as User
  participant P as PlaybackView
  participant G as geometry-loader
  participant W as scene worker
  participant L as signal loader
  participant M as MapLibre
  U->>P: open run (Replayable_Run)
  P->>G: load networkGeometry(networkRevisionId)
  alt NOT_FOUND
    G-->>P: absent
    P->>M: Simplified_Roads_Layer + Fallback_Note
  else found
    G->>W: bytes (size checked)
    W->>W: parseContract, build surfaces, markings, arrows, heads
    W-->>P: GeoJSON collections + counts
    P->>M: add scene-* sources and layers (before buildings)
    P->>M: add Vehicle_Layer (last)
  end
  P->>L: plan chunks from manifest.signalStateChunks
  loop each rendered frame
    P->>L: simTime from Simulation_Clock
    L-->>P: states per tls (Signal_Timeline) or POLES_ONLY
    P->>M: setFeatureState for changed heads only
  end
```

### Scene mode state

```mermaid
stateDiagram-v2
  [*] --> ABSENT: no NetworkGeometry
  [*] --> POLES_ONLY: signalStateKeys absent
  [*] --> NO_SIGNALS: signalStateKeys empty
  [*] --> STATES: signalStateKeys non-empty
  STATES --> POLES_ONLY: checksum or contract failure
  POLES_ONLY --> POLES_ONLY
```

### Module layout

```
packages/playback/src/scene/                        (3d-agent, pure, no DOM)
  local-meters.ts        equirectangular meters <-> degrees around an origin
  lane-surface.ts        Lane_Surface_Builder (lane, junction, connection polygons)
  markings.ts            Marking_Builder
  arrows.ts              Arrow_Builder
  signal-heads.ts        Signal_Head_Builder
  signal-color.ts        Signal_Color_Map, Head_Appearance table
  signal-decoder.ts      decode SignalStateChunk -> typed columns
  signal-timeline.ts     Signal_Timeline lookup and changed-heads diff
  scene-mode.ts          deriveSceneMode, transit message function
  legend.ts              Vehicle_Class_Legend model over Vehicle_Grouper
  build-scene.ts         NetworkGeometry -> SceneCollections (GeoJSON-shaped plain objects)
  constants.ts           SCENE_LAYER_IDS, asphalt and marking colors, zoom thresholds
apps/web/src/features/playback/scene/              (3d-agent)
  geometry-loader.ts     artifact fetch, size check, worker call, fallback decision
  geometry.worker.ts     parseContract + build-scene in a Web Worker
  scene-layers.ts        add/remove sources and layers, ordering, style reload
  signals-controller.ts  chunk plan, verify, decode, feed Signal_Timeline, setFeatureState
  SceneControls.tsx      the three layer switches
  VehicleClassLegend.tsx legend + No_Transit_Note + Transit_Hint
  SceneNotes.tsx         Fallback_Note, Signals_Unavailable_Note, errors
  scene-messages.ts      catalog key list (values are requested from web-shell-agent)
containers/sumo-runner/src/simtj_runner/            (simulation-agent)
  signals.py             parse tls states, Signal_Decimator, chunker, writer
  sumocfg.py             TLS_STATES_ADD_FILE and tls-states.add.xml builder
services/simulation/src/                           (simulation-agent)
  manifest validation and results presign additions
packages/contracts/src/                             (contracts-agent)
  run/signal-state-chunk.ts, run/run.ts, run/run-documents.ts, constants/signals.ts,
  constants/default-demand.ts, python mirror, fixtures
packages/demand/src/simtj_demand/                   (geo-agent)
  default_assumptions.py (1.1.0), allocation.py (class split), default_request.py
```

## Components and Interfaces

### Local meters (`local-meters.ts`)

```ts
export interface LocalFrame { readonly lon0: number; readonly lat0: number;
  readonly metersPerDegLon: number; readonly metersPerDegLat: number }
export function localFrame(lon0: number, lat0: number): LocalFrame;
export function toLocal(f: LocalFrame, p: readonly [number, number]): readonly [number, number];
export function toLngLat(f: LocalFrame, xy: readonly [number, number]): readonly [number, number];
```

`metersPerDegLat = 111_320`, `metersPerDegLon = 111_320 * cos(lat0 in radians)`. The frame origin is the first vertex of the lane being offset. Used only inside Playback_Core builders; the output is WGS84 again, so no local x/y leaves the module (Requirement 4 criterion 5).

### Lane_Surface_Builder (`lane-surface.ts`, Requirements 1.1 to 1.5, 1.7, 1.8)

```ts
export type SurfaceKind = 'lane' | 'junction' | 'connection';
export interface LaneSurface { readonly featureId: string; readonly kind: SurfaceKind;
  readonly sourceId: string; readonly motor: boolean;
  readonly ring: readonly (readonly [number, number])[] }   // closed, WGS84
export function offsetPolyline(line: readonly Pos[], halfWidthMeters: number): Pos[]; // left side, mitred, bounded miter
export function laneSurface(lane: NetworkLane): LaneSurface;
export function connectionSurface(c: NetworkConnection, fromLane: NetworkLane): LaneSurface;
export function junctionSurface(j: NetworkJunction): LaneSurface | null;
export function isMotorLane(allow: readonly SumoVehicleClass[]): boolean;
```

`offsetPolyline` offsets each segment by the normal, joins consecutive offset segments at their intersection, and caps the mitre length at 2 × half width (bevel beyond), so that tight bends do not spike. A lane ring is `left(shape) ++ reverse(right(shape)) ++ first`. `isMotorLane` is true when `allow` holds at least one class outside the fixed non-motor set of Requirement 1 criterion 5. A connection surface uses the width of its `fromLane`, so the road looks continuous. A junction with `shape` null returns `null` (Requirement 1 criterion 4).

### Marking_Builder and Arrow_Builder (`markings.ts`, `arrows.ts`, Requirement 2)

```ts
export interface LaneMarking { readonly featureId: string; readonly edgeId: string;
  readonly style: 'solid' | 'dashed'; readonly line: readonly Pos[] }
export function edgeMarkings(motorLanesOfEdge: readonly NetworkLane[]): LaneMarking[];
export type ArrowVariant = 'straight' | 'left' | 'right' | 'mixed';
export interface DirectionArrow { readonly featureId: string; readonly laneId: string;
  readonly variant: ArrowVariant; readonly position: Pos; readonly bearingDeg: number }
export function laneArrow(lane: NetworkLane, outgoing: readonly NetworkConnection[]): DirectionArrow;
export function arrowVariant(directions: readonly ConnectionDirection[]): ArrowVariant;
```

Lanes of one edge are sorted by `index`; lane 0 is the rightmost. The right outer boundary is the right offset of lane 0 by half its width, the left outer boundary is the left offset of the last lane, and the boundary between lane `i` and `i+1` is the left offset of lane `i` (and, by construction, the right offset of lane `i+1` when widths are equal). With `n` motor lanes the builder returns `n + 1` markings: two `solid` and `n - 1` `dashed`. Markings between a motor lane and a non-motor lane count as outer boundaries of the motor group. The arrow position is at 70 % of the polyline length measured along the lane (midpoint when the lane is under 20 m); the bearing is that of the containing segment (clockwise from north, degrees in [0, 360)). `arrowVariant` maps `s` to straight, `l`, `L` and `t` to left, `r`, `R` to right, and any mix to `mixed`; no outgoing connection gives `straight`.

### Signal_Head_Builder and Signal_Color_Map (`signal-heads.ts`, `signal-color.ts`, Requirement 9)

```ts
export interface SignalHead { readonly headId: string; readonly tlsId: string; readonly tlsLinkIndex: number;
  readonly fromLaneId: string; readonly position: Pos; readonly bearingDeg: number }
export function buildSignalHeads(g: Pick<NetworkGeometry, 'lanes' | 'connections'>): SignalHead[];
export type Appearance = 'red' | 'yellow' | 'green' | 'off' | 'unknown';
export interface AppearanceStyle { readonly color: `#${string}`; readonly shape: 'square' | 'triangle' | 'circle' | 'ring' | 'diamond' }
export const APPEARANCE_STYLES: Readonly<Record<Appearance, AppearanceStyle>>;
export function appearanceOf(stateChar: string): Appearance;
```

The head position is the last point of the `fromLane` shape, moved by `halfWidth + 0.8 m` to the right of the travel bearing, then moved back along the lane by `1.5 m × rank`, with `rank` the 0-based order of the head among heads of the same `fromLaneId` sorted by `tlsLinkIndex`. Heads are deduplicated by (`tlsId`, `tlsLinkIndex`): when two connections share a link index (one link, several target lanes), the first connection in document order wins. `appearanceOf` follows Requirement 9 criterion 3; a string that is not exactly one character gives `unknown`.

Colors are chosen to reach at least 3:1 against `#202124`: red `#E53935`, yellow `#FDD835`, green `#43A047`, off `#9E9E9E`, unknown `#BDBDBD`. A unit test computes the contrast ratio of the five colors (Requirement 17 criterion 6). Shapes follow Requirement 9 criterion 4.

### Signal decoder and Signal_Timeline (`signal-decoder.ts`, `signal-timeline.ts`, Requirement 8)

```ts
export interface DecodedSignalChunk { readonly runId: string; readonly networkRevisionId: string;
  readonly chunkIndex: number; readonly startSeconds: number; readonly endSeconds: number;
  readonly signals: ReadonlyMap<string, DecodedSignal> }
export interface DecodedSignal { readonly linkCount: number; readonly initial: string;
  readonly times: Float64Array; readonly states: readonly string[] }
export type SignalDecodeResult =
  | { ok: true; chunk: DecodedSignalChunk }
  | { ok: false; category: 'PLAYBACK_SIGNAL_CHUNK_INVALID'; reason: 'CONTRACT' | 'RUN_MISMATCH' | 'NETWORK_MISMATCH' | 'UNKNOWN_TLS' };
export function decodeSignalChunk(input: unknown, expected: { runId: string; networkRevisionId: string; knownTlsIds: ReadonlySet<string> }): SignalDecodeResult;
export function stateAt(sig: DecodedSignal, t: number): string;          // binary search, last change with time <= t
export function statesAt(chunk: DecodedSignalChunk, t: number): ReadonlyMap<string, string>;
export function diffHeads(prev: ReadonlyMap<string, Appearance>, next: ReadonlyMap<string, Appearance>): readonly { headId: string; appearance: Appearance }[];
```

`stateAt` is a pure function of the chunk and `t`, so the timeline has no memory and seeks, steps and loops need no special case (Requirement 8 criterion 10). `diffHeads` returns only changed heads, which `signals-controller.ts` passes to `map.setFeatureState` (Requirement 8 criterion 8).

### Mode and transit message functions (`scene-mode.ts`, Requirements 10, 13)

```ts
export type SceneMode = 'STATES' | 'POLES_ONLY' | 'NO_SIGNALS' | 'ABSENT';
export function deriveSceneMode(i: { geometry: 'present' | 'absent'; signalStateKeys: readonly string[] | undefined;
  signalsVerified: boolean }): SceneMode;
export type TransitMessage = 'noTransitLines' | 'transitUndetermined' | 'transitNoBusRan' | 'none';
export function transitMessage(i: { transitRouteCount: number | undefined; busVehiclesSeen: boolean }): TransitMessage;
```

`deriveSceneMode`: geometry absent gives `ABSENT`; `signalStateKeys` undefined gives `POLES_ONLY`; empty gives `NO_SIGNALS`; non-empty gives `STATES` only when `signalsVerified` is true for the needed chunks, else `POLES_ONLY`. `transitMessage`: count 0 gives `noTransitLines`; count undefined and no bus seen gives `transitUndetermined`; count greater than 0 and no bus seen gives `transitNoBusRan`; otherwise `none`. A bus seen with count 0 gives `none` (the data is contradictory, the vehicles are real, and a log category `PLAYBACK_TRANSIT_INCONSISTENT` is written once).

### Vehicle legend (`legend.ts`, Requirement 11.6 to 11.8)

```ts
export interface LegendRow { readonly key: GroupKey; readonly labelKey: MessageKey; readonly color: `#${string}`; readonly count: number }
export function buildLegend(groups: VehicleGroups): readonly LegendRow[];
```

Rows come from `groupVehicles` (3d-playback), so counts are the grouper's counts by construction, in `RENDERED_VEHICLE_TYPES` order, generic last, and only for groups with at least one member.

### Scene builder (`build-scene.ts`)

```ts
export interface SceneCollections { readonly surfaces: FeatureCollection; readonly markings: FeatureCollection;
  readonly arrows: FeatureCollection; readonly heads: FeatureCollection;
  readonly counts: { lanes: number; motorLanes: number; connections: number; junctions: number; heads: number; signalizedJunctions: number } }
export function buildScene(g: NetworkGeometry): SceneCollections;
```

`buildScene` is deterministic: it iterates arrays in document order and sorts only where this design says so. Feature ids are the source ids (`laneId`, `junctionId`, connection `id`, `headId`) and `promoteId` is `featureId`.

### Geometry loader and worker (`geometry-loader.ts`, `geometry.worker.ts`, Requirements 3 and 4)

`loadSceneGeometry({ projectId, areaId, networkRevisionId, runNetworkRevisionId, correlationId })` calls the artifact endpoint through the Api_Client, fetches the presigned URL without credentials, rejects bodies above `MAX_NETWORK_GEOMETRY_BYTES` from `Content-Length` and again from the byte length read, and posts the `ArrayBuffer` (transferred) to the worker. The worker decodes UTF-8, parses JSON, validates with `parseContract('NetworkGeometry', …)`, checks `networkRevisionId`, runs `buildScene`, and posts the four collections as JSON strings plus counts and timings. Results are a discriminated union: `{ kind: 'ready' }`, `{ kind: 'absent' }` (the endpoint or the object answered `NOT_FOUND`), `{ kind: 'invalid' }` or `{ kind: 'failed', correlationId }`. The Fallback_Note and fallback roads follow from `absent` and `invalid` (Requirements 3.1, 4.2). `areaId` is taken from the Playback_Route context (A-14).

### Scene layers (`scene-layers.ts`, Requirement 12)

Source ids: `scene-surfaces`, `scene-markings`, `scene-arrows`, `scene-heads` (all GeoJSON, `promoteId: 'featureId'`). Layer ids and order, bottom to top:

| Order | Layer id | Type | Source | Paint or layout |
|---|---|---|---|---|
| 1 | `scene-surface-lane` | fill | `scene-surfaces`, filter `kind` lane or connection, `motor` true | `fill-color #202124`, `fill-opacity 1` |
| 2 | `scene-surface-aux` | fill | `scene-surfaces`, filter lane with `motor` false | `fill-color #3C4043` |
| 3 | `scene-surface-junction` | fill | `scene-surfaces`, filter `kind` junction | `fill-color #202124` |
| 4 | `scene-marking-solid` | line | `scene-markings`, `style` solid, `minzoom 17` | `line-color #FFFFFF`, width by `interpolate exponential 2` so that it equals 0.15 m at the map latitude |
| 5 | `scene-marking-dashed` | line | `scene-markings`, `style` dashed, `minzoom 17` | same, `line-dasharray [3, 3]` |
| 6 | `scene-arrows` | symbol | `scene-arrows`, `minzoom 17` | SDF icon by `variant`, `icon-rotate` from `bearingDeg`, `icon-rotation-alignment map`, `icon-pitch-alignment map`, `icon-allow-overlap true`, `icon-color #FFFFFF` |
| 7 | `scene-heads` | symbol | `scene-heads`, `minzoom 16` | SDF icon by feature state `appearance`, `icon-color` by feature state, `icon-pitch-alignment viewport` |
| 8 | `vehicle-layer` | custom (Three.js) | none | 3d-playback, added last |

The scene inserts layers 1 to 7 before the first layer that is a building extrusion or a base-map symbol layer (the `beforeId` search of the `Building_Layer`), and adds the Vehicle_Layer after them. `removeScene(map)` removes layers then sources in reverse order and is idempotent. After a `styledata` event that removed the sources, `ensureScene(map)` re-adds them. The marking width uses the meters-per-pixel at the map center latitude and is a zoom-only expression; the width of 0.15 m is cosmetic and its latitude error is recorded in the PERFORMANCE report as not a requirement.

The three user switches (Requirement 17.2) toggle `visibility` of layers 1 to 5 ("Lanes and markings"), 6 ("Direction arrows") and 7 ("Traffic signals"); they change nothing else.

### Signals controller (`signals-controller.ts`, Requirements 8 to 10)

State: `mode`, `cache` (at most 4 `DecodedSignalChunk`, evicting the farthest chunk from the playhead), `appearances` (`Map<headId, Appearance>`). On each rendered frame with simulation time `t`: compute the needed chunk indices from `manifest.signalStateChunks` with the 3d-playback `planChunks` function (current, next 60 s and seek target), start missing loads, then for decoded chunks covering `t` compute `statesAt`, map each head to its appearance (`state[tlsLinkIndex]`, `unknown` out of range) and call `diffHeads`. Loading reuses the 3d-playback chunk worker (SHA-256, `DecompressionStream`, transferables) through a parameterized `kind: 'trajectory' | 'signal'` so no second worker exists. A checksum or contract failure sets `mode` to `POLES_ONLY`, writes the error through the shell Error_Presenter, and leaves the clock running.

In `POLES_ONLY` every head gets the `unknown` appearance once and nothing animates. In `NO_SIGNALS` the heads source is empty. In `ABSENT` the signals layer is not added.

### Playback integration

- `PlaybackView` renders `SceneControls`, `SceneNotes` and `VehicleClassLegend` in the existing control column and adds the Signal_Summary_Line, the lane count line and the legend counts to `SceneSummary` through the existing `scene-summary.ts` model, extended additively.
- The Vehicle_Layer places the mesh so that the frame position is its front face (Requirement 11.3). `placement.ts` gets `offsetForwardMeters = -length / 2` applied along the heading before the Mercator conversion, so a mesh centered on its own origin sits behind the reported position. This is the only change to the existing Vehicle_Layer.
- The Label_Bar, the clock, the chunk planner and the performance fallback are unchanged.

### Runner (`signals.py`, `sumocfg.py`, `pipeline.py`, `manifest.py`; Requirements 6 and 7)

```python
TLS_STATES_ADD_FILE: Final[str] = "tls-states.add.xml"
TLS_STATES_OUTPUT_FILE: Final[str] = "tls-states.xml"

def tls_states_additional(tls_ids: Sequence[str] | None) -> bytes: ...   # canonical XML, one timedEvent
def iter_tls_states(path: Path) -> Iterator[TlsRow]: ...                  # streaming iterparse
def decimate(rows: Iterable[TlsRow], *, signals: Mapping[str, int]) -> dict[str, SignalChanges]: ...
def chunk_signals(changes, *, run_id, network_revision_id, duration, chunk_seconds, bounds) -> list[dict]: ...
def write_signal_chunks(chunks, out_dir) -> list[WrittenArtifact]: ...    # canonical JSON + fixed-header gzip
```

`TlsRow` is `(time: float, tls_id: str, state: str)`. `decimate` keeps, per signal, the first row (initial state at time 0) and every row whose `state` differs from the last kept state. `chunk_signals` cuts the change lists at multiples of `chunk_seconds`, writes into each chunk the state in force at its `startSeconds` as `initial`, and emits one Signal_Change_List for every signalized junction of the network in every chunk (Requirement 6.9). The signalized junction ids and link counts come from the candidate `net.xml` through `sumolib` (not from NetworkGeometry), and the manifest validator cross-checks them against the NetworkGeometry of the revision (Requirement 7.3). The `.sumocfg` builder adds `TLS_STATES_ADD_FILE` to `INPUT_FILE_ORDER` after `TLS_ADD_FILE` and to the `additional-files` list only when present, so the header checksum covers it.

`tls_states_additional(None)` writes `<timedEvent type="SaveTLSStates" dest="tls-states.xml"/>` (source omitted). A real-binary test (task 3.1) decides whether source-less output covers all signals; if not, the function is called with the list of ids and writes one `timedEvent` per signal with `dest="tls-states-<n>.xml"` (n by sorted id), and `iter_tls_states` reads the files in that order.

### Simulation service (Requirement 7)

`services/simulation` validators add the checks of Requirement 7.2 and 7.3 to the manifest validation that already verifies trajectory and edge-metric artifacts, and the results handler adds `signalStateKeys` to the presigned URL list. `inputSummary` is written by the Runner (transit routes counted from the applied patch set files) and validated against the Contract.

### Contracts (Requirement 5)

```ts
export const SIGNAL_STATE_CHARS = CONNECTION_STATES;            // reuse NetworkGeometry link states
const SignalChangeSchema = z.strictObject({ t: boundedNumber(0, 'MAX_RUN_DURATION_SECONDS'), state: SignalStateStringSchema });
const SignalChangeListSchema = z.strictObject({ tlsId: SumoIdSchema, linkCount: boundedInt(1, 'MAX_TLS_LINK_INDEX_PLUS_ONE'),
  initial: SignalStateStringSchema, changes: boundedArray(SignalChangeSchema, 'MAX_SIGNAL_CHANGES_PER_CHUNK') });
export const SignalStateChunkSchema = z.strictObject({ schemaVersion: schemaVersionField('SignalStateChunk'),
  runId: ID_SCHEMAS.run, networkRevisionId: ID_SCHEMAS.net, chunkIndex: boundedInt(1, 'MAX_SIGNAL_STATE_KEYS'),
  startSeconds: z.number().min(0), endSeconds: z.number().positive(),
  signals: boundedArray(SignalChangeListSchema, 'MAX_SIGNALS_PER_CHUNK') }).superRefine(/* Requirement 5.2, 5.3 */);
```

Refinements (each with a Python twin in `refinements.py`): `endSeconds` greater than `startSeconds`; per signal `initial.length === linkCount`; every change `state.length === linkCount`, `t` strictly increasing and inside (`startSeconds`, `endSeconds`], each state different from the previous; `tlsId` unique per chunk (`DUPLICATE`); characters in `CONNECTION_STATES`. The `ResultManifest` refinements add: each `signalStateKeys` key is unique and has a matching `artifactChecksums` entry; `signalStateChunks` has one entry per key, `chunkIndex = position + 1`, ordered, non-overlapping, within `durationSeconds`.

### Demand (`default_assumptions.py`, `allocation.py`; Requirement 14)

`DEFAULT_ASSUMPTIONS` becomes a mapping keyed by `assumptionsVersion` with the `default-demand-1.0.0` row unchanged and a new `default-demand-1.1.0` row whose `vehicle_class_split` is `{"passenger": 0.87, "motorcycle": 0.05, "truck": 0.08}` (stored as integer per-mille 870, 50, 80 to avoid float rounding in the largest-remainder). `split_by_class(volume, split_permille)` returns integer volumes by the largest-remainder method; ties go to the earlier class in the order `passenger`, `motorcycle`, `truck`. `build_default_request` reads the table by the requested `assumptionsVersion`, and the default stays `DEFAULT_DEMAND_ASSUMPTIONS_VERSION` from the contracts constant. The existing "no motorcycle" rule (synthetic-demand Requirement 16 criterion 8) is lifted for `1.1.0` only; the `1.0.0` table still emits only `passenger` and `truck`.

## Data Models

### SignalStateChunk (gzip JSON object, canonical form)

```json
{
  "schemaVersion": "1.0.0",
  "runId": "run-0123456789ab",
  "networkRevisionId": "net-0123456789ab",
  "chunkIndex": 1,
  "startSeconds": 0,
  "endSeconds": 600,
  "signals": [
    { "tlsId": "J12", "linkCount": 8, "initial": "GGggrrrr",
      "changes": [ { "t": 32, "state": "yyyyrrrr" }, { "t": 35, "state": "rrrrGGgg" } ] }
  ]
}
```

S3 key: under the run results prefix of `docs/DATA_MODEL.md`, `signal-states-0001.json.gz`, `signal-states-0002.json.gz`, and so on, built by the Key_Builder from `runId` and `chunkIndex` (contracts-agent adds the builder with the contract).

### ResultManifest additions

```json
{
  "signalStateKeys": ["…/signal-states-0001.json.gz"],
  "signalStateChunks": [ { "chunkIndex": 1, "startSeconds": 0, "endSeconds": 600 } ],
  "inputSummary": { "transitRouteCount": 0, "signalizedJunctionCount": 12 },
  "artifactChecksums": [ { "s3Key": "…/signal-states-0001.json.gz", "checksum": "sha256:…" } ]
}
```

All three new fields are optional. Absent `signalStateKeys` means not recorded, empty means exported with no signalized junction (Requirement 5.5).

### Scene collections (in memory)

Surface feature properties: `featureId`, `kind`, `sourceId`, `motor`. Marking: `featureId`, `edgeId`, `style`. Arrow: `featureId`, `laneId`, `variant`, `bearingDeg`. Head: `featureId` (equal to `headId`), `tlsId`, `tlsLinkIndex`, `fromLaneId`, `bearingDeg`. The feature state of a head is `{ appearance }`.

### Message_Catalog keys (`playback` namespace, requested from web-shell-agent)

| Key | en-US | es-MX |
|---|---|---|
| `playback.scene.fallbackNote` | Simplified view: this network revision does not include the SUMO geometry | Vista simplificada: esta revisión de red no incluye la geometría de SUMO |
| `playback.scene.roadsUnavailable` | The road network could not be loaded. | No se pudo cargar la red vial. |
| `playback.scene.geometryInvalid` | The network data is invalid. | Los datos de la red no son válidos. |
| `playback.scene.signalsUnavailable` | Signal states are not available for this run. | Los estados de los semáforos no están disponibles para esta corrida. |
| `playback.scene.noSignals` | This network has no traffic signals. | Esta red no tiene semáforos. |
| `playback.scene.signalsLoading` | Loading signal states | Cargando estados de semáforos |
| `playback.scene.signalChecksum` | Signal data failed verification. | Los datos de semáforos no pasaron la verificación. |
| `playback.scene.signalInvalid` | Signal data is invalid. | Los datos de semáforos no son válidos. |
| `playback.scene.signalSummary` | Signals: {red} red, {yellow} yellow, {green} green, {off} off, {unknown} unknown | Semáforos: {red} en rojo, {yellow} en amarillo, {green} en verde, {off} apagados, {unknown} sin estado |
| `playback.scene.laneSummary` | {lanes} lanes on {junctions} intersections | {lanes} carriles en {junctions} intersecciones |
| `playback.scene.schematicHeads` | Signal heads are drawn at the stop line of each controlled lane. | Los semáforos se dibujan en la línea de alto de cada carril controlado. |
| `playback.scene.simulatedNote` | Simulated vehicles and signals over synthetic demand, not observed traffic. | Vehículos y semáforos simulados sobre demanda sintética, no tráfico observado. |
| `playback.scene.switchLanes` | Lanes and markings | Carriles y marcas |
| `playback.scene.switchArrows` | Direction arrows | Flechas de dirección |
| `playback.scene.switchSignals` | Traffic signals | Semáforos |
| `playback.scene.legendTitle` | Vehicles | Vehículos |
| `playback.scene.noTransit` | There are no transit lines in this scenario. | No hay líneas de transporte en este escenario |
| `playback.scene.transitUndetermined` | Transit lines could not be determined for this run. | No se pudo determinar las líneas de transporte de esta corrida. |
| `playback.scene.transitNoBus` | This scenario has transit lines, but no bus ran in the simulated window. | Este escenario tiene líneas de transporte, pero ningún autobús circuló en la ventana simulada. |
| `playback.scene.transitHint` | Add a transit line in the editor: choose the New bus route tool. | Agrega una línea de transporte en el editor: elige la herramienta Nueva ruta de autobús. |
| `playback.scene.transitHintLink` | Open the editor | Abrir el editor |
| `playback.scene.headAppearance.{red,yellow,green,off,unknown}` | red, yellow, green, off, no state | rojo, amarillo, verde, apagado, sin estado |

The `en-US` values of `fallbackNote` and `geometryInvalid` equal the editor values, so users see one wording across views. Banned wording is checked by the existing catalog test.

### Constants (Playback_Core `scene/constants.ts`)

`ASPHALT_COLOR '#202124'`, `AUX_LANE_COLOR '#3C4043'`, `MARKING_COLOR '#FFFFFF'`, `MARKING_MIN_ZOOM 17`, `ARROW_MIN_ZOOM 17`, `HEAD_MIN_ZOOM 16`, `HEAD_OFFSET_METERS 0.8`, `HEAD_RANK_SPACING_METERS 1.5`, `ARROW_POSITION_FRACTION 0.7`, `ARROW_SHORT_LANE_METERS 20`, `SIGNAL_PREFETCH_SECONDS 60`, `SIGNAL_CACHE_CAPACITY 4`, `MITRE_LIMIT_FACTOR 2`. Values that come from measurement (zoom thresholds, sizes) are marked hypotheses and are replaced by `PERFORMANCE.md` numbers.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Lane polygons are closed, have the lane width and contain the centerline

For any lane `shape` of 2 to 100 positions inside the Tijuana latitude range and any `widthMeters` from 1.0 to 6.0, `laneSurface` returns a ring whose first and last positions are equal, whose area is within 5 % of the lane length multiplied by `widthMeters`, and that contains every vertex of the `shape` inside or on its boundary (within 1 cm).

**Validates: Requirements 1.2, 1.7, 1.8**

### Property 2: Markings count matches the motor lanes

For any edge with 1 to 6 motor lanes of generated widths and indexes, `edgeMarkings` returns exactly `n + 1` markings, of which exactly 2 are `solid` and `n - 1` are `dashed`.

**Validates: Requirements 2.1, 2.6**

### Property 3: Arrow bearing follows the lane

For any lane with at least 2 shape positions, `laneArrow` returns a position on the lane and a `bearingDeg` in [0, 360) equal, within 1e-6 degrees, to the bearing of the shape segment that contains that position.

**Validates: Requirements 2.3, 2.7**

### Property 4: Signal decimation and chunking reproduce SUMO's states exactly

For any sequence of `(time, tlsId, state)` rows over several signals (states over `rGgyuo`, times from 0 in steps of 1 second, constant `linkCount` per signal) and any `chunk_seconds`, `decimate` followed by `chunk_signals` yields chunks such that, for every signal and every input time, the state from `initial` plus the changes of the chunk containing that time equals the input state at that time; no change has a state equal to the previous state of its signal; the number of changes is at most the number of input rows; and every chunk holds exactly one entry for every signal.

**Validates: Requirements 6.3, 6.4, 6.9, 6.10, 6.11**

### Property 5: A manifest with signal keys is accepted if and only if checksums and ranges are consistent

For any generated result manifest with `signalStateKeys`, `signalStateChunks` and `artifactChecksums` (with keys randomly missing, duplicated or mismatched, and ranges randomly unordered, overlapping or beyond `durationSeconds`), the manifest validator accepts the manifest if and only if every key has a matching checksum entry and the ranges are ordered, non-overlapping and within `durationSeconds`.

**Validates: Requirements 5.4, 7.7**

### Property 6: The Signal_Timeline equals the reference step function and has no history

For any decoded signal chunk, any signal and any time `t` inside the chunk, `stateAt` equals the state of the last change with time at or before `t` (or `initial`), as computed by a reference step function over the raw rows; and for any sequence of seek and advance operations that ends at `t`, the states returned equal those of a single lookup at `t`.

**Validates: Requirements 8.1, 8.9, 8.10**

### Property 7: SignalStateChunk round trip and decode preservation

For any valid SignalStateChunk value, serializing to canonical JSON, parsing in TypeScript, serializing again and parsing in Python yields an equal value, and decoding with `decodeSignalChunk` preserves every `tlsId`, `initial`, change time and change state.

**Validates: Requirements 5.9, 8.11**

### Property 8: The Signal_Color_Map is total and distinct

For any character of the SUMO link-state set, `appearanceOf` returns exactly one Appearance, and for all pairs of distinct Appearance values the pair (color, shape) differs.

**Validates: Requirements 9.3, 9.4, 9.8**

### Property 9: A Signal_Head shows the state character at its link index

For any NetworkGeometry with traffic-light connections and any signal state strings, the appearance of the Signal_Head `<tlsId>:<tlsLinkIndex>` equals `appearanceOf(state[tlsLinkIndex])` when the index is below the string length, equals `unknown` otherwise, and the `headId` values are unique.

**Validates: Requirements 9.1, 9.9, 9.10**

### Property 10: The scene mode is total and `STATES` needs every condition

For any combination of geometry (present, absent), `signalStateKeys` (absent, empty, non-empty) and `signalsVerified` (true, false), `deriveSceneMode` returns exactly one mode, and returns `STATES` only when geometry is present, `signalStateKeys` is non-empty and `signalsVerified` is true.

**Validates: Requirements 10.1, 10.2, 10.4, 10.5, 10.6**

### Property 11: Legend counts equal the Vehicle_Grouper counts

For any list of visible vehicles with generated `vehicleType` values, `buildLegend` returns one row per non-empty group with the same count as `groupVehicles`, and the counts sum to the number of visible vehicles.

**Validates: Requirements 11.6, 11.7, 11.8**

### Property 12: The transit message is total and the No_Transit_Note needs a count of zero

For any combination of `transitRouteCount` (absent, 0, positive) and `busVehiclesSeen` (true, false), `transitMessage` returns exactly one message, and returns `noTransitLines` only when `transitRouteCount` is 0 and no bus vehicle was seen.

**Validates: Requirements 13.2, 13.3, 13.4, 13.8**

### Property 13: The class split is exact and within one vehicle of the share

For any pair volume from 0 to 100000 vehicles per hour and the `default-demand-1.1.0` split, `split_by_class` returns non-negative integers that sum to the pair volume, and each class volume differs from `volume × share` by less than 1.

**Validates: Requirements 14.4, 14.10**

### Property 14: The default request is deterministic under `default-demand-1.1.0`

For any generated set of Gateway_Edges on the fixture network, building the default Demand_Request twice with `default-demand-1.1.0` yields byte-identical canonical JSON, with only `passenger`, `motorcycle` and `truck` OD_Cells.

**Validates: Requirements 14.5, 14.11**

## Error Handling

| Situation | Where | Result |
|---|---|---|
| `networkGeometry` `NOT_FOUND` | `geometry-loader` | `absent`: Simplified_Roads_Layer, Fallback_Note, announce once (3.1, 3.3). |
| Geometry body over `MAX_NETWORK_GEOMETRY_BYTES`, contract failure or revision mismatch | `geometry.worker` | `invalid`: "The network data is invalid." with `correlationId`, `PLAYBACK_SCENE_GEOMETRY_INVALID`, fallback roads (4.2, 4.3). |
| Other geometry read failure | `geometry-loader` | `failed`: Error_Presenter with `correlationId`, `PLAYBACK_SCENE_GEOMETRY_FAILED`, fallback roads when readable (3.5). |
| `roads.geojson` also unreadable | `geometry-loader` | "The road network could not be loaded."; no network layers; vehicles stay replayable (3.4). |
| Signal chunk checksum mismatch | `signals-controller` | `POLES_ONLY`, "Signal data failed verification.", `PLAYBACK_SIGNAL_CHECKSUM_MISMATCH`; clock keeps running (8.3). |
| Signal chunk contract, run, revision or `tlsId` failure | `signal-decoder` | `POLES_ONLY`, "Signal data is invalid.", `PLAYBACK_SIGNAL_CHUNK_INVALID` (8.4). |
| Signal chunk not yet decoded | `signals-controller` | Last verified states marked "Loading signal states"; no pause (8.5). |
| Presigned URL expired (HTTP 403) | shared chunk worker | One refresh through `GET /runs/{runId}/results` per chunk, as for trajectories. |
| `tlsLinkIndex` out of range | `signals-controller` | `unknown` appearance; `PLAYBACK_SIGNAL_LINK_OUT_OF_RANGE` once per run (9.10). |
| Style reload removes sources | `scene-layers` | `ensureScene` re-adds sources and layers; no duplicate ids (12.5). |
| No building or label layer to insert before | `scene-layers` | Insert above the last base-map layer; `PLAYBACK_SCENE_LAYER_ANCHOR_MISSING` once (12.4). |
| Runner: signal output missing, empty or unparsable with signalized junctions | `simtj_runner` | Run `FAILED`, `SIGNAL_OUTPUT_INVALID`, `retryable` false (6.7). |
| Runner: a chunk window cannot be split below the bounds | `simtj_runner` | Run `FAILED`, `SIGNAL_EXPORT_TOO_LARGE`, `retryable` false (6.6). |
| Manifest: missing, foreign or corrupt signal object | `services/simulation` | Run `FAILED`, `MANIFEST_INVALID` (7.2, 7.3). |
| Default demand: unroutable motorcycle share above the limit | `packages/demand` | `DEMAND_UNROUTABLE_THRESHOLD`, as for every class (14.9). |

All errors carry stable codes, the `correlationId` and no internal detail. Logs hold `runId`, `networkRevisionId`, `correlationId`, counts, durations and failure category, and no presigned URL, query string or token (4.6, 4.7, 6.12).

## Testing Strategy

**Property-based testing applies** to the pure modules: the Lane_Surface_Builder, Marking_Builder, Arrow_Builder, Signal_Head_Builder, Signal_Color_Map, Signal_Timeline, decoder, scene mode, transit message and legend (TypeScript, fast-check under Vitest in `packages/playback`); the Signal_Decimator and chunker, the class split and the default request (Python, Hypothesis under pytest in `containers/sumo-runner` and `packages/demand`); the manifest validator (Python or TypeScript, where it lives in `services/simulation`); and the contract round trip (both languages in `packages/contracts`). It does not apply to MapLibre layer wiring, the Web Worker, React rendering, the SUMO process, S3 and presigning, the benchmark or CDK; those use example tests, fake-map tests, one real-SUMO test and integration tests.

- **Library and budget.** fast-check and Hypothesis, the repo-wide default of 100 examples from `vitest.setup.ts` and the Hypothesis profile; no test passes `numRuns` or a seed (`testing.md`). Each property is one test in its own file named `<module>.property-<N>.test.ts` (TypeScript) or `test_property_<nn>_<slug>.py` (Python), tagged `// Feature: 3d-sumo-scene, Property N: <property text>`, with the title `Property N: <title> (Validates: Requirements X.Y)`.
- **Generators.** Lane shapes, NetworkGeometry with traffic-light connections, signal chunks and row sequences come from `@simtj/playback/testing` and `simtj_runner.testing`. Shared shapes (`NetworkGeometry`, `SignalStateChunk`, `ResultManifest`) come from `@simtj/contracts/testing` and `simtj_contracts` (task 1.3 adds the `SignalStateChunk` arbitrary and strategy).
- **Example tests per criterion.** One happy path with explicit input and output, one invalid input asserting the documented code or message, and boundary cases (junction `shape` null, empty `allow`, `signalStateKeys` absent and empty, a lane under 20 m).
- **Real SUMO test (Runner).** The Zona Río fixture network with a signalized junction runs once through the real `sumo` 1.28 binary in `pytest` and asserts: the `tls-states.xml` file exists and has rows for every signalized junction, the decimated chunks validate against the contract, and two runs give identical chunk bytes. This test decides the `source`-omitted question of A-01.
- **Browser tests.** Real MapLibre and WebGL2, the worker, `DecompressionStream`, layer order on the real style, and axe on the legend and switches run in `pnpm --filter @simtj/web test:browser`. Layer order, style reload and ids are also covered with a fake map in the jsdom suite.
- **Integration.** The fixture lane-alignment test (Requirement 11.4) and the signal replay test (a fixture run with a signal artifact replays with states equal to `tls-states.xml` at sampled times) read the committed fixture and run with no network.
- **Measurement.** The Scene_Benchmark is run by a human on the Benchmark_Machine; agents write and unit-test the script and the `PERFORMANCE.md` section structure, and do not state a target as met without a recorded number.
- **No watch processes.** Every command is single-shot (`pnpm test`, `uv run pytest`).
