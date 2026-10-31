# Shared Domain Contracts — Requirements

**Spec:** `data-contracts` · **Owner:** `contracts-agent` · **Primary code ownership:** `packages/contracts`

## Requirements conventions
- Priority P0 = required for vertical demo; P1 = desired if time allows. Each requirement has explicit Given/When/Then criteria.
- Do not substitute a static screenshot, fabricated SUMO outcome or mock AI response for a functional acceptance test.
- Geographic data must use compliant OSM sourcing and attribution; preserve immutable upstream originals.
- AI agents are runtime product features on Strands + AgentCore, distinct from Kiro development agents.

## Functional requirements

### REQ-DATA-CONTRACTS-01 — Canonical IDs and schema (P0)
Given project, area, network, scenario and run objects, when serialized across TypeScript and Python, then field names, required fields and schemaVersion agree and invalid objects fail validation.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-DATA-CONTRACTS-02 — Coordinate representation (P0)
Given any GeoJSON coordinates, when validated, then they use WGS84 longitude-latitude order and finite bounded coordinates, with Polygon rings closed.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-DATA-CONTRACTS-03 — Network identity (P0)
Given a road segment, when referenced by an intervention, then its networkRevisionId and stable segment ID resolve uniquely or the proposal is rejected.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-DATA-CONTRACTS-04 — Scenario patch representation (P0)
Given a version, when loaded, then it points to an immutable effective patch set, base network revision, demand revision and optional parent version.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-DATA-CONTRACTS-05 — Run comparability (P0)
Given two result manifests, when compared, then mismatched network/demand/seed/duration/engine version are identified, and any claimed improvement is flagged as non-causal if not controlled.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-DATA-CONTRACTS-06 — API errors (P0)
Given invalid input, when API responds, then machine-readable code, message, correlationId and retryability are included without exposing internals.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

## Cross-cutting acceptance gates
1. Authorization enforced server-side; no untrusted ownership IDs are sufficient proof of permission.
2. Schema validation at every boundary; error payloads are stable and documented.
3. Failed operations never falsely report success or silently overwrite existing scenario versions.
4. Correlation ID and immutable provenance survive API → orchestration → S3 result lifecycle.
5. Every demonstrated result is traceable to source artifacts and simulation inputs.
