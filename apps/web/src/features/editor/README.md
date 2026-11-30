# apps/web/src/features/editor

- **Owner:** `map-editor-agent` (development agent), spec `2d-editor`.
- **Holds:** 2D network editing in MapLibre: road segment direction, signal phase timing, bus
  routes, stops and headway; save as an immutable scenario version.

Imports only `src/shared`, `@simtj/contracts`, `@simtj/geospatial` and `@simtj/scenario-engine`.
Never imports a sibling feature, `src/app` or `maplibre-gl`.

## Layout (tasks 8 to 20)

| Path           | What                                                                                                                                                                                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.tsx`    | default export `EditorEntry({ projectId })`, found by the shell registry glob                                                                                                                                                                            |
| `endpoints.ts` | `defineEndpoint` table (GET/POST only), every row of the design table (G-03 closed in contracts wave 6)                                                                                                                                                  |
| `session/`     | pure reducer, effects, Effect_Runner, store, Control_Permission_Map, Run_Gate, Camera_Store, poll, closed log type, route params, unsaved guard                                                                                                          |
| `map/`         | `MapPort`, source builders, layer plans, images, feature-state diff, overlay controller, `NetworkOverlay`, click handling, `testing/fake-map.ts`                                                                                                         |
| `panels/`      | FeatureList, Inspector, Direction/Signal/TransitRoute editors, IssueList, Toolbar, ConflictDialog, notices                                                                                                                                               |
| `area-mode/`   | Create_Scenario_Dialog logic, Area_Mode banner, the dialog                                                                                                                                                                                               |
| `study-area/`  | Box_Draft, status texts, Study_Area_Selector, BoxHandle, the Box_Validator parity fixture; scenario-setup-ux R13: pure box interaction reducer, cursor and hit test, whole-area box, pointer controller, box session (drag, Undo, tool), speech throttle |
| `zones/`       | Active_Zone_Set, Zone_Draft, field-error rows, Zone_List, Zone_Drawing_Tool, Vertex_List_Editor                                                                                                                                                          |
| `demand/`      | pure `logic/` (draft, validator, totals, desire lines; no React or DOM), OD table, traffic inputs, build, switch, desire table, banner                                                                                                                   |
| `i18n/`        | feature catalog for the Requirement 18 to 25 keys until the G-05 shell catalog PR                                                                                                                                                                        |
| `testing/`     | fixtures and the render harness (scripted Api_Client and artifact fetch: labeled fakes)                                                                                                                                                                  |

## scenario-setup-ux, PR A (study area rectangle, map declutter, plain copy)

- **Box drawing (R13).** `study-area/box-interaction.ts` is a pure reducer (draw, handle resize, move,
  nudge, resize, cancel, typed, whole area, undo) that clamps to the Zona Río rectangle and stops
  growth at the cap (`selector.fixture.boundary` and `.maxKm2`, never a constant). `box-map-controller.ts`
  turns map pointer events into those events and sets the canvas cursor (`crosshair`, `move`,
  resize cursors, never grab). `box-session.tsx` holds the transient state main's reducer does not
  (drag, note, Undo, Draw area or Pan map tool); every box still goes through the `studyAreaBox`
  event, so the request body is unchanged. Panning while drawing: right-button drag, two fingers,
  scroll, or the "Pan map" tool; `dragPan` is off only for the length of a box gesture.
- **Keyboard (R13.16).** Arrows move by the small step, Shift, Ctrl or Cmd use the large step, Alt
  resizes the east and north edges, Enter prepares, Escape cancels a pointer drag. This replaces the
  Shift-resize mapping of 2d-editor 18.7; the 2d-editor requirement and message tables are amended.
- **Declutter (R9).** No per-gateway text on the map: icon-only gateway diamonds and input markers,
  one label per zone ("name" and "{n} entrances, {m} exits") placed by `map/label-budget.ts` (12
  labels, collisions dropped, `map/zone-label-plan.ts`), and a popover (`ZoneLayer`) on hover or on
  focus of a Places list row. One collapsible `MapKey` replaces the two legends; `DesireLineLayer`
  keeps `SYNTHETIC DEMAND` and "Synthetic demand: assumed volumes, not observed." while desire lines
  are drawn. `map/map-focus.ts` is the per-step table (wired in part B, below).
- **Plain copy (R2).** Catalog values changed in both locales (places, "Cars enter here / Cars leave
  here", entrance or exit road, trips between places, traffic setup). Road segments without a name
  read "Unnamed road near {street}" or "Unnamed road segment" (`map/road-name.ts`, `map/edge-name.ts`).
  The network summary is "{n} intersections and {m} road segments in this area"; SUMO lane and turn
  counts sit in a collapsed "Technical details" line. `SYNTHETIC`, `SIMULATED`, `LIVE`, `REPLAY` are
  unchanged.

## scenario-setup-ux, PR B (Setup_Panel in Area_Mode)

Presentation only: no contract, endpoint, service or infrastructure change, and no new session slice. The
steps are thin views over main's zones, demand, default demand and create-scenario state.

- **`setup/`.** `progress/derive-setup-progress.ts` (pure, six steps, `blockedBy`, `current`; Places
  needs Area, Entrances and Trips need Places, Build needs both and is also blocked while a non-zero
  volume uses a direction with no marked road, Create needs Build), `progress/setup-inputs.ts` (adapter from
  `EditorState`), `progress/todo-list.ts` (at most three items, each with a `data-setup-field` target),
  `plain-terms/term-keys.ts`, `starter-values.ts`, `trips/` (Simple view helpers), `entrances/choice.ts`.
- **`SetupPanel` (Area_Mode only).** The "Area preparation" card (default demand, one-click "Create base
  scenario", "Options") stays on top and mounted, so the quick path is first. Below it the To do list and six
  steps, one body open at a time (the step the user opened, else the current one; working inside a body
  pins it). The current step carries `aria-current="step"`. A blocked step shows why and a "Go to {step}"
  button; a done step offers "Continue to {step}". One live region announces a step becoming done or stale,
  never while the zones and the draft are still loading.
- **Steps reuse main's components.** Places mounts `ZoneList` and `ZoneDrawingTool`; Entrances is a
  three-way presentation (Cars enter here, Cars leave here, Both, Not used) that sends the same
  `trafficInputSet` event; Trips Simple view sends `demandCellEdited` or `demandRowAdded`, and its Advanced view
  is `DemandPanel` with `parts` (`OdTableEditor`, `DesireLineTable`); Build mounts `DemandBuildPanel`; Create
  opens the existing `CreateScenarioDialog` with the built traffic setup preselected. Each component exists once:
  in Area_Mode the Advanced section keeps the "Replace default demand" button and the checkbox form of the
  entrances, and the zone and demand components live in their steps. A version keeps the Advanced
  section as it was, and adds only the collapsed `TrafficSetupSummary`.
- **Reducer additions (editor session, not contracts).** `demandRowAdded` takes an optional `cell`,
  `demandStarterApplied` adds starter cells for pairs with no row (an edited row is never touched),
  `demandDraftDirty` makes an unbuilt Demand_Draft count for the `beforeunload` and in-app leave guards, and a
  create-scenario name or selection edit after a failed attempt drops that attempt, so a retry cannot reuse the
  Idempotency-Key with a different body.
- **Starter values** are example assumptions. The "Example assumptions, synthetic" label is derived from the
  draft (a row that still equals its starter value), not stored.
- **Map_Focus** (`map/focus-opacity.ts`, `map/use-focus-opacity.ts`, `setup/focus/setup-focus.tsx`): the open step
  sets the opacity of places, entrances and exits, and trip lines through the existing layer group's paint and
  layout properties (dimmed to at most 30 percent, 0 percent is `visibility: none`, nothing is removed).
  `MapFocusMenu` is the Layers override for the session. Outside Area_Mode every layer is at 100 percent.
- **Not done in part B:** the right-column Setup, Edit and Details regions and moving the network summary
  into Details (3.1, 3.2); a single-modal guard (3.3); the in-panel Area step with drawing controls (4.1, the
  picker keeps them); zone cards and warning chips in Places (4.2); map-to-list selection of entrances (5.1);
  desire line link and an editable time profile in the Simple view (6.3); a Build review and a Create step with
  its own name field (7.1, 7.2); a step-name log (9.2); the people walkthrough (10.3). Details are in
  `.kiro/specs/scenario-setup-ux/tasks.md`.

## Side column lists: summary card inline, long lists in a dialog

The side column never lays out a list of more than three items or an editable table. Each such list is
a summary card (title, one status line, at most three short items, one primary button "Edit ..." or
"View ..." for read-only roles and locked states) and the list itself is in a modal dialog.

- **`shared-ui/EditorDialog.tsx`**: the one dialog shell (native `<dialog>` + `showModal()`, title as the
  accessible name, sticky header with an optional note such as SYNTHETIC DEMAND, scrolling body, sticky
  footer with Done, Escape and Done close, `wrapTab` focus trap, `min(1100px, 95vw)` by at most `90vh`).
  `useModalOpen()` is the one-modal-at-a-time guard (the create dialog and a save conflict keep priority);
  `useDialogHost()` adds open state, focus return to the opener, and the Back chip reopen.
- **`shared-ui/MapLink.tsx`**: every road, place, stop, intersection or trip pair name is a link-styled button
  named "Show {name} on the map". It uses the existing events (`select` + `showOnMap`, `zoneHighlighted`,
  `desireLineHighlighted`). Inside a dialog it also closes the dialog and `shared-ui/BackChip.tsx` (over the
  map, polite status, focused, Escape dismisses) reopens it on the same row (`dialog-bridge.ts`).
- **`demand/logic/od-open-target.ts`**: `dialogTargetFor` maps To do and "Go to" tokens to a dialog and a row:
  `field:tripVolume`/`tripErrors` open trips, `field:entrance:{id}`/`exit:{id}` open entrances and exits,
  `field:place:{id}` opens places.

| Card (side column)                     | Dialog                                            | Where                                                            |
| -------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------- |
| Entrances and exits (step 3, Advanced) | table by place, radio group per road, filter      | `setup/entrances/EntrancesCard`, `EntrancesDialog`, `summary.ts` |
| Places (step 2, Advanced)              | table, rename, type, delete, roads, corners, Save | `zones/ZoneList`, `PlacesDialog`, `place-summary.ts`             |
| Trips between places                   | the trips table                                   | `demand/OdTableEditor`, `OdTripsDialog`                          |
| Trips Simple view (more than 3 places) | the per-place list                                | `setup/steps/TripsStep`                                          |
| Desire lines                           | sortable table of every pair                      | `demand/DesireLineTable`                                         |
| Issues (more than 3)                   | all issues                                        | `panels/IssueList`                                               |
| Transit stops (more than 3)            | ordered stops with reorder and remove             | `panels/TransitRouteEditor`                                      |
| Signal phases (more than 3)            | phase sliders and the cycle total                 | `panels/SignalControls`                                          |
| Lanes (more than 3)                    | read-only lane list                               | `panels/Inspector`                                               |

The Feature list (search) stays inline: it is navigation. The "Draw zone" button, the unsaved note and
"Save places" stay inline in `zones/ZoneDrawingTool`; drawing happens on the map.

## Deviations recorded here

- **Overlay icons are drawn in their final color, not as SDF masks.** Each glyph has one fixed
  color and no layer recolors it, so SDF gives nothing; shape carries the meaning (7.4).
- **Phase and headway inputs commit on Enter or blur**, so one typed value is one undo step.
- **The in-app "Leave without saving?" prompt needs a data router (G-08, closed).** The shell now
  mounts `createBrowserRouter`; `contract-prerequisites.test.ts` asserts it. The prompt itself is
  tested under `createMemoryRouter` (`session/unsaved-guard.test.tsx`), the same `useBlocker`
  contract. A test through `src/app` is not possible: features must not import `src/app` (lint 4.3).
  Under a plain `MemoryRouter` (the `renderEditor` harness) the guard renders nothing by design.
- **Wording:** the feature-local i18n says "study area edge" for the gateway boundary error
  (`editor.zones.error.GATEWAY_EDGE_NOT_ON_BOUNDARY`), following Requirement 20's table. In code
  `edge` means a network edge, so this is the box side, not a SUMO edge. Revisit in the G-05 catalog PR.
- **The gateway popover has no inline producer now.** The rows that focused a gateway road
  (`map/gateway-focus.ts`) moved into modal dialogs, which cover the map. The popover component and its
  store are unchanged and tested by driving the store; nothing in the dialogs calls it.
- **Entrances dialog columns.** The place is a group header row (with its counts and warning), not a
  repeated column, and there is no "toward or away" column: the network data the editor holds does not say
  which way a road runs relative to the study area, so none is shown rather than guessed.
- **Trips Simple view (more than 3 places)** opens its own dialog ("Trips from {place}") instead of a
  "Simple" tab inside the trips table dialog, so the trips dialog and the setup step stay independent.
- **The map column has an explicit height** (`70vh`, min 480 px); with only `min-height` the
  Map_Provider's `height: 100%` resolved to 0 and the map never loaded.

## Add and remove a traffic signal (Requirement 31, task 27.2)

- **Signals tool:** a click on an intersection without a signal records `ADD_TRAFFIC_SIGNAL`; a click
  on one with a signal selects it, and the Inspector offers "Remove traffic signal"
  (`panels/SignalToggle.tsx`). Both are ordinary edits, so undo, redo and the shortcuts apply.
  Keyboard path: feature list, Inspector button, live-region announcement.
- **Cursor:** `map/tool-cursor.ts` (`cursorFor`, pure). Signals: `copy` over an intersection that
  can take a signal, `pointer` over one with a signal, `not-allowed` where the add cannot apply or
  the signal is joined. Directions: `not-allowed` outside the study area. Routes and Stops: `copy`
  where a stop would be added, else `not-allowed`.
- **Joined signals:** `map/signal-sharing.ts` mirrors the runner's `_is_joined` rule on the `tlsId`
  of the `NetworkGeometry` junctions. A revision without that artifact cannot be checked; the
  Inspector says so and does not guess.
- **Map:** `ed-junctions` follows the Effective_Network signals; `ed-signal-changes` draws a ring and
  a "+" or "−" for an added or removed signal, in the proposal color for a Proposal_Preview.
