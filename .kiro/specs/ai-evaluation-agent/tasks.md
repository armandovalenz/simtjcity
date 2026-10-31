# Strands Scenario Evaluation Agent on AgentCore — Executable Tasks

**Agent assignment:** `evaluation-agent` · **Files:** `services/agents/evaluation`

## Implementation checklist

- [ ] **TASK-AI-EVALUATION-AGENT-01 — Implement Minimum input** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-AI-EVALUATION-AGENT-01.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given 2+ completed runs, when comparison requested, then fetch manifests, metrics and scenario diffs via authorized tools.

- [ ] **TASK-AI-EVALUATION-AGENT-02 — Implement Comparability gate** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-AI-EVALUATION-AGENT-02.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given runs with differing demand, seed or simulation window, when evaluated, then clearly mark as non-equivalent and avoid unsupported winner claims.

- [ ] **TASK-AI-EVALUATION-AGENT-03 — Implement Metric calculations** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-AI-EVALUATION-AGENT-03.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given run result metrics, when computing deltas, then a deterministic tool calculates numbers, units and denominators; LLM only interprets.

- [ ] **TASK-AI-EVALUATION-AGENT-04 — Implement Trade-off analysis** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-AI-EVALUATION-AGENT-04.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a change that helps one corridor but harms another, when interpreting, then describe both improvement and regression with source metric references.

- [ ] **TASK-AI-EVALUATION-AGENT-05 — Implement Explainability** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-AI-EVALUATION-AGENT-05.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given an evaluation answer, when displayed, then include run IDs, scenario versions, evidence references, caveats and goal-specific recommendation.

- [ ] **TASK-AI-EVALUATION-AGENT-06 — Implement No data available** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-AI-EVALUATION-AGENT-06.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given missing or failed runs, when comparing, then return insufficient-data state and suggest rerun rather than hallucinate results.

- [ ] **TASK-AI-EVALUATION-AGENT-07 — Implement Persistence** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-AI-EVALUATION-AGENT-07.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given finished analysis, when saving, then store immutable report JSON to S3 and an authorized reference in DynamoDB.

## Pull request definition of done
- [ ] PR changes only owned paths or explicitly approved shared contracts.
- [ ] TypeScript/Python formatting, lint, tests and build or CDK synth pass; failures are documented, not concealed.
- [ ] Fixtures are committed without secrets, paid map tiles, live location traces or private data.
- [ ] README documents configuration, local run and troubleshooting; implementation demo is linked.
- [ ] At least one automated test catches regression relevant to a core scenario invariant.
- [ ] CI reports success or precise blocking dependency; no claim of end-to-end completion without real AWS/SUMO run.
