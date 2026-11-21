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

## scenario-setup-ux (presentation layer, `setup/`, `study-area/`, `zones/`, `demand/`, `map/Zone*`)

Spec: `.kiro/specs/scenario-setup-ux`. No contract, endpoint, service or infra change; the browser-side session flows of `2d-editor` tasks 16 to 18 are implemented in part here (see `2d-editor` `tasks.md`).
Built and tested:

- `setup/progress/` pure step status, To do list, and the session-to-inputs adapter.
- `study-area/` box interaction reducer, cursor, hit test, whole-area, layers, pointer controller and
  the selector slice (2d-editor Requirement 18, task 16, built early because it did not exist).
- `zones/` and `demand/` (2d-editor tasks 17 and 18, Requirements 19 to 22): `zones/zone-draft.ts`,
  `zone-errors.ts`, `active-zone-set.ts`, the `zones` slice (`zone-state.ts`: draw, rename, kind,
  corners, delete, link a gateway road, save with `zoneSets.create`); `demand/logic/` (draft, time
  profile, Traffic_Input flags, `validateDemandDraft` over the shared demand-draft fixtures,
  desire lines) and the `demand` slice (`demand-state.ts`: flags, cells, time profile, seed, build
  with `demandBuilds.create`, a 2 s poll of `demandBuilds.get`, then `demandRevisions.get`). Both
  slices are wired into `session/reduce.ts`, `effects.ts` and the effect runner (one pending poll per
  tag).
- `setup/model/` `build-model.ts` (pure session to `SetupModel`) and `use-setup-model.ts` (the hook
  and its actions). Steps 2 to 6 now read real session state.
- Step views: Places (cards, add, draw on the map, rename, kind, delete, link road, corners, save,
  server errors by place name), Entrances (flags, two-way map and list selection), Trips (Simple and
  Advanced over one draft, starter values, editable time of day and seed, row errors in words, total),
  Build (request, progress, plain result, retry, error-to-step button), Create (name, choice).
- Map: `map/zone-sources.ts`, `zone-layers.ts`, `zone-controller.ts`, `ZoneLayer.tsx`. Places as
  outlines (solid inside, dashed and hatched outside), one label per place under the 12-label budget,
  gateway icons with no text, the place being drawn, desire lines (width by volume, dashed for through
  traffic), per-step Map_Focus dimming to 30 percent (places, gateways, desire lines and the road
  network, never removed, Layers menu override), and `setup/MapPopover.tsx` (hover, focus, selection).
- "Continue to {step}" button once a step is done. The panel follows the current step only until the
  user works inside a step; it never jumps away from a control in use.

Still stubbed or limited, and why:

- **Create scenario is disabled** with a visible reason. `scenarios.create` needs
  `CreateScenarioResponse`, which `@simtj/contracts` does not register (G-03). Request to
  contracts-agent. Everything before it works.
- **Zone sets cannot be read back.** `zoneSets.list`, `zoneSets.get`, the zones artifact route and
  `demandRevisions.list` have no registered contract (G-03). A zone set saved in an earlier visit does
  not load, and the Places step says so. The slice holds only what this session saved. The list of
  traffic setups in the Create step holds only the ones built in this session.
- **Routed and unroutable trip counts are not shown.** They live in the demand manifest, which no
  registered read returns. The Build result shows the trips requested and says the routing counts are
  not available yet.
- **Server-derived source and sink roads of inside places are unknown** to the browser, so
  `validateDemandDraft` skips checks 12 and 13 for them; the server still reports them.
- **`maxDemandTrips` is a server limit**, not a contract constant. Starter values use a fixed budget
  of 20,000 trips (`STARTER_TRIP_BUDGET`); the cap hint "{n} of {cap} allowed" is not shown.
- Two-way roads: linking a road also links its twin (the other direction), because the map selects
  the canonical edge only. Each direction is marked separately in "Entrances and exits"; the row name
  says "toward" or "away from the study area".
- `gatewayCandidateEdges` (G-04) is not exported by `@simtj/geospatial`, so there is no candidate list
  for linking roads; the user selects a road on the map or in the road list.
- Plain_Term catalog keys were added directly to the shared i18n files (additive, shared-file change,
  needs web-shell-agent review): about 85 `editor.setup.*` keys in both locales.
- `contract-prerequisites.test.ts` still has two failures that exist on `main` (the `ScenarioPage` and
  `PlanningRequestAccepted` gap tests; both contracts are now registered). Not touched.
