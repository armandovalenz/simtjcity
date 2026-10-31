# Infrastructure, Permissions and Delivery — Executable Tasks

**Agent assignment:** `infra-agent` · **Files:** `infrastructure/cdk and .github`

## Implementation checklist

- [ ] **TASK-INFRASTRUCTURE-SECURITY-01 — Implement Environment stacks** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-INFRASTRUCTURE-SECURITY-01.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given dev deployment, when CDK synth executes, then output API, S3, DynamoDB, Step Functions, ECS, IoT and AgentCore integration resources with least-privilege roles.

- [ ] **TASK-INFRASTRUCTURE-SECURITY-02 — Implement Private storage** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-INFRASTRUCTURE-SECURITY-02.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given uploaded artifacts, when accessing, then S3 Block Public Access, encryption, scoped presigned requests and project ownership enforcement apply.

- [ ] **TASK-INFRASTRUCTURE-SECURITY-03 — Implement IAM and secrets** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-INFRASTRUCTURE-SECURITY-03.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given components, when provisioned, then task roles have restricted S3 prefixes/IoT topics, model invocation rights, and no static AWS keys.

- [ ] **TASK-INFRASTRUCTURE-SECURITY-04 — Implement Event traceability** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-INFRASTRUCTURE-SECURITY-04.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a simulation run, when debugging, then correlation IDs connect API request, workflow execution, ECS task, IoT messages and output manifest.

- [ ] **TASK-INFRASTRUCTURE-SECURITY-05 — Implement Cost controls** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-INFRASTRUCTURE-SECURITY-05.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given free-form area request, when queued, then quota, timeout, concurrency cap and budgets prevent unbounded AWS usage.

- [ ] **TASK-INFRASTRUCTURE-SECURITY-06 — Implement CI gates** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-INFRASTRUCTURE-SECURITY-06.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given PR, when checks run, then TS typecheck, Python test, schema fixture compatibility, CDK synth and lint gates report errors.

- [ ] **TASK-INFRASTRUCTURE-SECURITY-07 — Implement Demo fallback** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-INFRASTRUCTURE-SECURITY-07.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given an AWS service outage during judging, when demo starts, then a clearly labeled precomputed real SUMO scenario may be replayed without claiming a live run.

## Pull request definition of done
- [ ] PR changes only owned paths or explicitly approved shared contracts.
- [ ] TypeScript/Python formatting, lint, tests and build or CDK synth pass; failures are documented, not concealed.
- [ ] Fixtures are committed without secrets, paid map tiles, live location traces or private data.
- [ ] README documents configuration, local run and troubleshooting; implementation demo is linked.
- [ ] At least one automated test catches regression relevant to a core scenario invariant.
- [ ] CI reports success or precise blocking dependency; no claim of end-to-end completion without real AWS/SUMO run.
