# Requirements Document

## Introduction

`2d-editor` lets a planner open a study area, see the road segments and intersections of its exact network revision on a MapLibre 2D map, and build a patch set of direction, signal-timing and transit operations. The pure TypeScript Scenario_Engine holds the patch set model, apply/undo/redo and mechanical validation, so the same validation gates both human edits and approved planning proposals. Saving creates a new immutable scenario version through the geospatial-persistence API and never overwrites an existing one.

Decision D-14 (2026-10-31) adds the traffic demand inputs to the editor: a study area box selection over the Zona Río Fixture_Boundary, a read-only zone layer for every role, an Admin zone drawing tool, Traffic_Input marking, an OD_Matrix and Time_Profile editor, desire lines and an explicit demand switch (Requirements 18 to 24). All demand stays synthetic: the OD volumes are assumptions, not observations. Building demand never changes a patch set.

- **Owner:** `map-editor-agent` (development agent).
- **Owned paths (per `structure.md`):** `apps/web/src/features/editor/**`, `packages/scenario-engine/**`.
- **Consumes read-only:** `packages/contracts` (`PatchSet`, `ScenarioVersion`, `NetworkIdIndex`, `ErrorEnvelope`, `PlanningProposal`, `operationTargetKey`, `mergeCandidateOperations`, Contract_Constants, Reference_Checker, Role, Permission, Permission_Matrix, Authorizer); `packages/geospatial` (Spatial_Lookup); `apps/web/src/shared/` (Api_Client, Map_Provider, App_Event_Bus, `announce()`, Error_Presenter, Message_Catalog, Session_Role); the Planning_API and the Approval_Endpoint; the Area_Service, Zone_Set_Service and Demand_Input_Service routes of `geospatial-persistence` Requirements 1, 26 and 27; `packages/contracts` D-14 additions (`ZoneSet`, `Zone`, `TrafficInput`, `OdMatrix`, the `VehicleClass` enum, `MAX_ZONES`, the demand inputs request Contract, the Synthetic_Label `SYNTHETIC_DEMAND`); `fixtures/zona-rio/`, including the Zona_Rio_Zone_Fixture and the Zona_Rio_Demand_Fixture.
- **Depends on:** `geospatial-persistence` (network revision artifacts, Feature_Index, scenario version API, study area box API, Zone set API, demand inputs API), `synthetic-demand` (OD_Matrix and Time_Profile validation codes, Demand_Builder status; Requirements 21 and 24 only), `web-shell-auth` (shell, auth, Api_Client, Map_Provider, Session_Role), `ai-planning-agent` (Planning_API, `PlanningProposal`, Approval_Endpoint contract; Requirement 17 only), and transitively `data-contracts`.
- **Access control (D-06, D-14, `docs/ACCESS_CONTROL.md`):** editing and saving require `scenarioVersion.save`; "Create scenario" in Area_Mode requires `scenarioVersion.save`; the Run_Gate requires `run.create`; the proposal review UI requires `proposal.request` and `proposal.approve`; study area box selection requires `studyArea.prepare` (Admin and Scenario Admin); the zone drawing tool requires `zones.manage` (Admin only); Traffic_Input marking, the OD table, "Build demand" and the demand switch require `demand.edit` (Admin and Scenario Admin). The zone layer and desire lines are read-only for every role. The Editor_Module only hides controls. The Version_Service, the Area_Service, the Zone_Set_Service, the Demand_Input_Service, the Planning_API and the Approval_Endpoint enforce every permission server-side, and their owning specs carry the server-side tests for every role.
- **Language:** every quoted UI string is the `en-US` Message_Catalog value of the key named beside it in the `editor` namespace. Requirements 18 to 25 list the `es-MX` value of every key they add in a Message_Catalog entries table, and Requirement 17 lists the key added by the 2026-10-31 amendment.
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
- Study area boundary validation on the server, network preparation, Zone_Validator, Zone_Edge_Deriver, Taz_Writer, Demand_Build persistence and the demand switch write path. These belong to `geospatial-persistence` (Requirements 1, 26 and 27).
- Trip generation with `od2trips` and `duarouter`, the authoritative OD_Matrix and Time_Profile checks, vType defaults and routability counts. These belong to `synthetic-demand`; the Demand_Draft_Validator of Requirement 22 only mirrors its codes so errors show before a build.
- Demand comparison (two runs that differ only in demand revision, P1). This belongs to `scenario-comparison`; Requirement 24 only warns that such runs are not comparable as street-change results.
- Free polygon drawing for study areas, study areas outside the Fixture_Boundary, and editing of the Fixture_Boundary itself (D-14, Assumption A-01).
- Editing streets outside the study area box. Edges outside it are context only (Requirement 19).
- `bus` OD demand. Buses come only from scenario transit lines (Requirement 4).
- Measured or observed traffic counts. Every OD volume is a synthetic assumption.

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
- **Proposal_Preview**: A non-persisted Working_Patch_Set `{ schemaVersion, baseNetworkRevisionId, operations }` whose `operations` are `mergeCandidateOperations(sourceOperations, candidateOperations)` of the loaded scenario version's patch set operations and one `PlanningProposal` candidate's operations, which is the patch set the Approval_Endpoint creates on approval (G1), held apart from the user's own Working_Patch_Set and Edit_History.
- **Operation_Target_Key**, **`mergeCandidateOperations`**: As defined in the `data-contracts` spec (Requirement 25): a candidate operation replaces the source operation with the same Operation_Target_Key.
- **Planning_API**: `POST /projects/{projectId}/ai/planning-requests` and `GET /projects/{projectId}/ai/planning-requests/{requestId}`, as defined in the `ai-planning-agent` spec.
- **Approval_Endpoint**: `POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/approve`, as defined in the `ai-planning-agent` spec.
- **Planning_Request_Status**, **Expected_Direction**, **Planning_Note**: As defined in the `ai-planning-agent` spec.
- **Api_Client**, **Map_Provider**, **App_Event_Bus**, **Live_Region**, **Client_Logger**, **`announce()`**, **Auth_Module**, **Error_Presenter**, **Message_Catalog**: As defined in the `web-shell-auth` spec.
- **Reference_Checker**, **Network_Id_Index**, **Contract_Constants**, **Role**, **Permission**, **Permission_Matrix**, **Authorizer**: As defined in the `data-contracts` spec.
- **Pre_Token_Trigger**: The Cognito pre token generation Lambda trigger described in `docs/ACCESS_CONTROL.md`.
- **Spatial_Lookup**, **Feature_Index**, **Version_Service**, **Artifact_Access_Service**: As defined in the `geospatial-persistence` spec.
- **Area_Service**, **Zone_Set_Service**, **Demand_Input_Service**, **Fixture_Boundary**, **Axis_Aligned_Box**, **Sub_Portion**, **Gateway_Tolerance**, **Zone_Set_Pointer**, **Zone_Set_Manifest**, **Demand_Build**, **Demand_Switch**, **Zona_Rio_Zone_Fixture**, **Geodesic_Area_Function**, **Area_Method**: As defined in the `geospatial-persistence` spec.
- **Zone**, **Internal_Zone**, **Surrounding_Zone**, **Gateway_Edge**, **Source_Edges**, **Sink_Edges**, **Traffic_Input**, **Zone_Set**, **OD_Matrix**, **OD_Cell**, **Through_Traffic**, **Cell_Trip_Total**, **Time_Profile**, **Time_Slice**, **Vehicle_Class**, **Demand_Builder**, **Demand_Pointer**, **Synthetic_Label**, **Zona_Rio_Demand_Fixture**: As defined in the `synthetic-demand` spec.
- **Limits_Parameters**: As defined in the `infrastructure-security` spec; `maxStudyAreaKm2` (default 4 km²) is the study area size cap.
- **Study_Area_Selector**: The Editor_Module view that shows the Fixture_Boundary rectangle and lets a user with `studyArea.prepare` draw, adjust and submit one Box_Draft as a new study area.
- **Box_Draft**: The in-memory study area box `{ west, south, east, north }` in WGS84 degrees, with `west` < `east` and `south` < `north` once both corners are set.
- **Box_Polygon**: The GeoJSON Polygon built from a Box_Draft as the counterclockwise ring `[[west, south], [east, south], [east, north], [west, north], [west, south]]`, the form the Area_Service stores (`geospatial-persistence` Requirement 1 criterion 9).
- **Box_Validator**: The exported pure function `validateStudyAreaBox(boundary, fixtureBoundary, maxStudyAreaKm2)` that returns `{ valid, areaKm2, codes }`, where `codes` is the sorted set of `NOT_A_BOX`, `OUTSIDE_FIXTURE_BOUNDARY` and `AREA_TOO_LARGE` that apply, and `valid` is true exactly when `codes` is empty.
- **Nudge_Step**: The keyboard move and resize increment of a Box_Draft: 0.0001 degrees, or 0.001 degrees while Ctrl (Cmd on macOS) is held.
- **Active_Zone_Set**: The zone set revision the Editor_Session shows and uses for demand editing: by default the `zoneSetRevisionId` of the loaded scenario version's demand revision, otherwise the newest `READY` Zone_Set_Pointer of the study area, or another `READY` zone set revision the user selects (Assumption A-15).
- **Zone_Layer**: The read-only MapLibre layers the Editor_Module mounts for the Zones of the Active_Zone_Set, their labels and their Gateway_Edges.
- **Zone_List**: The text list alternative to the Zone_Layer that lists every Zone with its name, kind, edge count and Gateway_Edges.
- **Zone_Drawing_Tool**: The Admin-only Editor_Module tool that draws and edits Zone polygons, sets each Zone's name and kind, links Gateway_Edges and saves a Zone_Draft as a new zone set revision.
- **Zone_Draft**: The in-memory `zones.geojson` FeatureCollection being edited in the Zone_Drawing_Tool, with its `parentZoneSetRevisionId`.
- **Vertex_List_Editor**: The keyboard alternative of the Zone_Drawing_Tool: a table of one Zone's vertices with numeric longitude and latitude inputs and add, remove, move up and move down controls.
- **Traffic_Input_Editor**: The Editor_Module control set that marks a Gateway_Edge as SOURCE, SINK or both for one Surrounding_Zone.
- **OD_Table_Editor**: The Editor_Module table that edits the OD_Cells, the Time_Profile and the `seed` of a Demand_Draft.
- **Demand_Draft**: The in-memory demand inputs of an Editor_Session: the Active_Zone_Set `zoneSetRevisionId`, the Traffic_Inputs, the OD_Matrix, the Time_Profile and the `seed`, matching the body of `POST /projects/{projectId}/demand-builds`.
- **Demand_Draft_Validator**: The exported pure function `validateDemandDraft(demandDraft, zoneSet)` that returns Validation_Issues whose codes and paths equal those of the Demand_Builder checks in `synthetic-demand` Requirement 11 and Requirement 12 criterion 3.
- **Default_Time_Profile**: The Time_Profile of `synthetic-demand` A-07: `startSeconds` 25200, `endSeconds` 28800, `sliceSeconds` 900 and `sliceShares` `[0.20, 0.30, 0.30, 0.20]`, the default confirmed by the user on 2026-10-31, which the user can still change through the OD_Table_Editor Time_Profile inputs.
- **Synthetic_Demand_Banner**: The always-visible text label "SYNTHETIC DEMAND" with the statement that OD volumes are assumptions, shown on every demand view of Requirements 21 to 24.
- **Desire_Line**: An arrow from the centroid of an origin Zone to the centroid of a different destination Zone whose volume is the sum of `vehiclesPerHour` of the OD_Cells of that pair in the selected Vehicle_Classes.
- **Desire_Line_Layer**: The MapLibre layers that draw the Desire_Lines of the Demand_Draft.
- **Desire_Line_Table**: The sortable text table alternative to the Desire_Line_Layer.
- **Desire_Line_Scaler**: The exported pure function `desireLineWidth(volume, maxVolume)` that returns `null` when `volume` is 0 and otherwise `max(MIN_DESIRE_LINE_WIDTH_PX, MAX_DESIRE_LINE_WIDTH_PX × volume / maxVolume)`, with `MIN_DESIRE_LINE_WIDTH_PX` 1 and `MAX_DESIRE_LINE_WIDTH_PX` 12.
- **Demand_Switch_Control**: The "Change demand revision" control and its confirmation dialog, which call the demand switch route `POST /projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}/demand-switch`.
- **Area_Mode**: The Editor_Session state opened by the route `/projects/:projectId/editor?areaId=…` with no `scenarioId`, in which a `READY` study area and its network revision are loaded without a scenario version (design ED-8, ED-9).
- **Create_Scenario_Dialog**: The Area_Mode dialog that takes a scenario name and one `READY` demand revision and sends `POST /projects/{projectId}/scenarios`.
- **study area**, **network revision**, **demand revision**, **scenario**, **scenario version**, **patch set**, **operation**, **run**, **baseline**, **edge**, **junction**: As defined in `.kiro/steering/glossary.md`. User-facing copy says "road segment" and "intersection"; code, types and logs say `edge` and `junction`.
- **Default_Demand_Panel**: The Area_Mode region that shows the status and assumptions of the default synthetic demand of a `READY` study area and offers retry and replace (Requirement 27).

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
2. WHEN the user chooses "Reverse direction" for a selected one-way edge, THE Scenario_Engine SHALL record a `REVERSE_DIRECTION` operation for that `edgeId` when the edge's base direction is `ONE_WAY_FORWARD`, remove the direction operation under criterion 5 when the opposite one-way direction equals the base direction, and otherwise record a `SET_EDGE_DIRECTION` operation with the opposite one-way direction (design ED-2).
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
4. IF the sum of Effective_Network phase durations of a junction falls outside `MIN_SIGNAL_CYCLE_SECONDS` to `MAX_SIGNAL_CYCLE_SECONDS` (Assumption A-05), THEN THE Patch_Set_Validator SHALL return an `ERROR` issue with code `SIGNAL_CYCLE_OUT_OF_RANGE` and the `junctionId` in `affectedIds`. The ERROR message SHALL state the resulting cycle, the junction's original cycle when that was also outside the range, and the allowed range. EXCEPT (A-30, 2026-11-29): when the cycle of the junction in the network revision (`baseCycle`, no patch set) is outside the range on the same side and the patch set does not move the cycle further out (`cycle` > `MAX_SIGNAL_CYCLE_SECONDS` and `baseCycle` > `MAX_SIGNAL_CYCLE_SECONDS` and `cycle` <= `baseCycle`, or `cycle` < `MIN_SIGNAL_CYCLE_SECONDS` and `baseCycle` < `MIN_SIGNAL_CYCLE_SECONDS` and `cycle` >= `baseCycle`), THE Patch_Set_Validator SHALL instead return a `WARNING` issue with code `SIGNAL_CYCLE_STILL_OUT_OF_RANGE`, the `junctionId` in `affectedIds`, and a message that states the cycle, the original cycle and the range. A `WARNING` SHALL NOT block save or approval.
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
10. IF a `SET_EDGE_DIRECTION` operation with `direction` `TWO_WAY` targets a canonical edge E that has no twin while an edge with ID `-E` that is not E's twin exists in the network revision, THEN THE Patch_Set_Validator SHALL return an `ERROR` issue with code `INVALID_OPERATION_TARGET`, the operation's `opId` and `affectedIds` [E, `-E`] (simulation-lifecycle X-14).
11. IF a `SET_SIGNAL_PHASE` operation targets a junction at either end of an edge whose direction a `REVERSE_DIRECTION` or `SET_EDGE_DIRECTION` operation in the same patch set changes, THEN THE Patch_Set_Validator SHALL return one `ERROR` issue with code `CONFLICTING_OPERATIONS` per such pair of operations, naming the `opId` of both operations (simulation-lifecycle SL-8, X-08).
12. THE Patch_Set_Validator SHALL run the checks of criteria 3, 10 and 11 as target checks before the signal cycle, `TOPOLOGY_DEAD_END`, transit route and `TRIPS_MAY_REROUTE` checks, and SHALL skip those later checks when a target check returns an issue.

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
18. FOR ALL pairs of Role and Control_Permission_Map entry, including the entries added by Requirements 18 and 20 to 24, enumerated exhaustively, THE Editor_Module SHALL render the control exactly when the Permission_Matrix grants `ALLOW` for that Role and Permission (model-based property against the Permission_Matrix).

### Requirement 16: Role-gated Run_Gate (REQ-2D-EDITOR-16, P0)

**User Story:** As a Scenario Runner, I want "Run simulation" shown when my role can start a run, and as a 3D Player I want no run control at all, so that each role sees only the actions it holds.

#### Acceptance Criteria

1. THE Control_Permission_Map SHALL map the Run_Gate to `run.create`.
2. WHERE the Authorizer allows `run.create` for the Session_Role (Admin, Scenario Admin, Scenario Runner), THE Editor_Module SHALL publish the Run_Gate on the App_Event_Bus with `visible` set to `true`.
3. WHERE the Authorizer denies `run.create` for the Session_Role (3D Player), THE Editor_Module SHALL publish the Run_Gate with `visible` set to `false` and render no "Run simulation" control and no Run_Gate reason text.
4. WHILE the Run_Gate is visible, THE Editor_Module SHALL apply the `VALIDATION_ERRORS` and `UNSAVED_CHANGES` gates of Requirement 6 criteria 5 to 7 and the warning rule of Requirement 12 criterion 5 unchanged.
5. WHILE the Editor_Session is in Read_Only_Mode and the Run_Gate is visible, THE Editor_Module SHALL publish the Run_Gate as enabled with the `scenarioVersionId` when the loaded version's Validation_Result is valid, and as disabled with reason `VALIDATION_ERRORS` otherwise.
6. THE Editor_Module test suite SHALL include one test per Role that asserts the published Run_Gate `visible` value and, for visible Run_Gates, the enabled state for a valid saved fixture version and the `VALIDATION_ERRORS` reason for an invalid one.

### Requirement 17: Planning proposal review and approval UI (REQ-2D-EDITOR-17, P0)

**User Story:** As a Scenario Admin, I want to preview an AI-suggested candidate on the map, read its rationale, assumptions and risks, see its validation result, and approve it only after explicit confirmation, so that no AI suggestion becomes a scenario version without my decision and the same mechanical checks as my own edits.

#### Acceptance Criteria

1. THE Control_Permission_Map SHALL map "Ask for AI suggestions" to `proposal.request` and "Approve as new version" to `proposal.approve`.
2. WHERE the Authorizer allows `proposal.request` for the Session_Role (Admin, Scenario Admin), THE Editor_Module SHALL render the Proposal_Review_Panel with the "Ask for AI suggestions" control, and WHERE the Authorizer denies `proposal.request`, THE Editor_Module SHALL render no Proposal_Review_Panel.
3. WHEN the user submits a goal, THE Proposal_Review_Panel SHALL send `POST /projects/{projectId}/ai/planning-requests` through the Api_Client with `sourceScenarioVersionId` set to the loaded version, and SHALL poll `GET /projects/{projectId}/ai/planning-requests/{requestId}` at most once every 2 s until the Planning_Request_Status is `SUCCEEDED` or `FAILED`.
4. IF the Planning_Request_Status is `FAILED` or a Planning_API request returns an Error_Envelope, THEN THE Proposal_Review_Panel SHALL show the Error_Presenter copy and the `correlationId` and show no candidate.
5. WHEN a proposal reaches `SUCCEEDED`, THE Proposal_Review_Panel SHALL list each candidate with its `rationale`, every `assumptions` entry, every `risks` entry and its Expected_Direction as text.
6. THE Proposal_Review_Panel SHALL label every candidate, and THE Network_Overlay SHALL label every Proposal_Preview operation, with Message_Catalog key `editor.proposal.aiLabel`, `en-US` value "AI-suggested, not simulated" and `es-MX` value "Sugerido por IA, no simulado".
7. WHEN the user selects "Preview" on a candidate, THE Editor_Module SHALL build the Proposal_Preview by calling `mergeCandidateOperations` from `packages/contracts` with the loaded scenario version's patch set operations and the candidate operations, render the merged operations in the Network_Overlay with the candidate operations labeled under criterion 6 and the kept source operations styled as the user's saved operations, and leave the user's Working_Patch_Set and Edit_History unchanged.
8. WHEN a Proposal_Preview is built, THE Editor_Module SHALL run the Patch_Set_Validator on the Proposal_Preview and the Network_Context and show the Validation_Issues as in Requirement 6 criteria 2 and 3.
9. IF the candidate `baseNetworkRevisionId` differs from the loaded version's `baseNetworkRevisionId`, THEN THE Proposal_Review_Panel SHALL show "This suggestion was made for a different network." (key `editor.proposal.networkMismatch`) and render "Approve as new version" disabled.
10. WHILE a Proposal_Preview is shown, THE Editor_Module SHALL render no editing control for the Proposal_Preview operations and no "Save as new version" control, so that the approved operations equal the reviewed merged Proposal_Preview.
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
24. WHEN a Proposal_Preview is shown, THE Proposal_Review_Panel SHALL show "This version keeps {keptCount} of your saved changes, replaces {replacedCount} and adds {addedCount} AI-suggested changes." (key `editor.proposal.mergeSummary`), where `replacedCount` is the number of source operations whose Operation_Target_Key appears in the candidate operations, `keptCount` is the number of the other source operations and `addedCount` is the number of candidate operations, and the confirmation dialog of criterion 16 SHALL show the same text and use the merged operation count.
25. THE Editor_Module SHALL declare no local merge rule and SHALL obtain the Proposal_Preview operations only from `mergeCandidateOperations` in `packages/contracts`, so that the preview equals the patch set the Approval_Endpoint creates.
26. FOR ALL generated loaded patch sets and candidates, the Proposal_Preview operations SHALL equal `mergeCandidateOperations(sourceOperations, candidateOperations)`, and `keptCount` plus `replacedCount` SHALL equal the source operation count and `keptCount` plus `addedCount` SHALL equal the Proposal_Preview operation count (model-based and invariant property test, fast-check, default budget of 100 examples).

#### Message_Catalog entries

| Key | en-US | es-MX |
|---|---|---|
| `editor.proposal.mergeSummary` | This version keeps {keptCount} of your saved changes, replaces {replacedCount} and adds {addedCount} AI-suggested changes. | Esta versión conserva {keptCount} de tus cambios guardados, reemplaza {replacedCount} y agrega {addedCount} cambios sugeridos por IA. |

### Requirement 18: Study area box selection (REQ-2D-EDITOR-18, P0)

**User Story:** As an Admin or Scenario Admin who holds `studyArea.prepare`, I want to drag or type a rectangle inside the Zona Río area and see at once whether it is valid, so that I prepare only study areas the server accepts and know that a different box means a different, non-comparable network (D-14).

#### Acceptance Criteria

1. THE Control_Permission_Map SHALL map the Study_Area_Selector box drawing, corner inputs, name input and "Prepare network" control to `studyArea.prepare`.
2. WHERE the Authorizer denies `studyArea.prepare` for the Session_Role, THE Editor_Module SHALL render no Study_Area_Selector control in the DOM, neither as hidden nor as disabled elements.
3. WHEN the Study_Area_Selector opens, THE Study_Area_Selector SHALL draw the Fixture_Boundary rectangle as a solid outline labeled "Zona Río curated area" (key `editor.studyArea.fixtureLabel`), dim the map outside it, fit the camera to it, and show "Drag a box inside the Zona Río rectangle, or enter its corners." (key `editor.studyArea.instructions`).
4. WHEN the user presses the pointer at one point and releases it at another, THE Study_Area_Selector SHALL set the Box_Draft `west` and `east` to the smaller and larger longitude and `south` and `north` to the smaller and larger latitude of the two points.
5. THE Study_Area_Selector SHALL provide four labeled numeric inputs "West longitude (degrees)", "South latitude (degrees)", "East longitude (degrees)" and "North latitude (degrees)" (keys `editor.studyArea.corner.west`, `.south`, `.east`, `.north`) that show the Box_Draft with 6 decimal places and update the Box_Draft when the user commits a value with Enter or by moving focus.
6. WHILE the Box_Draft drawn on the map has keyboard focus, WHEN the user presses an arrow key, THE Study_Area_Selector SHALL move the whole Box_Draft by one Nudge_Step in the arrow direction.
7. WHILE the Box_Draft drawn on the map has keyboard focus, WHEN the user presses Alt with an arrow key, THE Study_Area_Selector SHALL move the `east` edge (Left, Right) or the `north` edge (Up, Down) by one Nudge_Step, keeping `east` minus `west` and `north` minus `south` at least one Nudge_Step. Shift, Ctrl or Cmd with an arrow uses the large step instead of the small one, for a move and for an Alt resize (amended by `scenario-setup-ux` R13.16, which replaces the earlier Shift-resize mapping).
8. WHEN the Box_Draft drawn on the map receives keyboard focus, THE Study_Area_Selector SHALL call `announce()` with "Arrow keys move the box. Shift, Ctrl or Cmd plus arrow keys move it in larger steps. Alt plus arrow keys resize it." (key `editor.studyArea.keyboardHelp`).
9. WHEN the Box_Draft changes, THE Study_Area_Selector SHALL call the Box_Validator with the Box_Polygon, the Fixture_Boundary and the `maxStudyAreaKm2` value, and show "Size: {areaKm2} km² of {maxKm2} km² maximum" (key `editor.studyArea.size`) with `areaKm2` rounded to 2 decimal places, within 100 ms of the change (hypothesis until measured under Requirement 14).
10. IF the Box_Validator returns `OUTSIDE_FIXTURE_BOUNDARY`, THEN THE Study_Area_Selector SHALL draw the Box_Draft with a dashed red outline and show "The box must be inside the Zona Río rectangle." (key `editor.studyArea.invalid.outside`).
11. IF the Box_Validator returns `AREA_TOO_LARGE`, THEN THE Study_Area_Selector SHALL draw the Box_Draft with a dashed red outline and show "The box is larger than {maxKm2} km². Make it smaller." (key `editor.studyArea.invalid.tooLarge`).
12. IF the Box_Validator returns `NOT_A_BOX`, THEN THE Study_Area_Selector SHALL show "The study area must be a rectangle aligned north–south and east–west." (key `editor.studyArea.invalid.notABox`).
13. WHILE the Box_Validator result is valid, THE Study_Area_Selector SHALL draw the Box_Draft with a solid outline and show "Box is valid." (key `editor.studyArea.valid`).
14. WHILE the Box_Validator result is not valid, the name is empty, or a creation request is in flight, THE Study_Area_Selector SHALL render "Prepare network" (key `editor.studyArea.prepare`) disabled with the reason as text beside it, using "Enter a name for the study area." (key `editor.studyArea.nameRequired`) for an empty name.
15. THE Study_Area_Selector SHALL show "A different box creates a different network. Runs on different networks are not comparable." (key `editor.studyArea.comparability`) beside "Prepare network".
16. WHEN the user selects "Prepare network", THE Study_Area_Selector SHALL send `POST /projects/{projectId}/areas` through the Api_Client with the `name` from the input labeled "Study area name" (key `editor.studyArea.name`), the Box_Polygon as `boundary`, and one `Idempotency-Key` per attempt, reused when the Api_Client retries that attempt.
17. WHEN the Area_Service returns HTTP 202 with the `StudyArea`, THE Study_Area_Selector SHALL read the `StudyArea` at most once every 2 s until `status` is `READY` or `FAILED`, and show the status as text: "Waiting to start", "Preparing the road network", "Checking the road network", "Network ready" or "Network preparation failed" (keys `editor.studyArea.status.PENDING`, `.PREPARING`, `.VALIDATING`, `.READY`, `.FAILED`).
18. WHEN the `StudyArea` `status` changes, THE Study_Area_Selector SHALL call `announce()` with the status text of criterion 17.
19. IF the `StudyArea` reaches `status` `FAILED`, THEN THE Study_Area_Selector SHALL show the `failure.code`, the message for that code from the Message_Catalog entries of this requirement (`PREPARATION_TIMEOUT`, `NETWORK_TOO_LARGE`, `SOURCE_UNAVAILABLE`, `SOURCE_CHECKSUM_MISMATCH`, `TOPOLOGY_INVALID`), each `reasons` entry code and count, and the `correlationId`, and keep the Box_Draft for a new attempt.
20. IF the Area_Service returns HTTP 400 `VALIDATION_ERROR` with a `fieldErrors` entry at `/boundary`, THEN THE Study_Area_Selector SHALL show the message of criteria 10 to 12 for code `OUTSIDE_FIXTURE_BOUNDARY`, `AREA_TOO_LARGE` or `NOT_A_BOX`, or "The study area outline crosses itself." (key `editor.studyArea.invalid.selfIntersecting`) for `SELF_INTERSECTING`, with the `correlationId`, even when the Box_Validator found the box valid.
21. IF the Area_Service returns any other Error_Envelope, THEN THE Study_Area_Selector SHALL show the Error_Presenter copy and the `correlationId`, keep the Box_Draft, and offer "Retry" only when `retryable` is `true`.
22. WHEN the `StudyArea` reaches `status` `READY`, THE Study_Area_Selector SHALL call `announce()` with "Network ready" and offer to open the new study area in the Editor_Module in Area_Mode (Requirement 25).
23. THE Box_Validator SHALL import no DOM, browser or network module and SHALL compute `areaKm2` with the same geodesic area function the Area_Service uses (Assumption A-16).
24. FOR ALL generated GeoJSON Polygons, including valid boxes in both ring orientations, rings with 4, 5 or 6 positions, unclosed rings, rings with holes, rotated rectangles, zero-width or zero-height boxes, repeated corners, boxes crossing each Fixture_Boundary side and boxes with area just below, equal to and just above the cap, and for all `maxStudyAreaKm2` values from 0.1 to 10, THE Box_Validator SHALL return exactly the codes of a reference model of `geospatial-persistence` Requirement 1 criteria 2, 3 and 8 (`NOT_A_BOX` when the Polygon is not an Axis_Aligned_Box, `OUTSIDE_FIXTURE_BOUNDARY` when any position lies outside the Fixture_Boundary, `AREA_TOO_LARGE` when the geodesic area exceeds the cap) (model-based property test, fast-check, default budget of 100 examples).
25. FOR ALL Box_Drafts that the Box_Validator accepts, every Box_Draft contained in the accepted Box_Draft with width and height greater than 0 SHALL also be accepted (metamorphic property test, fast-check, default budget of 100 examples).
26. FOR ALL Box_Drafts, converting the Box_Draft to a Box_Polygon and back to a Box_Draft SHALL return an equal Box_Draft, and the Box_Polygon SHALL be an Axis_Aligned_Box with a counterclockwise ring starting at the south-west corner (round-trip property test, fast-check, default budget of 100 examples).
27. THE Editor_Module test suite SHALL run the Box_Validator and the `packages/geospatial` boundary check on the same committed set of at least 10 boundaries, including the Fixture_Boundary itself and one box per code, and fail when their codes differ.
28. WHEN `pnpm test:e2e` runs, THE Study_Area_Selector keyboard-only test SHALL enter the four corners, nudge and resize the box with the arrow keys, observe "Prepare network" become disabled with the `editor.studyArea.invalid.tooLarge` text and enabled again, and submit the box without pointer events.

#### Message_Catalog entries

| Key | en-US | es-MX |
|---|---|---|
| `editor.studyArea.fixtureLabel` | Available area (Zona Río) | Área disponible (Zona Río) |
| `editor.studyArea.instructions` | Click and drag on the map to draw your study area. | Haz clic y arrastra en el mapa para dibujar tu área de estudio. |
| `editor.studyArea.corner.west` | West longitude (degrees) | Longitud oeste (grados) |
| `editor.studyArea.corner.south` | South latitude (degrees) | Latitud sur (grados) |
| `editor.studyArea.corner.east` | East longitude (degrees) | Longitud este (grados) |
| `editor.studyArea.corner.north` | North latitude (degrees) | Latitud norte (grados) |
| `editor.studyArea.keyboardHelp` | Arrow keys move the box. Shift, Ctrl or Cmd plus arrow keys move it in larger steps. Alt plus arrow keys resize it. | Las flechas mueven el cuadro. Mayús, Ctrl o Cmd con las flechas lo mueven en pasos más grandes. Alt con las flechas cambia su tamaño. |
| `editor.studyArea.size` | {areaKm2} km² of {maxKm2} km² allowed | {areaKm2} km² de {maxKm2} km² permitidos |
| `editor.studyArea.invalid.outside` | The box must be inside the Zona Río rectangle. | El rectángulo debe estar dentro del rectángulo de Zona Río. |
| `editor.studyArea.invalid.tooLarge` | The box is larger than {maxKm2} km². Make it smaller. | El rectángulo mide más de {maxKm2} km². Hazlo más pequeño. |
| `editor.studyArea.invalid.notABox` | The study area must be a rectangle aligned north–south and east–west. | El área de estudio debe ser un rectángulo alineado de norte a sur y de este a oeste. |
| `editor.studyArea.invalid.selfIntersecting` | The study area outline crosses itself. | El contorno del área de estudio se cruza consigo mismo. |
| `editor.studyArea.valid` | Box is valid. | El rectángulo es válido. |
| `editor.studyArea.name` | Study area name | Nombre del área de estudio |
| `editor.studyArea.nameRequired` | Enter a name for the study area. | Escribe un nombre para el área de estudio. |
| `editor.studyArea.comparability` | A different box creates a different network. Runs on different networks are not comparable. | Un rectángulo distinto crea una red distinta. Las corridas en redes distintas no son comparables. |
| `editor.studyArea.prepare` | Prepare network | Preparar red |
| `editor.studyArea.status.PENDING` | Waiting to start | En espera de iniciar |
| `editor.studyArea.status.PREPARING` | Preparing the road network | Preparando la red vial |
| `editor.studyArea.status.VALIDATING` | Checking the road network | Verificando la red vial |
| `editor.studyArea.status.READY` | Network ready | Red lista |
| `editor.studyArea.status.FAILED` | Network preparation failed | Falló la preparación de la red |
| `editor.studyArea.failure.PREPARATION_TIMEOUT` | Preparation took too long. Try again or choose a smaller box. | La preparación tardó demasiado. Inténtalo de nuevo o elige un rectángulo más pequeño. |
| `editor.studyArea.failure.NETWORK_TOO_LARGE` | The box holds too many road segments. Make it smaller. | El rectángulo contiene demasiados segmentos viales. Hazlo más pequeño. |
| `editor.studyArea.failure.SOURCE_UNAVAILABLE` | The map source is unavailable. Try again later. | La fuente del mapa no está disponible. Inténtalo más tarde. |
| `editor.studyArea.failure.SOURCE_CHECKSUM_MISMATCH` | The map source failed its integrity check. | La fuente del mapa no pasó la verificación de integridad. |
| `editor.studyArea.failure.TOPOLOGY_INVALID` | The road network in this box has connection problems. | La red vial de este rectángulo tiene problemas de conexión. |

### Requirement 19: Read-only zone layer for every role (REQ-2D-EDITOR-19, P0)

**User Story:** As any project member, I want to see the internal and surrounding traffic zones and their gateway road segments on the map and in a text list, so that I understand where synthetic trips start and end, including outside the study area I can edit (D-14).

#### Acceptance Criteria

1. WHEN the network artifacts of a scenario version load, THE Editor_Module SHALL resolve the Active_Zone_Set, read its Zone_Set_Pointer and Zone_Set_Manifest through `GET /projects/{projectId}/areas/{areaId}/zone-sets/{zoneSetRevisionId}`, and fetch its `zonesGeojson` artifact through a presigned URL from the Artifact_Access_Service.
2. IF the Zone_Set_Manifest `networkRevisionId` differs from the loaded version's `baseNetworkRevisionId`, THEN THE Editor_Module SHALL show "These zones belong to a different network." (key `editor.zones.networkMismatch`) with the `correlationId` and render no Zone_Layer.
3. IF the study area has no `READY` Zone_Set_Pointer, THEN THE Editor_Module SHALL show "This study area has no zone set yet." (key `editor.zones.none`) in place of the Zone_List.
4. THE Editor_Module SHALL render the Zone_Layer and the Zone_List for every Role (`simtj-admin`, `simtj-scenario-admin`, `simtj-scenario-runner`, `simtj-player`), including in Read_Only_Mode.
5. THE Zone_Layer SHALL draw every Zone of the Active_Zone_Set as an outlined polygon labeled with the Zone name, including Surrounding_Zones outside the study area box and outside the loaded `roads.geojson` extent.
6. THE Zone_Layer SHALL draw Internal_Zones with a solid outline and no fill pattern, and Surrounding_Zones with a dashed outline and a diagonal hatch fill, so that the kind is distinguishable without color.
7. THE Zone_Layer SHALL show a legend with "Solid outline: internal zone. Dashed outline with hatching: surrounding zone." (key `editor.zones.legend`).
8. THE Zone_Layer SHALL mark every Gateway_Edge with a diamond symbol at the end that touches the study area box and a text label "Gateway to {zoneName}" (key `editor.zones.gatewayLabel`).
9. THE Zone_List SHALL list every Zone with its name, its kind as "Internal zone" or "Surrounding zone" (keys `editor.zones.kind.INTERNAL`, `editor.zones.kind.SURROUNDING`), its count of source and sink road segments, and for a Surrounding_Zone the street name or `edgeId` of each Gateway_Edge.
10. WHEN the user selects a Zone in the Zone_List with Enter, THE Editor_Module SHALL highlight the Zone in the Zone_Layer, fit the camera to the Zone polygon, and call `announce()` with the Zone name and kind.
11. THE Editor_Module SHALL show the Active_Zone_Set as "Zone set {zoneSetRevisionId}" (key `editor.zones.revision`) above the Zone_List.
12. WHEN the user selects "Choose zone set" (key `editor.zones.choose`), THE Editor_Module SHALL list the `READY` Zone_Set_Pointers from `GET /projects/{projectId}/areas/{areaId}/zone-sets` with their `zoneSetRevisionId` and `createdAt`, and set the selected one as the Active_Zone_Set.
13. THE Editor_Module SHALL render no editing control for an edge whose `inStudyArea` property is `false` or whose polyline lies outside the study area box, in any role.
14. WHEN the user selects an edge or junction outside the study area box, THE Inspector_Panel SHALL show the feature details of Requirement 8 criterion 6 and "Outside the study area. View only." (key `editor.outsideStudyArea`).
15. THE Zone_Layer SHALL be read-only and SHALL send no request other than the reads of criteria 1 and 12 and presigned artifact URLs.
16. IF a zone set read or artifact request fails, THEN THE Editor_Module SHALL show the Error_Presenter copy and the `correlationId`, offer "Retry" only when `retryable` is `true`, keep the Network_Overlay and editing controls available, and render no partial Zone_Layer.
17. THE Editor_Module test suite SHALL include one component test per Role on the Zona_Rio_Zone_Fixture that asserts the Zone_Layer, the Zone_List, every Zone name and every Gateway_Edge label are present, and that no editing control is rendered for an edge outside the study area box.

#### Message_Catalog entries

| Key | en-US | es-MX |
|---|---|---|
| `editor.zones.networkMismatch` | These zones belong to a different network. | Estas zonas pertenecen a una red distinta. |
| `editor.zones.none` | This study area has no places yet. | Esta área de estudio aún no tiene lugares. |
| `editor.zones.legend` | Solid outline: internal zone. Dashed outline with hatching: surrounding zone. | Contorno continuo: zona interna. Contorno discontinuo con rayado: zona circundante. |
| `editor.zones.gatewayLabel` | Entrance or exit road of {zoneName} | Camino de entrada o salida de {zoneName} |
| `editor.zones.kind.INTERNAL` | Place inside the study area | Lugar dentro del área de estudio |
| `editor.zones.kind.SURROUNDING` | Place outside, nearby | Lugar fuera, cercano |
| `editor.zones.revision` | Places {zoneSetRevisionId} | Lugares {zoneSetRevisionId} |
| `editor.zones.choose` | Choose places | Elegir lugares |
| `editor.outsideStudyArea` | Outside the study area. View only. | Fuera del área de estudio. Solo lectura. |

### Requirement 20: Admin zone drawing tool (REQ-2D-EDITOR-20, P0)

**User Story:** As an Admin, I want to draw, name and edit traffic zones and link surrounding zones to gateway road segments, with the server's validation shown by zone name, so that I can publish a new zone set revision that synthetic demand can use (D-14).

#### Acceptance Criteria

1. THE Control_Permission_Map SHALL map "Draw zone", "Edit vertices", "Delete zone", the Zone name and kind inputs, "Link gateway road segment", "Unlink" and "Save zone set" to `zones.manage`.
2. WHERE the Authorizer denies `zones.manage` for the Session_Role (Scenario Admin, Scenario Runner, 3D Player), THE Editor_Module SHALL render no Zone_Drawing_Tool control in the DOM, neither as hidden nor as disabled elements.
3. WHEN an Admin opens the Zone_Drawing_Tool, THE Zone_Drawing_Tool SHALL initialize the Zone_Draft from the Active_Zone_Set `zones.geojson` with `parentZoneSetRevisionId` set to the Active_Zone_Set, or as an empty FeatureCollection with `parentZoneSetRevisionId` `null` when the study area has no zone set.
4. WHEN the Admin selects "Draw zone" (key `editor.zones.draw`) and clicks map points, THE Zone_Drawing_Tool SHALL add one vertex per click and close the polygon when the Admin clicks the first vertex or presses Enter with at least 3 distinct vertices.
5. WHEN the Admin drags a vertex of a selected Zone, THE Zone_Drawing_Tool SHALL move that vertex in the Zone_Draft.
6. THE Vertex_List_Editor SHALL list the vertices of the selected Zone in ring order, each with inputs "Vertex {n} longitude (degrees)" and "Vertex {n} latitude (degrees)" (keys `editor.zones.vertex.longitude`, `editor.zones.vertex.latitude`) and "Add vertex after", "Remove vertex", "Move up" and "Move down" controls (keys `editor.zones.vertex.add`, `.remove`, `.moveUp`, `.moveDown`).
7. IF the Admin removes a vertex from a Zone with 3 distinct vertices, THEN THE Vertex_List_Editor SHALL keep the vertex and show "A zone needs at least 3 corners." (key `editor.zones.vertex.minimum`).
8. THE Zone_Drawing_Tool SHALL require a "Zone name" (key `editor.zones.name`) and a "Zone kind" (key `editor.zones.kind`) of Internal zone or Surrounding zone for each Zone, and assign each new Zone a `zoneId` absent from the Zone_Draft.
9. WHILE the selected Zone is a Surrounding_Zone, THE Zone_Drawing_Tool SHALL offer "Link gateway road segment" (key `editor.zones.linkGateway`), which links an edge chosen with the Spatial_Lookup or from a list of edges within the Gateway_Tolerance of the study area box ring, and "Unlink" (key `editor.zones.unlinkGateway`) for each linked Gateway_Edge.
10. WHEN the Admin changes a Zone's kind from Surrounding_Zone to Internal_Zone, THE Zone_Drawing_Tool SHALL remove its Gateway_Edge links and call `announce()` with "Gateway links removed from {zoneName}." (key `editor.zones.gatewaysCleared`).
11. WHEN the Admin selects "Save zone set" (key `editor.zones.save`), THE Zone_Drawing_Tool SHALL send `POST /projects/{projectId}/areas/{areaId}/zone-sets` through the Api_Client with the Zone_Draft as `zones`, its `parentZoneSetRevisionId`, and one `Idempotency-Key` per attempt, reused when the Api_Client retries that attempt.
12. IF the Zone_Set_Service returns HTTP 400 `VALIDATION_ERROR`, THEN THE Zone_Drawing_Tool SHALL show one issue per `fieldErrors` entry with the Zone name resolved from the path `/zones/features/{index}` and the message for the code from the Message_Catalog entries of this requirement, keep the Zone_Draft, and offer "Show on map" for each issue that names a Zone or `edgeId`.
13. IF the Zone_Set_Service returns HTTP 409 `NETWORK_NOT_READY`, HTTP 403 `FORBIDDEN` or any other Error_Envelope, THEN THE Zone_Drawing_Tool SHALL show the Error_Presenter copy or the `NETWORK_NOT_READY` message with the `correlationId`, keep the Zone_Draft, and report no saved zone set.
14. WHEN the Zone_Set_Service returns HTTP 201 with the Zone_Set_Pointer, THE Editor_Module SHALL set the new `zoneSetRevisionId` as the Active_Zone_Set, reload the Zone_Layer, and call `announce("Saved as zone set {zoneSetRevisionId}.")` (key `editor.zones.saved`).
15. THE Zone_Drawing_Tool SHALL send no request that updates or deletes an existing zone set revision, so that saving an edit always creates a new zone set revision.
16. WHILE a zone set save request is in flight, THE Zone_Drawing_Tool SHALL disable "Save zone set" and every Zone_Drawing_Tool editing control.
17. WHILE the Zone_Draft differs from the Active_Zone_Set, THE Zone_Drawing_Tool SHALL show "Unsaved zone changes" (key `editor.zones.unsaved`) as text, and the navigation guard of Requirement 11 criteria 6 and 7 SHALL also apply to the Zone_Draft.
18. THE Zone_Drawing_Tool SHALL leave the Working_Patch_Set, the Edit_History and the Demand_Draft unchanged.
19. THE Zone_Drawing_Tool SHALL reach every control, including the Vertex_List_Editor, with Tab and Shift+Tab, and SHALL call `announce()` when a vertex is added, moved or removed with the Zone name and vertex number.
20. WHEN `pnpm test:e2e` runs, THE zone drawing keyboard-only test SHALL create a Surrounding_Zone with 4 vertices through the Vertex_List_Editor, name it, link one Gateway_Edge from the list, and save a new zone set revision without pointer events.
21. THE Editor_Module test suite SHALL include one test per Zone_Validator code (`INVALID_POLYGON`, `SELF_INTERSECTING`, `OUTSIDE_SERVICE_REGION`, `INTERNAL_ZONE_OUTSIDE_STUDY_AREA`, `SURROUNDING_ZONE_INSIDE_STUDY_AREA`, `GATEWAY_EDGE_UNKNOWN`, `GATEWAY_EDGE_NOT_ON_BOUNDARY`, `DUPLICATE_ZONE_ID`, `DUPLICATE_ZONE_NAME`, `TOO_MANY_ZONES`, `ZONE_HAS_NO_EDGES`) that stubs a Zone_Set_Service 400 response and asserts the message names the Zone.

#### Message_Catalog entries

| Key | en-US | es-MX |
|---|---|---|
| `editor.zones.draw` | Draw zone | Dibujar zona |
| `editor.zones.editVertices` | Edit vertices | Editar vértices |
| `editor.zones.delete` | Delete zone | Eliminar zona |
| `editor.zones.vertex.longitude` | Vertex {n} longitude (degrees) | Longitud del vértice {n} (grados) |
| `editor.zones.vertex.latitude` | Vertex {n} latitude (degrees) | Latitud del vértice {n} (grados) |
| `editor.zones.vertex.add` | Add vertex after | Agregar vértice después |
| `editor.zones.vertex.remove` | Remove vertex | Quitar vértice |
| `editor.zones.vertex.moveUp` | Move up | Subir |
| `editor.zones.vertex.moveDown` | Move down | Bajar |
| `editor.zones.vertex.minimum` | A zone needs at least 3 corners. | Una zona necesita al menos 3 esquinas. |
| `editor.zones.name` | Zone name | Nombre de la zona |
| `editor.zones.kind` | Zone kind | Tipo de zona |
| `editor.zones.linkGateway` | Link entrance or exit road | Vincular camino de entrada o salida |
| `editor.zones.unlinkGateway` | Unlink | Desvincular |
| `editor.zones.gatewaysCleared` | Entrance and exit links removed from {zoneName}. | Se quitaron los vínculos de entrada y salida de {zoneName}. |
| `editor.zones.save` | Save places | Guardar lugares |
| `editor.zones.saved` | Saved as places {zoneSetRevisionId}. | Guardados como lugares {zoneSetRevisionId}. |
| `editor.zones.unsaved` | Unsaved zone changes | Cambios de zonas sin guardar |
| `editor.zones.error.INVALID_POLYGON` | {zoneName}: the outline is not a valid polygon. | {zoneName}: el contorno no es un polígono válido. |
| `editor.zones.error.SELF_INTERSECTING` | {zoneName}: the outline crosses itself. | {zoneName}: el contorno se cruza consigo mismo. |
| `editor.zones.error.OUTSIDE_SERVICE_REGION` | {zoneName}: the zone is outside the service region. | {zoneName}: la zona está fuera de la región de servicio. |
| `editor.zones.error.INTERNAL_ZONE_OUTSIDE_STUDY_AREA` | {zoneName}: an internal zone must be inside the study area. | {zoneName}: una zona interna debe estar dentro del área de estudio. |
| `editor.zones.error.SURROUNDING_ZONE_INSIDE_STUDY_AREA` | {zoneName}: a surrounding zone must be outside the study area. | {zoneName}: una zona circundante debe estar fuera del área de estudio. |
| `editor.zones.error.GATEWAY_EDGE_UNKNOWN` | {zoneName}: gateway road segment {edgeId} is not in this network. | {zoneName}: el segmento de acceso {edgeId} no está en esta red. |
| `editor.zones.error.GATEWAY_EDGE_NOT_ON_BOUNDARY` | {zoneName}: gateway road segment {edgeId} is not on the study area edge. | {zoneName}: el segmento de acceso {edgeId} no está en el borde del área de estudio. |
| `editor.zones.error.DUPLICATE_ZONE_ID` | {zoneName}: another zone has the same ID. | {zoneName}: otra zona tiene el mismo identificador. |
| `editor.zones.error.DUPLICATE_ZONE_NAME` | {zoneName}: another zone has the same name. | {zoneName}: otra zona tiene el mismo nombre. |
| `editor.zones.error.TOO_MANY_ZONES` | A zone set can have at most {maxZones} zones. | Un conjunto de zonas puede tener como máximo {maxZones} zonas. |
| `editor.zones.error.ZONE_HAS_NO_EDGES` | {zoneName}: the zone has no road segments where trips can start or end. | {zoneName}: la zona no tiene segmentos viales donde los viajes puedan iniciar o terminar. |
| `editor.zones.error.NETWORK_NOT_READY` | The study area network is not ready yet. | La red del área de estudio aún no está lista. |

### Requirement 21: Traffic inputs on gateway road segments (REQ-2D-EDITOR-21, P0)

**User Story:** As an Admin or Scenario Admin, I want to mark where traffic enters and leaves the study area for each surrounding zone, with SUMO-style markers, so that surrounding-zone trips use only the gateways I chose (D-14).

#### Acceptance Criteria

1. THE Control_Permission_Map SHALL map the Traffic_Input_Editor controls "Traffic enters (source)", "Traffic leaves (sink)", "Linked zone" and "Remove traffic input" to `demand.edit`.
2. WHEN the Active_Zone_Set loads, THE Editor_Module SHALL initialize the Demand_Draft from the `odInputs` artifact of the loaded scenario version's demand revision when its `zoneSetRevisionId` equals the Active_Zone_Set, and otherwise with no Traffic_Inputs, no OD_Cells, the Default_Time_Profile and the loaded demand revision `seed` (Assumption A-17).
3. WHERE the Authorizer allows `demand.edit` for the Session_Role (Admin, Scenario Admin), WHEN the user selects a Gateway_Edge of a Surrounding_Zone, THE Traffic_Input_Editor SHALL show checkboxes "Traffic enters (source)" and "Traffic leaves (sink)" (keys `editor.trafficInput.source`, `editor.trafficInput.sink`) and a "Linked zone" select (key `editor.trafficInput.zone`) listing the Surrounding_Zones that have that edge as a Gateway_Edge.
4. WHEN the user checks or clears a checkbox of criterion 3, THE Traffic_Input_Editor SHALL set the Traffic_Input of that `edgeId` in the Demand_Draft to SOURCE, SINK or both, and remove the Traffic_Input when both are cleared or when the user selects "Remove traffic input" (key `editor.trafficInput.remove`).
5. THE Editor_Module SHALL draw a ▶ marker for SOURCE, a ◀ marker for SINK and both markers for a Traffic_Input marked both, at the end of the edge on the study area box, with the text "▶ enters" or "◀ leaves" (keys `editor.trafficInput.marker.source`, `editor.trafficInput.marker.sink`) beside each marker, so that the marking is readable without color.
6. THE Zone_List SHALL show, for each Gateway_Edge, its Traffic_Input as "Enters", "Leaves", "Enters and leaves" or "No traffic input" (keys `editor.trafficInput.state.SOURCE`, `.SINK`, `.BOTH`, `.NONE`).
7. WHERE the Authorizer denies `demand.edit` for the Session_Role (Scenario Runner, 3D Player), THE Editor_Module SHALL show the markers of criterion 5 and the states of criterion 6, render no Traffic_Input_Editor control in the DOM, and show "View only. Your role can't edit traffic demand." (key `editor.demand.readOnly`).
8. IF a Traffic_Input edge is not a Gateway_Edge of its linked Surrounding_Zone, THEN THE Demand_Draft_Validator SHALL return an `ERROR` issue with code `TRAFFIC_INPUT_NOT_GATEWAY` and the `edgeId`, shown as "Road segment {edgeName} is not a gateway of {zoneName}." (key `editor.demand.error.TRAFFIC_INPUT_NOT_GATEWAY`).
9. WHEN a Traffic_Input changes, THE Editor_Module SHALL call `announce()` with the road segment name, the Zone name and the new state of criterion 6.
10. THE Traffic_Input_Editor SHALL leave the Working_Patch_Set and the Edit_History unchanged.
11. THE Traffic_Input_Editor SHALL reach every Gateway_Edge through the Zone_List with Tab, Shift+Tab and Enter, and its checkboxes and select with Tab, so that Traffic_Inputs are editable without pointer events.

#### Message_Catalog entries

| Key | en-US | es-MX |
|---|---|---|
| `editor.trafficInput.source` | Cars enter here | Los autos entran aquí |
| `editor.trafficInput.sink` | Cars leave here | Los autos salen aquí |
| `editor.trafficInput.zone` | Linked zone | Zona vinculada |
| `editor.trafficInput.remove` | Remove traffic input | Quitar entrada de tránsito |
| `editor.trafficInput.marker.source` | ▶ enters | ▶ entra |
| `editor.trafficInput.marker.sink` | ◀ leaves | ◀ sale |
| `editor.trafficInput.state.SOURCE` | Cars enter here | Los autos entran aquí |
| `editor.trafficInput.state.SINK` | Cars leave here | Los autos salen aquí |
| `editor.trafficInput.state.BOTH` | Cars enter and leave here | Los autos entran y salen aquí |
| `editor.trafficInput.state.NONE` | No traffic input | Sin entrada de tránsito |
| `editor.demand.readOnly` | View only. Your role can't edit traffic demand. | Solo lectura. Tu rol no puede editar la demanda de tránsito. |
| `editor.demand.error.TRAFFIC_INPUT_NOT_GATEWAY` | Road segment {edgeName} is not a gateway of {zoneName}. | El segmento vial {edgeName} no es un acceso de {zoneName}. |

### Requirement 22: OD table editor and demand build (REQ-2D-EDITOR-22, P0)

**User Story:** As an Admin or Scenario Admin, I want to enter assumed vehicles per hour between zones by vehicle class and time slice, see errors before I build, and start a demand build that leaves my street changes alone, so that I can produce a new synthetic demand revision that is clearly labeled as an assumption (D-14).

#### Acceptance Criteria

1. THE Control_Permission_Map SHALL map the OD_Table_Editor inputs, "Add row", "Remove row", the Time_Profile inputs, the "Random seed" input and "Build demand" to `demand.edit`.
2. THE OD_Table_Editor SHALL show one row per OD_Cell with the columns "Origin zone", "Destination zone", "Vehicle class" and "Vehicles per hour" (keys `editor.od.column.origin`, `.destination`, `.vehicleClass`, `.vehiclesPerHour`), with "Add row" and "Remove row" controls (keys `editor.od.addRow`, `editor.od.removeRow`).
3. THE OD_Table_Editor SHALL offer as origin and destination only the Zones of the Active_Zone_Set, by Zone name.
4. THE OD_Table_Editor SHALL offer the Vehicle_Classes `passenger`, `taxi`, `motorcycle`, `delivery`, `truck`, `trailer` and `coach` with the labels "Car", "Taxi", "Motorcycle", "Delivery van", "Truck", "Truck with trailer" and "Coach" (keys `editor.vehicleClass.<value>`), and SHALL offer no `bus` option.
5. WHERE bicycle demand is enabled (P1), THE OD_Table_Editor SHALL also offer the Vehicle_Class `bicycle` labeled "Bicycle" (key `editor.vehicleClass.bicycle`).
6. THE OD_Table_Editor SHALL show the Time_Profile inputs "Window start (HH:MM)", "Window end (HH:MM)", "Slice length (minutes)" and one "Share of trips in slice {n} ({start}–{end})" input per Time_Slice (keys `editor.od.timeProfile.start`, `.end`, `.sliceMinutes`, `.share`), and the sum of the shares as "Shares total: {sum}" (key `editor.od.timeProfile.sum`).
7. WHILE the Demand_Draft Time_Profile equals the Default_Time_Profile, THE OD_Table_Editor SHALL show "Default time profile: 07:00–08:00 in four 15-minute slices (20%, 30%, 30%, 20%). You can change it." (key `editor.od.timeProfile.default`).
8. THE OD_Table_Editor SHALL show a "Random seed" input (key `editor.od.seed`) that accepts integers from 0 to 2147483647.
9. WHEN the Demand_Draft changes, THE Editor_Module SHALL run the Demand_Draft_Validator and show its issues in a list with the row number or Zone name and "Show on map" for issues that name a Zone or `edgeId`, within 300 ms of the change on the Zona_Rio_Demand_Fixture (hypothesis until measured under Requirement 14).
10. IF an OD_Cell `originZoneId` or `destinationZoneId` names no Zone of the Active_Zone_Set, THEN THE Demand_Draft_Validator SHALL return an `ERROR` issue with code `OD_UNKNOWN_ZONE` and the path of the OD_Cell.
11. IF an OD_Cell `vehiclesPerHour` is negative or not an integer, THEN THE Demand_Draft_Validator SHALL return an `ERROR` issue with code `VALIDATION_ERROR` and path `/odMatrix/{index}/vehiclesPerHour`.
12. IF an OD_Cell `vehicleClass` is `bus`, THEN THE Demand_Draft_Validator SHALL return an `ERROR` issue with code `OD_BUS_NOT_ALLOWED` and the path of the OD_Cell, and IF an OD_Cell `vehicleClass` is any other value outside the `VehicleClass` enum, THEN THE Demand_Draft_Validator SHALL return an `ERROR` issue with code `VALIDATION_ERROR` and path `/odMatrix/{index}/vehicleClass`.
13. IF two OD_Cells share (`originZoneId`, `destinationZoneId`, `vehicleClass`), THEN THE Demand_Draft_Validator SHALL return an `ERROR` issue with code `VALIDATION_ERROR` and path `/odMatrix/{k}`, where `k` is the index of the second of the two OD_Cells (design ED-12, `data-contracts` A-23).
14. IF an OD_Cell names the same Surrounding_Zone as origin and destination, THEN THE Demand_Draft_Validator SHALL return an `ERROR` issue with code `OD_SURROUNDING_SELF_PAIR` and the path of the OD_Cell.
15. IF an OD_Cell with `vehiclesPerHour` greater than 0 has an origin Zone with no Source_Edges or a destination Zone with no Sink_Edges under the Demand_Draft Traffic_Inputs, THEN THE Demand_Draft_Validator SHALL return an `ERROR` issue with code `ZONE_HAS_NO_SOURCE` or `ZONE_HAS_NO_SINK` and the `zoneId`.
16. IF the Time_Profile window length is not a positive multiple of 3600 seconds, `sliceSeconds` does not divide it, the `sliceShares` count differs from the Time_Slice count, a share is negative, or the shares do not sum to 1 within 0.0001, THEN THE Demand_Draft_Validator SHALL return an `ERROR` issue with code `VALIDATION_ERROR` and path `/timeProfile/timeWindow`, `/timeProfile` or `/timeProfile/sliceShares` as `synthetic-demand` Requirement 11 criteria 8 to 10 assign.
17. THE Editor_Module SHALL show each Demand_Draft_Validator issue with the message of its code and path from the Message_Catalog entries of this requirement.
18. THE OD_Table_Editor SHALL show, per Vehicle_Class present in the OD_Matrix, "Total for {className}: {vehiclesPerHour} vehicles per hour, {trips} trips in the window" (key `editor.od.classTotal`), where `vehiclesPerHour` is the sum of `vehiclesPerHour` and `trips` is the sum of Cell_Trip_Totals of the OD_Cells of that Vehicle_Class.
19. THE Editor_Module SHALL show the Synthetic_Demand_Banner "SYNTHETIC DEMAND" (key `editor.demand.syntheticLabel`) with "These volumes are assumptions, not observed traffic counts." (key `editor.demand.assumptionNote`) as text above the OD_Table_Editor, the Traffic_Input_Editor, the Desire_Line_Layer legend and the Demand_Switch_Control, in every role and while scrolling.
20. WHILE the Demand_Draft_Validator returns any `ERROR` issue, THE OD_Table_Editor SHALL render "Build demand" (key `editor.demand.build`) disabled with "Fix {count} errors before building demand." (key `editor.demand.fixErrors`).
21. WHEN the user selects "Build demand", THE Editor_Module SHALL send `POST /projects/{projectId}/demand-builds` through the Api_Client with the Demand_Draft `zoneSetRevisionId`, `trafficInputs`, `odMatrix`, `timeProfile` and `seed`, no `projectId`, `networkRevisionId`, `demandRevisionId`, `status` or `synthetic` field, and one `Idempotency-Key` per attempt, reused when the Api_Client retries that attempt.
22. WHEN the Demand_Input_Service returns HTTP 202 with a Demand_Build, THE Editor_Module SHALL read `GET /projects/{projectId}/demand-builds/{demandBuildId}` at most once every 2 s until `status` is `READY` or `FAILED`, and show the status as "Demand build queued", "Building demand", "Demand revision {demandRevisionId} ready" or "Demand build failed: {code}" (keys `editor.demand.buildStatus.PENDING`, `.BUILDING`, `.READY`, `.FAILED`).
23. WHEN the Demand_Build `status` changes, THE Editor_Module SHALL call `announce()` with the status text of criterion 22.
24. IF the Demand_Build reaches `status` `FAILED`, THEN THE Editor_Module SHALL show the `failure.code`, its message from the Message_Catalog entries of this requirement when one exists and the Error_Presenter copy otherwise, and the `correlationId`, keep the Demand_Draft, and report no demand revision.
25. IF the Demand_Input_Service returns HTTP 409 `ZONE_SET_NOT_READY`, HTTP 403 `FORBIDDEN`, HTTP 400 `VALIDATION_ERROR` or HTTP 503 `SERVICE_UNAVAILABLE`, THEN THE Editor_Module SHALL show the Error_Presenter copy and the `correlationId`, map each `fieldErrors` entry to an issue of criterion 17, and keep the Demand_Draft.
26. WHEN the Demand_Build reaches `status` `READY`, THE Editor_Module SHALL offer the new `demandRevisionId` in the Demand_Switch_Control of Requirement 24 and SHALL leave the loaded scenario version's `demandRevisionId` unchanged until the user confirms a demand switch.
27. THE Editor_Module SHALL send no scenario version request when the user edits the Demand_Draft or builds demand, and SHALL leave the Working_Patch_Set, the Edit_History and the unsaved-changes state of Requirement 11 unchanged.
28. WHERE the Authorizer denies `demand.edit` for the Session_Role, THE Editor_Module SHALL render the OD_Table_Editor as a read-only table with the same columns, totals and Synthetic_Demand_Banner, render none of the controls of criterion 1 in the DOM, and show the `editor.demand.readOnly` text.
29. THE OD_Table_Editor SHALL be a native HTML table with column headers, reachable cell by cell with Tab and Shift+Tab, with an accessible name on every input that includes the row's origin, destination and Vehicle_Class and the unit "vehicles per hour".
30. THE Client_Logger SHALL receive no OD_Cell value, Traffic_Input or Time_Profile from the Editor_Module, only the `demandBuildId`, `zoneSetRevisionId`, `demandRevisionId`, OD_Cell count, issue codes and durations, verified by the log-scan test of Requirement 13 criterion 4.
31. FOR ALL Demand_Drafts generated over generated Zone_Sets that are valid except for exactly one injected defect (an unknown Zone, a negative or fractional `vehiclesPerHour`, a `bus` OD_Cell, a duplicate OD_Cell, a Surrounding_Zone self-pair, a Zone with no Source_Edges or Sink_Edges, a Traffic_Input on a non-gateway edge, a window that is not a multiple of 3600 seconds, or `sliceShares` that do not sum to 1), THE Demand_Draft_Validator SHALL return an `ERROR` issue with the code and path `synthetic-demand` Requirement 11 or Requirement 12 criterion 3 assigns to that defect (property test, fast-check, default budget of 100 examples).
32. FOR ALL valid Demand_Drafts generated over generated Zone_Sets, THE Demand_Draft_Validator SHALL return no `ERROR` issue, and permuting the OD_Cells or Traffic_Inputs SHALL leave its result unchanged (property test, fast-check, default budget of 100 examples).
33. FOR ALL valid Demand_Drafts, the sum of the per-class `trips` totals of criterion 18 SHALL equal the sum of the Cell_Trip_Totals of all OD_Cells (invariant property test, fast-check, default budget of 100 examples).
34. FOR ALL Demand_Drafts and Working_Patch_Sets, editing the Demand_Draft and building demand against a stubbed Api_Client SHALL leave the Working_Patch_Set, the Edit_History and the loaded scenario version equal to their state before, and SHALL send no request to a scenario version route (invariant property test, fast-check, default budget of 100 examples).
35. THE Editor_Module test suite SHALL run the Demand_Draft_Validator on the shared cross-language demand validation fixtures (Assumption A-18) and fail when any expected code or path differs.
36. WHEN `pnpm test:e2e` runs, THE OD keyboard-only test SHALL add an OD_Cell, enter a volume, fix one validation issue and start a demand build without pointer events, and assert the Synthetic_Demand_Banner is visible throughout.
37. IF the Time_Profile `startSeconds` or `sliceSeconds` is not a multiple of 60, THEN THE Demand_Draft_Validator SHALL return an `ERROR` issue with code `VALIDATION_ERROR` and path `/timeProfile`, shown with the `editor.demand.error.wholeMinutes` message (`synthetic-demand` SD-2, design ED-13).

#### Message_Catalog entries

| Key | en-US | es-MX |
|---|---|---|
| `editor.od.title` | Trips between places | Viajes entre lugares |
| `editor.od.column.origin` | Origin zone | Zona de origen |
| `editor.od.column.destination` | Destination zone | Zona de destino |
| `editor.od.column.vehicleClass` | Vehicle class | Clase de vehículo |
| `editor.od.column.vehiclesPerHour` | Vehicles per hour | Vehículos por hora |
| `editor.od.addRow` | Add row | Agregar fila |
| `editor.od.removeRow` | Remove row | Quitar fila |
| `editor.vehicleClass.passenger` | Car | Automóvil |
| `editor.vehicleClass.taxi` | Taxi | Taxi |
| `editor.vehicleClass.motorcycle` | Motorcycle | Motocicleta |
| `editor.vehicleClass.delivery` | Delivery van | Camioneta de reparto |
| `editor.vehicleClass.truck` | Truck | Camión |
| `editor.vehicleClass.trailer` | Truck with trailer | Camión con remolque |
| `editor.vehicleClass.coach` | Coach | Autobús foráneo |
| `editor.vehicleClass.bicycle` | Bicycle | Bicicleta |
| `editor.od.timeProfile.start` | Window start (HH:MM) | Inicio de la ventana (HH:MM) |
| `editor.od.timeProfile.end` | Window end (HH:MM) | Fin de la ventana (HH:MM) |
| `editor.od.timeProfile.sliceMinutes` | Slice length (minutes) | Duración del intervalo (minutos) |
| `editor.od.timeProfile.share` | Share of trips in slice {n} ({start}–{end}) | Proporción de viajes en el intervalo {n} ({start}–{end}) |
| `editor.od.timeProfile.sum` | Shares total: {sum} | Total de proporciones: {sum} |
| `editor.od.timeProfile.default` | Default time profile: 07:00–08:00 in four 15-minute slices (20%, 30%, 30%, 20%). You can change it. | Perfil horario predeterminado: 07:00–08:00 en cuatro intervalos de 15 minutos (20 %, 30 %, 30 %, 20 %). Puedes cambiarlo. |
| `editor.od.seed` | Random seed | Semilla aleatoria |
| `editor.od.classTotal` | Total for {className}: {vehiclesPerHour} vehicles per hour, {trips} trips in the window | Total de {className}: {vehiclesPerHour} vehículos por hora, {trips} viajes en la ventana |
| `editor.demand.syntheticLabel` | SYNTHETIC DEMAND | DEMANDA SINTÉTICA |
| `editor.demand.assumptionNote` | These volumes are assumptions, not observed traffic counts. | Estos volúmenes son supuestos, no conteos de tránsito observados. |
| `editor.demand.build` | Build demand | Generar demanda |
| `editor.demand.fixErrors` | Fix {count} errors before building demand. | Corrige {count} errores antes de generar la demanda. |
| `editor.demand.buildStatus.PENDING` | Demand build queued | Generación de demanda en cola |
| `editor.demand.buildStatus.BUILDING` | Building demand | Generando demanda |
| `editor.demand.buildStatus.READY` | Traffic setup {demandRevisionId} ready | Configuración de tráfico {demandRevisionId} lista |
| `editor.demand.buildStatus.FAILED` | Demand build failed: {code} | Falló la generación de demanda: {code} |
| `editor.demand.error.OD_UNKNOWN_ZONE` | Row {row}: the zone does not exist in this zone set. | Fila {row}: la zona no existe en este conjunto de zonas. |
| `editor.demand.error.vehiclesPerHour` | Row {row}: vehicles per hour must be a whole number of 0 or more. | Fila {row}: los vehículos por hora deben ser un número entero de 0 o más. |
| `editor.demand.error.vehicleClass` | Row {row}: choose a vehicle class from the list. | Fila {row}: elige una clase de vehículo de la lista. |
| `editor.demand.error.duplicateCell` | Row {row}: another row has the same origin, destination and vehicle class. | Fila {row}: otra fila tiene el mismo origen, destino y clase de vehículo. |
| `editor.demand.error.OD_BUS_NOT_ALLOWED` | Row {row}: buses come from scenario transit lines, not from the OD table. | Fila {row}: los autobuses provienen de las líneas de transporte del escenario, no de la tabla OD. |
| `editor.demand.error.OD_SURROUNDING_SELF_PAIR` | Row {row}: a surrounding zone cannot be both origin and destination. | Fila {row}: una zona circundante no puede ser origen y destino a la vez. |
| `editor.demand.error.ZONE_HAS_NO_SOURCE` | {zoneName} has no road segment where traffic enters. | {zoneName} no tiene un segmento vial por donde entre el tránsito. |
| `editor.demand.error.ZONE_HAS_NO_SINK` | {zoneName} has no road segment where traffic leaves. | {zoneName} no tiene un segmento vial por donde salga el tránsito. |
| `editor.demand.error.timeWindow` | The window must last a whole number of hours. | La ventana debe durar un número entero de horas. |
| `editor.demand.error.timeSlices` | The slice length must divide the window evenly, with one share per slice. | La duración del intervalo debe dividir la ventana en partes iguales, con una proporción por intervalo. |
| `editor.demand.error.sliceShares` | Shares must be 0 or more and add up to 1. | Las proporciones deben ser 0 o más y sumar 1. |
| `editor.demand.error.wholeMinutes` | Window start and slice length must be whole minutes. | El inicio de la ventana y la duración del intervalo deben ser minutos enteros. |
| `editor.demand.error.DEMAND_TRIP_CAP_EXCEEDED` | The OD table creates too many trips. Lower some volumes. | La tabla OD genera demasiados viajes. Reduce algunos volúmenes. |
| `editor.demand.error.DEMAND_UNROUTABLE_THRESHOLD` | Too many trips have no possible route. Check gateways and truck volumes. | Demasiados viajes no tienen una ruta posible. Revisa los accesos y los volúmenes de camiones. |

### Requirement 23: Desire lines (REQ-2D-EDITOR-23, P0)

**User Story:** As any project member, I want to see the assumed trips between zones as arrows whose width shows the volume, with a table I can sort, so that I can check the OD table at a glance without relying on color (D-14).

#### Acceptance Criteria

1. WHEN the Demand_Draft or the Vehicle_Class filter changes, THE Desire_Line_Layer SHALL draw one Desire_Line per ordered pair of different Zones whose volume in the selected Vehicle_Classes is greater than 0, from the origin Zone centroid to the destination Zone centroid.
2. THE Desire_Line_Layer SHALL set each Desire_Line width to `desireLineWidth(volume, maxVolume)` pixels, where `maxVolume` is the largest Desire_Line volume in the current filter.
3. THE Desire_Line_Layer SHALL draw an arrowhead at the destination end of each Desire_Line and offset the two Desire_Lines of opposite directions between the same pair of Zones, so that direction is readable without color.
4. THE Desire_Line_Layer SHALL draw Through_Traffic Desire_Lines dashed and every other Desire_Line solid.
5. THE Desire_Line_Layer SHALL show a legend with "Line width shows vehicles per hour. Arrowheads point to the destination. Dashed lines are through traffic." (key `editor.desireLines.legend`) and "Assumed volumes from the OD table, not simulated or observed." (key `editor.desireLines.notSimulated`), next to the Synthetic_Demand_Banner.
6. THE Editor_Module SHALL provide a "Vehicle classes shown" filter (key `editor.desireLines.filter`) as a group of labeled checkboxes, one per Vehicle_Class present in the OD_Matrix, all checked by default.
7. THE Desire_Line_Table SHALL list one row per Desire_Line with the columns "Origin zone", "Destination zone", "Vehicles per hour" and "Through traffic" (key `editor.desireLines.throughTraffic`, values "Yes" and "No", keys `editor.common.yes`, `editor.common.no`), for the same filter as the Desire_Line_Layer.
8. WHEN the user activates a Desire_Line_Table column header with Enter or Space, THE Desire_Line_Table SHALL sort the rows by that column, toggle between ascending and descending on each activation, and set `aria-sort` on the header.
9. THE Desire_Line_Table SHALL list OD_Cells whose origin and destination are the same Zone in a separate row group labeled "Trips within one zone (not drawn on the map)" (key `editor.desireLines.sameZone`).
10. WHEN the user selects a Desire_Line_Table row with Enter, THE Desire_Line_Layer SHALL highlight that Desire_Line and THE Editor_Module SHALL call `announce()` with the origin, destination and volume.
11. THE Desire_Line_Layer and the Desire_Line_Table SHALL be read-only and shown for every Role.
12. FOR ALL integers `maxVolume` from 1 to 1,000,000 and `volume1` and `volume2` with 0 < `volume1` ≤ `volume2` ≤ `maxVolume`, THE Desire_Line_Scaler SHALL return widths with `desireLineWidth(volume1, maxVolume)` ≤ `desireLineWidth(volume2, maxVolume)` (monotonicity property test, fast-check, default budget of 100 examples).
13. FOR ALL integers `maxVolume` from 1 to 1,000,000, THE Desire_Line_Scaler SHALL return `null` for `volume` 0, so that zero volume draws no line, and SHALL return `MAX_DESIRE_LINE_WIDTH_PX` for `volume` equal to `maxVolume` (property test, fast-check, default budget of 100 examples).
14. FOR ALL integers `maxVolume` from 1 to 1,000,000 and `volume` from 1 to `maxVolume`, THE Desire_Line_Scaler SHALL return a width from `MIN_DESIRE_LINE_WIDTH_PX` to `MAX_DESIRE_LINE_WIDTH_PX` inclusive (invariant property test, fast-check, default budget of 100 examples).
15. FOR ALL Demand_Drafts and Vehicle_Class filters, the sum of Desire_Line volumes plus the same-zone row volumes SHALL equal the sum of `vehiclesPerHour` of the OD_Cells in the selected Vehicle_Classes, and the Desire_Line_Table SHALL hold exactly one row per drawn Desire_Line (invariant property test, fast-check, default budget of 100 examples).

#### Message_Catalog entries

| Key | en-US | es-MX |
|---|---|---|
| `editor.desireLines.title` | Desire lines | Líneas de deseo |
| `editor.desireLines.legend` | Line width shows vehicles per hour. Arrowheads point to the destination. Dashed lines are through traffic. | El grosor de la línea indica vehículos por hora. Las puntas de flecha señalan el destino. Las líneas discontinuas son tránsito de paso. |
| `editor.desireLines.notSimulated` | Assumed volumes from the trips between places, not simulated or observed. | Volúmenes supuestos de los viajes entre lugares, no simulados ni observados. |
| `editor.desireLines.filter` | Vehicle classes shown | Clases de vehículo mostradas |
| `editor.desireLines.throughTraffic` | Through traffic | Tránsito de paso |
| `editor.desireLines.sameZone` | Trips within one zone (not drawn on the map) | Viajes dentro de una misma zona (no se dibujan en el mapa) |
| `editor.common.yes` | Yes | Sí |
| `editor.common.no` | No | No |

### Requirement 24: Explicit demand switch (REQ-2D-EDITOR-24, P0)

**User Story:** As an Admin or Scenario Admin, I want to choose a different demand revision for a scenario only through an explicit, confirmed action that warns me about comparability, so that a demand change never slips into a street-change comparison (D-14, `geospatial-persistence` A-27).

#### Acceptance Criteria

1. THE Control_Permission_Map SHALL map "Change demand revision" and the confirmation dialog "Switch demand" control to `demand.edit`.
2. THE Editor_Module SHALL show the loaded scenario version's demand as "Current demand: {demandRevisionId} (synthetic)" (key `editor.demandSwitch.current`) for every Role.
3. WHERE the Authorizer allows `demand.edit` for the Session_Role, THE Demand_Switch_Control SHALL render "Change demand revision" (key `editor.demandSwitch.open`), which lists the `READY` demand revisions of the Active_Zone_Set from `GET /projects/{projectId}/demand-revisions?zoneSetRevisionId={zoneSetRevisionId}`, excluding the current `demandRevisionId`.
4. WHERE the Authorizer denies `demand.edit` for the Session_Role, THE Editor_Module SHALL render no Demand_Switch_Control in the DOM.
5. THE Demand_Switch_Control SHALL show "Runs with different demand revisions are not comparable as street-change results." (key `editor.demandSwitch.warning`) as text with a warning icon beside the revision list and in the confirmation dialog.
6. WHEN the user selects a demand revision and "Change demand revision", THE Demand_Switch_Control SHALL show a confirmation dialog with "Create a new version that uses demand revision {demandRevisionId}? Your planned street changes stay the same." (key `editor.demandSwitch.confirm`), the warning of criterion 5, "Cancel" (key `editor.common.cancel`) focused by default and "Switch demand" (key `editor.demandSwitch.submit`) as the only control that sends the request.
7. WHILE the Working_Patch_Set has unsaved operations, THE Demand_Switch_Control SHALL render "Change demand revision" disabled with "Save your street changes before changing demand." (key `editor.demandSwitch.unsaved`).
8. WHEN the user confirms with "Switch demand", THE Demand_Switch_Control SHALL send `POST /projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}/demand-switch` through the Api_Client with `versionId` set to the loaded version, a body `{ "expectedHeadVersionId", "demandRevisionId" }` with `expectedHeadVersionId` set to the scenario head read at load time, and one `Idempotency-Key` per attempt, reused when the Api_Client retries that attempt.
9. WHEN the Demand_Input_Service returns the created scenario version, THE Editor_Module SHALL load the new version and call `announce("Switched to demand revision {demandRevisionId} in version {versionId}.")` (key `editor.demandSwitch.done`).
10. IF the demand switch returns HTTP 400 with `fieldErrors` code `DEMAND_REVISION_UNCHANGED`, THEN THE Demand_Switch_Control SHALL show "This version already uses that demand revision." (key `editor.demandSwitch.error.DEMAND_REVISION_UNCHANGED`) with the `correlationId`.
11. IF the demand switch returns HTTP 409 `VERSION_CONFLICT`, THEN THE Demand_Switch_Control SHALL show the Error_Presenter copy and the `correlationId` and offer "Reload latest version" as in Requirement 11 criterion 3.
12. IF the demand switch returns HTTP 403 `FORBIDDEN`, any other HTTP 400 `VALIDATION_ERROR`, or any other Error_Envelope, THEN THE Demand_Switch_Control SHALL show the Error_Presenter copy and the `correlationId` and report no new version.
13. IF a "Save as new version" request returns HTTP 400 with `fieldErrors` code `DEMAND_SWITCH_REQUIRED`, THEN THE Editor_Module SHALL keep the Working_Patch_Set and show "Demand can change only through Change demand revision." (key `editor.demandSwitch.error.DEMAND_SWITCH_REQUIRED`) with the `correlationId`.
14. THE Save_Controller SHALL send the loaded version's `demandRevisionId` in every "Save as new version" and "Save as branch" request, so that only the Demand_Switch_Control changes a scenario version's demand revision.
15. THE Demand_Switch_Control SHALL trap focus inside the open confirmation dialog and return focus to "Change demand revision" when the dialog closes.
16. THE Editor_Module test suite SHALL include one component test per Role that asserts the presence or absence of the Demand_Switch_Control and the presence of the `editor.demandSwitch.current` text, and one test that asserts the request body of criterion 8 and that the warning of criterion 5 is shown before the request is sent.

#### Message_Catalog entries

| Key | en-US | es-MX |
|---|---|---|
| `editor.demandSwitch.current` | Current demand: {demandRevisionId} (synthetic) | Demanda actual: {demandRevisionId} (sintética) |
| `editor.demandSwitch.open` | Change traffic setup | Cambiar configuración de tráfico |
| `editor.demandSwitch.warning` | Runs with different traffic setups are not comparable as street-change results. | Las corridas con configuraciones de tráfico distintas no son comparables como resultados de cambios viales. |
| `editor.demandSwitch.confirm` | Create a new version that uses traffic setup {demandRevisionId}? Your planned street changes stay the same. | ¿Crear una versión nueva que use la configuración de tráfico {demandRevisionId}? Tus cambios viales planeados se mantienen iguales. |
| `editor.common.cancel` | Cancel | Cancelar |
| `editor.demandSwitch.submit` | Switch demand | Cambiar demanda |
| `editor.demandSwitch.unsaved` | Save your street changes before changing demand. | Guarda tus cambios viales antes de cambiar la demanda. |
| `editor.demandSwitch.done` | Switched to traffic setup {demandRevisionId} in version {versionId}. | Se cambió a la configuración de tráfico {demandRevisionId} en la versión {versionId}. |
| `editor.demandSwitch.error.DEMAND_REVISION_UNCHANGED` | This version already uses that demand revision. | Esta versión ya usa esa revisión de demanda. |
| `editor.demandSwitch.error.DEMAND_SWITCH_REQUIRED` | Demand can change only through Change traffic setup. | La demanda solo puede cambiar con Cambiar configuración de tráfico. |
### Requirement 25: Area mode and scenario creation (REQ-2D-EDITOR-25, P0)

**User Story:** As an Admin or Scenario Admin, I want to open a study area that has no scenario yet, prepare its zones and synthetic demand, and create a scenario on it with a name and a ready demand revision, so that a new study area gets its first scenario version through the UI (G2, design ED-9).

#### Acceptance Criteria

1. WHEN the route names an `areaId` and no `scenarioId`, THE Editor_Module SHALL open an Editor_Session in Area_Mode, read the study area through `GET /projects/{projectId}/areas/{areaId}`, and load the network artifacts of the study area `networkRevisionId` as Requirement 1 criteria 2, 3, 4, 8 and 9 load those of a version's `baseNetworkRevisionId`.
2. IF the study area `status` is not `READY` in Area_Mode, THEN THE Editor_Module SHALL show the study area status text of Requirement 18 criterion 17, render no Network_Overlay and render no "Create scenario" control.
3. WHILE the Editor_Session is in Area_Mode, THE Editor_Module SHALL show the text banner "No scenario yet. Create a scenario to plan street changes." (key `editor.areaMode.banner`) above the Inspector_Panel.
4. WHILE the Editor_Session is in Area_Mode, THE Editor_Module SHALL render the Network_Overlay, the Zone_Layer, the Zone_List, the Desire_Line_Layer and the Desire_Line_Table for every Role, and the Zone_Drawing_Tool, the Traffic_Input_Editor and the OD_Table_Editor under their own Permissions, as outside Area_Mode.
5. WHILE the Editor_Session is in Area_Mode, THE Editor_Module SHALL render no direction, signal or transit editing control, no Save_Controller control, no Proposal_Review_Panel and no Demand_Switch_Control, and SHALL publish a Run_Gate whose `visible` value is `false`.
6. WHEN an Editor_Session opens in Area_Mode, THE Editor_Module SHALL set the Active_Zone_Set to the newest `READY` Zone_Set_Pointer of the study area and initialize the Demand_Draft with no Traffic_Inputs, no OD_Cells, the Default_Time_Profile and `seed` 0.
7. THE Control_Permission_Map SHALL map "Create scenario" (key `editor.createScenario.open`) and the Create_Scenario_Dialog "Create" control (key `editor.createScenario.submit`) to `scenarioVersion.save`.
8. WHERE the Authorizer denies `scenarioVersion.save` for the Session_Role, THE Editor_Module SHALL render no "Create scenario" control and no Create_Scenario_Dialog in the DOM.
9. WHEN the user selects "Create scenario", THE Editor_Module SHALL open the Create_Scenario_Dialog with a text input labeled "Scenario name" (key `editor.createScenario.name`), a radio group labeled "Demand revision" (key `editor.createScenario.demandRevision`) that lists the `READY` demand revisions of the Active_Zone_Set from `GET /projects/{projectId}/demand-revisions?zoneSetRevisionId={zoneSetRevisionId}`, each labeled "{demandRevisionId} (synthetic)" (key `editor.createScenario.demandOption`), the Synthetic_Demand_Banner, "Cancel" (key `editor.common.cancel`) and "Create".
10. IF the Active_Zone_Set has no `READY` demand revision or the study area has no `READY` zone set revision, THEN THE Create_Scenario_Dialog SHALL show "Build demand for this study area before creating a scenario." (key `editor.createScenario.noDemand`) and render "Create" disabled.
11. WHILE the trimmed scenario name is empty, no demand revision is selected, or a creation request is in flight, THE Create_Scenario_Dialog SHALL render "Create" disabled with the reason as text beside it, using "Enter a scenario name." (key `editor.createScenario.nameRequired`) for an empty name and "Choose a demand revision." (key `editor.createScenario.demandRequired`) for no selection.
12. WHEN the user selects an enabled "Create", THE Create_Scenario_Dialog SHALL send `POST /projects/{projectId}/scenarios` through the Api_Client with a body of exactly `name` (trimmed), `areaId` and `demandRevisionId`, and one `Idempotency-Key` per attempt, reused when the Api_Client retries that attempt and when the user selects "Retry" for that attempt (design ED-10).
13. WHEN the Version_Service returns the created scenario, THE Editor_Module SHALL close the Create_Scenario_Dialog, leave Area_Mode, load the scenario version `v000001` of the returned `scenarioId` under Requirement 1, and call `announce()` with "Created scenario {name}. Version v000001 is open." (key `editor.createScenario.done`).
14. IF the Version_Service returns HTTP 400 `VALIDATION_ERROR`, THEN THE Create_Scenario_Dialog SHALL show one message per `fieldErrors` entry beside the input its path names, with the `correlationId`, and keep the entered name and selection.
15. IF the Version_Service returns HTTP 403 `FORBIDDEN`, HTTP 404 `NOT_FOUND`, HTTP 409 or any other Error_Envelope, THEN THE Create_Scenario_Dialog SHALL show the Error_Presenter copy and the `correlationId`, keep the entered name and selection, report no created scenario, and offer "Retry" only when `retryable` is `true`.
16. WHEN the Create_Scenario_Dialog opens, THE Create_Scenario_Dialog SHALL move focus to the "Scenario name" input, trap focus inside the dialog, reach every input and control with Tab and Shift+Tab, move between demand revisions with the arrow keys, close as "Cancel" on Escape, and return focus to "Create scenario" when the dialog closes.
17. THE Create_Scenario_Dialog SHALL associate each disabled reason and each field error with its input or with "Create" through `aria-describedby`, and THE Editor_Module SHALL call `announce()` with each field error and Error_Presenter message when it appears.
18. THE Client_Logger SHALL receive no scenario name from the Editor_Module, only the `areaId`, `demandRevisionId`, `scenarioId`, error codes and durations, verified by the log-scan test of Requirement 13 criterion 4.
19. FOR ALL generated scenario names, demand revision lists and selections, the pure function that decides the "Create" state SHALL return enabled exactly when the trimmed name is not empty, a demand revision is selected, the selection is a listed `READY` demand revision and no request is in flight (property test, fast-check, default budget of 100 examples).
20. THE Editor_Module test suite SHALL include one component test per Role that asserts the presence or absence of "Create scenario" in Area_Mode, and one test that asserts the request body of criterion 12 and that a stubbed 403 `FORBIDDEN` response shows the Error_Presenter copy and loads no scenario version.
21. WHEN `pnpm test:e2e` runs, THE Area_Mode keyboard-only test SHALL open a `READY` study area in Area_Mode, open the Create_Scenario_Dialog, enter a name, choose a demand revision and create the scenario without pointer events, and assert that version `v000001` opens with focus inside the Editor_Module.

#### Message_Catalog entries

| Key | en-US | es-MX |
|---|---|---|
| `editor.areaMode.banner` | No scenario yet. Create a scenario to plan street changes. | Aún no hay escenario. Crea un escenario para planear cambios viales. |
| `editor.createScenario.open` | Create scenario | Crear escenario |
| `editor.createScenario.name` | Scenario name | Nombre del escenario |
| `editor.createScenario.demandRevision` | Traffic setup | Configuración de tráfico |
| `editor.createScenario.demandOption` | {demandRevisionId} (synthetic) | {demandRevisionId} (sintética) |
| `editor.createScenario.noDemand` | Build demand for this study area before creating a scenario. | Genera la demanda de esta área de estudio antes de crear un escenario. |
| `editor.createScenario.nameRequired` | Enter a scenario name. | Escribe un nombre para el escenario. |
| `editor.createScenario.demandRequired` | Choose a traffic setup. | Elige una configuración de tráfico. |
| `editor.createScenario.submit` | Create | Crear |
| `editor.createScenario.done` | Created scenario {name}. Version v000001 is open. | Se creó el escenario {name}. La versión v000001 está abierta. |

### Requirement 26: The network as SUMO understands it (REQ-2D-EDITOR-26, P0)
**User Story:** As a planner, I want the 2D map to show the network exactly as SUMO reads it, with every lane at its real width, the shape of each intersection and its turn movements, so that what I edit is what the simulation runs.
#### Acceptance Criteria
1. WHEN the Editor_Session loads the network artifacts of a network revision, THE Editor_Module SHALL also request the artifact role `networkGeometry` through `GET /projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/artifacts/networkGeometry`, fetch the presigned URL with no credentials, reject a body larger than `MAX_NETWORK_GEOMETRY_BYTES` before `JSON.parse`, and parse it with `parseContract('NetworkGeometry', …)`; a document that fails the size check or the contract SHALL show the "The network data is invalid." state of Requirement 13 criterion 3, and a document whose `networkRevisionId` differs from the revision SHALL show the mismatch state of Requirement 1 criterion 3.
2. IF the revision has no `networkGeometry` artifact (the presign or the object answers `NOT_FOUND`), THEN THE Editor_Module SHALL finish the load, draw the one-line-per-edge view from `roads.geojson`, and show the visible text "Simplified view: this network revision does not include the SUMO geometry" (key `editor.network.simplifiedNote`). Any other failure of the geometry read SHALL fail the load as for the other artifacts.
3. WHILE the map zoom is at or above 16, THE Network_Overlay SHALL draw each lane as its own line whose width in pixels equals its `widthMeters` at the map latitude (`line-width` as an `interpolate` with `['exponential', 2]` over `zoom`), the junction polygons filled, the internal connection lanes in the lane style so that an intersection reads as continuous, lane separators and direction arrows along the lanes from zoom 17, traffic-light controlled connections as a dashed line, and bus-only lanes in their own color with the text "Bus" along the lane. Below zoom 16 it SHALL draw one line per edge with a width proportional to the lane count.
4. THE Network_Overlay SHALL hide lanes that are closed (empty `allow`) or have no motor vehicle class by default, offer a labeled switch to show them (key `editor.network.showAuxLanes`), and show for the lane under the pointer a tooltip with its index, width, speed in km/h and allowed classes.
5. WHEN a road segment is selected, THE Network_Overlay SHALL highlight all lanes of the edge and of its twin; WHEN an intersection is selected, it SHALL highlight its polygon and its turn movements.
6. WHEN a road segment is selected, THE Inspector_Panel SHALL show the number of lanes and, for each lane, its index, width, speed and allowed classes; WHEN an intersection is selected, it SHALL show its control type, whether it has a signal, and the number of turn movements with each movement's direction, lanes and whether a traffic light controls it. Without the geometry it SHALL show the lane count from `roads.geojson` and say that lane details are not available.
7. THE Feature_List and the Inspector_Panel SHALL expose the same lane and intersection information as text, so that the map is supplementary: each road segment option names its number of lanes and each intersection option its control type and number of turn movements. The tooltip SHALL be hidden from assistive technology because the same text is in the Inspector_Panel.
8. THE Editor_Module SHALL log the Zod parse time of `network-geometry.json` as `editor.perf.parse.networkGeometry` with `durationMs` only, and `PERFORMANCE.md` SHALL record parse time and first-render time on a real sample as test-environment measurements, with no target treated as met.
9. THE Editor_Module test suite SHALL include a parse and fallback test, a test that the lane, connection and junction-shape sources built from a sample have the counts of the document, a property test (fast-check, default budget of 100 examples) that for every latitude, zoom and lane width the width expression spans the lane meters on the ground, selection and Inspector content tests, and an axe-core run over the lane and intersection details.
#### Message_Catalog entries
| Key | en-US | es-MX |
|---|---|---|
| `editor.network.heading` | Network view | Vista de la red |
| `editor.network.simplifiedNote` | Simplified view: this network revision does not include the SUMO geometry | Vista simplificada: esta revisión de red no incluye la geometría de SUMO |
| `editor.network.showAuxLanes` | Show closed lanes and lanes that are not for motor vehicles | Mostrar carriles cerrados y carriles que no son para vehículos motorizados |
| `editor.network.legend` | Arrows show the driving direction. Lanes labeled Bus are for buses only. Dashed lines inside an intersection are turns controlled by a traffic light. | Las flechas muestran el sentido de circulación. Los carriles con la etiqueta Autobús son exclusivos para autobuses. Las líneas punteadas dentro de una intersección son giros controlados por semáforo. |
| `editor.network.summary` | {junctions} intersections and {edges} road segments in this area | {junctions} intersecciones y {edges} segmentos viales en esta área |
| `editor.map.busLane` | Bus | Autobús |
| `editor.lane.description` | Lane {index}: {width} m wide, {speed} km/h, allows {allow} | Carril {index}: {width} m de ancho, {speed} km/h, permite {allow} |
| `editor.lane.closed` | no vehicles (closed) | ningún vehículo (cerrado) |
| `editor.inspector.lanes` | Lanes | Carriles |
| `editor.inspector.junctionType` | Control type | Tipo de control |
| `editor.inspector.connections` | Turn movements | Movimientos de giro |
| `editor.featureList.lanes` | Lanes: {count} | Carriles: {count} |

### Requirement 27: Default synthetic demand in Area_Mode (REQ-2D-EDITOR-27, P0)

**User Story:** As a planner opening a new study area, I want to see the default synthetic demand with its assumptions and create my first scenario on it without building demand first, and I want an Admin to be able to replace it with custom zones and volumes (D-15).

#### Acceptance Criteria

1. WHILE the Editor_Session is in Area_Mode and the study area is `READY`, THE Editor_Module SHALL render the Default_Demand_Panel for every Role, headed "Default synthetic demand" (key `editor.defaultDemand.heading`, es-MX "Demanda sintética por defecto"), with the Synthetic_Demand_Banner, as a labeled region reached by Tab.
2. THE Default_Demand_Panel SHALL read `defaultDemand` from `GET /projects/{projectId}/areas/{areaId}` and show a text status: "Building the default synthetic demand…" for `PENDING` and `BUILDING` (key `editor.defaultDemand.building`), the Error_Presenter copy for the `failure.code` with the `correlationId` for `FAILED` (key `editor.defaultDemand.failed`), "No default synthetic demand was built for this study area." when `defaultDemand` is absent (key `editor.defaultDemand.absent`), and the READY content of criterion 4 for `READY`.
3. WHILE `defaultDemand.status` is `PENDING` or `BUILDING`, THE Default_Demand_Panel SHALL re-read the study area every 3 seconds for at most 10 minutes, call `announce()` once when the status changes, and then show "Still building. Reload to check again." (key `editor.defaultDemand.stillBuilding`) without further reads.
4. WHEN `defaultDemand.status` is `READY`, THE Default_Demand_Panel SHALL show, from the Demand_Manifest of `defaultDemand.demandRevisionId` read through `GET /projects/{projectId}/demand-revisions/{demandRevisionId}` and its `odInputs` artifact: the `assumptionsVersion`, the time window and `seed`, the Vehicle_Class split, the rate per lane by road class, the through-traffic and intrazonal shares, the number of Gateway_Edges and the number excluded, and the OD volumes in the Desire_Line_Table, each volume labeled "vehicles per hour (assumed)" (key `editor.defaultDemand.volumeUnit`), so that every number answers where it came from.
5. IF the demand revision of criterion 4 has no `origin` `DEFAULT` or its manifest fails the `DemandRevisionManifest` Contract, THEN THE Default_Demand_Panel SHALL show "The default demand data is invalid." (key `editor.defaultDemand.invalid`) and offer no Create_Scenario_Dialog preselection.
6. WHERE the Authorizer allows `demand.edit` for the Session_Role, THE Default_Demand_Panel SHALL render "Retry" (key `editor.defaultDemand.retry`) inside the Area_Preparation_Card of Requirement 29 when `defaultDemand.status` is `FAILED` with `retryable` `true` or when `defaultDemand` is absent, which sends `POST /projects/{projectId}/areas/{areaId}/default-demand` through the Api_Client with one `Idempotency-Key` per attempt, reused when the Api_Client retries that attempt.
7. WHERE the Authorizer denies `demand.edit` for the Session_Role, THE Editor_Module SHALL render no "Retry default demand" and no "Replace default demand" control in the DOM, and THE Control_Permission_Map SHALL map both to `demand.edit`.
8. WHEN the Create_Scenario_Dialog opens in Area_Mode and the Active_Zone_Set has a listed `READY` demand revision with `origin` `DEFAULT`, THE Create_Scenario_Dialog SHALL select that demand revision before the user acts, so that "Create" is enabled as soon as a scenario name is entered, and SHALL leave the selection unchanged when no such revision is listed.
9. THE Create_Scenario_Dialog SHALL label a demand revision with `origin` `DEFAULT` "{demandRevisionId} (synthetic, default)" (key `editor.createScenario.demandOptionDefault`) and a demand revision with `origin` `USER` with the label of Requirement 25 criterion 9, and SHALL keep every listed `READY` revision selectable, so that the user can choose another demand.
10. WHERE the Authorizer allows `demand.edit` for the Session_Role, THE Default_Demand_Panel SHALL render "Replace default demand" (key `editor.defaultDemand.replace`) when `defaultDemand.status` is `READY`, which initializes the Demand_Draft of the Active_Zone_Set from the traffic inputs, OD_Cells, Time_Profile and `seed` of the default `odInputs` and opens the OD_Table_Editor, so that the user edits the default as a starting point.
11. WHEN the user saves the Demand_Draft started under criterion 10, THE Editor_Module SHALL send `POST /projects/{projectId}/demand-builds` under Requirement 22 criterion 21 and, when the build is `READY`, list the new revision with `origin` `USER`, SHALL keep the default revision listed and unchanged, and SHALL NOT offer to edit or delete a revision with `origin` `DEFAULT`.
12. WHERE the Authorizer allows `zones.manage` for the Session_Role, THE Zone_Drawing_Tool SHALL start from the default zone set as `parentZoneSetRevisionId` when the Active_Zone_Set has `origin` `DEFAULT`, so that a custom zone set is a new revision whose parent is the default one, under Requirement 26 criterion 23 of `geospatial-persistence`.
13. WHEN a scenario is created from a demand revision with `origin` `DEFAULT`, THE Editor_Module SHALL show "Current demand: {demandRevisionId} (synthetic, default)" (key `editor.demandSwitch.currentDefault`) in place of the line of Requirement 24 criterion 2, and the Demand_Switch_Control SHALL keep its behavior under Requirement 24.
14. THE Editor_Module SHALL render no text that presents the default demand as observed, measured or typical traffic, and the Message_Catalog entries of this requirement SHALL contain the words "synthetic" (en-US) and "sintética" (es-MX) wherever they name the default demand, verified by a Message_Catalog test that scans these keys.
15. THE Client_Logger SHALL receive only the `areaId`, `demandRevisionId`, `defaultDemand.status`, error codes and durations from the Default_Demand_Panel.
16. FOR ALL generated lists of demand revisions (any `origin`, any `status`) and Active_Zone_Sets, the pure function `preselectDemandRevision` SHALL return the `demandRevisionId` of the `origin` `DEFAULT` revision that is `READY` and listed when one exists (the one with the lowest `demandRevisionId` when several do), and `null` otherwise, and SHALL never return a revision that is not listed or not `READY` (property test, fast-check, default budget of 100 examples).
17. THE Editor_Module test suite SHALL include one component test per Role that asserts the presence or absence of "Retry" and "Replace default demand", one component test per `defaultDemand.status` value and for the absent case that asserts the text of criterion 2, and one test that asserts the Synthetic_Demand_Banner and the assumptions of criterion 4 render for `READY`.
18. WHEN `pnpm test:e2e` runs, THE default-demand keyboard-only test SHALL open a `READY` study area whose default demand is `READY`, open the Create_Scenario_Dialog, enter a name and create the scenario without choosing a demand revision and without pointer events, and assert that version `v000001` opens with the default demand revision (an `integration-owner` request, G-09).

#### Message_Catalog entries

| Key | en-US | es-MX |
|---|---|---|
| `editor.defaultDemand.heading` | Default synthetic demand | Demanda sintética por defecto |
| `editor.defaultDemand.building` | Building the default synthetic demand… | Generando la demanda sintética por defecto… |
| `editor.defaultDemand.failed` | The default synthetic demand could not be built. | No se pudo generar la demanda sintética por defecto. |
| `editor.defaultDemand.absent` | No default synthetic demand was built for this study area. | No se generó demanda sintética por defecto para esta área de estudio. |
| `editor.defaultDemand.stillBuilding` | Still building. Reload to check again. | Sigue en proceso. Recarga para volver a revisar. |
| `editor.defaultDemand.invalid` | The default demand data is invalid. | Los datos de la demanda por defecto no son válidos. |
| `editor.defaultDemand.volumeUnit` | vehicles per hour (assumed) | vehículos por hora (supuestos) |
| `editor.defaultDemand.retry` | Retry | Reintentar |
| `editor.defaultDemand.replace` | Replace default demand | Reemplazar demanda por defecto |
| `editor.createScenario.demandOptionDefault` | {demandRevisionId} (synthetic, default) | {demandRevisionId} (sintética, por defecto) |
| `editor.demandSwitch.currentDefault` | Current demand: {demandRevisionId} (synthetic, default) | Demanda actual: {demandRevisionId} (sintética, por defecto) |

### Requirement 29: Area preparation, zones as advanced, and a flowing inspector (REQ-2D-EDITOR-29, P0)
**User Story:** As a planner, I want one card that tells me what is ready and what to do next, with the default synthetic demand used unless I choose otherwise, and an inspector whose cards never overlap.
#### Acceptance Criteria
1. WHILE the Editor_Session is in Area_Mode of a `READY` study area, THE Editor_Module SHALL render one "Area preparation" card (key `editor.prep.heading`) with a three-step checklist: road network ready, default synthetic demand (Generating…, Ready with a summary of zones, trips per hour (assumed) and the assumptions version, and "View assumptions"), and base scenario. The Synthetic_Demand_Banner stays in the card. The card replaces the former Area_Mode banner, the Default_Demand_Panel heading and the "Create scenario" button.
2. WHERE the Authorizer allows `scenarioVersion.save` and the default demand is `READY`, THE card SHALL render "Create base scenario", which creates the scenario named "Escenario base" or "Base scenario" with the default demand revision preselected in one click and without the dialog; "Options" opens the Create_Scenario_Dialog with the same name prefilled. WHEN the one-click request cannot start or fails, THE Editor_Module SHALL open the dialog with the reason.
3. WHEN the default demand is `FAILED`, THE card SHALL show a plain message, the `correlationId` reference and, with `demand.edit` and `retryable` `true`, "Retry" (`POST /projects/{projectId}/areas/{areaId}/default-demand`, endpoint `areas.defaultDemand`); THE card SHALL NOT offer the zone editor as the next step.
4. THE Editor_Module SHALL render the zone list, the Zone_Drawing_Tool, the traffic inputs and OD editors, the vertex lists and "Replace default demand" inside one collapsed section "Advanced: custom zones and demand" (key `editor.advanced.heading`) that states when to use it and lists the steps: draw a zone on the map, name it, save. The section opens by itself while a zone is drawn or a draft is unsaved.
5. THE Inspector, THE side column and every card in it SHALL flow without overlap at widths from 1024 px to 1440 px: cards do not shrink below their content, identifiers wrap, and the turn movements of a junction are collapsed behind "View {count} movements".
6. THE Editor_Module test suite SHALL include a browser test asserting that no two inspector-column cards have intersecting bounding boxes.
#### Message_Catalog entries
| Key | en-US | es-MX |
|---|---|---|
| `editor.prep.heading` | Area preparation | Preparación del área |
| `editor.prep.step.network` | Road network | Red vial |
| `editor.prep.step.demand` | Default synthetic demand | Demanda sintética por defecto |
| `editor.prep.step.scenario` | Base scenario | Escenario base |
| `editor.prep.demand.building` | Generating… | Generando… |
| `editor.prep.assumptions.view` | View assumptions | Ver supuestos |
| `editor.prep.scenario.create` | Create base scenario | Crear escenario base |
| `editor.prep.scenario.options` | Options | Opciones |
| `editor.advanced.heading` | Advanced: custom zones and demand | Avanzado: zonas y demanda personalizadas |
| `editor.inspector.connectionsView` | View {count} movements | Ver {count} movimientos |
## Assumptions and open decisions

- **A-01 Study area model (D-01, refined by D-14).** The editor opens study areas that are bounded sub-portions of the curated Zona Río fixture. Under D-14 the editor provides box drawing for the study area: the user drags an Axis_Aligned_Box inside the Fixture_Boundary rectangle or enters its corners (Requirement 18). The editor still provides no free polygon drawing for study areas. Polygon drawing exists only for Zones in the Admin Zone_Drawing_Tool (Requirement 20).
- **A-02 Transit priority (resolved, D-07).** Transit editing is P0, for routes over existing stops only. `REQ-DATA-CONTRACTS-08` is P0.
- **A-03 Network_Context inputs.** Edge from/to junctions, digitized direction, bus permission, base signal phase durations and the stop-to-edge mapping are not explicitly listed as `geospatial-persistence` outputs. This spec assumes `roads.geojson` or a sibling network revision artifact provides them. `geo-agent` must confirm the artifact and field names.
- **A-04 Cumulative patch sets.** Each scenario version stores the full patch set against `baseNetworkRevisionId`, not a delta from its parent, so a version is self-contained and the Patch_Set_Validator checks it in one call. Confirm with `geospatial-persistence` Requirement 4.
- **A-05 Cycle bounds and new issue codes.** `MIN_SIGNAL_CYCLE_SECONDS` and `MAX_SIGNAL_CYCLE_SECONDS` do not exist in Contract_Constants. Proposed values 30 and 300. The codes `SIGNAL_CYCLE_OUT_OF_RANGE`, `TRANSIT_ROUTE_UNROUTABLE`, `TOPOLOGY_DEAD_END`, `INVALID_OPERATION_TARGET` and `TRIPS_MAY_REROUTE` need registering in `packages/contracts` through a `contracts-agent` PR.
- **A-06 Reference_Checker location.** This spec uses the Reference_Checker from `packages/contracts` (data-contracts A-08) and does not reimplement it.
- **A-07 Planning approval runtime.** The approval path reuses `validatePatchSet` in TypeScript. If the approval endpoint is Python, a Python port with a parity test is needed and is not provided here.
- **A-08 Camera persistence.** The camera is stored per browser in `localStorage`, not on the server. Confirm that cross-device camera restore is not required.
- **A-09 Run_Gate location.** The "Run simulation" control may live outside the Editor_Module. The Editor_Module publishes the Run_Gate; the control's owner renders it.
- **A-10 Session_Role exposure.** The `web-shell-auth` spec does not yet expose the Session_Role from the validated ID token `cognito:groups` claim. Request to `web-shell-agent`: export it from `apps/web/src/shared/` and update it on every token refresh.
- **A-11 Membership flag in the UI.** The Editor_Module passes `isProjectMember: true` to the Authorizer because a project it can load is visible to the user (Admin or member); a non-visible project already returns 404 `NOT_FOUND`. The server re-checks membership on every request.
- **A-12 Proposal review priority.** Requirement 17 is P0 because decision D-08 (`docs/AIDLC_SPEC_MAP.md`) made the planning agent P0 for the MVP. Gate G5 needs it. The proposal contract fields `risks` and `expectedDirection` depend on `ai-planning-agent` A-06.
- **A-13 Message_Catalog keys.** The new keys `editor.readOnly.banner`, `editor.readOnly.roleChanged`, `editor.proposal.aiLabel`, `editor.proposal.networkMismatch` and `editor.proposal.invalid` live in the `editor` namespace of the Message_Catalog; the `es-MX` values not given here need review by a fluent speaker (`web-shell-auth` A-09). The keys of Requirements 18 to 24 are listed with their `es-MX` values in each requirement's Message_Catalog entries table; those values also need that review, and `web-shell-agent` adds them to the catalog files through a serialized `apps/web/src/shared/` PR.
- **A-14 D-14 traffic demand model.** Decision D-14 (2026-10-31) makes the study area an Axis_Aligned_Box inside the Fixture_Boundary, adds Admin-drawn Zone_Sets with Internal_Zones and Surrounding_Zones linked to Gateway_Edges, Traffic_Inputs, an OD_Matrix per Vehicle_Class and Time_Slice, and replaces `randomTrips.py` with `od2trips` and `duarouter`. D-14 is not yet in the D-01 to D-12 register in `docs/AIDLC_SPEC_MAP.md`; the owner of `docs/` must add it there and in `product.md` before implementation (`geospatial-persistence` A-23, `synthetic-demand` A-06). Under D-14 this spec owns the box selection UI, the zone drawing tool, the read-only zone layer, Traffic_Input marking, the OD_Table_Editor and the desire lines. All demand stays synthetic. The new Permissions `zones.manage` (Admin only) and `demand.edit` (Admin and Scenario Admin) come from `data-contracts` (`geospatial-persistence` A-24). `docs/ACCESS_CONTROL.md` still lists `demand.build` as Admin only; `data-contracts` must state how `demand.build` relates to `demand.edit`. This spec gates every demand control on `demand.edit`, as the Demand_Input_Service does.
- **A-15 Active_Zone_Set source. Resolved** by `geospatial-persistence` Requirement 27 criteria 20, 21 and 23 (its A-31). The editor reads the loaded scenario version's `demandRevisionId`, then `GET /projects/{projectId}/demand-revisions/{demandRevisionId}`, whose Demand_Pointer always holds a `zoneSetRevisionId` of a `READY` zone set revision on the version's network revision. The `ScenarioVersion` response gains no field. When the Demand_Pointer read fails, the newest `READY` Zone_Set_Pointer is used.
- **A-16 Client inputs for the Box_Validator. Resolved** by `geospatial-persistence` Requirement 1 criteria 13 to 16 (its A-31). `packages/geospatial` exports the Axis_Aligned_Box check and the Geodesic_Area_Function for browser use, and the Area_Service uses the same functions. `GET /fixture-boundary` returns the Fixture_Boundary, the current `maxStudyAreaKm2` Limits_Parameter value and the Area_Method name to any user with a Role; the Box_Validator takes its `fixtureBoundary` and `maxStudyAreaKm2` arguments from that response. The Area_Service stays authoritative (Requirement 18 criterion 20).
- **A-17 Loading existing demand inputs and study area status. Resolved** by `geospatial-persistence` Requirement 1 criterion 12 (`GET /projects/{projectId}/areas/{areaId}` with `status` and `failure`, read under `project.view`), Requirement 15 criteria 8 to 10 (`odInputs`, `zonesGeojson` and `zonesTaz` in the Artifact_Access_Service role allowlist) and Requirement 27 criterion 22 (presigned URL for the `odInputs` artifact).
- **A-18 Shared demand validation fixtures.** Requirement 22 criterion 35 needs committed cross-language fixtures (an invalid Demand_Request per code, with expected code and path) that both the Python Demand_Builder and the TypeScript Demand_Draft_Validator run. This spec assumes `contracts-agent` adds them under `packages/contracts/fixtures/`. Without them, client and server codes can drift and the server result wins.
- **A-19 Pure module location.** The Box_Validator, the Demand_Draft_Validator and the Desire_Line_Scaler are pure functions with no DOM or network dependency. This spec places them in `apps/web/src/features/editor/` beside their components, because `packages/scenario-engine` holds the patch set model only. Moving them into a package needs an owner decision.
- **A-20 Desire line scale and Nudge_Step.** The widths 1 px to 12 px and the Nudge_Step of 0.0001 degrees (about 11 m north–south at Tijuana) with 0.001 degrees for Ctrl or Cmd are proposals. Width is proportional to volume above the 1 px floor, so very small volumes share the minimum width; the Desire_Line_Table gives exact numbers.
- **A-21 Amended after design (2026-10-31): Reverse direction on a base two-way edge (ED-2).** Requirement 2 criterion 2 now records `REVERSE_DIRECTION` only when the base direction is `ONE_WAY_FORWARD`, removes the operation when the target equals the base, and otherwise records `SET_EDGE_DIRECTION` with the opposite one-way direction, so the control never produces the `INVALID_OPERATION_TARGET` of Requirement 10 criterion 3.
- **A-22 Amended after design (2026-10-31): duplicate OD_Cell path (ED-12).** Requirement 22 criterion 13 now uses path `/odMatrix/{k}` of the second duplicate entry, matching `data-contracts` A-23 and the shared `od-duplicate-key` fixture that criterion 35 runs.
- **A-23 Amended after design (2026-10-31): whole-minute Time_Profile rule (SD-2, ED-13).** Requirement 22 gains criterion 37 (`startSeconds` and `sliceSeconds` multiples of 60, else `VALIDATION_ERROR` at `/timeProfile`) and the key `editor.demand.error.wholeMinutes`. The HH:MM and minutes inputs produce only whole minutes, so the rule fires in practice only for an `odInputs` artifact loaded from an older revision. The `slice-not-minute-aligned` shared fixture (`synthetic-demand` X-01) covers it under criterion 35.
- **A-24 Amended after design (2026-10-31): merged proposal preview (G1).** An approved planning candidate becomes a scenario version whose patch set is the source version's operations merged with the candidate operations, a candidate operation replacing the source operation with the same Operation_Target_Key, then checked by `validatePatchSet`. Requirement 17 criteria 7 and 10 and the Proposal_Preview glossary entry now describe the merged result, and criteria 24 to 26 add the merge summary, the ban on a local merge rule and a property test. The editor calls `mergeCandidateOperations` from `packages/contracts` (`data-contracts` Requirement 25); the Approval_Endpoint in `geospatial-persistence` Requirement 23 calls the same function, so the preview and the created version use one rule.
- **A-25 Amended after design (2026-10-31): Area_Mode and "Create scenario" (G2, ED-9).** New Requirement 25 (P0) gives `2d-editor` the scenario creation UI: Area_Mode loads a `READY` study area without a scenario version, and the Create_Scenario_Dialog sends `POST /projects/{projectId}/scenarios` (`geospatial-persistence` Requirement 11) with a name and a `READY` demand revision under `scenarioVersion.save`. Requirement 18 criterion 22 now opens the new study area in Area_Mode. Area_Mode starts the Demand_Draft with `seed` 0, as design ED-9 fixes. The route form `?areaId=…` follows design ED-8 and needs no shell route change. The `es-MX` values of Requirements 17 and 25 need the fluent-speaker review of A-13.
- **A-26 Amended after design (2026-10-31): netconvert direction mapping and regenerated signals (simulation-lifecycle X-14, SL-8, X-08).** Requirement 10 gains criteria 10 to 12. Criterion 10 rejects `SET_EDGE_DIRECTION` `TWO_WAY` on a lone canonical edge E when a non-twin `-E` already exists, because netconvert cannot add the reverse edge. Criterion 11 rejects a `SET_SIGNAL_PHASE` on a junction at either end of a direction-changed edge, because netconvert regenerates that junction's signal program. `CONFLICTING_OPERATIONS` is an existing `data-contracts` error code, so it needs no new registration. Both rules mirror the runner's exit `3` rejections, so the editor catches them before a save.
- **A-27 Default synthetic demand (D-15, 2026-11-18).** Requirement 27 adds the default demand to Area_Mode. It amends Requirement 25 criterion 6 (the Demand_Draft starts empty) only when the Default_Demand_Panel "Replace default demand" is used, and amends criterion 9 (the radio group has no selection) by the preselection of Requirement 27 criterion 8. All other Requirement 25 criteria stand.
- **A-28 Pending contracts for D-15.** `origin` on demand revision and zone set pointers and `StudyArea.defaultDemand` are requested from `contracts-agent` (A-15 of `synthetic-demand`). Tasks that import them start after that PR merges and this branch rebases.
- **A-29 Replace means add.** "Replace" creates a new `origin` `USER` revision and never removes the default one, because scenario versions reference demand revisions immutably (D-14, A-27 of `geospatial-persistence`). A future "hide default" is not in scope.

## Risks

- **R-01 Edge direction versus SUMO edge pairs.** SUMO models a two-way street as two edges (for example `123` and `-123`). `SET_EDGE_DIRECTION` with `TWO_WAY` on a one-way edge may need a reverse edge that does not exist in the network revision. Mitigation: `simulation-lifecycle` defines the netconvert mapping, and this spec rejects targets the mapping cannot apply once that mapping is fixed. **Resolved (2026-10-31, A-26):** the mapping is fixed (simulation-lifecycle X-14), and Requirement 10 criterion 10 rejects the one case it cannot apply.
- **R-02 Local topology checks are partial.** `TOPOLOGY_DEAD_END` and routability checks run on the editor graph, not SUMO's lane-level connections, so SUMO may still find unroutable trips. Mitigation: `TRIPS_MAY_REROUTE` disclosure and SUMO-side validation in `simulation-lifecycle`.
- **R-03 Overlay rendering cost.** Rendering every Zona Río edge and junction as GeoJSON layers may exceed the frame budget on low-end laptops. Mitigation: measure under Requirement 14 before optimizing.
- **R-04 Shared-file dependency.** New issue codes, cycle constants and Network_Context fields require serialized PRs in `packages/contracts` and `packages/geospatial`. Mitigation: open those PRs first and rebase the editor after they merge.
- **R-05 UI gating drift.** Hidden controls could diverge from what the server allows, for example after a role change within one token lifetime. Mitigation: the Control_Permission_Map reads the shared Permission_Matrix (Requirement 15 criterion 18), and 403 responses are shown through the Error_Presenter (Requirement 15 criterion 15, Requirement 17 criterion 19).
- **R-06 OD volumes read as measured counts.** Typed vehicles-per-hour values look like observations. Mitigation: the Synthetic_Demand_Banner on every demand view (Requirement 22 criterion 19) and the "not simulated or observed" legend on the desire lines (Requirement 23 criterion 5).
- **R-07 Client and server validation drift.** The Box_Validator and the Demand_Draft_Validator mirror server rules and can fall out of step, including floating-point differences at the `maxStudyAreaKm2` cap. Mitigation: the parity tests in Requirement 18 criterion 27 and Requirement 22 criterion 35, and server errors always shown even when the client found no issue.
- **R-08 Preselection hides a choice.** A preselected default can be accepted without reading the assumptions. Mitigation: the Synthetic_Demand_Banner and the "(synthetic, default)" label sit inside the dialog, and the Default_Demand_Panel is one Tab stop away in Area_Mode.

### Requirement 28: Visual editing shell (REQ-2D-EDITOR-28, P0)
**User Story:** As a planner, I want a SimCity-like toolbar and visual controls with sensible defaults over the baseline network exactly as converted, so that I can adjust it without typing raw numbers.
#### Acceptance Criteria
1. WHILE a network is loaded, THE Editor_Module SHALL render a left Tool_Rail named "Editing tools" (key `editor.shell.rail.label`) with the tools Pointer, Roads, Directions, Signals, Routes, Stops and Layers, each a button with an icon, a visible label, `aria-pressed` and `aria-keyshortcuts` (V, R, D, S, T, P, L).
2. WHEN a bare shortcut key is pressed outside a text field, THE Editor_Module SHALL select the matching tool, and SHALL ignore the key with Ctrl, Meta or Alt held.
3. THE Editor_Module SHALL render a top bar before the Tool_Rail with the breadcrumb (study area, then selection), a mode chip "Editing" or "Read only", the scenario name and version, "Draft" with the unsaved state, Undo, Redo and the primary "Apply changes" (key `editor.shell.apply`), which saves a new scenario version as before.
4. THE Inspector SHALL show the selection under "SUMO baseline" (read only) and then "Modification" with the controls its Control_Permission allows; WHERE lane count or speed limit would be edited, THE Inspector SHALL render them disabled with "Coming soon", because they are not operation types of the MVP.
5. THE Editor_Module SHALL render a "Results" area that says metrics appear after the simulation runs, and SHALL render no capacity, flow, cost or impact estimate.
6. THE Editor_Module SHALL provide segmented (direction), slider (signal phases, headway) and map-click (selection, Routes, Stops) controls, hover highlight with a pointer cursor, the floating label chip and polygon drawing of zones, with the numeric fields in an "Advanced" disclosure; the Directions tool SHALL select road segments only and the Signals tool signalized intersections only.
7. THE Editor_Module SHALL render the map chrome and status bar of `design/screens/02-editor-2d-roads` that the MVP can support truthfully: study-area chip, zoom, fit and layers controls, scale bar, legend, and a status bar with the WGS84 cursor, the pending-change count and the engine version read from the network geometry. It SHALL NOT render calibrated counts, capacity or flow projections, cost, budget, a projection code or an invented engine label; where the mockup shows a projection it SHALL show "Available after simulating". The region-by-region record is `apps/web/src/features/editor/DESIGN_CONFORMANCE.md`.
#### Message_Catalog entries
| Key | en-US | es-MX |
|---|---|---|
| `editor.shell.rail.label` | Editing tools | Herramientas de edición |
| `editor.shell.tool.pointer` | Pointer | Puntero |
| `editor.shell.tool.roads` | Roads | Vías |
| `editor.shell.tool.directions` | Directions | Sentidos |
| `editor.shell.tool.signals` | Signals | Semáforos |
| `editor.shell.tool.routes` | Routes | Rutas |
| `editor.shell.tool.stops` | Stops | Paradas |
| `editor.shell.tool.layers` | Layers | Capas |
| `editor.shell.tool.shortcut` | Shortcut {key} | Atajo {key} |
| `editor.shell.mode.edit` | Editing | Edición |
| `editor.shell.mode.readOnly` | Read only | Solo lectura |
| `editor.shell.draft` | Draft | Borrador |
| `editor.shell.draftUnsaved` | Draft: unsaved edits | Borrador: cambios sin guardar |
| `editor.shell.apply` | Apply changes | Aplicar cambios |
| `editor.shell.breadcrumb` | Breadcrumb | Ruta de navegación |
| `editor.shell.baseline.heading` | SUMO baseline | Línea base SUMO |
| `editor.shell.baseline.readOnly` | Converted network, read only | Red convertida, solo lectura |
| `editor.shell.modification.heading` | Modification | Modificación |
| `editor.shell.soon` | Coming soon | Próximamente |
| `editor.shell.lanesEdit` | Change lane count | Cambiar número de carriles |
| `editor.shell.speedEdit` | Change speed limit | Cambiar límite de velocidad |
| `editor.shell.results.heading` | Results | Resultados |
| `editor.shell.results.empty` | Metrics appear after you run the simulation. Nothing shown here is a forecast. | Las métricas aparecen después de ejecutar la simulación. Nada de lo que se muestra aquí es un pronóstico. |

### Requirement 30: Simulate from the editor (REQ-2D-EDITOR-30, P0)

**User Story:** As a planner, I want a "Simulate" button in the editor top bar that starts a run for the scenario version I am looking at, so that I go from the study area to the base scenario to the live run and then to 3D without extra steps.

#### Acceptance Criteria

1. WHILE a scenario version is loaded and the Authorizer allows `run.create` for the Session_Role, THE Editor_Module SHALL render a primary "Simulate" button (key `editor.simulate.run`) in the top bar after the Toolbar. WHERE the Authorizer denies `run.create`, or in Area_Mode, THE Editor_Module SHALL render no such button.
2. WHILE the published Run_Gate is enabled, THE button SHALL be enabled. THE Control_Permission_Map SHALL keep mapping the Run_Gate to `run.create`.
3. WHILE the Working_Patch_Set has unsaved operations, no `ERROR` issue exists, no Proposal_Preview is open and the Authorizer allows `scenarioVersion.save`, THE button SHALL read "Apply changes and simulate" (key `editor.simulate.applyAndRun`) and, after confirmation, SHALL save the Working_Patch_Set as a new scenario version through the Save_Controller and then run that version. IF the save fails or conflicts, THEN THE Editor_Module SHALL send no run request.
4. WHILE the button is disabled (validation errors, a Proposal_Preview, a save in flight, a request in flight, or a demand revision that is absent), THE Editor_Module SHALL show the reason as text and link it to the button with `aria-describedby`.
5. WHEN the user activates the button, THE Editor_Module SHALL open a confirmation with Cancel focused that lists the scenario name, the scenario version (or that the changes are saved first), the network revision, the duration in minutes and seconds and the seed, together with the synthetic demand label (`editor.disclosure.syntheticDemand`) and the simulated-result label (`editor.simulate.confirm.simulated`).
6. WHEN the user confirms, THE Editor_Module SHALL send `POST /runs` (endpoint `runs.create`, request `CreateRunRequest`, response `Run`, success statuses 202 and 200) with exactly `projectId`, `scenarioId`, `scenarioVersionId`, `seed` equal to `DEFAULT_RUN_SEED` (42) and `durationSeconds` equal to `DEFAULT_RUN_DURATION_SECONDS` (3600) from `@simtj/contracts`, one `Idempotency-Key` per attempt and a new `Correlation-Id` per send. THE Editor_Module SHALL declare no other value.
7. WHEN the response is 202 or 200, THE Editor_Module SHALL navigate to `/projects/{projectId}/runs/{runId}/live`, the `live` route of the web shell.
8. IF the request fails, THEN THE Editor_Module SHALL show copy for the failure and the `correlationId` and SHALL stay on the editor: `RATE_LIMITED` for the daily cap or for the concurrent cap (two messages, no retry for the daily cap), `NETWORK_REVISION_MISMATCH`, `VALIDATION_ERROR` for the duration, the study area size or a version that is not ready, `IDEMPOTENCY_CONFLICT`, a paused run service and `SERVICE_UNAVAILABLE`. Any other code uses the Error_Presenter copy. The server text SHALL NOT be shown.
9. WHEN the user selects "Retry" (key `editor.simulate.retry`) after a retryable failure, THE Editor_Module SHALL send the same body with the same `Idempotency-Key`.
10. FOR ALL scenario version ids, THE request body SHALL parse as `CreateRunRequest` and carry only the documented defaults.
11. FOR ALL combinations of mode, load state, Run_Gate, permissions, preview, validation count and in-flight flags, THE button SHALL be enabled only when every precondition of criteria 1 to 4 holds.
12. THE Editor_Module test suite SHALL include unit tests of the enable rules and the exact body, component tests of a 202 that navigates, the limit messages, the failed save and a 503 retry with the same key, and a browser test of the button in the top bar with axe.

#### Message_Catalog entries

| Key | en-US | es-MX |
|---|---|---|
| `editor.simulate.run` | Simulate | Simular |
| `editor.simulate.applyAndRun` | Apply changes and simulate | Aplicar cambios y simular |
| `editor.simulate.starting` | Starting simulation… | Iniciando simulación… |
| `editor.simulate.retry` | Retry | Reintentar |
| `editor.simulate.reason.noDemand` | This scenario has no demand yet, so it cannot be simulated. | Este escenario aún no tiene demanda, así que no se puede simular. |
| `editor.simulate.reason.saving` | Saving your changes… | Guardando tus cambios… |
| `editor.simulate.reason.preview` | Close the AI proposal preview to simulate. | Cierra la vista previa de la propuesta de IA para simular. |
| `editor.simulate.reason.validation` | Fix the errors in the list before simulating. | Corrige los errores de la lista antes de simular. |
| `editor.simulate.confirm.title` | Start a simulation? | ¿Iniciar una simulación? |
| `editor.simulate.confirm.scenario` | Scenario: {name} | Escenario: {name} |
| `editor.simulate.confirm.version` | Scenario version: {versionId} | Versión del escenario: {versionId} |
| `editor.simulate.confirm.versionNew` | Your changes are saved as a new scenario version first. | Tus cambios se guardan primero como una nueva versión del escenario. |
| `editor.simulate.confirm.network` | Network revision: {networkRevisionId} | Revisión de la red: {networkRevisionId} |
| `editor.simulate.confirm.duration` | Duration: {minutes} min of simulated time ({seconds} s) | Duración: {minutes} min de tiempo simulado ({seconds} s) |
| `editor.simulate.confirm.seed` | Seed: {seed} | Semilla: {seed} |
| `editor.simulate.confirm.simulated` | Simulated result, not observed traffic | Resultado simulado, no tráfico observado |
| `editor.simulate.error.limitDaily` | You reached the daily limit of simulations. Try again tomorrow. | Alcanzaste el límite diario de simulaciones. Inténtalo de nuevo mañana. |
| `editor.simulate.error.limitActive` | Too many simulations are running right now. Try again in a few minutes. | Hay demasiadas simulaciones en curso. Inténtalo de nuevo en unos minutos. |
| `editor.simulate.error.mismatch` | The demand of this scenario does not match its road network. Rebuild the demand and save a new version. | La demanda de este escenario no coincide con su red vial. Reconstruye la demanda y guarda una nueva versión. |
| `editor.simulate.error.notReady` | This scenario version is not ready to simulate. | Esta versión del escenario no está lista para simular. |
| `editor.simulate.error.duration` | The simulation duration is outside the allowed range. | La duración de la simulación está fuera del rango permitido. |
| `editor.simulate.error.areaTooLarge` | The study area is too large to simulate. | El área de estudio es demasiado grande para simular. |
| `editor.simulate.error.idempotency` | This request was already sent with different content. Start the simulation again. | Esta solicitud ya se envió con contenido distinto. Inicia la simulación de nuevo. |
| `editor.simulate.error.paused` | New simulations are paused while the demo shows precomputed replays. | Las simulaciones nuevas están en pausa mientras la demostración muestra repeticiones precalculadas. |
| `editor.simulate.error.unavailable` | The simulation service is unavailable. Retry sends the same request again. | El servicio de simulación no está disponible. Reintentar envía la misma solicitud otra vez. |
- **A-30 Amended (2026-11-29, product owner, option B): out-of-range base cycles stay editable.** Requirement 3 criterion 4 no longer rejects every edit at a junction whose network revision already has a cycle outside `MIN_SIGNAL_CYCLE_SECONDS` to `MAX_SIGNAL_CYCLE_SECONDS`. Reason: the real Zona Río network has such junctions (junction 682887788: 20 phases, 10 x 31 s + 10 x 6 s = 370 s), so with the strict bound every phase edit there, even +4 s, was rejected. A cycle at or below an already-too-long base (or at or above an already-too-short base) is a `WARNING` (`SIGNAL_CYCLE_STILL_OUT_OF_RANGE`); any other out-of-range cycle, including making an out-of-range base worse or crossing to the other side, stays an `ERROR`. The new code is an editor-side `WARNING` like `TRIPS_MAY_REROUTE`; it is not an `ERROR` and so does not reach `fieldErrors` of a rejected save, and no `contracts-agent` change is requested. The warning text uses the new feature-local key `editor.issue.SIGNAL_CYCLE_STILL_OUT_OF_RANGE`; the shell key `editor.issue.SIGNAL_CYCLE_OUT_OF_RANGE` wording is unchanged.
- **A-31 Amended (2026-11-30, product decision): the "AI suggestions" panel is hidden.** The Proposal_Review_Panel (Requirement 17) is not mounted by `EditorView`, behind the constant `SHOW_PLANNING_PROPOSAL_PANEL = false` in `features/editor/proposals/panel-visibility.ts`. Reason: it does not work in dev, and the Helper's proposal card replaces it. The component, the planning and approval state and the reducer paths stay, and the panel's own tests mount it directly (`renderEditor({ proposalPanel: true })`). The Helper_Proposal_Port and the Proposal_Preview it opens keep working. Requirement 17 criteria that describe the panel's UI apply again when the constant is set to `true`. No shortcut, skip link or focus target pointed at the panel, so none needed hiding.
- **A-32 Amended (2026-11-30, bug fix): a successful save never opens the unsaved-changes prompt.** The save and approve reducers clear the dirty state and emit a `navigate` effect (versionId in the URL) in the same dispatch, before React re-renders. The data-router blocker was given the last rendered dirty flag, so it still read the old edits and blocked the save's own navigation with "Leave without saving?". `UnsavedGuard` now reads the store at navigation time. The prompt stays for real unsaved edits, including after a failed save, and Requirement 11 criteria 6 and 7 are unchanged. Covered by `session/unsaved-guard.test.tsx` (save, failed save, Helper accept).
- **A-33 Added (2026-11-30, product owner): context menus on the map (Requirement 32).** Editor only. Three choices the owner left open: (1) a bus stop has no name in the roads artifact, so "bus stop <name>" is the stop ID; a road segment without a name is called by its ID in Spín prompts (the "Unnamed road segment" fallback is for labels, not for a question Spín must resolve); (2) right-clicking a zone does not select it until an action runs, because selecting a zone moves the camera to fit it and the menu closes when the map moves; (3) "Make one-way" on a two-way road segment sets the baseline one-way direction when the baseline is one-way, else forward, and "Reverse direction" then flips it. Spín receives the selected road segment or intersection through the Helper context; the Helper contract has no field for a bus stop, zone or trip line, so for those the prepared question names the item and the selection stays local. No shared-code change was needed: `useHelperCompose` is read from `shared/helper`.

### Requirement 31: Add and remove a traffic signal (REQ-2D-EDITOR-31, P0)

**User Story:** As a planner, I want to add a traffic signal at an intersection that has none and remove one that has it, so that I can test signal changes beyond phase timing.

Added 2026-11-29 for contracts DC-56 (`ADD_TRAFFIC_SIGNAL`, `REMOVE_TRAFFIC_SIGNAL`, `PatchSet` 1.1.0). Moving a signal stays out of scope. Requirements 1 to 30 keep their numbers.

#### Acceptance Criteria

1. WHEN the user adds a signal at a junction that is not in `signalizedJunctionIds`, THE Scenario_Engine SHALL record an `ADD_TRAFFIC_SIGNAL` operation for that `junctionId`. WHEN the user removes the signal at a junction in `signalizedJunctionIds`, THE Scenario_Engine SHALL record a `REMOVE_TRAFFIC_SIGNAL` operation and SHALL drop every `SET_SIGNAL_PHASE` operation of that junction from the Working_Patch_Set.
2. WHEN the user removes the signal at a junction with a pending `ADD_TRAFFIC_SIGNAL`, or adds a signal at a junction with a pending `REMOVE_TRAFFIC_SIGNAL`, THE Scenario_Engine SHALL remove the pending operation, because the effect equals the base. A repeated add or remove SHALL change nothing.
3. IF the user adds a signal where the network revision has one, removes one where it has none, or names an unknown junction, THEN THE Scenario_Engine SHALL record no operation and reject with `ALREADY_SIGNALIZED`, `NO_SIGNAL` or `UNKNOWN_TARGET`. IF the user enters a phase duration at a junction with a pending `REMOVE_TRAFFIC_SIGNAL`, THE Scenario_Engine SHALL reject with `SIGNAL_REMOVED`.
4. THE Effective_Network SHALL list a junction as signalized when it has a signal in the network revision and no `REMOVE_TRAFFIC_SIGNAL`, or when it has an `ADD_TRAFFIC_SIGNAL`. An added signal takes the simulator's default program (netconvert default traffic light generation): the engine records no phases for it, and phase durations are not editable in the same patch set. A removed signal has no phases. Phases of an added signal become editable in a later scenario version, against a network revision that contains the signal.
5. THE Patch_Set_Validator SHALL return an `ERROR` `INVALID_OPERATION_TARGET` with the `junctionId` in `affectedIds` and the operation's `opId` for an `ADD_TRAFFIC_SIGNAL` at a junction that has a signal in the network revision, for a `REMOVE_TRAFFIC_SIGNAL` at a junction that has none, and for a `SET_SIGNAL_PHASE` at a junction with an `ADD_TRAFFIC_SIGNAL` in the same patch set. An unknown junction SHALL give `UNKNOWN_REFERENCE`.
6. THE Patch_Set_Validator SHALL return an `ERROR` `CONFLICTING_OPERATIONS` for a `SET_SIGNAL_PHASE` at a junction with a `REMOVE_TRAFFIC_SIGNAL` in the same patch set, with the `SET_SIGNAL_PHASE` `opId`, the removal's `opId` in `relatedOpIds` and the `junctionId` in `affectedIds`. The contract's target keys do not relate the two operations, so this rule is the only guard (DC-56). This is a target-stage issue, so the cycle check of criterion 3.4 does not run for that patch set, and it never runs for a removed junction.
7. FOR ALL edit sequences, THE Effective_Network `signalized` set SHALL equal the base signals plus the added junctions minus the removed junctions, computed independently from the operations. FOR ALL accepted edits, undo SHALL restore the previous Working_Patch_Set exactly, including `SET_SIGNAL_PHASE` operations dropped by a removal, which SHALL apply and validate again.
8. No new issue code and no new Message_Catalog key is needed for the engine: the existing codes `INVALID_OPERATION_TARGET`, `UNKNOWN_REFERENCE` and `CONFLICTING_OPERATIONS` cover every case. The editor shows the existing `editor.issue.INVALID_OPERATION_TARGET` and `editor.issue.CONFLICTING_OPERATIONS` copy.
9. OPEN (editor UI task, not part of this change): the Inspector_Panel controls "Add traffic signal" and "Remove traffic signal", their Message_Catalog keys (en-US and es-MX), the map overlay state for an added or removed signal, the mapping of the new `EditRejection` reasons to copy, keyboard and screen-reader access (Requirement 7), and the `product.md` scope line "traffic-signal phase timing", which needs a human-approved update. Until then the engine accepts and validates both operations and no UI creates them.
10. (2026-12 joined signals) A joined signal is one whose program (`tlsId`) is shared by several intersections. The simulation accepts `REMOVE_TRAFFIC_SIGNAL` at one member: the remaining members lose the shared program and netconvert regenerates a default program under the same ID, so their phases are unknown until the run, and the runner rejects a `SET_SIGNAL_PHASE` at them (`SIGNAL_CONFLICT`). THE Editor_Module SHALL therefore allow Remove traffic signal on a member (cursor, Inspector button, context menu), SHALL show before the removal a plain-language warning that the shared timing of the other intersections in the group is reset to the default program (`editor.signal.joinedNote`, with `editor.signal.joinedUnknownNote` when the SUMO geometry is missing and sharing cannot be verified), and SHALL announce after it how many other intersections are reset (`editor.announce.signalGroupReset`).
11. WHEN a member of a group has a pending `REMOVE_TRAFFIC_SIGNAL`, THE Editor_Module SHALL NOT show the old phases of the remaining members as the new ones. It SHALL show `editor.signal.resetNote` instead of the timing controls, disable "Edit timing" in the context menu (`editor.menu.reason.signalReset`), and draw those intersections with the `ed-signal-changes` ring and a "~" mark. The Scenario_Engine SHALL reject `setSignalPhase` there with `SIGNAL_PROGRAM_RESET`.
12. IF another member of the group already has `SET_SIGNAL_PHASE` operations, THEN THE Scenario_Engine SHALL reject `removeSignal` with `GROUP_PHASES_PENDING`, and the Editor_Module SHALL block the removal with `editor.signal.joinedBlockedNote` (cursor `not-allowed`, button `aria-disabled` and focusable, menu reason `joinedSignal`). The user undoes the timing edits first; the removal never discards them silently.
13. THE Patch_Set_Validator SHALL return an `ERROR` `CONFLICTING_OPERATIONS` for a `SET_SIGNAL_PHASE` at a junction whose signal program is shared with a junction that has a `REMOVE_TRAFFIC_SIGNAL` in the same patch set, with the `SET_SIGNAL_PHASE` `opId`, the removal's `opId` in `relatedOpIds` and both junction IDs in `affectedIds`. The groups come from the optional `NetworkContext.signalProgramIds`, fed from the `tlsId` of `NetworkGeometry`; without it nothing is flagged. FOR ALL programs, removals and phase edits, a phase edit conflicts exactly when its junction or a group mate is removed (Property 61).

### Requirement 32: Context menus on the map (REQ-2D-EDITOR-32, P0)

**User Story:** As a planner, I want to right-click a road segment, intersection, bus stop, zone or trip line and see what I can do with it, including ready-made questions for Spín, so that I reach the common actions without hunting through the side panels.

Added 2026-11-30 by product-owner decision. Editor only. Requirements 1 to 31 keep their numbers. The menu is the Context_Menu; the item it acts on is the Menu_Target. Copy says "road segment", "intersection", "traffic signal" and "bus stop", never edge or junction.

#### Acceptance Criteria

1. WHEN the user presses and releases the right mouse button on the map within 4 px of movement, over a bus stop marker, a road segment or intersection (the hit rule of a left click), a trip line or a zone outline or hatch, in that priority, THE Editor_Module SHALL open the Context_Menu at the pointer for the Menu_Target and SHALL stop the browser's own menu. A road segment, intersection, bus stop or trip line SHALL be selected first through the session's `select` or `desireLineHighlighted` event. A zone SHALL be selected by the action chosen, not by the click.
2. IF the pointer moves 4 px or more between press and release, THEN THE Editor_Module SHALL NOT open the menu, so right-drag rotate and pitch of the map keep working.
3. WHEN the user right-clicks empty map, THE Editor_Module SHALL close any open menu and open none, and SHALL leave the browser menu alone. THE Editor_Module SHALL open no menu while the study area box tool is active or a zone is being drawn.
4. THE Context_Menu SHALL list, in this order, only the actions that exist for the Menu_Target: a road segment: "Reverse direction", "Make one-way" (when two-way) or "Make two-way" (when one-way), "Ask Spín", "Zoom to"; an intersection without a traffic signal: "Add traffic signal" ("Restore traffic signal" when the signal was removed in this draft), "Ask Spín", "Zoom to"; an intersection with a traffic signal: "Edit timing", "Remove traffic signal", "Ask Spín", "Zoom to", and for a signal added in this draft "Undo add" in place of the first two; a bus stop: "Edit stop", "Remove from route", "Ask Spín"; a zone: "Edit", "Show trips", "Ask Spín"; a trip line: "Edit", "Show trips", "Ask Spín".
5. THE Context_Menu SHALL show an action that cannot run now as disabled, with the first applicable reason from this order: permission, no scenario version open, AI proposal preview open, save in flight, outside the study area, then the rule of the engine or the editor (a two-way road segment cannot be reversed; a signal shared with other intersections cannot be removed on its own; a saved route keeps at least 2 bus stops; the bus stop is not on the route being edited; the zones or trips are not loaded). A disabled item SHALL carry `aria-disabled="true"`, stay focusable, name its reason through `aria-describedby`, and run nothing when activated.
6. EVERY edit action SHALL go through the session's `edit` event (`setDirection`, `addSignal`, `removeSignal`, or the route editor's `upsertRoute`), so validation, the live-region announcement, undo and redo and the unsaved-changes guard apply exactly as for the Inspector. "Reverse direction" SHALL set the opposite one-way direction of the Effective_Network. "Make one-way" SHALL set the baseline one-way direction, or forward when the baseline is two-way. "Make two-way" SHALL set `TWO_WAY`. "Remove traffic signal" SHALL follow criteria 31.10 to 31.12; a signal that cannot be verified (no SUMO geometry) stays removable, as in the Inspector.
7. "Edit timing" SHALL select the intersection and move focus into the Inspector's signal controls. "Edit stop" SHALL select the bus stop, switch to the Stops tool when the active tool hides the route editor, and move focus into the route editor. "Edit" on a zone SHALL open the Places dialog on that zone and, on a trip line, the trips dialog. "Show trips" SHALL open the trips dialog from a zone and the trips-on-the-map dialog on the line from a trip line. "Zoom to" SHALL fit the camera to the item (maximum zoom 18) and announce it.
8. WHEN an item is selected and the user presses the menu key or Shift+F10 outside a text field, THE Editor_Module SHALL open the same menu anchored to the item when it is on screen, else under the Inspector heading, and SHALL focus its first enabled item.
9. THE Context_Menu SHALL follow the ARIA menu pattern: `role="menu"` and `role="menuitem"`, "Ask Spín" with `aria-haspopup="menu"` and `aria-expanded`; Up and Down move with wrap, Home and End jump, Right opens the Spín submenu and focuses its first item, Left and Escape in the submenu close only the submenu, Escape in the menu and Tab close it and return focus to where it was, Enter and Space run the item. THE Context_Menu SHALL stay inside the viewport and the submenu SHALL flip when it would leave it.
10. THE "Ask Spín" submenu SHALL offer 3 to 5 prepared questions per kind of item, in the interface language (en-US or es-MX), each naming the item as "road segment {street name or ID}", "intersection {ID}", "bus stop {ID}", "zone {name}" or "trip line {origin} to {destination}", with no number other than an ID or label and no request for a predicted outcome. Choosing one SHALL select the item and then call the shell's `useHelperCompose` function with the text, which fills Spín's message box and never sends it. WHEN the function is `null` (no Helper bridge), THE Context_Menu SHALL NOT show "Ask Spín".
11. THE Context_Menu SHALL close on Escape, on a press outside it, on a map move or zoom, on a change of tool, on a change of selection, on a window resize, and when the editor unmounts. Map cursor rules (`map/tool-cursor.ts`) SHALL be unchanged.
12. THE Message_Catalog keys of this requirement are in the table below; no value says edge or junction. The existing keys `editor.direction.reverse`, `editor.signal.add`, `editor.signal.restore` and `editor.signal.remove` are reused for those labels.
13. FOR ALL generated menu inputs (target kind, permissions, scenario gate, preview, save in flight, study-area membership, direction, signal state, route, loaded data, Spín bridge), THE `deriveMenuItems` function SHALL return the items and disabled reasons of a reference model written as an ordered decision list per action (Property 60).
14. OPEN: bus stop names (the roads artifact has none), and a Helper context field for a selected bus stop, zone or trip line, are requests outside this spec.

##### Message_Catalog entries

| Key | en-US | es-MX |
|---|---|---|
| `editor.menu.label` | Actions for the selected item | Acciones del elemento seleccionado |
| `editor.menu.makeOneWay` | Make one-way | Hacer de un solo sentido |
| `editor.menu.makeTwoWay` | Make two-way | Hacer de doble sentido |
| `editor.menu.editTiming` | Edit timing | Editar tiempos |
| `editor.menu.undoAdd` | Undo add | Deshacer la adición |
| `editor.menu.editStop` | Edit stop | Editar parada |
| `editor.menu.removeFromRoute` | Remove from route | Quitar de la ruta |
| `editor.menu.edit` | Edit | Editar |
| `editor.menu.showTrips` | Show trips | Mostrar viajes |
| `editor.menu.askSpin` | Ask Spín | Preguntar a Spín |
| `editor.menu.spinLabel` | Questions for Spín | Preguntas para Spín |
| `editor.menu.zoomTo` | Zoom to | Acercar a |
| `editor.menu.item.edge` | road segment | tramo de calle |
| `editor.menu.item.junction` | intersection | intersección |
| `editor.menu.item.stop` | bus stop | parada de autobús |
| `editor.menu.item.phrase` | {word} {label} | {word} {label} |
| `editor.menu.item.zone` | zone | zona |
| `editor.menu.item.desireLine` | trip line | línea de viajes |
| `editor.menu.reason.permission` | Your role can't make this change. | Tu rol no puede hacer este cambio. |
| `editor.menu.reason.noScenario` | Open a scenario version to make changes. | Abre una versión del escenario para hacer cambios. |
| `editor.menu.reason.previewOpen` | Close the AI proposal preview to make changes. | Cierra la vista previa de la propuesta de IA para hacer cambios. |
| `editor.menu.reason.saveInFlight` | Wait for the save to finish. | Espera a que termine el guardado. |
| `editor.menu.reason.outsideStudyArea` | This is outside the study area, so it cannot be edited. | Está fuera del área de estudio, por lo que no se puede editar. |
| `editor.menu.reason.twoWay` | A two-way road segment has no direction to reverse. Make it one-way first. | Un tramo de doble sentido no tiene un sentido que invertir. Hazlo de un solo sentido primero. |
| `editor.menu.reason.joinedSignal` | Other intersections that share this traffic signal have timing edits. Undo those edits first. | Otras intersecciones que comparten este semáforo tienen cambios de tiempos. Deshazlos primero. |
| `editor.menu.reason.signalReset` | The timing of this traffic signal will be reset because a traffic signal shared with it was removed. | Los tiempos de este semáforo se restablecerán porque se quitó un semáforo que compartía programa con él. |
| `editor.menu.reason.tooFewStops` | A route needs at least 2 bus stops. | Una ruta necesita al menos 2 paradas de autobús. |
| `editor.menu.reason.notOnRoute` | The route you are editing doesn't include this bus stop. | La ruta que estás editando no incluye esta parada de autobús. |
| `editor.menu.reason.zonesUnavailable` | The zones are not loaded. | Las zonas no están cargadas. |
| `editor.menu.reason.demandUnavailable` | The trips are not loaded. | Los viajes no están cargados. |
| `editor.menu.announce.zoomed` | Zoomed to {item}. | Acercado a {item}. |
| `editor.menu.announce.spin` | Question written in Spín’s message box. Nothing was sent. | Pregunta escrita en el cuadro de mensaje de Spín. No se envió nada. |
| `editor.menu.prompt.edge.explain` | Explain {item}: lanes, speed limit and direction. | Explica el {item}: carriles, límite de velocidad y sentido. |
| `editor.menu.prompt.edge.reverse` | Propose making {item} one-way in the opposite direction. | Propón hacer de un solo sentido el {item}, en el sentido contrario. |
| `editor.menu.prompt.edge.routes` | Which transit routes use {item}? | ¿Qué rutas de transporte usan el {item}? |
| `editor.menu.prompt.edge.delay` | What edits could reduce delay around {item}? Propose options I can review. | ¿Qué cambios podrían reducir la demora alrededor del {item}? Propón opciones que pueda revisar. |
| `editor.menu.prompt.junction.explain` | Explain how {item} works today. | Explica cómo funciona hoy la {item}. |
| `editor.menu.prompt.junction.addSignal` | Propose adding a traffic signal at {item}. | Propón agregar un semáforo en la {item}. |
| `editor.menu.prompt.junction.delay` | What edits could reduce delay around {item}? Propose options I can review. | ¿Qué cambios podrían reducir la demora alrededor de la {item}? Propón opciones que pueda revisar. |
| `editor.menu.prompt.signal.explain` | Explain the signal timing at {item}. | Explica los tiempos del semáforo en la {item}. |
| `editor.menu.prompt.signal.green` | Propose a new green time for the main phases at {item} within the allowed cycle. | Propón un nuevo tiempo en verde para las fases principales de la {item}, dentro del ciclo permitido. |
| `editor.menu.prompt.signal.remove` | Propose removing the traffic signal at {item}. | Propón quitar el semáforo de la {item}. |
| `editor.menu.prompt.signal.delay` | What edits could reduce delay around {item}? Propose options I can review. | ¿Qué cambios podrían reducir la demora alrededor de la {item}? Propón opciones que pueda revisar. |
| `editor.menu.prompt.stop.routes` | Which routes stop at {item}? | ¿Qué rutas se detienen en la {item}? |
| `editor.menu.prompt.stop.headway` | Propose changing the headway of the routes at {item}. | Propón cambiar la frecuencia de las rutas de la {item}. |
| `editor.menu.prompt.stop.explain` | Explain {item}: which road segment it is on and which routes serve it. | Explica la {item}: en qué tramo de calle está y qué rutas la sirven. |
| `editor.menu.prompt.zone.demand` | Explain the synthetic demand for {item}. | Explica la demanda sintética de la {item}. |
| `editor.menu.prompt.zone.lines` | Which trip lines start or end at {item}? | ¿Qué líneas de viajes empiezan o terminan en la {item}? |
| `editor.menu.prompt.zone.represents` | What does {item} represent in this study area? | ¿Qué representa la {item} en esta área de estudio? |
| `editor.menu.prompt.line.represents` | What does {item} represent? | ¿Qué representa la {item}? |
| `editor.menu.prompt.line.volumes` | Explain the synthetic volumes on {item}. | Explica los volúmenes sintéticos de la {item}. |
| `editor.menu.prompt.line.zones` | Which zones does {item} connect? | ¿Qué zonas conecta la {item}? |
