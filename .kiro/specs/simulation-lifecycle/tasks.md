# Simulation Orchestration and SUMO Runner — Executable Tasks

**Agent assignment:** `simulation-agent` · **Files:** `services/simulation and infrastructure/cdk`

## Implementation checklist

- [ ] **TASK-SIMULATION-LIFECYCLE-01 — Implement Submit run** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-SIMULATION-LIFECYCLE-01.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given READY scenario version, when POST /runs is called with an idempotency key, then create exactly one logical run and start a Standard Step Functions execution.

- [ ] **TASK-SIMULATION-LIFECYCLE-02 — Implement RunTask sync** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-SIMULATION-LIFECYCLE-02.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given an execution, when launching SUMO via ecs:runTask.sync, then a Linux ARM64 Fargate task receives immutable manifest references, output prefix and max runtime.

- [ ] **TASK-SIMULATION-LIFECYCLE-03 — Implement SUMO correctness** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-SIMULATION-LIFECYCLE-03.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a modified road graph, when building SUMO inputs, then directionality, signal phases, transit routes and stop schedules are applied and route connectivity checked.

- [ ] **TASK-SIMULATION-LIFECYCLE-04 — Implement Progress updates** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-SIMULATION-LIFECYCLE-04.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given an active simulation, when stages advance, then bounded MQTT messages publish runId, sequence, progress and status, without credentials or large trajectory blobs.

- [ ] **TASK-SIMULATION-LIFECYCLE-05 — Implement Completion verification** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-SIMULATION-LIFECYCLE-05.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given ECS STOPPED, when evaluating completion, then verify container exit code, S3 final manifest and required metric files before SUCCEEDED.

- [ ] **TASK-SIMULATION-LIFECYCLE-06 — Implement Retries and cancellation** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-SIMULATION-LIFECYCLE-06.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given transient errors or cancellation, when workflow handles them, then retries apply only to idempotent steps, tasks stop when appropriate, and terminal state is persisted once.

- [ ] **TASK-SIMULATION-LIFECYCLE-07 — Implement Resource budgets** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-SIMULATION-LIFECYCLE-07.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given arbitrary run requests, when admitted, then enforce area size, max duration, concurrency and approximate resource budget.

## Pull request definition of done
- [ ] PR changes only owned paths or explicitly approved shared contracts.
- [ ] TypeScript/Python formatting, lint, tests and build or CDK synth pass; failures are documented, not concealed.
- [ ] Fixtures are committed without secrets, paid map tiles, live location traces or private data.
- [ ] README documents configuration, local run and troubleshooting; implementation demo is linked.
- [ ] At least one automated test catches regression relevant to a core scenario invariant.
- [ ] CI reports success or precise blocking dependency; no claim of end-to-end completion without real AWS/SUMO run.
