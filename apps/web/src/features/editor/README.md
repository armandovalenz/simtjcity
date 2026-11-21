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

## scenario-setup-ux (presentation layer, `setup/`, `study-area/`, `map/BoxLayer.tsx`)

Spec: `.kiro/specs/scenario-setup-ux`. Presentation only: no contract, endpoint or service changed.

Built and tested:

- `setup/progress/` pure step status, To do list, and the session-to-inputs adapter.
- `study-area/` box interaction reducer, cursor, hit test, whole-area, layers, pointer controller and
  the selector slice (`study-area-state.ts`, wired into `session/reduce.ts` and the effect runner).
  This is 2d-editor Requirement 18 (task 16) built early, because it did not exist.
- `setup/SetupPanel.tsx` shell, `modal-guard.ts` (one modal at a time), `DetailsRegion.tsx`,
  `MapKey.tsx` and the Layers menu, `label-budget`, `map-focus`, `starter-values`, entrance choice,
  Simple trips view helpers, `createControlState`, error-to-step map.
- Step views for Places, Entrances, Trips, Build and Create over an injected `SetupModel`.

Stubbed, because 2d-editor tasks 15 to 18 and contract G-03 are not done:

- `setup/model/setup-model.ts` `useSetupModel()` returns `UNAVAILABLE_MODEL` and no actions. Steps 2
  to 6 therefore show a labeled "not loaded in this build yet" notice and disabled controls with a
  reason. Their behavior is proven by component tests over a fixture model, not over session data.
- No `zones` or `demand` session slice, no zone drawing tool, no demand draft persistence, no demand
  build effect and poll, no `scenarios.create` call (its response contract is not registered).
- Advanced trips view is a basic table of cells (edit volume, remove). Time profile is read-only.
- No per-gateway text label layer exists on this branch, so there was none to replace: icons, zone
  badges and popovers (R9.2, R9.3, R9.10) are not built. Map_Focus is a table plus a Layers menu; no
  layer is dimmed yet, because the layers it names (zones, gateways, desire lines) do not exist.
- Plain_Term catalog keys were added directly to the shared i18n files (shared-file change).
