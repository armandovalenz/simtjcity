# MQTT Streaming, Authorization and Replay Fallback — Executable Tasks

**Agent assignment:** `realtime-agent` · **Files:** `services/realtime and apps/web`

## Implementation checklist

- [ ] **TASK-REALTIME-MQTT-01 — Implement Scoped MQTT connection** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-REALTIME-MQTT-01.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given authenticated user and a run, when subscribing via WSS, then IoT Core policy restricts project and run topic access.

- [ ] **TASK-REALTIME-MQTT-02 — Implement Progress schema** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-REALTIME-MQTT-02.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a published event, when consumed, then schemaVersion, runId, eventId, sequence, occurredAt, stage, status and optional progressPercent are parsed.

- [ ] **TASK-REALTIME-MQTT-03 — Implement Out of order events** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-REALTIME-MQTT-03.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given duplicate or reordered messages, when UI receives them, then ignore stale sequence numbers and never regress a terminal state.

- [ ] **TASK-REALTIME-MQTT-04 — Implement Reconnect recovery** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-REALTIME-MQTT-04.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given websocket disconnection, when reconnecting, then fetch authoritative run status and persisted chunk manifest before showing resumed progress.

- [ ] **TASK-REALTIME-MQTT-05 — Implement Bounded telemetry** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-REALTIME-MQTT-05.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a running simulation, when reporting vehicles, then publish sampled/coalesced small summaries, not full per-frame city-wide trajectories.

- [ ] **TASK-REALTIME-MQTT-06 — Implement End-state consistency** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-REALTIME-MQTT-06.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given completion, when final results arrive, then UI transitions from live stream to verified S3 playback without claiming identical streams.

## Pull request definition of done
- [ ] PR changes only owned paths or explicitly approved shared contracts.
- [ ] TypeScript/Python formatting, lint, tests and build or CDK synth pass; failures are documented, not concealed.
- [ ] Fixtures are committed without secrets, paid map tiles, live location traces or private data.
- [ ] README documents configuration, local run and troubleshooting; implementation demo is linked.
- [ ] At least one automated test catches regression relevant to a core scenario invariant.
- [ ] CI reports success or precise blocking dependency; no claim of end-to-end completion without real AWS/SUMO run.
