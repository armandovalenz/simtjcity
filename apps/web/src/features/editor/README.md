# apps/web/src/features/editor

- **Owner:** `map-editor-agent` (development agent), spec `2d-editor`.
- **Holds:** 2D network editing in MapLibre: road segment direction, signal phase timing, bus
  routes, stops and headway; save as an immutable scenario version.

Imports only `src/shared`, `@simtj/contracts`, `@simtj/geospatial` and `@simtj/scenario-engine`.
Never imports a sibling feature, `src/app` or `maplibre-gl`.

## Layout (tasks 8 to 12)

| Path           | What                                                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `index.tsx`    | default export `EditorEntry({ projectId })`, found by the shell registry glob                                                                    |
| `endpoints.ts` | `defineEndpoint` table (GET/POST only); `PENDING_ENDPOINTS` lists rows blocked on G-03                                                           |
| `session/`     | pure reducer, effects, Effect_Runner, store, Control_Permission_Map, Run_Gate, Camera_Store, poll, closed log type, route params, unsaved guard  |
| `map/`         | `MapPort`, source builders, layer plans, images, feature-state diff, overlay controller, `NetworkOverlay`, click handling, `testing/fake-map.ts` |
| `panels/`      | FeatureList, Inspector, Direction/Signal/TransitRoute editors, IssueList, Toolbar, ConflictDialog, notices                                       |
| `testing/`     | fixtures and the render harness (scripted Api_Client and artifact fetch: labeled fakes)                                                          |

## Deviations recorded here

- **Overlay icons are drawn in their final color, not as SDF masks.** Each glyph has one fixed
  color and no layer recolors it, so SDF gives nothing; shape carries the meaning (7.4).
- **Phase and headway inputs commit on Enter or blur**, so one typed value is one undo step.
- **The in-app "Leave without saving?" prompt needs a data router (G-08).** The shell mounts
  `BrowserRouter`, so `UnsavedGuard` renders nothing and only `beforeunload` protects the user.
  `contract-prerequisites.test.ts` turns red when the shell switches to `createBrowserRouter`.
- **The map column has an explicit height** (`70vh`, min 480 px); with only `min-height` the
  Map_Provider's `height: 100%` resolved to 0 and the map never loaded.
