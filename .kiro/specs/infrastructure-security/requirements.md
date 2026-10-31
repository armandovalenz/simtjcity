# Infrastructure, Permissions and Delivery — Requirements

**Spec:** `infrastructure-security` · **Owner:** `infra-agent` · **Primary code ownership:** `infrastructure/cdk and .github`

## Requirements conventions
- Priority P0 = required for vertical demo; P1 = desired if time allows. Each requirement has explicit Given/When/Then criteria.
- Do not substitute a static screenshot, fabricated SUMO outcome or mock AI response for a functional acceptance test.
- Geographic data must use compliant OSM sourcing and attribution; preserve immutable upstream originals.
- AI agents are runtime product features on Strands + AgentCore, distinct from Kiro development agents.

## Functional requirements

### REQ-INFRASTRUCTURE-SECURITY-01 — Environment stacks (P0)
Given dev deployment, when CDK synth executes, then output API, S3, DynamoDB, Step Functions, ECS, IoT and AgentCore integration resources with least-privilege roles.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-INFRASTRUCTURE-SECURITY-02 — Private storage (P0)
Given uploaded artifacts, when accessing, then S3 Block Public Access, encryption, scoped presigned requests and project ownership enforcement apply.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-INFRASTRUCTURE-SECURITY-03 — IAM and secrets (P0)
Given components, when provisioned, then task roles have restricted S3 prefixes/IoT topics, model invocation rights, and no static AWS keys.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-INFRASTRUCTURE-SECURITY-04 — Event traceability (P0)
Given a simulation run, when debugging, then correlation IDs connect API request, workflow execution, ECS task, IoT messages and output manifest.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-INFRASTRUCTURE-SECURITY-05 — Cost controls (P0)
Given free-form area request, when queued, then quota, timeout, concurrency cap and budgets prevent unbounded AWS usage.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-INFRASTRUCTURE-SECURITY-06 — CI gates (P0)
Given PR, when checks run, then TS typecheck, Python test, schema fixture compatibility, CDK synth and lint gates report errors.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-INFRASTRUCTURE-SECURITY-07 — Demo fallback (P0)
Given an AWS service outage during judging, when demo starts, then a clearly labeled precomputed real SUMO scenario may be replayed without claiming a live run.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

## Cross-cutting acceptance gates
1. Authorization enforced server-side; no untrusted ownership IDs are sufficient proof of permission.
2. Schema validation at every boundary; error payloads are stable and documented.
3. Failed operations never falsely report success or silently overwrite existing scenario versions.
4. Correlation ID and immutable provenance survive API → orchestration → S3 result lifecycle.
5. Every demonstrated result is traceable to source artifacts and simulation inputs.
