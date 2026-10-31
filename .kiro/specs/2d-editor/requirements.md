# 2D Map and Editable Traffic Network — Requirements

**Spec:** `2d-editor` · **Owner:** `map-editor-agent` · **Primary code ownership:** `apps/web and packages/scenario-engine`

## Requirements conventions
- Priority P0 = required for vertical demo; P1 = desired if time allows. Each requirement has explicit Given/When/Then criteria.
- Do not substitute a static screenshot, fabricated SUMO outcome or mock AI response for a functional acceptance test.
- Geographic data must use compliant OSM sourcing and attribution; preserve immutable upstream originals.
- AI agents are runtime product features on Strands + AgentCore, distinct from Kiro development agents.

## Functional requirements

### REQ-2D-EDITOR-01 — Select and restore (P0)
Given an existing project area, when opened, then MapLibre loads base tiles plus roads/intersections GeoJSON and restores saved camera and active scenario.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-2D-EDITOR-02 — Direction changes (P0)
Given a valid road segment, when changing one-way/two-way/reverse direction, then an intervention appears in the overlay and source OSM data stays unchanged.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-2D-EDITOR-03 — Signal timing (P0)
Given a signalized intersection, when editing a phase duration, then validate ranges and total cycle consistency and preserve a reversible patch.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-2D-EDITOR-04 — Transit editing (P0)
Given a selected corridor, when adding a transit route with stops and headway/schedule, then stop order and network compatibility are validated and saved.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-2D-EDITOR-05 — Undo/save (P0)
Given unsaved edits, when undo/redo is used, then local effective patch state stays consistent; saving creates an immutable version rather than overwriting baseline.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-2D-EDITOR-06 — Validation feedback (P0)
Given disconnected or conflicting road edits, when validating, then the editor highlights affected IDs, displays actionable errors, and blocks simulation until fixed.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

### REQ-2D-EDITOR-07 — Accessibility (P0)
Given keyboard-only navigation, when operating essential save/select controls, then focus order, labels and status announcements are usable.

**Acceptance evidence:** automated test fixture or captured functional execution with explicit input and output.

## Cross-cutting acceptance gates
1. Authorization enforced server-side; no untrusted ownership IDs are sufficient proof of permission.
2. Schema validation at every boundary; error payloads are stable and documented.
3. Failed operations never falsely report success or silently overwrite existing scenario versions.
4. Correlation ID and immutable provenance survive API → orchestration → S3 result lifecycle.
5. Every demonstrated result is traceable to source artifacts and simulation inputs.
