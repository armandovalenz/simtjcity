# Study Areas, OSM Ingestion and Scenario Persistence — Detailed Design

**Owning agent:** `geo-agent` · **Owned paths:** `services/api and packages/geospatial`

## Responsibilities and interfaces
This component owns only the paths above. Cross-package types must be imported from `packages/contracts`. Do not edit another agent's spec or shared contract in a feature PR without a dedicated contract-change PR.

## Contract and processing sequence
1. Authenticate caller and authorize project membership using the project metadata owner/membership record.
2. Validate request body against a versioned schema. Reject unknown mutation types and uncontrolled payload sizes.
3. Resolve immutable project, study area, networkRevision, scenarioVersion and/or simulationRun references as applicable.
4. Execute bounded domain processing or a tool invocation. All cloud writes use idempotency or expected version conditions.
5. Persist immutable content to S3 first, then publish references via DynamoDB conditional writes, or reconcile stranded S3 artifacts on error.
6. Return response with `schemaVersion`, `correlationId`, object IDs and status/errors; telemetry uses sanitized logs.

## Component boundary and failure matrix
| Case | Response | Recovery |
|---|---|---|
| Invalid geometry or schema | `400 VALIDATION_ERROR` | Supply field errors without server details |
| Missing project or denied access | `404 NOT_FOUND` or `403 FORBIDDEN` | Do not expose private object keys |
| Stale scenario head | `409 VERSION_CONFLICT` | Reload current head and branch explicitly |
| Duplicate idempotency key | Return prior logical operation | No duplicate task or revision |
| Transient AWS timeout | Retry with backoff where safe | Persist correlation ID and last known status |
| Missing S3 output manifest | Mark failed/incomplete | Never claim run success |

## Data invariants
- S3 keys must be immutable and scoped to project and revision; `latest` mutable pointers are metadata only.
- WGS84 GeoJSON coordinates are `[longitude, latitude]`; SUMO local x/y require explicit projection conversion.
- `networkRevisionId`, `demandRevisionId`, `scenarioVersionId`, `SUMO version`, `seed` and `duration` are included in run provenance.
- Full trajectories stay in S3, not DynamoDB nor unbounded MQTT frames.

## Security and observability
Use least-privilege IAM, private S3 buckets and project-scoped object access. Record `requestId`, `projectId`, `scenarioVersionId` (when present), `runId` (when present), operation durations and failure category. No raw tokens, secrets, complete user prompts or PII in debug logs by default.

## Integration boundaries
- Web UI uses `GET/POST` API contracts rather than direct DynamoDB access.
- Runtime AI uses controlled read-only tools for source facts and a separate explicit approval endpoint for applying changes.
- SUMO result manifests are authoritative for metrics, not the language-model narrative.

## Feature-specific behavior

### Design decision 1: Create study area
- Implement `REQ-GEOSPATIAL-PERSISTENCE-01` with an explicit validator, service boundary and observable test.
- Behavior: Given a valid polygon within configured bounds, when a user selects an area, then store boundary.geojson in S3 and StudyArea metadata in DynamoDB; reject polygons beyond configured area/complexity caps.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 2: Prepare real network
- Implement `REQ-GEOSPATIAL-PERSISTENCE-02` with an explicit validator, service boundary and observable test.
- Behavior: Given an area import request, when preparation runs, then fetch a licensed OSM extract with a documented buffer, build a SUMO network, save artifacts and a provenance manifest, and mark READY only after validation.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 3: Reuse immutable network
- Implement `REQ-GEOSPATIAL-PERSISTENCE-03` with an explicit validator, service boundary and observable test.
- Behavior: Given two scenarios in the same area, when saved, then both reference the same network revision and do not duplicate raw OSM.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 4: Version branches
- Implement `REQ-GEOSPATIAL-PERSISTENCE-04` with an explicit validator, service boundary and observable test.
- Behavior: Given V1 as an existing version, when users create V2 and V3 from V1, then each version is immutable and has explicit parent lineage.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 5: Conflict prevention
- Implement `REQ-GEOSPATIAL-PERSISTENCE-05` with an explicit validator, service boundary and observable test.
- Behavior: Given a stale expected head version, when publishing a new head, then the conditional DynamoDB write fails with VERSION_CONFLICT and no existing version is overwritten.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 6: Authorization
- Implement `REQ-GEOSPATIAL-PERSISTENCE-06` with an explicit validator, service boundary and observable test.
- Behavior: Given a user without access to a project, when listing/fetching S3 objects, then API denies metadata and never issues a presigned URL.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 7: Spatial lookup
- Implement `REQ-GEOSPATIAL-PERSISTENCE-07` with an explicit validator, service boundary and observable test.
- Behavior: Given a road click in 2D, when mapping it to a road feature, then return a stable ID scoped to a network revision and validated geometry.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

## Detailed testing strategy
- Unit: schema parsing, state-machine guards, coordinate transforms, reference validation.
- Integration: local AWS service fakes or DynamoDB Local where helpful; real artifacts with checksums in fixtures.
- Contract: cross-language JSON fixtures parsed consistently by TS and Python.
- E2E: one recorded test with a real imported network, SUMO execution and persisted metrics.
- Performance: report actual measured API/agent/render durations; treat targets as hypotheses until measured.
