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
- **The in-app "Leave without saving?" prompt needs a data router (G-08).** It works and is tested
  under `createMemoryRouter` (`session/unsaved-guard.test.tsx`). The shell still mounts
  `BrowserRouter`, so in the app it renders nothing and only `beforeunload` protects the user until
  web-shell-agent switches to `createBrowserRouter`; `contract-prerequisites.test.ts` turns red then.
- **Requirement 18 to 25 copy lives in `i18n/`** (en-US and es-MX from the requirement tables, plus
  a few labels the tables do not name). The shell catalog belongs to web-shell-agent; these files
  are the G-05 request and move into `src/shared/i18n` in that PR. `catalog-keys.test.ts` checks
  every table row in both locales. The es-MX values still need the fluent-speaker review (A-13).
- **"Link gateway road segment" lists every road segment**, not only those within the gateway
  tolerance: `gatewayCandidateEdges` is not exported by `@simtj/geospatial` yet (G-04). The
  Zone_Set_Service still rejects a gateway off the box ring (`GATEWAY_EDGE_NOT_ON_BOUNDARY`).
- **Zone vertices are moved through the Vertex_List_Editor**, not by dragging on the map.
- **The G3 flow test adds two test-only stops** to the Zona Río reference graph, which has no
  transit stops; nothing is written to `fixtures/`.
- **The map column has an explicit height** (`70vh`, min 480 px); with only `min-height` the
  Map_Provider's `height: 100%` resolved to 0 and the map never loaded.
