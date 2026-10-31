# Strands Urban Planning Agent on AgentCore — Executable Tasks

**Agent assignment:** `planning-agent` · **Files:** `services/agents/planning`

## Implementation checklist

- [ ] **TASK-AI-PLANNING-AGENT-01 — Implement Proposal trigger** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-AI-PLANNING-AGENT-01.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given user objective and scenario version, when invoking AgentCore, then request includes authorized project/area/version IDs and bounded topological context.

- [ ] **TASK-AI-PLANNING-AGENT-02 — Implement Tool grounded context** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-AI-PLANNING-AGENT-02.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given an agent tool call, when requesting graph, signals, route or baseline metrics, then tool enforces project authorization and bounded response sizes.

- [ ] **TASK-AI-PLANNING-AGENT-03 — Implement Structured proposal** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-AI-PLANNING-AGENT-03.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a response, when parsed, then it contains candidate interventions, rationale, expected direction, assumptions, risks and no fabricated simulated metric.

- [ ] **TASK-AI-PLANNING-AGENT-04 — Implement Deterministic validation** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-AI-PLANNING-AGENT-04.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given AI patch, when validation runs, then JSON schema, target existence and SUMO network feasibility checks must pass before user can approve.

- [ ] **TASK-AI-PLANNING-AGENT-05 — Implement Human review** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-AI-PLANNING-AGENT-05.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given proposed alternatives, when user previews a proposal, then no persistent scenario version is created until approval.

- [ ] **TASK-AI-PLANNING-AGENT-06 — Implement Failure handling** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-AI-PLANNING-AGENT-06.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given model timeout or malformed output, when invoked, then bounded retry or actionable error occurs; agent never writes directly to base OSM.

- [ ] **TASK-AI-PLANNING-AGENT-07 — Implement Observability** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-AI-PLANNING-AGENT-07.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given an invocation, when completed, then log requestId, latencies, tools, model usage metadata and sanitized output provenance.

## Pull request definition of done
- [ ] PR changes only owned paths or explicitly approved shared contracts.
- [ ] TypeScript/Python formatting, lint, tests and build or CDK synth pass; failures are documented, not concealed.
- [ ] Fixtures are committed without secrets, paid map tiles, live location traces or private data.
- [ ] README documents configuration, local run and troubleshooting; implementation demo is linked.
- [ ] At least one automated test catches regression relevant to a core scenario invariant.
- [ ] CI reports success or precise blocking dependency; no claim of end-to-end completion without real AWS/SUMO run.
