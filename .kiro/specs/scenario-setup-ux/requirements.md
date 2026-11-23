# Requirements Document

## Introduction

`scenario-setup-ux` makes scenario preparation and traffic setup easy to understand. Today a planner who prepares a study area meets SUMO vocabulary (zone set, source and sink road segments, Gateway, Traffic_Input, OD table, Time_Slice, demand revision, lane and turn-movement counts) and several panels and dialogs at once. On the map, one label per gateway repeats ("Gateway to Acceso oeste 1" many times), and raw IDs such as `zones-def-a7a0…` and `32455914#0` appear in lists.

This spec makes **no contract, API, service or infra change**. The browser-side session flows of `2d-editor` tasks 16 to 18 (study area preparation, zone set save, demand build with its status polls) are implemented in part here, because the guided steps need real state; `2d-editor` `tasks.md` lists which sub-tasks, so they are not built twice. It removes no capability. Every control, permission, validation, endpoint and contract that `2d-editor` Requirements 18 to 25 define stays. The spec adds a guided "Setup" flow, plain-language names, progressive disclosure, a decluttered map and starter values, and it keeps the original SUMO term one click away for provenance and for expert users.

- **Owner:** `map-editor-agent`.
- **Owned paths (per `structure.md`):** `apps/web/src/features/editor/setup/**` (new), and edits to the existing `apps/web/src/features/editor/panels/**`, `map/**` and `session/**` files that this spec lists in `tasks.md`. A row for `scenario-setup-ux` is added to the `structure.md` ownership table in a separate shared-file PR (task 1.1).
- **Consumes read-only:** `.kiro/steering/*.md`, `packages/contracts`, the `2d-editor` session state and effects, `@simtj/geospatial`.
- **Needs from other owners:**
  - `web-shell-agent`: new i18n catalog keys in `apps/web/src/shared/i18n/*.json` (shared file, serialized merge), and any shared panel primitive (Accordion, Stepper) placed in `apps/web/src/shared/`.
  - `contracts-agent`: **nothing**. No contract change is planned. If the "Typical weekday" starter values (Requirement 6) are stored as a Contract constant instead of a web constant, that is a separate contracts PR that merges first.
  - `geo-agent`: **nothing**. No API change.
- **Relationship to `2d-editor`:** Requirements 18 to 25 of `2d-editor` remain the behavioral contract (what a control does, who sees it, what is validated). Where this spec and those requirements disagree on layout, grouping, labels or copy, **this spec wins**. Tasks 15 to 18 of `2d-editor` are not yet implemented, so this spec should merge its design before them, or those tasks should be built directly against this spec (task 1.2 amends them).

**Out of scope:**

- Any new simulation capability, new vehicle class, new patch set operation or new API.
- Removing or hiding a capability from a role that holds its permission.
- Changing validation rules, limits (`MAX_ZONES`, trip caps), or the build semantics of demand.
- Observed demand data, and any wording that presents demand as measured.
- Mobile layouts (`product.md`).
- Direction, signal and transit editing UI. Those panels keep their current layout.

## Glossary

- **Setup_Flow**: The ordered, guided preparation of a study area up to its first scenario: Step 1 Area, Step 2 Places, Step 3 Entrances and exits, Step 4 Trips, Step 5 Build traffic, Step 6 Create scenario.
- **Setup_Step**: One step of the Setup_Flow, with a status of `todo`, `ready`, `done`, `blocked` or `stale`.
- **Setup_Panel**: The single side panel that shows the current Setup_Step. Only one Setup_Step body is visible at a time.
- **Plain_Term**: The everyday name the UI shows first for a SUMO or contract concept (see Requirement 2).
- **Technical_Term**: The original name (`zone set`, `source edge`, `OD_Cell`, `demandRevisionId`, SUMO edge ID). It is shown only in Technical_Details.
- **Technical_Details**: A collapsed disclosure inside a panel or a map popover that shows the Technical_Term, IDs and counts as SUMO reads them.
- **Starter_Values**: Editable default OD volumes and a default Time_Profile offered to a user who has none. Always labeled as assumptions.
- **Map_Focus**: The set of map layers and labels shown for the current Setup_Step. Layers of other steps are dimmed or hidden.
- **Label_Budget**: The maximum number of text labels the overlay draws at once for zones and gateways.
- **Next_Action**: The single primary button of a Setup_Step, named by the verb the user performs.
- **Status_Summary**: A one-line, plain-language statement per step, such as "3 places, 2 need an entrance".
- **Zone**, **Internal_Zone**, **Surrounding_Zone**, **Gateway_Edge**, **Traffic_Input**, **OD_Matrix**, **OD_Cell**, **Time_Profile**, **Time_Slice**, **Vehicle_Class**, **Zone_Set**: As defined in `.kiro/specs/synthetic-demand/requirements.md`.
- **Editor_Module**, **Inspector_Panel**, **Run_Gate**, **Working_Patch_Set**, **Permission_Matrix**, **Control_Permission_Map**, **Error_Presenter**: As defined in `.kiro/specs/2d-editor/requirements.md`.
- **study area**, **network revision**, **demand revision**, **scenario**, **scenario version**, **patch set**, **edge**, **junction**: As defined in `.kiro/steering/glossary.md`.

## Requirements

### Requirement 1: Guided setup flow (REQ-SCENARIO-SETUP-UX-01, P0)

**User Story:** As a planner who prepares a new study area, I want to see the steps in order, where I am, and what to do next, so that I do not have to know SUMO's process to get to a first scenario.

#### Acceptance Criteria

1. WHEN the Editor_Module opens a study area in Area mode, THE Setup_Panel SHALL show the six Setup_Steps in order with a number, a Plain_Term title, a status and a Status_Summary for each.
2. THE Setup_Panel SHALL show the body of exactly one Setup_Step at a time, and SHALL show the other steps as one-line headers that can be selected.
3. THE Setup_Panel SHALL derive every Setup_Step status from the existing session state by one pure function, with no new server call and no stored copy of the status.
4. WHILE a Setup_Step has a prerequisite step that is not `done`, THE Setup_Panel SHALL show that step as `blocked` and SHALL name the missing step and the reason in one plain sentence, such as "Add at least one place first." The prerequisites are: Places needs Area; Entrances and exits needs Places; Trips needs Places; Build traffic needs Entrances and exits and Trips; Create scenario needs Build traffic. Entrances and exits and Trips SHALL NOT block each other, so editing one never blocks the step the user is working in. A mismatch between them (volume for an outside place that has no entrance or exit for that direction) SHALL show as a To do item and SHALL block only Build traffic.
5. WHEN a step the user finished is changed so that a later step no longer matches (a zone edited after demand was built), THE Setup_Panel SHALL mark the later steps `stale` with the sentence "Built from an earlier version of your places. Build again." and SHALL keep the earlier build available.
6. THE Setup_Panel SHALL show one Next_Action per Setup_Step, and SHALL disable the Next_Action only with a visible reason in text.
7. WHEN the user selects a step header, THE Setup_Panel SHALL switch to that step without losing any draft held in the session state.
8. THE Setup_Panel SHALL let a user with an existing ready study area, zone set and demand revision jump straight to Step 6 without being forced through Steps 1 to 5.
9. WHEN the Editor_Module opens a scenario version (Edit mode), THE Editor_Module SHALL show the existing editing panels and a collapsed "Traffic setup" summary that opens the Setup_Panel on request, and SHALL NOT show the Setup_Flow expanded.
10. THE Setup_Panel SHALL be keyboard operable, with each step header a button that reports `aria-current="step"` for the current step and its status as text, not as color alone.

### Requirement 2: Plain-language names with the SUMO term one click away (REQ-SCENARIO-SETUP-UX-02, P0)

**User Story:** As a planner who does not know SUMO, I want everyday words for every setup concept, so that I can tell what each control does; and as an expert, I still want the exact SUMO term and IDs.

#### Acceptance Criteria

1. THE Editor_Module SHALL show the Plain_Term of every setup concept listed in the Plain_Term table of `design.md` in all setup panels, buttons, errors, map labels and screen-reader names.
2. THE Editor_Module SHALL show a Technical_Term only inside Technical_Details, in a code or provenance line, or after the Plain_Term in parentheses on first use per panel.
3. WHEN a user opens Technical_Details, THE Editor_Module SHALL show the Technical_Term, the full ID (`zoneSetRevisionId`, `demandRevisionId`, edge ID, `networkRevisionId`) and the SUMO counts, so that "where did this come from?" stays answerable (`product.md`).
4. THE Editor_Module SHALL show no raw edge ID, junction ID or revision ID as the only name of an item. IF a road segment has no street name, THEN THE Editor_Module SHALL show "Unnamed road near {nearestStreetName}" when a street within 100 m exists, and "Unnamed road segment" otherwise, with the raw ID in Technical_Details.
5. THE Editor_Module SHALL show the network summary "957 lanes, 231 intersections, 1624 turn movements, as SUMO reads the network" only in Technical_Details. The default network summary SHALL read "{n} intersections and {m} road segments in this area".
6. THE Editor_Module SHALL use "road segment" and "intersection" in UI copy and SHALL use `edge` and `junction` only in code, types and logs (`glossary.md`).
7. THE Editor_Module SHALL provide every new string in both `en-US` and `es-MX`, and the catalog test SHALL fail when a key exists in one locale only.
8. THE Editor_Module SHALL keep the approved truthfulness labels `SYNTHETIC DEMAND`, `SIMULATED`, `LIVE` and `REPLAY` unchanged.
9. FOR ALL Plain_Term table entries, the `en-US` and `es-MX` Plain_Term SHALL differ from the Technical_Term in the same locale (catalog test), so that no entry silently falls back to the SUMO word.

### Requirement 3: One task per panel, no stacked dialogs (REQ-SCENARIO-SETUP-UX-03, P0)

**User Story:** As a planner, I want each task in its own place, so that I am not asked to read several panels and dialogs at once.

#### Acceptance Criteria

1. THE Editor_Module SHALL never show more than one modal dialog at a time, and SHALL show no modal dialog that opens another modal dialog.
2. THE Editor_Module SHALL use a modal dialog only for a confirmed, consequence-bearing action: save conflict, demand switch, discard unsaved changes, and "Build traffic" when it replaces the scenario's traffic setup.
3. THE Editor_Module SHALL show the editing of places, entrances and exits, trips and build progress as inline content of the Setup_Panel, and SHALL NOT use a modal dialog for them.
4. THE Editor_Module SHALL group the right-hand column into three named regions: "Setup" (the Setup_Panel, Area mode), "Edit" (Inspector and the direction, signal and transit controls, Edit mode), and "Details" (road segment list, network summary, issues), and SHALL show the Details region collapsed by default in Area mode.
5. WHEN the user selects a map tool, THE Editor_Module SHALL show only the controls of that tool in the Edit region, and SHALL show a one-line instruction of what to click on the map.
6. THE Editor_Module SHALL keep the "Road segments and intersections" search list available in the Details region, with no change to its behavior.
7. THE Editor_Module SHALL keep each region's open or closed state while the user switches steps, and SHALL restore focus to the control that opened a modal dialog when it closes.
8. THE Editor_Module SHALL keep every capability available to a role that holds its permission, verified by the exhaustive Control_Permission_Map test of `2d-editor` Requirement 15 criterion 18, extended to the new controls.

### Requirement 4: Step 2, Places (REQ-SCENARIO-SETUP-UX-04, P0)

**User Story:** As an Admin, I want to describe where trips come from and go to as named places on the map, so that I understand "zones" without learning the term.

#### Acceptance Criteria

1. THE Setup_Panel SHALL show Step 2 with the Plain_Term title "Places" and the lead sentence "Places are the areas where trips start and end. One covers your study area. Others stand for the neighborhoods and border crossings around it."
2. THE Setup_Panel SHALL show each Zone as one card with its name, a badge "Inside study area" or "Outside, nearby", a Status_Summary such as "2 entrances, 1 exit", and a warning chip when the Zone cannot start or end trips.
3. THE Setup_Panel SHALL show the Zone_Set ID, source and sink counts and the TAZ term only in the Technical_Details of the card or the step.
4. WHEN the user selects a Zone card, THE Map_Focus SHALL select, zoom to and highlight that Zone and its entrance and exit road segments, and SHALL dim the other Zones.
5. WHERE the user holds `zones.manage`, THE Setup_Panel SHALL show "Add place", rename, change kind, delete, edit shape and save as actions of the card or of the step, with the same behavior and validation as `2d-editor` Requirement 20.
6. WHERE the user does not hold `zones.manage`, THE Setup_Panel SHALL show the same cards read-only with no editing control, as `2d-editor` Requirement 19 requires.
7. WHEN a server validation error names a Zone, THE Setup_Panel SHALL show the error on that Zone's card with the Zone name and the Plain_Term sentence, and SHALL scroll the card into view.
8. WHEN the Zone_Set has no Zone, THE Setup_Panel SHALL show an empty state with the Next_Action "Add your first place", and, for a user without `zones.manage`, the sentence "An admin has not added places yet."
9. THE Setup_Panel SHALL mark Step 2 `done` when the active Zone_Set is `READY` and has at least one Internal_Zone.

### Requirement 5: Step 3, Entrances and exits (REQ-SCENARIO-SETUP-UX-05, P0)

**User Story:** As an Admin or Scenario Admin, I want to say where traffic enters and leaves the study area for each outside place, so that I do not have to read "source" and "sink" and "gateway".

#### Acceptance Criteria

1. THE Setup_Panel SHALL show Step 3 with the Plain_Term title "Entrances and exits" and one group per Surrounding_Zone.
2. THE Setup_Panel SHALL name each Gateway_Edge by street name and show for it a three-way choice "Cars enter here", "Cars leave here" or "Both", with the same effect as the SOURCE, SINK and both Traffic_Input flags of `2d-editor` Requirement 21.
3. THE Setup_Panel SHALL show "Source" and "Sink" only in Technical_Details.
4. WHEN a Surrounding_Zone has no entrance, THE Setup_Panel SHALL show "No cars can come from {zoneName} yet. Mark at least one entrance." and, when it has no exit, "No cars can go to {zoneName} yet. Mark at least one exit."
5. THE Setup_Panel SHALL show a count per group, "{enters} entrances, {leaves} exits", and a group-level warning when a group has none of one kind.
6. WHEN the user selects a Gateway_Edge row, THE Map_Focus SHALL highlight that road segment and pan to it. WHEN the user selects a Gateway_Edge on the map, THE Setup_Panel SHALL scroll to its row and focus it.
7. WHERE the user holds `demand.edit`, THE Setup_Panel SHALL enable the three-way choice. WHERE the user does not, THE Setup_Panel SHALL show the choice as text.
8. THE Setup_Panel SHALL mark Step 3 `done` when every Surrounding_Zone has at least one road segment marked as entrance or exit, and `ready` otherwise. WHEN a Surrounding_Zone has a non-zero OD volume in a direction for which it has no marked road segment, THE Setup_Panel SHALL show a To do item naming the place and the missing direction (R10.1), and Build traffic SHALL stay `blocked` until it is fixed.

### Requirement 6: Step 4, Trips, with starter values and a simple view (REQ-SCENARIO-SETUP-UX-06, P0)

**User Story:** As a planner, I want to enter how many vehicles travel between places without building a table row by row, so that I can reach a first runnable setup quickly, and I want to tune details later.

#### Acceptance Criteria

1. THE Setup_Panel SHALL show Step 4 with the Plain_Term title "Trips" and the lead sentence "Enter how many vehicles per hour travel from one place to another. These numbers are your assumptions. They are not measured traffic."
2. THE Setup_Panel SHALL offer a "Simple" view and an "Advanced" view of the same OD_Matrix, switchable at any time without data loss.
3. THE Simple view SHALL show one place at a time ("Trips from {zoneName}"), with one row per destination place and one number field "Vehicles per hour" for passenger cars, plus a toggle "Add other vehicle types".
4. THE Advanced view SHALL be the full OD table of `2d-editor` Requirement 22, with every Vehicle_Class column, per-row Time_Slice shares and the sort and filter controls, and no capability removed.
5. WHERE the user has an empty OD_Matrix, THE Setup_Panel SHALL offer "Start from typical weekday morning" and "Start empty". "Start from typical weekday morning" SHALL fill editable Starter_Values and SHALL label them "Example assumptions, synthetic. Change them to fit your case."
6. THE Starter_Values SHALL be deterministic for a given Zone_Set, SHALL touch only OD_Cells the user has not edited, and SHALL contain no value presented as measured.
7. THE Setup_Panel SHALL keep the Time_Profile (window, slice length, slice shares), the random seed and the vehicle-type assumptions inside a collapsed "Time of day and advanced options" section with the Plain_Terms "Start time", "End time", "Time step" and "Share of trips in each step", and with a default that matches `DEFAULT_TIME_PROFILE`.
8. THE Setup_Panel SHALL show a running total "About {n} trips over {h} hours" next to the cap, and "{n} of {cap} allowed" when the total is above 80 percent of `maxDemandTrips`.
9. THE Setup_Panel SHALL show validation errors on the exact row or field they belong to, in the Plain_Term wording, before the user can press the Next_Action, using the same `validateDemandDraft` rules as before.
10. WHEN the user selects a row or place in Step 4, THE Map_Focus SHALL show the desire line for that pair, as `2d-editor` Requirement 23 defines, and SHALL dim the other desire lines.
11. THE Setup_Panel SHALL mark Step 4 `done` when the draft has at least one OD_Cell with a volume above zero and no validation error.
12. THE Editor_Module SHALL NOT allow Bus OD_Cells (`bus` is not a Vehicle_Class of OD demand) and SHALL show "Buses come from transit routes you edit on the map." in the Simple view.

### Requirement 7: Step 5, Build traffic (REQ-SCENARIO-SETUP-UX-07, P0)

**User Story:** As a planner, I want one clear action that turns my places and trips into traffic the simulator can use, with progress and a readable result.

#### Acceptance Criteria

1. THE Setup_Panel SHALL show Step 5 with the Plain_Term title "Build traffic" and the Next_Action "Build traffic".
2. THE Setup_Panel SHALL show before the build a one-screen review: places count, entrances and exits count, total trips, time window, and the sentence "Traffic is synthetic. It comes from your assumptions."
3. WHILE a demand build is in flight, THE Setup_Panel SHALL show progress text from the build status, SHALL disable editing of Steps 2 to 4, and SHALL offer no second build.
4. WHEN a build succeeds, THE Setup_Panel SHALL show "Traffic ready", the routed and unroutable trip counts in plain words ("{routed} trips can be driven, {unroutable} have no possible route"), and the `demandRevisionId` in Technical_Details only.
5. WHEN a build fails, THE Setup_Panel SHALL show the Error_Presenter copy with the `correlationId`, name the Setup_Step the user should fix (for `DEMAND_UNROUTABLE_THRESHOLD`: "Check entrances, exits and truck volumes in Steps 3 and 4"), and offer a button that opens that step.
6. THE Setup_Panel SHALL never describe a failed or partial build as a success (`product.md` truthfulness rule 7).
7. THE Setup_Panel SHALL leave the Working_Patch_Set unchanged by any Setup_Flow action, as `2d-editor` Requirement 22 requires for a demand build.
8. WHERE the user holds `demand.edit`, THE Setup_Panel SHALL enable "Build traffic". WHERE the user does not, THE Setup_Panel SHALL show the latest build result read-only.

### Requirement 8: Step 6, Create scenario (REQ-SCENARIO-SETUP-UX-08, P0)

**User Story:** As a planner, I want the last step to name what the scenario will use, so that I know which traffic setup a baseline will run on.

#### Acceptance Criteria

1. THE Setup_Panel SHALL show Step 6 with the Plain_Term title "Create scenario", a name field, the traffic setup summary (name, build date, trip total, synthetic label) and the Next_Action "Create scenario".
2. THE Setup_Panel SHALL keep the `createControlState` order of `2d-editor` Requirement 25 (`noDemand`, `inFlight`, `nameRequired`, `demandRequired`, `enabled`) and SHALL show each disabled reason as a sentence next to the button.
3. WHEN more than one `READY` demand revision exists for the network revision, THE Setup_Panel SHALL let the user choose one by a plain label (build date, trip total, note) and SHALL show the ID in Technical_Details.
4. WHEN a scenario is created, THE Editor_Module SHALL open it in Edit mode on `v000001`, as before.
5. WHEN the user in Edit mode opens "Traffic setup" and changes the demand revision, THE Editor_Module SHALL use the confirmed "Change traffic setup" dialog of `2d-editor` Requirement 24 with its comparability warning, in plain words ("Runs from this scenario will not be comparable with earlier runs").

### Requirement 9: Decluttered map with a label budget (REQ-SCENARIO-SETUP-UX-09, P0)

**User Story:** As a planner, I want the map to show only what matters for my current step, so that I can read it.

#### Acceptance Criteria

1. THE overlay SHALL draw at most one text label per Zone (the Zone name) and SHALL draw no per-Gateway_Edge text label by default.
2. WHEN a Zone has several Gateway_Edges, THE overlay SHALL show one badge "{n} entrances, {m} exits" at the Zone's anchor, and SHALL show per-Gateway_Edge markers as icons without text.
3. THE overlay SHALL show the street name, the entrance or exit state and the Zone name of a Gateway_Edge in a popover on hover, focus or selection, and in the Setup_Panel row.
4. THE overlay SHALL enforce a Label_Budget of 12 simultaneous zone or gateway labels, SHALL rank labels by selection, then Zone kind, then size, and SHALL drop labels that collide with a higher-ranked label instead of drawing them over each other.
5. THE overlay SHALL apply a Map_Focus per Setup_Step: Step 1 shows the study area box and the network; Step 2 shows Zones; Step 3 shows Gateway_Edges and Surrounding_Zones; Step 4 shows desire lines; Steps 5 and 6 show the network and a summary. Layers outside the current Map_Focus SHALL be dimmed to at most 30 percent opacity, not removed.
6. THE overlay SHALL provide a "Layers" menu that turns each layer on or off, and SHALL keep the user's choice over the Map_Focus default for the session.
7. THE overlay SHALL replace the always-visible bottom-left legend and the bottom-right "Synthetic demand" explanation with one collapsible "Map key" control, open on first visit and closed afterward, and SHALL keep the persistent `SYNTHETIC DEMAND` label in the Label_Bar.
8. THE Map key SHALL explain, in plain words, solid and dashed outlines, hatching, line width, arrowheads and dashed through-traffic lines, and SHALL NOT rely on color alone.
9. THE overlay SHALL keep the always-visible `SYNTHETIC DEMAND` truthfulness text wherever desire lines show, as a short line "Synthetic demand: assumed volumes, not observed." that the Map key does not hide.
10. THE overlay SHALL show the arrows and "enters/leaves" markers of Gateway_Edges as shapes with a text alternative in the Setup_Panel row, and SHALL draw no marker text of its own below zoom level 15.
11. THE Editor_Module SHALL record the measured label count and the frame time of the overlay on the Zona Río fixture in `PERFORMANCE.md`, without a pass or fail threshold.

### Requirement 10: Readiness and next-step help (REQ-SCENARIO-SETUP-UX-10, P1)

**User Story:** As a planner, I want to know why I cannot continue, and what to fix, in one place.

#### Acceptance Criteria

1. THE Setup_Panel SHALL show a "To do" list at the top with up to three items, each a sentence that names the fix and a button that opens the step and focuses the field.
2. THE Setup_Panel SHALL compute the "To do" list by one pure function over the same session state as the Setup_Step statuses, in the fixed order Area, Places, Entrances and exits, Trips, Build, Create.
3. WHEN there is no To do item, THE Setup_Panel SHALL show "Ready to create a scenario" or, in Edit mode, "Traffic setup is ready".
4. THE Setup_Panel SHALL provide a "What is this?" help disclosure per step, with at most 60 words, and a link to the Technical_Details.
5. THE Editor_Module SHALL announce Setup_Step status changes and added To do items through one polite live region.

### Requirement 11: Accessibility, i18n and permissions are preserved (REQ-SCENARIO-SETUP-UX-11, P0)

**User Story:** As a keyboard or screen-reader user, I want the new flow to work without a mouse, in my language and role.

#### Acceptance Criteria

1. THE Setup_Panel SHALL be reachable and operable by keyboard for every action, including selecting a step, a card or a row, marking an entrance or exit, entering a volume, building and creating.
2. THE Editor_Module SHALL move focus to the Setup_Step heading when the user switches step, and SHALL return focus to the originating control when an inline editor closes.
3. THE axe accessibility test of `2d-editor` SHALL run on each Setup_Step in each locale and report zero serious or critical violations.
4. THE Editor_Module SHALL not use color alone for any status, direction or warning.
5. THE Editor_Module SHALL show only controls that the Permission_Matrix grants, as `2d-editor` Requirement 15 requires, and SHALL show the read-only variant of each step to a role that holds no edit permission.
6. THE Editor_Module SHALL log through the shared Client_Logger only `projectId`, `scenarioId`, step name, status counts, issue codes and durations, with no zone names, street names, volumes or presigned URLs.
7. FOR ALL combinations of session state generated by `fast-check`, `deriveSetupProgress` SHALL return one status per Setup_Step, SHALL return `blocked` for any step whose predecessor is not `done`, and SHALL return at most one current step (property test).

### Requirement 12: Measured usability evidence (REQ-SCENARIO-SETUP-UX-12, P1)

**User Story:** As a product owner, I want evidence that the new flow is easier, not an assumption.

#### Acceptance Criteria

1. THE Editor_Module test suite SHALL include a scripted task test that takes a blank study area to a created scenario and records the number of steps, clicks and keystrokes, with the old flow count from the `2d-editor` fixture as a reference, reported without failing the build.
2. THE spec's PR SHALL record the measured number of panels visible at once and the number of label overlaps on the Zona Río fixture before and after, as measured values.
3. THE spec's PR SHALL include a short moderated walkthrough note with at least three people who did not build the feature, recording task completion and the terms that still confused them. IF no walkthrough ran, THEN the PR SHALL say so instead of reporting a result.
4. THE spec SHALL NOT claim a usability improvement that the recorded numbers do not show.

### Requirement 13: Step 1, Study area rectangle selection (REQ-SCENARIO-SETUP-UX-13, P0)

**User Story:** As an Admin or Scenario Admin who prepares a study area, I want to draw a rectangle on the map with a normal drawing cursor, or take the whole Zona Río area with one click, so that I do not have to drag a box with a hand cursor or type coordinates.

The behavior and limits of `2d-editor` Requirement 18 do not change: the box stays inside the fixed Zona Río rectangle, is capped at 4 km² (D-01, D-14), is axis-aligned, is sent through the same request, and keeps keyboard nudge and resize. This requirement changes how the user draws, sees and chooses the box.

#### Acceptance Criteria

1. WHEN the Area step is open and no box exists, THE Editor_Module SHALL activate a "Draw area" tool by default, show the crosshair cursor over the map, and show the instruction "Click and drag on the map to draw your study area."
2. WHILE the user drags with the Draw area tool, THE overlay SHALL draw the rectangle from the pressed corner to the pointer, live, with a visible outline and a translucent fill, and SHALL show the size in km² next to the pointer or at the box's corner.
3. THE Editor_Module SHALL NOT use the open-hand or grabbing cursor for drawing a new box. The cursor SHALL be `crosshair` while the Draw area tool is active and outside an existing box.
4. WHEN a box exists, THE overlay SHALL show eight handles (four corners, four edge midpoints) and SHALL use the matching resize cursor on each handle (`nwse-resize`, `nesw-resize`, `ns-resize`, `ew-resize`), the `move` cursor inside the box, and the crosshair outside it.
5. WHEN the user drags a handle, THE overlay SHALL resize the box, and WHEN the user drags inside the box, THE overlay SHALL move it, in both cases keeping the box axis-aligned and keeping its size and position valid for the rules below.
6. WHEN the user presses the pointer outside the box with the Draw area tool, THE Editor_Module SHALL start a new rectangle and replace the old one, and SHALL keep the old values available through Undo of the Area step for the session.
7. THE Editor_Module SHALL provide a "Use the whole Zona Río area" button in the Area step, and WHERE the user does not yet have a box it SHALL be shown next to the Draw area instruction as an equal choice.
8. WHEN the user presses "Use the whole Zona Río area", THE Editor_Module SHALL set the box to the full fixed Zona Río rectangle if its area is at most 4 km², and SHALL show "Using the whole Zona Río area, {size} km²."
9. IF the full fixed Zona Río rectangle is larger than 4 km², THEN THE Editor_Module SHALL set the box to the largest axis-aligned box of at most 4 km² centered on the Zona Río rectangle and SHALL show "The whole area is larger than 4 km². We selected the largest box that fits. Move or resize it if you want another part."
10. WHILE a pointer drag would leave the Zona Río rectangle, THE overlay SHALL clamp the box to the rectangle edge, and WHILE a drag would exceed 4 km², THE overlay SHALL stop growing the box at the cap, and in both cases SHALL show the reason in text next to the size.
11. THE Area step SHALL show the size as "{size} km² of 4 km² allowed" with a bar, SHALL show validity as text ("Valid", or the reason it is not), and SHALL disable "Prepare area" with the reason shown beside it.
12. THE Area step SHALL show the study area name field first, then the Draw area and "Use the whole area" choices, then the size and validity. THE Area step SHALL move the four corner fields (west, south, east, north) into a collapsed "Type exact corners" section that shows the same values and accepts the same input as before.
13. WHEN the user edits a corner field, THE overlay SHALL update the box at once, and WHEN the user changes the box on the map, THE corner fields SHALL update at once. Both SHALL show the same six-decimal values.
14. THE Zona Río rectangle SHALL be drawn with a labeled thin outline "Available area (Zona Río)", and THE map SHALL dim the part outside it, so that the user sees where drawing is allowed without reading the instructions.
15. WHERE the pointer is a touch pointer, THE Draw area tool SHALL draw from the touch point and the handles SHALL have a hit area of at least 24 by 24 CSS pixels. Mobile layouts remain out of scope.
16. THE Area step SHALL be fully operable by keyboard: focus the box, arrows move it by the existing nudge step, Shift plus arrows move it by the large step, Alt plus arrows resize its east and north edges, `Enter` prepares, `Escape` cancels a drag in progress and restores the previous box. Ctrl or Cmd plus arrows also give the large step. This mapping replaces the Shift-resize mapping of `2d-editor` Requirement 18 criterion 7, which is amended in task 1.2. Nudge and resize step sizes are unchanged.
17. THE Editor_Module SHALL announce through the polite live region the box size and validity after each change, at most once per 500 ms.
18. WHERE the user does not hold `studyArea.prepare`, THE Area step SHALL show the existing box read-only, with no Draw area tool, no handles and no "Use the whole area" button, and SHALL NOT show the crosshair cursor.
19. THE Editor_Module SHALL send the same request body for a drawn box, a box set by "Use the whole Zona Río area" and a typed box, and SHALL add no field to it.
20. FOR ALL pointer drag sequences generated by `fast-check` over the Zona Río rectangle, THE box produced by the interaction SHALL lie inside the Zona Río rectangle, SHALL have an area of at most 4 km², SHALL be axis-aligned with the west edge west of the east edge and the south edge south of the north edge, and SHALL equal the box after the same sequence is replayed (property test over the pure box-interaction reducer).
21. THE Editor_Module SHALL record the measured time from the last pointer move to the redrawn box on the Zona Río fixture in `PERFORMANCE.md`, without a pass or fail threshold.
