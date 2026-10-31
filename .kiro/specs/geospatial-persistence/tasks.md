# Study Areas, OSM Ingestion and Scenario Persistence — Executable Tasks

**Agent assignment:** `geo-agent` · **Files:** `services/api and packages/geospatial`

## Implementation checklist

- [ ] **TASK-GEOSPATIAL-PERSISTENCE-01 — Implement Create study area** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-GEOSPATIAL-PERSISTENCE-01.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a valid polygon within configured bounds, when a user selects an area, then store boundary.geojson in S3 and StudyArea metadata in DynamoDB; reject polygons beyond configured area/complexity caps.

- [ ] **TASK-GEOSPATIAL-PERSISTENCE-02 — Implement Prepare real network** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-GEOSPATIAL-PERSISTENCE-02.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given an area import request, when preparation runs, then fetch a licensed OSM extract with a documented buffer, build a SUMO network, save artifacts and a provenance manifest, and mark READY only after validation.

- [ ] **TASK-GEOSPATIAL-PERSISTENCE-03 — Implement Reuse immutable network** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-GEOSPATIAL-PERSISTENCE-03.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given two scenarios in the same area, when saved, then both reference the same network revision and do not duplicate raw OSM.

- [ ] **TASK-GEOSPATIAL-PERSISTENCE-04 — Implement Version branches** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-GEOSPATIAL-PERSISTENCE-04.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given V1 as an existing version, when users create V2 and V3 from V1, then each version is immutable and has explicit parent lineage.

- [ ] **TASK-GEOSPATIAL-PERSISTENCE-05 — Implement Conflict prevention** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-GEOSPATIAL-PERSISTENCE-05.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a stale expected head version, when publishing a new head, then the conditional DynamoDB write fails with VERSION_CONFLICT and no existing version is overwritten.

- [ ] **TASK-GEOSPATIAL-PERSISTENCE-06 — Implement Authorization** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-GEOSPATIAL-PERSISTENCE-06.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a user without access to a project, when listing/fetching S3 objects, then API denies metadata and never issues a presigned URL.

- [ ] **TASK-GEOSPATIAL-PERSISTENCE-07 — Implement Spatial lookup** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-GEOSPATIAL-PERSISTENCE-07.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a road click in 2D, when mapping it to a road feature, then return a stable ID scoped to a network revision and validated geometry.

## Pull request definition of done
- [ ] PR changes only owned paths or explicitly approved shared contracts.
- [ ] TypeScript/Python formatting, lint, tests and build or CDK synth pass; failures are documented, not concealed.
- [ ] Fixtures are committed without secrets, paid map tiles, live location traces or private data.
- [ ] README documents configuration, local run and troubleshooting; implementation demo is linked.
- [ ] At least one automated test catches regression relevant to a core scenario invariant.
- [ ] CI reports success or precise blocking dependency; no claim of end-to-end completion without real AWS/SUMO run.
