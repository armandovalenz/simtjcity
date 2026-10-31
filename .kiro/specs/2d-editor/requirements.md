# Requirements Document

## Introduction

`2d-editor` lets a planner open a study area, see the road segments and intersections of its exact network revision on a MapLibre 2D map, and build a patch set of direction, signal-timing and transit operations. The pure TypeScript Scenario_Engine holds the patch set model, apply/undo/redo and mechanical validation, so the same validation gates both human edits and approved planning proposals. Saving creates a new immutable scenario version through the geospatial-persistence API and never overwrites an existing one.

- **Owner:** `map-editor-agent` (development agent).
- **Owned paths (per `structure.md`):** `apps/web/src/features/editor/**`, `packages/scenario-engine/**`.
- **Consumes read-only:** `packages/contracts` (`PatchSet`, `ScenarioVersion`, `NetworkIdIndex`, `ErrorEnvelope`, `PlanningProposal`, Contract_Constants, Reference_Checker, Role, Permission, Permission_Matrix, Authorizer); `packages/geospatial` (Spatial_Lookup); `apps/web/src/shared/` (Api_Client, Map_Provider, App_Event_Bus, `announce()`, Error_Presenter, Message_Catalog, Session_Role); the Planning_API and the Approval_Endpoint; `fixtures/zona-rio/`.
- **Depends on:** `geospatial-persistence` (network revision artifacts, Feature_Index, scenario version API), `web-shell-auth` (shell, auth, Api_Client, Map_Provider, Session_Role), `ai-planning-agent` (Planning_API, `PlanningProposal`, Approval_Endpoint contract; Requirement 17 only), and transitively `data-contracts`.
- **Access control (D-06, `docs/ACCESS_CONTROL.md`):** editing and saving require `scenarioVersion.save`; the Run_Gate requires `run.create`; the proposal review UI requires `proposal.request` and `proposal.approve`. The Editor_Module only hides controls. The Version_Service, the Planning_API and the Approval_Endpoint enforce every permission server-side, and their owning specs carry the server-side tests for every role.
- **AI-DLC wave:** Wave 3 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G3:** direction, signal and transit edits saved as an immutable scenario version.
- **Provided interface:** `validatePatchSet` (Requirement 10) is the mechanical gate that the `ai-planning-agent` approval path reuses before an approved proposal becomes a scenario version.
- **Merge rule:** the owned paths are not shared files. Any change this spec needs in `packages/contracts` or `apps/web/src/shared/` goes through a separate serialized PR by the owning development agent, merged before the dependent editor PR rebases.

**Out of scope:**

- SUMO-side validation, netconvert application of the patch set, demand rerouting and run creation. These belong to `simulation-lifecycle`.
- Persistence internals: DynamoDB items, S3 keys, conditional writes, idempotency records, authorization checks and network preparation. These belong to `geospatial-persistence`.
- Patch set and operation schemas, the Reference_Checker and Contract_Constants values. These belong to `data-contracts`.
- AI proposal generation, the Planning_API and the Output_Guard. These belong to `ai-planning-agent`. The Approval_Endpoint implementation belongs to `geospatial-persistence` (`ai-planning-agent` A-03). The proposal review UI is in scope here (Requirement 17, `ai-planning-agent` A-05).
- Server-side authorization, project membership checks and the server-side per-role tests. These belong to the endpoint owners (`geospatial-persistence`, `ai-planning-agent`); the Authorizer and Permission_Matrix belong to `data-contracts`.
- Sign-in, routing, Live_Region, Label_Bar and tile licensing. These belong to `web-shell-auth`.
- 3D playback, live MQTT status and run comparison. These belong to `3d-playback`, `realtime-mqtt` and `scenario-comparison`.

## Glossary

- **Editor_Module**: The Feature_Module in `apps/web/src/features/editor/` that renders the editing UI.
- **Scenario_Engine**: The pure TypeScript package `packages/scenario-engine` with no DOM, network or AWS dependency.
- **Network_Context**: The read-only inputs for one network revision that the Scenario_Engine reads: the `NetworkIdIndex`, the edge and junction features of `roads.geojson` with their from/to junctions, digitized direction and bus permission, the base signal program durations per `junctionId` and `phaseId`, and the `edgeId` of each transit stop (Assumption A-03).
- **Editor_Session**: The in-memory state of one opened scenario version: the loaded `ScenarioVersion`, the Network_Context, the working patch set, the Edit_History and the current selection.
- **Working_Patch_Set**: The patch set being edited in an Editor_Session, cumulative against `baseNetworkRevisionId` (Assumption A-04).
- **Effective_Network**: The direction, signal and transit state that results from applying the Working_Patch_Set to the Network_Context.
- **Edit_History**: The undo and redo stacks of Working_Patch_Set states in an Editor_Session.
- **Patch_Set_Validator**: The exported Scenario_Engine function `validatePatchSet(patchSet, networkContext)` that returns a Validation_Result.
- **Validation_Result**: `{ valid, issues, truncated }`, where `valid` is true only when no issue has severity `ERROR`.
- **Validation_Issue**: `{ code, severity, message, opId?, affectedIds }` with `severity` `ERROR` or `WARNING` and `affectedIds` a list of `edgeId`, `junctionId`, `phaseId`, `routeId` or stop IDs.
- **Network_Overlay**: The MapLibre layers the Editor_Module mounts on the Map_Provider for edges, junctions, transit stops, transit routes and the operations of the Working_Patch_Set.
- **Inspector_Panel**: The side panel that shows the selected road segment or intersection and the editing controls for it.
- **Save_Controller**: The Editor_Module component that sends the scenario version creation request.
- **Run_Gate**: The "Run simulation" control state that the Editor_Module publishes on the App_Event_Bus.
- **Camera_Store**: Browser `localStorage` entries keyed `simtj.editor.camera.<projectId>.<areaId>` holding `center`, `zoom`, `bearing` and `pitch`.
- **Session_Role**: The single Role value of the signed-in user, read by the Auth_Module from the validated ID token `cognito:groups` claim that the Pre_Token_Trigger sets (Assumption A-10).
- **Read_Only_Mode**: The Editor_Session state, entered when the Authorizer denies `scenarioVersion.save` for the Session_Role, in which the scenario version is viewable and no editing or save control is rendered.
- **Control_Permission_Map**: The exported Editor_Module constant that maps each role-gated control to exactly one Permission.
- **Proposal_Review_Panel**: The Editor_Module panel that requests planning proposals, lists candidates, previews a candidate and approves it through the Approval_Endpoint.
- **Proposal_Preview**: A non-persisted Working_Patch_Set `{ schemaVersion, baseNetworkRevisionId, operations }` built from one `PlanningProposal` candidate, held apart from the user's own Working_Patch_Set and Edit_History.
- **Planning_API**: `POST /projects/{projectId}/ai/planning-requests` and `GET /projects/{projectId}/ai/planning-requests/{requestId}`, as defined in the `ai-planning-agent` spec.
- **Approval_Endpoint**: `POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/approve`, as defined in the `ai-planning-agent` spec.
- **Planning_Request_Status**, **Expected_Direction**, **Planning_Note**: As defined in the `ai-planning-agent` spec.
- **Api_Client**, **Map_Provider**, **App_Event_Bus**, **Live_Region**, **Client_Logger**, **`announce()`**, **Auth_Module**, **Error_Presenter**, **Message_Catalog**: As defined in the `web-shell-auth` spec.
- **Reference_Checker**, **Network_Id_Index**, **Contract_Constants**, **Role**, **Permission**, **Permission_Matrix**, **Authorizer**: As defined in the `data-contracts` spec.
- **Pre_Token_Trigger**: The Cognito pre token generation Lambda trigger described in `docs/ACCESS_CONTROL.md`.
- **Spatial_Lookup**, **Feature_Index**, **Version_Service**, **Artifact_Access_Service**: As defined in the `geospatial-persistence` spec.
- **study area**, **network revision**, **demand revision**, **scenario**, **scenario version**, **patch set**, **operation**, **run**, **baseline**, **edge**, **junction**: As defined in `.kiro/steering/glossary.md`. User-facing copy says "road segment" and "intersection"; code, types and logs say `edge` and `junction`.

## Requirements

### Requirement 1: Open a study area and its scenario version (REQ-2D-EDITOR-01, P0)

**User Story:** As a planner, I want to open a study area and see its road segments and intersections from the exact network revision of my scenario version, so that my edits target the network that will be simulated.

#### Acceptance Criteria

1. WHEN the user opens a scenario in the Editor_Module, THE Editor_Module SHALL load the scenario version named in the route, or the scenario `headVersionId` when the route names no version, through the Api_Client.
2. WHEN the scenario version loads, THE Editor_Module SHALL fetch `roads.geojson`, the `NetworkIdIndex` and the Feature_Index of the version's `baseNetworkRevisionId` through presigned URLs from the Artifact_Access_Service.
3. IF the `networkRevisionId` of the loaded `NetworkIdIndex` or Feature_Index differs from the version's `baseNetworkRevisionId`, THEN THE Editor_Module SHALL show "This map does not match the scenario's network." with the `correlationId`, disable every editing control, and render no Network_Overlay.
4. WHEN the network artifacts load, THE Editor_Module SHALL render the Network_Overlay with every edge and junction feature in `roads.geojson` and SHALL style edges whose `inStudyArea` property is `false` as context with no editing controls.
5. WHEN the network artifacts load, THE Editor_Module SHALL initialize the Working_Patch_Set from the loaded version's patch set and render its operations in the Network_Overlay.
6. WHEN the map is moved, THE Editor_Module SHALL write the camera `center`, `zoom`, `bearing` and `pitch` to the Camera_Store at most once per 500 ms.
7. WHEN the user reopens the same `projectId` and `areaId`, THE Editor_Module SHALL restore the camera from the Camera_Store, and IF no entry exists or the entry fails parsing, THEN THE Editor_Module SHALL fit the camera to the study area `bboxWgs84`.
8. IF an artifact request fails, THEN THE Editor_Module SHALL show the Error_Envelope message and `correlationId`, offer "Retry", and render no partial Network_Overlay.
9. THE Editor_Module SHALL read every geometry as WGS84 `[longitude, latitude]` and SHALL accept no SUMO local x/y from any API response.

### Requirement 2: Direction operations in an overlay (REQ-2D-EDITOR-02, P0)

**User Story:** As a planner, I want to make a road segment one-way in either direction, two-way, or reversed, so that I can test street direction changes without touching the source map data.

#### Acceptance Criteria

1. WHEN the user chooses "One-way (forward)", "One-way (reverse)" or "Two-way" for a selected edge, THE Scenario_Engine SHALL record a `SET_EDGE_DIRECTION` operation with `direction` `ONE_WAY_FORWARD`, `ONE_WAY_REVERSE` or `TWO_WAY` for that `edgeId`.
2. WHEN the user chooses "Reverse direction" for a selected one-way edge, THE Scenario_Engine SHALL record a `REVERSE_DIRECTION` operation for that `edgeId`.
3. WHILE the selected edge is two-way in the Effective_Network, THE Inspector_Panel SHALL disable "Reverse direction" and show "Two-way road segments cannot be reversed."
4. WHEN the user records a direction operation for an `edgeId` that already has a direction operation in the Working_Patch_Set, THE Scenario_Engine SHALL replace the earlier operation, so the Working_Patch_Set holds at most one direction operation per `edgeId`.
5. WHEN a direction operation would make the edge's Effective_Network direction equal to its base direction, THE Scenario_Engine SHALL remove the direction operation for that `edgeId` instead of recording it.
6. WHEN the Working_Patch_Set changes, THE Network_Overlay SHALL show each changed edge with a direction arrow and a dashed outline that differ from unchanged edges in shape as well as color.
7. FOR ALL Working_Patch_Sets, THE Editor_Module SHALL leave the loaded `roads.geojson` features byte-identical, verified by a test that hashes the features before and after a sequence of edits (invariant property).

### Requirement 3: Signal phase timing (REQ-2D-EDITOR-03, P0)

**User Story:** As a planner, I want to change phase durations at a signalized intersection with range and cycle checks, so that I only save timings the simulation can run.

#### Acceptance Criteria

1. WHEN the user selects a junction listed in `signalizedJunctionIds`, THE Inspector_Panel SHALL list every `phaseId` of that junction with its base and Effective_Network `durationSeconds` and the total cycle length.
2. WHEN the user enters a phase duration, THE Scenario_Engine SHALL record a `SET_SIGNAL_PHASE` operation for that `junctionId` and `phaseId`, replacing any earlier operation for the same pair.
3. IF the entered duration is not an integer from `MIN_SIGNAL_PHASE_SECONDS` (1) to `MAX_SIGNAL_PHASE_SECONDS` (300), THEN THE Inspector_Panel SHALL show "Phase duration must be a whole number from 1 to 300 seconds." beside the field and THE Scenario_Engine SHALL record no operation.
4. IF the sum of Effective_Network phase durations of a junction falls outside `MIN_SIGNAL_CYCLE_SECONDS` to `MAX_SIGNAL_CYCLE_SECONDS` (Assumption A-05), THEN THE Patch_Set_Validator SHALL return an `ERROR` issue with code `SIGNAL_CYCLE_OUT_OF_RANGE` and the `junctionId` in `affectedIds`.
5. WHEN the user enters a duration equal to the base duration, THE Scenario_Engine SHALL remove the `SET_SIGNAL_PHASE` operation for that pair.
6. WHILE the selected junction is not in `signalizedJunctionIds`, THE Inspector_Panel SHALL show "This intersection has no traffic signal." and no timing controls.

### Requirement 4: Transit route editing (REQ-2D-EDITOR-04, P0)

**User Story:** As a planner, I want to create and edit a bus route with ordered existing stops and a headway, so that transit changes are versioned and validated like street changes.

#### Acceptance Criteria

1. WHEN the user starts "New bus route", THE Editor_Module SHALL generate a `routeId` with prefix `route-` that is absent from `transitRouteIds` and the Working_Patch_Set, and SHALL record an `UPSERT_TRANSIT_ROUTE` operation with `mode` `BUS` once the route has 2 stops.
2. WHEN the user selects a transit stop while editing a route, THE Editor_Module SHALL append the stop ID to `stopIds`, and THE Inspector_Panel SHALL list stops in travel order with "Move up", "Move down" and "Remove" controls for each.
3. IF the user adds a stop ID already in the route, THEN THE Inspector_Panel SHALL show "This stop is already on the route." and leave `stopIds` unchanged.
4. IF a route has fewer than 2 stops or more than `MAX_STOPS_PER_ROUTE` (100), THEN THE Patch_Set_Validator SHALL return an `ERROR` issue with code `VALIDATION_ERROR` and the `routeId` in `affectedIds`.
5. WHEN the user enters a headway, THE Inspector_Panel SHALL accept only integers from 1 to `MAX_HEADWAY_MINUTES` (120) and show "Headway must be a whole number from 1 to 120 minutes." otherwise.
6. WHEN the user edits a route listed in `transitRouteIds`, THE Scenario_Engine SHALL record an `UPSERT_TRANSIT_ROUTE` operation with the existing `routeId`.
7. WHEN the user removes a route listed in `transitRouteIds`, THE Scenario_Engine SHALL record a `REMOVE_TRANSIT_ROUTE` operation, and WHEN the user removes a route that exists only in the Working_Patch_Set, THE Scenario_Engine SHALL delete its `UPSERT_TRANSIT_ROUTE` operation.
8. IF no path of bus-permitted edges in their Effective_Network direction connects the edge of a stop to the edge of the next stop, THEN THE Patch_Set_Validator SHALL return an `ERROR` issue with code `TRANSIT_ROUTE_UNROUTABLE` and the `routeId`, `fromStopId` and `toStopId` in `affectedIds`.
9. WHEN a direction operation changes the Effective_Network, THE Patch_Set_Validator SHALL re-check criterion 8 for every route in the Effective_Network, including routes the user did not edit.
10. THE Editor_Module SHALL offer only stops listed in `transitStopIds` and SHALL provide no control to create a stop (Assumption A-02).

### Requirement 5: Undo, redo and immutable save (REQ-2D-EDITOR-05, P0)

**User Story:** As a planner, I want to undo and redo edits and save them as a new scenario version, so that experimenting is cheap and no saved version is lost.

#### Acceptance Criteria

1. WHEN the user records, replaces or removes an operation, THE Scenario_Engine SHALL push the previous Working_Patch_Set onto the undo stack and clear the redo stack.
2. WHEN the user selects "Undo" or presses Ctrl+Z (Cmd+Z on macOS), THE Scenario_Engine SHALL restore the previous Working_Patch_Set and push the current one onto the redo stack.
3. WHEN the user selects "Redo" or presses Ctrl+Shift+Z (Cmd+Shift+Z on macOS), THE Scenario_Engine SHALL restore the next Working_Patch_Set from the redo stack.
4. THE Scenario_Engine SHALL keep at most 200 undo entries and drop the oldest entry beyond that limit.
5. WHEN the user selects "Save as new version" and the Validation_Result is valid, THE Save_Controller SHALL send `POST /projects/{projectId}/scenarios/{scenarioId}/versions` with `parentVersionId` set to the loaded version, `expectedHeadVersionId` set to the scenario head read at load time, the loaded `demandRevisionId` and the Working_Patch_Set.
6. THE Save_Controller SHALL generate one `Idempotency-Key` per save attempt and SHALL reuse it when the Api_Client retries that attempt.
7. WHEN the Version_Service returns the created `ScenarioVersion`, THE Editor_Module SHALL load the new version, clear the Edit_History and call `announce("Saved as version <versionId>.")`.
8. IF the save request fails with any code other than `VERSION_CONFLICT`, THEN THE Editor_Module SHALL keep the Working_Patch_Set and Edit_History, show the Error_Envelope message and `correlationId`, and report no saved version.
9. WHILE a save request is in flight, THE Save_Controller SHALL disable "Save as new version" and every editing control.

### Requirement 6: Validation feedback and simulation gate (REQ-2D-EDITOR-06, P0)

**User Story:** As a planner, I want invalid or conflicting edits highlighted with the affected road segments and intersections named, so that I can fix them before simulating.

#### Acceptance Criteria

1. WHEN the Working_Patch_Set changes, THE Editor_Module SHALL run the Patch_Set_Validator and show the issues in a list within 300 ms of the change on the Zona Río fixture (hypothesis until measured under Requirement 14).
2. THE Editor_Module SHALL show each Validation_Issue with its severity, a user-facing message that names road segments and intersections, and a "Show on map" control.
3. WHEN the user selects "Show on map" for an issue, THE Network_Overlay SHALL highlight every feature in `affectedIds` and fit the camera to their bounds.
4. WHILE the Validation_Result is not valid, THE Save_Controller SHALL disable "Save as new version" and show "Fix N errors before saving.", with N the count of `ERROR` issues.
5. WHILE the Validation_Result is not valid or the Working_Patch_Set has unsaved operations, THE Editor_Module SHALL publish the Run_Gate as disabled on the App_Event_Bus with a reason of `VALIDATION_ERRORS` or `UNSAVED_CHANGES`.
6. WHILE the Run_Gate is disabled, THE Editor_Module SHALL show beside the "Run simulation" control the reason as text: "Fix validation errors first." or "Save your changes first."
7. WHEN the loaded scenario version is saved and its Validation_Result is valid, THE Editor_Module SHALL publish the Run_Gate as enabled with the `scenarioVersionId`.

### Requirement 7: Accessibility of select, edit and save (REQ-2D-EDITOR-07, P0)

**User Story:** As a keyboard or screen-reader user, I want to select, edit and save without a mouse, so that the essential editing path is usable by everyone.

#### Acceptance Criteria

1. THE Editor_Module SHALL reach every control on the select, edit, validate and save path with Tab and Shift+Tab in a focus order of feature list, Inspector_Panel, issue list, then save controls.
2. THE Editor_Module SHALL give every control an accessible name, and every input a visible label that includes the unit ("seconds", "minutes").
3. WHEN the selection, an operation, the validation issue count or the save status changes, THE Editor_Module SHALL call `announce()` with a message naming the road segment or intersection and the change.
4. THE Editor_Module SHALL convey operation state, validation severity and selection with text or shape in addition to color.
5. THE Editor_Module SHALL show a visible focus indicator with a contrast ratio of at least 3:1 against adjacent colors.
6. WHEN `pnpm --filter @simtj/web test` runs, THE Editor_Module test suite SHALL run an axe-core check on the editor view with a loaded fixture and SHALL fail on any violation of impact `serious` or `critical`.
7. WHEN `pnpm test:e2e` runs, THE editor keyboard-only test SHALL select an edge, change its direction, fix any validation issue and save a new scenario version without pointer events.

### Requirement 8: Select a road segment or intersection by click and keyboard (REQ-2D-EDITOR-08, P0)

**User Story:** As a planner, I want to select the exact road segment or intersection I mean, by click or keyboard, so that every operation targets a revision-scoped ID.

#### Acceptance Criteria

1. WHEN the user clicks the map, THE Editor_Module SHALL call the Spatial_Lookup with the click point, the loaded Feature_Index and `toleranceMeters` 15, and SHALL select the returned `edgeId` or `junctionId`.
2. IF the Spatial_Lookup returns `null`, THEN THE Editor_Module SHALL clear the selection and call `announce("No road segment or intersection here.")`.
3. IF the Spatial_Lookup returns a `networkRevisionId` other than the version's `baseNetworkRevisionId`, THEN THE Editor_Module SHALL reject the selection and show "This map does not match the scenario's network."
4. THE Editor_Module SHALL provide a searchable feature list of in-study-area edges and junctions, labeled with the street name when `roads.geojson` has one and with the ID otherwise.
5. WHEN the user selects an entry in the feature list with Enter, THE Editor_Module SHALL select that feature, highlight it in the Network_Overlay and center the camera on it.
6. WHEN a feature is selected, THE Inspector_Panel SHALL show its type as "Road segment" or "Intersection", its street name, its ID and its current Effective_Network state.
7. WHEN the user presses Escape, THE Editor_Module SHALL clear the selection and return focus to the feature list.

### Requirement 9: Patch set model with pure apply, undo and redo (REQ-2D-EDITOR-09, P0)

**User Story:** As a development agent, I want a pure, deterministic patch set engine, so that editor state, saved versions and approved planning proposals behave identically.

#### Acceptance Criteria

1. THE Scenario_Engine SHALL import `PatchSet` and operation types from `packages/contracts` and SHALL declare no local copy of those shapes.
2. THE Scenario_Engine SHALL export `applyPatchSet(networkContext, patchSet)` that returns a new Effective_Network and leaves both arguments unchanged.
3. THE Scenario_Engine SHALL import no DOM, browser, network, file system or AWS SDK module, verified by a lint rule in `packages/scenario-engine`.
4. FOR ALL Working_Patch_Sets and edit sequences, applying an edit then undoing it SHALL restore a Working_Patch_Set and Effective_Network equal to the state before the edit (round-trip property, at least 100 generated cases).
5. FOR ALL edit sequences, undoing every edit then redoing every edit SHALL produce a Working_Patch_Set equal to the state after the sequence (round-trip property).
6. FOR ALL patch sets that pass the `PatchSet` schema, including its `CONFLICTING_OPERATIONS` refinement, applying any permutation of the operations SHALL produce an equal Effective_Network (confluence property, at least 100 generated cases).
7. WHEN the Scenario_Engine serializes a Working_Patch_Set, THE Scenario_Engine SHALL order operations by `type`, then target ID, so equal patch sets serialize to identical JSON.
8. FOR ALL Working_Patch_Sets produced by editor actions, the patch set SHALL pass the `PatchSet` Zod schema (invariant property).

### Requirement 10: Mechanical validation as a provided interface (REQ-2D-EDITOR-10, P0)

**User Story:** As a development agent on the editor or the planning approval path, I want one mechanical validator that names affected IDs, so that no patch set reaches a scenario version without the same checks.

#### Acceptance Criteria

1. WHEN the Patch_Set_Validator receives a patch set, THE Patch_Set_Validator SHALL validate it against the `PatchSet` Zod schema and return each schema failure as an `ERROR` issue with code `VALIDATION_ERROR` and the operation index or `opId`.
2. WHEN the patch set passes the schema, THE Patch_Set_Validator SHALL run the Reference_Checker against the Network_Context `NetworkIdIndex` and return `NETWORK_REVISION_MISMATCH` and `UNKNOWN_REFERENCE` results as `ERROR` issues with the unresolved IDs in `affectedIds`.
3. IF a `SET_SIGNAL_PHASE` operation targets a junction absent from `signalizedJunctionIds`, or a `REVERSE_DIRECTION` operation targets an edge that is two-way in the base network revision, THEN THE Patch_Set_Validator SHALL return an `ERROR` issue with code `INVALID_OPERATION_TARGET` and the target ID.
4. IF the Effective_Network has a junction with no incoming edge or no outgoing edge that had both in the base network revision, THEN THE Patch_Set_Validator SHALL return an `ERROR` issue with code `TOPOLOGY_DEAD_END` naming the `junctionId` and the changed `edgeId` values that caused it.
5. THE Patch_Set_Validator SHALL return at most `MAX_FIELD_ERRORS` (50) issues and set `truncated` to `true` when more exist.
6. FOR ALL patch sets and Network_Contexts, calling the Patch_Set_Validator twice SHALL return identical Validation_Results, with issues sorted by `code`, `opId` and `affectedIds` (determinism property).
7. FOR ALL patch sets, permuting the operations SHALL leave the Validation_Result unchanged (confluence property).
8. THE Scenario_Engine SHALL export `validatePatchSet` and the Validation_Result type from its package entry point for the `ai-planning-agent` approval path, and SHALL document the function signature and issue codes in `packages/scenario-engine/README.md`.
9. THE Scenario_Engine test suite SHALL include one invalid patch set per issue code, built on the Zona Río fixture, and assert the code and `affectedIds`.

### Requirement 11: Version conflict and unsaved changes guard (REQ-2D-EDITOR-11, P0)

**User Story:** As a planner, I want to be told when someone saved first and to keep my edits safe on navigation, so that I never overwrite or lose work.

#### Acceptance Criteria

1. IF the Version_Service returns HTTP 409 with code `VERSION_CONFLICT`, THEN THE Editor_Module SHALL keep the Working_Patch_Set and show a dialog with "Reload latest version", "Save as branch" and "Keep editing".
2. WHEN the user selects "Save as branch", THE Save_Controller SHALL send a new save request with the same `parentVersionId`, `expectedHeadVersionId` set to the current scenario head read again through the Api_Client, and a new `Idempotency-Key`.
3. WHEN the user selects "Reload latest version", THE Editor_Module SHALL ask "Discard your unsaved changes?" and, on confirmation, load the current scenario head.
4. THE Editor_Module SHALL send no request that replaces or modifies an existing scenario version.
5. WHILE the Working_Patch_Set differs from the loaded version's patch set, THE Editor_Module SHALL show "Unsaved changes" as text in the editor toolbar.
6. WHILE unsaved changes exist, WHEN the user navigates to another route, THE Editor_Module SHALL ask "Leave without saving? Your changes will be lost." with "Stay" focused by default.
7. WHILE unsaved changes exist, THE Editor_Module SHALL register a `beforeunload` handler that triggers the browser's leave confirmation, and SHALL remove the handler when no unsaved changes exist.

### Requirement 12: Disclose route and demand implications (REQ-2D-EDITOR-12, P0)

**User Story:** As a planner, I want to know what a direction change may do to trips before I simulate, so that I do not mistake an editor preview for a simulated result.

#### Acceptance Criteria

1. WHEN a direction operation is in the Working_Patch_Set, THE Patch_Set_Validator SHALL return a `WARNING` issue with code `TRIPS_MAY_REROUTE` and the `edgeId` in `affectedIds`.
2. THE Editor_Module SHALL show the `TRIPS_MAY_REROUTE` message "Changing direction may make some synthetic trips unroutable. Rerouting happens when the simulation runs."
3. THE Editor_Module SHALL label the demand of the loaded scenario version as "Synthetic demand" with its `demandRevisionId`.
4. THE Editor_Module SHALL describe the Effective_Network as "Planned changes, not simulated" and SHALL display no traffic metric, travel time or congestion value.
5. THE Patch_Set_Validator SHALL compute `valid` from `ERROR` issues only, so a Validation_Result with only `WARNING` issues leaves the Run_Gate enabled.

### Requirement 13: Errors, correlation and logging (REQ-2D-EDITOR-13, P0)

**User Story:** As an operator, I want editor failures to carry a correlation ID and leave no secrets in logs, so that I can trace a failed save without exposing user data.

#### Acceptance Criteria

1. THE Editor_Module SHALL send every request through the Api_Client and SHALL make no direct `fetch` call except to presigned artifact URLs returned by the Artifact_Access_Service.
2. WHEN the Editor_Module shows an Error_Envelope, THE Editor_Module SHALL show the `message` and `correlationId` and SHALL offer "Retry" only when `retryable` is `true`.
3. THE Editor_Module SHALL validate each fetched `roads.geojson`, `NetworkIdIndex` and Feature_Index against its `packages/contracts` schema, and IF validation fails, THEN THE Editor_Module SHALL show "The network data is invalid." with the `correlationId` and disable editing.
4. THE Editor_Module SHALL log through the shared Client_Logger only `projectId`, `scenarioId`, `scenarioVersionId`, `correlationId`, operation counts, issue codes and durations, and SHALL log no token, presigned URL or patch set body, verified by a test that scans captured log output.

### Requirement 14: Measured overlay performance (REQ-2D-EDITOR-14, P1)

**User Story:** As a product owner, I want measured editor numbers on Zona Río, so that performance claims rest on data.

#### Acceptance Criteria

1. THE map-editor-agent SHALL measure, on the Zona Río fixture in a production build, the time from network artifacts received to Network_Overlay first render, the time from click to highlighted selection, and the Patch_Set_Validator duration for a 200-operation patch set, each as median and p95 over at least 20 runs.
2. THE map-editor-agent SHALL record the numbers with date, browser, hardware, commit SHA and feature counts in `apps/web/src/features/editor/PERFORMANCE.md`.
3. THE `PERFORMANCE.md` file SHALL label the targets of 1,500 ms first render, 100 ms selection and 300 ms validation as hypotheses until measured values are recorded.
4. THE Scenario_Engine test suite SHALL include a benchmark that runs the Patch_Set_Validator on a 200-operation fixture and reports its duration without failing the build on the hypothesis target.

### Requirement 15: Role-gated editing and Read_Only_Mode (REQ-2D-EDITOR-15, P0)

**User Story:** As a Scenario Runner or 3D Player, I want to open a scenario version and inspect its planned changes without any editing control, so that I can understand the scenario my role lets me run or watch, and I am never offered an action the server will refuse.

#### Acceptance Criteria

1. THE Editor_Module SHALL take the Session_Role only from the Auth_Module, and SHALL read no role from a route parameter, query string, `localStorage` entry or API response body.
2. THE Editor_Module SHALL decide the availability of each control in the Control_Permission_Map by calling the Authorizer with `{ role: Session_Role, permission, isProjectMember: true, isRunCreator: false }`, and SHALL declare no local copy of the Permission_Matrix (Assumption A-11).
3. THE Control_Permission_Map SHALL map the direction controls of Requirement 2, the signal timing controls of Requirement 3, the transit route controls of Requirement 4, "Undo", "Redo", "Save as new version" and "Save as branch" to `scenarioVersion.save`.
4. WHERE the Authorizer allows `scenarioVersion.save` for the Session_Role (Admin, Scenario Admin), THE Editor_Module SHALL render every control of criterion 3 as specified in Requirements 2 to 5 and 11.
5. WHERE the Authorizer denies `scenarioVersion.save` for the Session_Role (Scenario Runner, 3D Player), THE Editor_Module SHALL open the scenario version in Read_Only_Mode.
6. WHILE the Editor_Session is in Read_Only_Mode, THE Editor_Module SHALL render the map, the Network_Overlay with the loaded patch set operations, the selection, the feature list, the Inspector_Panel feature details of Requirement 8 criterion 6 and the Validation_Issue list with "Show on map" of Requirement 6 criteria 1 to 3.
7. WHILE the Editor_Session is in Read_Only_Mode, THE Editor_Module SHALL render none of the controls of criterion 3 in the DOM, neither as hidden nor as disabled elements.
8. WHILE the Editor_Session is in Read_Only_Mode, THE Scenario_Engine SHALL record no operation, and THE Editor_Module SHALL treat Ctrl+Z, Ctrl+Shift+Z, Cmd+Z and Cmd+Shift+Z as no-ops and register no `beforeunload` handler.
9. WHILE the Editor_Session is in Read_Only_Mode, THE Editor_Module SHALL show a text banner above the Inspector_Panel with Message_Catalog key `editor.readOnly.banner`, `en-US` value "View only. Your role can't edit scenarios." and `es-MX` value "Solo lectura. Tu rol no puede editar escenarios."
10. WHEN the Editor_Module opens a scenario version in Read_Only_Mode, THE Editor_Module SHALL call `announce()` once with the `editor.readOnly.banner` text.
11. WHILE the Editor_Session is in Read_Only_Mode, THE Editor_Module SHALL keep the keyboard focus order of feature list, Inspector_Panel, then issue list, and the Escape, Enter and Tab behavior of Requirement 7 criterion 1 and Requirement 8 criteria 5 and 7.
12. WHEN `pnpm --filter @simtj/web test` runs, THE Editor_Module test suite SHALL run the axe-core check of Requirement 7 criterion 6 on the Read_Only_Mode view as well, failing on any `serious` or `critical` violation.
13. WHEN the Session_Role changes after a token refresh, THE Editor_Module SHALL re-evaluate criteria 4 and 5 in the next render.
14. IF the Session_Role changes from a role that allows `scenarioVersion.save` to one that denies it while the Working_Patch_Set has unsaved operations, THEN THE Editor_Module SHALL enter Read_Only_Mode, discard no Working_Patch_Set state in memory, and show the Message_Catalog key `editor.readOnly.roleChanged` with `en-US` value "Your role changed. You can no longer save these changes."
15. IF the Version_Service returns HTTP 403 with code `FORBIDDEN` for a save request, THEN THE Editor_Module SHALL keep the Working_Patch_Set and Edit_History, show the Error_Presenter copy and the `correlationId`, and report no saved version.
16. IF the Version_Service returns HTTP 404 with code `NOT_FOUND` for a load or save request, THEN THE Editor_Module SHALL show the Error_Presenter copy and the `correlationId`, and render no Network_Overlay for a load.
17. THE Editor_Module test suite SHALL include one component test per Role (`simtj-admin`, `simtj-scenario-admin`, `simtj-scenario-runner`, `simtj-player`) on the Zona Río fixture that asserts the presence or absence of every control of criterion 3 and of the `editor.readOnly.banner` text.
18. FOR ALL pairs of Role and Control_Permission_Map entry, enumerated exhaustively, THE Editor_Module SHALL render the control exactly when the Permission_Matrix grants `ALLOW` for that Role and Permission (model-based property against the Permission_Matrix).

### Requirement 16: Role-gated Run_Gate (REQ-2D-EDITOR-16, P0)

**User Story:** As a Scenario Runner, I want "Run simulation" shown when my role can start a run, and as a 3D Player I want no run control at all, so that each role sees only the actions it holds.

#### Acceptance Criteria

1. THE Control_Permission_Map SHALL map the Run_Gate to `run.create`.
2. WHERE the Authorizer allows `run.create` for the Session_Role (Admin, Scenario Admin, Scenario Runner), THE Editor_Module SHALL publish the Run_Gate on the App_Event_Bus with `visible` set to `true`.
3. WHERE the Authorizer denies `run.create` for the Session_Role (3D Player), THE Editor_Module SHALL publish the Run_Gate with `visible` set to `false` and render no "Run simulation" control and no Run_Gate reason text.
4. WHILE the Run_Gate is visible, THE Editor_Module SHALL apply the `VALIDATION_ERRORS` and `UNSAVED_CHANGES` gates of Requirement 6 criteria 5 to 7 and the warning rule of Requirement 12 criterion 5 unchanged.
5. WHILE the Editor_Session is in Read_Only_Mode and the Run_Gate is visible, THE Editor_Module SHALL publish the Run_Gate as enabled with the `scenarioVersionId` when the loaded version's Validation_Result is valid, and as disabled with reason `VALIDATION_ERRORS` otherwise.
6. THE Editor_Module test suite SHALL include one test per Role that asserts the published Run_Gate `visible` value and, for visible Run_Gates, the enabled state for a valid saved fixture version and the `VALIDATION_ERRORS` reason for an invalid one.

### Requirement 17: Planning proposal review and approval UI (REQ-2D-EDITOR-17, P1)

**User Story:** As a Scenario Admin, I want to preview an AI-suggested candidate on the map, read its rationale, assumptions and risks, see its validation result, and approve it only after explicit confirmation, so that no AI suggestion becomes a scenario version without my decision and the same mechanical checks as my own edits.

#### Acceptance Criteria

1. THE Control_Permission_Map SHALL map "Ask for AI suggestions" to `proposal.request` and "Approve as new version" to `proposal.approve`.
2. WHERE the Authorizer allows `proposal.request` for the Session_Role (Admin, Scenario Admin), THE Editor_Module SHALL render the Proposal_Review_Panel with the "Ask for AI suggestions" control, and WHERE the Authorizer denies `proposal.request`, THE Editor_Module SHALL render no Proposal_Review_Panel.
3. WHEN the user submits a goal, THE Proposal_Review_Panel SHALL send `POST /projects/{projectId}/ai/planning-requests` through the Api_Client with `sourceScenarioVersionId` set to the loaded version, and SHALL poll `GET /projects/{projectId}/ai/planning-requests/{requestId}` at most once every 2 s until the Planning_Request_Status is `SUCCEEDED` or `FAILED`.
4. IF the Planning_Request_Status is `FAILED` or a Planning_API request returns an Error_Envelope, THEN THE Proposal_Review_Panel SHALL show the Error_Presenter copy and the `correlationId` and show no candidate.
5. WHEN a proposal reaches `SUCCEEDED`, THE Proposal_Review_Panel SHALL list each candidate with its `rationale`, every `assumptions` entry, every `risks` entry and its Expected_Direction as text.
6. THE Proposal_Review_Panel SHALL label every candidate, and THE Network_Overlay SHALL label every Proposal_Preview operation, with Message_Catalog key `editor.proposal.aiLabel`, `en-US` value "AI-suggested, not simulated" and `es-MX` value "Sugerido por IA, no simulado".
7. WHEN the user selects "Preview" on a candidate, THE Editor_Module SHALL build a Proposal_Preview from that candidate, render its operations in the Network_Overlay, and leave the user's Working_Patch_Set and Edit_History unchanged.
8. WHEN a Proposal_Preview is built, THE Editor_Module SHALL run the Patch_Set_Validator on the Proposal_Preview and the Network_Context and show the Validation_Issues as in Requirement 6 criteria 2 and 3.
9. IF the candidate `baseNetworkRevisionId` differs from the loaded version's `baseNetworkRevisionId`, THEN THE Proposal_Review_Panel SHALL show "This suggestion was made for a different network." (key `editor.proposal.networkMismatch`) and render "Approve as new version" disabled.
10. WHILE a Proposal_Preview is shown, THE Editor_Module SHALL render no editing control for the Proposal_Preview operations and no "Save as new version" control, so that the approved operations equal the reviewed candidate.
11. WHEN the user selects "Close preview", THE Editor_Module SHALL remove the Proposal_Preview from the Network_Overlay and restore the display of the user's Working_Patch_Set.
12. FOR ALL candidates and Working_Patch_Sets, opening then closing a Proposal_Preview SHALL leave the Working_Patch_Set, Edit_History and Validation_Result equal to their state before the preview, and SHALL send no request other than to presigned artifact URLs (round-trip property, at least 100 generated cases).
13. WHERE the Authorizer allows `proposal.approve` for the Session_Role, WHILE the Proposal_Preview Validation_Result is valid, THE Proposal_Review_Panel SHALL render "Approve as new version" enabled.
14. WHILE the Proposal_Preview Validation_Result is not valid, THE Proposal_Review_Panel SHALL render "Approve as new version" disabled with the text "This suggestion has N errors and cannot be approved." (key `editor.proposal.invalid`), with N the count of `ERROR` issues.
15. WHERE the Authorizer denies `proposal.approve` for the Session_Role, THE Proposal_Review_Panel SHALL render no "Approve as new version" control.
16. WHEN the user selects "Approve as new version", THE Proposal_Review_Panel SHALL show a confirmation dialog that names the candidate, its operation count and the parent `versionId`, with "Cancel" focused by default and "Approve" as the only control that sends the approval request.
17. WHEN the user confirms with "Approve", THE Proposal_Review_Panel SHALL send the Approval_Endpoint request through the Api_Client with `expectedHeadVersionId` set to the scenario head read at load time and one `Idempotency-Key` per approval attempt, reused when the Api_Client retries that attempt.
18. WHEN the Approval_Endpoint returns the created `ScenarioVersion`, THE Editor_Module SHALL close the Proposal_Preview, load the new version, and call `announce("Approved as version <versionId>.")`.
19. IF the Approval_Endpoint returns HTTP 403 with code `FORBIDDEN`, THEN THE Proposal_Review_Panel SHALL show the Error_Presenter copy and the `correlationId`, keep the Proposal_Preview, and report no created version.
20. IF the Approval_Endpoint returns HTTP 400 `VALIDATION_ERROR`, HTTP 404 `NOT_FOUND` or HTTP 409 `VERSION_CONFLICT`, THEN THE Proposal_Review_Panel SHALL show the Error_Presenter copy and the `correlationId`, keep the Proposal_Preview, report no created version, and for `VERSION_CONFLICT` offer "Reload latest version".
21. THE Proposal_Review_Panel SHALL reach the goal input, candidate list, "Preview", "Close preview", "Approve as new version" and the confirmation dialog controls with Tab and Shift+Tab, trap focus inside the open confirmation dialog, and return focus to "Approve as new version" when the dialog closes.
22. THE Editor_Module SHALL log no goal text, Planning_Note, `rationale`, `assumptions` or `risks` text through the Client_Logger, verified by the log-scan test of Requirement 13 criterion 4.
23. THE Editor_Module test suite SHALL include one component test per Role that asserts the presence or absence of the Proposal_Review_Panel and of "Approve as new version", and one test that stubs an Approval_Endpoint 403 `FORBIDDEN` response and asserts the Error_Presenter copy and that no version is loaded.

## Assumptions and open decisions

- **A-01 Study area model (D-01).** The editor opens study areas that are bounded sub-portions of the curated Zona Río fixture. It provides no polygon drawing.
- **A-02 Transit priority conflict.** `data-contracts` marks transit operations P1 (its A-02), while `product.md` lists functional transit editing in MVP scope and exit gate G3 includes transit. This spec keeps transit editing P0 for routes over existing stops only. `REQ-DATA-CONTRACTS-08` must be raised to P0, or this requirement drops to P1. Confirm.
- **A-03 Network_Context inputs.** Edge from/to junctions, digitized direction, bus permission, base signal phase durations and the stop-to-edge mapping are not explicitly listed as `geospatial-persistence` outputs. This spec assumes `roads.geojson` or a sibling network revision artifact provides them. `geo-agent` must confirm the artifact and field names.
- **A-04 Cumulative patch sets.** Each scenario version stores the full patch set against `baseNetworkRevisionId`, not a delta from its parent, so a version is self-contained and the Patch_Set_Validator checks it in one call. Confirm with `geospatial-persistence` Requirement 4.
- **A-05 Cycle bounds and new issue codes.** `MIN_SIGNAL_CYCLE_SECONDS` and `MAX_SIGNAL_CYCLE_SECONDS` do not exist in Contract_Constants. Proposed values 30 and 300. The codes `SIGNAL_CYCLE_OUT_OF_RANGE`, `TRANSIT_ROUTE_UNROUTABLE`, `TOPOLOGY_DEAD_END`, `INVALID_OPERATION_TARGET` and `TRIPS_MAY_REROUTE` need registering in `packages/contracts` through a `contracts-agent` PR.
- **A-06 Reference_Checker location.** This spec uses the Reference_Checker from `packages/contracts` (data-contracts A-08) and does not reimplement it.
- **A-07 Planning approval runtime.** The approval path reuses `validatePatchSet` in TypeScript. If the approval endpoint is Python, a Python port with a parity test is needed and is not provided here.
- **A-08 Camera persistence.** The camera is stored per browser in `localStorage`, not on the server. Confirm that cross-device camera restore is not required.
- **A-09 Run_Gate location.** The "Run simulation" control may live outside the Editor_Module. The Editor_Module publishes the Run_Gate; the control's owner renders it.
- **A-10 Session_Role exposure.** The `web-shell-auth` spec does not yet expose the Session_Role from the validated ID token `cognito:groups` claim. Request to `web-shell-agent`: export it from `apps/web/src/shared/` and update it on every token refresh.
- **A-11 Membership flag in the UI.** The Editor_Module passes `isProjectMember: true` to the Authorizer because a project it can load is visible to the user (Admin or member); a non-visible project already returns 404 `NOT_FOUND`. The server re-checks membership on every request.
- **A-12 Proposal review priority.** Requirement 17 is P1 because every `ai-planning-agent` requirement is P1 (its A-01). Gate G5 still needs it. The proposal contract fields `risks` and `expectedDirection` depend on `ai-planning-agent` A-06.
- **A-13 Message_Catalog keys.** The new keys `editor.readOnly.banner`, `editor.readOnly.roleChanged`, `editor.proposal.aiLabel`, `editor.proposal.networkMismatch` and `editor.proposal.invalid` live in the `editor` namespace of the Message_Catalog; the `es-MX` values not given here need review by a fluent speaker (`web-shell-auth` A-09).

## Risks

- **R-01 Edge direction versus SUMO edge pairs.** SUMO models a two-way street as two edges (for example `123` and `-123`). `SET_EDGE_DIRECTION` with `TWO_WAY` on a one-way edge may need a reverse edge that does not exist in the network revision. Mitigation: `simulation-lifecycle` defines the netconvert mapping, and this spec rejects targets the mapping cannot apply once that mapping is fixed.
- **R-02 Local topology checks are partial.** `TOPOLOGY_DEAD_END` and routability checks run on the editor graph, not SUMO's lane-level connections, so SUMO may still find unroutable trips. Mitigation: `TRIPS_MAY_REROUTE` disclosure and SUMO-side validation in `simulation-lifecycle`.
- **R-03 Overlay rendering cost.** Rendering every Zona Río edge and junction as GeoJSON layers may exceed the frame budget on low-end laptops. Mitigation: measure under Requirement 14 before optimizing.
- **R-04 Shared-file dependency.** New issue codes, cycle constants and Network_Context fields require serialized PRs in `packages/contracts` and `packages/geospatial`. Mitigation: open those PRs first and rebase the editor after they merge.
- **R-05 UI gating drift.** Hidden controls could diverge from what the server allows, for example after a role change within one token lifetime. Mitigation: the Control_Permission_Map reads the shared Permission_Matrix (Requirement 15 criterion 18), and 403 responses are shown through the Error_Presenter (Requirement 15 criterion 15, Requirement 17 criterion 19).
