# Requirements Document

## Introduction

`geospatial-persistence` turns the curated Zona Río fixture into study areas with validated, immutable network revisions, and persists projects, scenarios and scenario versions with explicit lineage. It owns the API that creates and reads this metadata, the network preparation pipeline that produces SUMO networks with recorded projection and provenance, and the spatial lookup that maps a map click to a revision-scoped `edgeId` or `junctionId`. Under decision D-14 it also owns the study-area box rules, the Zone_Set API that validates and stores the traffic assignment zones of a network revision, and the demand inputs API that accepts Traffic_Inputs, an OD_Matrix and a Time_Profile and starts the `synthetic-demand` Demand_Builder. Every later spec that edits, runs or compares a scenario reads the network revisions and scenario versions this spec stores.

- **Owner:** `geo-agent` (development agent).
- **Owned paths (per `structure.md`):** `packages/geospatial/**`, `services/api/**`, `fixtures/**`.
- **Consumes read-only:** `.kiro/steering/*.md`, `docs/DATA_MODEL.md`, `docs/ACCESS_CONTROL.md`, `docs/AIDLC_SPEC_MAP.md` (decisions D-01, D-03, D-04, D-05, D-06, and D-14 per A-23), `packages/contracts` (Contracts, Contract_Constants, Key_Builder, Error_Envelope, `SERVICE_REGION_BBOX_WGS84`, Role, Permission, Permission_Matrix, `ProjectMembership`, Authorizer, Role_Resolver, `ZoneSet`, `Zone`, `TrafficInput`, `OdMatrix`, the Demand_Request Contract, `MAX_ZONES`, `operationTargetKey`, `mergeCandidateOperations`, `ProjectMemberView`, `ProjectMemberListResponse`), `packages/scenario-engine` (patch set validation entry point), the Projects_Table, Artifact_Bucket, Cognito user pool, JWT authorizer and Limits_Parameters provisioned by `infrastructure-security`, the Demand_Builder, demand revision manifests and Demand_Pointers produced by `synthetic-demand`, and Proposal_Artifacts produced by `ai-planning-agent`.
- **Depends on:** `data-contracts` (gate G1), `infrastructure-security` (gate G1).
- **Also owns (D-06):** the handler code of the Cognito pre token generation trigger (Pre_Token_Trigger) in `services/api`, and the Approval_Endpoint that `ai-planning-agent` consumes (its assumption A-03). `infrastructure-security` provisions the trigger function, its role and its wiring to the user pool.
- **AI-DLC wave:** Wave 2 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G2:** a Zona Río study area is saved and reloaded with the same network revision.
- **Merge rule:** this spec edits no shared file directly. Contract additions go through `data-contracts` and infrastructure additions through the `infrastructure-security` Request_Register (REQ-INFRASTRUCTURE-SECURITY-19); both merge before the code that depends on them.

**Out of scope:**

- Synthetic demand generation and demand revision manifests, including `od2trips`, `duarouter`, the semantic OD_Matrix and Time_Profile checks, the Input_Fingerprint and the Demand_Pointer. These belong to `synthetic-demand` (the Demand_Builder). This spec only accepts demand inputs, checks them against the Contract and starts the Demand_Builder (Requirement 27).
- Patch set operation semantics, operation validation against the network and apply/undo. These belong to `2d-editor` (`packages/scenario-engine`). This spec persists a scenario version with the patch set it receives after scenario-engine validation passes.
- Run creation, the simulation workflow and result manifests. These belong to `simulation-lifecycle`.
- The SUMO image and its Dockerfile. These belong to `simulation-lifecycle` (`containers/sumo-runner`).
- CDK resources, IAM roles, tables, buckets and the Limits_Parameters themselves. These belong to `infrastructure-security`.
- Map rendering, click handling and sign-in UI. These belong to `2d-editor` and `web-shell-auth`.
- The D-14 editing UI: the study-area box drag and its keyboard alternative, the Admin zone drawing tool, the read-only zone layer, Traffic_Input marking, the OD table editor and the desire-line view. These belong to `2d-editor` (`apps/web/src/features/editor`).
- The `ZoneSet`, `Zone`, `TrafficInput`, `OdMatrix`, `VehicleClass`, Demand_Request and zone set manifest Contracts, the `MAX_ZONES` constant, the `zones-` prefix and its Key_Builder function, and the Permissions `zones.manage` and `demand.edit` with their Permission_Matrix rows. These belong to `data-contracts` (A-24).
- The comparability gate, metric deltas and the D-14 demand comparison of two runs that differ only in demand revision. These belong to `scenario-comparison`.
- Editing streets outside the study area. Zones outside the study area are context only (D-14).
- Arbitrary user-drawn study area polygons anywhere in Tijuana, and study areas that are not axis-aligned boxes. These are post-MVP under D-01 and D-14.
- The Role, Permission, Permission_Matrix and `ProjectMembership` shapes and the pure Authorizer and Role_Resolver functions. These belong to `data-contracts`.
- The Cognito user pool, its four Role_Groups, the SES email configuration, the first-Admin bootstrap script, the trigger's IAM role and the Member_Index GSI resource. These belong to `infrastructure-security`.
- The allowlist management UI. It belongs to `web-shell-auth`.
- Planning proposal generation and the proposal review UI. These belong to `ai-planning-agent`.
- Run authorization (`run.create`, `run.cancel`, `run.viewLive`, `run.replay`) and run artifact URLs. These belong to `simulation-lifecycle`.

## Glossary

- **Api_Service**: The Lambda handlers in `services/api` behind the API Gateway HTTP API, serving projects, study areas, network revisions, zone set revisions, demand inputs, scenarios and scenario versions.
- **Project_Service**: The part of the Api_Service that creates, lists and reads `Project` items.
- **Membership_Service**: The part of the Api_Service that adds, reads, lists and removes Project_Membership items.
- **Approval_Endpoint**: The route `POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/approve` in the Api_Service that turns one approved planning proposal candidate, merged onto its Source_Version, into a scenario version.
- **Area_Service**: The part of the Api_Service that creates and reads `StudyArea` items and starts network preparation.
- **Version_Service**: The part of the Api_Service that creates and reads `Scenario` and `ScenarioVersion` items.
- **Artifact_Access_Service**: The part of the Api_Service that issues presigned S3 GET URLs for stored artifacts.
- **Network_Preparer**: The network preparation job, with code in `packages/geospatial`, that buffers a study area boundary, extracts OSM, runs netconvert, validates topology and writes a network revision.
- **Topology_Validator**: The component of the Network_Preparer that runs the topology gates on a built SUMO network.
- **Spatial_Lookup**: The pure function in `packages/geospatial` that maps a WGS84 point to an `edgeId` or `junctionId` using a Feature_Index.
- **Projection_Module**: The functions in `packages/geospatial` that convert between WGS84 and the SUMO local x/y of one network revision using its recorded projection.
- **Orphan_Sweeper**: The scheduled handler in `services/api` that finds and removes S3 objects under study area and scenario prefixes that no DynamoDB item references.
- **Zona_Rio_Fixture**: The directory `fixtures/zona-rio/`, holding the curated, license-cleared OSM source extract for the Zona Río area, its boundary, attribution and checksums.
- **Fixture_Boundary**: The WGS84 axis-aligned rectangle Polygon in the Zona_Rio_Fixture that encloses the curated area. Every MVP study area lies inside it (D-01, D-14).
- **Axis_Aligned_Box**: A GeoJSON Polygon with exactly one ring and no holes, whose ring is a closed ring of exactly 5 positions (the first equal to the last) with 4 distinct corners, where each pair of consecutive positions differs in exactly one of longitude and latitude, and whose width and height are both greater than 0.
- **Sub_Portion**: A user-selected Axis_Aligned_Box inside the Fixture_Boundary rectangle that becomes a study area boundary (D-14). In the UI the user drags the box or enters its corners (`2d-editor`).
- **Geodesic_Area_Function**: The pure function in `packages/geospatial` that returns the area in km² of a WGS84 Polygon measured on the WGS84 ellipsoid. It imports no DOM, Node-only or network module, so the web app runs the same code as the Area_Service.
- **Area_Method**: The stable name of the algorithm the Geodesic_Area_Function implements, exported beside it from `packages/geospatial` (proposed `WGS84_ELLIPSOID_GEODESIC`, A-31).
- **Buffered_Boundary**: The Sub_Portion expanded by `bufferMeters`, used for OSM extraction so approach roads are not severed.
- **Conversion_Settings**: The immutable JSON artifact recording netconvert version, every netconvert option, the projection string, `bufferMeters` and topology gate thresholds used to build one network revision.
- **Id_Mapping**: The immutable JSON artifact mapping every SUMO `edgeId` and `junctionId` in a network revision to its OSM way or node IDs, with `provenance` set to `INHERITED` or `GENERATED`.
- **Network_Id_Index**: The `NetworkIdIndex` Contract from `packages/contracts` listing the edge, junction, signal, phase, transit stop and transit route IDs of one network revision.
- **Feature_Index**: The immutable precomputed JSON artifact holding, per network revision, each edge's WGS84 bounding box and polyline, each junction's WGS84 position, and a uniform grid of cell-to-feature lists used by the Spatial_Lookup.
- **Network_Manifest**: The `NetworkRevisionManifest` Contract document stored as `manifest.json` under the network revision prefix.
- **Caller_Subject**: The `sub` claim of the Cognito JWT validated by the API Gateway authorizer (D-03).
- **Caller_Role**: The Role read from the `cognito:groups` claim of the same validated JWT (D-06). No request header, body, query or path value supplies or overrides it.
- **Project_Membership**: A Projects_Table item with `PK` `PROJECT#<projectId>` and `SK` `MEMBER#<userSub>`, holding `userSub`, `addedBy` and `addedAt`, valid against the `ProjectMembership` Contract.
- **Member_Index**: The Projects_Table global secondary index keyed `MEMBER#<userSub>` that lists the Project_Membership items of one user, requested from `infra-agent` through the Request_Register.
- **Visible_Project**: For a Caller_Role of Admin, any existing project. For every other Caller_Role, an existing project that has a Project_Membership item for the Caller_Subject.
- **Authorizer**, **Role_Resolver**, **Role**, **Permission**, **Permission_Matrix**: As defined in `.kiro/specs/data-contracts/requirements.md`. The Authorizer is `authorize({ role, permission, isProjectMember, isRunCreator })`. D-14 adds the Permissions `zones.manage` (Admin only) and `demand.edit` (Admin and Scenario Admin), requested in A-24.
- **Pre_Token_Trigger**: The Cognito pre token generation Lambda handler in `services/api` that sets `cognito:groups` to the single resolved Role (D-06).
- **Allowlist_Service**: The part of the Api_Service that lists, creates, re-roles, disables and enables Allowlisted_Users through the Cognito admin API (D-03).
- **Role_Group**: One of the four Cognito user pool groups whose names equal the Role wire values `simtj-admin`, `simtj-scenario-admin`, `simtj-scenario-runner` and `simtj-player` (`docs/ACCESS_CONTROL.md`).
- **Allowlisted_User**: A Cognito user pool user created by the Allowlist_Service or the first-Admin bootstrap script, with a verified-format email and membership in at least one Role_Group. Self sign-up is disabled, so every pool user is an Allowlisted_User.
- **Enabled_Admin**: An Allowlisted_User whose Cognito `Enabled` flag is true and whose resolved Role is Admin.
- **Audit_Log_Entry**: A structured log line written by the Allowlist_Service for each state-changing call, holding `actorSubHash`, `targetSubHash`, `action`, `role`, `outcome` and `correlationId`, where each hash is the hex SHA-256 of the `sub` value.
- **Proposal_Artifact**: As defined in `.kiro/specs/ai-planning-agent/requirements.md`; the S3 object `projects/{projectId}/ai/{requestId}/result.json` holding one validated `PlanningProposal`.
- **Idempotency_Record**: A Projects_Table item keyed by Caller_Subject and `Idempotency-Key` header value, storing a SHA-256 hash of the request body and the original response, with an `expiresAt` TTL.
- **Proposal_Pointer**: The Projects_Table item with `PK` `PROPOSAL#<proposalId>` and `SK` `META`, written by `ai-planning-agent` when a planning request succeeds, holding `projectId`, `scenarioId`, `requestId`, `resultS3Key` and `resultChecksum` (planning design PA-4).
- **Source_Version**: The `ScenarioVersion` named by the `sourceScenarioVersionId` of a `PlanningProposal` inside the Proposal_Pointer `scenarioId`; the version an approved candidate is merged onto.
- **Operation_Target_Key**, **`operationTargetKey`**, **`mergeCandidateOperations`**: As defined in `.kiro/specs/data-contracts/requirements.md` Requirement 25. `mergeCandidateOperations(sourceOperations, candidateOperations)` returns the source operations whose Operation_Target_Key is absent from the candidate operations, in source order, followed by every candidate operation, in candidate order.
- **Merged_Patch_Set**: The patch set the Approval_Endpoint builds from the Source_Version operations and the approved candidate operations with `mergeCandidateOperations` (G1).
- **`validatePatchSet`**: The `packages/scenario-engine` patch set validation entry point.
- **Base_Transit_Route**: One entry `{ "routeId", "name", "stopIds", "headwayMinutes" }` of the `transitRoutes` foreign member of `roads.geojson`, describing a public transit route of the unmodified network revision derived from OSM (G8).
- **Transit_Route_Deriver**: The pure function in the `packages/geospatial` Python subproject that takes the OSM public transport route relations of an extract, the Network_Id_Index and the Id_Mapping of one network revision, and returns the Base_Transit_Routes.
- **ProjectMemberView**, **ProjectMemberListResponse**: As defined in `.kiro/specs/data-contracts/requirements.md` Requirement 23; one member of a project with `userSub`, `email`, `displayName`, `role`, `addedBy` and `addedAt`, where `email`, `displayName` and `role` are read from Cognito and may be `null` (G5).
- **Project_Deletion_Service**: The part of the Api_Service that serves `DELETE /projects/{projectId}` and `GET /projects/{projectId}/deletion` (Requirement 29).
- **Project_Deletion_Worker**: The asynchronous handler in `services/api` that deletes the Project_Item_Set and the current version of every Artifact_Bucket object of one project; noncurrent versions expire under the Artifact_Bucket lifecycle rule (A-35).
- **Project_Deletion_Record**: The Projects_Table item for one project deletion, outside the project's own partition, holding `projectId`, `status` (`DELETING`, `DELETED`, `FAILED`), `requestedBy`, `startedAt`, `finishedAt`, `deletedObjectCount`, `deletedItemCount`, `failure`, `correlationId` and `expiresAt`.
- **Project_Item_Set**: Every DynamoDB item that belongs to one project: the `Project` item, every item in the `PROJECT#<projectId>` partition (study areas, scenarios, Project_Membership items, Zone_Set_Pointers, Demand_Builds and Demand_Pointers), every item in the `SCENARIO#<scenarioId>` partition of each of its scenarios, its Proposal_Pointers and planning and evaluation request items, and its run items, each reached by `GetItem` or `Query` on a project-scoped key or index (A-35). Idempotency_Records are not part of it; they expire under Requirement 12 criterion 5.
- **Deletion_Target_Selector**: The pure function in `services/api` that takes a target `projectId`, a list of S3 keys and a list of DynamoDB item keys with their `projectId` attribute, and returns the S3 keys under `projects/{projectId}/` and the item keys of the Project_Item_Set of that project.
- **Zone_Set_Service**: The part of the Api_Service that creates, lists and reads zone set revisions (Requirement 26).
- **Demand_Input_Service**: The part of the Api_Service that accepts demand inputs, starts the Demand_Builder, reports Demand_Build status, lists demand revisions and records Demand_Switches (Requirement 27).
- **Zone**, **Internal_Zone**, **Surrounding_Zone**, **Gateway_Edge**, **Source_Edges**, **Sink_Edges**, **Traffic_Input**, **Zone_Set**, **OD_Matrix**, **OD_Cell**, **Time_Profile**, **Vehicle_Class**, **Demand_Request**, **Demand_Builder**, **Demand_Manifest**, **Demand_Pointer**, **Input_Fingerprint**, **Synthetic_Label**, **Zona_Rio_Demand_Fixture**: As defined in `.kiro/specs/synthetic-demand/requirements.md`. A Zone_Set revision is identified by `zoneSetRevisionId` with prefix `zones-` and is scoped to exactly one network revision.
- **Zone_Set_Manifest**: The zone set manifest Contract document stored as `manifest.json` under the zone set revision prefix, recording `zoneSetRevisionId`, `parentZoneSetRevisionId`, `networkRevisionId`, `areaId`, `zoneCount`, `gatewayToleranceMeters`, `artifacts` (role, `s3Key`, `sha256:` checksum, `bytes`), `createdBy` and `createdAt`.
- **Zone_Set_Pointer**: The Projects_Table item for one zone set revision, holding `zoneSetRevisionId`, `parentZoneSetRevisionId`, `networkRevisionId`, `areaId`, `manifestS3Key`, `manifestChecksum` and `status` `READY`.
- **Zone_Validator**: The pure function in `packages/geospatial` that takes a `zones.geojson` FeatureCollection, the study area Axis_Aligned_Box, the Network_Id_Index and the Feature_Index of one network revision, and returns either a list of every validation failure or the validated Zone_Set.
- **Zone_Edge_Deriver**: The pure function in `packages/geospatial` that returns, for one Internal_Zone polygon and one Feature_Index, the sorted list of Zone_Member_Edges.
- **Zone_Member_Edge**: A vehicle-permitted edge of the network revision whose entire WGS84 polyline in the Feature_Index lies inside or on the boundary of an Internal_Zone polygon (A-26).
- **Gateway_Tolerance**: The distance `gatewayToleranceMeters`, default 15 metres, recorded in each Zone_Set_Manifest. A Gateway_Edge touches the study area boundary when the shortest geodesic distance between its WGS84 polyline and the ring of the study area Axis_Aligned_Box is at most the Gateway_Tolerance.
- **Taz_Writer**: The serializer in `packages/geospatial` that writes a validated Zone_Set as SUMO TAZ XML (`zones.taz.xml`).
- **Taz_Parser**: The parser in `packages/geospatial` that reads `zones.taz.xml` back into a map from `zoneId` to its source and sink edge ID lists.
- **Demand_Build**: The Projects_Table item that represents one pending demand revision: `demandBuildId`, `zoneSetRevisionId`, `networkRevisionId`, `inputsS3Key`, `status` (`PENDING`, `BUILDING`, `READY`, `FAILED`), `demandRevisionId` once `READY`, `failure` once `FAILED`, `createdBy` and `createdAt` (A-25).
- **Demand_Switch**: The record `{ "fromDemandRevisionId", "toDemandRevisionId", "selectedBy", "selectedAt" }` stored on a scenario version created by the explicit demand switch action of Requirement 27.
- **Zona_Rio_Zone_Fixture**: The directory `fixtures/zona-rio/zones/`, holding the committed Zona Río zone set revision (Requirement 28).
- **Projects_Table**, **Artifact_Bucket**, **Limits_Parameters**, **Request_Register**: As defined in `.kiro/specs/infrastructure-security/requirements.md`.
- **Box_Validator**, **Study_Area_Selector**, **Active_Zone_Set**: As defined in `.kiro/specs/2d-editor/requirements.md`.
- **Contract**, **Contract_Constants**, **Key_Builder**, **Error_Envelope**: As defined in `.kiro/specs/data-contracts/requirements.md`.
- **study area**, **network revision**, **demand revision**, **scenario**, **scenario version**, **patch set**, **operation**, **run**, **baseline**, **edge**, **junction**: As defined in `.kiro/steering/glossary.md`. "Road segment" and "intersection" are used only in user-facing messages.
- **development agent** / **product agent**: As defined in `.kiro/steering/glossary.md`.

## Requirements

### Requirement 1: Create study area from a Zona Río box (REQ-GEOSPATIAL-PERSISTENCE-01, P0)

**User Story:** As a planner, I want to select a rectangular, bounded sub-portion of Zona Río as my study area, so that I can plan changes on real street geometry of a size the system can simulate.

#### Acceptance Criteria

1. WHEN an authenticated user whose Caller_Role holds `studyArea.prepare` sends `POST /projects/{projectId}/areas` with a `name` and a `boundary` Polygon for a Visible_Project, THE Area_Service SHALL validate the body against the `StudyArea` creation request Contract before any other processing.
2. IF any position of the `boundary` lies outside the Fixture_Boundary, THEN THE Area_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/boundary` and code `OUTSIDE_FIXTURE_BOUNDARY`.
3. IF the geodesic area of the `boundary` exceeds the Limits_Parameter `maxStudyAreaKm2` read at request time (default 4 km², D-01), THEN THE Area_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/boundary` and code `AREA_TOO_LARGE`.
4. IF the `boundary` ring self-intersects, THEN THE Area_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/boundary` and code `SELF_INTERSECTING`.
5. WHEN the `boundary` passes validation, THE Area_Service SHALL write `boundary.geojson` to the Key_Builder study area key, then write the `StudyArea` item to the Projects_Table with `status` `PENDING`, a server-generated `areaId` with prefix `area-`, and the computed `bboxWgs84`.
6. WHEN the `StudyArea` item is written, THE Area_Service SHALL start the Network_Preparer for that study area and return HTTP 202 with the `StudyArea` body.
7. IF the request contains a `status`, `areaId` or `networkRevisionId` field, THEN THE Area_Service SHALL reject the request with HTTP 400 and code `VALIDATION_ERROR`.
8. IF the `boundary` is not an Axis_Aligned_Box, THEN THE Area_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/boundary` and code `NOT_A_BOX` (D-14).
9. WHEN the `boundary` is an Axis_Aligned_Box, THE Area_Service SHALL store `boundary.geojson` with the ring in counterclockwise order starting at the south-west corner, so that two requests for the same box store byte-identical boundaries in either ring orientation.
10. THE Network_Preparer SHALL build a new network revision with a new `networkRevisionId` for each study area, so that two study areas with different boundary boxes share no `networkRevisionId` and their runs are disclosed as incomparable by the comparability gate of `scenario-comparison`.
11. FOR ALL generated GeoJSON Polygons, including valid boxes in both ring orientations, rings with 4, 5 or 6 positions, unclosed rings, rings with holes, rotated rectangles, zero-width or zero-height boxes and repeated corners, THE Area_Service boundary check SHALL return `NOT_A_BOX` exactly when the Polygon is not an Axis_Aligned_Box, matching a reference model of the Axis_Aligned_Box definition (model-based property test, fast-check in `packages/geospatial`, default budget of 100 examples).
12. WHEN a user whose Caller_Role holds `project.view` sends `GET /projects/{projectId}/areas/{areaId}` for a Visible_Project, THE Area_Service SHALL return the `StudyArea` validated against the `StudyArea` Contract, with its `status`, its `networkRevisionId` when `status` is `READY`, and its `failure` object when `status` is `FAILED`, so that the `2d-editor` Study_Area_Selector can poll preparation.
13. THE Area_Service SHALL compute the area of criterion 3 with the Geodesic_Area_Function and decide criterion 8 with the Axis_Aligned_Box check, both exported from `packages/geospatial` for browser use, so that the `2d-editor` Box_Validator runs the same functions as the Area_Service.
14. WHEN a user whose Caller_Role the Role_Resolver maps to a Role sends `GET /fixture-boundary`, THE Area_Service SHALL return the Fixture_Boundary Polygon, the Limits_Parameter `maxStudyAreaKm2` value read at request time and the Area_Method, validated against the fixture boundary response Contract, and SHALL read no project item.
15. IF a `GET /fixture-boundary` request has no Caller_Subject, or a `cognito:groups` claim that the Role_Resolver maps to `null`, THEN THE Area_Service SHALL return HTTP 401 `UNAUTHENTICATED` or HTTP 403 `FORBIDDEN` under Requirement 6 criteria 2 and 3.
16. FOR ALL generated Polygons from the generators of criterion 11, including boxes crossing each Fixture_Boundary side and boxes with area just below, equal to and just above the cap, and for all `maxStudyAreaKm2` values from 0.1 to 10, THE Area_Service boundary check SHALL return `OUTSIDE_FIXTURE_BOUNDARY`, `AREA_TOO_LARGE` and `NOT_A_BOX` exactly when the exported Axis_Aligned_Box check, Fixture_Boundary containment test and Geodesic_Area_Function applied to the `GET /fixture-boundary` response values report them (model-based property test, fast-check in `packages/geospatial`, default budget of 100 examples).

### Requirement 2: Prepare real network (REQ-GEOSPATIAL-PERSISTENCE-02, P0)

**User Story:** As a planner, I want my study area turned into a validated SUMO network built from licensed OSM data, so that simulations run on real street geometry with documented provenance.

#### Acceptance Criteria

1. WHEN the Network_Preparer starts for a study area, THE Network_Preparer SHALL set the `StudyArea` `status` to `PREPARING` with a conditional write that requires the current `status` to be `PENDING`.
2. THE Network_Preparer SHALL compute the Buffered_Boundary by expanding the Sub_Portion by `bufferMeters`, with a default of 300 metres recorded in the Conversion_Settings.
3. THE Network_Preparer SHALL extract OSM data clipped to the Buffered_Boundary only from the Zona_Rio_Fixture source extract or from another licensed source named in the Network_Manifest `source`.
4. THE Network_Preparer SHALL run netconvert with an explicit projection string passed as an option, and SHALL record that exact string in the Conversion_Settings and the Network_Manifest `projection` field.
5. THE Network_Preparer SHALL keep edges and junctions that lie inside the Buffered_Boundary but outside the Sub_Portion in the network, and SHALL mark each edge in `roads.geojson` with the boolean property `inStudyArea`.
6. WHEN the Topology_Validator passes every gate in Requirement 9, THE Network_Preparer SHALL write every artifact in Requirement 10, then set the `StudyArea` `networkRevisionId` and `status` `READY` in one conditional write that requires `status` `VALIDATING`.
7. IF any step of preparation fails, THEN THE Network_Preparer SHALL set the `StudyArea` `status` to `FAILED` with a `failure` object containing a stable `code` and a `reasons` list, and SHALL leave `networkRevisionId` unset.
8. IF preparation runs longer than the Limits_Parameter `maxPreparationSeconds` (default 900), THEN THE Network_Preparer SHALL stop and set `status` `FAILED` with `failure.code` `PREPARATION_TIMEOUT`.
9. IF the built network contains more edges than the Limits_Parameter `maxNetworkEdges` (default 20,000), THEN THE Network_Preparer SHALL set `status` `FAILED` with `failure.code` `NETWORK_TOO_LARGE` and the measured edge count.
10. IF the OSM source is unavailable or its checksum differs from the value recorded in the Zona_Rio_Fixture, THEN THE Network_Preparer SHALL set `status` `FAILED` with `failure.code` `SOURCE_UNAVAILABLE` or `SOURCE_CHECKSUM_MISMATCH`.
11. WHILE a `StudyArea` has `status` `PENDING`, `PREPARING`, `VALIDATING` or `FAILED`, THE Version_Service SHALL reject scenario creation for that study area with HTTP 409 and code `NETWORK_NOT_READY`, with a message naming the study area status.
12. (Amendment, network conversion quality.) WHEN Conversion_Settings `settingsVersion` 1.3.0 or later is used, THEN THE Network_Preparer SHALL (a) skip `highway=service` ways whose `service` tag is `parking_aisle` or `driveway`, (b) clip each kept way to the Buffered_Boundary plus one node on each side while keeping its OSM way ID, so a long way cannot set the network extent, and (c) pass `--keep-edges.by-vclass passenger,bus` and `--output.street-names true` to netconvert and record both in `netconvertOptions`. Product trade-off: parking-lot and driveway traffic is not simulated, and it could not be before, because SUMO gives those edges no passenger permission. The Zona Río fixture stays on settings 1.1.0.

### Requirement 3: Reuse immutable network revision (REQ-GEOSPATIAL-PERSISTENCE-03, P0)

**User Story:** As a planner, I want every scenario in a study area to share the same network revision, so that scenarios are comparable and raw OSM is stored once.

#### Acceptance Criteria

1. WHEN a scenario is created in a `READY` study area, THE Version_Service SHALL set the `Scenario` `networkRevisionId` to the `StudyArea` `networkRevisionId`.
2. WHEN two scenarios exist in the same study area, THE Version_Service SHALL store the same `networkRevisionId` on both `Scenario` items and on every `ScenarioVersion` of both.
3. THE Version_Service SHALL write no OSM, `net.xml`, `roads.geojson`, Id_Mapping or Feature_Index object when creating a scenario or scenario version.
4. WHEN an integration test creates two scenarios in one study area, THE Artifact_Bucket SHALL contain exactly one `source.osm.xml` object for that study area's network revision.
5. THE Network_Preparer SHALL write each network revision under a new `networkRevisionId` with prefix `net-`, and SHALL write no object under the prefix of an existing network revision.

### Requirement 4: Scenario version branches with parent lineage (REQ-GEOSPATIAL-PERSISTENCE-04, P0)

**User Story:** As a planner, I want to branch several versions from one earlier version, so that I can try alternatives without losing any saved state.

#### Acceptance Criteria

1. WHEN an authenticated user whose Caller_Role holds `scenarioVersion.save` sends `POST /projects/{projectId}/scenarios/{scenarioId}/versions` with `parentVersionId`, `expectedHeadVersionId`, `demandRevisionId` and a patch set for a scenario in a Visible_Project, THE Version_Service SHALL validate the body against the scenario version creation request Contract.
2. IF the `parentVersionId` does not exist in the scenario, THEN THE Version_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/parentVersionId`.
3. IF the patch set `baseNetworkRevisionId` differs from the scenario `networkRevisionId`, THEN THE Version_Service SHALL reject the request with HTTP 409 and code `NETWORK_REVISION_MISMATCH`.
4. WHEN the request passes Contract validation, THE Version_Service SHALL call the `packages/scenario-engine` patch set validation entry point with the patch set and the scenario's Network_Id_Index, and IF that call returns any error, THEN THE Version_Service SHALL return those errors in the Error_Envelope with the code the entry point returned and SHALL persist nothing.
5. IF the `demandRevisionId` has no demand revision manifest whose `networkRevisionId` equals the scenario `networkRevisionId`, THEN THE Version_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/demandRevisionId`.
6. WHEN the patch set is valid, THE Version_Service SHALL assign the next `versionId` in the scenario as `v` plus the 6-digit zero-padded successor of the highest existing version number (D-05), regardless of which version is the parent.
7. WHEN V2 and V3 are created with `parentVersionId` `v000001`, THE Version_Service SHALL store `v000002` and `v000003`, each with `parentVersionId` `v000001`, and SHALL leave the `v000001` item and its `interventions.json` byte-identical.
8. THE Version_Service SHALL store the `ScenarioVersion` with `createdBy` set server-side to `{ "kind": "USER", "userId": <Caller_Subject> }`, `interventionsChecksum` set to the SHA-256 of the stored `interventions.json` bytes, and `operationCount` set to the number of operations.
9. FOR ALL sequences of version creations generated over one scenario, THE Version_Service SHALL produce strictly increasing version numbers with no gaps, and every `parentVersionId` SHALL name an existing version with a lower number (property test against an in-memory DynamoDB model).
10. THE Version_Service SHALL expose no route that updates or deletes a `ScenarioVersion` item or its `interventions.json`; the only deletion path is the whole-project cascade of Requirement 29.

### Requirement 5: Conflict prevention on head publication (REQ-GEOSPATIAL-PERSISTENCE-05, P0)

**User Story:** As a planner working in two browser tabs, I want a stale save to fail loudly, so that no saved version is silently overwritten.

#### Acceptance Criteria

1. WHEN the Version_Service writes a new scenario version, THE Version_Service SHALL perform one DynamoDB transaction that puts the `ScenarioVersion` item with an `attribute_not_exists` condition and updates the `Scenario` `headVersionId` with the condition that the stored `headVersionId` equals the request `expectedHeadVersionId`.
2. IF the stored `headVersionId` differs from `expectedHeadVersionId`, THEN THE Version_Service SHALL return HTTP 409 with code `VERSION_CONFLICT`, `retryable` from the Contract_Constants table, and the current `headVersionId` in the message.
3. IF the transaction fails with `VERSION_CONFLICT`, THEN THE Version_Service SHALL leave every existing `ScenarioVersion` item and `interventions.json` object unchanged, verified by an integration test that reads them before and after.
4. WHEN two version creation requests with the same `expectedHeadVersionId` and different `Idempotency-Key` values run concurrently, THE Version_Service SHALL commit exactly one and return `VERSION_CONFLICT` for the other.
5. THE Version_Service SHALL write every immutable S3 object with the `If-None-Match: *` precondition, and IF S3 reports that the key exists, THEN THE Version_Service SHALL return HTTP 409 with code `VERSION_CONFLICT` and write no DynamoDB item.

### Requirement 6: Role and membership authorization without existence leaks (REQ-GEOSPATIAL-PERSISTENCE-06, P0)

**User Story:** As a project member, I want users outside my project unable to read or detect it, and members able to do only what their role allows, so that study areas and scenarios stay private and edits stay with the right people (D-06).

#### Acceptance Criteria

1. THE Api_Service SHALL take the requesting identity only from the Caller_Subject and the role only from the Caller_Role of the validated JWT.
2. IF a request reaches a handler with no Caller_Subject, THEN THE Api_Service SHALL return HTTP 401 with code `UNAUTHENTICATED`.
3. IF the `cognito:groups` claim is missing, empty, or yields `null` from the Role_Resolver, THEN THE Api_Service SHALL return HTTP 403 with code `FORBIDDEN` and read no project item.
4. WHEN a request names a project, THE Api_Service SHALL decide access by calling the Authorizer with the Caller_Role, the route's Permission and `isProjectMember`, before reading any child item or S3 object.
5. WHERE the Caller_Role is Admin, THE Api_Service SHALL treat every existing project as a Visible_Project without reading a Project_Membership item.
6. WHILE the Caller_Role is not Admin, THE Api_Service SHALL set `isProjectMember` from a `GetItem` on the Project_Membership key `PROJECT#<projectId>` / `MEMBER#<Caller_Subject>`, and SHALL use no cached membership result older than 60 seconds.
7. IF the named project does not exist or is not a Visible_Project for the caller, THEN THE Api_Service SHALL return HTTP 404 with code `NOT_FOUND` and a message identical for both cases.
8. IF the project is a Visible_Project and the Authorizer returns `allowed` false for the route's Permission, THEN THE Api_Service SHALL return HTTP 403 with code `FORBIDDEN` and write no item or object.
9. IF a child resource ID in the path belongs to a different project than the path `projectId`, THEN THE Api_Service SHALL return HTTP 404 with code `NOT_FOUND`.
10. THE Api_Service SHALL require `project.view` for every `GET` route on a project, study area, network revision, scenario or scenario version.
11. THE Api_Service SHALL require `project.create` for `POST /projects`, `project.members.manage` for every Membership_Service route, and `project.delete` for `DELETE /projects/{projectId}` and `GET /projects/{projectId}/deletion` (Requirement 29).
12. THE Api_Service SHALL require `studyArea.prepare` for `POST /projects/{projectId}/areas` and for every route that starts the Network_Preparer.
13. THE Api_Service SHALL require `scenarioVersion.save` for `POST /projects/{projectId}/scenarios` and `POST /projects/{projectId}/scenarios/{scenarioId}/versions`.
14. THE Api_Service SHALL require `proposal.approve` for the Approval_Endpoint.
15. FOR ALL pairs of an existing non-Visible_Project resource and a nonexistent resource of the same type, THE Api_Service SHALL return responses with identical status, code and message, differing only in `correlationId` (property test over generated IDs and Caller_Roles).
16. FOR ALL generated combinations of Caller_Role, membership presence and route, THE Api_Service SHALL return 404 when the project is not a Visible_Project, 403 when the Permission_Matrix denies the route's Permission, and proceed otherwise (model-based property test against the Permission_Matrix).
17. IF a request body, query or header other than `Authorization` contains `ownerId`, `createdBy`, `userId`, `role`, `groups` or `cognito:groups`, except the `role` field of an Allowlist_Service request body under Requirement 25, THEN THE Api_Service SHALL reject the request with HTTP 400 and code `VALIDATION_ERROR`.
18. WHEN an integration test removes a Scenario Runner's Project_Membership item, THE Api_Service SHALL return HTTP 404 `NOT_FOUND` to that user's next request for the project that starts 60 seconds or more after the removal.

### Requirement 7: Spatial lookup of a clicked point (REQ-GEOSPATIAL-PERSISTENCE-07, P0)

**User Story:** As a planner, I want a click on a road segment or intersection to resolve to its network ID, so that my edits target the exact element in the network revision.

#### Acceptance Criteria

1. WHEN the Spatial_Lookup receives a Feature_Index, a WGS84 `[longitude, latitude]` point and a `toleranceMeters` value, THE Spatial_Lookup SHALL return the `junctionId` nearest the point if one lies within `toleranceMeters`, otherwise the `edgeId` whose polyline is nearest the point if one lies within `toleranceMeters`, otherwise `null`.
2. THE Spatial_Lookup SHALL return every match together with the `networkRevisionId` of the Feature_Index and the matched feature's WGS84 geometry from the Feature_Index.
3. THE Spatial_Lookup SHALL default `toleranceMeters` to 15 and SHALL reject values below 1 or above 50 with code `VALIDATION_ERROR`.
4. IF the point has a non-finite coordinate or lies outside the Feature_Index `bboxWgs84`, THEN THE Spatial_Lookup SHALL return code `VALIDATION_ERROR` and no match.
5. THE Spatial_Lookup SHALL search only the Feature_Index grid cells that intersect the tolerance circle, and SHALL query no database.
6. FOR ALL points generated inside the Zona_Rio_Fixture network bbox, THE Spatial_Lookup SHALL return the same result as a brute-force nearest search over every edge and junction in `roads.geojson` (model-based property test, at least 1,000 points).
7. FOR ALL non-null results, THE returned `edgeId` or `junctionId` SHALL be present in the Network_Id_Index of the same network revision (property test).
8. WHEN a user whose Caller_Role holds `project.view` in a Visible_Project requests `GET /projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/feature-index`, THE Artifact_Access_Service SHALL return a presigned URL for that network revision's Feature_Index under Requirement 15.

### Requirement 8: Project create, list visible and get (REQ-GEOSPATIAL-PERSISTENCE-08, P0)

**User Story:** As an Admin, I want to create projects, and as any signed-in user I want to see only the projects I may access, so that each project's work stays with its members (D-06).

#### Acceptance Criteria

1. WHEN an Admin sends `POST /projects` with a `name`, THE Project_Service SHALL create a `Project` item with a server-generated `projectId` with prefix `prj-`, `createdBy` set to the Caller_Subject, `createdAt` set server-side, and GSI1 keys `PROJECTS` and `PROJECT#<createdAt>#<projectId>`.
2. WHEN the Project_Service creates a project, THE Project_Service SHALL create no Project_Membership item for the creating Admin.
3. WHEN an Admin sends `GET /projects`, THE Project_Service SHALL return every project with a `Query` on GSI1 partition `PROJECTS`, ordered by `createdAt` descending.
4. WHEN a user whose Caller_Role is not Admin sends `GET /projects`, THE Project_Service SHALL `Query` the Member_Index partition `MEMBER#<Caller_Subject>`, read the listed `Project` items with `BatchGetItem`, and return only those projects, ordered by `createdAt` descending.
5. THE Project_Service SHALL page `GET /projects` results with a `limit` from 1 to 50 (default 20) and an opaque `nextCursor`, and IF the cursor was issued to a different Caller_Subject or is malformed, THEN THE Project_Service SHALL return HTTP 400 with code `VALIDATION_ERROR`.
6. WHEN a user whose Caller_Role holds `project.view` sends `GET /projects/{projectId}` for a Visible_Project, THE Project_Service SHALL return the `Project` body validated against the `Project` Contract.
7. WHEN a non-Admin user is a member of project A and not of project B, THE Project_Service SHALL return to that user a list that contains A and not B, verified by an integration test with an Admin and two non-Admin Cognito subjects.
8. IF a user whose Caller_Role is not Admin sends `POST /projects`, THEN THE Project_Service SHALL return HTTP 403 with code `FORBIDDEN` and create no item.

### Requirement 9: Topology validation gates (REQ-GEOSPATIAL-PERSISTENCE-09, P0)

**User Story:** As a planner, I want broken networks rejected before I edit them, so that simulation results are not distorted by severed or unreachable roads.

#### Acceptance Criteria

1. WHEN netconvert finishes, THE Network_Preparer SHALL set `status` `VALIDATING` and run the Topology_Validator on the built network before writing any Network_Manifest.
2. THE Topology_Validator SHALL compute the largest strongly connected component of the vehicle-permitted edge graph of the whole buffered network.
3. IF the share of vehicle-permitted edges with `inStudyArea` true that lie outside the largest strongly connected component exceeds `maxUnreachableEdgeShare` from the Conversion_Settings (default 0.0), THEN THE Topology_Validator SHALL fail with reason `UNREACHABLE_REGION` and list up to 50 affected `edgeId` values.
3a. (Amendment 2026-11-17, user decision after the first dev preparation failed on 11 one-way stubs at the box edge.) WHEN Conversion_Settings `settingsVersion` 1.2.0 or later is used, THEN before the gates THE Network_Preparer SHALL re-run netconvert on the same extract with `--remove-edges.input-file pruned-edges.txt`, removing every vehicle-permitted edge outside the largest strongly connected component that is weakly connected to it, plus every normal edge that a removal left with no connection, repeating for at most 5 passes until nothing is left to remove, and SHALL record the option in `netconvertOptions`. Separate islands and edges unconnected in the first pass SHALL NOT be removed, so criteria 3 and 4 still reject them. The Zona Río fixture stays on settings 1.1.0 without pruning.
4. IF any edge has no incoming and no outgoing connection, THEN THE Topology_Validator SHALL fail with reason `ORPHAN_EDGE` and list up to 50 affected `edgeId` values.
5. IF any connection references a lane that does not exist in the network, THEN THE Topology_Validator SHALL fail with reason `LANE_DISCONTINUITY` and list up to 50 affected `junctionId` values.
6. IF any traffic-light junction references a signal program that does not exist, or a signal phase whose state length differs from the junction's controlled link count, or a program whose phases total 0 seconds, THEN THE Topology_Validator SHALL fail with reason `SIGNAL_UNRESOLVED` and list up to 50 affected `junctionId` values.
7. WHEN any gate fails, THE Network_Preparer SHALL set the `StudyArea` `status` to `FAILED` with `failure.code` `TOPOLOGY_INVALID` and one `reasons` entry per failed gate, each with its reason code, affected IDs and count.
8. THE Topology_Validator SHALL report every failed gate in one run, not only the first.
9. WHEN the Topology_Validator runs on a fixture network with one deliberately removed connection, THE Topology_Validator SHALL fail with the expected reason and the removed element's ID, verified by a test per gate.
10. (Amendment, network conversion quality.) WHEN Conversion_Settings `settingsVersion` 1.3.0 or later is used, THEN after pruning THE Network_Preparer SHALL measure and fail with `TOPOLOGY_INVALID` and one `reasons` entry per exceeded threshold: `TOO_MANY_COMPONENTS` when the vehicle-permitted graph has more than 1 weak component, `DEAD_END_SHARE` when more than 0.15 of the vehicle junctions inside the Buffered_Boundary are dead ends, `LOW_NAME_COVERAGE` when fewer than 0.5 of the vehicle-permitted edges with `inStudyArea` true carry a street name, `SERVICE_EDGE_SHARE` when more than 0.1 of the edges have SUMO type `highway.service`, and `EXTENT_EXCEEDED` when the network bounding-box diagonal exceeds 3 times the Buffered_Boundary diagonal. Thresholds are Conversion_Settings fields of the producer; no gate of criteria 3 to 6 is loosened. Vehicle-permitted islands with no edge in the study area are pruned before the gates (9.3a), and `ORPHAN_EDGE` judges only vehicle-permitted edges and edges with `inStudyArea` true.
11. WHEN any gate fails, THE Network_Preparer SHALL write one `error` log line per failed gate with `reason`, the full `count` and up to 20 comma-joined IDs, and SHALL log the measured quality numbers once at `info`, so a failed preparation can be diagnosed from the log alone.

### Requirement 10: Immutable network revision artifacts and provenance (REQ-GEOSPATIAL-PERSISTENCE-10, P0)

**User Story:** As a planner, I want to know where every road and number came from, so that I can trace a result back to its OSM source and build settings.

#### Acceptance Criteria

1. WHEN the Topology_Validator passes, THE Network_Preparer SHALL write `boundary.geojson`, `source.osm.xml`, the Conversion_Settings, `network.net.xml`, `roads.geojson`, the Id_Mapping, the Network_Id_Index, the Feature_Index and the Network_Manifest as separate objects under the network revision prefix built by the Key_Builder.
2. THE Network_Preparer SHALL write the Network_Manifest last, with one `artifacts` entry per other object containing its `role`, `s3Key`, `sha256:` checksum and `bytes`.
3. THE Network_Manifest SHALL record `source.provider`, `source.extractDate`, `source.license` `ODbL-1.0`, `source.attribution` `© OpenStreetMap contributors`, `extractionOptions`, `bufferMeters`, `projection`, `netconvertVersion`, `edgeCount`, `junctionCount` and `bboxWgs84`.
4. THE Id_Mapping SHALL contain exactly one entry per `edgeId` and per `junctionId` in the Network_Id_Index, each with `provenance` `INHERITED` and the OSM way or node IDs, or `provenance` `GENERATED` and the netconvert reason (for example a joined junction cluster or an edge split).
5. FOR ALL network revisions built from the Zona_Rio_Fixture, THE set of IDs in the Id_Mapping SHALL equal the set of edge and junction IDs in the Network_Id_Index and in `network.net.xml` (property test over Sub_Portions generated inside the Fixture_Boundary).
6. THE Network_Preparer SHALL produce `roads.geojson` as WGS84 `[longitude, latitude]` features whose `id` equals the SUMO `edgeId`, converted from `network.net.xml` with the Projection_Module and the recorded projection.
7. WHEN a reader recomputes the SHA-256 of any artifact listed in a Network_Manifest, THE recomputed checksum SHALL equal the recorded checksum, verified by an integration test after preparation of the Zona_Rio_Fixture.
8. THE Network_Preparer SHALL validate the Network_Manifest and Network_Id_Index against their Contracts before writing them, and IF validation fails, THEN THE Network_Preparer SHALL set `status` `FAILED` with `failure.code` `MANIFEST_INVALID`.
9. THE Network_Preparer SHALL write `roads.geojson` with a top-level `transitRoutes` foreign member holding the Base_Transit_Routes `{ "routeId", "name", "stopIds", "headwayMinutes" }` that the Transit_Route_Deriver returns, one per OSM public transport route relation of the extract that has at least 2 stops mapped to transit stop IDs of the network revision, with `name` omitted when the relation has no `name` tag, `stopIds` in relation member order, and an empty array when no relation qualifies (G8).
10. THE Network_Preparer SHALL set each Base_Transit_Route `headwayMinutes` from the relation's OSM `interval` tag converted to whole minutes, or to `defaultHeadwayMinutes` from the Conversion_Settings (proposed 15) when the tag is absent or unparseable, and SHALL record in the Conversion_Settings `transitRouteHeadwaySources` which routes took the default.
11. WHEN an OSM public transport route relation has fewer than 2 stops mapped to transit stop IDs of the network revision, THE Network_Preparer SHALL leave the relation out of `transitRoutes` and record its OSM relation ID with reason `TOO_FEW_MAPPED_STOPS` in the Conversion_Settings `excludedTransitRoutes`.
12. FOR ALL generated lists of OSM public transport route relations with generated stop members and `interval` tags, and generated Network_Id_Indexes, the Base_Transit_Routes that the Transit_Route_Deriver returns SHALL have `routeId` values present in the Network_Id_Index transit route IDs and pairwise distinct, `stopIds` entries present in the Network_Id_Index transit stop IDs, at least 2 `stopIds` each, and one entry for exactly the relations a reference model counts as having at least 2 mapped stops (model-based property test, Hypothesis in the `packages/geospatial` Python subproject of A-03, default budget of 100 examples).
13. WHEN the Network_Preparer builds the Zona_Rio_Fixture full-boundary network, THE `roads.geojson` `transitRoutes` member SHALL validate against the `roads.geojson` Contract, verified by a fixture test.
14. (Amendment, network conversion quality.) WHEN Conversion_Settings `settingsVersion` 1.3.0 or later is used, THEN THE Network_Preparer SHALL extend each `roads.geojson` and Feature_Index edge polyline to its `fromJunctionId` and `toJunctionId` centre when the gap is at most 60 metres, keeping the edge `id`, so every edge touches its junctions and the connected components of the drawn lines equal the components of the edge graph. The SUMO shape in `network.net.xml` is unchanged.

### Requirement 11: Scenario creation with a baseline version (REQ-GEOSPATIAL-PERSISTENCE-11, P0)

**User Story:** As a planner, I want a new scenario to start with an unmodified baseline version, so that I have a comparison floor before I make any change.

#### Acceptance Criteria

1. WHEN a user whose Caller_Role holds `scenarioVersion.save` sends `POST /projects/{projectId}/scenarios` for a Visible_Project with a `name`, an `areaId` of a `READY` study area and a `demandRevisionId`, THE Version_Service SHALL create a `Scenario` item with a server-generated `scenarioId` with prefix `scn-`, `createdBy` set to the Caller_Subject and `headVersionId` `v000001`.
2. WHEN the Version_Service creates a scenario, THE Version_Service SHALL create the `ScenarioVersion` `v000001` with `parentVersionId` `null`, a patch set with zero operations and `baseNetworkRevisionId` equal to the study area `networkRevisionId`.
3. THE Version_Service SHALL write the `Scenario` item and the `v000001` `ScenarioVersion` item in one DynamoDB transaction after the `v000001` `interventions.json` object is written.
4. WHEN a user whose Caller_Role holds `project.view` sends `GET /projects/{projectId}/scenarios/{scenarioId}/versions` for a Visible_Project, THE Version_Service SHALL return the versions in ascending `versionId` order with each `parentVersionId`, paged with a `limit` from 1 to 100.

### Requirement 12: Idempotent creation (REQ-GEOSPATIAL-PERSISTENCE-12, P0)

**User Story:** As a planner on an unreliable connection, I want a retried save to return the original result, so that a retry never creates a duplicate project, study area, scenario or version.

#### Acceptance Criteria

1. THE Api_Service SHALL require an `Idempotency-Key` header of 16 to 128 characters from `[A-Za-z0-9_-]` on every `POST` route, and IF the header is missing or malformed, THEN THE Api_Service SHALL return HTTP 400 with code `VALIDATION_ERROR`.
2. WHEN a `POST` request arrives with an `Idempotency-Key` that has no Idempotency_Record for the Caller_Subject, THE Api_Service SHALL create the Idempotency_Record with a conditional write before creating any resource.
3. WHEN a `POST` request repeats an `Idempotency-Key` with an identical body hash within the record lifetime, THE Api_Service SHALL return the original status and body and SHALL create no new item or object.
4. IF a `POST` request repeats an `Idempotency-Key` with a different body hash, THEN THE Api_Service SHALL return HTTP 409 with code `IDEMPOTENCY_CONFLICT`.
5. THE Api_Service SHALL set each Idempotency_Record `expiresAt` to 24 hours after creation.
6. FOR ALL generated sequences of repeated and concurrent `POST` requests sharing one key and body, THE Api_Service SHALL create exactly one resource (property test against an in-memory DynamoDB model).

### Requirement 13: S3 first, then DynamoDB pointer (REQ-GEOSPATIAL-PERSISTENCE-13, P0)

**User Story:** As a developer, I want metadata to point only at objects that already exist, so that no reader follows a pointer to a missing artifact.

#### Acceptance Criteria

1. THE Api_Service and THE Network_Preparer SHALL complete every S3 `PutObject` an item references before writing or updating the DynamoDB item that references it.
2. IF an S3 write fails, THEN THE Api_Service SHALL write no DynamoDB item for that request and SHALL return HTTP 503 with code `SERVICE_UNAVAILABLE`.
3. IF the DynamoDB write fails after the S3 write succeeded, THEN THE Api_Service SHALL leave the S3 object in place for the Orphan_Sweeper and return the Error_Envelope for the DynamoDB failure.
4. WHEN a fault-injection test makes the DynamoDB write fail, THE Artifact_Bucket SHALL hold the unreferenced object and THE Projects_Table SHALL hold no item pointing to it.

### Requirement 14: Orphan cleanup (REQ-GEOSPATIAL-PERSISTENCE-14, P1)

**User Story:** As an operator, I want stranded uploads removed, so that storage holds only referenced artifacts.

#### Acceptance Criteria

1. WHEN the Orphan_Sweeper runs on its daily schedule, THE Orphan_Sweeper SHALL list objects under `projects/*/areas/` and `projects/*/scenarios/` older than 24 hours.
2. IF a listed object belongs to a network revision with no `READY` `StudyArea` pointer, or to a scenario version with no `ScenarioVersion` item, THEN THE Orphan_Sweeper SHALL delete the object and log its key and age.
3. THE Orphan_Sweeper SHALL delete no object that a DynamoDB item references, verified by a test with a referenced and an unreferenced object.
4. THE Orphan_Sweeper SHALL resolve references with DynamoDB `GetItem` or `Query` calls only.

### Requirement 15: Presigned artifact access (REQ-GEOSPATIAL-PERSISTENCE-15, P0)

**User Story:** As a project member, I want to download network and patch set artifacts directly from storage, so that large files load without passing through the API.

#### Acceptance Criteria

1. WHEN a user whose Caller_Role holds `project.view` requests a network revision, zone set revision, demand revision or scenario version artifact of a Visible_Project, THE Artifact_Access_Service SHALL build the S3 key with the Key_Builder from validated path IDs and an artifact role from a fixed allowlist.
2. IF the project is not a Visible_Project for the caller, THEN THE Artifact_Access_Service SHALL return HTTP 404 with code `NOT_FOUND` and issue no presigned URL.
3. IF the Authorizer denies `project.view` to the Caller_Role, THEN THE Artifact_Access_Service SHALL return HTTP 403 with code `FORBIDDEN` and issue no presigned URL.
4. IF a request supplies a raw S3 key, a path containing `..`, or an artifact role outside the allowlist, THEN THE Artifact_Access_Service SHALL return HTTP 400 with code `VALIDATION_ERROR`.
5. THE Artifact_Access_Service SHALL issue only presigned `GetObject` URLs, each with an expiry of 900 seconds.
6. IF the requested artifact object does not exist, THEN THE Artifact_Access_Service SHALL return HTTP 404 with code `NOT_FOUND`.
7. THE Artifact_Access_Service SHALL return `expiresAt` with every presigned URL.
8. THE Artifact_Access_Service artifact role allowlist SHALL include the demand revision role `odInputs` and the zone set revision roles `zonesGeojson` (`zones.geojson`) and `zonesTaz` (`zones.taz.xml`).
9. IF a requested demand revision has no Demand_Pointer in the path project, or a requested zone set revision has no Zone_Set_Pointer in the path project, THEN THE Artifact_Access_Service SHALL return HTTP 404 with code `NOT_FOUND`, a message identical for both cases, and issue no presigned URL.
10. FOR ALL generated artifact requests with an allowlisted role and valid path IDs, THE Artifact_Access_Service SHALL build a key under the Key_Builder prefix of the named revision in the path project, and FOR ALL generated roles outside the allowlist, THE Artifact_Access_Service SHALL return code `VALIDATION_ERROR` (property test, fast-check, default budget of 100 examples).

### Requirement 16: Boundary validation and error envelope (REQ-GEOSPATIAL-PERSISTENCE-16, P0)

**User Story:** As a client developer, I want every request and response checked against the shared contracts with stable errors, so that my code handles failures predictably.

#### Acceptance Criteria

1. THE Api_Service SHALL validate every request body, path parameter and query parameter against the `packages/contracts` Contracts before any DynamoDB or S3 call.
2. THE Api_Service SHALL validate every response body against its Contract before returning it, and IF validation fails, THEN THE Api_Service SHALL return HTTP 500 with code `INTERNAL_ERROR`.
3. IF a request body exceeds the Contract_Constants request size bound, THEN THE Api_Service SHALL return HTTP 413 with code `PAYLOAD_TOO_LARGE` before parsing the body.
4. IF a request declares a `schemaVersion` the Contracts do not support, THEN THE Api_Service SHALL return HTTP 400 with code `UNSUPPORTED_SCHEMA_VERSION`.
5. THE Api_Service SHALL return every error as an Error_Envelope with `code`, `message`, `correlationId` and `retryable` from the Contract_Constants table, and with no stack trace, exception name, table name or S3 key.
6. FOR ALL generated invalid request bodies, THE Api_Service SHALL return an Error_Envelope that validates against the `ErrorEnvelope` Contract (property test).

### Requirement 17: Key-based queries only (REQ-GEOSPATIAL-PERSISTENCE-17, P0)

**User Story:** As an operator, I want every product read to use a known key, so that latency and cost stay flat as data grows.

#### Acceptance Criteria

1. THE Api_Service SHALL read the Projects_Table only with `GetItem`, `Query`, `BatchGetItem` and `TransactGetItems`.
2. THE Api_Service SHALL contain no call to DynamoDB `Scan`, enforced by a lint or unit test that fails on any `ScanCommand` import in `services/api`.
3. THE Api_Service SHALL list study areas with `Query` on `PK = PROJECT#<projectId>` and `begins_with(SK, AREA#)`, and scenarios with `begins_with(SK, SCENARIO#)`.
4. THE Api_Service SHALL list scenario versions with `Query` on `PK = SCENARIO#<scenarioId>` and `begins_with(SK, VERSION#)`.
5. THE Api_Service SHALL list the members of a project with `Query` on `PK = PROJECT#<projectId>` and `begins_with(SK, MEMBER#)`, and the projects of a user with `Query` on the Member_Index partition `MEMBER#<userSub>`.

### Requirement 18: Correlation IDs and sanitized logs (REQ-GEOSPATIAL-PERSISTENCE-18, P0)

**User Story:** As a developer debugging a failed import, I want one correlation ID across API and preparation logs with no secrets in them, so that I can trace the failure safely.

#### Acceptance Criteria

1. WHEN a request carries an `X-Correlation-Id` header that matches the `correlationId` Contract format, THE Api_Service SHALL use that value; otherwise THE Api_Service SHALL generate a new `correlationId`.
2. THE Api_Service SHALL return the `correlationId` in the `X-Correlation-Id` response header and in every Error_Envelope.
3. WHEN the Area_Service starts the Network_Preparer, THE Area_Service SHALL pass the `correlationId`, and THE Network_Preparer SHALL include it in every log line it writes.
4. THE Api_Service and THE Network_Preparer SHALL write structured JSON logs with `requestId`, `correlationId`, `projectId`, `areaId`, `networkRevisionId`, `scenarioId`, `versionId`, `durationMs`, `outcome` and `errorCode` where applicable.
5. THE Api_Service and THE Network_Preparer SHALL omit JWTs, `Authorization` headers, presigned URLs, request bodies and Cognito email or username from every log line, verified by a test that scans captured log output for these values.

### Requirement 19: Zona Río fixture (REQ-GEOSPATIAL-PERSISTENCE-19, P0)

**User Story:** As a development agent in another spec, I want a small, licensed, checksummed Zona Río dataset, so that I can test against real geometry without fetching data.

#### Acceptance Criteria

1. THE Zona_Rio_Fixture SHALL contain the OSM source extract, the Fixture_Boundary as `boundary.geojson`, an `ATTRIBUTION.md` stating ODbL-1.0 and `© OpenStreetMap contributors` with the extract date and source URL, and a `SHA256SUMS` file covering every other file.
2. THE Zona_Rio_Fixture SHALL total at most 10 MB on disk.
3. WHEN `pnpm --filter @simtj/geospatial test` runs, THE Zona_Rio_Fixture checksum test SHALL fail if any file's SHA-256 differs from `SHA256SUMS`.
4. THE Zona_Rio_Fixture SHALL contain no GPS traces, user tags, changeset metadata or OSM user names, verified by a test that fails on `user`, `uid` or `changeset` attributes in the extract.
5. THE Zona_Rio_Fixture SHALL include one reference network build (`network.net.xml`, Conversion_Settings, Network_Manifest) produced by the Network_Preparer from the full Fixture_Boundary, for read-only use by other specs' tests.
6. WHERE another spec's tests consume the Zona_Rio_Fixture, THE consuming tests SHALL read it without modifying it; changes to `fixtures/**` merge only through `geo-agent` PRs.
7. THE Fixture_Boundary SHALL lie inside `SERVICE_REGION_BBOX_WGS84`.

### Requirement 20: Explicit projection between SUMO and WGS84 (REQ-GEOSPATIAL-PERSISTENCE-20, P0)

**User Story:** As a 3D playback developer, I want every conversion between SUMO x/y and map coordinates to use the recorded projection, so that vehicles and roads line up on the map.

#### Acceptance Criteria

1. THE Projection_Module SHALL take the projection string from a Network_Manifest as a required argument, and SHALL provide no default projection.
2. THE Network_Preparer SHALL use UTM zone 11N on WGS84 (EPSG:32611) as the default projection for Zona Río and record it in the Conversion_Settings.
3. FOR ALL WGS84 points within `SERVICE_REGION_BBOX_WGS84`, converting to SUMO local x/y and back with one projection SHALL return a point within 0.01 metres of the original (round-trip property test).
4. THE Api_Service SHALL return no SUMO local x/y coordinate in any response.
5. IF the Projection_Module receives a non-finite coordinate, THEN THE Projection_Module SHALL raise a `VALIDATION_ERROR` instead of returning a value.

### Requirement 21: Measured performance evidence (REQ-GEOSPATIAL-PERSISTENCE-21, P1)

**User Story:** As a product owner, I want measured preparation and lookup numbers, so that size caps rest on data instead of guesses.

#### Acceptance Criteria

1. WHEN the Zona_Rio_Fixture full-boundary network is prepared in the `dev` Environment, THE Network_Preparer SHALL log the measured duration of each step (buffer, extract, netconvert, topology gates, artifact write) and the edge and junction counts.
2. WHEN the Spatial_Lookup benchmark runs 10,000 generated points against the fixture Feature_Index, THE benchmark SHALL record p50 and p95 latency and the Feature_Index size in bytes.
3. THE geo-agent SHALL record the measured numbers from criteria 1 and 2, with date, Environment and commit SHA, in `packages/geospatial/PERFORMANCE.md`, and SHALL label any target value without a measurement as a hypothesis.

### Requirement 22: Project membership API (REQ-GEOSPATIAL-PERSISTENCE-22, P0)

**User Story:** As an Admin, I want to add and remove project members by user ID or email, so that each Scenario Admin, Scenario Runner and 3D Player sees only the projects I assign (D-06).

#### Acceptance Criteria

1. THE Membership_Service SHALL serve `GET /projects/{projectId}/members`, `GET /projects/{projectId}/members/{userSub}`, `PUT /projects/{projectId}/members/{userSub}`, `DELETE /projects/{projectId}/members/{userSub}` and `POST /projects/{projectId}/members`, each requiring `project.members.manage` under Requirement 6.
2. WHEN an Admin sends `POST /projects/{projectId}/members` with a body holding exactly one of `{ "userSub" }` or `{ "email" }` valid against the membership creation request Contract, THE Membership_Service SHALL normalize an `email` to lowercase, resolve the target to one Cognito user with one Cognito `ListUsers` call filtered on `sub` or `email`, then add the membership as in criterion 4.
3. IF the `email` contains a `"` or `\` character or fails the Contract email format, or the body holds both or neither of `userSub` and `email`, THEN THE Membership_Service SHALL return HTTP 400 with code `VALIDATION_ERROR` and make no `ListUsers` call.
4. WHEN an Admin sends `PUT /projects/{projectId}/members/{userSub}` for a `userSub` that is an Allowlisted_User with Cognito `Enabled` true and has no Project_Membership item in the project, THE Membership_Service SHALL write the Project_Membership item with `addedBy` set to the Caller_Subject, `addedAt` set server-side, and Member_Index key values `MEMBER#<userSub>` and `PROJECT#<project createdAt>#<projectId>`, and return HTTP 201.
5. WHEN the target user already has a Project_Membership item in the project, THE Membership_Service SHALL return HTTP 200 with the stored item and leave `addedBy` and `addedAt` unchanged, for both `PUT` and `POST`.
6. FOR ALL generated sequences of repeated `PUT` and `POST` requests for one user and project, THE Membership_Service SHALL leave exactly one Project_Membership item (property test against an in-memory DynamoDB model).
7. IF `ListUsers` returns no user for the `email` or the `userSub`, or the user is not in any Role_Group, or the user's Cognito `Enabled` flag is false, THEN THE Membership_Service SHALL return HTTP 404 with code `USER_NOT_ALLOWLISTED`, a message identical for all three cases, and write no item.
8. IF `ListUsers` returns more than one user for the email, THEN THE Membership_Service SHALL return HTTP 400 with code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/email` and code `AMBIGUOUS_EMAIL`, and write no item.
9. WHEN an Admin sends `DELETE /projects/{projectId}/members/{userSub}`, THE Membership_Service SHALL delete the Project_Membership item and return HTTP 204, including when no item existed.
10. WHEN an Admin sends `GET /projects/{projectId}/members`, THE Membership_Service SHALL return a `ProjectMemberListResponse` whose items are `ProjectMemberView` entries holding `userSub`, `addedBy` and `addedAt` from the Project_Membership item and `email`, `displayName` and `role` read from Cognito at request time, paged with a `limit` from 1 to 100 (default 50) and an opaque `nextCursor` (G5).
11. THE Membership_Service SHALL store no email address, display name or Role in any Project_Membership item, SHALL return an email address and display name only in the `GET /projects/{projectId}/members` response, and SHALL omit both from every log line, verified by a test that scans captured log output for the fixture email and display name.
12. WHEN an integration test adds a Scenario Runner to project A, THE Api_Service SHALL return project A to that user's next `GET /projects`, and WHEN the test then removes the membership, THE Api_Service SHALL return HTTP 404 `NOT_FOUND` for project A within 60 seconds.
13. WHEN the Membership_Service builds a `ProjectMemberView`, THE Membership_Service SHALL set `email` from the Cognito `email` attribute, `displayName` from the Cognito `name` attribute, and `role` from the Role_Resolver applied to the user's Cognito group names, each read server-side through the Cognito admin API for the member's `userSub`.
14. IF Cognito has no user for a member's `userSub`, the user has no `email` or `name` attribute, or the Role_Resolver returns `null` for the user's groups, THEN THE Membership_Service SHALL return that member with the corresponding `email`, `displayName` or `role` set to `null`, and SHALL still return every other member of the page.
15. IF Cognito throttles a call made for `GET /projects/{projectId}/members`, THEN THE Membership_Service SHALL return HTTP 429 with code `RATE_LIMITED` and no partial page.
16. FOR ALL generated pages of Project_Membership items paired with a generated mocked Cognito pool holding present, missing, attribute-less and group-less users, THE Membership_Service SHALL return one `ProjectMemberView` per membership item, in the order of the membership items, each valid against the `ProjectMemberView` Contract, with `email`, `displayName` and `role` equal to a reference model of criteria 13 and 14 (model-based property test, fast-check, default budget of 100 examples).

### Requirement 23: Approval endpoint for planning proposals (REQ-GEOSPATIAL-PERSISTENCE-23, P0)

**User Story:** As a Scenario Admin, I want to approve one AI planning proposal candidate into a scenario version, so that an AI suggestion becomes a saved state only through my explicit, validated decision.

#### Acceptance Criteria

1. WHEN a user whose Caller_Role holds `proposal.approve` sends `POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/approve` for a Visible_Project with an `Idempotency-Key` header and a body `{ "expectedHeadVersionId" }`, THE Approval_Endpoint SHALL read the Proposal_Pointer with one `GetItem` on `PK` `PROPOSAL#<proposalId>` and `SK` `META`, then read the Proposal_Artifact at the pointer `resultS3Key` and validate it against the `PlanningProposal` Contract.
2. IF the Proposal_Pointer does not exist, its `projectId` differs from the path `projectId`, or the proposal contains no candidate with `candidateId`, THEN THE Approval_Endpoint SHALL return HTTP 404 with code `NOT_FOUND`, a message identical for all three cases, and create no scenario version.
3. IF the Proposal_Artifact fails `PlanningProposal` Contract validation, or its SHA-256 differs from the Proposal_Pointer `resultChecksum`, THEN THE Approval_Endpoint SHALL return HTTP 400 with code `VALIDATION_ERROR` and create no scenario version.
4. IF the request body contains a `patchSet`, `operations` or `parentVersionId` field, THEN THE Approval_Endpoint SHALL return HTTP 400 with code `VALIDATION_ERROR`, so that the approved operations come only from the stored source version and the stored candidate.
5. WHEN the candidate is read, THE Approval_Endpoint SHALL read the Source_Version (the `ScenarioVersion` `sourceScenarioVersionId` of the Proposal_Pointer `scenarioId`) and its `interventions.json`, build the Merged_Patch_Set whose operations equal `mergeCandidateOperations(sourceOperations, candidateOperations)` from `packages/contracts` and whose `baseNetworkRevisionId` equals the scenario `networkRevisionId`, then run the `packages/scenario-engine` patch set validation entry point (`validatePatchSet`) on the Merged_Patch_Set with the scenario's Network_Id_Index, and IF it returns any error, THEN THE Approval_Endpoint SHALL return those errors in the Error_Envelope and persist nothing (G1).
6. WHEN validation passes, THE Approval_Endpoint SHALL create the scenario version through the Version_Service write path of Requirements 4, 5 and 13 with the Merged_Patch_Set, `parentVersionId` equal to the proposal `sourceScenarioVersionId`, `demandRevisionId` equal to the Source_Version `demandRevisionId`, and `createdBy` `{ "kind": "AI_APPROVED", "userId": <Caller_Subject>, "proposalId", "candidateId" }`.
7. THE Approval_Endpoint SHALL store in `interventions.json` exactly the operations of the Merged_Patch_Set, each with its `opId` and fields unchanged, and SHALL set `operationCount` to their number, verified by a test that compares the stored operations with the `mergeCandidateOperations` output.
8. IF the stored `headVersionId` differs from `expectedHeadVersionId`, THEN THE Approval_Endpoint SHALL return HTTP 409 with code `VERSION_CONFLICT` and create no scenario version.
9. WHEN an approval request repeats an `Idempotency-Key` with an identical body, THE Approval_Endpoint SHALL return the original response and create no second scenario version (Requirement 12).
10. FOR ALL scenario versions created through `POST /projects/{projectId}/scenarios/{scenarioId}/versions`, THE Version_Service SHALL store `createdBy.kind` `USER`, so that `AI_APPROVED` appears only on versions created by the Approval_Endpoint (property test).
11. IF the SHA-256 of the Source_Version `interventions.json` differs from its stored `interventionsChecksum`, THEN THE Approval_Endpoint SHALL return HTTP 500 with code `INTERNAL_ERROR` and create no scenario version.
12. WHEN the Approval_Endpoint creates the approved scenario version, THE Approval_Endpoint SHALL leave the Source_Version item and its `interventions.json` byte-identical.
13. FOR ALL generated Source_Version operation lists and candidate operation lists over one generated Network_Id_Index, including candidates that target none, some and all of the source targets, WHEN validation passes, THE operations stored by the Approval_Endpoint SHALL equal `mergeCandidateOperations(sourceOperations, candidateOperations)`, SHALL contain every candidate operation, SHALL contain a source operation exactly when its `operationTargetKey` is absent from the candidate operations, and SHALL hold pairwise distinct `operationTargetKey` values (model-based property test, fast-check against in-memory DynamoDB and S3 models, default budget of 100 examples).
14. FOR ALL generated pairs of source and candidate operation lists, applying `mergeCandidateOperations` to the operations stored by the Approval_Endpoint and the same candidate operations SHALL return the stored operations unchanged, so that `mergeCandidateOperations(mergeCandidateOperations(s, c), c)` equals `mergeCandidateOperations(s, c)` (idempotence property, fast-check, default budget of 100 examples).
15. FOR ALL generated Merged_Patch_Sets that `validatePatchSet` rejects, THE Approval_Endpoint SHALL write no `ScenarioVersion` item, no `interventions.json` object and no change to `headVersionId` (property test with an in-memory DynamoDB and S3 model, default budget of 100 examples).

### Requirement 24: Pre token generation trigger (REQ-GEOSPATIAL-PERSISTENCE-24, P0)

**User Story:** As a security owner, I want every issued token to carry exactly one role resolved from the user's Cognito Role_Group memberships, so that the API can authorize from the token alone and users outside the four Role_Groups get no token (D-03, D-06).

#### Acceptance Criteria

1. WHEN Cognito invokes the Pre_Token_Trigger, THE Pre_Token_Trigger SHALL read the user's Cognito group names only from the trigger event field `request.groupConfiguration.groupsToOverride`.
2. WHEN the Pre_Token_Trigger has read the group names, THE Pre_Token_Trigger SHALL pass the list to the Role_Resolver (`resolveRole`), which ignores any name that is not a Role_Group.
3. WHEN the Role_Resolver returns a Role, THE Pre_Token_Trigger SHALL set the response group override to a list holding only that Role, so that `cognito:groups` in the ID and access tokens contains exactly one value.
4. IF the Role_Resolver returns `null`, THEN THE Pre_Token_Trigger SHALL throw an error so that Cognito fails the sign-in and issues no token.
5. THE Pre_Token_Trigger SHALL make no network call, including no AWS SDK, HTTP or DNS call, verified by a unit test that fails on any outbound call from the handler.
6. THE Pre_Token_Trigger SHALL apply criteria 1 to 4 identically to every user, including the native Cognito test identities created for `integrated-e2e`, with no Environment-specific branch.
7. THE Pre_Token_Trigger SHALL handle sign-in and refresh trigger sources identically, so that a Role_Group change applies within one access token lifetime.
8. THE Pre_Token_Trigger SHALL log `triggerSource`, the resolved Role or failure category, and `durationMs`, and SHALL omit email, username, `sub` and token contents.
9. WHEN the Pre_Token_Trigger runs in the `dev` Environment, THE Pre_Token_Trigger SHALL complete with a p95 handler duration below 100 ms, measured over at least 100 sign-in and refresh invocations and recorded with date, Environment and commit SHA in `packages/geospatial/PERFORMANCE.md`.
10. FOR ALL generated lists of group names, drawn from subsets of the four Role_Groups mixed with arbitrary non-role names, THE Pre_Token_Trigger SHALL produce a response group override equal to the single highest-ranked Role in the list, or throw when the list holds no Role_Group (property test).

### Requirement 25: Allowlist API (REQ-GEOSPATIAL-PERSISTENCE-25, P0)

**User Story:** As an Admin, I want to add, re-role, disable and enable users from the app, so that only people I allowlist can sign in and each holds exactly one role (D-03, D-06).

#### Acceptance Criteria

1. THE Allowlist_Service SHALL serve `GET /admin/users`, `POST /admin/users`, `PUT /admin/users/{userSub}/role`, `POST /admin/users/{userSub}/disable` and `POST /admin/users/{userSub}/enable`, each requiring the Permission `admin.users.manage` through the Authorizer with `isProjectMember` false.
2. IF the Authorizer denies `admin.users.manage` to the Caller_Role, THEN THE Allowlist_Service SHALL return HTTP 403 with code `FORBIDDEN` and make no Cognito call.
3. WHEN an Admin sends `GET /admin/users`, THE Allowlist_Service SHALL return Allowlisted_Users as `userSub`, `email`, `role`, `enabled`, `userStatus` and `createdAt`, paged with a `limit` from 1 to 60 (default 50) and an opaque `nextCursor`.
4. THE Allowlist_Service SHALL normalize every request `email` to lowercase and validate the normalized value against the Contract email format, and IF validation fails or the value contains a `"` or `\` character, THEN THE Allowlist_Service SHALL return HTTP 400 with code `VALIDATION_ERROR` and make no Cognito call.
5. IF a request `role` is not one of the four Role wire values, THEN THE Allowlist_Service SHALL return HTTP 400 with code `VALIDATION_ERROR` and make no Cognito call.
6. WHEN an Admin sends `POST /admin/users` with `{ "email", "role" }` for an email that has no Cognito user, THE Allowlist_Service SHALL call `AdminCreateUser` with the normalized email, `MessageAction` `SUPPRESS` and no temporary password, then call `AdminAddUserToGroup` for the Role_Group of `role`, and return HTTP 201 with the created user.
7. WHEN an Admin sends `POST /admin/users` for an email that already has a Cognito user whose resolved Role equals the request `role`, THE Allowlist_Service SHALL return HTTP 200 with the user's current state and make no Cognito write call.
8. IF an Admin sends `POST /admin/users` for an email that already has a Cognito user whose resolved Role differs from the request `role`, THEN THE Allowlist_Service SHALL return HTTP 409 with code `ROLE_CONFLICT`, the user's current `userSub` and `role`, and make no Cognito write call.
9. IF `AdminAddUserToGroup` fails after `AdminCreateUser` succeeded, THEN THE Allowlist_Service SHALL return HTTP 503 with code `SERVICE_UNAVAILABLE`, and a retry of the same request SHALL add the missing Role_Group membership and return HTTP 201.
10. WHEN an Admin sends `PUT /admin/users/{userSub}/role` with `{ "role" }` for an Allowlisted_User, THE Allowlist_Service SHALL call `AdminAddUserToGroup` for the new Role_Group first, then `AdminRemoveUserFromGroup` for every other Role_Group the user holds, then call `AdminListGroupsForUser` and return HTTP 200 only when the user holds exactly one Role_Group equal to the new `role`.
11. IF the verification in criterion 10 finds zero or more than one Role_Group, THEN THE Allowlist_Service SHALL return HTTP 503 with code `SERVICE_UNAVAILABLE`, and a retry of the same request SHALL converge to exactly one Role_Group.
12. WHEN `PUT /admin/users/{userSub}/role` names the user's current Role, THE Allowlist_Service SHALL return HTTP 200 with the current state and make no Cognito write call.
13. WHEN an Admin sends `POST /admin/users/{userSub}/disable` for an Allowlisted_User, THE Allowlist_Service SHALL call `AdminDisableUser` and then `AdminUserGlobalSignOut`, and return HTTP 200 with `enabled` false.
14. WHEN an Admin sends `POST /admin/users/{userSub}/enable` for an Allowlisted_User, THE Allowlist_Service SHALL call `AdminEnableUser` and return HTTP 200 with `enabled` true.
15. WHEN `disable` targets an already disabled user or `enable` targets an already enabled user, THE Allowlist_Service SHALL return HTTP 200 with the current state, and for `disable` SHALL still call `AdminUserGlobalSignOut`.
16. IF a `PUT /admin/users/{userSub}/role` request would demote, or a `POST /admin/users/{userSub}/disable` request would disable, the only Enabled_Admin, THEN THE Allowlist_Service SHALL return HTTP 409 with code `LAST_ADMIN` and make no Cognito write call.
17. FOR ALL generated sequences of create, role-change, disable and enable requests over a mocked Cognito user pool that starts with one Enabled_Admin, THE Allowlist_Service SHALL leave at least one Enabled_Admin and every Allowlisted_User in exactly one Role_Group after each completed request (model-based property test).
18. IF a path `userSub` matches no Cognito user, THEN THE Allowlist_Service SHALL return HTTP 404 with code `NOT_FOUND`.
19. THE Allowlist_Service SHALL return no ID, access or refresh token, temporary password, session value or Cognito attribute other than those listed in criterion 3 in any response.
20. WHEN a state-changing Allowlist_Service request completes or fails, THE Allowlist_Service SHALL write one Audit_Log_Entry with `action` set to `CREATE`, `CHANGE_ROLE`, `DISABLE` or `ENABLE`, and SHALL write no email address to the Audit_Log_Entry or any other log line, verified by a test that scans captured log output for the request email.
21. THE Allowlist_Service SHALL store no email address in the Projects_Table.
22. IF Cognito throttles an Allowlist_Service call, THEN THE Allowlist_Service SHALL return HTTP 429 with code `RATE_LIMITED`.

### Requirement 26: Zone set API (REQ-GEOSPATIAL-PERSISTENCE-26, P0)

**User Story:** As an Admin, I want to save the traffic assignment zones of a study area as a validated, immutable zone set revision, so that synthetic demand enters and leaves the network only where real traffic does, and every member sees the same zones (D-14).

#### Acceptance Criteria

1. WHEN a user whose Caller_Role holds `zones.manage` sends `POST /projects/{projectId}/areas/{areaId}/zone-sets` for a Visible_Project with an `Idempotency-Key` header and a body holding `zones` (a `zones.geojson` FeatureCollection) and `parentZoneSetRevisionId` (a `zoneSetRevisionId` or `null`), THE Zone_Set_Service SHALL validate the body against the `ZoneSet` creation request Contract before any other processing.
2. IF the Authorizer denies `zones.manage` to the Caller_Role of a member of a Visible_Project, THEN THE Zone_Set_Service SHALL return HTTP 403 with code `FORBIDDEN` and write no item or object.
3. IF the project is not a Visible_Project for the caller, THEN THE Zone_Set_Service SHALL return HTTP 404 with code `NOT_FOUND` under Requirement 6 criterion 7.
4. IF the `StudyArea` named by `areaId` does not have `status` `READY`, THEN THE Zone_Set_Service SHALL reject the request with HTTP 409 and code `NETWORK_NOT_READY`.
5. WHEN the request passes Contract validation, THE Zone_Set_Service SHALL call the Zone_Validator with the `zones` FeatureCollection, the study area Axis_Aligned_Box and the Network_Id_Index and Feature_Index of the study area `networkRevisionId`.
6. IF the Zone_Validator reports any failure, THEN THE Zone_Set_Service SHALL return HTTP 400 with code `VALIDATION_ERROR` and one `fieldErrors` entry per failure, each with the path `/zones/features/{index}` of the failing Zone and the failure code, and SHALL persist nothing.
7. IF a Zone polygon is not a valid GeoJSON Polygon with closed rings of at least 4 positions, THEN THE Zone_Validator SHALL report code `INVALID_POLYGON` for that Zone.
8. IF a Zone polygon ring self-intersects, THEN THE Zone_Validator SHALL report code `SELF_INTERSECTING` for that Zone.
9. IF any position of a Zone polygon lies outside `SERVICE_REGION_BBOX_WGS84`, THEN THE Zone_Validator SHALL report code `OUTSIDE_SERVICE_REGION` for that Zone.
10. IF an Internal_Zone polygon does not lie inside the study area Axis_Aligned_Box, THEN THE Zone_Validator SHALL report code `INTERNAL_ZONE_OUTSIDE_STUDY_AREA` for that Zone.
11. IF the interior of a Surrounding_Zone polygon intersects the study area Axis_Aligned_Box, THEN THE Zone_Validator SHALL report code `SURROUNDING_ZONE_INSIDE_STUDY_AREA` for that Zone.
12. IF a Gateway_Edge `edgeId` of a Surrounding_Zone is absent from the Network_Id_Index, THEN THE Zone_Validator SHALL report code `GATEWAY_EDGE_UNKNOWN` with the `edgeId`.
13. IF a Gateway_Edge of a Surrounding_Zone lies farther from the ring of the study area Axis_Aligned_Box than the Gateway_Tolerance, THEN THE Zone_Validator SHALL report code `GATEWAY_EDGE_NOT_ON_BOUNDARY` with the `edgeId`.
14. IF two Zones share a `zoneId`, or two Zones share a name after Unicode NFC normalization and case folding, THEN THE Zone_Validator SHALL report code `DUPLICATE_ZONE_ID` or `DUPLICATE_ZONE_NAME` for the second Zone.
15. IF the FeatureCollection holds more than `MAX_ZONES` Zones (proposed 40), THEN THE Zone_Validator SHALL report code `TOO_MANY_ZONES` with path `/zones/features`.
16. IF an Internal_Zone has no Zone_Member_Edge, or a Surrounding_Zone has no Gateway_Edge, THEN THE Zone_Validator SHALL report code `ZONE_HAS_NO_EDGES` for that Zone.
17. THE Zone_Validator SHALL report every failure of every Zone in one call, not only the first.
18. WHEN the Zone_Validator passes, THE Zone_Set_Service SHALL set the source and sink edges of each Internal_Zone to the Zone_Member_Edges returned by the Zone_Edge_Deriver, and the source and sink edges of each Surrounding_Zone to its Gateway_Edges.
19. WHEN the edges are derived, THE Taz_Writer SHALL write `zones.taz.xml` with one `taz` element per Zone whose `id` is the `zoneId`, listing the Zone's edges as `tazSource` and `tazSink` elements with weight 1, with Zones sorted by `zoneId` and edges sorted by `edgeId`, and with no timestamp, host name or absolute path.
20. IF `parentZoneSetRevisionId` is not `null` and names no Zone_Set_Pointer of the same study area, THEN THE Zone_Set_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/parentZoneSetRevisionId`.
21. WHEN validation passes, THE Zone_Set_Service SHALL assign a server-generated `zoneSetRevisionId` with prefix `zones-` and write `zones.geojson`, `zones.taz.xml` and then the Zone_Set_Manifest to the Artifact_Bucket at Key_Builder keys under the zone set revision prefix, each with the `If-None-Match: *` precondition.
22. WHEN all three uploads succeed, THE Zone_Set_Service SHALL write the Zone_Set_Pointer with `status` `READY` and `networkRevisionId` equal to the study area `networkRevisionId`, using a conditional write that requires no existing item with the same `zoneSetRevisionId`, and return HTTP 201 with the Zone_Set_Pointer body.
23. WHEN an Admin saves an edit of an existing zone set revision, THE Zone_Set_Service SHALL create a new zone set revision with `parentZoneSetRevisionId` set to the edited revision and leave the edited revision's objects and Zone_Set_Pointer byte-identical.
24. THE Zone_Set_Service SHALL expose no route that updates or deletes a Zone_Set_Pointer or a zone set revision object; the only deletion path is the whole-project cascade of Requirement 29.
25. WHEN a zone set creation request repeats an `Idempotency-Key` with an identical body, THE Zone_Set_Service SHALL return the original response and create no second zone set revision (Requirement 12).
26. THE Zone_Set_Service SHALL keep each Zone_Set_Pointer under 400KB by storing Zone polygons and edge lists only in S3.
27. WHEN a user whose Caller_Role holds `project.view` sends `GET /projects/{projectId}/areas/{areaId}/zone-sets` for a Visible_Project, THE Zone_Set_Service SHALL return the Zone_Set_Pointers of the study area with a `Query` on the Projects_Table, in descending `createdAt` order, paged with a `limit` from 1 to 50.
28. WHEN a user whose Caller_Role holds `project.view` sends `GET /projects/{projectId}/areas/{areaId}/zone-sets/{zoneSetRevisionId}` for a Visible_Project, THE Zone_Set_Service SHALL return the Zone_Set_Pointer and the Zone_Set_Manifest, so that Admin, Scenario Admin, Scenario Runner and 3D Player members all read the zones.
29. WHEN a user whose Caller_Role holds `project.view` requests the `zonesGeojson` or `zonesTaz` artifact of a zone set revision of a Visible_Project, THE Artifact_Access_Service SHALL return a presigned URL under Requirement 15, with `zonesGeojson` and `zonesTaz` added to the artifact role allowlist.
30. WHEN the Orphan_Sweeper runs, THE Orphan_Sweeper SHALL treat an object older than 24 hours under a zone set revision prefix with no Zone_Set_Pointer as an orphan under Requirement 14.
31. FOR ALL generated Zone_Sets over generated Axis_Aligned_Boxes and generated edge polylines, THE Zone_Edge_Deriver SHALL return exactly the edges that a brute-force check finds to lie entirely inside each Internal_Zone polygon, and every returned edge SHALL lie inside its polygon (model-based property test, fast-check in `packages/geospatial`, default budget of 100 examples).
32. FOR ALL Zone_Sets that the Zone_Validator accepts in the generators of criterion 31, every Gateway_Edge SHALL lie within the Gateway_Tolerance of the study area box ring, every Internal_Zone SHALL lie inside the box, every Surrounding_Zone interior SHALL be disjoint from the box, and every Zone SHALL have at least one source or sink edge (property test, same generators and budget).
33. FOR ALL generated Zone_Sets that are valid except for exactly one injected defect from criteria 7 to 16, THE Zone_Validator SHALL report the code that criterion assigns to the defect (property test, same generators and budget).
34. FOR ALL validated Zone_Sets in the generators of criterion 31, parsing the Taz_Writer output with the Taz_Parser SHALL return the same `zoneId` set and the same source and sink edge sets as the validated Zone_Set, and writing the same Zone_Set twice SHALL produce byte-identical `zones.taz.xml` (round-trip property test, same generators and budget).

### Requirement 27: Demand inputs and demand revision request API (REQ-GEOSPATIAL-PERSISTENCE-27, P0)

**User Story:** As an Admin or Scenario Admin, I want to save Traffic_Inputs, an OD_Matrix and a Time_Profile for a zone set and get a new synthetic demand revision, so that I can change the assumed traffic without touching any saved patch set (D-14).

#### Acceptance Criteria

1. WHEN a user whose Caller_Role holds `demand.edit` sends `POST /projects/{projectId}/demand-builds` for a Visible_Project with an `Idempotency-Key` header and a body holding `zoneSetRevisionId`, `trafficInputs`, `odMatrix`, an optional `timeProfile` and `seed`, THE Demand_Input_Service SHALL validate the body against the demand inputs request Contract derived from the Demand_Request Contract before any other processing.
2. IF the Authorizer denies `demand.edit` to the Caller_Role of a member of a Visible_Project, THEN THE Demand_Input_Service SHALL return HTTP 403 with code `FORBIDDEN` and write no item or object.
3. IF the body contains a `projectId`, `networkRevisionId`, `demandRevisionId`, `status` or `synthetic` field, THEN THE Demand_Input_Service SHALL reject the request with HTTP 400 and code `VALIDATION_ERROR`, so that the server sets these values and demand stays labeled synthetic.
4. IF `zoneSetRevisionId` names no Zone_Set_Pointer with `status` `READY` in the path project, THEN THE Demand_Input_Service SHALL reject the request with HTTP 409 and code `ZONE_SET_NOT_READY`, with a message identical for a nonexistent zone set revision and one of another project.
5. WHEN the request passes validation, THE Demand_Input_Service SHALL build the Demand_Request from the path `projectId`, the Zone_Set_Pointer `networkRevisionId`, the request body and the `correlationId`.
6. WHEN the Demand_Request is built, THE Demand_Input_Service SHALL write the Demand_Request as an inputs object to the Artifact_Bucket with the `If-None-Match: *` precondition, then write a Demand_Build item with `status` `PENDING`, a server-generated `demandBuildId` and `createdBy` set to the Caller_Subject.
7. WHEN the Demand_Build item is written, THE Demand_Input_Service SHALL start the Demand_Builder with the inputs object key and the `correlationId`, and return HTTP 202 with the Demand_Build body, `synthetic` `true` and `dataLabel` `SYNTHETIC_DEMAND`.
8. IF the Demand_Builder cannot be started, THEN THE Demand_Input_Service SHALL set the Demand_Build `status` to `FAILED` with `failure.code` `SERVICE_UNAVAILABLE` and return HTTP 503 with code `SERVICE_UNAVAILABLE`.
9. WHEN the Demand_Builder reports a `READY` Demand_Pointer, THE Demand_Input_Service SHALL set the Demand_Build `status` to `READY` and its `demandRevisionId` in one conditional write that requires `status` `PENDING` or `BUILDING`.
10. WHEN the Demand_Builder returns an existing `demandRevisionId` for an equal Input_Fingerprint, THE Demand_Input_Service SHALL set the Demand_Build `status` to `READY` with that existing `demandRevisionId`.
11. IF the Demand_Builder reports a failure, THEN THE Demand_Input_Service SHALL set the Demand_Build `status` to `FAILED` with `failure.code` equal to the Demand_Builder error code (for example `OD_UNKNOWN_ZONE`, `OD_BUS_NOT_ALLOWED`, `TRAFFIC_INPUT_NOT_GATEWAY`, `ZONE_HAS_NO_SOURCE` or `DEMAND_UNROUTABLE_THRESHOLD`) and `failure.retryable`, so that a failed build is shown as failed.
12. WHEN a user whose Caller_Role holds `project.view` sends `GET /projects/{projectId}/demand-builds/{demandBuildId}` for a Visible_Project, THE Demand_Input_Service SHALL return the Demand_Build with its `status`, `demandRevisionId` or `failure`, `synthetic` `true` and `dataLabel` `SYNTHETIC_DEMAND`, so that every member role reads the status.
13. WHEN a user whose Caller_Role holds `project.view` sends `GET /projects/{projectId}/demand-revisions?zoneSetRevisionId={zoneSetRevisionId}` for a Visible_Project, THE Demand_Input_Service SHALL return the `READY` Demand_Pointers of that zone set revision with `demandRevisionId`, `networkRevisionId`, `zoneSetRevisionId`, `synthetic` and `dataLabel`, paged with a `limit` from 1 to 50.
14. THE Demand_Input_Service SHALL write no `Scenario` item, `ScenarioVersion` item or `interventions.json` object when it accepts demand inputs or updates a Demand_Build.
15. WHEN a user whose Caller_Role holds `demand.edit` sends `POST /projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}/demand-switch` for a Visible_Project with an `Idempotency-Key` header and a body `{ "expectedHeadVersionId", "demandRevisionId" }`, THE Demand_Input_Service SHALL create a new scenario version through the Version_Service write path of Requirements 4, 5 and 13 with `parentVersionId` equal to `versionId`, an `interventions.json` byte-identical to the parent's, the requested `demandRevisionId`, and a Demand_Switch with `fromDemandRevisionId` equal to the parent's `demandRevisionId` and `selectedBy` set to the Caller_Subject.
16. IF the demand switch `demandRevisionId` equals the parent version's `demandRevisionId`, THEN THE Demand_Input_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/demandRevisionId` and code `DEMAND_REVISION_UNCHANGED`.
17. IF the demand switch `demandRevisionId` has no `READY` Demand_Pointer whose `networkRevisionId` equals the scenario `networkRevisionId`, THEN THE Demand_Input_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/demandRevisionId`.
18. IF a request to `POST /projects/{projectId}/scenarios/{scenarioId}/versions` names a `demandRevisionId` that differs from the parent version's `demandRevisionId`, THEN THE Version_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/demandRevisionId` and code `DEMAND_SWITCH_REQUIRED`, so that a demand change happens only through the explicit demand switch (A-27).
19. FOR ALL generated sequences of version saves and demand switches over one scenario, every scenario version SHALL either carry the `demandRevisionId` of its parent and no Demand_Switch, or carry a Demand_Switch whose `fromDemandRevisionId` equals the parent's `demandRevisionId` and whose `toDemandRevisionId` equals its own, and every demand switch version SHALL have an `interventionsChecksum` equal to its parent's (model-based property test, fast-check against an in-memory DynamoDB model, default budget of 100 examples).
20. WHEN a user whose Caller_Role holds `project.view` sends `GET /projects/{projectId}/demand-revisions/{demandRevisionId}` for a Visible_Project, THE Demand_Input_Service SHALL return the Demand_Pointer with `demandRevisionId`, `networkRevisionId`, `zoneSetRevisionId`, `synthetic` and `dataLabel` `SYNTHETIC_DEMAND`, so that the `2d-editor` resolves the Active_Zone_Set of a loaded scenario version from its `demandRevisionId` (A-31).
21. IF the `demandRevisionId` of a `GET /projects/{projectId}/demand-revisions/{demandRevisionId}` request has no Demand_Pointer in the path project, THEN THE Demand_Input_Service SHALL return HTTP 404 with code `NOT_FOUND` and a message identical for a nonexistent demand revision and one of another project.
22. WHEN a user whose Caller_Role holds `project.view` requests the `odInputs` artifact of a demand revision of a Visible_Project, THE Artifact_Access_Service SHALL return a presigned URL under Requirement 15 criterion 8.
23. FOR ALL generated sequences of scenario creations, version saves and demand switches, the Demand_Pointer of every scenario version's `demandRevisionId` SHALL hold a `zoneSetRevisionId` that names a `READY` Zone_Set_Pointer whose `networkRevisionId` equals the scenario version's `baseNetworkRevisionId` (model-based property test, fast-check against an in-memory DynamoDB model, default budget of 100 examples).

### Requirement 28: Zona Río zone set fixture (REQ-GEOSPATIAL-PERSISTENCE-28, P0)

**User Story:** As a development agent in another spec, I want a small committed zone set for the Zona Río reference network, so that demand, editor and end-to-end tests run on real zones without a live API call.

#### Acceptance Criteria

1. THE Zona_Rio_Zone_Fixture SHALL contain `zones.geojson`, `zones.taz.xml`, the Zone_Set_Manifest as `manifest.json`, and a `SHA256SUMS` file listing the SHA-256 of every other file in `fixtures/zona-rio/zones/`.
2. THE Zona_Rio_Zone_Fixture `manifest.json` SHALL validate against the zone set manifest Contract, carry a fixed `zoneSetRevisionId` with prefix `zones-` and `parentZoneSetRevisionId` `null`, and reference the `networkRevisionId` of the reference network build of Requirement 19 criterion 5.
3. THE Zona_Rio_Zone_Fixture SHALL contain at least 2 Internal_Zones and at least 3 Surrounding_Zones, including Surrounding_Zones named Zona Centro, Otay and San Ysidro / El Chaparral border crossing, each Surrounding_Zone with at least one Gateway_Edge.
4. WHEN `pnpm --filter @simtj/geospatial test` runs, THE Zone_Validator SHALL accept the fixture `zones.geojson` against the reference network build and the Fixture_Boundary box with no failure.
5. WHEN `pnpm --filter @simtj/geospatial test` runs, THE fixture test SHALL regenerate `zones.taz.xml` with the Zone_Edge_Deriver and the Taz_Writer and fail if the regenerated bytes differ from the committed file, printing both checksums.
6. WHEN `pnpm --filter @simtj/geospatial test` runs, THE fixture checksum test SHALL fail if any file's SHA-256 differs from the fixture `SHA256SUMS`.
7. THE Zona_Rio_Zone_Fixture SHALL total less than 1 MB across all files.
8. THE Zona_Rio_Zone_Fixture SHALL contain no personal data, and IF a Zone polygon is traced from OSM data, THEN the fixture `ATTRIBUTION.md` SHALL state ODbL-1.0 and `© OpenStreetMap contributors`.
9. THE Zona_Rio_Demand_Fixture of `synthetic-demand` SHALL reference the fixture `zoneSetRevisionId`, and changes to `fixtures/zona-rio/zones/` SHALL merge only through `geo-agent` PRs under Requirement 19 criterion 6.

### Requirement 29: Admin project deletion with cascade (REQ-GEOSPATIAL-PERSISTENCE-29, P0)

**User Story:** As an Admin, I want to delete a project together with everything stored for it, so that retired or test projects leave no live data behind, with noncurrent object versions kept only for the lifecycle recovery window, and `integrated-e2e` can clean up after each run (G6).

#### Acceptance Criteria

1. WHEN a user whose Caller_Role holds `project.delete` sends `DELETE /projects/{projectId}` for an existing project that has no Project_Deletion_Record, THE Project_Deletion_Service SHALL, in one DynamoDB transaction, write a Project_Deletion_Record with `status` `DELETING`, `requestedBy` set to the Caller_Subject, `startedAt` set server-side and the `correlationId`, and set `deleting` `true` on the `Project` item with a condition that the `Project` item exists.
2. WHEN the transaction of criterion 1 commits, THE Project_Deletion_Service SHALL start the Project_Deletion_Worker with the `projectId` and the `correlationId`, and return HTTP 202 with the Project_Deletion_Record validated against the project deletion Contract.
3. IF the Authorizer denies `project.delete` to the Caller_Role of a member of a Visible_Project, THEN THE Project_Deletion_Service SHALL return HTTP 403 with code `FORBIDDEN` and write no item.
4. IF the project has any run whose status is `CREATED`, `VALIDATING`, `QUEUED`, `PREPARING`, `RUNNING` or `FINALIZING`, THEN THE Project_Deletion_Service SHALL return HTTP 409 with code `PROJECT_HAS_ACTIVE_RUNS` and write no item.
5. WHEN `DELETE /projects/{projectId}` arrives for a project whose Project_Deletion_Record has `status` `DELETING` and is non-stale under criterion 23, THE Project_Deletion_Service SHALL return HTTP 202 with the stored Project_Deletion_Record and start no second Project_Deletion_Worker.
6. WHERE the Caller_Role is Admin, WHEN `DELETE /projects/{projectId}` arrives for a `projectId` whose Project_Deletion_Record has `status` `DELETED`, THE Project_Deletion_Service SHALL return HTTP 200 with the stored Project_Deletion_Record and write no item.
7. WHEN `DELETE /projects/{projectId}` arrives for a project whose Project_Deletion_Record has `status` `FAILED`, THE Project_Deletion_Service SHALL set the record `status` to `DELETING` with a conditional write that requires `status` `FAILED`, start the Project_Deletion_Worker, and return HTTP 202.
8. WHEN a user whose Caller_Role holds `project.delete` sends `GET /projects/{projectId}/deletion`, THE Project_Deletion_Service SHALL return the Project_Deletion_Record with its `status`, its `deletedObjectCount` and `deletedItemCount` when `status` is `DELETED`, and its `failure` object when `status` is `FAILED`.
9. IF neither a `Project` item nor a Project_Deletion_Record exists for the path `projectId`, THEN THE Project_Deletion_Service SHALL return HTTP 404 with code `NOT_FOUND` for `DELETE /projects/{projectId}` and `GET /projects/{projectId}/deletion`.
10. WHILE a `Project` item has `deleting` `true`, THE Api_Service SHALL return HTTP 404 with code `NOT_FOUND` for every route of that project other than `DELETE /projects/{projectId}` and `GET /projects/{projectId}/deletion`, with the message of Requirement 6 criterion 7, and SHALL leave the project out of every `GET /projects` response.
11. WHEN the Project_Deletion_Worker runs, THE Project_Deletion_Worker SHALL pass the listed S3 keys and DynamoDB item keys through the Deletion_Target_Selector and delete only the keys the Deletion_Target_Selector returns.
12. WHEN the Project_Deletion_Worker runs, THE Project_Deletion_Worker SHALL delete every item of the Project_Item_Set other than the `Project` item and the Project_Deletion_Record first, then the current version of every Artifact_Bucket object under the prefix `projects/{projectId}/`, then the `Project` item.
13. WHERE the Artifact_Bucket has versioning enabled, THE Project_Deletion_Worker SHALL delete the current object versions under the prefix `projects/{projectId}/` with `DeleteObject` calls that name no `VersionId`, so that the noncurrent versions expire under the Artifact_Bucket lifecycle rule after 30 days in dev and 90 days in demo, which is the accidental-delete recovery window (A-35).
14. THE Project_Deletion_Worker SHALL list the Project_Item_Set only with `GetItem` and `Query` calls under Requirement 17, and the Artifact_Bucket objects only with `ListObjectsV2` calls on the prefix `projects/{projectId}/`.
15. WHEN every delete call of criterion 12 has succeeded, THE Project_Deletion_Worker SHALL list the Project_Item_Set and the current objects under the prefix again, and WHEN both listings are empty, THE Project_Deletion_Worker SHALL set the Project_Deletion_Record `status` to `DELETED` with `finishedAt`, `deletedObjectCount`, `deletedItemCount` and `expiresAt` 30 days after `finishedAt`.
16. IF the second listing of criterion 15 finds any remaining item or object, THEN THE Project_Deletion_Worker SHALL repeat criteria 12 and 15, up to 3 passes in total.
17. IF a delete call still fails after the retries of the AWS SDK, the third pass of criterion 16 finds a remaining item or object, or the worker runs longer than the Limits_Parameter `maxProjectDeletionSeconds` (proposed 900), THEN THE Project_Deletion_Worker SHALL set the Project_Deletion_Record `status` to `FAILED` with a `failure` object holding a stable `code` and `retryable`, and SHALL leave `deleting` `true` on the `Project` item when the item still exists.
18. THE Project_Deletion_Worker SHALL write structured logs with `projectId`, `correlationId`, pass number, deleted object and item counts, `durationMs`, `outcome` and `errorCode`, and SHALL omit S3 keys, member emails and request bodies.
19. FOR ALL generated sets of S3 keys and DynamoDB item keys spread over several projects, including project IDs that are string prefixes of one another, keys of the form `projects/{projectId}` with no trailing slash, and items in the `PROJECT#`, `SCENARIO#`, `PROPOSAL#` and other child partitions, THE Deletion_Target_Selector SHALL return exactly the keys that a reference model assigns to the target `projectId`, and SHALL return no key that the reference model assigns to another project (model-based property test, fast-check in `services/api`, default budget of 100 examples).
20. FOR ALL generated target `projectId` values and key sets of criterion 19, applying the Deletion_Target_Selector to its own output SHALL return the same keys (idempotence property, same generators and budget).
21. FOR ALL generated multi-project states of in-memory DynamoDB and S3 models, with faults injected after any delete call and the deletion then restarted under criterion 7, WHEN the Project_Deletion_Record reaches `DELETED`, the models SHALL hold no item and no current object version of the deleted project, and every item and every object version of every other project SHALL be byte-identical to its state before the deletion (model-based property test, fast-check, default budget of 100 examples).
22. WHEN `integrated-e2e` cleanup deletes a test project through `DELETE /projects/{projectId}` and polls `GET /projects/{projectId}/deletion` until `DELETED`, THE Project_Deletion_Worker SHALL have left no current object version under `projects/{projectId}/` in the Artifact_Bucket and no item of the Project_Item_Set in any table, verified by an integration test.
23. WHEN `DELETE /projects/{projectId}` arrives for a project whose Project_Deletion_Record has `status` `DELETING` and a `startedAt` older than 3 × the Limits_Parameter `maxProjectDeletionSeconds`, THE Project_Deletion_Service SHALL treat the record as stale, set `startedAt` to the current server time and `correlationId` to the request `correlationId` with a conditional write that requires `status` `DELETING` and the stored stale `startedAt`, start the Project_Deletion_Worker, and return HTTP 202 with the updated Project_Deletion_Record.
24. IF the conditional write of criterion 23 fails because another request has already restarted the deletion, THEN THE Project_Deletion_Service SHALL return HTTP 202 with the stored Project_Deletion_Record and start no second Project_Deletion_Worker.
25. WHEN `GET /projects/{projectId}/deletion` is sent for a project whose Project_Deletion_Record is stale under criterion 23, THE Project_Deletion_Service SHALL return the record with `status` `DELETING` as stored, so that the Admin sees that the deletion has not finished and can repeat `DELETE /projects/{projectId}`.

## Assumptions and open decisions

- **A-01 Study area status values.** `docs/DATA_MODEL.md` names only `READY` and the `data-contracts` `StudyArea` Contract defers to it. This spec uses `PENDING → PREPARING → VALIDATING → READY`, plus `FAILED`. `data-contracts` must add these values and the `failure` object (`code`, `reasons[]` with `reason`, `ids`, `count`) before implementation.
- **A-02 Preparation compute.** No spec provisions compute for netconvert. This spec assumes the Network_Preparer runs as a Fargate ARM64 task that reuses the SUMO image from `simulation-lifecycle` with a preparation entrypoint, so the netconvert version matches the run engine. That needs a Request_Register entry to `infrastructure-security` (task definition, role with `s3:PutObject` on `projects/*/areas/*`, `dynamodb:UpdateItem` on the Projects_Table) and agreement from `simulation-agent` on the entrypoint. Confirm.
- **A-03 Python code location.** netconvert, sumolib and shapely are Python or native tools, but `packages/geospatial` is a TypeScript package in `repo-scaffold`. This spec assumes a Python subproject at `packages/geospatial/prep/` joins the uv workspace, which changes the root `pyproject.toml` owned by `repo-scaffold`. Confirm, or move the preparer elsewhere.
- **A-04 New Limits_Parameters.** `maxNetworkEdges` (default 20,000) and `maxPreparationSeconds` (default 900) do not exist yet. They need a Request_Register entry. The defaults are guesses until Requirement 21 measures the fixture.
- **A-05 New S3 keys.** `conversion-settings.json`, `id-mapping.json`, `network-id-index.json` and `feature-index.json` under the network revision prefix are absent from `docs/DATA_MODEL.md`. `data-contracts` must add them to the Key_Builder.
- **A-06 Error codes inside fieldErrors.** `OUTSIDE_FIXTURE_BOUNDARY`, `AREA_TOO_LARGE`, `SELF_INTERSECTING` and `NOT_A_BOX` are `fieldErrors[].code` values under the top-level code `VALIDATION_ERROR`, so the `ErrorEnvelope` enum is unchanged. The Zone_Validator codes of Requirement 26 (`INVALID_POLYGON`, `SELF_INTERSECTING`, `OUTSIDE_SERVICE_REGION`, `INTERNAL_ZONE_OUTSIDE_STUDY_AREA`, `SURROUNDING_ZONE_INSIDE_STUDY_AREA`, `GATEWAY_EDGE_UNKNOWN`, `GATEWAY_EDGE_NOT_ON_BOUNDARY`, `DUPLICATE_ZONE_ID`, `DUPLICATE_ZONE_NAME`, `TOO_MANY_ZONES`, `ZONE_HAS_NO_EDGES`) and `DEMAND_REVISION_UNCHANGED` and `DEMAND_SWITCH_REQUIRED` of Requirement 27 are also `fieldErrors[].code` values. Topology reason codes live on `StudyArea.failure`, not in the Error_Envelope.
- **A-07 Version numbering under branching.** Version numbers are per scenario and monotonic across all branches, so V3 branched from V1 gets `v000003`. `headVersionId` is the latest created version, not a branch tip. Confirm that the 2d-editor UI is satisfied with one head per scenario.
- **A-08 Demand revision lookup.** Requirement 4 criterion 5 assumes `synthetic-demand` stores its manifest at a Key_Builder key derivable from `projectId` and `demandRevisionId`, readable by the Api_Service.
- **A-09 Spatial lookup runs client-side.** The Spatial_Lookup is a pure function the 2D editor imports with a Feature_Index fetched by presigned URL. No lookup API route exists. Confirm with `map-editor-agent`.
- **A-10 Buffer and projection defaults.** `bufferMeters` 300 and EPSG:32611 are defaults chosen for Zona Río; both are recorded per revision and can change without a contract change.
- **A-11 Adding members by user ID or email.** The requested routes key members by `userSub`, but Admins know email addresses. This spec adds `POST /projects/{projectId}/members` with `{ "userSub" }` or `{ "email" }` that resolves the target through Cognito `ListUsers` and then behaves like `PUT`. Under D-03 every user exists in the pool from the moment the Allowlist_Service creates them, so no prior sign-in is needed; an unknown, role-less or disabled user gets `404 USER_NOT_ALLOWLISTED`.
- **A-12 Permission for scenario creation.** The Permission_Matrix lists `scenario.create` and `scenarioVersion.save` with the same grants. Per the D-06 change request, scenario creation checks `scenarioVersion.save`. If `data-contracts` keeps `scenario.create` as a separate Permission, scenario creation checks `scenario.create` instead; the allowed roles are the same.
- **A-13 Table and IAM requests to `infra-agent`.** Request_Register entries are needed for: the Member_Index GSI on the Projects_Table; changing the GSI1 partition value for projects from `OWNER#<sub>` to `PROJECTS` (the `infrastructure-security` Metadata_Stack requirement and `docs/DATA_MODEL.md` name `OWNER#<sub>`); `cognito-idp:ListUsers` on the user pool ARN for the Membership_Service role; for the Allowlist_Service role, `cognito-idp:ListUsers`, `ListUsersInGroup`, `AdminGetUser`, `AdminCreateUser`, `AdminAddUserToGroup`, `AdminRemoveUserFromGroup`, `AdminListGroupsForUser`, `AdminDisableUser`, `AdminEnableUser` and `AdminUserGlobalSignOut` on the user pool ARN only; the `/admin/users` routes on the HTTP API; and the Pre_Token_Trigger function wired to the user pool with no AWS API permissions beyond its log group. No `identitystore:*` or SAML permission is requested.
- **A-14 `createdBy` shapes.** `Project.createdBy` is the creating Admin's `sub` string (REQ-DATA-CONTRACTS Project Contract). `ScenarioVersion.createdBy` is an object with `kind` `USER` or `AI_APPROVED`, matching `ai-planning-agent` Requirement 5. `data-contracts` must define this union; `ownerId` is removed from every Contract this spec uses.
- **A-15 Proposal lookup.** Amended after design (2026-10-31): the Approval_Endpoint reads the Proposal_Pointer at `PK` `PROPOSAL#<proposalId>` / `SK` `META` (planning design PA-4), which replaces the design's `PROJECT#<projectId>` / `PROPOSAL#<proposalId>` key (GP-16) so the planning worker's write can be granted with `LeadingKeys` `PROPOSAL#*`. The pointer carries `projectId`, so a pointer of another project returns the same 404 as a missing one (Requirement 23 criterion 2).
- **A-16 Pre token trigger ownership.** The `data-contracts` out-of-scope list assigns the trigger to `infrastructure-security`. Per this change request, the handler code lives in `services/api` (this spec) and `infrastructure-security` owns only its provisioning and wiring. `data-contracts` and `infrastructure-security` should update their text to match.
- **A-17 E2E identity roles.** Under D-03 the `integrated-e2e` test identities are ordinary native Cognito users in Role_Groups, and Requirement 24 treats them like every other user. This assumes `infrastructure-security` provisions the four Role_Groups as CDK resources, replacing REQ-INFRASTRUCTURE-SECURITY-14 criterion 38 (no `UserPoolGroup` resource). Confirm with `infra-agent` and `integration-owner`.
- **A-18 Project delete route.** Amended after design (2026-10-31): superseded by G6. Requirement 29 adds the Admin-only `DELETE /projects/{projectId}` under `project.delete`, a cascade that removes the immutable scenario versions, network revisions and every other item and object of the project. Immutability still holds inside a live project; deletion removes the whole project only.
- **A-19 Withdrawn.** Superseded by the D-03 change; the Pre_Token_Trigger makes no network call.
- **A-20 New Permission `admin.users.manage`.** Requirement 25 needs a Permission granted to Admin only. It is absent from the Permission_Matrix; `data-contracts` and `docs/ACCESS_CONTROL.md` must add the row before implementation.
- **A-21 New error codes.** `USER_NOT_ALLOWLISTED` (404), `ROLE_CONFLICT` (409) and `LAST_ADMIN` (409) are new top-level Error_Envelope codes. `data-contracts` must add them with `retryable` false to the Contract_Constants table.
- **A-22 Allowlist pages through Cognito.** `GET /admin/users` pages with the Cognito `ListUsers` pagination token wrapped in the opaque cursor, so the maximum `limit` is the Cognito page size of 60. Each page needs the role of each user, which costs one group lookup per user or one `ListUsersInGroup` pass per Role_Group; the design picks one.
- **A-23 D-14 traffic demand model.** Decision D-14 (2026-10-31) makes the study area an axis-aligned box inside the Fixture_Boundary rectangle, adds Admin-drawn Zone_Sets (Internal_Zones and Surrounding_Zones linked to Gateway_Edges), and replaces `randomTrips.py` with OD_Matrix, `od2trips` and `duarouter` in `synthetic-demand`. D-14 is not yet in the D-01 to D-12 register in `docs/AIDLC_SPEC_MAP.md`; the owner of `docs/` must add it there and in `product.md` before implementation. All demand stays synthetic. Ownership under D-14: the zone drawing UI, box selection UI and OD table belong to `2d-editor`; the Demand_Builder belongs to `synthetic-demand`; the Contracts and the Permissions `zones.manage` and `demand.edit` belong to `data-contracts`; the comparison, including the demand comparison, belongs to `scenario-comparison`.
- **A-24 Contract and permission additions requested from `data-contracts`.** This spec needs: the `ZoneSet` creation request, `Zone`, `TrafficInput`, `OdMatrix` and zone set manifest Contracts; a demand inputs request Contract derived from the Demand_Request Contract; the Demand_Build and Demand_Switch shapes and the `demandSwitch` field on `ScenarioVersion`; the `MAX_ZONES` constant (proposed 40); the `zones-` prefix; Key_Builder functions for zone set revision objects and for demand inputs objects; the artifact roles `zonesGeojson` and `zonesTaz`; the top-level codes `NETWORK_NOT_READY` and `ZONE_SET_NOT_READY` already used by `synthetic-demand`; and the Permissions `zones.manage` (Admin only) and `demand.edit` (Admin and Scenario Admin; Scenario Runner and 3D Player read only) in the Permission_Matrix and `docs/ACCESS_CONTROL.md`. All of this merges before implementation.
- **A-25 Pending demand revision.** `synthetic-demand` assigns the `demandRevisionId` only when a build succeeds (its Requirement 1 criterion 9) and deduplicates by Input_Fingerprint, so the API cannot return a `demandRevisionId` at request time. This spec returns the pending demand revision as a Demand_Build item with its own `demandBuildId`. The `demandBuildId` prefix is not in `docs/DATA_MODEL.md`; `data-contracts` must pick it (proposed `dbuild-`). Both specs are owned by `geo-agent`; confirm.
- **A-26 Zone edge rule.** D-14 says an Internal_Zone's edges are "the network edges inside the polygon". This spec reads that as edges whose entire polyline lies inside the polygon, counting only vehicle-permitted edges. Edges that cross a Zone polygon boundary belong to no Internal_Zone. D-14 does not say whether Internal_Zones may overlap; this spec does not reject overlaps, so one edge can belong to two Zones. Confirm both.
- **A-27 Explicit demand switch.** A scenario version references one `demandRevisionId`, and scenario versions are immutable. This spec makes "choosing a different demand revision" a demand switch route that creates a new scenario version with the parent's patch set unchanged and a recorded Demand_Switch. A normal version save keeps the parent's `demandRevisionId` (Requirement 27 criterion 18), which narrows Requirement 4 criterion 1. This lets `scenario-comparison` identify a demand comparison (same network revision and `interventionsChecksum`, different `demandRevisionId`). Confirm with `map-editor-agent` and `comparison-agent`, and confirm whether the switch should also require `scenarioVersion.save`.
- **A-28 Gateway_Tolerance.** D-14 says gateway edges "touch the boundary" without a distance. This spec proposes 15 metres, the default Spatial_Lookup tolerance, recorded in each Zone_Set_Manifest. Confirm, and confirm whether it should be a Contract constant.
- **A-29 Demand_Builder start.** The Demand_Input_Service starts the Demand_Builder on the host chosen in `synthetic-demand` A-01. Starting it needs a Request_Register entry to `infrastructure-security` (for example `ecs:RunTask` or `states:StartExecution` for the Api_Service role, and a completion event the Demand_Input_Service receives).
- **A-30 Zone set key layout.** This spec assumes zone set revision objects live under `projects/{projectId}/areas/{areaId}/zones/{zoneSetRevisionId}/` and Zone_Set_Pointers under `PK` `PROJECT#<projectId>` and `SK` `ZONESET#<areaId>#<zoneSetRevisionId>`, listed with `begins_with(SK, ZONESET#<areaId>#)` under Requirement 17. `data-contracts` and `docs/DATA_MODEL.md` must confirm.
- **A-31 Study area context for the editor.** These criteria close `2d-editor` A-15, A-16 and A-17: Requirement 1 criterion 12 (`GET /projects/{projectId}/areas/{areaId}`), Requirement 1 criteria 13 to 16 (`GET /fixture-boundary`, the shared Geodesic_Area_Function and Axis_Aligned_Box check), Requirement 15 criteria 8 to 10 (`odInputs`, `zonesGeojson` and `zonesTaz` in the artifact role allowlist), and Requirement 27 criteria 20 to 23 (the Demand_Pointer route that exposes `zoneSetRevisionId`). This spec exposes `zoneSetRevisionId` through the Demand_Pointer, not as a new `ScenarioVersion` field, so the `ScenarioVersion` Contract is unchanged and the editor makes one extra read per loaded version. Requests to `data-contracts`: a fixture boundary response Contract (`fixtureBoundary`, `maxStudyAreaKm2`, `areaMethod`), the Area_Method value (proposed `WGS84_ELLIPSOID_GEODESIC`), a Demand_Pointer response Contract with `zoneSetRevisionId` required, and the `odInputs` role already requested by `synthetic-demand` A-02. Request to `infra-agent` through the Request_Register: the `GET /fixture-boundary` and `GET /projects/{projectId}/demand-revisions/{demandRevisionId}` routes on the HTTP API, and read access to the `maxStudyAreaKm2` Limits_Parameter for the handler that serves `GET /fixture-boundary`. `GET /fixture-boundary` is not project data, so it checks only that the caller has a Role, not project membership.
- **A-32 Error statuses follow the code table.** Amended after design (2026-10-31): Requirement 2 criterion 11 now returns HTTP 409 `NETWORK_NOT_READY` instead of 409 `VALIDATION_ERROR`, and Requirement 4 criterion 3 returns HTTP 409 `NETWORK_REVISION_MISMATCH` instead of 400, so both match `ERROR_CODE_TABLE` (design GP-3). `NETWORK_NOT_READY` joins the `data-contracts` error enum in the same amendment pass. Resolved 2026-10-31: every demand and zone set error code this spec uses takes the HTTP status that `data-contracts` assigns in `ERROR_CODE_TABLE` (its Requirement 6 criterion 8 and Requirement 24 criterion 46): `OD_UNKNOWN_ZONE`, `OD_BUS_NOT_ALLOWED`, `ZONE_HAS_NO_SOURCE` and `TRAFFIC_INPUT_NOT_GATEWAY` 400, `DEMAND_UNROUTABLE_THRESHOLD` 422, `ZONE_SET_NOT_READY` and `NETWORK_NOT_READY` 409; the Zone_Validator codes are `fieldErrors[].code` values under 400 `VALIDATION_ERROR` (`FIELD_ERROR_CODES`). A check on 2026-10-31 found no criterion in this spec that states a different status.
- **A-33 Approval merges onto the source version.** Amended after design (2026-10-31): under G1, Requirement 23 criteria 5 to 7 and 11 to 15 build the approved version from `mergeCandidateOperations(sourceOperations, candidateOperations)` (`data-contracts` Requirement 25), where a candidate operation replaces the source operation with the same `operationTargetKey`, and run `validatePatchSet` on the merged set. Before this amendment the endpoint stored the candidate operations alone, which dropped every source operation the candidate did not repeat. The approved version keeps the Source_Version `demandRevisionId`, so Requirement 27 criterion 18 holds. The checksum check of criterion 11 and the `resultChecksum` check of criterion 3 are integrity guards this amendment adds.
- **A-34 Member list reads Cognito.** Amended after design (2026-10-31): under G5, Requirement 22 criteria 10, 11 and 13 to 16 return `email`, `displayName` (Cognito `name` attribute) and `role` per member, read server-side from Cognito, and still store none of them. The Membership_Service role needs `cognito-idp:AdminGetUser` and `cognito-idp:AdminListGroupsForUser` on the user pool ARN in addition to `ListUsers` (A-13), requested through the Request_Register.
- **A-35 Project deletion scope and keys.** Amended after design (2026-10-31): G6 adds Requirement 29 and Requirement 6 criterion 11, and narrows Requirement 4 criterion 10 and Requirement 26 criterion 24 so the cascade is the only deletion path. Decisions accepted by the user (2026-10-31): refusing deletion with HTTP 409 `PROJECT_HAS_ACTIVE_RUNS` while any run is `CREATED`, `VALIDATING`, `QUEUED`, `PREPARING`, `RUNNING` or `FINALIZING` (criterion 4), so that a running task cannot write artifacts after the cascade; the project-scoped GSI `PROJECTITEMS#<projectId>` on every project-owned item in every table, so the cascade never uses `Scan`; and keeping the Project_Deletion_Record for 30 days for audit through `expiresAt` (criterion 15). S3 deletion uses lifecycle purge (accepted 2026-10-31): the Project_Deletion_Worker deletes current objects only; because the Artifact_Bucket is versioned (`infrastructure-security` Requirement 4 criterion 6), the deleted objects remain as noncurrent versions until the Artifact_Bucket lifecycle rule expires them after 30 days in dev and 90 days in demo, which is the accidental-delete recovery window. Remaining requests: (a) Proposal_Pointers, planning and evaluation request items, run items and comparison items live outside the `PROJECT#<projectId>` partition, so the `PROJECTITEMS#<projectId>` GSI is requested from `infra-agent` and from the owning specs; (b) the Project_Deletion_Record key (proposed `PK` `PROJECTDELETION#<projectId>`, `SK` `META`), the `deleting` attribute on `Project`, the project deletion response Contract, the error code `PROJECT_HAS_ACTIVE_RUNS` (409, not retryable) and the Limits_Parameter `maxProjectDeletionSeconds` are requested from `data-contracts` and `infra-agent`; (c) the worker host, the `DELETE /projects/{projectId}` and `GET /projects/{projectId}/deletion` routes and the cascade IAM (`s3:ListBucket` and `s3:DeleteObject` on `projects/*`, `dynamodb:Query` and `dynamodb:BatchWriteItem` on the project-owned tables) are requested through the Request_Register; the worker is not granted `s3:DeleteObjectVersion`; (d) request to `web-shell-auth`: the deletion confirmation copy should state that stored files stay recoverable by an operator for 30 days in dev and 90 days in demo before they expire, and that the project disappears from the app at once. The typed-name confirmation is UI-only in `web-shell-auth`; the API does not require the name. Stale deletion restart (2026-10-31, design R-15): a `DELETING` record whose `startedAt` is older than 3 × `maxProjectDeletionSeconds` is stale because its worker event failed every async retry, so Requirement 29 criteria 23 to 25 let a repeated `DELETE` restart it under a conditional write on the stale `startedAt`, while `GET` keeps reporting `DELETING` rather than a fabricated `FAILED`.
- **A-36 Base transit routes in `roads.geojson`.** Amended after design (2026-10-31): under G8, Requirement 10 criteria 9 to 13 add the `transitRoutes` foreign member, which `simulation-lifecycle` reads as the base transit route flows (its SL-5). Most OSM bus relations in Tijuana carry no `interval` tag, so `defaultHeadwayMinutes` (proposed 15) is an assumption recorded per route in the Conversion_Settings, not observed service data. `data-contracts` must add `transitRoutes` to the `roads.geojson` Contract, and `routeId` values must equal the transit route IDs of the Network_Id_Index.
- **A-37 `transitRoutes` IDs.** Amended after design (2026-10-31): this spec assumes a Base_Transit_Route `routeId` is the network revision's transit route ID derived from the OSM relation ID, listed in the Network_Id_Index. Confirm with `map-editor-agent`, whose transit operations target `routeId`.

## Risks

- **R-01 Strict topology gates may reject real Zona Río streets.** Real one-way dead ends or private roads can fall outside the largest strongly connected component. Mitigation: `maxUnreachableEdgeShare` is recorded in the Conversion_Settings, and filtering of non-public highway types is recorded in `extractionOptions`. Any non-zero tolerance must be documented in the Network_Manifest.
- **R-02 netconvert ID drift.** A different netconvert version can rename generated edges and junctions, which breaks saved operations against a rebuilt network. Mitigation: IDs are scoped to a network revision, the Id_Mapping records provenance, and a new build always gets a new `networkRevisionId`.
- **R-03 Preparation compute is unowned.** If A-02 is not agreed before Wave 2, the G2 gate cannot be met with a runtime preparation. Fallback: ship only the fixture's reference network revision (Requirement 19 criterion 5) as the single selectable study area for the demo.
- **R-04 Transaction contention on `headVersionId`.** Concurrent saves to one scenario will return `VERSION_CONFLICT` often. This is the intended behaviour, but the 2d-editor must offer a reload-and-rebase path.
- **R-05 Feature_Index size.** A large Feature_Index slows first click in the browser. Requirement 21 measures it; a tiled index is the fallback if the measured size is too large.
- **R-06 Trigger failure blocks sign-in.** Cognito fails sign-in when the Pre_Token_Trigger throws or exceeds its time limit. Mitigation: the handler makes no network call, Requirement 24 criterion 9 measures p95 below 100 ms, and the first-Admin bootstrap script guarantees one user with a Role_Group.
- **R-07 `ListUsers` quota.** Cognito `ListUsers` and admin actions have low request-rate quotas. Member additions and allowlist changes are rare Admin actions, so the risk is small; the Membership_Service and Allowlist_Service return `RATE_LIMITED` when Cognito throttles.
- **R-09 Concurrent last-Admin race.** Two Admins demoting or disabling each other at the same moment can both pass the Requirement 25 criterion 16 check, because Cognito offers no conditional write. Mitigation: the bootstrap script can recreate an Admin; the design may add a Projects_Table lock item for Admin-affecting changes.
- **R-10 Non-atomic role swap.** Cognito has no transaction across group calls, so a failure between add and remove leaves two Role_Groups. The Pre_Token_Trigger still emits the higher Role until a retry of Requirement 25 criterion 10 converges.
- **R-08 Membership removal lag.** Requirement 6 criterion 6 allows a cached membership result for up to 60 seconds, so a removed member can read the project for up to one minute. Removal never revokes an issued presigned URL, which stays valid for up to 900 seconds.
- **R-11 Member list Cognito cost.** Amended after design (2026-10-31): a 100-member page of `GET /projects/{projectId}/members` costs up to 200 Cognito admin calls, which can exceed the per-second quota of `AdminGetUser`. Mitigation: the default page is 50, Requirement 22 criterion 15 returns `RATE_LIMITED` instead of a partial page, and the design may cache Cognito lookups for the request only.
- **R-12 Deletion is irreversible.** Amended after design (2026-10-31): Requirement 29 removes immutable scenario versions and network revisions with no undo in the API. Mitigation: Admin only, typed-name confirmation in `web-shell-auth`, refusal while runs are active, a 30-day Project_Deletion_Record for audit, and an accidental-delete recovery window: the worker deletes only current object versions, so an operator can restore the S3 artifacts from noncurrent versions until the Artifact_Bucket lifecycle rule expires them after 30 days in dev and 90 days in demo (A-35). DynamoDB items are not recoverable through this window.
