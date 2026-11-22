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
  are drawn. `map/map-focus.ts` is ported and tested but not wired: there is no stepper on main yet.
- **Plain copy (R2).** Catalog values changed in both locales (places, "Cars enter here / Cars leave
  here", entrance or exit road, trips between places, traffic setup). Road segments without a name
  read "Unnamed road near {street}" or "Unnamed road segment" (`map/road-name.ts`, `map/edge-name.ts`).
  The network summary is "{n} intersections and {m} road segments in this area"; SUMO lane and turn
  counts sit in a collapsed "Technical details" line. `SYNTHETIC`, `SIMULATED`, `LIVE`, `REPLAY` are
  unchanged.
- **Not in PR A:** the six-step Setup_Panel, Trips Simple view, starter values, Build and Create steps.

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
- **The map column has an explicit height** (`70vh`, min 480 px); with only `min-height` the
  Map_Provider's `height: 100%` resolved to 0 and the map never loaded.
