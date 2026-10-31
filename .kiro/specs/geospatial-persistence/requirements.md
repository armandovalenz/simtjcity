# Requirements Document

## Introduction

`geospatial-persistence` turns the curated Zona Río fixture into study areas with validated, immutable network revisions, and persists projects, scenarios and scenario versions with explicit lineage. It owns the API that creates and reads this metadata, the network preparation pipeline that produces SUMO networks with recorded projection and provenance, and the spatial lookup that maps a map click to a revision-scoped `edgeId` or `junctionId`. Every later spec that edits, runs or compares a scenario reads the network revisions and scenario versions this spec stores.

- **Owner:** `geo-agent` (development agent).
- **Owned paths (per `structure.md`):** `packages/geospatial/**`, `services/api/**`, `fixtures/**`.
- **Consumes read-only:** `.kiro/steering/*.md`, `docs/DATA_MODEL.md`, `docs/AIDLC_SPEC_MAP.md` (decisions D-01, D-03, D-04, D-05), `packages/contracts` (Contracts, Contract_Constants, Key_Builder, Error_Envelope, `SERVICE_REGION_BBOX_WGS84`), `packages/scenario-engine` (patch set validation entry point), the Projects_Table, Artifact_Bucket, Cognito JWT authorizer and Limits_Parameters provisioned by `infrastructure-security`, and demand revision manifests produced by `synthetic-demand`.
- **Depends on:** `data-contracts` (gate G1), `infrastructure-security` (gate G1).
- **AI-DLC wave:** Wave 2 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G2:** a Zona Río study area is saved and reloaded with the same network revision.
- **Merge rule:** this spec edits no shared file directly. Contract additions go through `data-contracts` and infrastructure additions through the `infrastructure-security` Request_Register (REQ-INFRASTRUCTURE-SECURITY-19); both merge before the code that depends on them.

**Out of scope:**

- Synthetic demand generation and demand revision manifests. These belong to `synthetic-demand`.
- Patch set operation semantics, operation validation against the network and apply/undo. These belong to `2d-editor` (`packages/scenario-engine`). This spec persists a scenario version with the patch set it receives after scenario-engine validation passes.
- Run creation, the simulation workflow and result manifests. These belong to `simulation-lifecycle`.
- The SUMO image and its Dockerfile. These belong to `simulation-lifecycle` (`containers/sumo-runner`).
- CDK resources, IAM roles, tables, buckets and the Limits_Parameters themselves. These belong to `infrastructure-security`.
- Map rendering, click handling and sign-in UI. These belong to `2d-editor` and `web-shell-auth`.
- Arbitrary user-drawn polygons anywhere in Tijuana. These are post-MVP under D-01.

## Glossary

- **Api_Service**: The Lambda handlers in `services/api` behind the API Gateway HTTP API, serving projects, study areas, network revisions, scenarios and scenario versions.
- **Project_Service**: The part of the Api_Service that creates, lists and reads `Project` items.
- **Area_Service**: The part of the Api_Service that creates and reads `StudyArea` items and starts network preparation.
- **Version_Service**: The part of the Api_Service that creates and reads `Scenario` and `ScenarioVersion` items.
- **Artifact_Access_Service**: The part of the Api_Service that issues presigned S3 GET URLs for stored artifacts.
- **Network_Preparer**: The network preparation job, with code in `packages/geospatial`, that buffers a study area boundary, extracts OSM, runs netconvert, validates topology and writes a network revision.
- **Topology_Validator**: The component of the Network_Preparer that runs the topology gates on a built SUMO network.
- **Spatial_Lookup**: The pure function in `packages/geospatial` that maps a WGS84 point to an `edgeId` or `junctionId` using a Feature_Index.
- **Projection_Module**: The functions in `packages/geospatial` that convert between WGS84 and the SUMO local x/y of one network revision using its recorded projection.
- **Orphan_Sweeper**: The scheduled handler in `services/api` that finds and removes S3 objects under study area and scenario prefixes that no DynamoDB item references.
- **Zona_Rio_Fixture**: The directory `fixtures/zona-rio/`, holding the curated, license-cleared OSM source extract for the Zona Río area, its boundary, attribution and checksums.
- **Fixture_Boundary**: The WGS84 Polygon in the Zona_Rio_Fixture that encloses the curated area. Every MVP study area lies inside it (D-01).
- **Sub_Portion**: A user-selected WGS84 Polygon inside the Fixture_Boundary that becomes a study area boundary.
- **Buffered_Boundary**: The Sub_Portion expanded by `bufferMeters`, used for OSM extraction so approach roads are not severed.
- **Conversion_Settings**: The immutable JSON artifact recording netconvert version, every netconvert option, the projection string, `bufferMeters` and topology gate thresholds used to build one network revision.
- **Id_Mapping**: The immutable JSON artifact mapping every SUMO `edgeId` and `junctionId` in a network revision to its OSM way or node IDs, with `provenance` set to `INHERITED` or `GENERATED`.
- **Network_Id_Index**: The `NetworkIdIndex` Contract from `packages/contracts` listing the edge, junction, signal, phase, transit stop and transit route IDs of one network revision.
- **Feature_Index**: The immutable precomputed JSON artifact holding, per network revision, each edge's WGS84 bounding box and polyline, each junction's WGS84 position, and a uniform grid of cell-to-feature lists used by the Spatial_Lookup.
- **Network_Manifest**: The `NetworkRevisionManifest` Contract document stored as `manifest.json` under the network revision prefix.
- **Owner_Subject**: The `sub` claim of the Cognito JWT validated by the API Gateway authorizer (D-03).
- **Owned_Resource**: A project, or any study area, network revision, scenario or scenario version under a project, whose `Project.ownerId` equals the requesting Owner_Subject.
- **Idempotency_Record**: A Projects_Table item keyed by Owner_Subject and `Idempotency-Key` header value, storing a SHA-256 hash of the request body and the original response, with an `expiresAt` TTL.
- **Projects_Table**, **Artifact_Bucket**, **Limits_Parameters**, **Request_Register**: As defined in `.kiro/specs/infrastructure-security/requirements.md`.
- **Contract**, **Contract_Constants**, **Key_Builder**, **Error_Envelope**: As defined in `.kiro/specs/data-contracts/requirements.md`.
- **study area**, **network revision**, **demand revision**, **scenario**, **scenario version**, **patch set**, **operation**, **run**, **baseline**, **edge**, **junction**: As defined in `.kiro/steering/glossary.md`. "Road segment" and "intersection" are used only in user-facing messages.
- **development agent** / **product agent**: As defined in `.kiro/steering/glossary.md`.

## Requirements

### Requirement 1: Create study area from a Zona Río sub-portion (REQ-GEOSPATIAL-PERSISTENCE-01, P0)

**User Story:** As a planner, I want to select a bounded sub-portion of Zona Río as my study area, so that I can plan changes on real street geometry of a size the system can simulate.

#### Acceptance Criteria

1. WHEN an authenticated user sends `POST /projects/{projectId}/areas` with a `name` and a `boundary` Polygon for an Owned_Resource project, THE Area_Service SHALL validate the body against the `StudyArea` creation request Contract before any other processing.
2. IF any position of the `boundary` lies outside the Fixture_Boundary, THEN THE Area_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/boundary` and code `OUTSIDE_FIXTURE_BOUNDARY`.
3. IF the geodesic area of the `boundary` exceeds the Limits_Parameter `maxStudyAreaKm2` read at request time (default 4 km², D-01), THEN THE Area_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/boundary` and code `AREA_TOO_LARGE`.
4. IF the `boundary` ring self-intersects, THEN THE Area_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/boundary` and code `SELF_INTERSECTING`.
5. WHEN the `boundary` passes validation, THE Area_Service SHALL write `boundary.geojson` to the Key_Builder study area key, then write the `StudyArea` item to the Projects_Table with `status` `PENDING`, a server-generated `areaId` with prefix `area-`, and the computed `bboxWgs84`.
6. WHEN the `StudyArea` item is written, THE Area_Service SHALL start the Network_Preparer for that study area and return HTTP 202 with the `StudyArea` body.
7. IF the request contains a `status`, `areaId` or `networkRevisionId` field, THEN THE Area_Service SHALL reject the request with HTTP 400 and code `VALIDATION_ERROR`.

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
11. WHILE a `StudyArea` has `status` `PENDING`, `PREPARING`, `VALIDATING` or `FAILED`, THE Version_Service SHALL reject scenario creation for that study area with HTTP 409 and code `VALIDATION_ERROR` naming the study area status.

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

1. WHEN an authenticated user sends `POST /projects/{projectId}/scenarios/{scenarioId}/versions` with `parentVersionId`, `expectedHeadVersionId`, `demandRevisionId` and a patch set for an Owned_Resource scenario, THE Version_Service SHALL validate the body against the scenario version creation request Contract.
2. IF the `parentVersionId` does not exist in the scenario, THEN THE Version_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/parentVersionId`.
3. IF the patch set `baseNetworkRevisionId` differs from the scenario `networkRevisionId`, THEN THE Version_Service SHALL reject the request with HTTP 400 and code `NETWORK_REVISION_MISMATCH`.
4. WHEN the request passes Contract validation, THE Version_Service SHALL call the `packages/scenario-engine` patch set validation entry point with the patch set and the scenario's Network_Id_Index, and IF that call returns any error, THEN THE Version_Service SHALL return those errors in the Error_Envelope with the code the entry point returned and SHALL persist nothing.
5. IF the `demandRevisionId` has no demand revision manifest whose `networkRevisionId` equals the scenario `networkRevisionId`, THEN THE Version_Service SHALL reject the request with HTTP 400, code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/demandRevisionId`.
6. WHEN the patch set is valid, THE Version_Service SHALL assign the next `versionId` in the scenario as `v` plus the 6-digit zero-padded successor of the highest existing version number (D-05), regardless of which version is the parent.
7. WHEN V2 and V3 are created with `parentVersionId` `v000001`, THE Version_Service SHALL store `v000002` and `v000003`, each with `parentVersionId` `v000001`, and SHALL leave the `v000001` item and its `interventions.json` byte-identical.
8. THE Version_Service SHALL store the `ScenarioVersion` with `createdBy` set server-side from the Owner_Subject, `interventionsChecksum` set to the SHA-256 of the stored `interventions.json` bytes, and `operationCount` set to the number of operations.
9. FOR ALL sequences of version creations generated over one scenario, THE Version_Service SHALL produce strictly increasing version numbers with no gaps, and every `parentVersionId` SHALL name an existing version with a lower number (property test against an in-memory DynamoDB model).
10. THE Version_Service SHALL expose no route that updates or deletes a `ScenarioVersion` item or its `interventions.json`.

### Requirement 5: Conflict prevention on head publication (REQ-GEOSPATIAL-PERSISTENCE-05, P0)

**User Story:** As a planner working in two browser tabs, I want a stale save to fail loudly, so that no saved version is silently overwritten.

#### Acceptance Criteria

1. WHEN the Version_Service writes a new scenario version, THE Version_Service SHALL perform one DynamoDB transaction that puts the `ScenarioVersion` item with an `attribute_not_exists` condition and updates the `Scenario` `headVersionId` with the condition that the stored `headVersionId` equals the request `expectedHeadVersionId`.
2. IF the stored `headVersionId` differs from `expectedHeadVersionId`, THEN THE Version_Service SHALL return HTTP 409 with code `VERSION_CONFLICT`, `retryable` from the Contract_Constants table, and the current `headVersionId` in the message.
3. IF the transaction fails with `VERSION_CONFLICT`, THEN THE Version_Service SHALL leave every existing `ScenarioVersion` item and `interventions.json` object unchanged, verified by an integration test that reads them before and after.
4. WHEN two version creation requests with the same `expectedHeadVersionId` and different `Idempotency-Key` values run concurrently, THE Version_Service SHALL commit exactly one and return `VERSION_CONFLICT` for the other.
5. THE Version_Service SHALL write every immutable S3 object with the `If-None-Match: *` precondition, and IF S3 reports that the key exists, THEN THE Version_Service SHALL return HTTP 409 with code `VERSION_CONFLICT` and write no DynamoDB item.

### Requirement 6: Authorization without existence leaks (REQ-GEOSPATIAL-PERSISTENCE-06, P0)

**User Story:** As a project owner, I want other users unable to read or detect my projects, so that my study areas and scenarios stay private.

#### Acceptance Criteria

1. THE Api_Service SHALL take the requesting identity only from the Owner_Subject of the validated JWT.
2. IF a request reaches a handler with no Owner_Subject, THEN THE Api_Service SHALL return HTTP 401 with code `UNAUTHENTICATED`.
3. WHEN a request names a project, THE Api_Service SHALL load the `Project` item and compare `ownerId` with the Owner_Subject before reading any child item or S3 object.
4. IF the named project does not exist or is not an Owned_Resource, THEN THE Api_Service SHALL return HTTP 404 with code `NOT_FOUND` and a message identical for both cases.
5. IF a child resource ID in the path belongs to a different project than the path `projectId`, THEN THE Api_Service SHALL return HTTP 404 with code `NOT_FOUND`.
6. FOR ALL pairs of a non-owned existing resource and a nonexistent resource of the same type, THE Api_Service SHALL return responses with identical status, code and message, differing only in `correlationId` (property test over generated IDs).
7. IF a requester is not the owner of a project, THEN THE Artifact_Access_Service SHALL return HTTP 404 with code `NOT_FOUND` and issue no presigned URL.
8. IF a request body or query contains `ownerId`, `createdBy` or `userId`, THEN THE Api_Service SHALL reject the request with HTTP 400 and code `VALIDATION_ERROR`.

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
8. WHEN an authenticated owner requests `GET /projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/feature-index`, THE Artifact_Access_Service SHALL return a presigned URL for that network revision's Feature_Index under Requirement 15.

### Requirement 8: Project create, list own and get (REQ-GEOSPATIAL-PERSISTENCE-08, P0)

**User Story:** As a signed-in user, I want to create projects and see only my own, so that my work is separate from other users.

#### Acceptance Criteria

1. WHEN an authenticated user sends `POST /projects` with a `name`, THE Project_Service SHALL create a `Project` item with a server-generated `projectId` with prefix `prj-`, `ownerId` set to the Owner_Subject, `createdAt` set server-side, and GSI1 keys `OWNER#<sub>` and `PROJECT#<createdAt>#<projectId>`.
2. WHEN an authenticated user sends `GET /projects`, THE Project_Service SHALL return only projects whose `ownerId` equals the Owner_Subject, ordered by `createdAt` descending.
3. THE Project_Service SHALL page `GET /projects` results with a `limit` from 1 to 50 (default 20) and an opaque `nextCursor`, and IF the cursor was issued to a different Owner_Subject or is malformed, THEN THE Project_Service SHALL return HTTP 400 with code `VALIDATION_ERROR`.
4. WHEN an authenticated owner sends `GET /projects/{projectId}`, THE Project_Service SHALL return the `Project` body validated against the `Project` Contract.
5. WHEN two users each create projects, THE Project_Service SHALL return to each user a list that contains none of the other user's `projectId` values, verified by an integration test with two Cognito subjects.

### Requirement 9: Topology validation gates (REQ-GEOSPATIAL-PERSISTENCE-09, P0)

**User Story:** As a planner, I want broken networks rejected before I edit them, so that simulation results are not distorted by severed or unreachable roads.

#### Acceptance Criteria

1. WHEN netconvert finishes, THE Network_Preparer SHALL set `status` `VALIDATING` and run the Topology_Validator on the built network before writing any Network_Manifest.
2. THE Topology_Validator SHALL compute the largest strongly connected component of the vehicle-permitted edge graph of the whole buffered network.
3. IF the share of vehicle-permitted edges with `inStudyArea` true that lie outside the largest strongly connected component exceeds `maxUnreachableEdgeShare` from the Conversion_Settings (default 0.0), THEN THE Topology_Validator SHALL fail with reason `UNREACHABLE_REGION` and list up to 50 affected `edgeId` values.
4. IF any edge has no incoming and no outgoing connection, THEN THE Topology_Validator SHALL fail with reason `ORPHAN_EDGE` and list up to 50 affected `edgeId` values.
5. IF any connection references a lane that does not exist in the network, THEN THE Topology_Validator SHALL fail with reason `LANE_DISCONTINUITY` and list up to 50 affected `junctionId` values.
6. IF any traffic-light junction references a signal program that does not exist, or a signal phase whose state length differs from the junction's controlled link count, or a program whose phases total 0 seconds, THEN THE Topology_Validator SHALL fail with reason `SIGNAL_UNRESOLVED` and list up to 50 affected `junctionId` values.
7. WHEN any gate fails, THE Network_Preparer SHALL set the `StudyArea` `status` to `FAILED` with `failure.code` `TOPOLOGY_INVALID` and one `reasons` entry per failed gate, each with its reason code, affected IDs and count.
8. THE Topology_Validator SHALL report every failed gate in one run, not only the first.
9. WHEN the Topology_Validator runs on a fixture network with one deliberately removed connection, THE Topology_Validator SHALL fail with the expected reason and the removed element's ID, verified by a test per gate.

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

### Requirement 11: Scenario creation with a baseline version (REQ-GEOSPATIAL-PERSISTENCE-11, P0)

**User Story:** As a planner, I want a new scenario to start with an unmodified baseline version, so that I have a comparison floor before I make any change.

#### Acceptance Criteria

1. WHEN an authenticated owner sends `POST /projects/{projectId}/scenarios` with a `name`, an `areaId` of a `READY` study area and a `demandRevisionId`, THE Version_Service SHALL create a `Scenario` item with a server-generated `scenarioId` with prefix `scn-` and `headVersionId` `v000001`.
2. WHEN the Version_Service creates a scenario, THE Version_Service SHALL create the `ScenarioVersion` `v000001` with `parentVersionId` `null`, a patch set with zero operations and `baseNetworkRevisionId` equal to the study area `networkRevisionId`.
3. THE Version_Service SHALL write the `Scenario` item and the `v000001` `ScenarioVersion` item in one DynamoDB transaction after the `v000001` `interventions.json` object is written.
4. WHEN an authenticated owner sends `GET /projects/{projectId}/scenarios/{scenarioId}/versions`, THE Version_Service SHALL return the versions in ascending `versionId` order with each `parentVersionId`, paged with a `limit` from 1 to 100.

### Requirement 12: Idempotent creation (REQ-GEOSPATIAL-PERSISTENCE-12, P0)

**User Story:** As a planner on an unreliable connection, I want a retried save to return the original result, so that a retry never creates a duplicate project, study area, scenario or version.

#### Acceptance Criteria

1. THE Api_Service SHALL require an `Idempotency-Key` header of 16 to 128 characters from `[A-Za-z0-9_-]` on every `POST` route, and IF the header is missing or malformed, THEN THE Api_Service SHALL return HTTP 400 with code `VALIDATION_ERROR`.
2. WHEN a `POST` request arrives with an `Idempotency-Key` that has no Idempotency_Record for the Owner_Subject, THE Api_Service SHALL create the Idempotency_Record with a conditional write before creating any resource.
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

**User Story:** As a planner, I want to download my network and patch set artifacts directly from storage, so that large files load without passing through the API.

#### Acceptance Criteria

1. WHEN an owner requests an artifact of an Owned_Resource, THE Artifact_Access_Service SHALL build the S3 key with the Key_Builder from validated path IDs and an artifact role from a fixed allowlist.
2. IF a request supplies a raw S3 key, a path containing `..`, or an artifact role outside the allowlist, THEN THE Artifact_Access_Service SHALL return HTTP 400 with code `VALIDATION_ERROR`.
3. THE Artifact_Access_Service SHALL issue only presigned `GetObject` URLs, each with an expiry of 900 seconds.
4. IF the requested artifact object does not exist, THEN THE Artifact_Access_Service SHALL return HTTP 404 with code `NOT_FOUND`.
5. THE Artifact_Access_Service SHALL return `expiresAt` with every presigned URL.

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

## Assumptions and open decisions

- **A-01 Study area status values.** `docs/DATA_MODEL.md` names only `READY` and the `data-contracts` `StudyArea` Contract defers to it. This spec uses `PENDING → PREPARING → VALIDATING → READY`, plus `FAILED`. `data-contracts` must add these values and the `failure` object (`code`, `reasons[]` with `reason`, `ids`, `count`) before implementation.
- **A-02 Preparation compute.** No spec provisions compute for netconvert. This spec assumes the Network_Preparer runs as a Fargate ARM64 task that reuses the SUMO image from `simulation-lifecycle` with a preparation entrypoint, so the netconvert version matches the run engine. That needs a Request_Register entry to `infrastructure-security` (task definition, role with `s3:PutObject` on `projects/*/areas/*`, `dynamodb:UpdateItem` on the Projects_Table) and agreement from `simulation-agent` on the entrypoint. Confirm.
- **A-03 Python code location.** netconvert, sumolib and shapely are Python or native tools, but `packages/geospatial` is a TypeScript package in `repo-scaffold`. This spec assumes a Python subproject at `packages/geospatial/prep/` joins the uv workspace, which changes the root `pyproject.toml` owned by `repo-scaffold`. Confirm, or move the preparer elsewhere.
- **A-04 New Limits_Parameters.** `maxNetworkEdges` (default 20,000) and `maxPreparationSeconds` (default 900) do not exist yet. They need a Request_Register entry. The defaults are guesses until Requirement 21 measures the fixture.
- **A-05 New S3 keys.** `conversion-settings.json`, `id-mapping.json`, `network-id-index.json` and `feature-index.json` under the network revision prefix are absent from `docs/DATA_MODEL.md`. `data-contracts` must add them to the Key_Builder.
- **A-06 Error codes inside fieldErrors.** `OUTSIDE_FIXTURE_BOUNDARY`, `AREA_TOO_LARGE` and `SELF_INTERSECTING` are `fieldErrors[].code` values under the top-level code `VALIDATION_ERROR`, so the `ErrorEnvelope` enum is unchanged. Topology reason codes live on `StudyArea.failure`, not in the Error_Envelope.
- **A-07 Version numbering under branching.** Version numbers are per scenario and monotonic across all branches, so V3 branched from V1 gets `v000003`. `headVersionId` is the latest created version, not a branch tip. Confirm that the 2d-editor UI is satisfied with one head per scenario.
- **A-08 Demand revision lookup.** Requirement 4 criterion 5 assumes `synthetic-demand` stores its manifest at a Key_Builder key derivable from `projectId` and `demandRevisionId`, readable by the Api_Service.
- **A-09 Spatial lookup runs client-side.** The Spatial_Lookup is a pure function the 2D editor imports with a Feature_Index fetched by presigned URL. No lookup API route exists. Confirm with `map-editor-agent`.
- **A-10 Buffer and projection defaults.** `bufferMeters` 300 and EPSG:32611 are defaults chosen for Zona Río; both are recorded per revision and can change without a contract change.

## Risks

- **R-01 Strict topology gates may reject real Zona Río streets.** Real one-way dead ends or private roads can fall outside the largest strongly connected component. Mitigation: `maxUnreachableEdgeShare` is recorded in the Conversion_Settings, and filtering of non-public highway types is recorded in `extractionOptions`. Any non-zero tolerance must be documented in the Network_Manifest.
- **R-02 netconvert ID drift.** A different netconvert version can rename generated edges and junctions, which breaks saved operations against a rebuilt network. Mitigation: IDs are scoped to a network revision, the Id_Mapping records provenance, and a new build always gets a new `networkRevisionId`.
- **R-03 Preparation compute is unowned.** If A-02 is not agreed before Wave 2, the G2 gate cannot be met with a runtime preparation. Fallback: ship only the fixture's reference network revision (Requirement 19 criterion 5) as the single selectable study area for the demo.
- **R-04 Transaction contention on `headVersionId`.** Concurrent saves to one scenario will return `VERSION_CONFLICT` often. This is the intended behaviour, but the 2d-editor must offer a reload-and-rebase path.
- **R-05 Feature_Index size.** A large Feature_Index slows first click in the browser. Requirement 21 measures it; a tiled index is the fallback if the measured size is too large.
