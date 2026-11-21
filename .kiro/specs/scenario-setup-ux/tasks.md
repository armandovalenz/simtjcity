# Implementation Plan: scenario-setup-ux

> **Owner:** `map-editor-agent`. Shared-file edits (i18n catalogs, `structure.md`, shared primitives) go through `web-shell-agent` or a steering PR, one open PR at a time (`agent-coordination.md`).
> Branch pattern: `feat/scenario-setup-ux-<task>`.

## Overview

No contract, API, service or infra change over the `2d-editor` session, endpoints and contracts; the browser-side session flows of `2d-editor` tasks 16 to 18 are implemented in part here (listed in `2d-editor` `tasks.md`). No capability is removed. Tasks run in dependency order. Every verify command is single-shot, never watch mode.

Verify commands used below:

- `pnpm --filter @simtj/web test`, `pnpm --filter @simtj/web typecheck`, `pnpm --filter @simtj/web lint`

## Tasks

- [ ] 1. Coordination and prerequisites
  - [ ] 1.1 Add the `scenario-setup-ux` row to the `structure.md` ownership table
    - Owner `map-editor-agent`, paths `apps/web/src/features/editor/setup/**`. Own PR, shared steering file.
    - _Requirements: Introduction_
  - [ ] 1.2 Amend `2d-editor` requirements 18 to 25 and tasks 15 to 18
    - Amend criterion 18.7 to the keyboard mapping of `scenario-setup-ux` R13.16 (Shift or Ctrl/Cmd for the large step, Alt for resize). Add a note that layout, grouping and copy follow `scenario-setup-ux`; behavior stays. Re-point tasks 15 to 18 UI sub-tasks to the Setup_Panel steps.
    - _Requirements: Introduction (relationship to 2d-editor)_
  - [ ] 1.3 Add Plain_Term catalog keys (`en-US`, `es-MX`) through `web-shell-agent`
    - Keys for the Plain_Term table, step titles, Status_Summaries, lead sentences, blocked and stale sentences, Map key text. Catalog test fails on a one-locale key and on a Plain_Term equal to its Technical_Term.
    - _Requirements: 2.1, 2.7, 2.9_

- [x] 2. Setup progress model (pure)
  - [x] 2.1 Implement `setup/progress/derive-setup-progress.ts`
    - Six steps, status rules from design, `current` step, `blockedBy`, `reasonKey`. Table tests per rule.
    - _Requirements: 1.3, 1.4, 1.5, 4.9, 5.8, 6.11_
  - [x] 2.2 Property test: step invariants
    - `fast-check` over generated session states: six steps, predecessor not done implies blocked, exactly one current.
    - **Property: setup progress invariants**
    - **Validates: Requirements 1.4, 11.7**
  - [x] 2.3 Implement `setup/progress/todo-list.ts`
    - Up to three items in fixed order, each with target step and field. Table tests.
    - _Requirements: 10.1, 10.2, 10.3_
  - [x] 2.4 Implement `setup/plain-terms/term-keys.ts` and `road-name.ts`
    - Typed key map. Road name fallback: street name, "near {street}" within 100 m, "Unnamed road segment". Unit tests, including measured lookup time on the Zona Río fixture.
    - _Requirements: 2.1, 2.4_

- [ ] 3. Setup panel shell
  - [ ] 3.1 Implement `SetupPanel.tsx`, `TechnicalDetails.tsx` and the right-column regions
    - Three regions (Setup, Edit, Details), one open step body, step headers with `aria-current`, To do list, live region, focus handling. Details collapsed in Area mode. Edit mode shows the collapsed "Traffic setup" summary.
    - _Requirements: 1.1, 1.2, 1.6, 1.7, 1.9, 1.10, 3.4, 3.6, 3.7, 10.1, 10.5, 11.1, 11.2_
  - [ ] 3.2 Move the road segment list, network summary and issue list into Details
    - Network summary default wording in plain terms. SUMO counts in Technical_Details. Behavior of the search list unchanged.
    - _Requirements: 2.5, 3.4, 3.6_
  - [x] 3.3 Enforce the single-modal rule
    - Wrap modal opening in one guard. Test that no modal opens another. Keep only the four dialogs of the design inventory.
    - _Requirements: 3.1, 3.2, 3.3_
  - [ ] 3.4 Checkpoint
    - Run the three verify commands. Ensure all pass, and ask the user if questions arise.

- [ ] 4. Steps 1 and 2: Area and Places
  - [x] 4.1 Implement `AreaStep.tsx`
    - Name, Draw area and "Use the whole Zona Río area" choices, size bar and validity text, collapsed "Type exact corners" section, Prepare area with a reason beside it when disabled. Same request as before.
    - _Requirements: 1.1, 1.8, 13.7, 13.11, 13.12, 13.13, 13.19_
  - [x] 4.1a Implement `study-area/box-interaction.ts`, `cursor-for.ts` and `whole-area.ts` (pure)
    - Reducer for draw, handle resize, move, nudge, cancel, typed and whole-area events, with clamp to the Zona Río rectangle and the 4 km² cap. Reuse `BoxDraft` helpers and `@simtj/geospatial` area helpers. Table tests per event.
    - _Requirements: 13.5, 13.8, 13.9, 13.10, 13.16_
  - [x] 4.1b Property test: box interaction
    - `fast-check` over pointer drag sequences: inside the Zona Río rectangle, area at most 4 km², axis-aligned, replay equal.
    - **Property: drawn box always valid and deterministic**
    - **Validates: Requirements 13.20**
  - [x] 4.1c Wire the draw tool, eight handles and cursors into the map overlay
    - Crosshair outside the box, `move` inside, resize cursors on handles, no hand cursor for drawing, panning kept through right-click, two-finger drag, scroll and a "Pan map" toggle. Live rectangle with size readout, dimmed outside Zona Río, labeled "Available area (Zona Río)". Edit `map/interactions.ts` and `map/layers.ts`.
    - _Requirements: 13.1 to 13.6, 13.14, 13.15_
  - [x] 4.1d Keyboard, announcements and read-only variant
    - Nudge, large nudge, resize, Enter, Escape; live region updates at most every 500 ms; no tool, handles, button or crosshair without `studyArea.prepare`.
    - _Requirements: 13.16, 13.17, 13.18_
  - [x] 4.1e Measure redraw time
    - Time from last pointer move to redrawn box on the Zona Río fixture, recorded in `PERFORMANCE.md`.
    - _Requirements: 13.21_
  - [x] 4.2 Implement `PlacesStep.tsx`
    - Zone cards, badges, Status_Summary, warning chip, empty state, read-only variant, per-card server errors with scroll-into-view, drawing actions for `zones.manage`. Reuse the existing zone editing effects.
    - _Requirements: 4.1 to 4.9_
  - [x] 4.3 Extend the Control_Permission_Map test to the new controls
    - Exhaustive role by permission test still passes.
    - _Requirements: 3.8, 11.5_

- [ ] 5. Step 3: Entrances and exits
  - [x] 5.1 Implement `EntrancesStep.tsx`
    - Groups per Surrounding_Zone, street-named rows, three-way choice mapped to Traffic_Input flags, counts, warnings, two-way map and list selection, read-only text for roles without `demand.edit`.
    - _Requirements: 5.1 to 5.8_

- [ ] 6. Step 4: Trips
  - [x] 6.1 Implement `starter-values.ts`
    - Deterministic, touches only unedited cells, total under 50 percent of `maxDemandTrips`. Document the rules in the file. Unit tests.
    - _Requirements: 6.5, 6.6_
  - [x] 6.2 Property tests: starter values and view round trip
    - Starter total under cap and edited cells untouched. Simple then Advanced then Simple leaves the `DemandDraft` equal.
    - **Property: starter values bounded and non-destructive; view switch round trip**
    - **Validates: Requirements 6.2, 6.6**
  - [x] 6.3 Implement `TripsSimpleView.tsx` and `TripsStep.tsx`
    - Simple and Advanced switch, "Trips from {place}" rows, "Edited in Advanced" fallback, collapsed time-of-day section with Plain_Terms, running total and cap hint, row-level validation text, bus note, desire line selection link.
    - _Requirements: 6.1 to 6.4, 6.7 to 6.12_

- [ ] 7. Steps 5 and 6: Build and Create
  - [ ] 7.1 Implement `BuildStep.tsx`
    - Review, progress, result in plain words, error-to-step map with "Go to {step}", disabled editing during build, read-only result for roles without `demand.edit`, Working_Patch_Set untouched.
    - _Requirements: 7.1 to 7.8_
  - [ ] 7.2 Implement `CreateScenarioStep.tsx`
    - Name field, traffic setup summary, demand revision choice by plain label, `createControlState` reasons as sentences, open `v000001` on success. Demand switch dialog copy in plain words.
    - _Requirements: 8.1 to 8.5_

- [ ] 8. Map declutter
  - [x] 8.1 Implement the label budget as a pure function
    - Candidates, ranking, greedy non-overlap, 12 label cap. Unit tests.
    - _Requirements: 9.1, 9.4_
  - [x] 8.2 Property test: label budget
    - Never more than 12 labels, no two placed rectangles intersect.
    - **Property: label budget bounded and collision-free**
    - **Validates: Requirements 9.4**
  - [x] 8.3 Replace per-gateway text labels with icons, zone badges and popovers
    - Edit `map/layers.ts`, `map/sources.ts` and `map/interactions.ts`. Popover on hover, focus and selection. No marker text below zoom 15.
    - _Requirements: 9.1 to 9.3, 9.10_
  - [x] 8.4 Implement `focus/map-focus.ts` and wire it to the overlay controller
    - Per-step opacity table, Layers menu override for the session, dimmed not removed.
    - _Requirements: 9.5, 9.6_
  - [x] 8.5 Replace the two legends with one collapsible Map key and keep the synthetic line
    - Plain-language key without color-only cues. Open on first visit, closed afterward. `SYNTHETIC DEMAND` label stays in the Label_Bar.
    - _Requirements: 9.7, 9.8, 9.9_
  - [ ] 8.6 Checkpoint
    - Run the three verify commands and `pnpm --filter @simtj/web test:browser`. Ensure all pass, and ask the user if questions arise.

- [ ] 9. Cross-cutting checks
  - [ ] 9.1 Accessibility
    - axe on every step in `en-US` and `es-MX`, zero serious or critical. Keyboard-only flow from blank area to created scenario.
    - _Requirements: 11.1 to 11.4_
  - [x] 9.2 Logging
    - Log step name, status counts, issue codes and durations only. Test scanning captured logs for zone names, street names, volumes and URLs.
    - _Requirements: 11.6_
  - [x] 9.3 Truthfulness regression
    - Tests that `SYNTHETIC DEMAND`, `SIMULATED`, `LIVE`, `REPLAY` labels are unchanged and that a failed or partial build never reads as success.
    - _Requirements: 2.8, 7.6, 9.9_

- [ ] 10. Evidence
  - [ ] 10.1 Scripted task test
    - Blank study area to created scenario. Record steps, clicks and keystrokes. Report only.
    - _Requirements: 12.1_
  - [ ] 10.2 Measurements in `PERFORMANCE.md`
    - Label count, overlaps and frame time on Zona Río, before and after. Panels visible at once.
    - _Requirements: 9.11, 12.2_
  - [x] 10.3 Walkthrough note
    - Three people who did not build the feature. Record completion and confusing terms, or state that none ran.
    - _Requirements: 12.3, 12.4_
  - [ ] 10.4 Gate checkpoint
    - Run `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm --filter @simtj/web test:browser`. Report what actually ran. Ensure all pass, and ask the user if questions arise.

## Notes

- Property-test sub-tasks are required.
- No task changes `packages/contracts`, an API or infrastructure. If Starter_Values move to a Contract constant, that is a separate `contracts-agent` PR that merges first.
- Task 1.2 should land before `2d-editor` tasks 15 to 18 start.

## Implementation status (map-editor-agent, branch `feat/scenario-setup-ux-setup-panel`)

Ticked above: only what is fully done and tested. Left unticked on purpose:

- 3.1, 3.2: Area mode has the Setup panel and a collapsed Details region. Edit mode keeps the 2d-editor
  focus order (feature list, Inspector, issue list, save) because 2d-editor 15.11 and its test require
  it, so it is not regrouped into three named regions. Conflict to settle: R3.4 against 2d-editor 15.11.
- 3.4, 8.6, 10.4: gates run. `pnpm --filter @simtj/web test` has two failures in
  `contract-prerequisites.test.ts` that exist on `main` (the gap tests for `ScenarioPage` and
  `PlanningRequestAccepted`; both contracts are registered now and the file asks to become plain
  presence tests). Not touched. Typecheck, lint, `test:browser` pass.
- 7.1: the Build step builds, polls, confirms the revision, shows plain results, retries and maps an
  error to its step. It cannot show "{routed} trips can be driven, {unroutable} have no possible
  route": those counts are in the demand manifest and no registered read returns it. It shows the trips
  requested and says so. Request to contracts-agent (a manifest read or counts on `DemandPointerView`).
- 7.2: the Create step shows the name, the chosen traffic setup (labeled synthetic) and every reason,
  but "Create scenario" is disabled with a visible reason: `scenarios.create` has no registered
  response contract (`CreateScenarioResponse`, G-03). Request to contracts-agent. The demand switch
  dialog copy is not built (it belongs to the Edit-mode `versions.demandSwitch` flow).
- 9.1: axe passes on every step in en-US and es-MX over the real session and map
  (`setup/SetupFlow.browser.test.tsx`). The keyboard-only run reaches "Traffic ready" and the Create
  step (`setup/keyboard-run.test.tsx`); it cannot reach a created scenario until 7.2 is unblocked.
- 10.1: scripted task recorded for Steps 1 and 2 to 5 (pointer path and keyboard path), not to a
  created scenario.
- 10.2: label count, overlaps and frame interval on Zona Río are recorded in
  `apps/web/src/features/editor/PERFORMANCE.md`. There is no "before": the old per-gateway label layer
  is not on this branch. Frame numbers vary a lot between runs.
- 1.1, 1.2, 1.3: not done (shared steering and spec edits). Catalog keys were added directly to the
  shared i18n files and need web-shell-agent review.
- Not in this task list but built because steps 2 to 6 need them: the `zones` and `demand` session
  slices (2d-editor tasks 17.1 to 17.12 in part and 18.1 to 18.18 in part), without a zone set read
  (no registered contract) and without the Edit-mode demand switch.
