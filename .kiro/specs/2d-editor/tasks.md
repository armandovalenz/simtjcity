# 2D Map and Editable Traffic Network — Executable Tasks

**Agent assignment:** `map-editor-agent` · **Files:** `apps/web and packages/scenario-engine`

## Implementation checklist

- [ ] **TASK-2D-EDITOR-01 — Implement Select and restore** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-2D-EDITOR-01.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given an existing project area, when opened, then MapLibre loads base tiles plus roads/intersections GeoJSON and restores saved camera and active scenario.

- [ ] **TASK-2D-EDITOR-02 — Implement Direction changes** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-2D-EDITOR-02.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a valid road segment, when changing one-way/two-way/reverse direction, then an intervention appears in the overlay and source OSM data stays unchanged.

- [ ] **TASK-2D-EDITOR-03 — Implement Signal timing** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-2D-EDITOR-03.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a signalized intersection, when editing a phase duration, then validate ranges and total cycle consistency and preserve a reversible patch.

- [ ] **TASK-2D-EDITOR-04 — Implement Transit editing** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-2D-EDITOR-04.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given a selected corridor, when adding a transit route with stops and headway/schedule, then stop order and network compatibility are validated and saved.

- [ ] **TASK-2D-EDITOR-05 — Implement Undo/save** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-2D-EDITOR-05.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given unsaved edits, when undo/redo is used, then local effective patch state stays consistent; saving creates an immutable version rather than overwriting baseline.

- [ ] **TASK-2D-EDITOR-06 — Implement Validation feedback** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-2D-EDITOR-06.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given disconnected or conflicting road edits, when validating, then the editor highlights affected IDs, displays actionable errors, and blocks simulation until fixed.

- [ ] **TASK-2D-EDITOR-07 — Implement Accessibility** (P0)
  - Prerequisite: contracts package merged and corresponding input fixtures versioned.
  - Build: implement schema validation, domain behavior and error mapping for REQ-2D-EDITOR-07.
  - Verify: add one happy-path test, one invalid-input test, and a fixture-based boundary integration test.
  - Evidence: include command output in PR, changed files, sample request/response and remaining limitations.
  - Completion condition: Given keyboard-only navigation, when operating essential save/select controls, then focus order, labels and status announcements are usable.

## Pull request definition of done
- [ ] PR changes only owned paths or explicitly approved shared contracts.
- [ ] TypeScript/Python formatting, lint, tests and build or CDK synth pass; failures are documented, not concealed.
- [ ] Fixtures are committed without secrets, paid map tiles, live location traces or private data.
- [ ] README documents configuration, local run and troubleshooting; implementation demo is linked.
- [ ] At least one automated test catches regression relevant to a core scenario invariant.
- [ ] CI reports success or precise blocking dependency; no claim of end-to-end completion without real AWS/SUMO run.
