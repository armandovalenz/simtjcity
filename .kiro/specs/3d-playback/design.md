# 3D City Experience and Playback — Detailed Design

**Owning agent:** `3d-agent` · **Owned paths:** `apps/web and packages/playback`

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

### Design decision 1: Shared viewport
- Implement `REQ-3D-PLAYBACK-01` with an explicit validator, service boundary and observable test.
- Behavior: Given selected intersection in 2D, when switching to 3D, then preserve map center, orientation where possible, scenario version and selected feature.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 2: Buildings and vehicles
- Implement `REQ-3D-PLAYBACK-02` with an explicit validator, service boundary and observable test.
- Behavior: Given geo-linked data, when rendering, then MapLibre building extrusions represent available building footprints and Three.js displays efficient vehicle models.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 3: Trajectory alignment
- Implement `REQ-3D-PLAYBACK-03` with an explicit validator, service boundary and observable test.
- Behavior: Given SUMO trajectories and network projection, when exporting coordinates, then use WGS84 transforms, normalize heading and test vehicles on selected lanes.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 4: Playback controls
- Implement `REQ-3D-PLAYBACK-04` with an explicit validator, service boundary and observable test.
- Behavior: Given stored trajectories, when user plays, pauses, seeks or changes speed, then all vehicles share a deterministic simulation clock.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 5: Traffic visualization
- Implement `REQ-3D-PLAYBACK-05` with an explicit validator, service boundary and observable test.
- Behavior: Given edge statistics, when congestion layer enabled, then color ramps derive from explicit metrics, with legend and simulation disclaimer.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 6: Performance limits
- Implement `REQ-3D-PLAYBACK-06` with an explicit validator, service boundary and observable test.
- Behavior: Given 100–300 visible vehicles, when on defined desktop benchmark, then report measured fps, memory, artifact load and fallback behavior rather than assume targets are met.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 7: Live and replay
- Implement `REQ-3D-PLAYBACK-07` with an explicit validator, service boundary and observable test.
- Behavior: Given an active run, when low-rate MQTT telemetry is present, then mark it LIVE; stored deterministic replay uses S3 and is marked REPLAY.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

## Detailed testing strategy
- Unit: schema parsing, state-machine guards, coordinate transforms, reference validation.
- Integration: local AWS service fakes or DynamoDB Local where helpful; real artifacts with checksums in fixtures.
- Contract: cross-language JSON fixtures parsed consistently by TS and Python.
- E2E: one recorded test with a real imported network, SUMO execution and persisted metrics.
- Performance: report actual measured API/agent/render durations; treat targets as hypotheses until measured.
