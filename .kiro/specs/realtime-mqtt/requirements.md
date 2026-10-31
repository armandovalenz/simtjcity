# MQTT Streaming, Authorization and Replay Fallback — Requirements

**Spec:** `realtime-mqtt` · **Owner:** `realtime-agent` · **Primary code ownership:** `services/realtime and apps/web`

## Requirements conventions
- Priority P0 = required for vertical demo; P1 = desired if time allows. Each requirement has explicit Given/When/Then criteria.
- Do not substitute a static screenshot, fabricated SUMO outcome or mock AI response for a functional acceptance test.
- Geographic data must use compliant OSM sourcing and attribution; preserve immutable upstream originals.
- AI agents are runtime product features on Strands + AgentCore, distinct from Kiro development agents.

## Functional requirements

### REQ-REALTIME-MQTT-01 — Scoped MQTT connection (P0)
Given authenticated user and a run, when subscribing via WSS, then IoT Core policy restricts project and run topic access.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-REALTIME-MQTT-02 — Progress schema (P0)
Given a published event, when consumed, then schemaVersion, runId, eventId, sequence, occurredAt, stage, status and optional progressPercent are parsed.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-REALTIME-MQTT-03 — Out of order events (P0)
Given duplicate or reordered messages, when UI receives them, then ignore stale sequence numbers and never regress a terminal state.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-REALTIME-MQTT-04 — Reconnect recovery (P0)
Given websocket disconnection, when reconnecting, then fetch authoritative run status and persisted chunk manifest before showing resumed progress.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-REALTIME-MQTT-05 — Bounded telemetry (P0)
Given a running simulation, when reporting vehicles, then publish sampled/coalesced small summaries, not full per-frame city-wide trajectories.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-REALTIME-MQTT-06 — End-state consistency (P0)
Given completion, when final results arrive, then UI transitions from live stream to verified S3 playback without claiming identical streams.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

## Cross-cutting acceptance gates
1. Authorization enforced server-side; no untrusted ownership IDs are sufficient proof of permission.
2. Schema validation at every boundary; error payloads are stable and documented.
3. Failed operations never falsely report success or silently overwrite existing scenario versions.
4. Correlation ID and immutable provenance survive API → orchestration → S3 result lifecycle.
5. Every demonstrated result is traceable to source artifacts and simulation inputs.
