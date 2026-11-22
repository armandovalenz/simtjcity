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
  - [x] 1.2 Amend `2d-editor` requirements 18 to 25 and tasks 15 to 18
    - Done in PR A: 2d-editor criteria 18.7 and 18.8 amended to the R13.16 mapping, and the 2d-editor message tables updated for the changed copy. Re-pointing tasks 15 to 18 to the Setup_Panel steps waits for PR B.
    - Amend criterion 18.7 to the keyboard mapping of `scenario-setup-ux` R13.16 (Shift or Ctrl/Cmd for the large step, Alt for resize). Add a note that layout, grouping and copy follow `scenario-setup-ux`; behavior stays. Re-point tasks 15 to 18 UI sub-tasks to the Setup_Panel steps.
    - _Requirements: Introduction (relationship to 2d-editor)_
  - [x] 1.3 Add Plain_Term catalog keys (`en-US`, `es-MX`) through `web-shell-agent`
    - Keys for the Plain_Term table, step titles, Status_Summaries, lead sentences, blocked and stale sentences, Map key text. Catalog test fails on a one-locale key and on a Plain_Term equal to its Technical_Term.
    - _Requirements: 2.1, 2.7, 2.9_

- [ ] 2. Setup progress model (pure)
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
  - [x] 2.4a Implement the road name fallback `map/road-name.ts` (PR A)
    - Street name, "Unnamed road near {street}" within 100 m, "Unnamed road segment". Unit tests. Used by `map/edge-name.ts` in the Places list, the Traffic_Input list and the gateway popover. Measured lookup time not recorded.
    - _Requirements: 2.1, 2.4_
  - [x] 2.4b Implement `setup/plain-terms/term-keys.ts` (PR B)
    - Typed key map for the Plain_Term table.
    - _Requirements: 2.1_

- [ ] 3. Setup panel shell
  - [ ] 3.1 Implement `SetupPanel.tsx`, `TechnicalDetails.tsx` and the right-column regions
    - Three regions (Setup, Edit, Details), one open step body, step headers with `aria-current`, To do list, live region, focus handling. Details collapsed in Area mode. Edit mode shows the collapsed "Traffic setup" summary.
    - _Requirements: 1.1, 1.2, 1.6, 1.7, 1.9, 1.10, 3.4, 3.6, 3.7, 10.1, 10.5, 11.1, 11.2_
  - [ ] 3.2 Move the road segment list, network summary and issue list into Details
    - Network summary default wording in plain terms. SUMO counts in Technical_Details. Behavior of the search list unchanged.
    - _Requirements: 2.5, 3.4, 3.6_
  - [ ] 3.3 Enforce the single-modal rule
    - Wrap modal opening in one guard. Test that no modal opens another. Keep only the four dialogs of the design inventory.
    - _Requirements: 3.1, 3.2, 3.3_
  - [ ] 3.4 Checkpoint
    - Run the three verify commands. Ensure all pass, and ask the user if questions arise.

- [ ] 4. Steps 1 and 2: Area and Places
  - [ ] 4.1 Implement `AreaStep.tsx`
    - PR A did the panel layout inside `StudyAreaSelector` (R13.11 to R13.13, R13.19); the `AreaStep` wrapper in the Setup_Panel is PR B.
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
    - PR A: `study-area/box-map-controller.ts` (pointer to reducer events, cursor on the canvas container, right-button pan, Escape), `map/BoxLayer.tsx`, `map/layers.ts` and `map/sources.ts` (fill, eight handles, size text, thin labeled fixture outline). The box state the session reducer does not hold (drag, note, Undo, tool) is in `study-area/box-session.tsx`; the box itself stays `studyArea.draft`. Verified in a real browser (`study-area/box-draw.browser.test.tsx`).
    - Crosshair outside the box, `move` inside, resize cursors on handles, no hand cursor for drawing, panning kept through right-click, two-finger drag, scroll and a "Pan map" toggle. Live rectangle with size readout, dimmed outside Zona Río, labeled "Available area (Zona Río)". Edit `map/interactions.ts` and `map/layers.ts`.
    - _Requirements: 13.1 to 13.6, 13.14, 13.15_
  - [x] 4.1d Keyboard, announcements and read-only variant
    - PR A: Alt resizes, Shift/Ctrl/Cmd is the large step, Enter prepares, Escape cancels a pointer drag, announcements throttled by `speech-throttle.ts`. Read-only roles keep main's behavior: the selector is not rendered.
    - Nudge, large nudge, resize, Enter, Escape; live region updates at most every 500 ms; no tool, handles, button or crosshair without `studyArea.prepare`.
    - _Requirements: 13.16, 13.17, 13.18_
  - [ ] 4.1e Measure redraw time
    - Not run in PR A. No number is recorded in `PERFORMANCE.md`.
    - Time from last pointer move to redrawn box on the Zona Río fixture, recorded in `PERFORMANCE.md`.
    - _Requirements: 13.21_
  - [ ] 4.2 Implement `PlacesStep.tsx`
    - Zone cards, badges, Status_Summary, warning chip, empty state, read-only variant, per-card server errors with scroll-into-view, drawing actions for `zones.manage`. Reuse the existing zone editing effects.
    - _Requirements: 4.1 to 4.9_
  - [x] 4.3 Extend the Control_Permission_Map test to the new controls
    - Exhaustive role by permission test still passes.
    - _Requirements: 3.8, 11.5_

- [ ] 5. Step 3: Entrances and exits
  - [ ] 5.1 Implement `EntrancesStep.tsx`
    - Groups per Surrounding_Zone, street-named rows, three-way choice mapped to Traffic_Input flags, counts, warnings, two-way map and list selection, read-only text for roles without `demand.edit`.
    - _Requirements: 5.1 to 5.8_

- [ ] 6. Step 4: Trips
  - [x] 6.1 Implement `starter-values.ts`
    - Deterministic, touches only unedited cells, total under 50 percent of `maxDemandTrips`. Document the rules in the file. Unit tests.
    - _Requirements: 6.5, 6.6_
  - [ ] 6.2 Property tests: starter values and view round trip
    - Starter total under cap and edited cells untouched. Simple then Advanced then Simple leaves the `DemandDraft` equal.
    - **Property: starter values bounded and non-destructive; view switch round trip**
    - **Validates: Requirements 6.2, 6.6**
  - [ ] 6.3 Implement `TripsSimpleView.tsx` and `TripsStep.tsx`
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
    - PR A: gateway markers are icon-only (the `ed-gateway-label` layer and the marker text are gone), one label per zone with "{n} entrances, {m} exits" under the 12-label budget, popover on hover (map) and on focus or hover of the Places list row (`map/gateway-focus.ts`). Selection of a gateway is not a map interaction on main, so the popover has no separate selection path.
    - Edit `map/layers.ts`, `map/sources.ts` and `map/interactions.ts`. Popover on hover, focus and selection. No marker text below zoom 15.
    - _Requirements: 9.1 to 9.3, 9.10_
  - [x] 8.4 Implement `focus/map-focus.ts` and wire it to the overlay controller
    - PR A ported `map/map-focus.ts` (table and opacity function, tested). It is not wired: main has no step stepper, so there is no current step to focus. PR B wires it. No per-step dimming or hiding was added.
    - Per-step opacity table, Layers menu override for the session, dimmed not removed.
    - _Requirements: 9.5, 9.6_
  - [x] 8.5 Replace the two legends with one collapsible Map key and keep the synthetic line
    - PR A: `map/MapKey.tsx` replaces the zone legend and the desire-line legend; `DesireLineLayer` keeps the `SYNTHETIC DEMAND` label and the short line whenever desire lines are drawn.
    - Plain-language key without color-only cues. Open on first visit, closed afterward. `SYNTHETIC DEMAND` label stays in the Label_Bar.
    - _Requirements: 9.7, 9.8, 9.9_
  - [x] 8.6 Checkpoint
    - Ran for PR A; results are in the status section below.
    - Run the three verify commands and `pnpm --filter @simtj/web test:browser`. Ensure all pass, and ask the user if questions arise.

- [ ] 9. Cross-cutting checks
  - [ ] 9.1 Accessibility
    - axe on every step in `en-US` and `es-MX`, zero serious or critical. Keyboard-only flow from blank area to created scenario.
    - _Requirements: 11.1 to 11.4_
  - [ ] 9.2 Logging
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
  - [ ] 10.3 Walkthrough note
    - Three people who did not build the feature. Record completion and confusing terms, or state that none ran.
    - _Requirements: 12.3, 12.4_
  - [ ] 10.4 Gate checkpoint
    - Run `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm --filter @simtj/web test:browser`. Report what actually ran. Ensure all pass, and ask the user if questions arise.

## Notes

- Property-test sub-tasks are required.
- No task changes `packages/contracts`, an API or infrastructure. If Starter_Values move to a Contract constant, that is a separate `contracts-agent` PR that merges first.
- Task 1.2 should land before `2d-editor` tasks 15 to 18 start.

## Implementation status (map-editor-agent, PR A, branch `feat/scenario-setup-ux-on-main`, based on origin/main bc8782e)
PR A covers the study area rectangle selection (R13), the map declutter (R9) and the plain-language copy (R2) on top of the `2d-editor` tasks 15 to 19 that are already on `main`. Ticked above: only what is done and tested in this branch.

Not started (PR B): the six-step Setup_Panel and stepper (3.1 to 3.4), `deriveSetupProgress` and the To do list (2.1 to 2.3), `term-keys.ts` (2.4b), `AreaStep`, `PlacesStep`, `EntrancesStep`, Trips Simple view and starter values (4.2, 5.1, 6.x), the Build and Create steps (7.x), wiring Map_Focus (8.4), the cross-cutting checks (9.x) and the evidence tasks (10.x). 1.1 (structure.md row) and 1.3 (catalog keys for step titles and sentences) are also open.

Removed as obsolete on `main`: the earlier plan to build the `zones` and `demand` session slices and a study area session slice inside this feature. `main` already has them (`studyArea*` events in `session/reduce-aux.ts`, `zones/`, `demand/`, `DefaultDemandPanel`, `area-mode/CreateScenarioDialog`, the endpoints `scenarios.create`, `zoneSets.list/get`, `demandRevisions.list`, `areas.defaultDemand`), and the catalog is feature-local (`i18n/{en-US,es-MX}.json`), so no shared-i18n request to `web-shell-agent` is needed. The old 7.1 and 7.2 contract blockers (no manifest read, no `CreateScenarioResponse`) need to be re-checked against `main` in PR B before they are repeated.

## Implementation status (map-editor-agent, PR B, branch `feat/scenario-setup-ux-part-b`, stacked on PR A)
Presentation layer only. No change to `packages/contracts`, endpoints, services or infrastructure, and no new session slice. Ticked above: only what is done and tested.
Done in PR B: 1.3 (the keys are feature-local in `editor/i18n/{en-US,es-MX}.json`, so no `web-shell-agent` request; `catalog-keys.test.ts` enforces both locales and `setup/plain-terms/term-keys.test.ts` enforces that no Plain_Term equals its Technical_Term), 2.1 to 2.3, 2.4b, 4.3 (no new Control_Permission_Map entry: the new controls reuse `trafficInput.*`, `od.*`, `createScenario.open`; `SetupPanel.test.tsx` checks them per role), 6.1, 8.4 (`map/focus-opacity.ts`, `map/use-focus-opacity.ts`, `setup/focus/setup-focus.tsx`, `setup/MapFocusMenu.tsx`), 9.3.
Partly done, left unticked on purpose:
- 3.1: `SetupPanel` with one open body, status text, `aria-current="step"`, To do list, live region, Technical details per step and the collapsed Edit-mode "Traffic setup" summary exist. The three right-column regions (Setup, Edit, Details) and the collapsed Details region do not.
- 3.2 and 3.3 not started. There is no single-modal guard: main's four dialogs (`CreateScenarioDialog`, `ConflictDialog`, the demand switch and leave-prompt `ConfirmDialog`s) were not changed, and the Create step opens the existing dialog.
- 4.1: the Area step reports the READY study area in words; the drawing and prepare controls stay in the area picker (`StudyAreaSelector`, PR A). 4.2: Places mounts the existing `ZoneList` and `ZoneDrawingTool` under a plain lead sentence; zone cards, warning chips and per-card scroll-into-view are not built. 4.1e not run.
- 5.1: three-way choice, counts, warnings, hover popover and "Show on map" exist; selecting an entrance on the map is not an interaction on main, so there is no map-to-list selection.
- 6.2: the starter-values property and a "simple edits keep one cell per OD key" property exist, and a reducer property checks that applying the starter again changes nothing. The Simple, Advanced, Simple round trip holds by construction (the view is local state and both views read the one `DemandDraft`) and has one example test, not a property.
- 6.3: Simple and Advanced views, "Edited in Advanced", starter buttons, running total and cap hint, row validation text and the bus note exist. The time profile and seed are shown read-only in the collapsed section with a button to the Advanced view; there is no desire line selection link.
- 7.1: the Build step mounts `DemandBuildPanel` (progress, result, failure code and reference), adds "Go to {step}" for the failures `build-fix/error-step.ts` maps, and a way to build again. There is no review block. 7.2: the Create step opens the existing dialog with the built traffic setup preselected; it has no name field or summary of its own.
- 9.1: axe finds nothing in any step in `en-US` and `es-MX`, including the Trips Advanced view (`setup/SetupFlow.browser.test.tsx`). The keyboard-only run covers the opened READY area to a created base scenario, and To do, step headers and the Simple view; it does not run a blank area to a custom scenario by keyboard. 9.2: logs are scanned for names, volumes and URLs, but no step name, status counts or durations are logged.
- 10.1 and 10.2: scripted counts only (see `PERFORMANCE.md`). Label counts, overlaps and frame time were not run. 10.3 did not run (no people). 10.4 not run as a whole: `pnpm build` was not run.
- 1.1 (the `structure.md` row) is a shared steering file and belongs to its own PR.
Changes to main that PR B needed, all in the editor session: `demandRowAdded` accepts an optional `cell`; new event `demandStarterApplied`; `demandDraftDirty` joins the `beforeunload` and in-app leave guards (an unbuilt Demand_Draft was lost without a prompt); a create-scenario name or selection edit after a failed attempt now drops that attempt, so a retry cannot reuse the Idempotency-Key with a different body (the defect of closed PR #162; main had it). Checked on main and fine: the default demand poll stops on a read error, a FAILED default demand has a Retry button, a draft edit drops a finished build, and a failed demand build can be built again.
Existing tests changed because the zone list and OD table moved into Setup steps: `area-mode/AreaMode.test.tsx` and the Area_Mode axe test in `zones-demand.browser.test.tsx` open the Places step first. Test ids, region names and ids (`Area preparation`, `ed-zones-h`, `ed-demand-h`, `ed-od-h`, `ed-advanced`) are unchanged.
