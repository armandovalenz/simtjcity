# 3D City Experience and Playback — Executable Tasks

**Agent assignment:** `3d-agent` · **Files:** `apps/web and packages/playback`

## Implementation checklist

- [ ] **TASK-3D-PLAYBACK-01 — Implement Shared viewport** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-3D-PLAYBACK-01.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given selected intersection in 2D, when switching to 3D, then preserve map center, orientation where possible, scenario version and selected feature.

- [ ] **TASK-3D-PLAYBACK-02 — Implement Buildings and vehicles** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-3D-PLAYBACK-02.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given geo-linked data, when rendering, then MapLibre building extrusions represent available building footprints and Three.js displays efficient vehicle models.

- [ ] **TASK-3D-PLAYBACK-03 — Implement Trajectory alignment** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-3D-PLAYBACK-03.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given SUMO trajectories and network projection, when exporting coordinates, then use WGS84 transforms, normalize heading and test vehicles on selected lanes.

- [ ] **TASK-3D-PLAYBACK-04 — Implement Playback controls** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-3D-PLAYBACK-04.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given stored trajectories, when user plays, pauses, seeks or changes speed, then all vehicles share a deterministic simulation clock.

- [ ] **TASK-3D-PLAYBACK-05 — Implement Traffic visualization** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-3D-PLAYBACK-05.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given edge statistics, when congestion layer enabled, then color ramps derive from explicit metrics, with legend and simulation disclaimer.

- [ ] **TASK-3D-PLAYBACK-06 — Implement Performance limits** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-3D-PLAYBACK-06.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given 100–300 visible vehicles, when on defined desktop benchmark, then report measured fps, memory, artifact load and fallback behavior rather than assume targets are met.

- [ ] **TASK-3D-PLAYBACK-07 — Implement Live and replay** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-3D-PLAYBACK-07.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given an active run, when low-rate MQTT telemetry is present, then mark it LIVE; stored deterministic replay uses S3 and is marked REPLAY.

## Pull request definition of done
- [ ] PR changes only owned paths or explicitly approved shared contracts.
- [ ] TypeScript/Python formatting, lint, tests and build or CDK synth pass; failures are documented, not concealed.
- [ ] Fixtures are committed without secrets, paid map tiles, live location traces or private data.
- [ ] README documents configuration, local run and troubleshooting; implementation demo is linked.
- [ ] At least one automated test catches regression relevant to a core scenario invariant.
- [ ] CI reports success or precise blocking dependency; no claim of end-to-end completion without real AWS/SUMO run.
