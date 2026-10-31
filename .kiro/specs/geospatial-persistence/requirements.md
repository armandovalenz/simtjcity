# Study Areas, OSM Ingestion and Scenario Persistence — Requirements

**Spec:** `geospatial-persistence` · **Owner:** `geo-agent` · **Primary code ownership:** `services/api and packages/geospatial`

## Requirements conventions
- Priority P0 = required for vertical demo; P1 = desired if time allows. Each requirement has explicit Given/When/Then criteria.
- Do not substitute a static screenshot, fabricated SUMO outcome or mock AI response for a functional acceptance test.
- Geographic data must use compliant OSM sourcing and attribution; preserve immutable upstream originals.
- AI agents are runtime product features on Strands + AgentCore, distinct from Kiro development agents.

## Functional requirements

### REQ-GEOSPATIAL-PERSISTENCE-01 — Create study area (P0)
Given a valid polygon within configured bounds, when a user selects an area, then store boundary.geojson in S3 and StudyArea metadata in DynamoDB; reject polygons beyond configured area/complexity caps.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-GEOSPATIAL-PERSISTENCE-02 — Prepare real network (P0)
Given an area import request, when preparation runs, then fetch a licensed OSM extract with a documented buffer, build a SUMO network, save artifacts and a provenance manifest, and mark READY only after validation.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-GEOSPATIAL-PERSISTENCE-03 — Reuse immutable network (P0)
Given two scenarios in the same area, when saved, then both reference the same network revision and do not duplicate raw OSM.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-GEOSPATIAL-PERSISTENCE-04 — Version branches (P0)
Given V1 as an existing version, when users create V2 and V3 from V1, then each version is immutable and has explicit parent lineage.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-GEOSPATIAL-PERSISTENCE-05 — Conflict prevention (P0)
Given a stale expected head version, when publishing a new head, then the conditional DynamoDB write fails with VERSION_CONFLICT and no existing version is overwritten.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-GEOSPATIAL-PERSISTENCE-06 — Authorization (P0)
Given a user without access to a project, when listing/fetching S3 objects, then API denies metadata and never issues a presigned URL.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-GEOSPATIAL-PERSISTENCE-07 — Spatial lookup (P0)
Given a road click in 2D, when mapping it to a road feature, then return a stable ID scoped to a network revision and validated geometry.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

## Cross-cutting acceptance gates
1. Authorization enforced server-side; no untrusted ownership IDs are sufficient proof of permission.
2. Schema validation at every boundary; error payloads are stable and documented.
3. Failed operations never falsely report success or silently overwrite existing scenario versions.
4. Correlation ID and immutable provenance survive API → orchestration → S3 result lifecycle.
5. Every demonstrated result is traceable to source artifacts and simulation inputs.
