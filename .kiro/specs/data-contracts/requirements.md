# Requirements Document

## Introduction

`data-contracts` defines every shape that crosses a boundary in SimTJ City: stored entities, S3 documents, API errors, MQTT events, trajectory chunks, comparison results and product agent payloads. Zod schemas in TypeScript are the single source of truth. A build step generates committed JSON Schema and Pydantic models, and shared fixtures prove that TypeScript and Python accept and reject exactly the same documents. Every later spec imports its shared types from this package instead of redeclaring them.

- **Owner:** `contracts-agent` (development agent).
- **Owned paths (per `structure.md`):** `packages/contracts/**` (`src/`, `schema/`, `python/`, `fixtures/`).
- **Also edits in the same PR (Requirement 19):** `docs/DATA_MODEL.md`, `docs/CONTRACT_EXAMPLES.md` and the "Known contract ambiguities" section of `.kiro/steering/glossary.md`, to record the losing side of each resolved ambiguity. See Assumptions A-01.
- **Consumes read-only:** `.kiro/steering/*.md`, `docs/DATA_MODEL.md`, `docs/CONTRACT_EXAMPLES.md`, `docs/AIDLC_SPEC_MAP.md` (decisions D-02, D-04, D-05, D-14), `docs/ACCESS_CONTROL.md` (decision D-06), the contract requests of `synthetic-demand` A-02, `geospatial-persistence` A-24 and A-25 and `2d-editor` A-14 and A-18 (Requirement 24), the root workspace manifests and toolchain from `repo-scaffold`.
- **Depends on:** `repo-scaffold` (gate G0).
- **AI-DLC wave:** Wave 1. **Exit gate G1:** fixtures parse identically in TS and Python; open contract ambiguities resolved.
- **Merge rule:** `packages/contracts/**` and `.kiro/steering/**` are shared files. This spec merges as one serialized PR; dependent specs rebase after it merges. Any later contract change is its own contract-change PR.

**Out of scope:**

- Applying a patch set to a SUMO network, connectivity checks and SUMO-side validation. These belong to `2d-editor` (`packages/scenario-engine`) and `simulation-lifecycle`.
- Projection math, GeoJSON topology checks and OSM import. These belong to `geospatial-persistence` (`packages/geospatial`).
- Computing comparability decisions and metric deltas from real runs. These belong to `scenario-comparison` (`services/comparison`), which is the single producer. This spec defines the shapes and invariants that producer must satisfy.
- API Gateway routes, Lambda handlers, token validation and the server-side call sites that enforce `authorize()`. These belong to `geospatial-persistence` (`services/api`) and `simulation-lifecycle` (`services/simulation`). This spec owns only the role, permission and membership shapes and the pure `authorize()` and `resolveRole()` functions (Requirement 23).
- The Cognito pre token generation trigger that reads the user's Cognito role groups, the passwordless email OTP sign-in flow, the allowlist API handlers, and the membership table. These belong to `infrastructure-security`.
- IoT topic names and topic authorization. These belong to `realtime-mqtt`.
- CI workflow files under `.github/`. These belong to `infrastructure-security`; this spec provides the drift-check command they call.
- DynamoDB table definitions and S3 bucket configuration. These belong to `infrastructure-security`.

## Glossary

- **Contracts_Package**: The pnpm workspace package `@simtj/contracts` at `packages/contracts`, including its generated outputs.
- **Zod_Schemas**: The Zod schema definitions under `packages/contracts/src`, the source of truth for every contract.
- **JSON_Schema_Output**: The JSON Schema files generated from the Zod_Schemas into `packages/contracts/schema/`, committed to git.
- **Pydantic_Models**: The Python models under `packages/contracts/python`, generated from the JSON_Schema_Output, importable as the Python package `simtj_contracts`.
- **Schema_Generator**: The `build` script of the Contracts_Package that produces the JSON_Schema_Output and the Pydantic_Models.
- **Drift_Check**: The Contracts_Package script `check:generated` that regenerates outputs into a temporary directory and compares them with the committed files.
- **Fixture_Suite**: The JSON files under `packages/contracts/fixtures/`, split into `valid/<contract>/` and `invalid/<contract>/`, plus the TS and Python tests that load them.
- **Parity_Test**: A test that runs one fixture through both the Zod_Schemas and the Pydantic_Models and compares the outcomes.
- **Contract**: One named, versioned document shape exported by the Contracts_Package, for example `PatchSet` or `ResultManifest`.
- **Strict_Object**: An object schema that rejects any property it does not declare (`.strict()` in Zod, `additionalProperties: false` in JSON Schema, `extra="forbid"` in Pydantic).
- **Wire_Name**: The camelCase field name used in JSON. Python attributes are snake_case and alias the Wire_Name.
- **schemaVersion**: The required string field on every top-level Contract document, in `MAJOR.MINOR.PATCH` form.
- **Contract_Constants**: The exported named constants holding every size, length and numeric bound used by the Zod_Schemas, mirrored as Python constants.
- **String_Length**: The length of a string wherever a requirement bounds it (stated in "characters", as a JSON Schema `maxLength` or `minLength`, or as a `MAX_*_LENGTH` constant), measured as the count of Unicode code points; a character outside the Basic Multilingual Plane (for example an emoji) counts as 1 in both languages (decision 1A, see Assumptions A-27). String_Length is defined only for Well_Formed_Strings.
- **Well_Formed_String**: A string that is well-formed Unicode, meaning a sequence of Unicode scalar values with no unpaired UTF-16 surrogate (a high surrogate U+D800 to U+DBFF not followed by a low surrogate, or a low surrogate U+DC00 to U+DFFF not preceded by a high surrogate). Every string field of a Contract is a Well_Formed_String; a JSON escape such as `"\ud800"` without its partner yields a string that is not (Requirement 20 criterion 12, see Assumptions A-27).
- **Reference_Checker**: The pure function `checkPatchSetReferences(patchSet, networkIdIndex)` in TS and Python that resolves operation targets against a network revision.
- **Network_Id_Index**: A Contract listing the edge, junction, traffic-signal and transit stop IDs that exist in one network revision.
- **Fingerprint_Function**: The pure function `computeRunFingerprint(inputs)` in TS and Python that produces a `runFingerprint`.
- **Key_Builder**: The set of pure functions in TS and Python that return S3 object keys for the layout in `docs/DATA_MODEL.md`, plus the DynamoDB key values of Requirement 26.
- **Project_Deletion_Record**: The `ProjectDeletionRecord` Contract describing one Admin project deletion, stored as a Projects_Table item outside the project's own partition and returned by `DELETE /projects/{projectId}` and `GET /projects/{projectId}/deletion` (`geospatial-persistence` Requirement 29, G6).
- **Project_Items_Partition_Value**: The string `PROJECTITEMS#<projectId>` that every project-owned DynamoDB item carries as the partition key value of the project-scoped GSI, so that a project cascade reaches every item with `Query` and no `Scan` (`geospatial-persistence` A-35).
- **Epoch_Seconds**: A non-negative integer count of seconds since 1970-01-01T00:00:00Z, the number form that DynamoDB TTL requires for the `expiresAt` attribute.
- **Report_Summary**: The `EvaluationReportSummary` Contract, one item of the `GET /projects/{projectId}/ai/evaluation-requests?comparisonId=` response of `ai-evaluation-agent` Requirement 20 (G4).
- **Projects_Table**: As defined in `.kiro/specs/infrastructure-security/requirements.md`.
- **Error_Envelope**: The Contract for every machine-readable error returned by an API or written to a run record.
- **Comparability_Fields**: The exported constant list of run provenance fields that must match for two runs to be comparable: `networkRevisionId`, `demandRevisionId`, `seed`, `durationSeconds`, `sumoVersion`.
- **D-02 metric**: One of `meanTravelTimeSeconds`, `meanWaitingTimeSeconds`, `totalDelaySeconds`, `throughputVehicles`, `meanStopCount` (decision D-02 in `docs/AIDLC_SPEC_MAP.md`).
- **Role**: The exported enum of the four SimTJ City roles, with wire values `simtj-admin` (Admin), `simtj-scenario-admin` (Scenario Admin), `simtj-scenario-runner` (Scenario Runner) and `simtj-player` (3D Player), ranked in that order from highest to lowest (D-06).
- **Permission**: The exported enum of the action names in the permission matrix of `docs/ACCESS_CONTROL.md`, for example `run.create`.
- **Permission_Matrix**: The exported constant `PERMISSION_MATRIX` that maps every Role and Permission pair to one grant value, identical in TS and Python.
- **Project_Membership**: The `ProjectMembership` Contract recording that one user is a member of one project.
- **Authorizer**: The pure function `authorize({ role, permission, isProjectMember, isRunCreator })` in TS and Python that returns `{ allowed, reason }`.
- **Role_Resolver**: The pure function `resolveRole(groups)` in TS and Python that returns the highest-ranked Role present in a list of Cognito user pool group names, or `null`.
- **Allowlist_User**: The `AllowlistUser` Contract describing one user that an Admin has admitted to the Cognito passwordless email OTP sign-in (D-03, `docs/ACCESS_CONTROL.md`).
- **Write_Permission**: A Permission classified as `WRITE` in the exported constant `PERMISSION_KIND`; every Permission other than `project.view`, `run.viewLive`, `run.replay`, `comparison.view` and `evaluation.view` is a Write_Permission.
- **Zone**: One SUMO traffic assignment zone (TAZ) of a Zone_Set, with a `zoneId`, a `name`, a `kind` (Internal_Zone or Surrounding_Zone), a Polygon geometry and its source, sink and Gateway_Edge lists (D-14).
- **Internal_Zone**: A Zone with `kind` `INTERNAL`, inside the study area; its source and sink edges are network edges inside its polygon.
- **Surrounding_Zone**: A Zone with `kind` `SURROUNDING`, outside the study area (for example Zona Centro, Otay, Playas or the San Ysidro / El Chaparral border crossing), whose trips enter and leave only through its Gateway_Edges.
- **Gateway_Edge**: An edge of the network revision on the study area boundary that an Admin links to a Surrounding_Zone.
- **Zone_Set**: An immutable, versioned set of at most `MAX_ZONES` Zones scoped to one network revision, identified by `zoneSetRevisionId` with prefix `zones-`, stored as `zones.geojson`, `zones.taz.xml` and a Zone_Set_Manifest.
- **Zone_Set_Manifest**: The `ZoneSetManifest` Contract stored as `manifest.json` under a zone set revision prefix.
- **Traffic_Input**: A Gateway_Edge marked `SOURCE` (traffic enters), `SINK` (traffic leaves) or `BOTH`, linked to one Surrounding_Zone; Contract `TrafficInput`.
- **Vehicle_Class**: One value of the `VehicleClass` enum, matching a SUMO vClass: `passenger`, `taxi`, `motorcycle`, `delivery`, `truck`, `trailer`, `coach` and `bicycle`. `bus` is not a Vehicle_Class; buses come only from scenario transit lines.
- **VType_Defaults_Table**: The versioned constant `VTYPE_DEFAULTS` that fixes, per Vehicle_Class, the SUMO vType attributes `length`, `maxSpeed`, `accel`, `decel` and `sigma`, with a `version` string.
- **OD_Cell**: One entry of an OD_Matrix: `originZoneId`, `destinationZoneId`, `vehicleClass` and `vehiclesPerHour`; Contract `OdCell`.
- **OD_Matrix**: The list of OD_Cells of one demand request; Contract `OdMatrix`.
- **OD_Key**: The triple (`originZoneId`, `destinationZoneId`, `vehicleClass`) of an OD_Cell.
- **Time_Profile**: The simulation window and its split into slices: `timeWindow` (`startSeconds`, `endSeconds`), `sliceSeconds` and `sliceShares`; Contract `TimeProfile`.
- **Demand_Inputs_Request**: The `CreateDemandBuildRequest` Contract, the body of `POST /projects/{projectId}/demand-builds`, which equals the Demand_Draft of `2d-editor`.
- **Demand_Request**: The `DemandRequest` Contract, the input of the Demand_Builder of `synthetic-demand`: the Demand_Inputs_Request plus the server-set `projectId`, `networkRevisionId` and an optional `correlationId`.
- **Demand_Build**: The `DemandBuild` Contract describing one pending or finished demand revision request, identified by `demandBuildId` with prefix `dbuild-` (`geospatial-persistence` A-25).
- **Demand_Switch**: The `DemandSwitch` Contract recording that a scenario version replaced its parent's demand revision through the explicit demand switch of `geospatial-persistence` Requirement 27.
- **Axis_Aligned_Box**: As defined in `geospatial-persistence`: a GeoJSON Polygon with one closed ring of exactly 5 positions and 4 distinct corners, where consecutive positions differ in exactly one of longitude and latitude, with width and height greater than 0.
- **Field_Error_Code**: A `fieldErrors[].code` value of an `ErrorEnvelope` listed in the exported constant `FIELD_ERROR_CODES` (Requirement 24).
- **Operation_Target_Key**: The string `operationTargetKey(operation)` returns for one operation, naming the edge, the junction signal phase or the transit route the operation changes (Requirement 25).
- **Better_Direction_Map**: The exported constant `BETTER_DIRECTION` that maps each D-02 metric to `LOWER` or `HIGHER`, meaning which direction of change is better (Requirement 13).
- **study area**, **network revision**, **demand revision**, **scenario**, **scenario version**, **patch set**, **operation**, **run**, **baseline**, **candidate**, **result manifest**, **edge**, **junction**: As defined in `.kiro/steering/glossary.md`. The wire names `interventions.json` and `interventionsS3Key` are kept for the patch set file.
- **development agent** / **product agent**: As defined in `.kiro/steering/glossary.md`. The planning agent and the evaluation agent are product agents.

## Requirements

### Requirement 1: Canonical entities and cross-language agreement (REQ-DATA-CONTRACTS-01, P0)

**User Story:** As a development agent writing TypeScript or Python, I want one definition of every shared entity, so that a document written in one language is read identically in the other.

#### Acceptance Criteria

1. THE Contracts_Package SHALL export a Contract for each of: `Project`, `StudyArea`, `NetworkRevisionManifest`, `DemandRevisionManifest`, `Scenario`, `ScenarioVersion`, `PatchSet`, `Run`, `ResultManifest`, `RunMetrics`, `RunEvent` (the MQTT event union), `TelemetrySample`, `TrajectoryChunk`, `ComparisonResult`, `PlanningProposal`, `EvaluationReport`, `NetworkIdIndex`, `ProjectMembership`, `AllowlistUser`, `CreateAllowlistUserRequest`, `ChangeRoleRequest` and `ErrorEnvelope`.
2. THE Zod_Schemas SHALL define every Contract object, and every nested object, as a Strict_Object.
3. IF a document contains a property not declared by its Contract, THEN THE Zod_Schemas and THE Pydantic_Models SHALL each reject the document with an error whose path names the undeclared property.
4. IF a document omits a required field, THEN THE Zod_Schemas and THE Pydantic_Models SHALL each reject the document with an error whose path names the missing field.
5. THE Contracts_Package SHALL use camelCase Wire_Names for every field in both languages, with each Pydantic attribute aliasing its Wire_Name.
6. WHEN a Pydantic model is serialized by the Contracts_Package helper `to_wire(model)`, THE Pydantic_Models SHALL emit Wire_Names only and SHALL omit optional fields that were absent on input.
7. THE Contracts_Package SHALL represent every timestamp as an ISO 8601 UTC string with a `Z` suffix and second or millisecond precision, and SHALL reject timestamps with any other offset.
8. THE Contracts_Package SHALL define request Contracts for creating a project, a scenario version and a run that contain no `createdBy`, `role` or `status` field, so that the creator, the caller's role and lifecycle state are always set server-side from the validated token and the run lifecycle; IF a client supplies one of these fields, THEN THE Zod_Schemas SHALL reject the request as an undeclared property.
9. WHEN a metadata Contract stored in DynamoDB (`Project`, `StudyArea`, `Scenario`, `ScenarioVersion`, `Run`) is built with every string and array at its Contract_Constants maximum, THE Contracts_Package SHALL serialize the object to at most 32,768 bytes of UTF-8 JSON, verified by a test.

### Requirement 2: Coordinate representation (REQ-DATA-CONTRACTS-02, P0)

**User Story:** As a development agent handling geometry, I want coordinate rules enforced by the schema, so that swapped axes, open rings and invalid numbers never reach storage or the map.

#### Acceptance Criteria

1. THE Contracts_Package SHALL represent every GeoJSON position as exactly two finite numbers in `[longitude, latitude]` order in WGS84.
2. IF a position has a longitude outside [-180, 180], a latitude outside [-90, 90], a non-finite value, or a length other than 2, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the position with an error naming the coordinate path.
3. IF a Polygon ring has fewer than 4 positions or its first and last positions differ, THEN THE Zod_Schemas SHALL reject the Polygon.
4. THE Contracts_Package SHALL represent every `bboxWgs84` as `[minLon, minLat, maxLon, maxLat]`, and IF `minLon >= maxLon` or `minLat >= maxLat`, THEN THE Zod_Schemas SHALL reject the bbox.
5. THE Contracts_Package SHALL export the constant `SERVICE_REGION_BBOX_WGS84` covering the Tijuana municipality, and IF a `StudyArea` boundary or `bboxWgs84` lies partly outside that bbox, THEN THE Zod_Schemas SHALL reject the study area with code `VALIDATION_ERROR`, so that a `[latitude, longitude]` swap is caught for Tijuana coordinates.
6. IF a Polygon has more than `MAX_POLYGON_VERTICES` positions in total, THEN THE Zod_Schemas SHALL reject the Polygon.
7. THE Contracts_Package SHALL declare no Contract field that carries SUMO local x/y coordinates; WGS84 positions are the only coordinate form on the wire.

### Requirement 3: Network identity (REQ-DATA-CONTRACTS-03, P0)

**User Story:** As a development agent building the editor or the planning agent, I want every edge and junction reference bound to one network revision, so that an operation can only target an element that exists in that exact revision.

#### Acceptance Criteria

1. THE Contracts_Package SHALL require every `PatchSet` to carry exactly one `baseNetworkRevisionId`, and SHALL treat every `edgeId`, `junctionId`, `routeId` and stop ID in its operations as scoped to that revision.
2. THE `NetworkIdIndex` Contract SHALL contain `networkRevisionId`, `edgeIds`, `junctionIds`, `signalizedJunctionIds` with their `phaseIds`, `transitStopIds` and `transitRouteIds`.
3. WHEN the Reference_Checker receives a patch set whose `baseNetworkRevisionId` differs from the index's `networkRevisionId`, THE Reference_Checker SHALL return the error code `NETWORK_REVISION_MISMATCH` and no per-operation results.
4. WHEN the Reference_Checker finds an operation target absent from the Network_Id_Index, THE Reference_Checker SHALL return the error code `UNKNOWN_REFERENCE` with the `opId` and the unresolved ID.
5. WHEN every operation target resolves, THE Reference_Checker SHALL return an empty error list.
6. FOR ALL patch sets and Network_Id_Index values in the Fixture_Suite and in a generated corpus of at least 200 cases, THE TS and Python Reference_Checker implementations SHALL return identical error lists (model-based parity property).
7. THE `NetworkRevisionManifest` Contract SHALL include an `idMappingS3Key` and its SHA-256 checksum, pointing to the OSM-to-SUMO edge and junction ID mapping with provenance for generated IDs.

### Requirement 4: Scenario version and patch set representation (REQ-DATA-CONTRACTS-04, P0)

**User Story:** As a development agent saving or loading a scenario version, I want the version to point at one immutable patch set and its exact inputs, so that a run can always be reproduced from the version.

#### Acceptance Criteria

1. THE `ScenarioVersion` Contract SHALL contain `schemaVersion`, `versionId`, `scenarioId`, `projectId`, `parentVersionId`, `networkRevisionId`, `demandRevisionId`, `interventionsS3Key`, `interventionsChecksum`, `operationCount`, `createdBy`, `createdAt` and `status`.
2. THE `ScenarioVersion` Contract SHALL allow `parentVersionId` to be `null` only when `versionId` is `v000001`, and IF `parentVersionId` is not lower than `versionId` in numeric order, THEN THE Zod_Schemas SHALL reject the version.
3. THE `ScenarioVersion` Contract SHALL define `createdBy` as either `{ "kind": "USER", "userId": ... }` or `{ "kind": "AI_APPROVED", "userId": ..., "proposalId": ..., "candidateId": ... }`, so that an AI-originated version always names the approving user.
4. THE `ScenarioVersion` Contract SHALL require `interventionsChecksum` in the form `sha256:` followed by 64 lowercase hex characters.
5. THE `PatchSet` Contract SHALL contain `schemaVersion`, `baseNetworkRevisionId` and `operations`, with `operations` holding between 0 and `MAX_OPERATIONS_PER_PATCH_SET` operations.
6. IF two operations in one patch set share an `opId`, THEN THE Zod_Schemas SHALL reject the patch set with an error naming the duplicated `opId`.
7. IF an operation `type` is not one of `REVERSE_DIRECTION`, `SET_EDGE_DIRECTION`, `SET_SIGNAL_PHASE`, `UPSERT_TRANSIT_ROUTE` or `REMOVE_TRANSIT_ROUTE`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the patch set with an error naming the operation index.
8. IF a patch set contains more than one direction operation (`REVERSE_DIRECTION` or `SET_EDGE_DIRECTION`) for the same `edgeId`, more than one `SET_SIGNAL_PHASE` for the same `junctionId` and `phaseId`, or more than one transit operation for the same `routeId`, THEN THE Zod_Schemas SHALL reject the patch set with code `CONFLICTING_OPERATIONS`, so that the result of applying a valid patch set does not depend on operation order.
9. WHEN the `ScenarioVersion` `operationCount` differs from the length of the referenced patch set's `operations`, THE Contracts_Package helper `checkVersionMatchesPatchSet(version, patchSet)` SHALL return the error code `PATCH_SET_MISMATCH`.
10. WHEN `checkVersionMatchesPatchSet` receives a version whose `networkRevisionId` differs from the patch set's `baseNetworkRevisionId`, THE Contracts_Package SHALL return the error code `NETWORK_REVISION_MISMATCH`.

### Requirement 5: Run comparability (REQ-DATA-CONTRACTS-05, P0)

**User Story:** As a development agent building the comparison service or the evaluation agent, I want the comparison result shape to make incomparable runs impossible to present as compared, so that no causal claim is made over mismatched inputs.

#### Acceptance Criteria

1. THE Contracts_Package SHALL export Comparability_Fields as a constant in TS and Python with identical contents and order.
2. THE `ComparisonResult` Contract SHALL contain `schemaVersion`, `comparisonId`, `projectId`, `comparisonKind`, `baselineRunId`, `comparisonRunIds`, `comparable`, `mismatches`, `deltas`, `disclosures`, `limitations`, `provenance`, `labels`, `correlationId` and `createdAt`, plus an optional `demandTotals`.
3. THE `ComparisonResult` Contract SHALL define each `mismatches` entry as `{ "runId", "field", "baselineValue", "candidateValue" }` with `field` restricted to a member of Comparability_Fields.
4. IF a `ComparisonResult` has `comparable: false` and a non-empty `deltas` array, THEN THE Zod_Schemas SHALL reject the document.
5. IF a `ComparisonResult` has `comparable: false` and an empty `mismatches` array, THEN THE Zod_Schemas SHALL reject the document.
6. IF a `ComparisonResult` has `comparable: true` and a non-empty `mismatches` array, THEN THE Zod_Schemas SHALL reject the document.
7. IF a `ComparisonResult` lists the same run in both `baselineRunId` and `comparisonRunIds`, THEN THE Zod_Schemas SHALL reject the document.
8. THE Contracts_Package SHALL export the constant `COMPARISON_KINDS` in TS and Python holding exactly `STREET_CHANGE` and `DEMAND`, and THE `ComparisonResult` Contract SHALL restrict `comparisonKind` to a `COMPARISON_KINDS` value.
9. THE `ComparisonResult` Contract SHALL define `disclosures` as 0 to `MAX_DISCLOSURES` (8, twice `MAX_COMPARISON_RUNS`) entries discriminated by `code`: `SAME_SCENARIO_VERSION` as `{ "code", "runId" }` and `UNROUTABLE_TRIPS_DIFFER` as `{ "code", "runId", "baseline", "candidate" }`, where `baseline` and `candidate` each hold the non-negative integers `requestedTrips`, `routedTrips` and `unroutableTrips`.
10. IF a `disclosures` entry has a `runId` absent from `comparisonRunIds`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with an error at the path of that entry's `runId`.
11. THE `ComparisonResult` Contract SHALL define `limitations` as 0 to `MAX_COMPARISON_LIMITATIONS` (1) entries, each `{ "code", "seed" }` with `code` fixed to `SINGLE_SEED` and `seed` an integer from 0 to 2,147,483,647.
12. THE `ComparisonResult` Contract SHALL define `provenance` as 2 to `MAX_COMPARISON_RUNS` + 1 entries, each `{ "runId", "role", "scenarioId", "scenarioVersionId", "resultManifestS3Key", "metricsKey", "metricsChecksum", "runFingerprint", "networkRevisionId", "demandRevisionId", "seed", "durationSeconds", "sumoVersion" }`, with `role` restricted to `BASELINE` or `CANDIDATE` and `metricsChecksum` and `runFingerprint` in the `sha256:<64 hex>` form.
13. IF the `provenance` entries do not hold exactly one `BASELINE` entry whose `runId` equals `baselineRunId` and exactly one `CANDIDATE` entry for each `comparisonRunIds` member, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document, including when `comparable` is `false`.
14. THE `ComparisonResult` Contract SHALL define each `demandTotals` entry as `{ "runId", "demandRevisionId", "zoneSetRevisionId", "manifestS3Key", "manifestChecksum", "odTotalsByVehicleClass" }`, with `manifestChecksum` in the `sha256:<64 hex>` form and `odTotalsByVehicleClass` holding a non-negative integer for every `VehicleClass` value and no other key.
15. IF a `ComparisonResult` has `comparisonKind` `DEMAND` without `demandTotals`, has `comparisonKind` `STREET_CHANGE` with `demandTotals`, or has `demandTotals` that do not hold exactly one entry per run of `provenance`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document.

### Requirement 6: Error envelope (REQ-DATA-CONTRACTS-06, P0)

**User Story:** As a web or product agent developer handling a failure, I want every error in one stable shape, so that clients branch on a code and retry only when the server says retrying is safe.

#### Acceptance Criteria

1. THE `ErrorEnvelope` Contract SHALL contain `code`, `message`, `correlationId` and `retryable`, plus an optional `fieldErrors` array of `{ "path", "code", "message" }`.
2. THE `ErrorEnvelope` Contract SHALL restrict `code` to the exported enum `VALIDATION_ERROR`, `UNSUPPORTED_SCHEMA_VERSION`, `PAYLOAD_TOO_LARGE`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VERSION_CONFLICT`, `IDEMPOTENCY_CONFLICT`, `CONFLICTING_OPERATIONS`, `UNKNOWN_REFERENCE`, `NETWORK_REVISION_MISMATCH`, `PATCH_SET_MISMATCH`, `INCOMPARABLE_RUNS`, `RATE_LIMITED`, `SERVICE_UNAVAILABLE`, `INTERNAL_ERROR`, `LAST_ADMIN`, `USER_NOT_ALLOWLISTED`, `ROLE_CONFLICT`, `NETWORK_NOT_READY`, the Demand_Builder codes `NETWORK_CHECKSUM_MISMATCH`, `NETWORK_PARSE_FAILED`, `DEMAND_UNROUTABLE_THRESHOLD`, `DEMAND_EMPTY`, `DEMAND_TRIP_CAP_EXCEEDED`, `DEMAND_BUILD_TIMEOUT`, `DEMAND_TOOL_FAILED` and `DEMAND_PERSIST_FAILED`, and the realtime codes `EVENT_INVALID`, `PUBLISH_FAILED`, `EVENT_SEQUENCE_STALE` and `TOPIC_ID_INVALID`.
3. THE Contracts_Package SHALL export a constant table mapping each error code to a fixed `retryable` value and HTTP status, including `LAST_ADMIN` → HTTP 409, `retryable` `false` and `USER_NOT_ALLOWLISTED` → HTTP 404, `retryable` `false`, and IF an `ErrorEnvelope` has a `retryable` value different from that table, THEN THE Zod_Schemas SHALL reject the envelope.
4. THE `ErrorEnvelope` Contract SHALL limit `message` and each `fieldErrors[].message` to `MAX_MESSAGE_LENGTH` characters and `fieldErrors` to `MAX_FIELD_ERRORS` entries.
5. IF an `ErrorEnvelope` contains a `stack`, `cause`, `exception` or any other undeclared property, THEN THE Zod_Schemas SHALL reject the envelope.
6. THE `ErrorEnvelope` `fieldErrors[].path` SHALL use JSON Pointer syntax (RFC 6901), and FOR ALL invalid fixtures in the Fixture_Suite, THE TS and Python validation adapters SHALL produce the same set of `fieldErrors[].path` values.
7. THE Contracts_Package SHALL require a `correlationId` field on `Run`, `ResultManifest`, every `RunEvent`, `ComparisonResult`, `PlanningProposal`, `EvaluationReport` and `ErrorEnvelope`, so that one ID can be followed from API to Step Functions to ECS to S3.
8. THE error code table of criterion 3 SHALL map `ROLE_CONFLICT` to HTTP 409 and `retryable` `false`; `NETWORK_CHECKSUM_MISMATCH`, `NETWORK_PARSE_FAILED` and `DEMAND_TOOL_FAILED` to HTTP 500 and `retryable` `false`; `DEMAND_UNROUTABLE_THRESHOLD` and `DEMAND_EMPTY` to HTTP 422 and `retryable` `false`; `DEMAND_TRIP_CAP_EXCEEDED` to HTTP 400 and `retryable` `false`; `DEMAND_BUILD_TIMEOUT` to HTTP 504 and `retryable` `true`; `DEMAND_PERSIST_FAILED` to HTTP 503 and `retryable` `true`; `EVENT_INVALID` and `TOPIC_ID_INVALID` to HTTP 400 and `retryable` `false`; `PUBLISH_FAILED` to HTTP 503 and `retryable` `true`; and `EVENT_SEQUENCE_STALE` to HTTP 409 and `retryable` `false` (see Assumptions A-18 and A-25).
9. THE `ErrorEnvelope` `code` enum of criterion 2 SHALL also contain the project deletion codes `PROJECT_HAS_ACTIVE_RUNS` and `PROJECT_DELETION_FAILED` (G6, see Assumptions A-26).
10. THE error code table of criterion 3 SHALL map `PROJECT_HAS_ACTIVE_RUNS` to HTTP 409 and `retryable` `false`, and `PROJECT_DELETION_FAILED` to HTTP 503 and `retryable` `true`.

### Requirement 7: Direction and signal operations (REQ-DATA-CONTRACTS-07, P0)

**User Story:** As a development agent building the 2D editor, I want exact shapes for street direction and signal timing operations, so that the editor, the planning agent and the SUMO runner agree on what each operation means.

#### Acceptance Criteria

1. THE `PatchSet` Contract SHALL define `REVERSE_DIRECTION` as `{ "opId", "type", "edgeId", "expectedEdgeRevision"? }`, meaning the traffic direction of the edge is inverted.
2. THE `PatchSet` Contract SHALL define `SET_EDGE_DIRECTION` as `{ "opId", "type", "edgeId", "direction", "expectedEdgeRevision"? }` with `direction` restricted to `ONE_WAY_FORWARD`, `ONE_WAY_REVERSE` or `TWO_WAY`, relative to the digitized direction of `edgeId` in the base network revision.
3. THE `PatchSet` Contract SHALL define `SET_SIGNAL_PHASE` as `{ "opId", "type", "junctionId", "phaseId", "durationSeconds" }` with `durationSeconds` an integer from `MIN_SIGNAL_PHASE_SECONDS` (1) to `MAX_SIGNAL_PHASE_SECONDS` (300).
4. WHERE `expectedEdgeRevision` is present, THE `PatchSet` Contract SHALL require the form `sha256:` followed by 64 lowercase hex characters.
5. IF a `SET_SIGNAL_PHASE` operation has a non-integer `durationSeconds` or a value outside the bounds in criterion 3, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the operation.

### Requirement 8: Transit operations (REQ-DATA-CONTRACTS-08, P0)

**User Story:** As a development agent building transit editing, I want route and headway operations defined in the same patch set, so that transit changes are versioned and validated like street changes.

#### Acceptance Criteria

1. THE `PatchSet` Contract SHALL define `UPSERT_TRANSIT_ROUTE` as `{ "opId", "type", "routeId", "name"?, "mode", "stopIds", "headwayMinutes" }` with `mode` restricted to `BUS`.
2. THE `PatchSet` Contract SHALL require `stopIds` to hold between 2 and `MAX_STOPS_PER_ROUTE` unique stop IDs in travel order.
3. IF `stopIds` contains a repeated stop ID, THEN THE Zod_Schemas SHALL reject the operation with an error naming the repeated ID.
4. THE `PatchSet` Contract SHALL require `headwayMinutes` to be an integer from 1 to `MAX_HEADWAY_MINUTES` (120).
5. THE `PatchSet` Contract SHALL define `REMOVE_TRANSIT_ROUTE` as `{ "opId", "type", "routeId" }`.

### Requirement 9: Project, study area and revision manifests (REQ-DATA-CONTRACTS-09, P0)

**User Story:** As a development agent importing geography or building demand, I want manifests that record source, license and checksums, so that every network and demand revision can be traced and labeled truthfully.

#### Acceptance Criteria

1. THE `Project` Contract SHALL contain `schemaVersion`, `projectId`, `createdBy`, `name` and `createdAt`, with `name` from 1 to `MAX_NAME_LENGTH` characters and `createdBy` holding the creating Admin's user `sub` as a UUID string.
2. THE `Project` Contract SHALL treat `createdBy` as an audit field only, so that project access is decided by Project_Membership and Role through the Authorizer (Requirement 23, D-06).
2. THE `StudyArea` Contract SHALL contain `schemaVersion`, `areaId`, `projectId`, `name`, `boundary` (a GeoJSON Polygon), `bboxWgs84`, `networkRevisionId`, `boundaryS3Key` and `status`, with `status` restricted to the study area states in `docs/DATA_MODEL.md` ending in `READY`, plus `FAILED`.
3. THE `NetworkRevisionManifest` Contract SHALL contain `networkRevisionId`, `projectId`, `areaId`, `source` (`provider`, `extractDate`, `license` fixed to `ODbL-1.0`, `attribution`), `extractionOptions`, `bufferMeters`, `projection` (the projection string used by netconvert), `netconvertVersion`, `edgeCount`, `junctionCount`, `bboxWgs84`, `artifacts` and `createdAt`.
4. THE `NetworkRevisionManifest` and `DemandRevisionManifest` Contracts SHALL define each `artifacts` entry as `{ "role", "s3Key", "checksum", "bytes" }` with `checksum` in the `sha256:<64 hex>` form.
5. THE `DemandRevisionManifest` Contract SHALL contain `demandRevisionId`, `networkRevisionId`, `generator` (`name`, `version`), `seed`, `timeWindow` (`startSeconds`, `endSeconds`), `tripCount`, `artifacts`, `synthetic` and `createdAt`.
6. THE `DemandRevisionManifest` Contract SHALL fix `synthetic` to the literal `true` for schema major version 1, so that no document in this version can describe demand as observed.
7. THE `Scenario` Contract SHALL contain `schemaVersion`, `scenarioId`, `projectId`, `areaId`, `name`, `headVersionId` and `createdAt`.

### Requirement 10: Run record and result manifest (REQ-DATA-CONTRACTS-10, P0)

**User Story:** As a development agent building the simulation lifecycle, I want run and result shapes that make a false success unrepresentable, so that only a verified run is ever shown as SUCCEEDED.

#### Acceptance Criteria

1. THE `Run` Contract SHALL contain `schemaVersion`, `runId`, `projectId`, `scenarioId`, `scenarioVersionId`, `networkRevisionId`, `demandRevisionId`, `seed`, `durationSeconds`, `status`, `idempotencyKey`, `correlationId`, `createdAt` and `updatedAt`, plus optional `executionArn`, `ecsTaskArn`, `resultManifestS3Key`, `runFingerprint` and `failure`.
2. THE Contracts_Package SHALL restrict run `status` to `CREATED`, `VALIDATING`, `QUEUED`, `PREPARING`, `RUNNING`, `FINALIZING`, `SUCCEEDED`, `FAILED` and `CANCELLED`, and SHALL export the allowed transition table for that lifecycle.
3. IF a `Run` has `status: SUCCEEDED` and no `resultManifestS3Key` or no `runFingerprint`, THEN THE Zod_Schemas SHALL reject the run.
4. IF a `Run` has `status: FAILED` and no `failure` object, THEN THE Zod_Schemas SHALL reject the run.
5. THE `Run` `failure` object SHALL contain `category`, restricted to the exported enum `VALIDATION_FAILED`, `INPUT_MISSING`, `SUMO_ERROR`, `TIMEOUT`, `MANIFEST_INVALID`, `INFRASTRUCTURE_ERROR` and `CANCELLED`, plus an `ErrorEnvelope`-compatible `code` and `message`.
6. THE `Run` Contract SHALL require `seed` to be an integer from 0 to 2,147,483,647 and `durationSeconds` an integer from `MIN_RUN_DURATION_SECONDS` (60) to `MAX_RUN_DURATION_SECONDS` (7,200).
7. THE `ResultManifest` Contract SHALL contain `schemaVersion`, `runId`, `status`, `sumoVersion`, `scenarioVersionId`, `networkRevisionId`, `demandRevisionId`, `seed`, `durationSeconds`, `runFingerprint`, `correlationId`, `labels`, `metricsKey`, `trajectoryKeys` and `artifactChecksums`, with `status` restricted to `SUCCEEDED`, `FAILED` or `CANCELLED`.
8. IF a `ResultManifest` has `status: SUCCEEDED` and lacks `metricsKey`, has an empty `trajectoryKeys`, or lacks an `artifactChecksums` entry for any listed key, THEN THE Zod_Schemas SHALL reject the manifest.
9. IF `sumoVersion` equals a placeholder value such as `RECORD_ACTUAL_VERSION` or does not match the pattern `^\d+\.\d+\.\d+`, THEN THE Zod_Schemas SHALL reject the manifest.
10. THE `ResultManifest` and `ComparisonResult` Contracts SHALL require `labels` to contain both `SIMULATED` and `SYNTHETIC_DEMAND` for schema major version 1.
11. THE `RunMetrics` Contract SHALL contain `runId` and one finite, non-negative number for each D-02 metric, with units fixed by an exported constant map (`seconds`, `seconds`, `seconds`, `vehicles`, `stops`).

### Requirement 11: MQTT run events and telemetry samples (REQ-DATA-CONTRACTS-11, P0)

**User Story:** As a development agent building realtime status, I want ordered, bounded event shapes, so that the browser can drop stale messages and MQTT never carries bulk data.

#### Acceptance Criteria

1. THE `RunEvent` Contract SHALL be a union discriminated by `type` over `run.progress`, `run.stage`, `run.warning`, `run.completed` and `run.telemetry`, and every member SHALL contain `schemaVersion`, `eventId`, `runId`, `sequence`, `type`, `occurredAt` and `correlationId`.
2. THE `RunEvent` Contract SHALL require `sequence` to be a non-negative integer, monotonic per `runId`.
3. THE `run.progress` member SHALL contain `status` (a run lifecycle value), `progressPercent` as an integer from 0 to 100, and an optional `simTimeSeconds`.
4. THE `run.stage` member SHALL contain `fromStatus` and `toStatus`, and IF the pair is not in the exported run transition table, THEN THE Zod_Schemas SHALL reject the event.
5. THE `run.warning` member SHALL contain `code` and `message`, with `message` limited to `MAX_MESSAGE_LENGTH` characters.
6. THE `run.completed` member SHALL contain `status` restricted to `SUCCEEDED`, `FAILED` or `CANCELLED`, SHALL contain `resultManifestS3Key` only when `status` is `SUCCEEDED`, and SHALL contain `failureCategory` only when `status` is `FAILED`.
7. THE `run.telemetry` member SHALL carry a `TelemetrySample` with `simTimeSeconds` and at most `MAX_TELEMETRY_VEHICLES` vehicles, each with `vehicleId`, `position` (`[longitude, latitude]`), `speedMps` and `headingDeg` from 0 to less than 360.
8. FOR ALL `RunEvent` documents built at their Contract_Constants maximum, THE Contracts_Package SHALL serialize each document to at most `MAX_MQTT_PAYLOAD_BYTES` (65,536) bytes of UTF-8 JSON, verified by a test.
9. THE Contracts_Package helper `isNewerEvent(lastSequence, event)` SHALL return `true` only when `event.sequence` is greater than `lastSequence`.

### Requirement 12: Trajectory chunk (REQ-DATA-CONTRACTS-12, P0)

**User Story:** As a development agent building 3D playback, I want a fixed trajectory chunk shape, so that replay decodes any chunk the SUMO runner writes.

#### Acceptance Criteria

1. THE `TrajectoryChunk` Contract SHALL contain `schemaVersion`, `runId`, `chunkIndex`, `startSimTimeSeconds`, `endSimTimeSeconds`, `sampleIntervalSeconds` and `vehicles`.
2. THE `TrajectoryChunk` Contract SHALL define each `vehicles` entry as `{ "vehicleId", "vehicleType", "frames" }` with each frame as `[simTimeSeconds, longitude, latitude, speedMps, headingDeg]`.
3. IF `startSimTimeSeconds` is not lower than `endSimTimeSeconds`, or any frame time falls outside that range, THEN THE Zod_Schemas SHALL reject the chunk.
4. IF frame times within one vehicle are not strictly increasing, THEN THE Zod_Schemas SHALL reject the chunk.
5. THE `TrajectoryChunk` Contract SHALL require `chunkIndex` to be an integer from 1 to 9,999 and SHALL limit total frames per chunk to `MAX_FRAMES_PER_TRAJECTORY_CHUNK`.
6. FOR ALL valid `TrajectoryChunk` values, serializing then parsing SHALL produce an equal value in TS and in Python (round-trip property).
7. THE `TrajectoryChunk` Contract SHALL type each `vehicles` entry `vehicleType` as an open string matching `^[a-z][a-z0-9_]{0,31}$`, not as a closed enum, so that THE Zod_Schemas and THE Pydantic_Models accept a matching value that is absent from `RENDERED_VEHICLE_TYPES` (see Assumptions A-24).
8. IF a `vehicles` entry `vehicleType` does not match `^[a-z][a-z0-9_]{0,31}$`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the chunk.
9. THE Contracts_Package SHALL export the constant `RENDERED_VEHICLE_TYPES` in TS and Python, holding the Vehicle_Class values in `VehicleClass` enum order followed by `bus`, with identical members and order in both languages.

### Requirement 13: Comparison deltas (REQ-DATA-CONTRACTS-13, P0)

**User Story:** As a development agent building the comparison UI, I want delta records whose arithmetic is checked by the schema, so that a displayed number always equals candidate minus baseline.

#### Acceptance Criteria

1. THE `ComparisonResult` Contract SHALL define each `deltas` entry as `{ "candidateRunId", "metric", "unit", "baseline", "candidate", "delta", "deltaPercent", "betterDirection", "outcome" }` with `metric` restricted to a D-02 metric, `betterDirection` restricted to `LOWER` or `HIGHER`, and `outcome` restricted to `IMPROVED`, `REGRESSED` or `UNCHANGED`.
2. IF a delta entry's `delta` differs from `candidate - baseline` by more than 1e-9 times `max(1, |baseline|)`, THEN THE Zod_Schemas SHALL reject the entry.
3. THE `ComparisonResult` Contract SHALL require `deltaPercent` to be `null` when `baseline` is 0, and otherwise equal to `delta / baseline * 100` within the tolerance in criterion 2.
4. IF a delta entry's `unit` differs from the unit mapped to its metric in Requirement 10 criterion 11, THEN THE Zod_Schemas SHALL reject the entry.
5. IF a delta entry's `candidateRunId` is not in `comparisonRunIds`, THEN THE Zod_Schemas SHALL reject the document.
6. THE `ComparisonResult` Contract SHALL limit `comparisonRunIds` to between 1 and `MAX_COMPARISON_RUNS` entries.
7. THE Contracts_Package SHALL export the constant `BETTER_DIRECTION` in TS and Python, identical in both languages, mapping `meanTravelTimeSeconds`, `meanWaitingTimeSeconds`, `totalDelaySeconds` and `meanStopCount` to `LOWER` and `throughputVehicles` to `HIGHER`.
8. IF a delta entry's `betterDirection` differs from the `BETTER_DIRECTION` value of its `metric`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the entry with an error at the path of `betterDirection`.
9. IF a delta entry's `outcome` is not `UNCHANGED` when `delta` equals 0, not `IMPROVED` when `delta` is below 0 with `betterDirection` `LOWER` or above 0 with `betterDirection` `HIGHER`, or not `REGRESSED` in every other case, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the entry with an error at the path of `outcome`, using exact comparison with no tolerance band.

### Requirement 14: AI planning proposal (REQ-DATA-CONTRACTS-14, P0)

**User Story:** As a development agent building the planning agent, I want a proposal shape that cannot skip human approval, so that AI suggestions only become scenario versions through the approval endpoint.

#### Acceptance Criteria

1. THE `PlanningProposal` Contract SHALL contain `schemaVersion`, `proposalId`, `projectId`, `sourceScenarioVersionId`, `baseNetworkRevisionId`, `goal`, `candidates`, `requiresUserApproval`, `correlationId` and `createdAt`.
2. THE `PlanningProposal` Contract SHALL restrict `goal` to `reduce_travel_time`, `reduce_waiting_time`, `reduce_total_delay`, `increase_throughput` and `reduce_stops`, one per D-02 metric.
3. THE `PlanningProposal` Contract SHALL fix `requiresUserApproval` to the literal `true`.
4. THE `PlanningProposal` Contract SHALL define each candidate as `{ "candidateId", "operations", "rationale", "assumptions", "validated" }`, where `operations` use the `PatchSet` operation schemas and `rationale` is limited to `MAX_RATIONALE_LENGTH` characters.
5. THE `PlanningProposal` Contract SHALL limit `candidates` to between 1 and `MAX_CANDIDATES_PER_PROPOSAL` entries with unique `candidateId` values.
6. IF a candidate's operations would fail the patch set rules in Requirement 4 criteria 5 to 8, THEN THE Zod_Schemas SHALL reject the proposal.
7. THE Contracts_Package SHALL export the `CreatePlanningRequest` Contract, the body of the planning request endpoint, as a Strict_Object containing the required fields `scenarioId`, `areaId`, `sourceScenarioVersionId`, `goal` (a value of criterion 2) and `locale` (`es-MX` or `en-US`, with no default), plus an optional `note` of at most `MAX_PLANNING_NOTE_LENGTH` (500) characters.
8. IF a `CreatePlanningRequest` omits `scenarioId`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the request with an error at path `/scenarioId`, because a scenario version ID such as `v000001` names a version only within one scenario (D-05).
9. IF a `CreatePlanningRequest` contains a `projectId`, `createdBy`, `role`, `status` or `requestId` field, THEN THE Zod_Schemas SHALL reject the request as an undeclared property under Requirement 1 criterion 8.

### Requirement 15: AI evaluation report (REQ-DATA-CONTRACTS-15, P0)

**User Story:** As a development agent building the evaluation agent, I want a report shape tied to a computed comparison result, so that the narrative never substitutes for the numbers.

#### Acceptance Criteria

1. THE `EvaluationReport` Contract SHALL contain `schemaVersion`, `reportId`, `projectId`, `comparisonId`, `comparisonKind`, `baselineRunId`, `comparisonRunIds`, `comparable`, `findings`, `numericDeltasSource`, `narrative`, `limitations`, `correlationId` and `createdAt`.
2. THE `EvaluationReport` Contract SHALL define each finding as `{ "metric", "candidateRunId", "baseline", "candidate", "delta", "unit", "evidenceRunIds" }` with `evidenceRunIds` containing `baselineRunId` and `candidateRunId`.
3. IF an `EvaluationReport` has `comparable: false` and a non-empty `findings` array, THEN THE Zod_Schemas SHALL reject the report.
4. THE `EvaluationReport` Contract SHALL require `limitations` to contain at least one entry, and for schema major version 1 at least one entry SHALL start with the exported constant `SYNTHETIC_DEMAND_LIMITATION` text, so that the entry may continue with locale or context text after the constant.
5. WHEN the helper `checkReportAgainstComparison(report, comparison)` receives a report whose `comparisonId`, `comparable` flag or any finding value differs from the matching entry in the `ComparisonResult`, THE Contracts_Package SHALL return an error naming the first differing finding.
6. THE `EvaluationReport` Contract SHALL limit `narrative` to `MAX_NARRATIVE_LENGTH` characters and `findings` to `MAX_FINDINGS` entries.
7. THE `EvaluationReport` Contract SHALL restrict `comparisonKind` to a `COMPARISON_KINDS` value and SHALL fix `numericDeltasSource` to the literal `computed-tool`, so that every report states that its numbers come from the computed `ComparisonResult`.
8. WHEN `checkReportAgainstComparison(report, comparison)` receives a report whose `comparisonKind` differs from the `ComparisonResult` `comparisonKind`, THE Contracts_Package SHALL return an error naming `/comparisonKind`.

### Requirement 16: Zod source of truth and generated outputs (REQ-DATA-CONTRACTS-16, P0)

**User Story:** As a development agent in either language, I want JSON Schema and Pydantic models generated from one source, so that the two languages cannot drift apart by hand.

#### Acceptance Criteria

1. WHEN `pnpm --filter @simtj/contracts build` is run, THE Schema_Generator SHALL write one JSON Schema file per top-level Contract into `packages/contracts/schema/` and the Pydantic_Models into `packages/contracts/python/`.
2. THE Schema_Generator SHALL produce byte-identical output across two consecutive runs on the same input, with sorted keys, LF line endings and no timestamps.
3. THE JSON_Schema_Output SHALL declare JSON Schema draft 2020-12 and set `additionalProperties: false` on every object schema.
4. THE Pydantic_Models SHALL set `extra="forbid"` and `populate_by_name=True` on every model and alias every snake_case attribute to its Wire_Name.
5. WHERE a Zod refinement cannot be expressed in JSON Schema (for example the delta arithmetic in Requirement 13 or duplicate-`opId` detection), THE Contracts_Package SHALL provide a hand-written Python validator for that refinement and a Parity_Test that exercises it.
6. WHEN the Drift_Check is run and the committed JSON_Schema_Output or Pydantic_Models differ from freshly generated output, THE Drift_Check SHALL exit non-zero and list each differing file.
7. WHEN the Drift_Check is run on an unmodified clean clone, THE Drift_Check SHALL exit 0.
8. THE Contracts_Package SHALL expose the Pydantic_Models as the uv workspace member `packages/contracts/python` with import package `simtj_contracts` (see Assumptions A-03).

### Requirement 17: Cross-language fixture parity (REQ-DATA-CONTRACTS-17, P0)

**User Story:** As the integration owner, I want proof that TypeScript and Python agree on every fixture, so that gate G1 is a test result and not a claim.

#### Acceptance Criteria

1. THE Fixture_Suite SHALL contain at least one valid fixture for every Contract in Requirement 1 criterion 1 and every `RunEvent` member and operation type.
2. THE Fixture_Suite SHALL contain at least one invalid fixture for every rejection criterion in Requirements 2 to 15, each paired with an expected file listing the error code and JSON Pointer paths.
3. WHEN `pnpm --filter @simtj/contracts test` is run, THE Zod_Schemas SHALL accept every valid fixture and reject every invalid fixture with exactly the expected paths.
4. WHEN `uv run pytest packages/contracts/python` is run, THE Pydantic_Models SHALL accept every valid fixture and reject every invalid fixture with exactly the expected paths.
5. FOR ALL valid fixtures, parsing then serializing SHALL produce JSON equal to the fixture after canonical key ordering, in TS and in Python (round-trip property).
6. FOR ALL documents in a generated corpus of at least 200 valid instances per Contract, written by the TS test and read by the Python test, THE Pydantic_Models SHALL accept each document and re-serialize it to equal canonical JSON (P1 criterion).
7. THE Fixture_Suite SHALL include the examples in `docs/CONTRACT_EXAMPLES.md`, as rewritten under Requirement 19, as valid fixtures.
8. THE Fixture_Suite SHALL contain at least one valid fixture for each Contract, constant and helper added by the 2026-10-31 amendment (Requirement 5 criteria 8 to 15, Requirement 13 criteria 7 to 9, Requirement 14 criteria 7 to 9, Requirement 15 criteria 7 and 8, Requirement 23 criteria 30 to 33 and Requirement 25), and at least one invalid fixture for each rejection criterion among them, under the rules of criteria 2 to 4.
9. THE Fixture_Suite SHALL contain at least one valid fixture for each Contract, constant and key function added by Requirement 6 criteria 9 and 10, Requirement 20 criterion 8, Requirement 26 and Requirement 27, including one valid `ProjectDeletionRecord` fixture per `status` value, and at least one invalid fixture for each rejection criterion among them, under the rules of criteria 2 to 4.

### Requirement 18: schemaVersion and compatibility policy (REQ-DATA-CONTRACTS-18, P0)

**User Story:** As a development agent reading immutable S3 documents written months earlier, I want a fixed versioning rule, so that old scenario versions and result manifests keep parsing.

#### Acceptance Criteria

1. THE Contracts_Package SHALL require `schemaVersion` on every top-level Contract document in the form `MAJOR.MINOR.PATCH`, and SHALL start all Contracts at `1.0.0`.
2. THE Contracts_Package SHALL export `CURRENT_SCHEMA_VERSION` per Contract in TS and Python with identical values.
3. WHEN a reader receives a document with the same MAJOR and a MINOR lower than or equal to the reader's, THE Zod_Schemas and THE Pydantic_Models SHALL accept the document if it is otherwise valid.
4. IF a reader receives a document with a different MAJOR, or the same MAJOR and a higher MINOR, THEN THE Contracts_Package SHALL reject the document with code `UNSUPPORTED_SCHEMA_VERSION`.
5. THE Contracts_Package SHALL allow a MINOR bump only for adding optional fields or enum members, and SHALL require a MAJOR bump for removing, renaming or retyping a field or tightening a bound.
6. WHEN a Contract's MINOR or MAJOR version increases, THE Fixture_Suite SHALL keep the earlier version's valid fixtures under `fixtures/valid/<contract>/<version>/`, and THE current readers SHALL accept every retained fixture within the same MAJOR.
7. THE Contracts_Package SHALL record every version change with the reason in `packages/contracts/CHANGELOG.md`.

### Requirement 19: ID formats and resolution of contract ambiguities (REQ-DATA-CONTRACTS-19, P0)

**User Story:** As a development agent, I want one ID format per entity and one answer to each known doc conflict, so that I do not guess between `versionId` and `scenarioVersionId`.

#### Acceptance Criteria

1. THE Contracts_Package SHALL export one regex per generated ID: `prj-`, `area-`, `net-`, `demand-`, `scn-`, `run-`, `op-`, `prop-`, `rep-`, `cmp-`, `ev-` and `req-`, each followed by 1 to 48 characters from `[a-z0-9-]`, starting with a letter or digit.
2. THE Contracts_Package SHALL define scenario version IDs as `v` followed by exactly 6 digits, from `v000001` to `v999999` (D-05).
3. THE Contracts_Package SHALL name the version reference `scenarioVersionId` on `Run`, `ResultManifest`, `PlanningProposal` (`sourceScenarioVersionId`) and every other Contract that references a version, and SHALL use `versionId` only as the key field inside `ScenarioVersion` (D-04).
4. THE Contracts_Package SHALL accept `edgeId`, `junctionId`, `phaseId`, `routeId`, stop IDs and `vehicleId` as SUMO-native strings of 1 to `MAX_SUMO_ID_LENGTH` (128) printable non-whitespace ASCII characters, excluding `/`, so that IDs such as `-12345#2` and `:cluster_1_0` are valid.
5. THE Contracts_Package SHALL define `idempotencyKey` as 16 to 128 characters from `[A-Za-z0-9_-]` and `correlationId` as a UUID string.
6. THE Contracts_Package SHALL name the patch set's network field `baseNetworkRevisionId`, resolving the conflict between `docs/DATA_MODEL.md` and `docs/CONTRACT_EXAMPLES.md`.
7. THE Contracts_Package SHALL define the DynamoDB sort key for a scenario version as `VERSION#v000001` form, carrying the full `versionId`.
8. WHEN this spec's PR merges, THE PR SHALL update `docs/DATA_MODEL.md` and `docs/CONTRACT_EXAMPLES.md` so that every field name, ID example, `schemaVersion` value and key shown matches the Contracts_Package.
9. WHEN this spec's PR merges, THE PR SHALL mark each item in the "Known contract ambiguities" section of `.kiro/steering/glossary.md` as resolved, naming the chosen form and the Contract that records the decision.
10. THE Contracts_Package SHALL record each ambiguity decision (D-04, D-05, criterion 6, criterion 7, and the `run.stage` status-pair decision in Assumptions A-05) in `packages/contracts/DECISIONS.md`.

### Requirement 20: Bounded sizes as named constants (REQ-DATA-CONTRACTS-20, P0)

**User Story:** As a development agent validating input at a trust boundary, I want every bound in a named constant, so that unbounded payloads are rejected the same way everywhere.

#### Acceptance Criteria

1. THE Contracts_Package SHALL export Contract_Constants in TS and Python with identical names (UPPER_SNAKE_CASE) and values, including at least `MAX_OPERATIONS_PER_PATCH_SET` (200), `MAX_NAME_LENGTH` (120), `MAX_MESSAGE_LENGTH` (500), `MAX_RATIONALE_LENGTH` (2,000), `MAX_NARRATIVE_LENGTH` (8,000), `MAX_ASSUMPTIONS` (10), `MAX_FIELD_ERRORS` (50), `MAX_STOPS_PER_ROUTE` (100), `MAX_CANDIDATES_PER_PROPOSAL` (5), `MAX_COMPARISON_RUNS` (4), `MAX_FINDINGS` (50), `MAX_POLYGON_VERTICES` (1,000), `MAX_SUMO_ID_LENGTH` (128), `MAX_TELEMETRY_VEHICLES` (200), `MAX_MQTT_PAYLOAD_BYTES` (65,536), `MAX_FRAMES_PER_TRAJECTORY_CHUNK` (200,000) and `MAX_TRAJECTORY_KEYS` (9,999).
2. THE Zod_Schemas SHALL reference Contract_Constants for every `max` length, `max` items and numeric bound, with no inline numeric literal for a bound.
3. THE Zod_Schemas SHALL set a maximum length on every string field and a maximum item count on every array field.
4. WHEN a TS test compares the TS and Python Contract_Constants, THE Contracts_Package SHALL find identical name and value sets.
5. IF a document exceeds any Contract_Constants bound by one element or one character, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document, verified by one invalid fixture per bound.
6. THE Contracts_Package SHALL export the Contract_Constants `MIN_SIGNAL_CYCLE_SECONDS` (30) and `MAX_SIGNAL_CYCLE_SECONDS` (300) in TS and Python, as the bounds on the sum of the effective phase durations of one junction that the 2d-editor patch set validator applies to each junction with at least one `SET_SIGNAL_PHASE` operation (the `PatchSet` Contract holds no base phase durations, so the Zod_Schemas do not check the cycle).
7. THE Contracts_Package SHALL export the Contract_Constants `MAX_DISCLOSURES` (8), `MAX_COMPARISON_LIMITATIONS` (1), `MAX_PLANNING_NOTE_LENGTH` (500) and `MAX_MEMBERS_PAGE` (100) under the rules of criteria 1 to 5.
8. THE Contracts_Package SHALL export the Contract_Constants `PROJECT_DELETION_RECORD_RETENTION_SECONDS` (2,592,000, which is 30 days) and `MAX_EVALUATION_REPORTS_PAGE` (50) under the rules of criteria 1 to 5.
9. THE Zod_Schemas and THE Pydantic_Models SHALL measure every string length bound as String_Length, in Unicode code points, so that a character outside the Basic Multilingual Plane counts as 1 in both languages (decision 1A, see Assumptions A-27).
10. FOR ALL strings, including strings with characters outside the Basic Multilingual Plane and strings that contain an unpaired surrogate, and FOR ALL string length bounds of the Contracts, THE Zod_Schemas and THE Pydantic_Models SHALL return the same accept or reject decision for the string at that bound, with String_Length counted in Unicode code points for Well_Formed_Strings and a reject decision in both languages for every string that contains an unpaired surrogate, at any length (parity property, fast-check and Hypothesis, default budget of 100 examples).
11. THE Fixture_Suite SHALL contain, for at least one string length bound, a valid fixture whose string holds a character outside the Basic Multilingual Plane and has a String_Length exactly equal to the bound (for example 499 ASCII characters plus 1 emoji at a bound of 500), and an invalid fixture whose string has a String_Length one code point over the bound (for example 500 ASCII characters plus 1 emoji at a bound of 500), each under the rules of Requirement 17 criteria 2 to 4.
12. IF any string field of a Contract contains an unpaired surrogate, THEN THE Zod_Schemas and THE Pydantic_Models SHALL each reject the document with an error at that field's path with field code `INVALID_TYPE`, at any String_Length of the remaining characters (see Assumptions A-27).

### Requirement 21: runFingerprint (REQ-DATA-CONTRACTS-21, P0)

**User Story:** As a development agent building comparison and caching, I want one deterministic fingerprint of run inputs, so that two runs with identical inputs are recognized as identical in both languages.

#### Acceptance Criteria

1. THE Fingerprint_Function SHALL take `networkRevisionId`, `scenarioVersionId`, `interventionsChecksum`, `demandRevisionId`, `sumoVersion`, `seed`, `durationSeconds` and `sumoConfigChecksum` as input.
2. THE Fingerprint_Function SHALL compute SHA-256 over the RFC 8785 (JSON Canonicalization Scheme) serialization of an object holding exactly the inputs in criterion 1, and SHALL return `sha256:` followed by 64 lowercase hex characters.
3. FOR ALL valid fingerprint inputs in a generated corpus of at least 200 cases, THE TS and Python Fingerprint_Function implementations SHALL return the same value (parity property).
4. FOR ALL pairs of inputs that differ in exactly one field, THE Fingerprint_Function SHALL return different values (metamorphic property).
5. THE Fixture_Suite SHALL include at least 3 fixed input objects with their expected fingerprint values, so that a change to the algorithm fails a test.

### Requirement 22: S3 key builders (REQ-DATA-CONTRACTS-22, P0)

**User Story:** As a development agent writing or reading S3, I want key builder functions for the canonical layout, so that no service hand-assembles a key string.

#### Acceptance Criteria

1. THE Key_Builder SHALL provide one function in TS and Python for each key in `docs/DATA_MODEL.md`: network revision `boundary.geojson`, `source.osm.xml`, `roads.geojson`, `network.net.xml` and `manifest.json`; scenario version `interventions.json` and `scenario-manifest.json`; run `inputs/{name}`, `outputs/metrics.json`, `outputs/trajectories-{NNNN}.json.gz` and `outputs/manifest.json`; and `ai/{requestId}/result.json`.
2. THE Key_Builder SHALL provide functions for the demand revision manifest key `projects/{projectId}/demand/{demandRevisionId}/manifest.json` and the comparison result key `projects/{projectId}/comparisons/{comparisonId}/result.json` (see Assumptions A-04).
3. THE Key_Builder SHALL format the trajectory chunk number as 4 zero-padded digits from `0001` to `9999`.
4. IF a Key_Builder argument fails its ID regex from Requirement 19, or contains `/`, `..`, whitespace or a control character, THEN THE Key_Builder SHALL throw (TS) or raise (Python) a validation error naming the argument.
5. FOR ALL valid argument sets in a generated corpus of at least 200 cases, THE TS and Python Key_Builder functions SHALL return identical keys (parity property).
6. THE Key_Builder SHALL provide a `parseKey(key)` function in TS that returns the key kind and its IDs, and FOR ALL keys produced by the Key_Builder, `parseKey` SHALL return the original arguments (round-trip property).
7. THE Key_Builder SHALL produce keys that contain no `latest` or other mutable segment.

### Requirement 23: Roles, permissions and project membership (REQ-DATA-CONTRACTS-23, P0)

**User Story:** As a development agent writing an API handler, the IoT authorizer or a product agent endpoint, I want one shared role model and one pure authorization function in both languages, so that every enforcement point grants and denies exactly the same actions (D-06, `docs/ACCESS_CONTROL.md`).

#### Acceptance Criteria

1. THE Contracts_Package SHALL export the Role enum in TS and Python with exactly the values `simtj-admin`, `simtj-scenario-admin`, `simtj-scenario-runner` and `simtj-player`.
2. THE Contracts_Package SHALL export the constant `ROLE_RANK` in TS and Python that ranks `simtj-admin` highest, then `simtj-scenario-admin`, then `simtj-scenario-runner`, then `simtj-player`.
3. THE Contracts_Package SHALL export the Permission enum in TS and Python with exactly the values `project.view`, `project.create`, `project.delete`, `project.members.manage`, `studyArea.prepare`, `zones.manage`, `demand.edit`, `scenario.create`, `scenarioVersion.save`, `proposal.request`, `proposal.approve`, `run.create`, `run.cancel`, `run.viewLive`, `run.replay`, `comparison.create`, `comparison.view`, `evaluation.request`, `evaluation.view`, `admin.limits`, `admin.fallbackFlag` and `admin.users.manage`, one per action named in the permission matrix of `docs/ACCESS_CONTROL.md`.
4. THE Contracts_Package SHALL export the constant `PERMISSION_KIND` in TS and Python that classifies `project.view`, `run.viewLive`, `run.replay`, `comparison.view` and `evaluation.view` as `READ` and every other Permission as `WRITE`, so that `zones.manage` and `demand.edit` are Write_Permissions.
5. THE Contracts_Package SHALL export the Permission_Matrix in TS and Python with one grant value for every Role and Permission pair, each grant restricted to `ALLOW`, `DENY` or `ALLOW_IF_RUN_CREATOR`.
6. THE Permission_Matrix SHALL hold the grants of the permission matrix in `docs/ACCESS_CONTROL.md`: `ALLOW` for every "Y" cell, `DENY` for every "–" cell, and `ALLOW_IF_RUN_CREATOR` for `simtj-scenario-runner` on `run.cancel`, with `admin.users.manage` and `zones.manage` each granted `ALLOW` to `simtj-admin` only and `DENY` to every other Role, and `studyArea.prepare` and `demand.edit` each granted `ALLOW` to `simtj-admin` and `simtj-scenario-admin` and `DENY` to `simtj-scenario-runner` and `simtj-player` (D-14, see Assumptions A-17).
7. WHEN a TS test compares the TS and Python Role, `ROLE_RANK`, Permission, `PERMISSION_KIND` and Permission_Matrix exports, THE Contracts_Package SHALL find identical members, order and values.
8. THE `ProjectMembership` Contract SHALL be a Strict_Object containing `schemaVersion`, `projectId`, `userSub`, `addedBy` and `addedAt`, with `userSub` and `addedBy` as UUID strings holding Cognito `sub` values and `addedAt` as a timestamp per Requirement 1 criterion 7.
9. IF a `ProjectMembership` document contains a `role` field or any other undeclared property, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document, so that a role is never stored per project.
10. THE Authorizer SHALL return `{ "allowed": true, "reason": null }` when access is granted and `{ "allowed": false, "reason": <reason> }` when denied, with `reason` restricted to `ROLE_DENIED`, `NOT_A_MEMBER` or `NOT_RUN_CREATOR`.
11. WHEN the Authorizer receives `role` `simtj-admin`, THE Authorizer SHALL decide from the Permission_Matrix alone and ignore `isProjectMember`, so that Admin acts on every project without membership.
12. IF the Authorizer receives a Role other than `simtj-admin` with `isProjectMember` `false`, THEN THE Authorizer SHALL return reason `NOT_A_MEMBER` for every Permission.
13. IF the Authorizer receives a project member whose Permission_Matrix grant is `DENY`, THEN THE Authorizer SHALL return reason `ROLE_DENIED`.
14. IF the Authorizer receives `role` `simtj-scenario-runner`, Permission `run.cancel`, `isProjectMember` `true` and `isRunCreator` `false`, THEN THE Authorizer SHALL return reason `NOT_RUN_CREATOR`.
15. IF the Authorizer receives `role` `null`, THEN THE Authorizer SHALL return reason `ROLE_DENIED` for every Permission, so that a user in none of the four groups is denied (see Assumptions A-12).
16. THE Authorizer SHALL be a pure function in TS and Python that performs no I/O, reads no clock and reads no environment variable.
17. WHEN the Role_Resolver receives a list of Cognito user pool group names, THE Role_Resolver SHALL return the highest-ranked Role by `ROLE_RANK` among the names that equal a Role value, ignoring every other name.
18. IF the Role_Resolver receives a list that contains no Role value, including an empty list, THEN THE Role_Resolver SHALL return `null`.
19. THE Contracts_Package SHALL export the constant `AUTHZ_REASON_ERROR_CODE` in TS and Python that maps `ROLE_DENIED` and `NOT_RUN_CREATOR` to `ErrorEnvelope` code `FORBIDDEN` and `NOT_A_MEMBER` to code `NOT_FOUND`, so that a role denial inside a project the user can see returns `FORBIDDEN` and a non-member receives no hint that the project exists.
20. FOR ALL combinations of `role` (the four Role values and `null`), the 22 Permission values, `isProjectMember` and `isRunCreator` (440 cases, enumerated exhaustively), THE TS and Python Authorizer implementations SHALL return identical `{ allowed, reason }` results (parity property).
21. FOR ALL subsets of the four Role values, each with and without one unrecognized group name (32 cases, enumerated exhaustively), THE TS and Python Role_Resolver implementations SHALL return identical results (parity property).
22. FOR ALL pairs of Roles where the first ranks higher than the second in `ROLE_RANK`, and FOR ALL Permissions, `isProjectMember` and `isRunCreator` values, WHEN the Authorizer allows the lower Role, THE Authorizer SHALL allow the higher Role (monotonicity property).
23. FOR ALL Write_Permissions and all `isProjectMember` and `isRunCreator` values, THE Authorizer SHALL return `allowed` `false` for `role` `simtj-player`, except for `helper.use`, the only Write_Permission the 3D Player holds, whose only write is clearing the caller's own Helper memory (invariant property; amended 2026-11-28, DC-54). The exceptions are the exported `PLAYER_WRITE_EXCEPTIONS`, exactly `['helper.use']`.
24. THE `AllowlistUser` Contract SHALL be a Strict_Object containing `userSub` (UUID string holding the Cognito `sub`), `email`, `role` (a Role value), `enabled` (boolean), `createdAt` and an optional `lastSignInAt`, with both timestamps per Requirement 1 criterion 7.
25. THE `CreateAllowlistUserRequest` Contract SHALL be a Strict_Object containing `email` and `role` (a Role value).
26. THE `ChangeRoleRequest` Contract SHALL be a Strict_Object containing exactly `role` (a Role value).
27. THE `AllowlistUser` and `CreateAllowlistUserRequest` `email` field SHALL be a lowercase email address of at most `MAX_EMAIL_LENGTH` (254) characters, with a local part of at most 64 characters, per the RFC 5321 length limits.
28. IF an `email` value contains an uppercase character, exceeds `MAX_EMAIL_LENGTH` characters or has a local part longer than 64 characters, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with an error at path `/email`.
29. IF a `CreateAllowlistUserRequest` or `ChangeRoleRequest` contains a `role` that is not a Role value, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with an error at path `/role`.
30. THE Contracts_Package SHALL export the `ProjectMemberView` Contract, one item of the `GET /projects/{projectId}/members` response, as a Strict_Object containing `userSub`, `email`, `displayName`, `role`, `addedBy` and `addedAt`, where `userSub`, `addedBy` and `addedAt` follow criterion 8, `email` follows criterion 27, `displayName` is a string of 1 to `MAX_NAME_LENGTH` characters, and `role` is a Role value.
31. THE `ProjectMemberView` Contract SHALL allow `email`, `displayName` and `role` each to be `null`, for a Cognito user that has no such attribute or no Role group, so that the API reports missing Cognito data instead of inventing a value.
32. THE Contracts_Package SHALL export the `ProjectMemberListResponse` Contract as a Strict_Object containing `items` (0 to `MAX_MEMBERS_PAGE` `ProjectMemberView` entries) and `nextCursor` (an opaque string of at most 2,048 characters, or `null`).
33. THE `ProjectMemberView` Contract SHALL be a response view read server-side from Cognito, and THE `ProjectMembership` Contract SHALL keep rejecting a `role`, `email` or `displayName` field under criterion 9, so that the stored membership item carries no role and no personal data.

### Requirement 24: Zones and demand inputs contracts (REQ-DATA-CONTRACTS-24, P0)

**User Story:** As a development agent building zone drawing, the OD table editor, the demand inputs API or the Demand_Builder, I want one definition of zones, traffic inputs, OD matrices, time profiles, vehicle classes and demand builds in both languages, so that the editor, the API and the Python builder accept and reject the same demand inputs and every demand revision records how it was made (D-14).

#### Acceptance Criteria

Shapes and constants

1. THE Contracts_Package SHALL export, in addition to the Contracts of Requirement 1 criterion 1, the Contracts `ZoneInput`, `CreateZoneSetRequest`, `Zone`, `ZoneSet`, `ZoneSetManifest`, `TrafficInput`, `OdCell`, `OdMatrix`, `TimeProfile`, `CreateDemandBuildRequest`, `DemandRequest`, `DemandBuild`, `DemandSwitch` and `DemandSwitchRequest`, each defined as a Strict_Object with every nested object a Strict_Object.
2. THE Contracts_Package SHALL export the `VehicleClass` enum in TS and Python with exactly the values `passenger`, `taxi`, `motorcycle`, `delivery`, `truck`, `trailer`, `coach` and `bicycle`, in that order.
3. THE Contracts_Package SHALL export the Contract_Constants `MAX_ZONES` (40), `MAX_EDGES_PER_ZONE` (2,000), `MAX_TRAFFIC_INPUTS` (200), `MAX_OD_CELLS` (`MAX_ZONES` squared multiplied by the number of `VehicleClass` values, 12,800), `MAX_VEHICLES_PER_HOUR_PER_CELL` (10,000), `MAX_TIME_SLICES` (96) and `MAX_UNROUTABLE_TRIP_IDS` (1,000), under the rules of Requirement 20 (see Assumptions A-19).
4. THE Contracts_Package SHALL export the constant `SYNTHETIC_DEMAND` holding the string `SYNTHETIC_DEMAND`, identical in TS and Python.
5. THE `Zone` Contract SHALL be a GeoJSON Feature whose `geometry` is a Polygon under Requirement 2 and whose `properties` contain `zoneId`, `name`, `kind`, `gatewayEdgeIds`, `sourceEdgeIds` and `sinkEdgeIds`, with `kind` restricted to `INTERNAL` or `SURROUNDING`, `zoneId` and every edge ID in the SUMO-native form of Requirement 19 criterion 4, `name` from 1 to `MAX_NAME_LENGTH` characters, and each edge list holding 0 to `MAX_EDGES_PER_ZONE` unique edge IDs.
6. THE `ZoneInput` Contract SHALL equal the `Zone` Contract without `sourceEdgeIds` and `sinkEdgeIds`, so that the server derives source and sink edges and a client cannot set them.
7. IF a `Zone` or `ZoneInput` with `kind` `INTERNAL` has a non-empty `gatewayEdgeIds`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with an error at path `/properties/gatewayEdgeIds`.
8. IF a `Zone` with `kind` `SURROUNDING` lists in `sourceEdgeIds` or `sinkEdgeIds` an edge ID absent from its `gatewayEdgeIds`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with an error naming the edge ID.
9. THE `CreateZoneSetRequest` Contract SHALL contain `zones` (a GeoJSON FeatureCollection of `ZoneInput` features) and `parentZoneSetRevisionId` (a `zoneSetRevisionId` or `null`).
10. THE `ZoneSet` Contract SHALL be the `zones.geojson` document: a GeoJSON FeatureCollection of `Zone` features carrying the members `schemaVersion`, `zoneSetRevisionId` and `networkRevisionId`.
11. IF a `CreateZoneSetRequest` `zones` or a `ZoneSet` holds more than `MAX_ZONES` features, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with top-level code `VALIDATION_ERROR` and a `fieldErrors` entry with code `TOO_MANY_ZONES` at the path of the `features` array.
12. THE `ZoneSetManifest` Contract SHALL contain `schemaVersion`, `zoneSetRevisionId`, `parentZoneSetRevisionId`, `networkRevisionId`, `areaId`, `zoneCount`, `gatewayToleranceMeters`, `artifacts`, `createdBy` (a UUID string holding the Cognito `sub`) and `createdAt`, with `artifacts` entries in the form of Requirement 9 criterion 4 and roles restricted to `zonesGeojson` and `zonesTaz`.
13. IF a `ZoneSetManifest` lacks exactly one `artifacts` entry for each of the roles `zonesGeojson` and `zonesTaz`, or has a `zoneCount` outside 1 to `MAX_ZONES`, THEN THE Zod_Schemas SHALL reject the manifest.
14. THE `TrafficInput` Contract SHALL contain `edgeId`, `zoneId` and `direction`, with `direction` restricted to `SOURCE`, `SINK` or `BOTH`.
15. THE `OdCell` Contract SHALL contain `originZoneId`, `destinationZoneId`, `vehicleClass` (a `VehicleClass` value) and `vehiclesPerHour`, an integer from 0 to `MAX_VEHICLES_PER_HOUR_PER_CELL`.
16. THE `OdMatrix` Contract SHALL be an array of 0 to `MAX_OD_CELLS` `OdCell` entries.
17. IF two `OdCell` entries of one `OdMatrix` share an OD_Key, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with an error at path `/odMatrix/{index}` naming the second entry.
18. IF an `OdCell` `vehicleClass` is `bus`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with top-level code `VALIDATION_ERROR` and a `fieldErrors` entry with code `OD_BUS_NOT_ALLOWED` at path `/odMatrix/{index}/vehicleClass` and a message stating that buses come from scenario transit lines (see Assumptions A-20).
19. THE `TimeProfile` Contract SHALL contain `timeWindow` (`startSeconds`, an integer of at least 0, and `endSeconds`, an integer greater than `startSeconds`), `sliceSeconds` (a positive integer) and `sliceShares` (1 to `MAX_TIME_SLICES` finite numbers from 0 to 1).
20. THE `CreateDemandBuildRequest` Contract SHALL contain `zoneSetRevisionId`, `trafficInputs` (0 to `MAX_TRAFFIC_INPUTS` `TrafficInput` entries), `odMatrix`, an optional `timeProfile` and `seed` (an integer from 0 to 2,147,483,647), and IF the request contains a `projectId`, `networkRevisionId`, `demandRevisionId`, `status`, `synthetic` or `vTypes` field, THEN THE Zod_Schemas SHALL reject the request as an undeclared property.
21. IF two `TrafficInput` entries of one request share an `edgeId`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the request with an error at path `/trafficInputs/{index}` naming the second entry.
22. THE `DemandRequest` Contract SHALL contain every field of `CreateDemandBuildRequest` plus `projectId`, `networkRevisionId` and an optional `correlationId`.
23. THE Contracts_Package SHALL export `VTYPE_DEFAULTS` in TS and Python with identical contents: a `version` string in `MAJOR.MINOR.PATCH` form and, for every `VehicleClass` value and no other key, an entry holding `vClass` (the matching SUMO vClass), `length`, `maxSpeed`, `accel` and `decel` as finite positive numbers, and `sigma` as a finite number from 0 to 1.
24. THE Fixture_Suite SHALL contain a snapshot of `VTYPE_DEFAULTS` with its `version`, and IF any `VTYPE_DEFAULTS` value differs from the snapshot while `version` equals the snapshot `version`, THEN THE Contracts_Package test SHALL fail, so that every change of vehicle parameters changes the recorded `version`.

Demand builds and demand switches

25. THE `DemandBuild` Contract SHALL contain `schemaVersion`, `demandBuildId`, `projectId`, `zoneSetRevisionId`, `networkRevisionId`, `inputsS3Key`, `status`, `synthetic` fixed to the literal `true`, `dataLabel` fixed to the literal `SYNTHETIC_DEMAND`, `createdBy` (a UUID string holding the Cognito `sub`), `correlationId` and `createdAt`, plus an optional `demandRevisionId` and an optional `failure`, with `status` restricted to `PENDING`, `BUILDING`, `READY` or `FAILED`.
26. IF a `DemandBuild` has `status` `READY` and no `demandRevisionId`, or a `demandRevisionId` with any other `status`, THEN THE Zod_Schemas SHALL reject the document.
27. IF a `DemandBuild` has `status` `FAILED` and no `failure`, or a `failure` with any other `status`, THEN THE Zod_Schemas SHALL reject the document.
28. THE `DemandBuild` `failure` object SHALL contain an `ErrorEnvelope` `code`, a `message` of at most `MAX_MESSAGE_LENGTH` characters and `retryable`, with `retryable` equal to the value mapped to `code` in the table of Requirement 6 criterion 3.
29. THE `DemandSwitch` Contract SHALL contain `fromDemandRevisionId`, `toDemandRevisionId`, `selectedBy` (a UUID string holding the Cognito `sub`) and `selectedAt`.
30. IF a `DemandSwitch` has `fromDemandRevisionId` equal to `toDemandRevisionId`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with a `fieldErrors` entry with code `DEMAND_REVISION_UNCHANGED` at path `/toDemandRevisionId`.
31. THE `DemandSwitchRequest` Contract SHALL contain exactly `expectedHeadVersionId` (a scenario version ID) and `demandRevisionId`.
32. THE `ScenarioVersion` Contract SHALL contain an optional `demandSwitch` (a `DemandSwitch`), and IF `demandSwitch` is present and its `toDemandRevisionId` differs from the version's `demandRevisionId`, THEN THE Zod_Schemas SHALL reject the version.

Demand revision manifest additions

33. THE `DemandRevisionManifest` Contract SHALL contain, in addition to the fields of Requirement 9 criterion 5, the fields `zoneSetRevisionId`, `assumptions`, `routability`, `dataLabel` and `provenance`.
34. THE `DemandRevisionManifest` `assumptions` object SHALL contain `method` fixed to the literal `ZONES_OD2TRIPS_DUAROUTER`, `zoneSetRevisionId`, `odTotalsByVehicleClass` (a map from `VehicleClass` values to non-negative integers), `vTypeDefaultsVersion`, `timeProfile` (a `TimeProfile`) and `sumoVersion` matching `^\d+\.\d+\.\d+`.
35. THE `DemandRevisionManifest` `routability` object SHALL contain `requestedTrips`, `routedTrips`, `unroutableTrips`, `byVehicleClass` (a map from `VehicleClass` values to objects with the same three counts) and `unroutableTripIds` (0 to `MAX_UNROUTABLE_TRIP_IDS` SUMO-native IDs), with every count a non-negative integer.
36. IF a `DemandRevisionManifest` has `requestedTrips` different from `routedTrips` plus `unroutableTrips` in the totals or in any `byVehicleClass` entry, or totals different from the sum of the `byVehicleClass` entries, or `tripCount` different from `routedTrips`, THEN THE Zod_Schemas SHALL reject the manifest, so that no trip is dropped without being counted.
37. IF a `DemandRevisionManifest` has `assumptions.zoneSetRevisionId` different from `zoneSetRevisionId`, THEN THE Zod_Schemas SHALL reject the manifest.
38. THE `DemandRevisionManifest` Contract SHALL fix `dataLabel` to the literal `SYNTHETIC_DEMAND` for schema major version 1, in addition to `synthetic` `true` under Requirement 9 criterion 6.
39. THE `DemandRevisionManifest` `provenance` object SHALL contain `correlationId` and `inputFingerprint` in the `sha256:<64 hex>` form (see Assumptions A-21).
40. THE `DemandRevisionManifest` Contract SHALL restrict `artifacts[].role` to `odInputs`, `vtypes`, `trips` and `routes`, and IF the manifest lacks exactly one entry for each of these roles, THEN THE Zod_Schemas SHALL reject the manifest.

IDs and keys

41. THE Contracts_Package SHALL export ID regexes for the prefixes `zones-` (`zoneSetRevisionId`) and `dbuild-` (`demandBuildId`) in the form of Requirement 19 criterion 1.
42. THE Key_Builder SHALL provide functions in TS and Python for the zone set revision keys `projects/{projectId}/areas/{areaId}/zone-sets/{zoneSetRevisionId}/zones.geojson`, `.../zones.taz.xml` and `.../manifest.json`.
43. THE Key_Builder SHALL provide functions in TS and Python for the demand build inputs key `projects/{projectId}/demand-builds/{demandBuildId}/inputs.json` and for the demand revision artifact keys `od-inputs.json`, `vtypes.add.xml`, `trips.trips.xml` and `routes.rou.xml` under `projects/{projectId}/demand/{demandRevisionId}/`.
44. THE Key_Builder functions of criteria 42 and 43 SHALL follow Requirement 22 criteria 4 and 7, and SHALL be included in the parity property of Requirement 22 criterion 5 and the `parseKey` round-trip property of Requirement 22 criterion 6.

Error codes

45. THE `ErrorEnvelope` `code` enum of Requirement 6 criterion 2 SHALL also contain `OD_UNKNOWN_ZONE`, `OD_BUS_NOT_ALLOWED`, `OD_SURROUNDING_SELF_PAIR`, `ZONE_HAS_NO_SOURCE`, `ZONE_HAS_NO_SINK`, `TRAFFIC_INPUT_NOT_GATEWAY`, `ZONE_SET_NOT_READY`, `ZONE_SET_NETWORK_MISMATCH`, `ZONE_SET_CHECKSUM_MISMATCH` and `NETWORK_NOT_READY`.
46. THE error code table of Requirement 6 criterion 3 SHALL map `OD_UNKNOWN_ZONE`, `OD_BUS_NOT_ALLOWED`, `OD_SURROUNDING_SELF_PAIR`, `ZONE_HAS_NO_SOURCE`, `ZONE_HAS_NO_SINK` and `TRAFFIC_INPUT_NOT_GATEWAY` to HTTP 400 and `retryable` `false`; `ZONE_SET_NOT_READY` and `ZONE_SET_NETWORK_MISMATCH` to HTTP 409 and `retryable` `false`; `ZONE_SET_CHECKSUM_MISMATCH` to HTTP 500 and `retryable` `false`; and `NETWORK_NOT_READY` to HTTP 409 and `retryable` `true` (see Assumptions A-22).
47. THE Contracts_Package SHALL export the constant `FIELD_ERROR_CODES` in TS and Python that maps each of `NOT_A_BOX`, `INVALID_POLYGON`, `SELF_INTERSECTING`, `OUTSIDE_SERVICE_REGION`, `INTERNAL_ZONE_OUTSIDE_STUDY_AREA`, `SURROUNDING_ZONE_INSIDE_STUDY_AREA`, `GATEWAY_EDGE_UNKNOWN`, `GATEWAY_EDGE_NOT_ON_BOUNDARY`, `DUPLICATE_ZONE_ID`, `DUPLICATE_ZONE_NAME`, `TOO_MANY_ZONES`, `ZONE_HAS_NO_EDGES`, `DEMAND_SWITCH_REQUIRED`, `DEMAND_REVISION_UNCHANGED` and `OD_BUS_NOT_ALLOWED` to `retryable` `false`, for use as `fieldErrors[].code` values under the top-level code `VALIDATION_ERROR` (`geospatial-persistence` A-06).
48. WHEN a TS test compares the TS and Python `VehicleClass`, `VTYPE_DEFAULTS`, `SYNTHETIC_DEMAND`, `FIELD_ERROR_CODES` and error code table exports, THE Contracts_Package SHALL find identical members, order and values.

Shared demand draft fixtures

49. THE Fixture_Suite SHALL contain shared demand draft fixtures under `packages/contracts/fixtures/demand-drafts/`, each holding a `CreateDemandBuildRequest`, the `ZoneSet` the request refers to, and an expected file listing the expected error code and JSON Pointer path, or no error for a valid draft (`2d-editor` A-18).
50. THE shared demand draft fixtures SHALL contain at least one valid draft, and at least one invalid draft for each of `OD_UNKNOWN_ZONE`, `OD_BUS_NOT_ALLOWED`, `OD_SURROUNDING_SELF_PAIR`, `ZONE_HAS_NO_SOURCE`, `ZONE_HAS_NO_SINK`, `TRAFFIC_INPUT_NOT_GATEWAY`, a duplicate OD_Key, a negative and a fractional `vehiclesPerHour`, a `timeWindow` length that is not a multiple of 3600, a `sliceShares` length that differs from the slice count, and `sliceShares` that do not sum to 1 within 0.0001.
51. WHEN `pnpm --filter @simtj/contracts test` and `uv run pytest packages/contracts/python` run, THE Zod_Schemas and THE Pydantic_Models SHALL accept every `ZoneSet` of the shared demand draft fixtures and SHALL accept or reject each `CreateDemandBuildRequest` exactly as its expected file states for the schema-level checks of criteria 15 to 21.
52. THE Contracts_Package SHALL export the path of the shared demand draft fixtures in TS and Python, so that the Demand_Draft_Validator of `2d-editor` and the Demand_Builder of `synthetic-demand` load the same files and assert the expected code and path.

Properties

53. FOR ALL valid instances of `Zone`, `ZoneSet`, `ZoneSetManifest`, `CreateZoneSetRequest`, `TrafficInput`, `OdCell`, `OdMatrix`, `TimeProfile`, `CreateDemandBuildRequest`, `DemandRequest`, `DemandBuild`, `DemandSwitch`, `DemandSwitchRequest` and the extended `DemandRevisionManifest`, in a generated corpus of at least 200 instances per Contract written by fast-check in TS and read in Python, and at least 200 per Contract written by Hypothesis in Python and read in TS, parsing then serializing SHALL produce canonical JSON equal to the input in both languages (round-trip property TS ↔ JSON ↔ Python).
54. FOR ALL generated `CreateDemandBuildRequest`, `DemandRequest` and `OdMatrix` documents in which at least one `OdCell` has `vehicleClass` `bus`, at any index, THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with a `fieldErrors` entry with code `OD_BUS_NOT_ALLOWED` at the path of that cell (property test, fast-check and Hypothesis, default budget of 100 examples).
55. FOR ALL documents that THE Zod_Schemas or THE Pydantic_Models accept, no `vehicleClass` value and no `VTYPE_DEFAULTS` key SHALL equal `bus` (invariant property, same generators as criterion 53).
56. FOR ALL `OdMatrix` documents that THE Zod_Schemas or THE Pydantic_Models accept, the OD_Keys SHALL be pairwise distinct, and FOR ALL accepted `OdMatrix` documents with one entry duplicated at a generated index, THE Zod_Schemas and THE Pydantic_Models SHALL reject the result at path `/odMatrix/{index}` of the second occurrence (invariant and error-condition property, fast-check and Hypothesis, default budget of 100 examples).
57. FOR ALL generated `DemandRevisionManifest` documents whose routability counts violate criterion 36 by exactly one injected change, THE Zod_Schemas and THE Pydantic_Models SHALL reject the manifest (error-condition property, default budget of 100 examples).

Shared demand draft fixtures, amended after design

58. THE shared demand draft fixture `od-bus` SHALL contain exactly one defect, a `bus` `OdCell`, and its expected file SHALL state the schema-layer result of criterion 18 and the builder-layer result top-level code `OD_BUS_NOT_ALLOWED` with a `fieldErrors` entry with code `OD_BUS_NOT_ALLOWED` at path `/odMatrix/{index}/vehicleClass` of that cell (`synthetic-demand` Requirement 11 criterion 15).
59. THE shared demand draft fixtures SHALL contain the fixture `od-bus-mixed`, holding one `bus` `OdCell` and one other schema defect, a negative `vehiclesPerHour` on another `OdCell`, and its expected file SHALL state top-level code `VALIDATION_ERROR` with both `fieldErrors` entries at the schema layer and at the builder layer (`synthetic-demand` Requirement 11 criterion 16).
60. THE shared demand draft fixtures SHALL contain the fixture `slice-not-minute-aligned`, whose `startSeconds` is not a multiple of 60 and which is otherwise valid, and its expected file SHALL state schema-layer acceptance and the builder-layer result `VALIDATION_ERROR` at path `/timeProfile` (`synthetic-demand` Requirement 11 criterion 13).

### Requirement 25: Operation target key and candidate merge (REQ-DATA-CONTRACTS-25, P0)

**User Story:** As a development agent building the approval endpoint, the 2D editor or the planning agent, I want one definition of what an operation targets and one merge rule for an approved candidate, so that TypeScript and Python build the same merged patch set from a source version and a planning candidate (G1).

#### Acceptance Criteria

1. THE Contracts_Package SHALL export the pure function `operationTargetKey(operation)` in TS and Python, returning `edge` plus `edgeId` for `REVERSE_DIRECTION` and `SET_EDGE_DIRECTION`, `signal` plus `junctionId` plus `phaseId` for `SET_SIGNAL_PHASE`, and `route` plus `routeId` for `UPSERT_TRANSIT_ROUTE` and `REMOVE_TRANSIT_ROUTE`, with the parts joined by the character U+0000.
2. THE Zod_Schemas SHALL apply the `CONFLICTING_OPERATIONS` rule of Requirement 4 criterion 8 as "two operations of one patch set share an Operation_Target_Key", so that the conflict rule and the merge rule use one definition.
3. THE Contracts_Package SHALL export the pure function `mergeCandidateOperations(sourceOperations, candidateOperations)` in TS and Python, returning the source operations whose Operation_Target_Key is absent from the candidate operations, in source order, followed by every candidate operation, in candidate order.
4. THE `mergeCandidateOperations` function SHALL keep each operation, including its `opId`, unchanged, and SHALL perform no I/O, read no clock and read no environment variable.
5. IF the merged operations exceed `MAX_OPERATIONS_PER_PATCH_SET` or contain a repeated `opId`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the `PatchSet` built from them under Requirement 4 criteria 5 and 6.
6. FOR ALL generated pairs of a valid source operation list and a valid candidate operation list, the result of `mergeCandidateOperations` SHALL contain every candidate operation, SHALL contain pairwise distinct Operation_Target_Keys, and SHALL contain a source operation exactly when its Operation_Target_Key is absent from the candidate operations (invariant property, fast-check and Hypothesis, default budget of 100 examples).
7. FOR ALL generated source and candidate operation lists, merging the candidate operations into the result of a first merge SHALL return the result of the first merge (idempotence property), and merging an empty candidate list SHALL return the source operations unchanged.
8. FOR ALL generated source and candidate operation lists in a corpus of at least 200 cases, THE TS and Python implementations of `operationTargetKey` and `mergeCandidateOperations` SHALL return identical results (parity property).

### Requirement 26: Project deletion record and project-scoped keys (REQ-DATA-CONTRACTS-26, P0)

**User Story:** As a development agent building the Admin project deletion of `geospatial-persistence` Requirement 29 or its infrastructure in `infrastructure-security` Requirement 22, I want one deletion status shape and one set of deletion key functions in both languages, so that the API, the worker, the web shell and `integrated-e2e` read the same status and reach every project item without a `Scan` (G6).

#### Acceptance Criteria

Shape

1. THE Contracts_Package SHALL export, in addition to the Contracts of Requirement 1 criterion 1, the `ProjectDeletionRecord` Contract as a Strict_Object with every nested object a Strict_Object, used both as the stored Project_Deletion_Record and as the response body of `DELETE /projects/{projectId}` and `GET /projects/{projectId}/deletion`.
2. THE `ProjectDeletionRecord` Contract SHALL contain the required fields `schemaVersion`, `projectId`, `status`, `requestedBy`, `startedAt` and `correlationId`, plus the conditional fields `finishedAt`, `deletedObjectCount`, `deletedItemCount`, `failure` and `expiresAt`.
3. THE `ProjectDeletionRecord` Contract SHALL restrict `status` to `DELETING`, `DELETED` or `FAILED`, SHALL define `projectId` by the `prj-` regex of Requirement 19 criterion 1, `requestedBy` as a UUID string holding the Cognito `sub` of the requesting Admin, `correlationId` as a UUID string, and `startedAt` and `finishedAt` as timestamps per Requirement 1 criterion 7.
4. THE `ProjectDeletionRecord` Contract SHALL define `deletedObjectCount` and `deletedItemCount` as non-negative integers.
5. THE `ProjectDeletionRecord` `failure` object SHALL contain exactly `code`, an `ErrorEnvelope` code of Requirement 6 criterion 2, and `retryable`, equal to the value mapped to `code` in the table of Requirement 6 criterion 3.
6. THE `ProjectDeletionRecord` Contract SHALL define `expiresAt` as Epoch_Seconds, as an exception to Requirement 1 criterion 7, because `expiresAt` is the DynamoDB TTL attribute of the Projects_Table (see Assumptions A-26).

Status coupling

7. IF a `ProjectDeletionRecord` has `status` `DELETING` and contains `finishedAt`, or has `status` `DELETED` or `FAILED` and lacks `finishedAt`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with an error at path `/finishedAt`.
8. IF a `ProjectDeletionRecord` has `status` `DELETED` and lacks `deletedObjectCount`, `deletedItemCount` or `expiresAt`, or has another `status` and contains any of these fields, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with an error at the path of the first such field in the order `deletedObjectCount`, `deletedItemCount`, `expiresAt`.
9. IF a `ProjectDeletionRecord` has `status` `FAILED` and lacks `failure`, or has another `status` and contains `failure`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with an error at path `/failure`.
10. IF a `ProjectDeletionRecord` has a `finishedAt` earlier than `startedAt`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with an error at path `/finishedAt`.
11. IF a `ProjectDeletionRecord` with `status` `DELETED` has an `expiresAt` different from the whole seconds of `finishedAt` since 1970-01-01T00:00:00Z, rounded down, plus `PROJECT_DELETION_RECORD_RETENTION_SECONDS`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with an error at path `/expiresAt`.

Project deletion flag

12. THE `Project` Contract SHALL contain an optional boolean `deleting`, which `geospatial-persistence` sets to `true` when a deletion starts, and THE Contracts_Package SHALL treat an absent `deleting` as `false`.
13. THE request Contract for creating a project of Requirement 1 criterion 8 SHALL contain no `deleting` field, and IF a client supplies `deleting`, THEN THE Zod_Schemas SHALL reject the request as an undeclared property.

Keys

14. THE Key_Builder SHALL provide the function `projectDeletionRecordKey(projectId)` in TS and Python, returning `{ "PK": "PROJECTDELETION#<projectId>", "SK": "META" }`.
15. THE Key_Builder SHALL provide the function `projectItemsPartitionValue(projectId)` in TS and Python, returning the Project_Items_Partition_Value `PROJECTITEMS#<projectId>`.
16. THE Key_Builder functions of criteria 14 and 15 SHALL validate `projectId` under Requirement 22 criterion 4 and SHALL be included in the parity property of Requirement 22 criterion 5.
17. FOR ALL pairs of distinct valid `projectId` values in a generated corpus, including pairs where one `projectId` is a string prefix of the other, THE Key_Builder functions of criteria 14 and 15 SHALL return distinct values, and stripping the prefix `PROJECTITEMS#` or `PROJECTDELETION#` SHALL return the original `projectId` (round-trip property, fast-check and Hypothesis, 100 runs each).

Properties

18. FOR ALL generated `ProjectDeletionRecord` candidates covering every `status` value combined with every presence and absence of `finishedAt`, `deletedObjectCount`, `deletedItemCount`, `failure` and `expiresAt`, THE Zod_Schemas and THE Pydantic_Models SHALL each accept a candidate exactly when a reference predicate of criteria 7 to 11 holds (model-based property, fast-check and Hypothesis, 100 runs each).
19. FOR ALL generated `ProjectDeletionRecord` candidates of criterion 18, written by fast-check in TS and read in Python, and written by Hypothesis in Python and read in TS, THE Zod_Schemas and THE Pydantic_Models SHALL return the same accept or reject decision and the same `fieldErrors[].path` values (parity property, 100 runs each).
20. FOR ALL valid `ProjectDeletionRecord` documents, parsing then serializing SHALL produce canonical JSON equal to the input in TS and in Python (round-trip property, fast-check and Hypothesis, 100 runs each).
21. FOR ALL valid `ProjectDeletionRecord` documents with `status` `DELETED`, changing `status` to `DELETING` or `FAILED` without changing any other field SHALL produce a document that THE Zod_Schemas and THE Pydantic_Models reject (error-condition property, fast-check and Hypothesis, 100 runs each).

### Requirement 27: Evaluation report list (REQ-DATA-CONTRACTS-27, P0)

**User Story:** As a development agent building the evaluation report list route of `ai-evaluation-agent` Requirement 20 or the Report_Panel of `scenario-comparison`, I want one list response shape in both languages, so that the API returns, and the web app reads, only the summary fields of finished reports (G4).

#### Acceptance Criteria

1. THE Contracts_Package SHALL export, in addition to the Contracts of Requirement 1 criterion 1, the Contracts `EvaluationReportSummary` and `EvaluationReportList`, each defined as a Strict_Object.
2. THE `EvaluationReportSummary` Contract SHALL contain exactly `requestId` (the `req-` regex of Requirement 19 criterion 1), `reportId` (the `rep-` regex of Requirement 19 criterion 1), `goal` (a value of Requirement 14 criterion 2, or `null` for a request sent without a goal), `locale` (`es-MX` or `en-US`) and `createdAt` (a timestamp per Requirement 1 criterion 7).
3. IF an `EvaluationReportSummary` contains a `createdBy`, `resultS3Key`, `status`, `narrative`, `findings` or any other undeclared property, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document as an undeclared property under Requirement 1 criterion 3.
4. THE `EvaluationReportList` Contract SHALL contain exactly `items`, holding 0 to `MAX_EVALUATION_REPORTS_PAGE` `EvaluationReportSummary` entries.
5. IF an `EvaluationReportList` holds more than `MAX_EVALUATION_REPORTS_PAGE` items, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with an error at path `/items`.
6. IF two `items` entries of one `EvaluationReportList` share a `requestId`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with an error at path `/items/{index}/requestId` of the second entry.
7. FOR ALL valid `EvaluationReportList` documents, parsing then serializing SHALL produce canonical JSON equal to the input in TS and in Python (round-trip property, fast-check and Hypothesis, 100 runs each).

### Requirement 28: Network geometry (REQ-DATA-CONTRACTS-28, P0)

**User Story:** As a development agent building the 2D editor, I want one per-revision document that carries the network as SUMO understands it (lanes, junction shapes and the turn movements inside junctions), so that the editor draws a visually continuous network with lane counts, widths, allowed vehicle classes, speeds and signal-controlled links, without re-deriving them from `roads.geojson`.

#### Acceptance Criteria

1. THE Contracts_Package SHALL export the Contract `NetworkGeometry`, defined as a Strict_Object with `schemaVersion`, `networkRevisionId` (the `net-` regex of Requirement 19 criterion 1), `sumoVersion`, `generatedFrom` (a `sha256:` checksum of the `network.net.xml` the document was derived from), `counts` (`edges`, `lanes`, `connections` and `junctions`), `bboxWgs84`, `lanes`, `connections` and `junctions`. Every position is WGS84 `[longitude, latitude]`, written rounded to 7 decimals by the producer, and SUMO local x/y is never present.
2. EACH `lanes` entry SHALL contain exactly `laneId`, `edgeId`, `index` (0 to `MAX_LANES_PER_EDGE`), `shape` (a GeoJSON `LineString` of 2 to `MAX_POLYLINE_POSITIONS` positions), `widthMeters` (greater than 0, at most `MAX_LANE_WIDTH_METERS`), `speedMps` (greater than 0, at most `MAX_SPEED_MPS`), `allow` (0 to `MAX_SUMO_VCLASSES` members of the closed `SUMO_VEHICLE_CLASSES` enum, which excludes SUMO's deprecated aliases) and `lengthMeters` (greater than 0, at most `MAX_LANE_LENGTH_METERS`). The identifiers use the SUMO ID rule of Requirement 19 criterion 4.
3. EACH `connections` entry SHALL contain exactly `id`, `fromLaneId`, `toLaneId`, `viaLaneId` (the internal lane), `junctionId`, `shape` (a `LineString`), `direction` (one of `s`, `l`, `r`, `t`, `L`, `R`), `state` (a SUMO link state) and the nullable pair `tlsLinkIndex` (0 to `MAX_TLS_LINK_INDEX`) and `tlsId`.
4. EACH `junctions` entry SHALL contain exactly `junctionId`, `type` (a closed SUMO junction type enum without `internal` and `district`), `position`, `shape` (a closed `Polygon`, or `null` for a degenerate SUMO shape, in which case readers draw `position`), `signalized` and the nullable `tlsId`.
5. IF two `lanes` entries share a `laneId`, two `connections` entries share an `id`, or two `junctions` entries share a `junctionId`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with a `DUPLICATE` error at the identifier path of the later entry.
6. IF exactly one of a connection's `tlsId` and `tlsLinkIndex` is `null`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with `INVARIANT_VIOLATED` at `/connections/{index}/tlsId`.
7. IF a junction's `signalized` differs from `tlsId !== null`, THEN THE Zod_Schemas and THE Pydantic_Models SHALL reject the document with `INVARIANT_VIOLATED` at `/junctions/{index}/signalized`.
8. THE Contracts_Package SHALL bound the document with `MAX_NETWORK_GEOMETRY_LANES`, `MAX_NETWORK_GEOMETRY_CONNECTIONS`, `MAX_NETWORK_GEOMETRY_JUNCTIONS` and the byte ceiling `MAX_NETWORK_GEOMETRY_BYTES`, sized from the measured real development network with headroom (DC-41), and the Fixture_Suite SHALL hold one bound fixture per new constant.
9. THE Key_Builder SHALL provide `networkGeometryKey` (Python `network_geometry_key`) for `projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/network-geometry.json`, `parseKey` SHALL return the kind `networkGeometry` with the original arguments, and `NETWORK_ARTIFACT_ROLES` SHALL gain the optional role `networkGeometry` so that a `NetworkRevisionManifest` may list the artifact. A manifest without the role stays valid.
10. THE Fixture_Suite SHALL contain at least two valid `NetworkGeometry` fixtures and one invalid fixture for each of criteria 2 to 7, under the rules of Requirement 17 criteria 2 to 4, and THE Contract SHALL be covered by the corpus of Requirement 17 criterion 6 and the key parity of Requirement 22 criterion 5.

### Requirement 29: Default synthetic demand contracts (REQ-DATA-CONTRACTS-29, P0)

**User Story:** As a development agent building the default synthetic demand of D-15 (`synthetic-demand` Requirement 16, `geospatial-persistence` Requirement 30, `2d-editor` Requirement 27), I want the origin, the assumptions version, the default profile, the system actor and the study area status in the Contracts, so that the producers and the editor read and write the default demand through one shape, and every document written before D-15 keeps parsing.

#### Acceptance Criteria

1. THE Contracts_Package SHALL add the optional field `origin` (`DEFAULT` or `USER`; an absent `origin` means `USER`) and the optional field `assumptionsVersion` (the pattern `^default-demand-[0-9]+\.[0-9]+\.[0-9]+$`, at most `MAX_VERSION_STRING_LENGTH` characters) to `ZoneSetManifest`, `ZoneSetPointer`, `DemandBuild`, `DemandPointer`, `DemandPointerView` and `DemandRevisionManifest`, and SHALL export the constants `DEFAULT_DEMAND_ASSUMPTIONS_VERSION` (`default-demand-1.0.0`), `DEFAULT_DEMAND_SEED` (42) and `DEMAND_ORIGINS` in TS and Python. A client request (`CreateZoneSetRequest`, `CreateDemandBuildRequest`) SHALL still reject `origin`, `assumptionsVersion` and `createdBy` as undeclared properties.
2. THE Zod_Schemas and THE Pydantic_Models SHALL reject, with `INVARIANT_VIOLATED`, a document of criterion 1 in which `origin` is `DEFAULT` and `assumptionsVersion` is absent (at `/assumptionsVersion`), or in which `origin` is `DEFAULT` and `createdBy` is not the system actor (at `/createdBy`, on the carriers that have `createdBy`), or in which `origin` is not `DEFAULT` and `assumptionsVersion` is present or `createdBy` is the system actor (at `/origin`) (RF-37).
3. THE Contracts_Package SHALL export the constant `SYSTEM_ACTOR_ID`, the nil UUID `00000000-0000-0000-0000-000000000000`, as the `createdBy` of a zone set revision and a demand build that the system creates under D-15. It SHALL NOT change the type of any `createdBy` field, so every existing document stays valid.
4. THE Contracts_Package SHALL add the optional object `assumptions.defaultProfile` to `DemandRevisionManifest`, a Strict_Object with `ratePerLaneVehiclesPerHour` (`primary`, `secondary`, `tertiary`, `other`), `gatewayEdgeCapVehiclesPerHour`, `vehicleClassSplit` (`passenger` and `truck`, each in [0, 1]), `throughTrafficShare`, `intrazonalShare`, `tripBudget`, `gatewayEdgeCount`, `excludedGatewayEdges`, `budgetScale` (greater than 0, at most 1) and `gatewayCapacities` (`edgeId` and `capacityVehiclesPerHour` per used Gateway_Edge, at most `MAX_TRAFFIC_INPUTS`). THE Zod_Schemas and THE Pydantic_Models SHALL reject, with `INVARIANT_VIOLATED`, a manifest whose `defaultProfile` is present when `origin` is not `DEFAULT` or absent when it is (at `/assumptions/defaultProfile`), a `vehicleClassSplit` that does not sum to 1 within `SLICE_SHARE_SUM_TOLERANCE` (at `/assumptions/defaultProfile/vehicleClassSplit`), and a profile where `gatewayCapacities` length plus `excludedGatewayEdges` differs from `gatewayEdgeCount` (at `/assumptions/defaultProfile/gatewayEdgeCount`) (RF-38). The time profile and the seed of the assumptions table are the manifest's own `assumptions.timeProfile` and `seed`.
5. THE Contracts_Package SHALL export the Contract `DefaultDemandInputs`, a document with `schemaVersion`, `networkRevisionId`, `zoneSetRevisionId`, `assumptionsVersion`, `internalZoneId` and `gatewayEdges` (at most `MAX_TRAFFIC_INPUTS` entries of `edgeId`, `zoneId` and `direction` `IN`, `OUT` or `BOTH`), and no volume. THE Zod_Schemas and THE Pydantic_Models SHALL reject a repeated `edgeId` with `DUPLICATE` at `/gatewayEdges/{index}/edgeId` of the later entry, and a gateway whose `zoneId` is the `internalZoneId` with `INVARIANT_VIOLATED` at `/gatewayEdges/{index}/zoneId` (RF-39).
6. THE Contracts_Package SHALL export the view `DefaultDemand` (`status` `PENDING`, `BUILDING`, `READY` or `FAILED`, `assumptionsVersion`, optional `zoneSetRevisionId` and `demandRevisionId`, optional `failure` with `code` and `retryable`) and the optional field `StudyArea.defaultDemand`. THE Zod_Schemas and THE Pydantic_Models SHALL reject, with `INVARIANT_VIOLATED`, a `DefaultDemand` that is `READY` without `zoneSetRevisionId` or `demandRevisionId`, one with a `failure` unless `status` is `FAILED` or without one when it is, and one whose `failure.retryable` differs from the error code table, and SHALL reject a `StudyArea` with `defaultDemand` unless its `status` is `READY` (at `/defaultDemand`) (RF-40, RF-12).
7. THE Contracts_Package SHALL add the error codes `DEFAULT_DEMAND_NO_GATEWAYS` (HTTP 422, not retryable) and `DEFAULT_ZONE_SET_INVALID` (HTTP 500, not retryable) to `ERROR_CODES` and `ERROR_CODE_TABLE`, in both languages.
8. THE Contracts_Package SHALL provide `defaultDemandIdempotencyKey` (Python `default_demand_idempotency_key`), returning `default-demand:{networkRevisionId}:{assumptionsVersion}` for a valid `net-` identifier and a valid `assumptionsVersion`, and throwing `KeyBuilderError` naming the argument otherwise, with one shared parity fixture read by both languages.
9. EVERY `valid` fixture, parity corpus entry and stored document of the contracts of criteria 1 to 6 that exists before D-15 SHALL still parse unchanged, with no `schemaVersion` change.
10. THE Fixture_Suite SHALL contain at least one valid fixture of each new Contract and of each `origin` value, and one invalid fixture for each rejection of criteria 2 and 4 to 6, under the rules of Requirement 17 criteria 2 to 4, and THE new Contracts SHALL be covered by the corpus of Requirement 17 criterion 6.

## Assumptions and open decisions

- **A-01 Editing docs and steering outside owned paths.** Requirement 19 criteria 8 and 9 edit `docs/DATA_MODEL.md`, `docs/CONTRACT_EXAMPLES.md` and `.kiro/steering/glossary.md`. `glossary.md` itself directs `contracts-agent` to update the losing documents in the contracts PR. Steering is a shared file, so the PR must be the only open PR touching `.kiro/steering/**`. Confirm.
- **A-02 Transit operations at P0.** Confirmed by user: transit is P0. Requirement 8 is P0. Transit stops are referenced by ID only; there is no operation to create a stop, so `stopIds` must already exist in the network revision's `transitStopIds`.
- **A-03 Python contracts as a fifth uv member.** Repo-scaffold A-04 left open whether `packages/contracts/python` joins the uv workspace. This spec assumes yes. Adding it changes the root `pyproject.toml`, owned by `repo-scaffold`/`infra-agent`, so that one-line change merges with or before this PR.
- **A-04 New S3 keys.** `docs/DATA_MODEL.md` has no key for demand revision manifests or comparison results. Requirement 22 criterion 2 adds them and updates `docs/DATA_MODEL.md`. `synthetic-demand` and `scenario-comparison` should confirm the layout.
- **A-05 `stage` field on MQTT events.** `docs/CONTRACT_EXAMPLES.md` shows `"stage":"SIMULATING"`, which is not a run lifecycle state. This spec drops the free `stage` field from `run.progress` and makes `run.stage` carry `fromStatus`/`toStatus` lifecycle values. If finer sub-steps inside `RUNNING` are wanted, add an optional `subStage` enum in a MINOR bump.
- **A-06 `schemaVersion` format.** Existing examples use `"1.0"`. This spec uses full semver `1.0.0` and rewrites the examples.
- **A-07 `numericDeltasSource`.** The example evaluation report carries `"numericDeltasSource":"computed-tool"`. This spec adds a required `comparisonId` reference checked by `checkReportAgainstComparison`. Amended after design (2026-10-31): `numericDeltasSource` is kept as a required literal `computed-tool` next to `comparisonId` (EA-8, Requirement 15 criteria 1 and 7).
- **A-08 Reference_Checker location.** Requirement 3 places the pure reference checker in the Contracts_Package so the planning agent (Python) and scenario engine (TS) share one rule. If `2d-editor` prefers to own it in `packages/scenario-engine`, the Python parity requirement moves with it.
- **A-09 Bound values are provisional.** Constants such as `MAX_TELEMETRY_VEHICLES` and `MAX_FRAMES_PER_TRAJECTORY_CHUNK` are starting values. `realtime-mqtt` and `3d-playback` replace them with measured values through a contract-change PR. Tightening a bound is a MAJOR bump under Requirement 18, so loosen-first values are preferred. Amended after design (2026-10-31): `MAX_TELEMETRY_VEHICLES` is 200, replacing 300 (DC-3).
- **A-10 Service region bbox.** Requirement 2 criterion 5 restricts study areas to a Tijuana bbox. This matches D-01 (curated Zona Río fixture) but blocks any other city without a contract change.
- **A-11 Study area status values.** `docs/DATA_MODEL.md` names only `READY`. The precursor states are assumed to be `CREATED`, `IMPORTING`, `BUILDING_NETWORK`, `VALIDATING`, `READY` and `FAILED`; `geospatial-persistence` should confirm.
- **A-12 Null role and evaluation scope.** Requirement 23 criterion 15 makes `authorize()` accept `role: null` and deny with `ROLE_DENIED`, which maps to `FORBIDDEN`. Scenario Runner has no `evaluation.request`, following the still-open Bedrock cost point in `docs/ACCESS_CONTROL.md`. Confirm both.
- **A-13 `schemaVersion` on `ProjectMembership`.** The membership item gets `schemaVersion` to satisfy Requirement 18 criterion 1, in addition to `projectId`, `userSub`, `addedBy` and `addedAt`.
- **A-14 Project creator rename.** Requirement 9 criterion 1 replaces the former owner field with `createdBy`. The `geospatial-persistence`, `scenario-comparison` and `infrastructure-security` specs still key access on the former owner field and need their own update to membership-based access.
- **A-15 D-04 and D-05 confirmed.** Confirmed by user: D-04 (`scenarioVersionId` on runs and result manifests) and D-05 (`v` plus 6-digit scenario version IDs, for example `v000001`).
- **A-16 D-14 traffic demand model.** Decision D-14 (user decision, 2026-10-31) replaces `randomTrips.py` and `fringeFactor` with Admin-drawn Zone_Sets (Internal_Zones and Surrounding_Zones linked to Gateway_Edges), Traffic_Inputs, an OD_Matrix per Vehicle_Class and time slice, `od2trips` and `duarouter`, and makes the study area an Axis_Aligned_Box inside the Zona Río fixture rectangle. All demand stays synthetic and labeled `SYNTHETIC_DEMAND`; OD volumes are assumptions, not observations. Requirement 24 adds the Contracts requested by `synthetic-demand` A-02, `geospatial-persistence` A-24 and A-25 and `2d-editor` A-14 and A-18. D-14 is not yet in the D-01 to D-12 register in `docs/AIDLC_SPEC_MAP.md`; the owner of `docs/` adds it there and in `product.md` before implementation.
- **A-17 `demand.build` replaced by `demand.edit`; `zones.manage` added.** Under D-14 the Permission `demand.build` (Admin only) is removed and replaced by `demand.edit`, granted to Admin and Scenario Admin, with Scenario Runner and 3D Player read only through `project.view`. `demand.edit` covers Traffic_Input marking, the OD table, starting a demand build and the demand switch. The new Permission `zones.manage` is Admin only. Both are Write_Permissions. `studyArea.prepare` is granted to Admin and Scenario Admin (user decision, 2026-10-31, D-14 follow-up; it was Admin only); Scenario Runner and 3D Player stay denied, and the 440-case enumeration of Requirement 23 criterion 20 is unchanged because it depends on the Role and Permission sets, not on grant values. `docs/ACCESS_CONTROL.md` still shows `studyArea.prepare` as Admin only and must be updated to "Y" for Scenario Admin. `docs/ACCESS_CONTROL.md` still lists `demand.build` and must be updated to show `demand.edit` and `zones.manage`, because Requirement 23 criteria 3 and 6 read the matrix from that document; the orchestrator updates `docs/ACCESS_CONTROL.md` in this same pass. Removing a Permission is allowed now because no Contract has shipped at `1.0.0`.
- **A-18 Demand_Builder failure codes outside the enum.** `synthetic-demand` also uses `NETWORK_CHECKSUM_MISMATCH`, `NETWORK_PARSE_FAILED`, `DEMAND_UNROUTABLE_THRESHOLD`, `DEMAND_EMPTY`, `DEMAND_TRIP_CAP_EXCEEDED`, `DEMAND_BUILD_TIMEOUT`, `DEMAND_TOOL_FAILED` and `DEMAND_PERSIST_FAILED`, and `geospatial-persistence` Requirement 27 criterion 11 copies them into `DemandBuild.failure.code`. Requirement 24 criterion 28 restricts that field to `ErrorEnvelope` codes, so these codes must be added to Requirement 6 criterion 2 with their retryability before `synthetic-demand` is implemented. Recommendation: add them in this PR with `DEMAND_BUILD_TIMEOUT` retryable and the others not retryable. Confirm with `geo-agent`. Amended after design (2026-10-31): resolved. Requirement 6 criteria 2 and 8 add the eight codes; `DEMAND_BUILD_TIMEOUT` and `DEMAND_PERSIST_FAILED` are retryable and the other six are not, following the `synthetic-demand` failure table and its Requirement 6 criterion 5.
- **A-19 New bounds are provisional.** `MAX_ZONES` (40) comes from D-14. `MAX_EDGES_PER_ZONE`, `MAX_TRAFFIC_INPUTS`, `MAX_VEHICLES_PER_HOUR_PER_CELL`, `MAX_TIME_SLICES` (96, a 24-hour window in 15-minute slices) and `MAX_UNROUTABLE_TRIP_IDS` are starting values under A-09; the Limits_Parameters `maxDemandTrips` and `maxDemandWindowSeconds` of `synthetic-demand` A-03 still apply on top of them. Measure on Zona Río and adjust through a contract-change PR.
- **A-20 `bus` rejection code.** `synthetic-demand` Requirement 11 criterion 3 expects `OD_BUS_NOT_ALLOWED` for a `bus` cell, while its Requirement 12 criterion 3 expects `VALIDATION_ERROR` for any other value outside the enum. Requirement 24 criterion 18 makes the schema report `bus` as `fieldErrors[].code` `OD_BUS_NOT_ALLOWED` under top-level `VALIDATION_ERROR`, and the Demand_Builder may raise the top-level code `OD_BUS_NOT_ALLOWED` from that entry. Confirm. Amended after design (2026-10-31, `synthetic-demand` X-01): resolved. The Demand_Builder returns top-level `OD_BUS_NOT_ALLOWED` when every field error is a `bus` cell and `VALIDATION_ERROR` when bus cells mix with other defects (`synthetic-demand` Requirement 11 criteria 15 and 16). Requirement 24 criteria 58 to 60 fix the `od-bus` builder-layer expectation and add the `od-bus-mixed` and `slice-not-minute-aligned` fixtures; the schema-layer result of `od-bus` is unchanged.
- **A-21 `provenance` contents.** `synthetic-demand` names only `provenance.correlationId`. This spec adds `inputFingerprint` so a manifest can be matched to its Demand_Pointer. Confirm, or drop it in the PR.
- **A-22 Retryability of `NETWORK_NOT_READY` and the zone set codes.** `NETWORK_NOT_READY` is retryable because a study area in a precursor state can still reach `READY`. `ZONE_SET_NOT_READY` is not retryable because zone set pointers are written `READY` in one step, so a reference that is not `READY` names a missing or foreign zone set. `ZONE_SET_CHECKSUM_MISMATCH` maps to HTTP 500 because it signals corrupted stored data. Confirm.
- **A-23 Duplicate OD_Key path.** `synthetic-demand` Requirement 5 criterion 3 reports a duplicate OD_Key at path `/odMatrix`. Requirement 24 criterion 17 narrows the path to `/odMatrix/{index}` of the second entry, so that the shared demand draft fixtures can name one cell. `synthetic-demand` adopts the narrower path.
- **A-24 Open trajectory `vehicleType`.** User decision (2026-10-31, D-14 follow-up): the trajectory `vehicleType` is an open, bounded string, not a closed enum. Requirement 12 criteria 7 to 9 accept any value matching `^[a-z][a-z0-9_]{0,31}$` and export the known values as `RENDERED_VEHICLE_TYPES` (the Vehicle_Class values plus `bus`). Adding a vehicle type therefore needs no Contract change, and `3d-playback` draws an unknown value with its Generic_Mesh and logs a warning. The `simulation-lifecycle` Sumo_Runner still emits only `RENDERED_VEHICLE_TYPES` values.
- **A-25 Post-design amendment pass (user-approved 2026-10-31).** Each item below is recorded as amended after design. `design.md` is not updated in this pass and needs a follow-up.
  - Amended after design (2026-10-31): Requirement 6 criterion 2 adds `ROLE_CONFLICT` (`geospatial-persistence` X-05), `NETWORK_NOT_READY` (already listed in Requirement 24 criterion 45), the eight Demand_Builder codes and the realtime codes `EVENT_INVALID`, `PUBLISH_FAILED`, `EVENT_SEQUENCE_STALE` and `TOPIC_ID_INVALID`. New criterion 6.8 fixes their HTTP status and retryability. Retryability and the realtime HTTP statuses come from the `synthetic-demand` and `realtime-mqtt` designs. The HTTP statuses of the Demand_Builder codes (500, 422, 400, 504, 503) are this spec's choice, because those codes mostly reach users through `DemandBuild.failure`; confirm with `geo-agent`.
  - Amended after design (2026-10-31): `MAX_TELEMETRY_VEHICLES` is 200 in Requirement 20 criterion 1 (DC-3).
  - Amended after design (2026-10-31): `ComparisonResult` gains `comparisonKind`, `disclosures`, `limitations`, `provenance` and optional `demandTotals` (Requirement 5 criteria 2 and 8 to 15), and each delta entry gains `betterDirection` and `outcome` with the `BETTER_DIRECTION` constant (Requirement 13 criteria 1 and 7 to 9) (SC-2, `scenario-comparison` CR-01, CR-02, CR-05). Delta value fields stay `baseline` and `candidate` (SC-1). `comparisonKind` is required, which is acceptable because no Contract has shipped at `1.0.0`. `CreateComparisonRequest`, `ComparisonListResponse` and the other `scenario-comparison` requests are outside this pass.
  - Amended after design (2026-10-31): `EvaluationReport` gains `comparisonKind` and keeps `numericDeltasSource` `computed-tool` (EA-8, Requirement 15 criteria 1, 7 and 8). The synthetic-demand limitation rule accepts an entry that starts with `SYNTHETIC_DEMAND_LIMITATION` (EA-7, Requirement 15 criterion 4).
  - Amended after design (2026-10-31): the `ProjectMemberView` and `ProjectMemberListResponse` Contracts carry `email`, `displayName` and `role` per member, read server-side from Cognito (G5, Requirement 23 criteria 30 to 33). Page size follows `geospatial-persistence` Requirement 22 criterion 10 (`limit` 1 to 100). `ProjectMembership` itself is unchanged.
  - Amended after design (2026-10-31): the `CreatePlanningRequest` Contract has a required `scenarioId` (PA-2, Requirement 14 criteria 7 to 9). Its other fields follow the `ai-planning-agent` design table; the planning status and accepted-response Contracts are outside this pass.
  - Amended after design (2026-10-31): `MIN_SIGNAL_CYCLE_SECONDS` (30) and `MAX_SIGNAL_CYCLE_SECONDS` (300) are exported for the `2d-editor` validator (ED-3, Requirement 20 criterion 6). New bounds are listed in Requirement 20 criterion 7.
  - Amended after design (2026-10-31): Requirement 25 adds `operationTargetKey` and `mergeCandidateOperations` for the G1 approval merge, where a candidate operation replaces the source operation on the same target before `validatePatchSet` runs. The contract key groups `REVERSE_DIRECTION` with `SET_EDGE_DIRECTION` and `UPSERT_TRANSIT_ROUTE` with `REMOVE_TRANSIT_ROUTE`, matching Requirement 4 criterion 8. The `2d-editor` design defines a local `operationTargetKey` that starts with the operation `type`, which would let a candidate `SET_EDGE_DIRECTION` sit next to a source `REVERSE_DIRECTION` on the same edge. `2d-editor` should import the contract function and keep its own sort order separately; confirm with `map-editor-agent`.
  - Amended after design (2026-10-31): Requirement 17 criterion 8 extends fixture coverage to the amended Contracts.
- **A-26 G4 and G6 contract gaps closed.** Amended after design (2026-10-31): these additions close the G4 and G6 contract gaps that `design.md` lists for `geospatial-persistence` G6, and the `EvaluationReportList` request of `ai-evaluation-agent` A-16. `design.md` is not updated in this pass and needs a follow-up.
  - Requirement 6 criteria 9 and 10 add `PROJECT_HAS_ACTIVE_RUNS` (HTTP 409, not retryable, `geospatial-persistence` Requirement 29 criterion 4) and `PROJECT_DELETION_FAILED` (HTTP 503, retryable). `geospatial-persistence` Requirement 29 criterion 17 asks for "a stable `code`" without naming one, so `PROJECT_DELETION_FAILED` is this spec's name; it is retryable because criterion 7 of that requirement restarts a `FAILED` deletion. `geo-agent` should use it in `failure.code`.
  - Requirement 26 adds the `ProjectDeletionRecord` Contract with the fields of the `geospatial-persistence` Project_Deletion_Record glossary entry, the `deleting` flag on `Project`, and the Key_Builder functions for `PROJECTDELETION#<projectId>` / `META` and the Project_Items_Partition_Value `PROJECTITEMS#<projectId>`. The GSI name and its attribute name stay with `infrastructure-security`.
  - `expiresAt` is Epoch_Seconds, not an ISO timestamp, because the Projects_Table TTL attribute `expiresAt` (`infrastructure-security` Requirement 9 criterion 8) only expires items whose value is a number. It is present only on `DELETED` records, 30 days after `finishedAt`, following `geospatial-persistence` Requirement 29 criterion 15. A `FAILED` record therefore never expires on its own.
  - The Limits_Parameter `maxProjectDeletionSeconds` (proposed 900) is not a Contract constant. Limits_Parameters are SSM parameters owned by `infrastructure-security`, so this spec adds no constant for it; `infra-agent` defines it next to the CDK context key `projectDeleteTimeoutSeconds`.
  - Requirement 27 names the list Contracts `EvaluationReportList` and `EvaluationReportSummary`, the names that `ai-evaluation-agent` Requirement 20 and its design use. The list carries no `nextCursor`, because that route returns at most 50 items with no pagination; adding a cursor later is an optional field and a MINOR bump under Requirement 18 criterion 5.
- **A-27 String length unit (user decision 1A).** Amended during implementation, then corrected: every string length bound is measured in Unicode code points in both languages (glossary String_Length, Requirement 20 criteria 9 to 11). The earlier report from task 4.3 that Zod counts UTF-16 code units, and therefore disagrees with Pydantic, was wrong. The pinned Zod 4.6.7 `$ZodCheckMaxLength` and `$ZodCheckMinLength` checks use `util.codePointLength`; a test confirmed that 300 emoji pass `max(500)` and 500 ASCII characters plus 1 emoji fail it. Pydantic `max_length` and JSON Schema `maxLength` also count code points. No hand-written length validator is needed on either side. A test pins the code-point behaviour (the Requirement 20 criterion 10 parity property and the criterion 11 fixtures) so that a Zod upgrade that changes the counting unit fails CI. Where a requirement says "characters" for a string bound, it means String_Length. `design.md` is not updated in this pass and needs a follow-up if it describes the UTF-16 unit or a UTF-16 validator.
  - **Correction (user decision, follow-up to 1A): lone surrogates are rejected, not counted.** The earlier text of this assumption said a lone surrogate counts as 1 code point in both languages. Task 4.8 disproved it: Pydantic 2.14.2 rejects a lone surrogate (the JSON escape `"\ud800"` without its partner) in every length-bounded string with error type `string_unicode`, at any length, while Zod 4.6.7 accepts it. The user decided that every Contract string is a Well_Formed_String and that both languages reject an unpaired surrogate with field code `INVALID_TYPE` at the field's path (Requirement 20 criterion 12; criterion 10 now includes such strings in its parity domain, with both languages rejecting). Reason: JCS canonicalization, which computes the fingerprints, and UTF-8 storage cannot represent a lone surrogate in either language, so accepting one in Zod would let a document pass the TS boundary that Python, the fingerprint and storage cannot handle. Zod therefore needs a well-formedness check on Contract strings, and Pydantic's `string_unicode` error must map to `INVALID_TYPE` in the adapter; `design.md` needs a follow-up to record both.

## Risks

- **R-01 Refinements outside JSON Schema.** Cross-field rules (delta arithmetic, duplicate `opId`, conflicting operations, transition pairs) do not survive Zod-to-JSON-Schema conversion. Hand-written Python validators can diverge. Mitigation: one invalid fixture per refinement and the Parity_Test in Requirement 16 criterion 5.
- **R-02 Generator tool behaviour.** Zod-to-JSON-Schema and JSON-Schema-to-Pydantic generators differ in how they emit unions, literals and aliases, and upgrades can change output. Mitigation: pin generator versions in lockfiles and rely on the Drift_Check plus fixture parity, not on reading generated code.
- **R-03 Float tolerance.** Delta and percent checks in TS (IEEE double) and Python (float) can disagree near the tolerance boundary. Mitigation: a relative tolerance and fixtures that sit on both sides of it.
- **R-04 Serialized merge bottleneck.** Eight wave 1 to wave 5 specs import from this package, and each later change is a serialized PR. Mitigation: cover every shape now and loosen bounds first (A-09).
- **R-05 Strict unknown-field rejection versus rolling deploys.** A newer writer emitting a MINOR field breaks older readers. Mitigation: the policy in Requirement 18 criterion 4 makes this an explicit `UNSUPPORTED_SCHEMA_VERSION` error, and deploy order is readers first.
- **R-06 SUMO ID charset.** SUMO and netconvert can emit edge and junction IDs with characters outside the Requirement 19 criterion 4 set. Mitigation: validate the rule against the Zona Río fixture network before the PR merges, and widen it if needed.
