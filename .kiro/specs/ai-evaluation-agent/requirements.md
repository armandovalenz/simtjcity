# Strands Scenario Evaluation Agent on AgentCore — Requirements

**Spec:** `ai-evaluation-agent` · **Owner:** `evaluation-agent` · **Primary code ownership:** `services/agents/evaluation`

## Requirements conventions
- Priority P0 = required for vertical demo; P1 = desired if time allows. Each requirement has explicit Given/When/Then criteria.
- Do not substitute a static screenshot, fabricated SUMO outcome or mock AI response for a functional acceptance test.
- Geographic data must use compliant OSM sourcing and attribution; preserve immutable upstream originals.
- AI agents are runtime product features on Strands + AgentCore, distinct from Kiro development agents.

## Functional requirements

### REQ-AI-EVALUATION-AGENT-01 — Minimum input (P0)
Given 2+ completed runs, when comparison requested, then fetch manifests, metrics and scenario diffs via authorized tools.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-AI-EVALUATION-AGENT-02 — Comparability gate (P0)
Given runs with differing demand, seed or simulation window, when evaluated, then clearly mark as non-equivalent and avoid unsupported winner claims.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-AI-EVALUATION-AGENT-03 — Metric calculations (P0)
Given run result metrics, when computing deltas, then a deterministic tool calculates numbers, units and denominators; LLM only interprets.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-AI-EVALUATION-AGENT-04 — Trade-off analysis (P0)
Given a change that helps one corridor but harms another, when interpreting, then describe both improvement and regression with source metric references.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-AI-EVALUATION-AGENT-05 — Explainability (P0)
Given an evaluation answer, when displayed, then include run IDs, scenario versions, evidence references, caveats and goal-specific recommendation.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-AI-EVALUATION-AGENT-06 — No data available (P0)
Given missing or failed runs, when comparing, then return insufficient-data state and suggest rerun rather than hallucinate results.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-AI-EVALUATION-AGENT-07 — Persistence (P0)
Given finished analysis, when saving, then store immutable report JSON to S3 and an authorized reference in DynamoDB.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

## Cross-cutting acceptance gates
1. Authorization enforced server-side; no untrusted ownership IDs are sufficient proof of permission.
2. Schema validation at every boundary; error payloads are stable and documented.
3. Failed operations never falsely report success or silently overwrite existing scenario versions.
4. Correlation ID and immutable provenance survive API → orchestration → S3 result lifecycle.
5. Every demonstrated result is traceable to source artifacts and simulation inputs.
