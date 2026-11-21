# apps/web/src/features/editor

- **Owner:** `map-editor-agent` (development agent), spec `2d-editor`.
- **Holds:** 2D network editing in MapLibre: road segment direction, signal phase timing, bus
  routes, stops and headway; save as an immutable scenario version.

Imports only `src/shared`, `@simtj/contracts`, `@simtj/geospatial` and `@simtj/scenario-engine`.
Never imports a sibling feature, `src/app` or `maplibre-gl`.

## Layout (tasks 8 to 20)

| Path           | What                                                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `index.tsx`    | default export `EditorEntry({ projectId })`, found by the shell registry glob                                                                    |
| `endpoints.ts` | `defineEndpoint` table (GET/POST only), every row of the design table (G-03 closed in contracts wave 6)                                          |
| `session/`     | pure reducer, effects, Effect_Runner, store, Control_Permission_Map, Run_Gate, Camera_Store, poll, closed log type, route params, unsaved guard  |
| `map/`         | `MapPort`, source builders, layer plans, images, feature-state diff, overlay controller, `NetworkOverlay`, click handling, `testing/fake-map.ts` |
| `panels/`      | FeatureList, Inspector, Direction/Signal/TransitRoute editors, IssueList, Toolbar, ConflictDialog, notices                                       |
| `area-mode/`   | Create_Scenario_Dialog logic, Area_Mode banner, the dialog                                                                                       |
| `study-area/`  | Box_Draft, status texts, Study_Area_Selector, BoxHandle, the Box_Validator parity fixture                                                        |
| `zones/`       | Active_Zone_Set, Zone_Draft, field-error rows, Zone_List, Zone_Drawing_Tool, Vertex_List_Editor                                                  |
| `demand/`      | pure `logic/` (draft, validator, totals, desire lines; no React or DOM), OD table, traffic inputs, build, switch, desire table, banner           |
| `i18n/`        | feature catalog for the Requirement 18 to 25 keys until the G-05 shell catalog PR                                                                |
| `testing/`     | fixtures and the render harness (scripted Api_Client and artifact fetch: labeled fakes)                                                          |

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
