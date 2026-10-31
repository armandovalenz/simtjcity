# 3D City Experience and Playback — Requirements

**Spec:** `3d-playback` · **Owner:** `3d-agent` · **Primary code ownership:** `apps/web and packages/playback`

## Requirements conventions
- Priority P0 = required for vertical demo; P1 = desired if time allows. Each requirement has explicit Given/When/Then criteria.
- Do not substitute a static screenshot, fabricated SUMO outcome or mock AI response for a functional acceptance test.
- Geographic data must use compliant OSM sourcing and attribution; preserve immutable upstream originals.
- AI agents are runtime product features on Strands + AgentCore, distinct from Kiro development agents.

## Functional requirements

### REQ-3D-PLAYBACK-01 — Shared viewport (P0)
Given selected intersection in 2D, when switching to 3D, then preserve map center, orientation where possible, scenario version and selected feature.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-3D-PLAYBACK-02 — Buildings and vehicles (P0)
Given geo-linked data, when rendering, then MapLibre building extrusions represent available building footprints and Three.js displays efficient vehicle models.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-3D-PLAYBACK-03 — Trajectory alignment (P0)
Given SUMO trajectories and network projection, when exporting coordinates, then use WGS84 transforms, normalize heading and test vehicles on selected lanes.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-3D-PLAYBACK-04 — Playback controls (P0)
Given stored trajectories, when user plays, pauses, seeks or changes speed, then all vehicles share a deterministic simulation clock.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-3D-PLAYBACK-05 — Traffic visualization (P0)
Given edge statistics, when congestion layer enabled, then color ramps derive from explicit metrics, with legend and simulation disclaimer.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-3D-PLAYBACK-06 — Performance limits (P0)
Given 100–300 visible vehicles, when on defined desktop benchmark, then report measured fps, memory, artifact load and fallback behavior rather than assume targets are met.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-3D-PLAYBACK-07 — Live and replay (P0)
Given an active run, when low-rate MQTT telemetry is present, then mark it LIVE; stored deterministic replay uses S3 and is marked REPLAY.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

## Cross-cutting acceptance gates
1. Authorization enforced server-side; no untrusted ownership IDs are sufficient proof of permission.
2. Schema validation at every boundary; error payloads are stable and documented.
3. Failed operations never falsely report success or silently overwrite existing scenario versions.
4. Correlation ID and immutable provenance survive API → orchestration → S3 result lifecycle.
5. Every demonstrated result is traceable to source artifacts and simulation inputs.
