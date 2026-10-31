# Simulation Orchestration and SUMO Runner — Requirements

**Spec:** `simulation-lifecycle` · **Owner:** `simulation-agent` · **Primary code ownership:** `services/simulation and infrastructure/cdk`

## Requirements conventions
- Priority P0 = required for vertical demo; P1 = desired if time allows. Each requirement has explicit Given/When/Then criteria.
- Do not substitute a static screenshot, fabricated SUMO outcome or mock AI response for a functional acceptance test.
- Geographic data must use compliant OSM sourcing and attribution; preserve immutable upstream originals.
- AI agents are runtime product features on Strands + AgentCore, distinct from Kiro development agents.

## Functional requirements

### REQ-SIMULATION-LIFECYCLE-01 — Submit run (P0)
Given READY scenario version, when POST /runs is called with an idempotency key, then create exactly one logical run and start a Standard Step Functions execution.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-SIMULATION-LIFECYCLE-02 — RunTask sync (P0)
Given an execution, when launching SUMO via ecs:runTask.sync, then a Linux ARM64 Fargate task receives immutable manifest references, output prefix and max runtime.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-SIMULATION-LIFECYCLE-03 — SUMO correctness (P0)
Given a modified road graph, when building SUMO inputs, then directionality, signal phases, transit routes and stop schedules are applied and route connectivity checked.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-SIMULATION-LIFECYCLE-04 — Progress updates (P0)
Given an active simulation, when stages advance, then bounded MQTT messages publish runId, sequence, progress and status, without credentials or large trajectory blobs.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-SIMULATION-LIFECYCLE-05 — Completion verification (P0)
Given ECS STOPPED, when evaluating completion, then verify container exit code, S3 final manifest and required metric files before SUCCEEDED.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-SIMULATION-LIFECYCLE-06 — Retries and cancellation (P0)
Given transient errors or cancellation, when workflow handles them, then retries apply only to idempotent steps, tasks stop when appropriate, and terminal state is persisted once.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-SIMULATION-LIFECYCLE-07 — Resource budgets (P0)
Given arbitrary run requests, when admitted, then enforce area size, max duration, concurrency and approximate resource budget.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

## Cross-cutting acceptance gates
1. Authorization enforced server-side; no untrusted ownership IDs are sufficient proof of permission.
2. Schema validation at every boundary; error payloads are stable and documented.
3. Failed operations never falsely report success or silently overwrite existing scenario versions.
4. Correlation ID and immutable provenance survive API → orchestration → S3 result lifecycle.
5. Every demonstrated result is traceable to source artifacts and simulation inputs.
