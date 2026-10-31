# Strands Urban Planning Agent on AgentCore — Requirements

**Spec:** `ai-planning-agent` · **Owner:** `planning-agent` · **Primary code ownership:** `services/agents/planning`

## Requirements conventions
- Priority P0 = required for vertical demo; P1 = desired if time allows. Each requirement has explicit Given/When/Then criteria.
- Do not substitute a static screenshot, fabricated SUMO outcome or mock AI response for a functional acceptance test.
- Geographic data must use compliant OSM sourcing and attribution; preserve immutable upstream originals.
- AI agents are runtime product features on Strands + AgentCore, distinct from Kiro development agents.

## Functional requirements

### REQ-AI-PLANNING-AGENT-01 — Proposal trigger (P0)
Given user objective and scenario version, when invoking AgentCore, then request includes authorized project/area/version IDs and bounded topological context.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-AI-PLANNING-AGENT-02 — Tool grounded context (P0)
Given an agent tool call, when requesting graph, signals, route or baseline metrics, then tool enforces project authorization and bounded response sizes.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-AI-PLANNING-AGENT-03 — Structured proposal (P0)
Given a response, when parsed, then it contains candidate interventions, rationale, expected direction, assumptions, risks and no fabricated simulated metric.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-AI-PLANNING-AGENT-04 — Deterministic validation (P0)
Given AI patch, when validation runs, then JSON schema, target existence and SUMO network feasibility checks must pass before user can approve.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-AI-PLANNING-AGENT-05 — Human review (P0)
Given proposed alternatives, when user previews a proposal, then no persistent scenario version is created until approval.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-AI-PLANNING-AGENT-06 — Failure handling (P0)
Given model timeout or malformed output, when invoked, then bounded retry or actionable error occurs; agent never writes directly to base OSM.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-AI-PLANNING-AGENT-07 — Observability (P0)
Given an invocation, when completed, then log requestId, latencies, tools, model usage metadata and sanitized output provenance.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

## Cross-cutting acceptance gates
1. Authorization enforced server-side; no untrusted ownership IDs are sufficient proof of permission.
2. Schema validation at every boundary; error payloads are stable and documented.
3. Failed operations never falsely report success or silently overwrite existing scenario versions.
4. Correlation ID and immutable provenance survive API → orchestration → S3 result lifecycle.
5. Every demonstrated result is traceable to source artifacts and simulation inputs.
