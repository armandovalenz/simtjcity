# Shared Domain Contracts — Detailed Design

**Owning agent:** `contracts-agent` · **Owned paths:** `packages/contracts`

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

### Design decision 1: Canonical IDs and schema
- Implement `REQ-DATA-CONTRACTS-01` with an explicit validator, service boundary and observable test.
- Behavior: Given project, area, network, scenario and run objects, when serialized across TypeScript and Python, then field names, required fields and schemaVersion agree and invalid objects fail validation.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 2: Coordinate representation
- Implement `REQ-DATA-CONTRACTS-02` with an explicit validator, service boundary and observable test.
- Behavior: Given any GeoJSON coordinates, when validated, then they use WGS84 longitude-latitude order and finite bounded coordinates, with Polygon rings closed.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 3: Network identity
- Implement `REQ-DATA-CONTRACTS-03` with an explicit validator, service boundary and observable test.
- Behavior: Given a road segment, when referenced by an intervention, then its networkRevisionId and stable segment ID resolve uniquely or the proposal is rejected.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 4: Scenario patch representation
- Implement `REQ-DATA-CONTRACTS-04` with an explicit validator, service boundary and observable test.
- Behavior: Given a version, when loaded, then it points to an immutable effective patch set, base network revision, demand revision and optional parent version.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 5: Run comparability
- Implement `REQ-DATA-CONTRACTS-05` with an explicit validator, service boundary and observable test.
- Behavior: Given two result manifests, when compared, then mismatched network/demand/seed/duration/engine version are identified, and any claimed improvement is flagged as non-causal if not controlled.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

### Design decision 6: API errors
- Implement `REQ-DATA-CONTRACTS-06` with an explicit validator, service boundary and observable test.
- Behavior: Given invalid input, when API responds, then machine-readable code, message, correlationId and retryability are included without exposing internals.
- Test edge cases: missing field, wrong network revision, duplicate request, unauthorized user, malformed data and timeout where relevant.

## Detailed testing strategy
- Unit: schema parsing, state-machine guards, coordinate transforms, reference validation.
- Integration: local AWS service fakes or DynamoDB Local where helpful; real artifacts with checksums in fixtures.
- Contract: cross-language JSON fixtures parsed consistently by TS and Python.
- E2E: one recorded test with a real imported network, SUMO execution and persisted metrics.
- Performance: report actual measured API/agent/render durations; treat targets as hypotheses until measured.
