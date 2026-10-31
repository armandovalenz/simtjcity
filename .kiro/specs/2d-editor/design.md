# 2D Map and Editable Traffic Network — Detailed Design

**Owning agent:** `map-editor-agent` · **Owned paths:** `apps/web and packages/scenario-engine`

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

### Design decision 1: Select and restore
- Implement `REQ-2D-EDITOR-01` with an explicit validator, service boundary and observable test.
- Behavior: Given an existing project area, when opened, then MapLibre loads base tiles plus roads/intersections GeoJSON and restores saved camera and active scenario.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 2: Direction changes
- Implement `REQ-2D-EDITOR-02` with an explicit validator, service boundary and observable test.
- Behavior: Given a valid road segment, when changing one-way/two-way/reverse direction, then an intervention appears in the overlay and source OSM data stays unchanged.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 3: Signal timing
- Implement `REQ-2D-EDITOR-03` with an explicit validator, service boundary and observable test.
- Behavior: Given a signalized intersection, when editing a phase duration, then validate ranges and total cycle consistency and preserve a reversible patch.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 4: Transit editing
- Implement `REQ-2D-EDITOR-04` with an explicit validator, service boundary and observable test.
- Behavior: Given a selected corridor, when adding a transit route with stops and headway/schedule, then stop order and network compatibility are validated and saved.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 5: Undo/save
- Implement `REQ-2D-EDITOR-05` with an explicit validator, service boundary and observable test.
- Behavior: Given unsaved edits, when undo/redo is used, then local effective patch state stays consistent; saving creates an immutable version rather than overwriting baseline.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 6: Validation feedback
- Implement `REQ-2D-EDITOR-06` with an explicit validator, service boundary and observable test.
- Behavior: Given disconnected or conflicting road edits, when validating, then the editor highlights affected IDs, displays actionable errors, and blocks simulation until fixed.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 7: Accessibility
- Implement `REQ-2D-EDITOR-07` with an explicit validator, service boundary and observable test.
- Behavior: Given keyboard-only navigation, when operating essential save/select controls, then focus order, labels and status announcements are usable.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

## Detailed testing strategy
- Unit: schema parsing, state-machine guards, coordinate transforms, reference validation.
- Integration: local AWS service fakes or DynamoDB Local where helpful; real artifacts with checksums in fixtures.
- Contract: cross-language JSON fixtures parsed consistently by TS and Python.
- E2E: one recorded test with a real imported network, SUMO execution and persisted metrics.
- Performance: report actual measured API/agent/render durations; treat targets as hypotheses until measured.
