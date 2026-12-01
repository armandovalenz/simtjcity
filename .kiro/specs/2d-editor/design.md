# Design Document: 2d-editor

## Overview

`2d-editor` delivers the planning surface of SimTJ City. A planner opens a study area, sees the road segments and intersections of one exact network revision on a MapLibre 2D map, and builds a patch set of direction, signal-timing and transit operations. Saving creates a new immutable scenario version. Under D-14 the same module also selects study area boxes, shows and draws traffic zones, marks Traffic_Inputs, edits the OD_Matrix and Time_Profile, draws desire lines and switches demand revisions. All demand stays synthetic. Building demand never changes a patch set.

Owner: `map-editor-agent`. Owned paths: `packages/scenario-engine/**` and `apps/web/src/features/editor/**`. Exit gate G3: direction, signal and transit edits saved as an immutable scenario version.

**Post-design amendment (2026-10-31, commit d40750b).** The requirements changed after this design was first written. The design now covers, in place:

- **2.2 and A-21:** "Reverse direction" maps to `REVERSE_DIRECTION`, a removal, or `SET_EDGE_DIRECTION` (ED-2, resolved).
- **G1, 17.7, 17.10, 17.24 to 17.26 and A-24:** the Proposal_Preview is `mergeCandidateOperations(loaded operations, candidate operations)` from `@simtj/contracts`, with a merge summary. The engine's local type-prefixed `operationTargetKey` is removed; the engine imports `operationTargetKey` from `@simtj/contracts` (ED-15, Property 55).
- **G2, Requirement 25, 18.22 and A-25:** Area_Mode and the Create_Scenario_Dialog (ED-9, resolved; "Area mode and scenario creation", Property 56).
- **G8:** base transit routes come from the `roads.geojson` `transitRoutes` member, typed by `BaseTransitRouteSchema` from `@simtj/geospatial`, with `routeId` = `osm-route-<relationId>` (ED-4, resolved).
- **22.13, 22.37, A-22, A-23 and `synthetic-demand` 11.13 to 11.16:** duplicate cell path `/odMatrix/{k}`, the whole-minute rule, the `sliceShares` length path, and `bus` cells as a schema-layer error at which `validateDemandDraft` stops (ED-12, ED-13, resolved; ED-16).
- **Project deletion (`data-contracts` 26, geo GP-22):** a project with `deleting = true` answers 404 `NOT_FOUND` on every editor route. The editor treats it as a vanished project (ED-17).
- **Bilingual UI:** the `es-MX` values of the new keys of Requirements 17 and 25 come from their Message_Catalog tables.

The design has three deliverables:

1. **`@simtj/scenario-engine` (pure TypeScript).** The Network_Context builder, `applyPatchSet`, the edit normalizer, the Edit_History, canonical serialization and `validatePatchSet` with its issue codes. It imports no DOM, network, file system or AWS module. The `geospatial-persistence` Version_Service and Approval_Endpoint import `validatePatchSet` from it, so a human save and an approved planning proposal pass the same checks (geo design, "Scenarios and versions" and "Approval").
2. **The editor Feature_Module (`apps/web/src/features/editor/`).** A pure session reducer that returns effects, the MapLibre overlay layers, the panels, save and conflict handling, the Run_Gate, Read_Only_Mode by role, the Proposal_Review_Panel and the D-14 views.
3. **Pure demand and box logic inside the feature** (`features/editor/demand/logic/`, `features/editor/study-area/box-draft.ts`): `validateDemandDraft`, `desireLineWidth`, desire line derivation, class totals and Box_Draft conversions. The Box_Validator is not here. The editor imports `validateStudyAreaBox` from `@simtj/geospatial` (geo X-08).

### Research findings that shape the design

Content from the sources below was rephrased for compliance with licensing restrictions. Library versions are "pinned at implementation" unless stated.

| Finding | Source | Design consequence |
|---|---|---|
| `setFeatureState` keys on a feature's top-level `id`. Without `promoteId`, that id must be an integer or a string castable to one, so a SUMO ID such as `-123#1` silently never matches. `generateId` assigns ids by array index and breaks after `setData`. | `.kiro/skills/maplibre-source-wiring`, [Style Spec: sources](https://maplibre.org/maplibre-style-spec/sources/) | Every overlay source copies the SUMO ID into `properties.fid` and sets `promoteId: 'fid'`. Edges, junctions, stops, zones and desire lines each get their own source, because an edge and a junction may share an ID string. |
| `addLayer` without a `beforeId` puts the layer above every basemap label. The first `symbol` layer must be found at runtime, because its ID depends on the basemap schema. | `.kiro/skills/maplibre-cartography`, `.kiro/skills/maplibre-source-wiring` | Line and fill layers are inserted before `firstSymbolLayerId(map)`. Editor symbol layers (labels, arrows, markers) go on top. |
| Runtime icons come from `addImage`. Adding an existing ID raises an error, so each add is guarded by `hasImage`. Only SDF images take `icon-color` and `icon-halo-*`. GL JS 6 makes `styleimagemissing` notify-only. | `.kiro/skills/maplibre-sprites-icons`, [`Map.addImage`](https://maplibre.org/maplibre-gl-js/docs/API/classes/Map/#addimage) | `map/images.ts` draws the arrow, double arrow, signal, bus stop, diamond, ▶/◀ markers and the hatch pattern on a canvas and registers them with `hasImage` guards after every `style.load`. Single-color glyphs are SDF so selection color and halo apply. The MapTiler sprite is not modified. |
| The WebGL canvas is not visible to screen readers. A text alternative is needed for map content, and color alone must not carry meaning. | `.kiro/skills/maplibre-cartography` (Accessibility) | Every map view has a text twin: feature list, Zone_List, Desire_Line_Table, issue list, Vertex_List_Editor and box corner inputs. State is carried by shape (dash, arrow, hatch, diamond, ▶/◀) and text as well as color (7.4). |
| MapLibre's keyboard handler pans the map on arrow keys while the canvas has focus. | MapLibre GL JS `KeyboardHandler` docs | The Box_Draft gets its own focusable `BoxHandle` element over the map. Arrow keys there call `preventDefault` and never reach the canvas handler (18.6, 18.7). |
| `useBlocker` blocks in-app navigation only inside a data router. It does not cover reloads or cross-origin navigation, which need `beforeunload`. | [React Router `useBlocker`](https://reactrouter.com/api/hooks/useBlocker) | The unsaved-changes guard uses `useBlocker` for route changes (11.6) and a `beforeunload` listener registered only while unsaved changes exist (11.7). It requires the shell to mount a data router (`createBrowserRouter`), which is gap G-08. |
| axe-core's `color-contrast` rule cannot compute colors in jsdom. | axe-core documentation | The `pnpm --filter @simtj/web test` axe check (7.6, 15.12) runs in jsdom with every rule except `color-contrast`. Contrast is covered by the shell's `contrastRatio` tests and by the shell's browser-mode axe run (`test:browser`, web-shell WS-8), where the editor adds its views. |

### Design decisions that need confirmation

| ID | Decision | Default in this design | Alternative and trade-off |
|---|---|---|---|
| ED-1 | How a two-way street maps to SUMO edges (R-01) | **Twin pairs.** `buildNetworkContext` pairs edge E (a→b) with edge T (b→a) when both exist and E's ID is T's ID with a leading `-` removed (SUMO's naming). The ID without `-` is the **canonical edge** of the pair, and its base direction is `TWO_WAY`. A lone edge is `ONE_WAY_FORWARD`. The editor normalizes a selection of T to E, so direction operations target only canonical edges. A direction operation on a non-canonical twin returns `INVALID_OPERATION_TARGET`. `TWO_WAY` on a lone edge adds a virtual reverse arc; `simulation-lifecycle` decides how netconvert applies it. **Resolved (2026-10-31, simulation-lifecycle X-14, A-26):** netconvert adds `-E` for a lone `TWO_WAY`; when an edge `-E` that is not E's twin already exists, 10.10 returns `INVALID_OPERATION_TARGET` with `affectedIds` [E, `-E`]. | Treating every directed SUMO edge separately lets a user set `123` and `-123` to contradictory directions in one patch set, and RF-02 cannot catch that because the IDs differ. |
| ED-2 | "Reverse direction" on a canonical edge whose base is `TWO_WAY` and whose current state is one-way (2.2 against 10.3) | The editor computes the target direction (the opposite one-way). It records `REVERSE_DIRECTION` when the base is `ONE_WAY_FORWARD`, removes the operation when the target equals the base (2.5), and otherwise records `SET_EDGE_DIRECTION` with the target. | Recording `REVERSE_DIRECTION` literally on a base two-way edge produces `INVALID_OPERATION_TARGET` under 10.3, so the control would create an invalid patch set. **Resolved (2026-10-31, A-21):** 2.2 now states this mapping. |
| ED-3 | Signal cycle bounds (A-05) | `MIN_SIGNAL_CYCLE_SECONDS` 30 and `MAX_SIGNAL_CYCLE_SECONDS` 300, requested from `contracts-agent`. The cycle check runs only for junctions with at least one `SET_SIGNAL_PHASE` operation, so a base program outside the bounds never blocks an unrelated save. **Amended (2026-11-29, option B, A-30):** a junction whose network revision cycle is already outside the bounds stays editable: if the new cycle is out of range on the same side as the base and no further out (`cycle` > max with base > max and `cycle` <= base, or `cycle` < min with base < min and `cycle` >= base), the result is the `WARNING` `SIGNAL_CYCLE_STILL_OUT_OF_RANGE`; otherwise `SIGNAL_CYCLE_OUT_OF_RANGE` `ERROR`. Reason: the real network already has cycles above 300 s (junction 682887788, 370 s). | Checking every signalized junction would make an untouched base network invalid if one OSM-derived program is outside the bounds. |
| ED-4 | Base transit route definitions (A-03) | `roads.geojson` gains a FeatureCollection foreign member `transitRoutes: [{ routeId, name?, stopIds, headwayMinutes }]` (RFC 7946 §6.1 allows foreign members; `ZoneSet` already uses them). **Resolved (G8, geo 10.9 to 10.12, GP-24, GP-25):** `geo-agent` owns the member. Its shape is `BaseTransitRouteSchema`, exported with `RoadsFeatureCollectionSchema` by `@simtj/geospatial`; `routeId` is `osm-route-<relationId>`, `name` is omitted when the relation has none, and the array is empty when no relation qualifies. The editor and the engine import both schemas and redeclare neither (geo X-17). There is no `data-contracts` contract for it. | A separate artifact role needs a new Key_Builder key, a new IAM grant for `version` and `approval`, and one more fetch. Without the data, 4.6 (edit an existing route) and 4.9 (re-check untouched routes) cannot be met. |
| ED-5 | Order independence of schema issues (10.1, 10.7) | Schema issues carry the `opId` and target IDs of their operation, never an array index. Duplicate `opId` (RF-01) and conflicting targets (RF-02) are reported once per member operation, so permuting the operations gives the same issue multiset. All schema issues keep code `VALIDATION_ERROR` (10.1). | Forwarding the contract's "second occurrence" paths would make the Validation_Result depend on order and break Property 13. |
| ED-6 | `SET_SIGNAL_PHASE` on an existing unsignalized junction | The Reference_Checker reports it as `UNKNOWN_REFERENCE` (contracts: "a junction that exists but has no signal is unresolved"). `validatePatchSet` reclassifies it as `INVALID_OPERATION_TARGET` when the `junctionId` is in `junctionIds`, as 10.3 asks. | Keeping `UNKNOWN_REFERENCE` makes 10.3 unreachable. |
| ED-7 | Where `validateDemandDraft` and `desireLineWidth` live (A-19) | **They stay in the feature**, under `features/editor/demand/logic/`, with a purity test that fails on any React, DOM, `fetch` or `shared/api` import. Reasons: (1) the editor is the only consumer, because the Python Demand_Builder stays authoritative and `services/api` runs only the schema layer before a build; (2) parity with Python comes from the shared `demand-drafts` fixtures, not from shared code, so a package adds no parity; (3) `packages/scenario-engine` is a provided interface for the approval path, and demand rules would widen its public API and README for no consumer; (4) `packages/contracts` is a serialized shared file owned by `contracts-agent`, so every rule change there would queue behind other contract PRs. **Move trigger:** if `services/api` wants to run the semantic checks before starting a build, `validateDemandDraft` moves to `packages/scenario-engine/src/demand/` (same owner) in one PR, with no signature change. | Moving now to `packages/scenario-engine` costs nothing in ownership but mixes two domains in a package that `geo-agent` reads as the patch set validator. |
| ED-8 | How the route names the scenario version | Search parameters inside the existing shell route `/projects/:projectId/editor`: `?scenarioId=…&versionId=…` for a version, `?areaId=…` for a study area with no scenario, `?view=studyArea` for the Study_Area_Selector. | A nested shell route (`/editor/:scenarioId/v/:versionId`) changes the shell's Route_Permission_Table, a shared file. |
| ED-9 | A study area with no scenario yet (Requirement 18.22 "open the new study area") | The Editor_Session has an **area mode**: the study area and its network revision load without a scenario version. The map, the Zone_Layer, the Zone_Drawing_Tool and the demand views work, with the Demand_Draft started from the Default_Time_Profile and seed 0. A "Create scenario" control (`scenarioVersion.save`) sends `POST /projects/{projectId}/scenarios` with the name, `areaId` and a chosen `READY` demand revision. **Resolved (2026-10-31, G2, A-25):** Requirement 25 states Area_Mode and the Create_Scenario_Dialog; see "Area mode and scenario creation". | Without area mode, a new study area cannot get its first zone set and demand revision through the UI, and no scenario can be created for it, because `POST /scenarios` requires a `demandRevisionId`. |
| ED-10 | Idempotency key on a manual "Retry" | A save attempt (and an approval, zone set, demand build, study area or demand switch attempt) is one user action plus its manual "Retry" clicks. All of them send the same `Idempotency-Key`. "Save as branch" starts a new attempt (11.2). This needs `SendArgs.idempotencyKey` in the shared Api_Client (gap G-07). | The shell's Api_Client already reuses one key across its own automatic retries (5.6 holds). Without the caller key, a manual retry after a lost response can create a second version or a duplicate build. |
| ED-11 | Ctrl+Z inside a text field | The undo and redo shortcuts are handled on the editor root and ignored when the event target is an editable text field (`input`, `textarea`, `contenteditable`), so the browser's own text undo still works there. "Undo" and "Redo" buttons always work. | Taking over Ctrl+Z inside a number input surprises keyboard users who are correcting a typed value. |
| ED-12 | Path of a duplicate OD_Cell (22.13) | `/odMatrix/{k}` of the second entry, as `data-contracts` A-23 and the `od-duplicate-key` fixture fix. | 22.13 said `/odMatrix`. **Resolved (2026-10-31, A-22):** 22.13 now names `/odMatrix/{k}`. |
| ED-13 | The SD-2 whole-minute rule in `validateDemandDraft` | `startSeconds` and `sliceSeconds` must be multiples of 60, else `VALIDATION_ERROR` at `/timeProfile` (synthetic-demand SD-2, X-08). The message is a new key `editor.demand.error.wholeMinutes`, "Window start and slice length must be whole minutes.". The HH:MM and minutes inputs can only produce whole minutes, so in practice the rule fires only for an `odInputs` artifact loaded from an older revision. | Skipping the rule lets the editor accept drafts the builder rejects. **Resolved (2026-10-31, A-23):** 22.37 states the rule, matching `synthetic-demand` 11.13. The `slice-not-minute-aligned` fixture comes from synthetic-demand X-01. |
| ED-14 | Text of Validation_Issues | `validatePatchSet` returns a stable `en-US` developer `message` (used by the Approval_Endpoint and Version_Service in `fieldErrors[].message`, at most `MAX_MESSAGE_LENGTH`). The editor never renders it. It renders `editor.issue.<CODE>` from the Message_Catalog with road segment and intersection names resolved from `roads.geojson`. | Putting catalog text into the package would give it a UI dependency, which 9.3 forbids. |
| ED-15 | Proposal_Preview merge and the target key (G1, 17.7, 17.25) | `buildProposalPreview` returns `{ schemaVersion, baseNetworkRevisionId: loaded.baseNetworkRevisionId, operations: mergeCandidateOperations(loaded.operations, candidate.operations) }`, which is the Merged_Patch_Set the Approval_Endpoint writes (geo GP-17). The operations are not normalized, so they equal the contract result literally (17.26). `packages/scenario-engine` drops its own `operationTargetKey`, whose `${type}\u0000…` prefix gave `SET_EDGE_DIRECTION` and `REVERSE_DIRECTION` on one edge different keys. It imports `operationTargetKey` from `@simtj/contracts`, where both direction types share `edge\u0000<edgeId>` and both transit types share `route\u0000<routeId>`. The candidate's network mismatch is kept as the `networkMismatch` flag (17.9). | Keeping the candidate's own `baseNetworkRevisionId` in the preview would make the preview differ from the created patch set. A local merge or key could drift from the server's rule, which 17.25 forbids. |
| ED-16 | `bus` OD cells (22.12, `synthetic-demand` 11.15, 11.16, SD-7) | A `bus` cell fails the `CreateDemandBuildRequest` schema with field code `OD_BUS_NOT_ALLOWED` (data-contracts 24.18), so `validateDemandDraft` returns the schema issues and does not run the builder layer, as the `od-bus` fixture's "not reached" fixes. A server envelope with top-level `OD_BUS_NOT_ALLOWED` (every field error is a `bus` cell) or top-level `VALIDATION_ERROR` with mixed field errors is mapped by field code, so both show the same per-cell issues. | Running the builder layer after a schema failure would report issues the builder never reaches and break fixture parity (22.35). |
| ED-17 | A project that is being deleted (`Project.deleting`, geo GP-22) | Every project route answers 404 `NOT_FOUND` once deletion starts. A 404 at load shows the 15.16 outcome. A 404 later in the session (save, poll, create, build, approval) stops every poll of the session, keeps all drafts in state, shows the Error_Presenter copy with the `correlationId`, and offers no "Retry", because `NOT_FOUND` is not retryable. The editor does not try to tell a deleted project from a missing one. | Probing `GET /projects/{projectId}/deletion` would need `project.delete` and duplicates the shell's deletion flow. |
| ED-18 | `SET_SIGNAL_PHASE` at a junction whose signal program netconvert regenerates (10.11, simulation-lifecycle SL-8, X-08) | A direction operation **changes** canonical edge E when it is `REVERSE_DIRECTION`, or `SET_EDGE_DIRECTION` whose `direction` differs from E's base direction (the runner's "topology changed" set). For each pair of a `SET_SIGNAL_PHASE` on junction J and a changing direction operation on E with J = E's `fromJunctionId` or `toJunctionId`, the target stage returns one `CONFLICTING_OPERATIONS` `ERROR`: `opId` is the `SET_SIGNAL_PHASE` operation's, `relatedOpIds` is [the direction operation's `opId`], `affectedIds` is [J, E], and `message` names both `opId`s. Only operations whose targets resolved and passed the other target checks form pairs. `CONFLICTING_OPERATIONS` is already in `data-contracts` `ERROR_CODES`, so it is a valid `fieldErrors[].code` with no new registration. RF-02 duplicates keep `VALIDATION_ERROR` at the schema stage (ED-5); the two uses differ by stage. | Allowing the operation and silently discarding the timing would save a scenario version whose signal edit the run never applies. Rejecting the direction operation instead would block the more common edit. |

## Architecture

### Module map

```mermaid
flowchart LR
  subgraph shell["apps/web/src/shared + app (web-shell-agent)"]
    api["Api_Client<br/>defineEndpoint, send"]
    bus["App_Event_Bus<br/>editor.runGate, map.view"]
    perm["Permission_Check<br/>can, useCan, useCurrentRole"]
    i18n["Message_Catalog<br/>useT, announce"]
    mapP["Map_Provider<br/>useMap"]
    err["Error_Presenter<br/>ErrorMessage"]
    log["Client_Logger"]
    dlg["ConfirmDialog"]
  end
  subgraph editor["features/editor (map-editor-agent)"]
    store["EditorStore<br/>reduce(state, event) → effects"]
    runner["Effect_Runner"]
    overlay["map/ overlay layers"]
    panels["panels/, proposals/, study-area/, zones/, demand/"]
    dlogic["demand/logic (pure)"]
  end
  subgraph engine["packages/scenario-engine (map-editor-agent)"]
    ctx["buildNetworkContext"]
    apply["applyPatchSet, applyEdit, EditHistory"]
    val["validatePatchSet"]
  end
  subgraph geo["@simtj/geospatial (geo-agent)"]
    box["validateStudyAreaBox"]
    look["lookupFeature"]
  end
  contracts["@simtj/contracts<br/>schemas, authorize, checkPatchSetReferences,<br/>constants, ./testing"]
  server["services/api routes<br/>(geospatial-persistence, ai-planning-agent)"]
  approval["Version_Service, Approval_Endpoint"]

  panels --> store
  store --> apply
  store --> val
  store --> dlogic
  store --> box
  overlay --> look
  store --> runner
  runner --> api --> server
  runner --> bus
  runner --> i18n
  runner --> log
  panels --> perm
  panels --> err
  panels --> dlg
  overlay --> mapP
  engine --> contracts
  dlogic --> contracts
  approval -->|imports| val
```

The feature imports only `apps/web/src/shared/**`, `@simtj/contracts`, `@simtj/geospatial` and `@simtj/scenario-engine`. It imports no sibling feature (repo-scaffold boundary rule) and no `maplibre-gl` module directly; map types come through `useMap()` and a narrow `MapPort` interface.

### Session state and effects

All editor behavior that the requirements state as a rule is computed by one pure function:

```ts
reduce(state: EditorState, event: EditorEvent, env: ReducerEnv): { state: EditorState; effects: readonly Effect[] }
```

`ReducerEnv` carries the injected values the reducer must not read itself: `newAttemptKey()`, `nextOpId()`, `random()`, `now()` and the `ControlAvailability` derived from the role. The `Effect_Runner` performs the effects: Api_Client requests, presigned artifact fetches, `announce()`, Client_Logger entries, App_Event_Bus writes, Camera_Store writes and poll timers. Results come back as events. React components dispatch events and render from `state`.

This split makes "sends no request" claims testable as properties over the effect list (17.12, 22.34, 15.8) without a DOM, as `testing.md` asks for UI-state criteria.

```mermaid
sequenceDiagram
  participant UI as Panels / Overlay
  participant S as EditorStore.reduce
  participant R as Effect_Runner
  participant A as Api_Client
  participant B as App_Event_Bus
  UI->>S: event (e.g. setDirection)
  S->>S: applyEdit → validatePatchSet → deriveRunGate
  S-->>R: effects [publishRunGate, announce, log]
  R->>B: set('editor.runGate', gate)
  UI->>S: saveRequested
  S-->>R: effects [api versions.create (attemptKey)]
  R->>A: send(endpoint, { idempotencyKey })
  A-->>R: ApiResult
  R->>S: saveSucceeded / saveFailed
```

### Load sequence

```mermaid
sequenceDiagram
  participant E as Editor
  participant API as services/api
  participant S3 as Presigned URL
  E->>API: GET /scenarios/{scenarioId} (head) and GET /versions/{versionId} (route or head)
  E->>API: GET /areas/{areaId}
  par network artifacts
    E->>API: GET …/revisions/{net}/artifacts/roads
    E->>API: GET …/revisions/{net}/artifacts/networkIdIndex
    E->>API: GET …/revisions/{net}/feature-index
    E->>API: GET …/versions/{versionId}/artifacts/interventions
  end
  E->>S3: fetch 4 presigned URLs, parseContract each
  E->>E: revision check (1.3), buildNetworkContext, Working_Patch_Set = loaded patch set
  E->>API: GET /demand-revisions/{demandRevisionId} → zoneSetRevisionId (A-15)
  E->>API: GET …/zone-sets/{zoneSetRevisionId} + artifacts/zonesGeojson
  E->>API: GET /demand-revisions/{demandRevisionId}/artifacts/odInputs
  E->>E: Demand_Draft init (21.2), validateDemandDraft, desire lines
```

Network artifacts gate editing. A failure there shows the Error_Presenter copy with "Retry" and renders no partial Network_Overlay (1.8). Zone and demand reads are independent: a failure there keeps the Network_Overlay and editing controls (19.16).

In Area_Mode (`?areaId=` with no `scenarioId`, 25.1) the sequence skips the scenario, version and `interventions` reads. It reads `GET /areas/{areaId}`; when `status` is not `READY` it stops with the study area status text and no overlay (25.2). Otherwise it loads `roads`, `networkIdIndex` and the Feature_Index of the study area's `networkRevisionId` with the same checks as 1.2 to 1.4, 1.8 and 1.9, lists the zone sets and takes the newest `READY` pointer as the Active_Zone_Set, and starts the Demand_Draft with `initialDemandDraft({ odInputs: null, seed: 0, … })`, which gives no Traffic_Inputs, no rows and the Default_Time_Profile (25.6).

### Validation pipeline

```mermaid
flowchart TB
  in["patchSet: unknown, ctx: NetworkContext"] --> s1["1. parseContract('PatchSet')<br/>+ order-independent RF-01/RF-02 groups"]
  s1 -->|schema issues| out
  s1 -->|ok| s2["2. checkPatchSetReferences(patchSet, ctx.index)"]
  s2 -->|NETWORK_REVISION_MISMATCH| out
  s2 -->|ok or UNKNOWN_REFERENCE| s3["3. targets: reclassify unsignalized-junction refs (ED-6)<br/>INVALID_OPERATION_TARGET (10.3, 10.10, ED-1)<br/>CONFLICTING_OPERATIONS (10.11, ED-18)"]
  s3 -->|any reference or target issue| out
  s3 -->|none| s4["4. applyPatchSet → EffectiveNetwork"]
  s4 --> s5["5. SIGNAL_CYCLE_OUT_OF_RANGE / _STILL_OUT_OF_RANGE (warning)<br/>6. TOPOLOGY_DEAD_END<br/>7. TRANSIT_ROUTE_UNROUTABLE<br/>8. TRIPS_MAY_REROUTE (warning)"]
  s5 --> out["sort by code, opId, affectedIds → cap MAX_FIELD_ERRORS → { valid, issues, truncated }"]
```

Steps 5 to 8 need resolved IDs and valid targets, so they run only when steps 1 to 3 found nothing (10.12). A patch set with an unknown edge therefore gets one clear issue, not a cascade.

### Save, conflict and run gate

```mermaid
stateDiagram-v2
  [*] --> Clean
  Clean --> Dirty: edit recorded
  Dirty --> Clean: undo back to loaded patch set
  Dirty --> Saving: Save as new version (valid)
  Saving --> Clean: 201 → load new version, clear history, announce
  Saving --> Dirty: error ≠ VERSION_CONFLICT (keep state, show error)
  Saving --> Conflict: 409 VERSION_CONFLICT
  Conflict --> Saving: Save as branch (re-read head, new attempt key)
  Conflict --> Reloading: Reload latest → confirm discard
  Conflict --> Dirty: Keep editing
  Reloading --> Clean
```

`deriveRunGate` is evaluated after every state change and published to `editor.runGate` only when it differs from the last published value.

## Components and Interfaces

### Package layout

```
packages/scenario-engine/
├── package.json            @simtj/scenario-engine; exports ".", "./testing"; deps: @simtj/contracts, @simtj/geospatial (workspace:*)
├── eslint.config.js        root config + purity rules (9.3)
├── README.md               validatePatchSet signature, Network_Context, issue codes (10.8)
└── src/
    ├── index.ts            public barrel
    ├── network-context.ts  buildNetworkContext, NetworkContext
    ├── effective-network.ts applyPatchSet, EffectiveNetwork, effectiveNetworkKey, arcsOf
    ├── edits.ts            EditAction, applyEdit
    ├── history.ts          EditHistory, MAX_UNDO_ENTRIES
    ├── serialize.ts        normalizePatchSet, serializePatchSet (operationTargetKey comes from @simtj/contracts)
    ├── ids.ts              OpIdSource, newRouteId
    ├── issue-codes.ts      ISSUE_CODES, ISSUE_SEVERITY
    ├── validate/           index.ts, schema.ts, references.ts, targets.ts, signals.ts,
    │                       topology.ts, transit.ts, warnings.ts, order.ts
    ├── graph.ts            reachability over effective arcs
    ├── testing/            fast-check generators (subpath "./testing")
    └── *.test.ts           colocated tests, validate.bench.test.ts (14.4)

apps/web/src/features/editor/
├── index.tsx               default export EditorEntry(props: FeatureEntryProps)
├── PERFORMANCE.md          measured numbers (14.2, 14.3)
├── endpoints.ts            defineEndpoint table (below)
├── session/                editor-state.ts, events.ts, reduce.ts, effects.ts, effect-runner.ts,
│                           store.tsx, control-permissions.ts, run-gate.ts, camera-store.ts,
│                           attempts.ts, poll.ts, unsaved-guard.tsx, editor-log.ts, route-params.ts
├── map/                    map-port.ts, layer-ids.ts, sources.ts, layers.ts, images.ts,
│                           feature-state.ts, interactions.ts, NetworkOverlay.tsx, ZoneLayer.tsx,
│                           DesireLineLayer.tsx, BoxLayer.tsx, TrafficInputLayer.tsx
├── panels/                 Toolbar.tsx, FeatureList.tsx, Inspector.tsx, DirectionControls.tsx,
│                           SignalControls.tsx, TransitRouteEditor.tsx, IssueList.tsx,
│                           ConflictDialog.tsx, ReadOnlyBanner.tsx, RunGateNotice.tsx, issue-text.ts
├── proposals/              ProposalReviewPanel.tsx, proposal-preview.ts, merge-summary.ts
├── area-mode/              AreaModeBanner.tsx, CreateScenarioDialog.tsx, create-scenario.ts
├── study-area/             StudyAreaSelector.tsx, BoxHandle.tsx, box-draft.ts, area-status.ts
├── zones/                  ZoneList.tsx, ZoneDrawingTool.tsx, VertexListEditor.tsx, zone-draft.ts,
│                           zone-errors.ts, active-zone-set.ts
└── demand/
    ├── logic/              demand-draft.ts, validate-demand-draft.ts, time-profile.ts,
    │                       class-totals.ts, desire-lines.ts, desire-line-width.ts,
    │                       traffic-inputs.ts, purity.test.ts
    └── TrafficInputEditor.tsx, OdTableEditor.tsx, DesireLineTable.tsx,
        SyntheticDemandBanner.tsx, DemandBuildPanel.tsx, DemandSwitchControl.tsx
```

`packages/scenario-engine/eslint.config.js` extends the root config and adds, for `src/**` except `*.test.ts` and `testing/**`: `no-restricted-imports` for `react`, `react-dom`, `maplibre-gl`, `three`, `@aws-sdk/*`, `node:*`, `fs`, `path`, `http`, `https` and `@simtj/web/**`; and `no-restricted-globals` for `window`, `document`, `navigator`, `localStorage`, `sessionStorage`, `fetch`, `XMLHttpRequest`, `WebSocket` and `process` (9.3). A fixture file under `packages/scenario-engine/eslint-fixtures/` that imports `node:fs` must fail `pnpm lint`; the negative check is recorded in the PR.

### `@simtj/scenario-engine` public API

```ts
// network-context.ts (A-03, ED-1, ED-4)
export type Direction = 'ONE_WAY_FORWARD' | 'ONE_WAY_REVERSE' | 'TWO_WAY';
export interface EdgeInfo {
  edgeId: string; fromJunctionId: string; toJunctionId: string;
  allowsVehicles: boolean; allowsBus: boolean; inStudyArea: boolean; name: string | null;
  canonicalEdgeId: string;          // itself, or its twin's ID when this edge is the "-" twin
  twinEdgeId: string | null;
  baseDirection: Direction;         // meaningful on canonical edges: TWO_WAY for a pair, ONE_WAY_FORWARD alone
}
export interface JunctionInfo { junctionId: string; signalized: boolean;
  phases: ReadonlyArray<{ phaseId: string; durationSeconds: number }> }
// G8: the base route shape is imported, never redeclared (geo GP-25, X-17)
import type { BaseTransitRoute, RoadsFeatureCollection } from '@simtj/geospatial';  // z.infer of BaseTransitRouteSchema, RoadsFeatureCollectionSchema
export type TransitRouteDef = BaseTransitRoute;   // { routeId, name?, stopIds, headwayMinutes }; base IDs are `osm-route-<relationId>`
export interface NetworkContext {
  readonly networkRevisionId: string;
  readonly index: NetworkIdIndex;                          // from @simtj/contracts
  readonly edges: ReadonlyMap<string, EdgeInfo>;
  readonly junctions: ReadonlyMap<string, JunctionInfo>;
  readonly stops: ReadonlyMap<string, { stopId: string; edgeId: string }>;
  readonly baseTransitRoutes: ReadonlyMap<string, TransitRouteDef>;   // from roads.transitRoutes
}
export type NetworkContextError =
  | { code: 'NETWORK_REVISION_MISMATCH'; expected: string; actual: string }
  | { code: 'VALIDATION_ERROR'; path: string; detail: 'ID_SET_MISMATCH' | 'UNKNOWN_JUNCTION' | 'UNKNOWN_STOP_EDGE' | 'PHASE_SET_MISMATCH'
      | 'ROUTE_SET_MISMATCH' | 'UNKNOWN_ROUTE_STOP' };
export function buildNetworkContext(index: NetworkIdIndex, roads: RoadsFeatureCollection):
  { ok: true; context: NetworkContext } | { ok: false; errors: NetworkContextError[] };
```

`buildNetworkContext` checks that both documents name the same `networkRevisionId`, that the edge and junction ID sets of `roads.geojson` equal those of the Network_Id_Index (geo Property 10 promises this), that every edge's junctions exist, that every stop's `edgeId` exists, that each signalized junction's `signalPhases` IDs equal its `phaseIds` in the index, and (G8) that the `routeId` set of `roads.transitRoutes` equals the index transit route IDs and every route `stopId` is a known stop (geo GP-24 promises both). The editor parses `roads.geojson` with `RoadsFeatureCollectionSchema` from `@simtj/geospatial`; the other artifacts use `parseContract`. The Version_Service and Approval_Endpoint call the same function, so server and browser build the same context (geo X-07). User-created routes get `route-` IDs from `newRouteId`, which never collide with the `osm-route-` base IDs because the taken set includes every base `routeId`.

```ts
// effective-network.ts (9.2)
export interface EffectiveNetwork {
  readonly direction: ReadonlyMap<string, Direction>;                       // canonical edgeId → direction
  readonly phaseDurations: ReadonlyMap<string, ReadonlyMap<string, number>>; // junctionId → phaseId → seconds
  readonly transitRoutes: ReadonlyMap<string, TransitRouteDef>;
}
export interface Arc { arcId: string; edgeId: string; from: string; to: string; allowsVehicles: boolean; allowsBus: boolean; virtual: boolean }
export function applyPatchSet(ctx: NetworkContext, patchSet: PatchSet): EffectiveNetwork;  // never mutates either argument
export function arcsOf(ctx: NetworkContext, eff: EffectiveNetwork): readonly Arc[];        // sorted by arcId
export function effectiveNetworkKey(eff: EffectiveNetwork): string;                       // canonical JSON for equality
```

Operation semantics, applied to the base. At most one direction operation exists per canonical edge (RF-02), so the result is independent of order (9.6):

| Operation | Effect |
|---|---|
| `SET_EDGE_DIRECTION { edgeId, direction }` | `direction[edgeId] = direction` |
| `REVERSE_DIRECTION { edgeId }` | base `ONE_WAY_FORWARD` → `ONE_WAY_REVERSE` |
| `SET_SIGNAL_PHASE { junctionId, phaseId, durationSeconds }` | that phase's duration |
| `UPSERT_TRANSIT_ROUTE { routeId, name?, stopIds, headwayMinutes }` | insert or replace the route |
| `REMOVE_TRANSIT_ROUTE { routeId }` | delete the route |

Arcs of a canonical edge E (a→b) with twin T (b→a): `ONE_WAY_FORWARD` gives E's arc a→b; `ONE_WAY_REVERSE` gives T's arc b→a, or a virtual arc `E~r` (b→a, E's permissions) when E has no twin; `TWO_WAY` gives both. `applyPatchSet` is total over schema-valid patch sets: an operation whose target does not resolve is skipped, because only `validatePatchSet` reports it.

```ts
// edits.ts (2.1–2.5, 3.2, 3.5, 4.1, 4.6, 4.7)
export type EditAction =
  | { kind: 'setDirection'; edgeId: string; direction: Direction }
  | { kind: 'reverseDirection'; edgeId: string }
  | { kind: 'setSignalPhase'; junctionId: string; phaseId: string; durationSeconds: number }
  | { kind: 'upsertRoute'; route: TransitRouteDef }
  | { kind: 'removeRoute'; routeId: string };
export type EditRejection = 'NOT_CANONICAL' | 'TWO_WAY_NOT_REVERSIBLE' | 'DURATION_OUT_OF_RANGE'
  | 'TOO_FEW_STOPS' | 'DUPLICATE_STOP' | 'HEADWAY_OUT_OF_RANGE' | 'UNKNOWN_TARGET' | 'TOO_MANY_OPERATIONS';
export type EditResult = { ok: true; patchSet: PatchSet; changed: boolean } | { ok: false; reason: EditRejection };
export function applyEdit(ctx: NetworkContext, current: PatchSet, action: EditAction, ids: OpIdSource): EditResult;
```

`applyEdit` keeps the Working_Patch_Set normalized: one operation per Operation_Target_Key from `@simtj/contracts`, so at most one direction operation per edge (2.4) and one `SET_SIGNAL_PHASE` per phase (3.2); no operation whose effect equals the base (2.5, 3.5); and operations sorted by `type`, then `operationTargetKey` (9.7). `reverseDirection` computes the opposite one-way of the current effective direction and then, as 2.2 now states (A-21, ED-2), records `REVERSE_DIRECTION` when the canonical edge's base is `ONE_WAY_FORWARD`, removes the edge's direction operation when the target equals the base, and otherwise records `SET_EDGE_DIRECTION` with the target, so the control never yields `INVALID_OPERATION_TARGET`. Replacing an operation keeps its `opId`, so "Show on map" and announcements stay stable. `removeRoute` records `REMOVE_TRANSIT_ROUTE` for a base route and deletes the `UPSERT_TRANSIT_ROUTE` of a route that exists only in the patch set (4.7). `upsertRoute` with fewer than 2 stops returns `TOO_FEW_STOPS`; the TransitRouteEditor keeps such a route as a local draft until it has 2 stops (4.1).

```ts
// history.ts (5.1–5.4)
export const MAX_UNDO_ENTRIES = 200;
export interface EditHistory { readonly past: readonly PatchSet[]; readonly future: readonly PatchSet[] }
export const emptyHistory: EditHistory;
export function record(h: EditHistory, previous: PatchSet): EditHistory;    // push, clear future, drop oldest past 200
export function undo(h: EditHistory, current: PatchSet): { history: EditHistory; patchSet: PatchSet } | null;
export function redo(h: EditHistory, current: PatchSet): { history: EditHistory; patchSet: PatchSet } | null;

// serialize.ts (9.7, G1): no local target key; the contract key is imported
import { operationTargetKey } from '@simtj/contracts';        // 'edge'|'signal'|'route' parts joined with U+0000 (data-contracts 25.1)
export function normalizePatchSet(p: PatchSet): PatchSet;    // operations sorted by type, then operationTargetKey (code-unit order)
export function serializePatchSet(p: PatchSet): string;      // canonicalJson(normalizePatchSet(p)) from @simtj/contracts

// ids.ts
export interface OpIdSource { next(): string }               // production: `op-${crypto.randomUUID()}`; tests: counter
export function newRouteId(taken: ReadonlySet<string>, random: () => number): string;  // `route-` + 8 [a-z0-9], redrawn on collision (4.1)
```

```ts
// validate/index.ts (10.1–10.12)
export type IssueCode = 'VALIDATION_ERROR' | 'NETWORK_REVISION_MISMATCH' | 'UNKNOWN_REFERENCE' | 'INVALID_OPERATION_TARGET'
  | 'CONFLICTING_OPERATIONS' | 'SIGNAL_CYCLE_OUT_OF_RANGE' | 'SIGNAL_CYCLE_STILL_OUT_OF_RANGE' | 'TOPOLOGY_DEAD_END' | 'TRANSIT_ROUTE_UNROUTABLE' | 'TRIPS_MAY_REROUTE';
export interface ValidationIssue { code: IssueCode; severity: 'ERROR' | 'WARNING'; message: string;
  opId?: string; relatedOpIds?: readonly string[];  // set only on CONFLICTING_OPERATIONS (ED-18)
  affectedIds: readonly string[];
  cycleSeconds?: number; baseCycleSeconds?: number }  // signal cycle codes only (A-30)
export interface ValidationResult { valid: boolean; issues: readonly ValidationIssue[]; truncated: boolean }
export function validatePatchSet(patchSet: unknown, networkContext: NetworkContext): ValidationResult;
```

Rules per step (see "Validation pipeline"):

1. **Schema.** `parseContract('PatchSet', patchSet)`. Each field error becomes one `VALIDATION_ERROR`. When the path starts with `/operations/{j}`, the issue takes `opId` and the target IDs (`edgeId`, `junctionId`, `phaseId`, `routeId`) from the raw operation j when they are strings. Field errors that come from RF-01 or RF-02 are replaced by `groupConflicts(rawOperations)`, which reports every operation whose `opId` or `operationTargetKey` (the contract function RF-02 calls) is shared with another operation (ED-5). Route stop counts outside 2 to `MAX_STOPS_PER_ROUTE` arrive here as schema failures with the `routeId` in `affectedIds` (4.4).
2. **References.** `checkPatchSetReferences(patchSet, ctx.index)`. A `NETWORK_REVISION_MISMATCH` is returned alone, with `affectedIds` empty and both IDs in `message`. Each `UNKNOWN_REFERENCE` becomes an issue with `opId` and `affectedIds: [unresolvedId]`.
3. **Targets.** ED-6 reclassification. `INVALID_OPERATION_TARGET` for `REVERSE_DIRECTION` on a base `TWO_WAY` edge (10.3), for any direction operation on a non-canonical twin (ED-1), and for `SET_EDGE_DIRECTION` `TWO_WAY` on a lone canonical edge E when `ctx.edges` holds an edge `-E` that is not E's twin, with `affectedIds: [E, -E]` (10.10, X-14). Then `CONFLICTING_OPERATIONS` once per (`SET_SIGNAL_PHASE`, changing direction operation) pair at either end junction of the changed edge, with `opId`, `relatedOpIds` and `affectedIds: [junctionId, edgeId]` as ED-18 fixes (10.11, SL-8). All are target-stage errors, so steps 4 to 8 are skipped when any exists (10.12).
3a. **Signal program operations (Requirement 31, DC-56).** `INVALID_OPERATION_TARGET` for `ADD_TRAFFIC_SIGNAL` at a junction in the base `signalizedJunctionIds`, for `REMOVE_TRAFFIC_SIGNAL` at a resolved junction without a base signal (an unsignalized junction fails the reference checker, and is reclassified like ED-6), and for `SET_SIGNAL_PHASE` at a junction with an `ADD_TRAFFIC_SIGNAL` in the same patch set, with `affectedIds: [junctionId]`. `CONFLICTING_OPERATIONS` for a `SET_SIGNAL_PHASE` at a junction with a `REMOVE_TRAFFIC_SIGNAL` in the same patch set, with `relatedOpIds: [removalOpId]` and `affectedIds: [junctionId]`. This is the only guard, because the contract's target keys (`signalProgram` and `signal`) do not relate the two.
4. **Effective network.** `applyPatchSet`. `EffectiveNetwork.signalized` is the set of signalized junctions. An `ADD_TRAFFIC_SIGNAL` junction is in it with no `phaseDurations` entry (netconvert default program, phases unknown to the engine). A `REMOVE_TRAFFIC_SIGNAL` junction leaves it and loses its phases.
5. **Signals.** For each signalized junction with a `SET_SIGNAL_PHASE` operation (never a removed one), the sum of its effective phase durations must lie in [`MIN_SIGNAL_CYCLE_SECONDS`, `MAX_SIGNAL_CYCLE_SECONDS`], else `SIGNAL_CYCLE_OUT_OF_RANGE` with `affectedIds: [junctionId]` (3.4, ED-3), unless the base cycle is out of range on the same side and the patch set does not move it further out, which gives the `WARNING` `SIGNAL_CYCLE_STILL_OUT_OF_RANGE` with the same `affectedIds`. Both messages carry the resulting cycle, the original cycle when out of range, and the range.
6. **Topology.** Over arcs with `allowsVehicles`, a junction with at least one incoming and one outgoing arc in the base that lacks either in the effective network gives `TOPOLOGY_DEAD_END` with `affectedIds: [junctionId, ...changed canonical edgeIds incident to it, sorted]` (10.4).
7. **Transit.** For every route of the effective network, each consecutive stop pair (s, t) needs a path over effective arcs with `allowsBus` from an arc of s's edge to an arc of t's edge. The arcs of a stop are the effective arcs of its edge: the edge's own arc if present, or the virtual reverse arc of a lone edge set to `ONE_WAY_REVERSE`. Routes with an `UPSERT_TRANSIT_ROUTE` are always checked. Base routes are checked whenever a direction operation exists (4.9), and a base pair is reported only when it is routable in the base network and not in the effective network, so bad base data never blocks an unrelated save. An unroutable pair gives `TRANSIT_ROUTE_UNROUTABLE` with `affectedIds: [routeId, fromStopId, toStopId]` and the route operation's `opId` when there is one (4.8).
8. **Warnings.** One `TRIPS_MAY_REROUTE` `WARNING` per direction operation with `affectedIds: [edgeId]` (12.1).

Finally, issues are sorted by `code`, then `opId` (absent first), then `affectedIds` joined with U+0000, then `message`. The first `MAX_FIELD_ERRORS` (50) are kept and `truncated` is set when more existed (10.5). `valid` is true exactly when no kept or dropped issue has severity `ERROR` (12.5). Truncation happens after sorting, so the result is deterministic and independent of operation order (10.6, 10.7).

Reachability (`graph.ts`) builds the effective arc adjacency once per call and runs one breadth-first search per distinct source stop edge, memoized for the call, stopping when the target arcs are found. Cost is O(S · (A + E)) for S distinct source stops, A arcs and E arc successors. The 200-operation benchmark measures it (14.4).

`./testing` exports generators for downstream tests (`ai-planning-agent`, `services/api`): `arbNetworkContext()`, `arbPatchSetFor(ctx)`, `arbEditActionFor(ctx)`, `arbEditSequence(ctx)` and `arbDefectivePatchSetFor(ctx, code)`. They build on the `@simtj/contracts/testing` arbitraries for `NetworkIdIndex`, `PatchSet`, `Operation` and `SumoId`, so no shared shape is redeclared. Network_Context is not a contract shape, so its generator lives here.

### Editor endpoints (`endpoints.ts`)

Declared with `defineEndpoint` inside the feature (web-shell: feature endpoints need no shared-file PR). Response contract names marked † are pending in `data-contracts` (geo X-03, X-06, synthetic-demand X-01, ai-planning A-06).

| id | Route | Request | Response | Used by |
|---|---|---|---|---|
| `scenarios.list` | `GET /projects/{projectId}/scenarios` | – | `ScenarioPage` † | scenario picker |
| `scenarios.get` | `GET /projects/{projectId}/scenarios/{scenarioId}` | – | `Scenario` | head at load, re-read for branch (5.5, 11.2) |
| `scenarios.create` | `POST /projects/{projectId}/scenarios` | `CreateScenarioRequest` † `{ name, areaId, demandRevisionId }` | 201 `{ scenario, version }` † | Create_Scenario_Dialog (25.12, ED-9) |
| `versions.get` | `GET …/scenarios/{scenarioId}/versions/{versionId}` | – | `ScenarioVersion` | 1.1 |
| `versions.artifact` | `GET …/versions/{versionId}/artifacts/interventions` | – | `PresignedArtifact` † | 1.5 |
| `versions.create` | `POST …/scenarios/{scenarioId}/versions` | `CreateScenarioVersionRequest` | `ScenarioVersion` | 5.5, 11.2 |
| `versions.demandSwitch` | `POST …/versions/{versionId}/demand-switch` | `DemandSwitchRequest` | `ScenarioVersion` | 24.8 |
| `fixtureBoundary.get` | `GET /fixture-boundary` | – | `FixtureBoundaryResponse` † | 18.9 |
| `areas.list` / `areas.get` / `areas.create` | `GET/POST /projects/{projectId}/areas[/{areaId}]` | `CreateStudyAreaRequest` † | `StudyArea` / page † | 18.16, 18.17 |
| `network.artifact` | `GET …/areas/{areaId}/revisions/{net}/artifacts/{role}` (`roads`, `networkIdIndex`) | – | `PresignedArtifact` † | 1.2 |
| `network.featureIndex` | `GET …/areas/{areaId}/revisions/{net}/feature-index` | – | `PresignedArtifact` † | 1.2 |
| `zoneSets.list` / `zoneSets.get` / `zoneSets.create` | `…/areas/{areaId}/zone-sets[/{zoneSetRevisionId}]` | `CreateZoneSetRequest` | page † / `{ pointer, manifest }` † / `ZoneSetPointer` † | 19.1, 19.12, 20.11 |
| `zoneSets.artifact` | `GET …/zone-sets/{zoneSetRevisionId}/artifacts/zonesGeojson` | – | `PresignedArtifact` † | 19.1 |
| `demandBuilds.create` / `demandBuilds.get` | `POST /projects/{projectId}/demand-builds`, `GET …/{demandBuildId}` | `CreateDemandBuildRequest` | `DemandBuild` | 22.21, 22.22 |
| `demandRevisions.list` / `demandRevisions.get` | `GET /projects/{projectId}/demand-revisions[?zoneSetRevisionId]`, `…/{demandRevisionId}` | – | page † / `DemandPointerView` † | 24.3, 25.9, A-15 |
| `demandRevisions.artifact` | `GET …/demand-revisions/{demandRevisionId}/artifacts/{role}` (`odInputs`, `manifest`) | – | `PresignedArtifact` † | 21.2 |
| `planning.create` / `planning.get` | `POST /projects/{projectId}/ai/planning-requests`, `GET …/{requestId}` | planning request contract † | `{ requestId, status, correlationId }` † / `{ requestId, status, proposal?, failure? }` † | 17.3 |
| `proposals.approve` | `POST …/ai/proposals/{proposalId}/candidates/{candidateId}/approve` | `ApproveCandidateRequest` † | `ScenarioVersion` | 17.17 |

`Effect_Runner.fetchArtifact(url, schema)` is the only `fetch` call in the feature (13.1). It fetches the presigned URL with no credentials and no custom headers, parses JSON, runs `parseContract(contract, json)` (or `RoadsFeatureCollectionSchema.safeParse` from `@simtj/geospatial` for `roads`, G8) and returns `{ ok, value }` or a `VALIDATION_ERROR` envelope with the load's `correlationId` (13.3). The URL is never logged or stored in state after the fetch.

### Session (`session/`)

```ts
// editor-state.ts (abridged)
export interface EditorState {
  route: EditorRoute;                         // parsed search params (ED-8)
  mode: 'version' | 'area';                   // 'area' = Area_Mode, version is null (25.1)
  load: LoadState;                            // 'idle' | 'loading' | { error: PresentedFailure } | 'ready'
  area: AreaContext | null;                   // StudyArea, roads, index, featureIndex, NetworkContext
  version: VersionContext | null;             // ScenarioVersion, headAtLoad, loadedPatchSet
  working: PatchSet | null;
  history: EditHistory;
  validation: ValidationResult | null;
  selection: Selection | null;                // { kind: 'edge' | 'junction' | 'stop' | 'zone' | 'desireLine'; id }
  highlight: readonly string[];               // affectedIds of the issue shown on the map
  readOnly: boolean;                          // Requirement 15
  roleChangedNotice: boolean;                 // 15.14
  preview: ProposalPreviewState | null;       // Requirement 17
  save: SaveState;                            // idle | inFlight | conflict | failed, each with attemptKey
  routeDraft: TransitRouteDef | null;         // a new route with fewer than 2 stops (4.1)
  zones: ZoneState;                           // active zone set, ZoneSet, manifest, Zone_Draft, save state
  demand: DemandState;                        // Demand_Draft, issues, build state, switch state
  studyArea: StudyAreaSelectorState | null;   // Box_Draft, name, validation, creation state
  createScenario: CreateScenarioState | null; // Create_Scenario_Dialog: name, revisions, selection, attempt, errors (25.9)
  lastRunGate: RunGate | null;
}

// control-permissions.ts (15.2, 15.3, 16.1, 17.1, 18.1, 20.1, 21.1, 22.1, 24.1, 25.7)
export const CONTROL_PERMISSION_MAP: Readonly<Record<ControlId, Permission>>;
export type ControlAvailability = Readonly<Record<ControlId, boolean>>;
export function deriveControlAvailability(check: (p: Permission) => boolean): ControlAvailability;

// run-gate.ts (6.5–6.7, 12.5, 16.2–16.5); RunGate is the shell's event-map shape
export function deriveRunGate(i: { runCreateAllowed: boolean; areaMode: boolean; readOnly: boolean; scenarioVersionId: string | null;
  validationValid: boolean; hasUnsavedChanges: boolean; previewOpen: boolean }): RunGate;

// camera-store.ts (1.6, 1.7)
export function cameraStoreKey(projectId: string, areaId: string): string;   // `simtj.editor.camera.${projectId}.${areaId}`
export function parseCameraEntry(raw: string | null): CameraView | null;     // strict Zod, finite, lon/lat/zoom/pitch bounds
export function serializeCameraEntry(v: CameraView): string;
export const CAMERA_WRITE_INTERVAL_MS = 500;

// attempts.ts (5.6, 11.2, ED-10)
export interface Attempt { kind: AttemptKind; key: string }   // one per user action, reused on manual Retry

// derived views (pure), used by panels and by the properties
export function hasUnsavedChanges(s: EditorState): boolean;                                   // 11.5
export function featureListEntries(roads: RoadsFeatureCollection, ctx: NetworkContext, query: string): FeatureListEntry[];  // 8.4
export function inspectorControls(sel: Selection, ctx: NetworkContext, a: ControlAvailability): InspectorControlSet;      // 8.6, 19.13
export function approveControlState(i: { allowed: boolean; validation: ValidationResult; networkMismatch: boolean }):
  { kind: 'absent' } | { kind: 'enabled' } | { kind: 'disabled'; reasonKey: MessageKey; errorCount?: number };          // 17.9–17.15
export function cameraWriter(now: () => number): { onMove(v: CameraView): CameraView | null; flush(): CameraView | null }; // 1.6
export function nextPollDelay(lastRequestStartedAt: number, now: number): number;           // 17.3, 18.17, 22.22
export function pollPlan(events: readonly PollEvent[]): readonly number[];                   // read start times, for tests
export function editorLog(entry: EditorLogEntry): LogEntry;                                  // closed key set (13.4)
```

`deriveControlAvailability` is the only place that maps controls to permissions. At runtime `check` is the shell's `can`, read through `useCan` so a role change re-renders (15.13). The route guard has already loaded the project, so the project is in the Visible_Project set and `can(p)` equals `authorize({ role, permission: p, isProjectMember: true, isRunCreator: false }).allowed` (A-11, 15.2). The feature declares no grant table (15.2, web-shell 17.8 grep test).

| ControlId group | Permission |
|---|---|
| `direction.*`, `signal.*`, `transit.*`, `undo`, `redo`, `save`, `saveAsBranch` | `scenarioVersion.save` (15.3) |
| `createScenario.open`, `createScenario.submit` (25.7, ED-9) | `scenarioVersion.save` |
| `runGate` | `run.create` (16.1) |
| `proposal.ask` | `proposal.request` (17.1) |
| `proposal.approve` | `proposal.approve` (17.1) |
| `studyArea.draw`, `studyArea.corners`, `studyArea.name`, `studyArea.prepare` | `studyArea.prepare` (18.1) |
| `zones.draw`, `zones.editVertices`, `zones.delete`, `zones.name`, `zones.kind`, `zones.linkGateway`, `zones.unlinkGateway`, `zones.save` | `zones.manage` (20.1) |
| `trafficInput.source`, `trafficInput.sink`, `trafficInput.zone`, `trafficInput.remove` | `demand.edit` (21.1) |
| `od.cells`, `od.addRow`, `od.removeRow`, `od.timeProfile`, `od.seed`, `demand.build` | `demand.edit` (22.1) |
| `demandSwitch.open`, `demandSwitch.submit` | `demand.edit` (24.1) |

`readOnly` is `!availability['save']` (15.5). A component for a denied control is not rendered at all, so no hidden or disabled element exists in the DOM (15.7, 18.2, 20.2, 21.7, 24.4, 25.8).

`deriveRunGate` rules: `visible = runCreateAllowed && !areaMode`. When not visible, `{ visible: false, enabled: false }` and no reason (16.3); in Area_Mode this hidden gate is published like any other, so a stale gate from an earlier version never stays on the App_Event_Bus (25.5). When `readOnly`, `enabled = validationValid` with reason `VALIDATION_ERRORS` otherwise (16.5). When editing, a gate with `previewOpen` or unsaved changes is disabled with `UNSAVED_CHANGES`; otherwise an invalid result is disabled with `VALIDATION_ERRORS`; otherwise it is enabled with `scenarioVersionId` (6.5 to 6.7). `validationValid` counts `ERROR` issues only, so warnings never disable the gate (12.5). The `UNSAVED_CHANGES` reason wins over `VALIDATION_ERRORS` because the published `scenarioVersionId` would otherwise name a version that does not hold the user's edits.

**Unsaved changes.** `hasUnsavedChanges(state) = state.working !== null && serializePatchSet(state.working) !== serializePatchSet(state.version.loadedPatchSet)` (11.5). The Zone_Draft has its own `zoneDraftDirty` (20.17). The guard component (`unsaved-guard.tsx`) blocks route changes through `useBlocker` with a ConfirmDialog "Leave without saving? Your changes will be lost." with "Stay" focused (11.6), and registers `beforeunload` only while either flag is set and the session is not read-only (11.7, 15.8).

**Polling.** `poll.ts` exports `nextPollDelay(lastRequestAt, now)` = `max(0, 2000 − (now − lastRequestAt))`. The runner starts the next read only after the previous one returned, so reads are at most one per 2 s (17.3, 18.17, 22.22). Polls stop on a terminal status, on unmount, on a role change that hides the panel, or on a `NOT_FOUND` response, which is how a project under deletion answers (ED-17).

**Camera.** The runner listens to `move` on the map, keeps the latest view and writes the Camera_Store at most once per `CAMERA_WRITE_INTERVAL_MS` with a trailing write (1.6). On load it calls `parseCameraEntry`; `null` fits the camera to the study area `bboxWgs84` (1.7). It also sets the shell's `map.view` slot with `center`, `zoom`, `bearing`, `pitch`, `scenarioVersionId` and `selectedFeature`.

**Logging.** `editor-log.ts` builds every Client_Logger entry from a closed type: `event`, `projectId`, `areaId`, `scenarioId`, `scenarioVersionId`, `correlationId`, `operationCount`, `issueCodes`, `durationMs`, `failureCategory`, `demandBuildId`, `zoneSetRevisionId`, `demandRevisionId`, `odCellCount`. No other key compiles. Goal text, Planning_Note, proposal text, scenario names, OD values, Traffic_Inputs, Time_Profiles, patch set bodies, presigned URLs and tokens therefore cannot be logged (13.4, 17.22, 22.30, 25.18).

### Map overlay (`map/`)

```ts
// map-port.ts: the subset of maplibre-gl Map the overlay uses (fakeable in jsdom)
export interface MapPort {
  addSource(id: string, spec: GeoJSONSourceSpecification): void;  getSource(id: string): { setData(d: GeoJSON): void } | undefined;
  addLayer(spec: LayerSpecification, beforeId?: string): void;     getLayer(id: string): unknown;  removeLayer(id: string): void;
  removeSource(id: string): void; getStyle(): { layers: { id: string; type: string }[] };
  setFeatureState(f: { source: string; id: string }, s: Record<string, boolean>): void;
  removeFeatureState(f: { source: string; id?: string }, key?: string): void;
  hasImage(id: string): boolean; addImage(id: string, img: ImageData, o?: { sdf?: boolean; pixelRatio?: number }): void;
  on(t: 'click' | 'move' | 'style.load', fn: (e: unknown) => void): void; off(t: string, fn: (e: unknown) => void): void;
  fitBounds(b: [[number, number], [number, number]], o?: { padding?: number }): void; easeTo(o: { center: [number, number] }): void;
  getCanvasContainer(): HTMLElement;
}
// sources.ts (pure)
export function edgeSourceData(roads: RoadsFeatureCollection): FeatureCollection;         // fid = edgeId, canonical, editable
export function junctionSourceData(roads: RoadsFeatureCollection): FeatureCollection;     // fid = junctionId, signalized
export function stopSourceData(roads: RoadsFeatureCollection): FeatureCollection;         // fid = stopId
export function changeSourceData(ctx: NetworkContext, eff: EffectiveNetwork, patch: PatchSet,
  proposalOpIds: ReadonlySet<string>): FeatureCollection;                                 // changed edges, drawn in travel direction;
                                                                                          // label 'proposal' when the op's opId is in the set (17.6, 17.7)
export function routeSourceData(ctx: NetworkContext, eff: EffectiveNetwork): FeatureCollection;
export function zoneSourceData(zs: ZoneSet): FeatureCollection;                           // fid = zoneId, kind, name
export function gatewaySourceData(zs: ZoneSet, roads: RoadsFeatureCollection, box: BoxExtent,
  inputs: readonly TrafficInput[]): FeatureCollection;                                    // diamond + ▶/◀ at the box end
export function desireLineSourceData(lines: readonly DesireLine[], centroids: ReadonlyMap<string, Position>): FeatureCollection;
export function boxSourceData(draft: BoxDraft | null, fixture: AxisAlignedBox, valid: boolean): FeatureCollection;
// layers.ts (pure): returns { spec, placement: 'belowLabels' | 'top' }[] in draw order
export function networkLayers(): LayerPlan[]; export function zoneLayers(): LayerPlan[];
export function desireLineLayers(): LayerPlan[]; export function boxLayers(): LayerPlan[];
export function firstSymbolLayerId(style: { layers: { id: string; type: string }[] }): string | undefined;
// feature-state.ts
export function featureStateDiff(prev: StateMap, next: StateMap): { set: StateOp[]; clear: StateOp[] };   // pure
```

Sources and layers (all GeoJSON sources with `promoteId: 'fid'`; base sources get `setData` once per load, small derived sources on every change):

| Source | Layers (bottom → top) | Encoding without color |
|---|---|---|
| `ed-edges` | `ed-edges-context` (filter `editable == false`: thin, dotted, muted), `ed-edges` (solid by road class), `ed-edges-selected` (wider casing, `feature-state.selected`), `ed-edges-issue` (`feature-state.issue`: double casing) | dotted = context only; casing width = selected or affected |
| `ed-changes` | `ed-changes-outline` (dashed outline), `ed-changes-arrows` (symbol, `symbol-placement: line`, SDF arrow or double arrow, `icon-rotation-alignment: map`) | dash + arrow shape (2.6) |
| `ed-routes` | `ed-routes-line` (offset line, `line-offset` 4 px), `ed-routes-label` | route name label |
| `ed-junctions` | `ed-junctions` (circle), `ed-signals` (SDF signal icon), selection and issue rings via feature state | icon shape = signalized |
| `ed-stops` | `ed-stops` (SDF bus stop icon), order numbers of the edited route (`text-field`) | numbers = travel order (4.2) |
| `ed-preview` | same layers as `ed-changes`, filtered on `label`: candidate operations get the `"AI-suggested, not simulated"` text label along the line (17.6); kept source operations use the `ed-changes` styling of the user's saved operations (17.7) | text label |
| `ed-zones` | `ed-zones-hatch` (`fill-pattern: ed-hatch`, filter SURROUNDING), `ed-zones-internal-outline` (solid), `ed-zones-surrounding-outline` (dashed), `ed-zones-label`, `ed-zones-selected` | hatch + dash (19.6) |
| `ed-gateways` | `ed-gateway-diamond` (SDF diamond), `ed-gateway-label` ("Gateway to {zoneName}"), `ed-traffic-input` (▶/◀ icons with "▶ enters" / "◀ leaves" text) | symbol + text (19.8, 21.5) |
| `ed-desire` | `ed-desire-solid` and `ed-desire-dashed` (filter on `through`; `line-width: ['get', 'widthPx']`; `line-offset: ['+', 2, ['*', 0.5, ['get', 'widthPx']]]`), `ed-desire-arrow` (SDF arrowhead at the destination, `icon-rotate: ['get', 'bearing']`), `ed-desire-selected` | width + arrowhead + dash (23.2–23.4) |
| `ed-box` | `ed-fixture-dim` (fill outside the Fixture_Boundary), `ed-fixture-outline` (solid, labeled "Zona Río curated area"), `ed-box-valid` (solid), `ed-box-invalid` (dashed red) | dash = invalid (18.10, 18.11, 18.13) |

- A positive `line-offset` shifts a line to the right of its direction of travel, so the two Desire_Lines of one zone pair separate on their own (23.3). The same rule separates twin edges `123` and `-123`.
- Dashed and solid variants are separate layers with filters, not a data-driven `line-dasharray`, so the design does not depend on the dasharray expression support of the pinned MapLibre version.
- `changeSourceData` reverses the LineString coordinates for `ONE_WAY_REVERSE`, so a line-placed arrow points in the travel direction. `TWO_WAY` uses the double-arrow icon.
- `images.ts` draws every icon on an `OffscreenCanvas` (fallback: `document.createElement('canvas')`), converts it to `ImageData` and registers it with `pixelRatio: 2`. The hatch is a 16 × 16 px diagonal pattern. It re-registers on `style.load`, because a style change drops runtime images.
- Line and fill layers go before `firstSymbolLayerId`; symbol layers go on top in the table order (cartography skill).
- Text uses the style's glyphs with `text-halo-color: rgba(255,255,255,0.85)` and `text-halo-width: 1.2` over the light MapTiler style. Contrast of the editor's line and label colors against the basemap is checked in `test:browser` and recorded.

`interactions.ts` turns a map click into `lookupFeature(featureIndex, [lng, lat], 15)` (8.1). A `null` match clears the selection and announces "No road segment or intersection here." (8.2). A match whose `networkRevisionId` differs from the version's is rejected with the network mismatch message (8.3). Edge matches are normalized to their canonical edge (ED-1). While the Zone_Drawing_Tool is in drawing mode, clicks add vertices instead (20.4). While the Study_Area_Selector is open, pointer down and up set the Box_Draft corners (18.4).

### Panels (`panels/`)

- **Toolbar** (DOM order after the issue list): "Undo", "Redo", "Unsaved changes" text (11.5), "Save as new version" with "Fix N errors before saving." (6.4), and the Run_Gate reason text when the run control is in the editor's view (6.6). The "Run simulation" control itself belongs to its owner (A-09); the editor renders the reason text next to the slot it is told about, or publishes the gate only.
- **FeatureList**: a labeled search input and a `listbox` of in-study-area edges and junctions (8.4), labeled with the street name or the ID. Arrow keys move, Enter selects, centers the camera and highlights (8.5). Escape anywhere in the editor clears the selection and focuses the list (8.7).
- **Inspector**: type "Road segment" or "Intersection", street name, ID and Effective_Network state (8.6). For an editable edge it renders DirectionControls; for a signalized junction, SignalControls; otherwise the notes of 3.6 and 19.14. Read-only roles see the details only (15.6).
- **DirectionControls**: a radio group "One-way (forward)", "One-way (reverse)", "Two-way" and a "Reverse direction" button, disabled with "Two-way road segments cannot be reversed." while the effective state is two-way (2.1 to 2.3).
- **SignalControls**: a table of phases with base and effective durations, an integer input per phase labeled "Phase {phaseId} duration (seconds)", and the total cycle length (3.1). Invalid input shows "Phase duration must be a whole number from 1 to 300 seconds." beside the field and dispatches nothing (3.3).
- **TransitRouteEditor**: "New bus route", ordered stop list with "Move up", "Move down" and "Remove", a "Headway (minutes)" input, and "Remove route" (4.1 to 4.7). Stops are added by selecting a stop on the map or from a stop list that offers only `transitStopIds` (4.10). There is no stop creation control.
- **IssueList**: one row per issue with a severity word ("Error", "Warning") and icon shape, the catalog message, and "Show on map", which sets `highlight` and fits the camera to the bounds of the affected features (6.2, 6.3). `issue-text.ts` maps `IssueCode` to `editor.issue.<CODE>` and fills `{roadSegment}`, `{intersection}`, `{route}` and `{stop}` parameters from `roads.geojson` names, falling back to IDs.
- **ConflictDialog**: ConfirmDialog with "Reload latest version", "Save as branch" and "Keep editing" (11.1). "Reload latest version" asks "Discard your unsaved changes?" first (11.3).
- **ReadOnlyBanner** above the Inspector (15.9), announced once on open (15.10), and the role-changed notice (15.14).

Focus order is fixed by DOM order: feature list, Inspector, issue list, save controls (7.1, 15.11). Every input has a visible label with its unit (7.2). Announcements go through `announce(t(...))` for selection, operation, issue count and save status changes (7.3). The focus ring is the shell's `--focus-ring` token, already checked at 3:1 (7.5).

### Proposal review (`proposals/`)

```ts
import { mergeCandidateOperations, operationTargetKey } from '@simtj/contracts';   // data-contracts 25 (G1, 17.25)
export interface ProposalPreviewState { proposal: PlanningProposal; candidateId: string; patchSet: PatchSet;
  candidateOpIds: ReadonlySet<string>; summary: MergeSummary;
  validation: ValidationResult; networkMismatch: boolean; approve: ApproveState }
export function buildProposalPreview(loaded: PatchSet, proposal: PlanningProposal, candidateId: string): PatchSet;
// { schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet, baseNetworkRevisionId: loaded.baseNetworkRevisionId,
//   operations: mergeCandidateOperations(loaded.operations, candidate.operations) }   (ED-15, not normalized)
// merge-summary.ts (17.24)
export interface MergeSummary { keptCount: number; replacedCount: number; addedCount: number }
export function mergeSummary(source: readonly Operation[], candidate: readonly Operation[]): MergeSummary;
// replacedCount = |{ s ∈ source : operationTargetKey(s) ∈ keys(candidate) }|, keptCount = |source| − replacedCount, addedCount = |candidate|
```

`loaded` is the loaded scenario version's patch set (`state.version.loadedPatchSet`), not the Working_Patch_Set, because the Approval_Endpoint merges onto the stored Source_Version (geo GP-17). `networkMismatch` compares `proposal.baseNetworkRevisionId` with the loaded version's (17.9). A merged list longer than `MAX_OPERATIONS_PER_PATCH_SET`, or a candidate `opId` equal to a kept source `opId`, fails the schema step of `validatePatchSet` (data-contracts 25.5), so the preview shows those `VALIDATION_ERROR` issues and "Approve as new version" is disabled, as the server would reject the same patch set. The feature declares no merge rule and no target key; a static test fails on any `function operationTargetKey`, `mergeCandidateOperations` declaration or local operation concatenation under `features/editor/**` and `packages/scenario-engine/src/**` (17.25).

- The panel renders only when `proposal.ask` is available (17.2). It holds a goal select over the five `PlanningProposal` goals, an optional note and "Ask for AI suggestions". The request body carries `areaId`, `sourceScenarioVersionId` (the loaded version), `goal`, `locale` (from `useLocale()`) and `note` (17.3).
- Each candidate shows `rationale`, every `assumptions` and `risks` entry and the Expected_Direction as text, and the label "AI-suggested, not simulated" (17.5, 17.6).
- "Preview" builds the merged Proposal_Preview, validates it against the same Network_Context, and draws it in `ed-preview` with `changeSourceData(…, candidateOpIds)`, so candidate operations carry the AI label and kept source operations look like saved ones (17.7). It shows `editor.proposal.mergeSummary` with the `MergeSummary` counts (17.24). While it is open, the editing controls and "Save as new version" are not rendered, and the user's Working_Patch_Set and Edit_History stay untouched in state (17.7, 17.8, 17.10). "Close preview" removes the preview (17.11).
- "Approve as new version" renders only when `proposal.approve` is available (17.15), is disabled with `editor.proposal.networkMismatch` when the candidate network differs (17.9) and with `editor.proposal.invalid` when the preview has `ERROR` issues (17.14), and opens a ConfirmDialog naming the candidate, the merged operation count and the parent `versionId`, with the same `editor.proposal.mergeSummary` text and "Cancel" focused (17.16, 17.24). Confirming sends `proposals.approve` with `{ expectedHeadVersionId }` and the approval attempt key (17.17). Success closes the preview, loads the new version and announces (17.18). Errors keep the preview and show the Error_Presenter copy; `VERSION_CONFLICT` also offers "Reload latest version" (17.19, 17.20).

### Study area selection (`study-area/`)

```ts
// box-draft.ts (pure)
export interface BoxDraft { west: number; south: number; east: number; north: number }
export const NUDGE_STEP = 0.0001, NUDGE_STEP_LARGE = 0.001, COORD_DECIMALS = 7;
export function boxFromCorners(a: Position, b: Position): BoxDraft;                    // min/max per axis (18.4)
export function nudgeBox(d: BoxDraft, dir: 'left' | 'right' | 'up' | 'down', step: number): BoxDraft;   // 18.6
export function resizeBox(d: BoxDraft, dir: 'left' | 'right' | 'up' | 'down', step: number): BoxDraft;  // east/north edge, keeps ≥ step (18.7)
export function boxDraftToPolygon(d: BoxDraft): Polygon;   // [[w,s],[e,s],[e,n],[w,n],[w,s]] (Box_Polygon)
export function polygonToBoxDraft(p: Polygon): BoxDraft | null;   // null unless an Axis_Aligned_Box (isAxisAlignedBox, boxExtent from @simtj/geospatial)
export function roundCoord(v: number): number;             // to COORD_DECIMALS, so repeated nudges do not accumulate float drift
export function formatCorner(v: number): string;           // 6 decimals (18.5)
```

- The selector reads `GET /fixture-boundary` once and calls `validateStudyAreaBox(boxDraftToPolygon(draft), fixtureBoundary, maxStudyAreaKm2)` from `@simtj/geospatial` on every Box_Draft change (18.9, A-16). The result drives the outline layer, the size text and the messages of 18.10 to 18.13.
- `BoxHandle` is a focusable element with `role="group"`, an accessible name "Study area box" and the four corners in its description. It sits over the map at the box's screen bounds. Arrow keys nudge; Shift+arrow resizes; Ctrl or Cmd selects `NUDGE_STEP_LARGE` (18.6, 18.7). It announces the keyboard help on focus (18.8).
- "Prepare network" is disabled with the reason text while the result is invalid, the name is empty or a request is in flight (18.14), with the comparability note beside it (18.15). Submitting sends `areas.create` with `{ name, boundary: Box_Polygon }` and the attempt key (18.16), then polls `areas.get` and announces status changes (18.17, 18.18). Server `fieldErrors` at `/boundary` are shown even when the local result was valid (18.20). `READY` offers "Open study area", which navigates to `?areaId=` and opens the study area in Area_Mode (18.22, Requirement 25, ED-9).

### Area mode and scenario creation (`area-mode/`, Requirement 25)

```ts
// create-scenario.ts (pure)
export interface CreateScenarioInput { name: string; revisions: readonly DemandPointerView[];   // READY revisions of the Active_Zone_Set
  selectedId: string | null; inFlight: boolean; hasReadyZoneSet: boolean }
export type CreateControlState = { kind: 'enabled' }
  | { kind: 'disabled'; reasonKey: 'editor.createScenario.noDemand' | 'editor.createScenario.nameRequired'
      | 'editor.createScenario.demandRequired' | 'editor.createScenario.inFlight' };
export function createControlState(i: CreateScenarioInput): CreateControlState;          // 25.10, 25.11, 25.19
export function toCreateScenarioRequest(name: string, areaId: string, demandRevisionId: string): CreateScenarioRequest;
// exactly { name: name.trim(), areaId, demandRevisionId } (25.12)
```

- **Entering Area_Mode.** `route-params.ts` sets `mode: 'area'` when the route has `areaId` and no `scenarioId` (25.1). `version`, `working` and `history` stay `null`/empty. The banner `editor.areaMode.banner` renders above the Inspector (25.3).
- **What renders.** The Network_Overlay, Zone_Layer, Zone_List, Desire_Line_Layer and Desire_Line_Table render for every role; the Zone_Drawing_Tool, Traffic_Input_Editor and OD_Table_Editor render under their own Permissions (25.4). `inspectorControls` returns no direction, signal or transit control when `mode` is `'area'`, and the Toolbar, Proposal_Review_Panel and Demand_Switch_Control are not mounted (25.5). The Run_Gate is published hidden (see `deriveRunGate`). The unsaved-changes guard tracks only the Zone_Draft in Area_Mode, because there is no Working_Patch_Set.
- **"Create scenario"** (`createScenario.open`) renders only when `scenarioVersion.save` is allowed (25.7, 25.8) and only for a `READY` study area (25.2). It opens the Create_Scenario_Dialog, a shell ConfirmDialog-based dialog with the "Scenario name" input, a radio group of the `READY` demand revisions of the Active_Zone_Set from `demandRevisions.list?zoneSetRevisionId=` labeled `editor.createScenario.demandOption` ("{id} (synthetic)"), the Synthetic_Demand_Banner, "Cancel" and "Create" (25.9). `listDemandRevisions` returns only `READY` revisions (synthetic-demand SD-6). With no Active_Zone_Set or an empty list, `createControlState` returns `noDemand` (25.10).
- **"Create" state.** `createControlState` returns, in order: `noDemand` when there is no `READY` zone set or no listed revision; disabled with `inFlight` while a request is in flight (design key `editor.createScenario.inFlight`, "Creating scenario…" / "Creando escenario…", because 25.11 names no key for this reason); `nameRequired` when `name.trim()` is empty; `demandRequired` when `selectedId` is `null` or not one of `revisions`; otherwise `enabled` (25.11, 25.19). The reason text sits beside "Create" and is linked with `aria-describedby` (25.17).
- **Submit.** "Create" starts a `createScenario` attempt and emits `scenarios.create` with `toCreateScenarioRequest(...)` and the attempt key, reused on Api_Client retries and on "Retry" for that attempt (25.12, ED-10). A 201 `{ scenario, version }` closes the dialog, sets the route to `?scenarioId={scenario.scenarioId}&versionId=v000001`, which loads that version under Requirement 1 with `mode: 'version'`, and announces `editor.createScenario.done` with the name (25.13).
- **Errors.** A 400 `VALIDATION_ERROR` puts one message per `fieldErrors` entry beside the input its path names (`/name` → name input, `/demandRevisionId` → radio group, others → above "Create"), with the `correlationId`, keeping the name and selection (25.14). Any other envelope, including 403 `FORBIDDEN`, 404 `NOT_FOUND` (a missing area, a demand revision of another project, or a project under deletion, ED-17) and 409, shows the Error_Presenter copy with the `correlationId`, keeps the inputs, reports no created scenario, and offers "Retry" only when `retryable` is true (25.15). Each message is announced (25.17).
- **Keyboard.** On open, focus moves to "Scenario name"; focus is trapped; Tab and Shift+Tab reach every control; arrow keys move within the radio group (native radio behavior); Escape acts as "Cancel"; focus returns to "Create scenario" on close (25.16).
- **Logging.** Entries carry `areaId`, `demandRevisionId`, `scenarioId`, error codes and durations; the scenario name has no field in `editor-log.ts` (25.18).

### Zones (`zones/`)

```ts
// active-zone-set.ts (A-15)
export function chooseActiveZoneSet(i: { userChoice: string | null; versionDemandZoneSet: string | null;
  readyPointers: readonly ZoneSetPointer[] }): string | null;   // user choice, else demand revision's, else newest READY
// zone-draft.ts (pure)
export interface ZoneDraftZone { zoneId: string; name: string; kind: 'INTERNAL' | 'SURROUNDING';
  vertices: readonly Position[]; gatewayEdgeIds: readonly string[] }      // open ring, distinct consecutive vertices
export interface ZoneDraft { parentZoneSetRevisionId: string | null; zones: readonly ZoneDraftZone[] }
export function zoneDraftFromZoneSet(zs: ZoneSet | null, revisionId: string | null): ZoneDraft;
export type VertexOp = { kind: 'add'; after: number; at: Position } | { kind: 'remove'; index: number }
  | { kind: 'move'; index: number; to: Position } | { kind: 'up' | 'down'; index: number };
export function applyVertexOp(z: ZoneDraftZone, op: VertexOp): { ok: true; zone: ZoneDraftZone } | { ok: false; reason: 'MIN_VERTICES' | 'OUT_OF_RANGE' };
export function setZoneKind(z: ZoneDraftZone, kind: ZoneDraftZone['kind']): { zone: ZoneDraftZone; gatewaysCleared: boolean };  // 20.10
export function newZoneId(taken: ReadonlySet<string>, random: () => number): string;   // 20.8
export function toCreateZoneSetRequest(d: ZoneDraft): CreateZoneSetRequest;              // closes each ring
export function zoneDraftEquals(a: ZoneDraft, b: ZoneDraft): boolean;                    // 20.17
// zone-errors.ts
export function zoneSetErrorRows(fieldErrors: readonly FieldError[], draft: ZoneDraft): ZoneErrorRow[];  // name from /zones/features/{i} (20.12)
```

- The Zone_Layer and Zone_List render for every role (19.4). The list shows name, kind text, source and sink road segment counts, and each Gateway_Edge's street name or ID with its Traffic_Input state (19.9, 21.6). Enter on a zone highlights it, fits the camera and announces name and kind (19.10). The active revision shows as "Zone set {id}" with "Choose zone set" (19.11, 19.12).
- A zone set whose manifest `networkRevisionId` differs from the version's shows `editor.zones.networkMismatch` and no Zone_Layer (19.2).
- The Zone_Drawing_Tool renders only when `zones.draw` is available (20.2). Gateway candidates for "Link gateway road segment" come from the Spatial_Lookup on click or from a list of edges within the manifest's `gatewayToleranceMeters` of the study area box ring (20.9). That list needs an exported `gatewayCandidateEdges(featureIndex, box, toleranceMeters)` from `@simtj/geospatial` (gap G-04), so the editor does not reimplement the distance function the Zone_Validator uses.
- "Save zone set" sends `zoneSets.create` with `toCreateZoneSetRequest(draft)` and the attempt key (20.11). A 201 sets the new revision as the Active_Zone_Set, reloads the layer and announces (20.14). There is no update or delete endpoint in the table (20.15).

### Demand (`demand/`)

```ts
// demand-draft.ts
export interface OdRow { rowKey: string; cell: OdCell }      // rowKey is UI-only, never sent
export interface DemandDraft { zoneSetRevisionId: string; trafficInputs: readonly TrafficInput[];
  rows: readonly OdRow[]; timeProfile: TimeProfile; seed: number }
export const DEFAULT_TIME_PROFILE: TimeProfile;   // 25200, 28800, 900, [0.2, 0.3, 0.3, 0.2] (A-07)
export function initialDemandDraft(i: { zoneSetRevisionId: string; odInputs: DemandOdInputs | null;
  odInputsZoneSet: string | null; seed: number }): DemandDraft;                           // 21.2
export function toCreateDemandBuildRequest(d: DemandDraft): CreateDemandBuildRequest;    // 22.21, no extra fields

// traffic-inputs.ts (21.4)
export function setTrafficInputFlags(inputs: readonly TrafficInput[], edgeId: string, zoneId: string,
  flags: { source: boolean; sink: boolean }): readonly TrafficInput[];                   // both false → removed
export function trafficInputState(inputs: readonly TrafficInput[], edgeId: string): 'SOURCE' | 'SINK' | 'BOTH' | 'NONE';

// validate-demand-draft.ts (22.9–22.16, 22.37, 21.8, SD-2)
export interface DemandIssue { code: DemandIssueCode; severity: 'ERROR'; path: string; message: string; affectedIds: readonly string[] }
export function validateDemandDraft(draft: CreateDemandBuildRequest, zoneSet: ZoneSet,
  opts?: { bicycleEnabled?: boolean }): readonly DemandIssue[];

// time-profile.ts, class-totals.ts
export function cellTripTotal(vehiclesPerHour: number, t: TimeProfile): number | null;  // null when the window is not a multiple of 3600
export function classTotals(odMatrix: OdMatrix, t: TimeProfile): ReadonlyArray<{ vehicleClass: VehicleClass; vehiclesPerHour: number; trips: number | null }>;
export function sliceLabels(t: TimeProfile): ReadonlyArray<{ n: number; start: string; end: string }>;   // HH:MM of simulation time, no time zone

// desire-lines.ts, desire-line-width.ts (Requirement 23)
export const MIN_DESIRE_LINE_WIDTH_PX = 1, MAX_DESIRE_LINE_WIDTH_PX = 12;
export function desireLineWidth(volume: number, maxVolume: number): number | null;
export interface DesireLine { lineId: string; originZoneId: string; destinationZoneId: string; volume: number; through: boolean }
export function deriveDesireLines(odMatrix: OdMatrix, zones: ZoneSet, classes: ReadonlySet<VehicleClass>):
  { lines: readonly DesireLine[]; sameZone: ReadonlyArray<{ zoneId: string; volume: number }> };
export function zoneCentroid(polygon: Polygon): Position;          // area-weighted centroid of the outer ring
export function sortDesireRows(lines: readonly DesireLine[], column: DesireColumn, dir: 'ascending' | 'descending'): readonly DesireLine[];
export function desireTableRows(d: ReturnType<typeof deriveDesireLines>, zones: ZoneSet): DesireTableModel;  // drawn rows + same-zone group
```

`validateDemandDraft` runs two layers, in the order the shared fixtures assume:

1. **Schema layer.** `parseContract('CreateDemandBuildRequest', draft)`. When it fails, the function returns only the schema issues and does not run the builder layer: each field error becomes an issue at its path with code `OD_BUS_NOT_ALLOWED` when the field code is `OD_BUS_NOT_ALLOWED` (22.12), and `VALIDATION_ERROR` otherwise (22.11, 22.12, 22.13 with ED-12). A `bus` cell is therefore always a schema-layer error, alone or with other defects, matching the `od-bus` fixture's "not reached" and the builder's 11.15 and 11.16 (ED-16).
2. **Builder layer**, mirroring synthetic-demand `validate_semantics` checks 1, 3 to 13, in that order, and returning every issue found:

| # | Check | Code | Path |
|---|---|---|---|
| 1 | window length is a positive multiple of 3600 | `VALIDATION_ERROR` | `/timeProfile/timeWindow` |
| 3 | `sliceSeconds` divides the window | `VALIDATION_ERROR` | `/timeProfile` |
| 4 | `startSeconds` and `sliceSeconds` are multiples of 60 (22.37, synthetic-demand 11.13, ED-13) | `VALIDATION_ERROR` | `/timeProfile` |
| 5 | `sliceShares` length equals the slice count (synthetic-demand 11.14, SD-8) | `VALIDATION_ERROR` | `/timeProfile/sliceShares` |
| 6 | no negative share, \|Σ − 1\| ≤ `SLICE_SHARE_SUM_TOLERANCE` | `VALIDATION_ERROR` | `/timeProfile/sliceShares` |
| 7 | cell count ≤ zones² × vehicle classes | `VALIDATION_ERROR` | `/odMatrix` |
| 8 | origin, then destination zone exists | `OD_UNKNOWN_ZONE` | `/odMatrix/{i}/originZoneId` or `/destinationZoneId` |
| 9 | not one Surrounding_Zone on both ends | `OD_SURROUNDING_SELF_PAIR` | `/odMatrix/{i}` |
| 10 | `bicycle` only when `bicycleEnabled` (P1, 22.5) | `VALIDATION_ERROR` | `/odMatrix/{i}/vehicleClass` |
| 11 | input zone exists, is SURROUNDING, and `edgeId` ∈ its `gatewayEdgeIds` | `TRAFFIC_INPUT_NOT_GATEWAY` | `/trafficInputs/{k}/edgeId` |
| 12 | cell with vph > 0: origin has Source_Edges | `ZONE_HAS_NO_SOURCE` | `/odMatrix/{i}/originZoneId` |
| 13 | same: destination has Sink_Edges | `ZONE_HAS_NO_SINK` | `/odMatrix/{i}/destinationZoneId` |

Source and Sink_Edges follow synthetic-demand `effective_zones`: an Internal_Zone uses its `sourceEdgeIds` and `sinkEdgeIds`; a Surrounding_Zone uses the Traffic_Input edges marked SOURCE or BOTH, and SINK or BOTH. Checks 12 and 13 skip cells with an unknown zone, so one defect yields one code. Builder checks 2 (`maxDemandWindowSeconds`) and 14 (`maxDemandTrips`) need Limits_Parameters the browser does not read; the server reports them as `DEMAND_TRIP_CAP_EXCEEDED` or `VALIDATION_ERROR`, and the editor shows them through 22.24 and 22.25.

`desireLineWidth(volume, maxVolume)` returns `null` for `volume ≤ 0` and otherwise `min(MAX, max(MIN, MAX × volume / maxVolume))`. The `min` only matters for `volume > maxVolume`, which callers never pass. `deriveDesireLines` sums `vehiclesPerHour` per ordered zone pair over the selected classes, keeps pairs with volume > 0, marks `through` when both zones are SURROUNDING, and lists same-zone sums separately (23.1, 23.9). `lineId` is `${originZoneId}\u0000${destinationZoneId}` encoded with `encodeURIComponent`, so it is a valid `promoteId` value.

- **OD_Table_Editor** is a native `<table>` with `<th scope="col">` headers. Each row has origin and destination `<select>`s over the Active_Zone_Set by name, a vehicle class `<select>` without `bus` (22.3, 22.4), and a number input whose accessible name is "{origin} to {destination}, {class}, vehicles per hour" (22.29). Time_Profile inputs, the shares total, the default note and "Random seed" follow (22.6 to 22.8). Without `demand.edit` the same table renders as text cells (22.28).
- **SyntheticDemandBanner** is `position: sticky` at the top of the demand panel, above the OD table, Traffic_Input_Editor, desire line legend and Demand_Switch_Control, for every role (22.19).
- **DemandBuildPanel**: "Build demand" disabled with "Fix {count} errors before building demand." while any `ERROR` issue exists (22.20); polling and status texts (22.22, 22.23); failure display (22.24, 22.25); a `READY` build offers its `demandRevisionId` in the Demand_Switch_Control (22.26).
- **DemandSwitchControl**: "Current demand: {id} (synthetic)" for every role (24.2); for `demand.edit`, the revision list, the warning, the confirm dialog with "Cancel" focused, disabled with `editor.demandSwitch.unsaved` while the Working_Patch_Set has unsaved operations (24.3 to 24.7). Confirming sends `versions.demandSwitch` with `{ expectedHeadVersionId, demandRevisionId }` and the attempt key (24.8).

Demand events change only `state.demand` (22.27, 21.10). Zone events change only `state.zones` (20.18). Both are checked by Property 22 over the reducer.

### Context_Menu (Requirement 32)

Files in `features/editor/context-menu/`. `menu-model.ts` is pure: `deriveMenuItems(MenuInput)` returns the ordered items of one Menu_Target with `enabled` and a `DisabledReason`, checked in the fixed order permission, no scenario version, preview, save in flight, study area, engine or editor rule. `menu-target.ts` builds that `MenuInput` from the session (`buildMenuInput`), names the item (`targetLabel`), and places it for the keyboard anchor (`positionOf`). `prompts.ts` lists the 3 to 5 catalog keys per item kind (an intersection with a signal has its own set) and fills `{item}` with the kind word and the label. `hit-test.ts` picks the Menu_Target of a right-click: a bus stop marker and the trip line and zone layers through `queryRenderedFeatures` in a 12 px box, road segments and intersections through the same `clickToEvent` rule as a left click; `isClick` is the 4 px rule. `actions.ts` maps an action to session events and to the editor's own navigation (`useSetupFocus().reveal`, `revealAdvanced`, the Back chip bridge for the trips-on-the-map dialog, `focusSoon` for the signal controls and the route editor), with its dependencies injected. `menu-store.tsx` holds the open menu, the return-focus element and the anchor lookup the map registers, and `isMenuKey`. `ContextMenuHost.tsx` sits inside the Map_Provider next to the NetworkOverlay: it listens to MapLibre `mousedown`, `mouseup` and `contextmenu`, registers the anchors, closes the menu on `move`, tool change and selection change, and renders `ContextMenu.tsx`, the ARIA view with the submenu. `EditorView` wraps the body in the provider and opens the menu on the menu key and Shift+F10 outside text fields.

The menu opens on `mouseup`, not `contextmenu`, because Chromium on macOS fires `contextmenu` on press and on Windows on release; `contextmenu` only stops the browser menu over an item. A zone is not selected on right-click: `zoneHighlighted` fits the camera, which would close the menu. `useEditorCompose` in `helper/shell-adapter.tsx` is the only editor reader of `useHelperCompose`.

## Data Models

The editor declares no shape that `@simtj/contracts` has. Shapes below are either imported contracts, scenario-engine types or UI-local state.

### Consumed contracts

| Contract or function | From | Use |
|---|---|---|
| `PatchSet`, `Operation` (5 types), `CreateScenarioVersionRequest`, `ScenarioVersion`, `Scenario`, `CreateScenarioRequest` † | `@simtj/contracts` | engine model, save body (5.5), create body (25.12) |
| `operationTargetKey`, `mergeCandidateOperations` | `@simtj/contracts` (data-contracts 25, G1) | normalization and conflict grouping (9.7, ED-5), Proposal_Preview and merge summary (17.7, 17.24 to 17.26) |
| `NetworkIdIndex`, `checkPatchSetReferences` | `@simtj/contracts` | Network_Context, step 2 (10.2, A-06) |
| `RoadsFeatureCollectionSchema`, `BaseTransitRouteSchema` and their types | `@simtj/geospatial` (geo GP-25, G8; no `data-contracts` contract) | overlay, Network_Context base routes (4.6, 4.9) |
| `FeatureIndex` † | `@simtj/contracts` (geo X-06) | Spatial_Lookup |
| `StudyArea`, `AxisAlignedBox`, `Polygon`, `FixtureBoundaryResponse` †, `CreateStudyAreaRequest` † | `@simtj/contracts` | Requirement 18 |
| `ZoneSet`, `Zone`, `ZoneSetManifest`, `ZoneSetPointer` †, `CreateZoneSetRequest`, `FieldError` | `@simtj/contracts` | Requirements 19, 20 |
| `TrafficInput`, `OdCell`, `OdMatrix`, `TimeProfile`, `CreateDemandBuildRequest`, `DemandBuild`, `DemandPointerView` †, `DemandOdInputs` †, `DemandSwitchRequest`, `VEHICLE_CLASSES`, `SLICE_SHARE_SUM_TOLERANCE`, `SYNTHETIC_DEMAND`, `MAX_ZONES` | `@simtj/contracts` | Requirements 21 to 24 |
| `PlanningProposal` (+ `risks`, `expectedDirection` †), planning request and status contracts †, `ApproveCandidateRequest` † | `@simtj/contracts` (ai-planning A-06) | Requirement 17 |
| `ErrorEnvelope`, `ERROR_CODES`, `Role`, `Permission`, `PERMISSION_MATRIX`, `authorize`, `parseContract`, `canonicalJson`, `CURRENT_SCHEMA_VERSION`, Contract_Constants | `@simtj/contracts` | everywhere |
| `validateStudyAreaBox`, `isAxisAlignedBox`, `boxExtent`, `lookupFeature`, `BoxExtent` | `@simtj/geospatial` | Requirements 8, 18 |
| `RunGate`, `SharedViewState` | shell `event-map.ts` | Requirements 6, 16 |

Contract constants this design needs from `contracts-agent`: `MIN_SIGNAL_CYCLE_SECONDS` 30 and `MAX_SIGNAL_CYCLE_SECONDS` 300 (ED-3). The issue codes `SIGNAL_CYCLE_OUT_OF_RANGE`, `TRANSIT_ROUTE_UNROUTABLE`, `TOPOLOGY_DEAD_END`, `INVALID_OPERATION_TARGET` and `TRIPS_MAY_REROUTE` go into `FIELD_ERROR_CODES` with `retryable: false`, because the Version_Service and Approval_Endpoint return them as `fieldErrors[].code` under top-level `VALIDATION_ERROR` (A-05). `CONFLICTING_OPERATIONS` is already in `ERROR_CODES`, which `fieldErrors[].code` accepts, so it needs no new entry (ED-18).

### Issue codes

| Code | Severity | Raised when | `opId` | `affectedIds` |
|---|---|---|---|---|
| `VALIDATION_ERROR` | ERROR | the `PatchSet` schema or a refinement fails (10.1, 4.4) | operation's `opId` when readable | operation's target IDs |
| `NETWORK_REVISION_MISMATCH` | ERROR | `baseNetworkRevisionId` ≠ context revision (10.2) | – | – |
| `UNKNOWN_REFERENCE` | ERROR | a target ID is not in the index (10.2) | yes | `[unresolvedId]` |
| `INVALID_OPERATION_TARGET` | ERROR | signal op on an unsignalized junction, reverse on a base two-way edge, direction op on a non-canonical twin (10.3, ED-1, ED-6) | yes | `[targetId]` |
| `INVALID_OPERATION_TARGET` | ERROR | `SET_EDGE_DIRECTION` `TWO_WAY` on a lone canonical edge E while a non-twin edge `-E` exists (10.10, X-14) | yes | `[E, -E]` |
| `INVALID_OPERATION_TARGET` | ERROR | `ADD_TRAFFIC_SIGNAL` at a base signalized junction, `REMOVE_TRAFFIC_SIGNAL` at a base unsignalized junction, `SET_SIGNAL_PHASE` at a junction added in the same patch set (31.5) | yes | `[junctionId]` |
| `CONFLICTING_OPERATIONS` | ERROR | `SET_SIGNAL_PHASE` on a junction whose signal the same patch set removes; target stage (31.6) | the `SET_SIGNAL_PHASE` op's, plus `relatedOpIds: [removalOpId]` | `[junctionId]` |
| `CONFLICTING_OPERATIONS` | ERROR | `SET_SIGNAL_PHASE` on a junction at either end of an edge a direction op changes; once per pair, target stage (10.11, ED-18, SL-8) | the `SET_SIGNAL_PHASE` op's, plus `relatedOpIds: [directionOpId]` | `[junctionId, edgeId]` |
| `SIGNAL_CYCLE_OUT_OF_RANGE` | ERROR | effective cycle outside 30 to 300 s at an edited junction, unless grandfathered below (3.4, ED-3) | – | `[junctionId]` |
| `SIGNAL_CYCLE_STILL_OUT_OF_RANGE` | WARNING | effective cycle outside 30 to 300 s but base cycle out of range on the same side and not made worse (3.4, ED-3, A-30) | – | `[junctionId]` |
| `TOPOLOGY_DEAD_END` | ERROR | a junction loses all incoming or all outgoing vehicle arcs (10.4) | – | `[junctionId, ...edgeIds]` |
| `TRANSIT_ROUTE_UNROUTABLE` | ERROR | no bus path between consecutive stops (4.8, 4.9) | route op's `opId` if any | `[routeId, fromStopId, toStopId]` |
| `TRIPS_MAY_REROUTE` | WARNING | any direction operation (12.1) | yes | `[edgeId]` |

### Demand issue codes

| Code | Path pattern | Catalog key |
|---|---|---|
| `VALIDATION_ERROR` | `/odMatrix/{i}/vehiclesPerHour` | `editor.demand.error.vehiclesPerHour` |
| `VALIDATION_ERROR` | `/odMatrix/{i}/vehicleClass` | `editor.demand.error.vehicleClass` |
| `VALIDATION_ERROR` | `/odMatrix/{k}` (duplicate, ED-12), `/odMatrix` (cell count) | `editor.demand.error.duplicateCell` |
| `OD_BUS_NOT_ALLOWED` | `/odMatrix/{i}/vehicleClass` (schema layer only, ED-16) | `editor.demand.error.OD_BUS_NOT_ALLOWED` |
| `OD_UNKNOWN_ZONE` | `/odMatrix/{i}/originZoneId`, `/destinationZoneId` | `editor.demand.error.OD_UNKNOWN_ZONE` |
| `OD_SURROUNDING_SELF_PAIR` | `/odMatrix/{i}` | `editor.demand.error.OD_SURROUNDING_SELF_PAIR` |
| `ZONE_HAS_NO_SOURCE` / `ZONE_HAS_NO_SINK` | `/odMatrix/{i}/originZoneId` / `/destinationZoneId` | `editor.demand.error.ZONE_HAS_NO_SOURCE` / `…_SINK` |
| `TRAFFIC_INPUT_NOT_GATEWAY` | `/trafficInputs/{k}/edgeId` | `editor.demand.error.TRAFFIC_INPUT_NOT_GATEWAY` |
| `VALIDATION_ERROR` | `/timeProfile/timeWindow` | `editor.demand.error.timeWindow` |
| `VALIDATION_ERROR` | `/timeProfile` (divisibility) | `editor.demand.error.timeSlices` |
| `VALIDATION_ERROR` | `/timeProfile` (whole minutes, 22.37, ED-13) | `editor.demand.error.wholeMinutes` |
| `VALIDATION_ERROR` | `/timeProfile/sliceShares` | `editor.demand.error.sliceShares` |

The row number in messages is `i + 1`. The path, not the message, is what the fixture test compares (22.35).

### UI-local shapes

| Shape | Fields | Notes |
|---|---|---|
| `EditorRoute` | `{ scenarioId?, versionId?, areaId?, view?: 'studyArea' }` | parsed with `ID_PATTERNS` and `VersionIdSchema`; `areaId` without `scenarioId` opens Area_Mode (25.1); invalid values show the scenario picker (ED-8) |
| `CreateScenarioState` | `{ name, revisions, selectedId, attempt?, fieldErrors, error? }` | name is held in state only, never logged (25.18) |
| `MergeSummary` | `{ keptCount, replacedCount, addedCount }` | derived per preview (17.24) |
| `CameraView` (Camera_Store value) | `{ center: [lon, lat], zoom 0..24, bearing −180..180, pitch 0..85 }` | strict Zod; anything else is ignored (1.7) |
| `Selection` | `{ kind: 'edge' \| 'junction' \| 'stop' \| 'zone' \| 'desireLine'; id }` | edges are canonical |
| `SaveState` | `idle` · `{ inFlight, attempt }` · `{ conflict, attempt, error }` · `{ failed, attempt, error }` | the same shape for approval, zone set, study area, demand build, demand switch and scenario creation |
| `BoxDraft` | `{ west, south, east, north }` | degrees, rounded to 7 decimals |
| `ZoneDraft` | see `zone-draft.ts` | open rings in memory, closed when sent |
| `DemandDraft` | see `demand-draft.ts` | `rowKey` never leaves the browser |
| Overlay feature properties | `fid`, `kind`, `editable`, `signalized`, `through`, `widthPx`, `bearing`, `name`, `label` | derived in `sources.ts`; no SUMO x/y anywhere (1.9) |

### Message_Catalog additions

All keys live in the `editor` namespace with `en-US` and `es-MX` values, added by `web-shell-agent` through a serialized PR (A-13). Requirements 18 to 25 list their keys with both values, and Requirement 17 lists `editor.proposal.mergeSummary` with both values. Both locales use the same `{keptCount}`, `{replacedCount}`, `{addedCount}`, `{name}` and `{demandRevisionId}` parameters, and the shell's catalog parity check covers them. This design adds:

- `editor.issue.<CODE>` for the nine issue codes, for example `editor.issue.CONFLICTING_OPERATIONS` "Signal timing at {intersection} cannot be saved with the direction change on {roadSegment}: the simulation rebuilds this intersection's signals.", `editor.issue.TRANSIT_ROUTE_UNROUTABLE` "Route {route}: no bus path from stop {fromStop} to stop {toStop}." and `editor.issue.TRIPS_MAY_REROUTE` with the 12.2 text.
- Keys for every quoted string of Requirements 1 to 17 that has no key yet, under `editor.load.*`, `editor.select.*`, `editor.inspector.*`, `editor.direction.*`, `editor.signal.*`, `editor.transit.*`, `editor.save.*`, `editor.conflict.*`, `editor.validation.*`, `editor.runGate.*`, `editor.disclosure.*` and `editor.proposal.*`. Their `en-US` values are the quoted requirement strings, and their `es-MX` values need review by a fluent speaker (A-13).
- `editor.createScenario.inFlight`, "Creating scenario…" / "Creando escenario…", the in-flight reason of 25.11.

`editor.demand.error.wholeMinutes` (22.37) and the Area_Mode keys (`editor.areaMode.banner`, `editor.createScenario.*`, Requirement 25) were design proposals before the amendment and now come from the requirement tables. The earlier placeholder keys `editor.scenario.create`, `editor.scenario.name` and `editor.scenario.demandRevision` are withdrawn. The `es-MX` values of Requirements 17 and 25 still need the fluent-speaker review of A-13.

The shell's catalog check forbids "edge" and "junction" in values, so every user-facing string says "road segment" and "intersection" (glossary exception 1).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Every `FOR ALL` criterion of the requirements is covered below. Where several criteria state the same law, one property covers them. The other properties cover pure logic that `testing.md` puts under mandatory PBT, including UI-state criteria tested through their pure derivation functions or through the session reducer's effect list, not through the DOM. Each property names the function it targets. Properties 1 to 18 run in `packages/scenario-engine`; the rest run in `apps/web` (`pnpm --filter @simtj/web test`).

### Property 1: Edit sequences produce normalized, schema-valid patch sets

*For any* generated Network_Context, starting patch set and sequence of accepted `EditAction`s, including `reverseDirection` on twin pairs and lone edges in every base and effective state, the resulting patch set passes `parseContract('PatchSet')`, holds pairwise distinct `operationTargetKey` values from `@simtj/contracts` (so at most one direction operation per canonical edge, one `SET_SIGNAL_PHASE` per (`junctionId`, `phaseId`) and one transit operation per `routeId`), holds no operation whose effect equals the base, makes `validatePatchSet` report no `INVALID_OPERATION_TARGET` other than the 10.10 case (a lone edge set to `TWO_WAY` while a non-twin `-E` exists), and its effective direction and phase durations equal the last value the sequence chose for each target.

Targets `applyEdit`, `applyPatchSet`.

**Validates: Requirements 2.1, 2.2, 2.4, 2.5, 3.2, 3.5, 9.8**

### Property 2: Invalid edit inputs are rejected and change nothing

*For any* patch set and any edit whose duration is not an integer in 1 to 300, whose headway is not an integer in 1 to 120, which reverses an edge that is two-way in the Effective_Network, which adds a stop already on the route, or which targets a non-canonical twin, `applyEdit` returns `ok: false` with the matching `EditRejection` and the caller's patch set is unchanged.

Targets `applyEdit`.

**Validates: Requirements 2.3, 3.3, 4.3, 4.5**

### Property 3: Edit then undo restores the previous state

*For any* Network_Context, Working_Patch_Set and accepted edit, recording the edit and then calling `undo` returns a patch set whose `serializePatchSet` and `effectiveNetworkKey(applyPatchSet(...))` equal those before the edit, and the redo stack then holds the edited patch set.

Targets `applyEdit`, `record`, `undo`.

**Validates: Requirements 5.1, 5.2, 9.4**

### Property 4: Undo everything then redo everything returns to the end state

*For any* edit sequence of at most `MAX_UNDO_ENTRIES` accepted edits, undoing every edit and then redoing every edit yields a patch set equal to the one after the sequence.

Targets `record`, `undo`, `redo`.

**Validates: Requirements 5.3, 9.5**

### Property 5: The undo stack keeps the newest 200 entries

*For any* edit sequence of length n, `past.length` equals `min(n, 200)`, and `past` holds the n − `past.length` + 1-th to n-th previous patch sets in order.

Targets `record`.

**Validates: Requirements 5.4**

### Property 6: `applyPatchSet` is pure

*For any* Network_Context and schema-valid patch set, calling `applyPatchSet` leaves the canonical JSON of both arguments unchanged, and two calls return Effective_Networks with equal `effectiveNetworkKey`.

Targets `applyPatchSet`.

**Validates: Requirements 9.2**

### Property 7: Operation order does not change the Effective_Network

*For any* patch set that passes the `PatchSet` schema, including its `CONFLICTING_OPERATIONS` refinement, and any permutation of its operations, `effectiveNetworkKey(applyPatchSet(ctx, p))` equals `effectiveNetworkKey(applyPatchSet(ctx, permuted))`.

Targets `applyPatchSet`.

**Validates: Requirements 9.6**

### Property 8: Equal patch sets serialize to identical JSON

*For any* patch set and any permutation of its operations, `serializePatchSet` returns identical strings, the operations of `normalizePatchSet(p)` are ordered by `type` and then by the contract `operationTargetKey`, and `normalizePatchSet` is idempotent.

Targets `serializePatchSet`, `normalizePatchSet`.

**Validates: Requirements 9.7**

### Property 9: Generated route and zone IDs are fresh

*For any* set of taken IDs and random source, `newRouteId` returns an ID with prefix `route-` that matches `SumoIdSchema` and is not taken, and `newZoneId` returns a `SumoIdSchema` ID that is not taken.

Targets `newRouteId`, `newZoneId`.

**Validates: Requirements 4.1, 20.8**

### Property 10: Removing a route undoes its creation and marks base routes removed

*For any* Network_Context, patch set and route that is not a base route, upserting and then removing it returns the original patch set. *For any* base route, removing it leaves exactly one `REMOVE_TRANSIT_ROUTE` operation for that `routeId`.

Targets `applyEdit`.

**Validates: Requirements 4.7**

### Property 11: Validation is deterministic and sorted

*For any* input value and Network_Context, two calls of `validatePatchSet` return deeply equal Validation_Results, and the issues are sorted by `code`, then `opId`, then `affectedIds`.

Targets `validatePatchSet`.

**Validates: Requirements 10.6**

### Property 12: Operation order does not change the Validation_Result

*For any* patch set, valid or defective, and any permutation of its operations, `validatePatchSet` returns deeply equal Validation_Results.

Targets `validatePatchSet`.

**Validates: Requirements 10.7**

### Property 13: Validity counts errors only, and the cap is exact

*For any* patch set and Network_Context, `issues.length` ≤ `MAX_FIELD_ERRORS`, `truncated` is true exactly when the uncapped list is longer, `valid` is true exactly when the uncapped list has no `ERROR` issue, and when steps 1 to 3 report nothing the `WARNING` issues are exactly one `TRIPS_MAY_REROUTE` per direction operation, carrying its `edgeId`.

Targets `validatePatchSet`.

**Validates: Requirements 10.5, 12.1, 12.5**

### Property 14: One injected defect is reported with its code and IDs

*For any* valid patch set on a generated Network_Context and one injected defect (a schema violation including a route with 1 or 101 stops, a foreign `baseNetworkRevisionId`, an unknown edge, junction, phase, stop or route ID, a signal operation on an unsignalized junction, a reverse on a base two-way edge, a direction operation on a non-canonical twin, `SET_EDGE_DIRECTION` `TWO_WAY` on a lone edge E while a non-twin `-E` exists, a `SET_SIGNAL_PHASE` on an end junction of an edge a direction operation changes, or phase durations whose cycle falls outside the bounds), `validatePatchSet` returns an `ERROR` issue with the code of the Issue codes table for that defect, the defective operation's `opId` where the table names one, `relatedOpIds` for `CONFLICTING_OPERATIONS`, and the table's `affectedIds`. For the conflict defect, exactly one `CONFLICTING_OPERATIONS` issue exists per injected pair, and no step 5 to 8 issue is returned.

Targets `validatePatchSet`, `arbDefectivePatchSetFor`.

**Validates: Requirements 3.4, 4.4, 10.1, 10.2, 10.3, 10.10, 10.11, 10.12**

### Property 15: Dead-end detection equals a brute-force degree count

*For any* generated network and direction-only patch set, the `TOPOLOGY_DEAD_END` issues of `validatePatchSet` equal those of a reference function that counts incoming and outgoing vehicle arcs per junction in the base and in the effective network, junction for junction and with the same changed `edgeId`s.

Targets `validatePatchSet` (topology step), `arcsOf`.

**Validates: Requirements 10.4**

### Property 16: Transit routability equals a reference path search

*For any* generated network with base routes and any patch set of direction and transit operations, the `TRANSIT_ROUTE_UNROUTABLE` issues equal those of a reference that runs a depth-first search per stop pair over the effective bus arcs, checks every upserted route, and, when a direction operation exists, checks every base route pair that is routable in the base network.

Targets `validatePatchSet` (transit step), `graph.ts`.

**Validates: Requirements 4.8, 4.9**

### Property 17: The Network_Context builder accepts consistent artifacts and rejects each inconsistency

*For any* generated consistent `NetworkIdIndex` and `RoadsFeatureCollection` pair, `buildNetworkContext` returns `ok: true`, pairs twins exactly when both IDs `x` and `-x` exist with swapped junctions, and gives each canonical edge the base direction of ED-1. *For any* single injected inconsistency (another `networkRevisionId`, a missing or extra edge or junction, an unknown junction or stop edge, a different phase set, a `transitRoutes` `routeId` set that differs from the index transit route IDs, or a base route `stopId` that is not a known stop), it returns `ok: false` with the matching error. *For any* consistent pair, `baseTransitRoutes` holds exactly the `roads.transitRoutes` entries, keyed by their `osm-route-<relationId>` IDs.

Targets `buildNetworkContext`.

**Validates: Requirements 1.3, 4.6**

### Property 18: The loaded network data is never modified

*For any* generated `roads.geojson` and sequence of editor events (edits, undo, redo, preview, selection), the SHA-256 of the canonical JSON of the `roads.geojson` features is the same before and after, and the overlay source builders return new objects.

Targets `reduce`, `edgeSourceData`, `changeSourceData`.

**Validates: Requirements 2.7**

### Property 19: Overlay sources mirror the network and the changes

*For any* `roads.geojson`, `edgeSourceData` has exactly one feature per edge with `fid` equal to the `edgeId` and `editable` equal to `inStudyArea`. *For any* patch set and set of proposal `opId`s, `changeSourceData` has exactly one feature per canonical edge whose effective direction differs from its base, with coordinates in travel order (reversed for `ONE_WAY_REVERSE`) and `label` `'proposal'` exactly when the operation that changes the edge has an `opId` in the set, and `'user'` otherwise, so in a merged Proposal_Preview only candidate operations carry the AI label.

Targets `edgeSourceData`, `changeSourceData`.

**Validates: Requirements 1.4, 2.6, 17.6, 17.7**

### Property 20: Only in-study-area canonical features are listed and editable

*For any* `roads.geojson` and search text, `featureListEntries` lists exactly the canonical edges and the junctions whose features are in the study area, labeled with the street name when present and the ID otherwise, and the filtered list is the subset whose label contains the text case-insensitively. *For any* edge and `ControlAvailability`, `inspectorControls` includes direction controls exactly when the edge is canonical, `inStudyArea` is true and `direction.*` is available.

Targets `featureListEntries`, `inspectorControls`.

**Validates: Requirements 8.4, 19.13**

### Property 21: Control availability equals the Permission_Matrix (exhaustive)

*For all* 4 Roles and every `ControlId` in `CONTROL_PERMISSION_MAP`, including the entries of Requirements 18, 20 to 24 and 25 (`createScenario.open`, `createScenario.submit` → `scenarioVersion.save`), `deriveControlAvailability` with the shell's `checkPermission` over a snapshot where the project is visible returns `true` exactly when `PERMISSION_MATRIX[role][CONTROL_PERMISSION_MAP[control]]` is `ALLOW`. The test enumerates the whole domain.

Targets `deriveControlAvailability`.

**Validates: Requirements 15.18, 25.7**

### Property 22: The Run_Gate follows its rule table

*For any* combination of `runCreateAllowed`, `areaMode`, `readOnly`, `scenarioVersionId`, `validationValid`, `hasUnsavedChanges` and `previewOpen`, `deriveRunGate` equals a reference rule table: hidden with no reason when `run.create` is denied or the session is in Area_Mode; in Read_Only_Mode enabled with the `scenarioVersionId` exactly when valid, otherwise `VALIDATION_ERRORS`; while editing `UNSAVED_CHANGES` when there are unsaved changes or an open preview, otherwise `VALIDATION_ERRORS` when invalid, otherwise enabled with the `scenarioVersionId`.

Targets `deriveRunGate`.

**Validates: Requirements 6.5, 6.7, 12.5, 16.2, 16.3, 16.4, 16.5, 25.5**

### Property 23: "Approve as new version" follows its rule table

*For any* `proposal.approve` availability, preview Validation_Result and network match flag, `approveControlState` returns `absent` when the permission is denied, `disabled` with `editor.proposal.networkMismatch` on a mismatch, `disabled` with `editor.proposal.invalid` and N equal to the `ERROR` count when invalid, and `enabled` otherwise.

Targets `approveControlState`.

**Validates: Requirements 17.9, 17.13, 17.14, 17.15**

### Property 24: Save requests carry the loaded lineage and demand

*For any* loaded `ScenarioVersion`, head read at load, and Working_Patch_Set, the body of the `versions.create` effect emitted by `saveRequested` has `parentVersionId` equal to the loaded `versionId`, `expectedHeadVersionId` equal to the head at load (or to the re-read head for "Save as branch"), `demandRevisionId` equal to the loaded version's, and `patchSet` equal to `normalizePatchSet(working)`.

Targets `reduce` (`saveRequested`, `saveAsBranchRequested`).

**Validates: Requirements 5.5, 11.2, 24.14**

### Property 25: One idempotency key per attempt

*For any* sequence of save, approval, zone set, study area, demand build, demand switch and scenario creation events, including manual retries and "Save as branch", every request effect of one attempt carries the same `idempotencyKey`, and requests of different attempts carry different keys.

Targets `reduce`, `attempts.ts`.

**Validates: Requirements 5.6, 11.2, 17.17, 18.16, 20.11, 22.21, 24.8, 25.12**

### Property 26: Failed or in-flight writes never change the user's work

*For any* editor state and any error envelope code other than `VERSION_CONFLICT` returned to a save, the Working_Patch_Set and Edit_History are unchanged and no new version is loaded. *For any* approval error, the Proposal_Preview is kept and no version is loaded. *For any* error envelope returned to a scenario creation, the entered name and selection are kept and no scenario version is loaded. *For any* edit or zone event that arrives while a save or zone set save is in flight, `reduce` returns the same patch set or Zone_Draft and no effect.

Targets `reduce`.

**Validates: Requirements 5.8, 5.9, 15.15, 17.19, 17.20, 20.16, 25.14, 25.15**

### Property 27: Requests never modify stored resources

*For any* sequence of editor events, every API effect names an endpoint of the editor table, none uses `PUT`, `PATCH` or `DELETE`, every `POST` is a create, build, switch, approval or planning request, and Zone_Layer events emit only the reads `zoneSets.get`, `zoneSets.list` and `zoneSets.artifact` plus artifact fetches.

Targets `reduce`, `endpoints.ts`.

**Validates: Requirements 11.4, 19.15, 20.15**

### Property 28: "Unsaved changes" means the patch set differs from the loaded one

*For any* sequence of edits, undos and redos, `hasUnsavedChanges` is true exactly when `serializePatchSet(working)` differs from `serializePatchSet(loadedPatchSet)`.

Targets `hasUnsavedChanges`, `reduce`.

**Validates: Requirements 11.5**

### Property 29: Read_Only_Mode records nothing and keeps unsaved work after a role change

*For any* read-only state and any sequence of edit, undo, redo and shortcut events, `reduce` leaves the Working_Patch_Set and Edit_History unchanged and emits no `beforeunload` registration. *For any* editing state with unsaved operations, a role change to a role without `scenarioVersion.save` sets `readOnly`, keeps the Working_Patch_Set and Edit_History, and sets `roleChangedNotice`.

Targets `reduce`.

**Validates: Requirements 15.8, 15.14**

### Property 30: Opening and closing a preview is a no-op for the user's work

*For any* `PlanningProposal` candidate and editor state, opening its merged Proposal_Preview, dispatching any edit events while it is open, and closing it leaves the Working_Patch_Set, Edit_History and Validation_Result equal to their state before, and emits no API effect.

Targets `reduce` (`previewOpened`, `previewClosed`), `buildProposalPreview`.

**Validates: Requirements 17.7, 17.10, 17.11, 17.12**

### Property 31: Demand and zone editing stay in their own slice

*For any* Demand_Draft events (Traffic_Input changes, OD row edits, Time_Profile edits, seed edits, "Build demand" and every build status response from a stubbed Api_Client) and any Zone_Drawing_Tool events, the Working_Patch_Set, Edit_History, loaded `ScenarioVersion` and unsaved-changes flag are unchanged, demand events leave the Zone_Draft unchanged, zone events leave the Demand_Draft unchanged, and no effect targets a scenario version route.

Targets `reduce`.

**Validates: Requirements 20.18, 21.10, 22.26, 22.27, 22.34**

### Property 32: Logs carry no user text, values or URLs

*For any* generated session content (goal text, Planning_Note, `rationale`, `assumptions`, `risks`, scenario names, OD values, Traffic_Inputs, Time_Profiles, patch set bodies, presigned URLs and tokens) and any event sequence, no string of that content appears in the lines captured from the Client_Logger sink, and every entry has only keys of the `editor-log.ts` type.

Targets `editorLog`, `Effect_Runner`.

**Validates: Requirements 13.4, 17.22, 22.30, 25.18**

### Property 33: Camera persistence round-trips and is throttled

*For any* valid `CameraView`, `parseCameraEntry(serializeCameraEntry(v))` equals `v`, and *for any* string that is not a valid entry, `parseCameraEntry` returns `null`. *For any* sequence of move timestamps, consecutive Camera_Store writes are at least 500 ms apart and the last view of the sequence is written.

Targets `parseCameraEntry`, `serializeCameraEntry`, `cameraWriter`.

**Validates: Requirements 1.6, 1.7**

### Property 34: Status polls are at least 2 seconds apart

*For any* sequence of response times and poll completions, `nextPollDelay` schedules each read at least 2,000 ms after the previous read started, and no read is scheduled after a terminal status.

Targets `nextPollDelay`, `pollPlan`.

**Validates: Requirements 17.3, 18.17, 22.22**

### Property 35: The Box_Validator matches the reference model

*For all* generated GeoJSON Polygons (valid boxes in both orientations, rings of 4, 5 or 6 positions, unclosed rings, rings with holes, rotated rectangles, zero-width or zero-height boxes, repeated corners, boxes crossing each Fixture_Boundary side, and boxes just below, at and above the cap) and all `maxStudyAreaKm2` values from 0.1 to 10, `validateStudyAreaBox` from `@simtj/geospatial` returns exactly the codes of an independent reference model of `geospatial-persistence` 1.2, 1.3 and 1.8.

Targets `validateStudyAreaBox` (consumer-side check of the imported function).

**Validates: Requirements 18.24**

### Property 36: Boxes inside an accepted box are accepted

*For any* Box_Draft that `validateStudyAreaBox` accepts and any Box_Draft contained in it with width and height greater than 0, the contained box is accepted too.

Targets `validateStudyAreaBox`, `boxDraftToPolygon`.

**Validates: Requirements 18.25**

### Property 37: Box_Draft and Box_Polygon round-trip

*For any* Box_Draft, `polygonToBoxDraft(boxDraftToPolygon(d))` equals `d`, and `boxDraftToPolygon(d)` is an Axis_Aligned_Box whose ring is counterclockwise and starts at the south-west corner.

Targets `boxDraftToPolygon`, `polygonToBoxDraft`.

**Validates: Requirements 18.26**

### Property 38: Box corners, nudges and resizes keep the box well formed

*For any* two positions, `boxFromCorners(a, b)` equals `boxFromCorners(b, a)` and has `west` ≤ `east` and `south` ≤ `north`. *For any* Box_Draft and sequence of nudges, width and height are unchanged within 1e-7 degrees. *For any* sequence of resizes with a step s, `west` and `south` are unchanged and width and height stay at least s.

Targets `boxFromCorners`, `nudgeBox`, `resizeBox`.

**Validates: Requirements 18.4, 18.6, 18.7**

### Property 39: The Active_Zone_Set follows its precedence

*For any* list of `READY` Zone_Set_Pointers, user choice and demand revision zone set, `chooseActiveZoneSet` returns the user choice when it is in the list, else the demand revision's zone set when it is in the list, else the newest pointer by `createdAt`, else `null`.

Targets `chooseActiveZoneSet`.

**Validates: Requirements 19.1**

### Property 40: Zone and gateway sources mirror the zone set

*For any* `ZoneSet`, study area box, `roads.geojson` and Traffic_Inputs, `zoneSourceData` has one feature per Zone with its `zoneId`, name and kind, and `gatewaySourceData` has one diamond per (Surrounding_Zone, Gateway_Edge) pair at the polyline end closer to the box ring with the label parameter equal to the Zone name, plus one ▶ marker per SOURCE or BOTH input and one ◀ marker per SINK or BOTH input at that end.

Targets `zoneSourceData`, `gatewaySourceData`.

**Validates: Requirements 19.5, 19.8, 21.5**

### Property 41: A Zone_Draft round-trips to the stored zones

*For any* `ZoneSet`, `toCreateZoneSetRequest(zoneDraftFromZoneSet(zs, id))` has, per Zone, the same `zoneId`, name, kind, closed outer ring and `gatewayEdgeIds`, and the `parentZoneSetRevisionId` equal to `id`.

Targets `zoneDraftFromZoneSet`, `toCreateZoneSetRequest`.

**Validates: Requirements 20.3**

### Property 42: Vertex edits keep a polygon, and internal zones have no gateways

*For any* Zone_Draft zone and sequence of `VertexOp`s, the zone keeps at least 3 distinct vertices, a remove that would go below 3 returns `MIN_VERTICES` with the zone unchanged, and the request ring is closed. *For any* Surrounding_Zone, `setZoneKind(z, 'INTERNAL')` returns an empty `gatewayEdgeIds` and `gatewaysCleared` is true exactly when the zone had at least one.

Targets `applyVertexOp`, `setZoneKind`.

**Validates: Requirements 20.7, 20.10**

### Property 43: Zone set field errors are listed by zone name

*For any* Zone_Draft and list of `fieldErrors` whose paths are `/zones/features/{i}` or below it, `zoneSetErrorRows` returns one row per field error, naming `zones[i].name`, with the catalog key for its code. A path without an index gives a row with no zone name.

Targets `zoneSetErrorRows`.

**Validates: Requirements 20.12**

### Property 44: The Demand_Draft starts from the matching revision or the defaults

*For any* `odInputs`, its zone set ID, the Active_Zone_Set and a seed, `initialDemandDraft` copies the `odInputs` Traffic_Inputs, OD cells and Time_Profile exactly when the zone set IDs are equal, and otherwise returns no Traffic_Inputs, no rows, `DEFAULT_TIME_PROFILE` and the given seed.

Targets `initialDemandDraft`.

**Validates: Requirements 21.2**

### Property 45: Traffic_Input checkboxes set exactly one state per edge

*For any* Traffic_Inputs and sequence of (`edgeId`, `zoneId`, source, sink) flag changes, each edge has at most one Traffic_Input, `trafficInputState` equals SOURCE, SINK, BOTH or NONE as the last flags for that edge say, and an edge whose last flags are both false has no Traffic_Input.

Targets `setTrafficInputFlags`, `trafficInputState`.

**Validates: Requirements 21.4**

### Property 46: One injected demand defect yields the builder's code and path

*For all* Demand_Drafts generated over generated Zone_Sets that are valid except for exactly one injected defect (an unknown Zone, a negative or fractional `vehiclesPerHour`, a `bus` cell, a duplicate cell, a Surrounding_Zone self-pair, a Zone with no Source_Edges or Sink_Edges, a Traffic_Input on a non-gateway edge, a window that is not a multiple of 3,600 s, a start or slice that is not a whole minute, or shares that do not sum to 1, or a `sliceShares` count that differs from the slice count), `validateDemandDraft` returns an `ERROR` issue with the code and path that `synthetic-demand` assigns to that defect and the shared fixtures fix. *For any* draft with at least one `bus` cell, alone or with other defects, the result holds only schema-layer issues, with one `OD_BUS_NOT_ALLOWED` issue at `/odMatrix/{i}/vehicleClass` per `bus` cell.

Targets `validateDemandDraft`.

**Validates: Requirements 21.8, 22.10, 22.11, 22.12, 22.13, 22.14, 22.15, 22.16, 22.31, 22.37**

### Property 47: Valid demand drafts have no errors in any order

*For all* valid Demand_Drafts generated over generated Zone_Sets, `validateDemandDraft` returns no `ERROR` issue, and permuting the OD cells or the Traffic_Inputs still returns no `ERROR` issue.

Targets `validateDemandDraft`.

**Validates: Requirements 22.32**

### Property 48: Per-class trip totals add up

*For all* valid Demand_Drafts, the sum of the `trips` values of `classTotals` equals the sum of `cellTripTotal` over all OD cells, and each class's `vehiclesPerHour` equals the sum over that class's cells.

Targets `classTotals`, `cellTripTotal`.

**Validates: Requirements 22.18, 22.33**

### Property 49: The build request holds exactly the five input fields

*For any* Demand_Draft, `toCreateDemandBuildRequest` returns an object whose keys are a subset of `zoneSetRevisionId`, `trafficInputs`, `odMatrix`, `timeProfile` and `seed`, includes the first, second, third and fifth, has no `rowKey`, and lists the OD cells in row order.

Targets `toCreateDemandBuildRequest`.

**Validates: Requirements 22.21**

### Property 50: Desire line width is monotone in volume

*For all* integers `maxVolume` from 1 to 1,000,000 and `volume1`, `volume2` with 0 < `volume1` ≤ `volume2` ≤ `maxVolume`, `desireLineWidth(volume1, maxVolume)` ≤ `desireLineWidth(volume2, maxVolume)`.

Targets `desireLineWidth`.

**Validates: Requirements 23.12**

### Property 51: Zero volume draws nothing, and the largest volume draws the widest line

*For all* integers `maxVolume` from 1 to 1,000,000, `desireLineWidth(0, maxVolume)` is `null` and `desireLineWidth(maxVolume, maxVolume)` equals `MAX_DESIRE_LINE_WIDTH_PX`.

Targets `desireLineWidth`.

**Validates: Requirements 23.13**

### Property 52: Desire line widths stay inside their bounds

*For all* integers `maxVolume` from 1 to 1,000,000 and `volume` from 1 to `maxVolume`, `desireLineWidth(volume, maxVolume)` lies in [`MIN_DESIRE_LINE_WIDTH_PX`, `MAX_DESIRE_LINE_WIDTH_PX`].

Targets `desireLineWidth`.

**Validates: Requirements 23.14**

### Property 53: Desire lines conserve volume and match the table

*For all* Demand_Drafts and Vehicle_Class filters, `deriveDesireLines` returns one line per ordered pair of different Zones with selected volume > 0, `through` is true exactly when both Zones are Surrounding_Zones, the line volumes plus the same-zone volumes equal the sum of `vehiclesPerHour` of the selected cells, the Desire_Line_Table rows equal the drawn lines one for one, and every drawn feature's `widthPx` equals `desireLineWidth(volume, max line volume)`.

Targets `deriveDesireLines`, `desireLineSourceData`, `desireTableRows`.

**Validates: Requirements 23.1, 23.2, 23.4, 23.7, 23.9, 23.15**

### Property 54: Table sorting is a sorted permutation that toggles

*For any* Desire_Line rows and column, `sortDesireRows(rows, column, 'ascending')` is a permutation of the rows ordered by that column with ties broken by `lineId`, and `'descending'` yields the column keys in reverse order.

Targets `sortDesireRows`.

**Validates: Requirements 23.8**

### Property 55: The Proposal_Preview is the contract merge, and the summary counts add up

*For all* generated loaded patch sets and `PlanningProposal` candidates, including candidates that replace a direction operation with the other direction type on the same edge, replace a `SET_SIGNAL_PHASE`, replace an `UPSERT_TRANSIT_ROUTE` with a `REMOVE_TRANSIT_ROUTE` of the same route, and add new targets, `buildProposalPreview(loaded, proposal, candidateId).operations` equals `mergeCandidateOperations(loaded.operations, candidate.operations)` from `@simtj/contracts` element for element, the preview `baseNetworkRevisionId` equals the loaded one, and `mergeSummary` gives `keptCount + replacedCount = |loaded.operations|`, `keptCount + addedCount = |preview operations|` and `replacedCount` equal to the number of loaded operations whose `operationTargetKey` occurs among the candidate operations.

Targets `buildProposalPreview`, `mergeSummary`.

**Validates: Requirements 17.7, 17.24, 17.26**

### Property 56: "Create" is enabled exactly when the dialog is complete

*For all* generated scenario names (empty, whitespace-only, padded and ordinary), demand revision lists (empty or not), selections (none, listed, unlisted) and in-flight flags, `createControlState` returns `enabled` exactly when `name.trim()` is not empty, a demand revision is selected, the selection is in the listed `READY` revisions and no request is in flight, and otherwise returns `disabled` with `noDemand` when the list is empty or no `READY` zone set exists.

Targets `createControlState`.

**Validates: Requirements 25.10, 25.11, 25.19**

### Property 57: The run request carries only the documented defaults
*For all* scenario version ids, `buildCreateRunRequest` returns a body that parses as `CreateRunRequest`, has exactly the keys `projectId`, `scenarioId`, `scenarioVersionId`, `seed` and `durationSeconds`, and sets `seed` and `durationSeconds` to `DEFAULT_RUN_SEED` and `DEFAULT_RUN_DURATION_SECONDS`.
Targets `buildCreateRunRequest`.
**Validates: Requirements 30.6, 30.10**
### Property 58: The Simulate control is enabled only when every precondition holds
*For all* modes, load states, Run_Gates, permissions, preview, validation counts and in-flight flags, `deriveSimulateControl` is `hidden` exactly when the role may not run, the mode is not a loaded version or the gate is not visible. It is `enabled` only with no preview, no save or run in flight and a demand revision; the `run` mode needs an enabled gate, and the `applyAndRun` mode needs the `UNSAVED_CHANGES` gate, zero `ERROR` issues and `scenarioVersion.save`.
Targets `deriveSimulateControl`.
**Validates: Requirements 30.1, 30.2, 30.3, 30.4, 30.11**
### Property 59: Signal add and remove follow the reference model and undo restores exactly

*For all* edit sequences on a generated Network_Context, the Effective_Network `signalized` set equals the base signals plus `ADD_TRAFFIC_SIGNAL` junctions minus `REMOVE_TRAFFIC_SIGNAL` junctions computed by `referenceSignalized` (`testing/reference-model.ts`), a junction has phases exactly when it is a surviving base signal, and every accepted edit followed by undo restores the previous patch set exactly. The injected defects of Property 14 cover the signal add and remove cases of 31.5 and 31.6.

Targets `applyPatchSet`, `applyEdit` and `undo`.

**Validates: Requirements 31.1, 31.2, 31.3, 31.4, 31.5, 31.6, 31.7**

### Property 60: The context menu items and their reasons match the reference model
*For all* generated `MenuInput` values, `deriveMenuItems` returns the same ordered actions, and for each disabled action the same first reason, as a reference model written as a decision list per action (`menu-model.property-60.test.ts`). Every item has a reason exactly when it is disabled.
Targets `deriveMenuItems`.
**Validates: Requirements 32.4, 32.5, 32.13**
### Property 61: A phase edit conflicts exactly when its junction or a group mate is removed
*For all* generated signal programs (`tlsId` or none per junction), removal sets and phase-edit sets, `validatePatchSet` returns `CONFLICTING_OPERATIONS` for a `SET_SIGNAL_PHASE` exactly when its junction has a `REMOVE_TRAFFIC_SIGNAL` or shares a known `tlsId` with a junction that has one, and is valid otherwise.
Targets `validatePatchSet` with `NetworkContext.signalProgramIds` (`signal-groups.test.ts`).
**Validates: Requirements 31.13**
## Error Handling

### Rules

- Every request goes through the Api_Client. The only other network call is the presigned artifact fetch (13.1).
- Errors render through the shell's `ErrorMessage`: catalog copy for the code, "Reference: {correlationId}", and "Try again" only when `retryable` is true (13.2). The server `message` is never rendered (web-shell 15.14), so where a criterion says "show the Error_Envelope message", the design shows the Error_Presenter copy for that envelope.
- Success UI renders only from an `ok: true` result (web-shell `useAction`). A failed write never shows a saved version, a built demand revision or a prepared study area.
- A failed write keeps the user's draft: Working_Patch_Set, Edit_History, Box_Draft, Zone_Draft, Demand_Draft, Proposal_Preview and the Create_Scenario_Dialog inputs stay in state (5.8, 15.15, 17.19, 18.21, 20.13, 22.25, 24.12, 25.14, 25.15).
- Field errors are placed next to their input when the path matches one, and listed otherwise (web-shell 6.4).

### Load failures

| Condition | Outcome |
|---|---|
| Version, scenario or area `NOT_FOUND` (including a project whose `deleting` flag is set, ED-17) | Error_Presenter copy and `correlationId`, no Network_Overlay (15.16) |
| Area_Mode study area not `READY` | The 18.17 status text, no Network_Overlay, no "Create scenario" (25.2) |
| An artifact route or presigned fetch fails | Error copy, "Retry" when retryable, no partial overlay (1.8) |
| An artifact fails `parseContract`, or `buildNetworkContext` returns `VALIDATION_ERROR` | "The network data is invalid." with the load's `correlationId`, editing disabled (13.3) |
| Index, Feature_Index or patch set `networkRevisionId` ≠ `baseNetworkRevisionId` | "This map does not match the scenario's network." with the `correlationId`, every editing control disabled, no overlay (1.3) |
| Zone set read, zone artifact or `odInputs` fails | Error copy in the zone panel only; the Network_Overlay and editing stay available (19.16) |
| Zone set manifest on another network | `editor.zones.networkMismatch`, no Zone_Layer (19.2) |
| Map style fails (Map_Provider `status: 'failed'`) | The shell shows its map error; the feature list, Inspector, issue list and save stay usable, because they do not depend on the canvas |

### Write failures

| Request | Code | Outcome |
|---|---|---|
| Save | `VERSION_CONFLICT` | ConflictDialog (11.1) |
| Save | `VALIDATION_ERROR` with `fieldErrors` code `DEMAND_SWITCH_REQUIRED` | `editor.demandSwitch.error.DEMAND_SWITCH_REQUIRED` with `correlationId` (24.13) |
| Save | `VALIDATION_ERROR` with scenario-engine codes in `fieldErrors` | Listed in the issue list as server issues. This means client and server validation disagree, which is logged as `failureCategory: 'VALIDATION_DRIFT'` with the codes only |
| Save | `NETWORK_REVISION_MISMATCH` (409, geo GP-3) | Network mismatch message |
| Save | `FORBIDDEN`, `NOT_FOUND`, `IDEMPOTENCY_CONFLICT`, `SERVICE_UNAVAILABLE`, `UNKNOWN` | Error copy; retryable ones offer "Try again" with the same attempt key (ED-10) |
| Approval | `FORBIDDEN`, `VALIDATION_ERROR`, `NOT_FOUND`, `VERSION_CONFLICT` | Error copy, preview kept; `VERSION_CONFLICT` adds "Reload latest version" (17.19, 17.20) |
| Planning request or poll | any envelope, or status `FAILED` | Error copy, no candidate (17.4) |
| Study area | `VALIDATION_ERROR` at `/boundary` with `NOT_A_BOX`, `OUTSIDE_FIXTURE_BOUNDARY`, `AREA_TOO_LARGE`, `SELF_INTERSECTING` | The matching `editor.studyArea.invalid.*` text even when the local check passed (18.20) |
| Study area | `status: FAILED` | `failure.code`, its `editor.studyArea.failure.*` text or the Error_Presenter copy for unknown codes (for example `PREPARATION_TASK_FAILED`), each reason code and count, `correlationId` (18.19) |
| Zone set | `VALIDATION_ERROR` | One row per field error with the zone name (20.12) |
| Zone set | `NETWORK_NOT_READY`, `FORBIDDEN`, other | `editor.zones.error.NETWORK_NOT_READY` or Error copy (20.13) |
| Demand build | `ZONE_SET_NOT_READY`, `FORBIDDEN`, `VALIDATION_ERROR`, `SERVICE_UNAVAILABLE` | Error copy, `fieldErrors` mapped to demand issues (22.25) |
| Demand build | top-level `OD_BUS_NOT_ALLOWED` (every field error is a `bus` cell, synthetic-demand 11.15) | Error copy for `OD_BUS_NOT_ALLOWED`; `fieldErrors` mapped by field code, the same issues as for a mixed `VALIDATION_ERROR` (11.16, ED-16). The class select offers no `bus`, so this needs a drifted or hand-built draft |
| Create scenario | `VALIDATION_ERROR` | One message per `fieldErrors` entry beside its input, name and selection kept (25.14) |
| Create scenario | `FORBIDDEN`, `NOT_FOUND`, any 409, other | Error copy and `correlationId`, inputs kept, no scenario loaded, "Retry" only when retryable, with the same attempt key (25.15) |
| Any project route, mid-session | `NOT_FOUND` (project deleted or being deleted, ED-17) | Every poll stops, drafts stay in state, Error copy without "Retry" |
| Demand build | `status: FAILED` | `failure.code` with `editor.demand.error.<code>` when it exists (`DEMAND_TRIP_CAP_EXCEEDED`, `DEMAND_UNROUTABLE_THRESHOLD`), the Error_Presenter copy otherwise (22.24) |
| Demand switch | `VALIDATION_ERROR` with `DEMAND_REVISION_UNCHANGED` | `editor.demandSwitch.error.DEMAND_REVISION_UNCHANGED` (24.10) |
| Demand switch | `VERSION_CONFLICT` | Error copy with "Reload latest version" (24.11) |
| Any | a `ControlId` the Permission_Check allowed returns `FORBIDDEN` | Error copy and no success state. The next token refresh re-evaluates the controls (15.13) |

### Internal faults

- An exception inside the reducer is a bug. The shell's FeatureBoundary catches render errors and logs `RENDER_ERROR` without message or stack. The reducer is total over its event union, and Property 1, 26, 29, 30 and 31 exercise it with generated events.
- Effects whose responses arrive after unmount or after the session moved to another version are dropped by a session token check (`loadToken` in each effect), so a late response never overwrites newer state.

## Testing Strategy

### Layers

| Layer | Runner | Scope |
|---|---|---|
| Property tests, Properties 1 to 18 | Vitest + fast-check, `pnpm --filter @simtj/scenario-engine test` | engine functions over generated Network_Contexts and patch sets |
| Property tests, Properties 19 to 56 | Vitest + fast-check, jsdom, `pnpm --filter @simtj/web test` | the pure derivation functions and the session reducer named per property |
| Engine examples | Vitest | per requirement: happy path, one invalid input asserting the code, the Zona Río fixture tests below |
| Reducer examples | Vitest | load, save, conflict, branch, reload, preview, approval, study area, zone set, demand build and switch sequences with explicit effects; Area_Mode load (25.1, 25.2, 25.6), scenario creation success and errors (25.13 to 25.15), a mid-session `NOT_FOUND` stopping polls (ED-17) |
| Component tests | Vitest + Testing Library + MSW, jsdom, with `FakeMap` implementing `MapPort` | per-role tests (15.17, 16.6, 17.23, 19.17, 24.16, 25.20), focus order (7.1, 15.11), keyboard paths, messages, absence of denied controls in the DOM, the merge summary text in panel and dialog (17.24), the Area_Mode banner and hidden editing controls (25.3 to 25.5), the 25.12 request body |
| Accessibility (jsdom) | axe-core in `pnpm --filter @simtj/web test` | editor view with the Zona Río fixture, Read_Only_Mode view, Study_Area_Selector, Zone_Drawing_Tool with Vertex_List_Editor, OD table, Desire_Line_Table and Proposal_Review_Panel; fail on `serious` or `critical`; `color-contrast` disabled because jsdom cannot compute it (7.6, 15.12) |
| Browser tests | `pnpm --filter @simtj/web test:browser` (shell config, gap G-13) | real MapLibre with a local style fixture: sources, layers, feature state, images, line offset; axe with `color-contrast`; ConfirmDialog focus trap and return (17.21, 24.15, 25.16); BoxHandle arrow keys not panning the map |
| E2E | Playwright, `pnpm test:e2e` | 7.7, 18.28, 20.20, 22.36, 25.21 keyboard-only flows (gap G-09 on ownership) |
| Static checks | `pnpm lint`, `pnpm typecheck`, tests | engine purity lint (9.3), demand logic purity test (ED-7), no `fetch(` outside `effect-runner.ts` (13.1), no role read from route, storage or body (15.1), no local grant table (15.2), `validateStudyAreaBox` imported from `@simtj/geospatial` (18.23), README lists every `IssueCode` (10.8), no local `operationTargetKey` or merge rule and `mergeCandidateOperations` imported from `@simtj/contracts` (17.25), `BaseTransitRouteSchema` and `RoadsFeatureCollectionSchema` imported from `@simtj/geospatial` and not redeclared (G8) |

### Fixture tests

- **One invalid patch set per issue code** on the Zona Río reference network (`fixtures/zona-rio/reference/`), each asserting the code and `affectedIds` (10.9). The valid counterpart of each is a happy-path test. Two more cases (10.10, 10.11): `TWO_WAY` on a lone Zona Río edge E in a context built from the reference artifacts plus one injected non-twin `-E` edge (real netconvert output rarely holds one), asserting `INVALID_OPERATION_TARGET` with `[E, -E]`; and a `SET_SIGNAL_PHASE` on a signalized Zona Río junction with a changing direction operation on an incident edge, asserting one `CONFLICTING_OPERATIONS` with both `opId`s and `[junctionId, edgeId]`, plus the counterpart where the direction operation sits on a non-incident edge and no conflict is reported.
- **Box parity** (18.27): a committed set of at least 10 boundaries under `apps/web/src/features/editor/study-area/__fixtures__/boundaries.json`, including the Fixture_Boundary and one box per code. `validateStudyAreaBox` and the `services/api` pure core `checkCreateAreaBoundary` must return the same codes. The Area_Service core lives in `services/api`, which the web app cannot import, so the expected codes are committed in the fixture and `geo-agent` runs the same file on its side (gap G-04).
- **Demand drafts** (22.35): every case under `DEMAND_DRAFT_FIXTURES_DIR` runs through `validateDemandDraft`, including `od-duplicate-key` (`/odMatrix/{k}`, 22.13), `slice-not-minute-aligned` (22.37), `slice-count-mismatch` (`/timeProfile/sliceShares`) and `od-bus` (schema layer only). The test asserts the schema layer's expected code and paths when the schema rejects, and otherwise the builder layer's `{ code, path }`, or no `ERROR` issue for `null`.
- **Zone_Validator codes** (20.21): one stubbed 400 per code, asserting the message names the zone.
- **Zona Río zones and demand** (19.17, 22.36): `fixtures/zona-rio/zones/` and `fixtures/zona-rio/demand/` drive the per-role zone tests and the desire line and OD table examples.

### Property test configuration

- Library: `fast-check` from the pnpm catalog, under Vitest. It is not reimplemented.
- Budget: 100 runs per property from the root `vitest.setup.ts`. No test passes `numRuns` or `seed` (repo-scaffold WS-PBT). Property 21 enumerates its whole domain (4 Roles × every `ControlId`) in one loop, which is stronger than sampling.
- Tagging: each test sits in `describe('Feature: 2d-editor')`, is titled `Property N: <title> (Validates: Requirements X.Y)`, and carries the comment `// Feature: 2d-editor, Property N: <property text>`.
- One property-based test per property.
- Generators: shared shapes come from `@simtj/contracts/testing` (`PatchSet`, `Operation`, `NetworkIdIndex`, `ZoneSet`, `CreateDemandBuildRequest`, `PlanningProposal`, `SumoId`). Network_Context, edit sequences and defect injection come from `@simtj/scenario-engine/testing`. Generated networks are small random directed graphs with twin pairs, lone edges (some with a non-twin `-E` edge, 10.10), bus permissions, signalized junctions and routes, plus a sampled sub-graph mode over the Zona Río reference network for realistic IDs. Generators stay inside Contract_Constants bounds.
- Shrunk counterexamples become committed example tests once fixed (`testing.md`).

### Performance evidence (Requirement 14)

`validate.bench.test.ts` builds a 200-operation patch set on the Zona Río reference network, runs `validatePatchSet` 20 times, and prints median and p95 without asserting the 300 ms hypothesis (14.4). The human-run measurements of 14.1 (first render, click to highlight, validator duration, plus the box size update of 18.9 and the demand validator of 22.9) go into `PERFORMANCE.md` with date, browser, hardware, commit SHA and feature counts, and every target in that file is labeled a hypothesis until a measured value sits beside it (14.2, 14.3). Zod parse time of `roads.geojson` and `feature-index.json` in the browser is recorded too (R-04).

### Negative checks (run once, recorded in the PR)

| Check | Mutation | Expected |
|---|---|---|
| 9.3 | Add `import { readFileSync } from 'node:fs'` to an engine file | `pnpm lint` fails |
| ED-7 | Import `react` into `demand/logic/` | the purity test fails |
| 15.18 | Flip one `CONTROL_PERMISSION_MAP` entry | Property 21 fails |
| 10.7 | Report RF-02 conflicts on the second occurrence only | Property 12 fails |
| 13.4 | Add `goal` to an `editorLog` call through a type cast | Property 32 fails |
| 17.25 | Build the preview as `[...loaded.operations, ...candidate.operations]` | Property 55 fails |

### Definition of done evidence

The PR records the exit codes and summary lines of `pnpm --filter @simtj/scenario-engine test`, `pnpm --filter @simtj/web test`, `pnpm --filter @simtj/web test:browser`, `pnpm lint`, `pnpm typecheck` and `pnpm build`, the property count that ran, the axe violation counts, the benchmark output and the `PERFORMANCE.md` numbers as measured. E2E results are reported only if the suite ran; otherwise the blocker is stated.

## Cross-spec gaps found

| ID | Owner | Gap | Proposed resolution |
|---|---|---|---|
| G-01 | Requirements (2d-editor) | No requirement covered creating a scenario in the UI (ED-9). | **Resolved (2026-10-31, G2):** Requirement 25. |
| G-02 | `geo-agent`, `contracts-agent` | Base transit routes (ordered stops, headway) were in no artifact (ED-4, A-03). | **Resolved (G8):** geo 10.9 to 10.12 add `roads.geojson` `transitRoutes`, typed by `BaseTransitRouteSchema` in `@simtj/geospatial`. `ai-planning-agent` `get_transit_routes` can read the same data. |
| G-03 | `contracts-agent` | `MIN_SIGNAL_CYCLE_SECONDS`, `MAX_SIGNAL_CYCLE_SECONDS`; the five editor issue codes in `FIELD_ERROR_CODES`; `FeatureIndex` (geo X-06); the geo X-03 views, including `CreateScenarioRequest`; `ScenarioPage`; `DemandOdInputs` (synthetic-demand X-01); the planning request, status and GET response contracts with `risks` and `expectedDirection` (ai-planning A-06). `RoadsFeatureCollection` is no longer asked of `contracts-agent` (G8, geo GP-25). | One serialized contracts PR before the editor PR rebases. |
| G-04 | `geo-agent` | The editor needs `gatewayCandidateEdges(featureIndex, box, toleranceMeters)` exported from `@simtj/geospatial` (20.9). The box parity fixture (18.27) needs `checkCreateAreaBoundary` run on the same committed file in `services/api`. | Export the function; run the shared boundary fixture in the `services/api` test suite. |
| G-05 | `web-shell-agent` | `editor` namespace keys: the tables of Requirements 17 (`editor.proposal.mergeSummary`) and 18 to 25 with their `en-US` and `es-MX` values, `editor.issue.<CODE>`, `editor.createScenario.inFlight`, and Requirements 1 to 17 strings without keys (A-13). | One serialized `apps/web/src/shared/` catalog PR with `es-MX` review. |
| G-06 | `contracts-agent`, requirements | The `slice-not-minute-aligned` demand draft fixture (SD-2). 22.13 named `/odMatrix`, the fixture names `/odMatrix/{k}` (ED-12). | **Requirements part resolved (2026-10-31):** 22.13 amended, 22.37 added. The fixture remains with synthetic-demand X-01. |
| G-07 | `web-shell-agent` | `SendArgs` has no caller `idempotencyKey`, so a manual "Retry" cannot reuse the attempt's key (ED-10). | Add `idempotencyKey?: string` to `SendArgs`; the client uses it when present for every attempt and retry. |
| G-08 | `web-shell-agent`, open owner | `useBlocker` needs a data router (`createBrowserRouter`). The owner of the "Run simulation" control that reads `editor.runGate` is not named (A-09). | Confirm the shell mounts a data router. Name the Run control owner (likely `simulation-lifecycle` UI or the shell). |
| G-09 | `integration-owner` | The four editor E2E criteria (7.7, 18.28, 20.20, 22.36) need tests under `tests/e2e/**`, which `map-editor-agent` does not own. | `integration-owner` writes them from the scenarios in this design, or `structure.md` grants `tests/e2e/editor/**` to `map-editor-agent`. |
| G-10 | Requirements text | 2.2 versus 10.3 on base two-way edges (ED-2), **resolved by A-21**. Still open: 1.8 and 5.8 say "Error_Envelope message", while the shell never renders server text. A-07 is resolved (the approval path is TypeScript in `services/api`). A-10's Session_Role is the shell's `useCurrentRole()` (web-shell G-7). A-14's note that D-14 is missing from the register is stale. | One-line amendments. |
| G-11 | `simulation-agent` | How netconvert applies `SET_EDGE_DIRECTION` to a twin pair and `TWO_WAY` to a lone edge (ED-1, R-01). | **Resolved (2026-10-31, simulation-lifecycle X-14, X-08, A-26):** the Patch_Applier mapping is fixed. The one case it cannot apply (lone `TWO_WAY` with a non-twin `-E`) is rule 10.10, and the regenerated signal program at a direction-changed junction (SL-8) is rule 10.11 (ED-18). |
| G-12 | `planning-agent` | Candidates that target a non-canonical twin will fail preview validation with `INVALID_OPERATION_TARGET` (ED-1). | The planning tools should expose canonical edge IDs only, and the Output_Guard should reject non-canonical direction targets. |
| G-13 | `web-shell-agent` | `vitest.browser.config.ts` must include `src/features/**/*.browser.test.tsx`, and the axe browser run must cover the editor views. | Include glob in the shell's browser config. |
| G-14 | `geo-agent` | G8 makes `@simtj/scenario-engine` import `RoadsFeatureCollectionSchema` and `BaseTransitRoute` from `@simtj/geospatial`, while `services/api` imports both packages. A future `@simtj/geospatial` import of `@simtj/scenario-engine` would create a package cycle. | Geo keeps `@simtj/geospatial` depending only on `@simtj/contracts` and pure libraries (geo design, module rules), or moves the roads schema into `packages/contracts` (GP-25 alternative). |

## Risks and Mitigations

| ID | Risk | Mitigation |
|---|---|---|
| R-01 | Twin pairing by the `-` prefix misses pairs that netconvert names differently, so some two-way streets show as two one-way edges. | `buildNetworkContext` logs the pair count; the Zona Río reference build measures it. Fallback: pair by swapped (`fromJunctionId`, `toJunctionId`) when the prefix rule finds nothing, behind a decision recorded here. |
| R-02 | Editor topology and routability use the edge graph, not SUMO lane connections, so SUMO may still find unroutable trips. | `TRIPS_MAY_REROUTE` disclosure and the "Planned changes, not simulated" label. SUMO-side validation in `simulation-lifecycle` stays authoritative. |
| R-03 | Rendering every Zona Río edge, junction and stop as GeoJSON exceeds the frame budget on low-end laptops. | Base sources are set once; changes go to a small source. Measure first render and click-to-highlight (14.1) before optimizing. |
| R-04 | Zod parsing of large `roads.geojson` and `feature-index.json` in the browser is slow. | Measured and recorded. If too slow, parse in a Web Worker; that keeps the contract check (13.3). |
| R-05 | The editor waits on serialized shared-file PRs (contracts, shell catalog, Api_Client, geo exports). | Open them first (G-02 to G-07, G-13). Engine work and pure feature logic can proceed against the published contract shapes in parallel. |
| R-06 | OD volumes read as measured counts. | The sticky Synthetic_Demand_Banner on every demand view, the "not simulated or observed" desire line legend and the "(synthetic)" current demand text. |
| R-07 | Client and server validation drift (Box_Validator, Demand_Draft_Validator, `validatePatchSet` versions). | The box validator and patch set validator are the same code on both sides. Demand rules are pinned by the shared fixtures. Server errors are always shown, and a server-only patch set issue is logged as `VALIDATION_DRIFT`. |
| R-08 | `validatePatchSet` is too slow for 200 operations with many base routes, because a direction operation triggers re-checking every base route. | One BFS per distinct source stop per call, early exit, and the benchmark (14.4). If the measured p95 is over budget, cache base-network reachability per Network_Context in a `WeakMap`, which stays pure from the caller's view. |
| R-09 | UI gating drifts from the server after a role change inside one token lifetime. | Controls derive from the shared Permission_Matrix (Property 21). `FORBIDDEN` responses render through the Error_Presenter with the draft kept. |
| R-10 | jsdom cannot run MapLibre, so component tests miss real rendering faults. | `FakeMap` covers source and layer wiring in jsdom; browser-mode tests with a local style fixture check real rendering, feature state and images. |
| R-11 | Repeated nudges near the `maxStudyAreaKm2` cap flip validity through floating-point drift. | `roundCoord` to 7 decimals after every step; the server result is authoritative and shown (18.20). |
