# Shared Domain Contracts — Executable Tasks

**Agent assignment:** `contracts-agent` · **Files:** `packages/contracts`

## Implementation checklist

- [ ] **TASK-DATA-CONTRACTS-01 — Implement Canonical IDs and schema** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-DATA-CONTRACTS-01.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given project, area, network, scenario and run objects, when serialized across TypeScript and Python, then field names, required fields and schemaVersion agree and invalid objects fail validation.

- [ ] **TASK-DATA-CONTRACTS-02 — Implement Coordinate representation** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-DATA-CONTRACTS-02.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given any GeoJSON coordinates, when validated, then they use WGS84 longitude-latitude order and finite bounded coordinates, with Polygon rings closed.

- [ ] **TASK-DATA-CONTRACTS-03 — Implement Network identity** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-DATA-CONTRACTS-03.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a road segment, when referenced by an intervention, then its networkRevisionId and stable segment ID resolve uniquely or the proposal is rejected.

- [ ] **TASK-DATA-CONTRACTS-04 — Implement Scenario patch representation** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-DATA-CONTRACTS-04.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a version, when loaded, then it points to an immutable effective patch set, base network revision, demand revision and optional parent version.

- [ ] **TASK-DATA-CONTRACTS-05 — Implement Run comparability** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-DATA-CONTRACTS-05.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given two result manifests, when compared, then mismatched network/demand/seed/duration/engine version are identified, and any claimed improvement is flagged as non-causal if not controlled.

- [ ] **TASK-DATA-CONTRACTS-06 — Implement API errors** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-DATA-CONTRACTS-06.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given invalid input, when API responds, then machine-readable code, message, correlationId and retryability are included without exposing internals.

## Pull request definition of done
- [ ] PR changes only owned paths or explicitly approved shared contracts.
- [ ] TypeScript/Python formatting, lint, tests and build or CDK synth pass; failures are documented, not concealed.
- [ ] Fixtures are committed without secrets, paid map tiles, live location traces or private data.
- [ ] README documents configuration, local run and troubleshooting; implementation demo is linked.
- [ ] At least one automated test catches regression relevant to a core scenario invariant.
- [ ] CI reports success or precise blocking dependency; no claim of end-to-end completion without real AWS/SUMO run.
