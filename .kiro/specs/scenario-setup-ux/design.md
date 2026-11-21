# Design Document: scenario-setup-ux

## Overview

This design changes how scenario preparation and traffic setup are presented. It removes no capability. The session state, effects, endpoints, contracts, permissions and validation of `2d-editor` stay as they are. New code is a derived view model (`deriveSetupProgress`), a Setup_Panel that shows one step at a time, a plain-term catalog, a Simple trips view over the same OD draft, and a map label budget with per-step Map_Focus.

Owner: `map-editor-agent`. New code lives in `apps/web/src/features/editor/setup/**`. Edits to existing editor files are listed in `tasks.md`. Shared primitives and i18n keys go through `web-shell-agent`.

## What the user sees today (from the current screens)

| Observation | Cause | Fix in this design |
|---|---|---|
| Many overlapping labels "Gateway to Acceso oeste 1" on the map | One text label per Gateway_Edge | Label_Budget, one badge per place, gateway icons only (R9) |
| Right column stacks "Network view", "Road segments and intersections", "Traffic zones", then more | All panels always open | Three regions, Setup first, Details collapsed (R3) |
| "Zone set zones-def-a7a0…", "147 source and 147 sink road segments" | Technical terms and IDs are the primary text | Plain_Terms, IDs in Technical_Details (R2) |
| "Gateway to Acceso norte 2: 32455909, Enters" | Raw edge ID when street has no name | Street-name fallback (R2.4) |
| "957 lanes, 231 intersections, 1624 turn movements, as SUMO reads the network" | SUMO counts shown to everyone | Default summary in plain words (R2.5) |
| Two persistent legends cover the map | Always-on legend and disclosure box | One collapsible Map key, short synthetic line stays (R9.7 to R9.9) |
| Traffic input, OD table, time profile, build and create are separate panels | Built per requirement, not per task | Six-step Setup_Flow (R1) |

## Information architecture

```mermaid
flowchart LR
  A[1 Area] --> B[2 Places] --> C[3 Entrances and exits] --> D[4 Trips] --> E[5 Build traffic] --> F[6 Create scenario]
  D -. Simple / Advanced .-> D
  B -. edit later .-> E
```

Area mode (no scenario yet) opens the Setup_Panel on the first step that is not `done`. Edit mode (a scenario version is open) keeps today's editing panels and shows a collapsed "Traffic setup" summary that reopens the Setup_Panel for changes.

### Layout

Right column, top to bottom:

1. **Setup** (Area mode) or **Edit** (Edit mode). One body visible at a time.
2. **Details**, collapsed in Area mode: road segment search list, network summary, validation issues.

Map keeps the left tool rail. The Map key is one button in the map's top-right control stack, under "Layers".

### Plain_Term table

The `en-US` column is the primary text. The Technical_Term appears only in Technical_Details.

| Concept (code) | en-US Plain_Term | es-MX Plain_Term | Technical_Term |
|---|---|---|---|
| Zone, Zone_Set | Place, Places | Lugar, Lugares | zone, TAZ, zone set |
| Internal_Zone | Place inside the study area | Lugar dentro del área de estudio | internal zone |
| Surrounding_Zone | Place outside, nearby | Lugar fuera, cercano | surrounding zone |
| Gateway_Edge | Entrance or exit road | Camino de entrada o salida | gateway edge |
| Traffic_Input SOURCE | Cars enter here | Los autos entran aquí | source |
| Traffic_Input SINK | Cars leave here | Los autos salen aquí | sink |
| OD_Matrix | Trips between places | Viajes entre lugares | OD matrix |
| OD_Cell.vehiclesPerHour | Vehicles per hour | Vehículos por hora | vehiclesPerHour |
| Vehicle_Class | Vehicle type | Tipo de vehículo | vClass |
| Time_Profile / Time_Slice | Time of day, time step | Hora del día, intervalo | time profile, slice |
| Demand build | Build traffic | Generar tráfico | demand build |
| Demand revision | Traffic setup | Configuración de tráfico | demand revision |
| Unroutable trip | Trip with no possible route | Viaje sin ruta posible | unroutable trip |
| Network revision | Map version of this area | Versión del mapa de esta área | network revision |
| Network counts | Intersections and road segments | Intersecciones y segmentos viales | lanes, junctions, connections |
| Through traffic | Cars passing through | Autos que solo cruzan | through traffic |
| Seed | Random pattern number | Número de patrón aleatorio | seed |

Rules: no entry may equal its Technical_Term in the same locale (catalog test, R2.9). "Synthetic" stays "synthetic" because it is a product promise.

## Components

```
apps/web/src/features/editor/setup/
├── progress/
│   ├── derive-setup-progress.ts     pure: session state -> SetupProgress
│   ├── todo-list.ts                 pure: SetupProgress -> up to 3 TodoItem
│   └── *.test.ts, *.property-NN.test.ts
├── plain-terms/
│   ├── term-keys.ts                 typed MessageKey map for the table above
│   └── road-name.ts                 name fallback: street name, "near X", unnamed
├── SetupPanel.tsx                   step headers + one open body + To do list
├── steps/
│   ├── AreaStep.tsx                 wraps the study area box selector
│   ├── PlacesStep.tsx               Zone cards, empty state, drawing entry
│   ├── EntrancesStep.tsx            groups per outside place, three-way choice
│   ├── TripsStep.tsx                Simple / Advanced switch, starter values
│   ├── TripsSimpleView.tsx          "Trips from {place}" rows
│   ├── BuildStep.tsx                review, progress, result
│   └── CreateScenarioStep.tsx       name, traffic setup summary, create
├── TechnicalDetails.tsx             collapsed disclosure: IDs and SUMO counts
├── starter-values.ts                deterministic starter OD cells
└── focus/
    └── map-focus.ts                 step -> layer visibility + dim levels
```

Existing code that is reused, not rewritten: the zone drawing tool and zone set save effect, the traffic-input flag logic (`setTrafficInputFlags`, `trafficInputState`), `demand-draft.ts`, `time-profile.ts`, `validateDemandDraft`, `createControlState`, the demand build effect and poll, and the demand switch dialog. The step components are new views over those.

### `deriveSetupProgress`

Pure function over the editor session state. It reads no time, randomness or DOM.

```ts
type StepId = 'area' | 'places' | 'entrances' | 'trips' | 'build' | 'create';
type StepStatus = 'todo' | 'ready' | 'done' | 'blocked' | 'stale';

interface StepView {
  id: StepId;
  status: StepStatus;
  summaryKey: MessageKey;          // Status_Summary
  summaryParams: Record<string, string | number>;
  blockedBy?: StepId;              // present only when status === 'blocked'
  reasonKey?: MessageKey;          // plain sentence for blocked, stale, or disabled Next_Action
}

interface SetupProgress {
  steps: readonly StepView[];      // always 6, fixed order
  current: StepId;                 // first step not 'done', else 'create'
}
```

Status rules:

| Step | `done` when | `blocked` when |
|---|---|---|
| area | study area `READY` | never |
| places | active Zone_Set `READY` with at least one Internal_Zone | area not done |
| entrances | every Surrounding_Zone has at least one road segment marked entrance or exit | places not done |
| trips | draft has at least one cell above zero and no validation error | places not done |
| build | latest build for the current zone set and draft fingerprint succeeded | entrances or trips not done, or a volume uses a direction with no marked road segment (shown as a To do item) |
| create | a scenario exists on the study area | build not done |

`stale`: a later step was built from an earlier zone set or OD draft than the current one. The build step compares the build's recorded `zoneSetRevisionId` and the draft it was built from with the current ones, using values already in session state. The earlier build stays available.

Invariants (property test, R11.7): six steps; a step whose predecessor is not `done` is `blocked`; exactly one `current`.

### Map_Focus

`map-focus.ts` is a table, not logic spread over layers:

| Step | Network | Study box | Zones | Gateways | Desire lines |
|---|---|---|---|---|---|
| area | 100% | 100% | 30% | 0% | 0% |
| places | 30% | 100% | 100% | 30% | 0% |
| entrances | 30% | 100% | 30% | 100% | 0% |
| trips | 30% | 100% | 30% | 30% | 100% |
| build, create | 100% | 100% | 30% | 0% | 30% |

Out-of-focus layers are at most 30%, as R9.5 requires.

The user's Layers choices override the table for the session. Dimmed layers are still drawn so the user keeps context.

### Label budget

The overlay builds label candidates from three sources: Zone names, Zone badges and the selected or hovered item. Algorithm, in pure form so it is testable:

1. Candidates: one per Zone (name), one per Surrounding_Zone badge, plus the selection.
2. Rank: selected, then Internal_Zone, then Surrounding_Zone by area descending.
3. Place greedily in rank order until 12 labels are placed. Skip a candidate whose screen rectangle intersects an already placed one.
4. Gateway_Edge markers are icons only. Their text lives in the popover and the Setup_Panel row.

Output is the list of labels to draw, as input to the existing symbol layer, so MapLibre's own collision remains a second guard.

### Simple trips view

Both views edit the same `DemandDraft`. There is no second model.

- **Simple**: pick a place, see one row per other place, one field for passenger cars. "Add other vehicle types" reveals the other Vehicle_Class fields for that row. Each field writes an OD_Cell exactly as the Advanced table would.
- **Advanced**: the existing OD table.
- Switching views never rewrites rows. A row set by Advanced that Simple cannot show (several classes, non-default slice shares) is shown in Simple as read-only text "Edited in Advanced" with a button.

### Starter values

`starter-values.ts` returns OD_Cells for "typical weekday morning" as a pure function of the Zone_Set. Rule set, deterministic and documented in a comment block next to the code:

- Pairs: every Surrounding_Zone to the Internal_Zone and back, plus through traffic between the two Surrounding_Zones with the most gateways.
- Volume: a fixed base per pair, scaled by the pair's gateway count, rounded to an integer, capped so the total stays below 50 percent of `maxDemandTrips`.
- Vehicle type: passenger only. Trucks, taxis and others start at zero.
- Only cells the user has not edited are touched.

The starter volumes are placeholders for the user to change. The UI says so (R6.5). They are never labeled as measured.

### Modal inventory after the change

| Dialog | Kept | Reason |
|---|---|---|
| Save conflict | yes | destructive risk |
| Discard unsaved changes | yes | destructive risk |
| Change traffic setup (demand switch) | yes | comparability consequence |
| Build traffic confirm | only when it replaces an existing traffic setup of a scenario | consequence |
| Zone editor, entrance editor, OD editor, time profile | no, inline | not consequence-bearing |

### Error handling

All errors still go through the Error_Presenter with `correlationId`. This design adds a map from error code to the step that fixes it:

| Code | Step to open |
|---|---|
| `ZONE_HAS_NO_SOURCE`, `ZONE_HAS_NO_SINK`, `TRAFFIC_INPUT_NOT_GATEWAY` | entrances |
| `OD_UNKNOWN_ZONE`, `OD_BUS_NOT_ALLOWED`, `OD_SURROUNDING_SELF_PAIR`, `DEMAND_TRIP_CAP_EXCEEDED` | trips |
| `DEMAND_UNROUTABLE_THRESHOLD`, `DEMAND_EMPTY` | entrances (first), trips |
| `ZONE_SET_NOT_READY`, zone validation codes by zone name | places |
| `NETWORK_NOT_READY` | area |

The panel shows the error on the item it names (card or row) and offers "Go to {step}".

## Step 1: Area selection (draw a rectangle)

The current screen asks the user to drag a box with an open-hand cursor, with four coordinate fields as the main input. The new Area step puts the map interaction first and the numbers second.

### Interaction model

One pure reducer owns the box interaction. The map layer only translates pointer events into reducer events and draws the result.

```ts
type BoxEvent =
  | { type: 'drawStart'; at: LngLat }
  | { type: 'drawMove'; at: LngLat }
  | { type: 'handleStart'; handle: Handle; at: LngLat }   // 8 handles
  | { type: 'moveStart'; at: LngLat }
  | { type: 'dragMove'; at: LngLat }
  | { type: 'dragEnd' }
  | { type: 'cancel' }                                    // Escape
  | { type: 'nudge' | 'resize'; dir: Dir; large: boolean }
  | { type: 'typed'; corners: Corners }
  | { type: 'useWholeArea' };

interface BoxState {
  box: BoxDraft | null;       // existing BoxDraft from study-area/box-draft.ts
  drag: DragState | null;     // anchor, handle, startBox for cancel
  note: BoxNote | null;       // 'clampedToArea' | 'cappedAt4km2' | 'wholeAreaTooLarge'
}
```

It reuses `boxFromCorners`, `nudgeBox`, `resizeBox`, `boxDraftToPolygon` and the area and extent helpers from `@simtj/geospatial`. New code adds only the drag, clamp and cap steps. Every result passes the same validity check that Prepare area uses today, so the typed, drawn and whole-area paths produce the same request (R13.19).

Clamp and cap rule per drag step: first clamp to the Zona Río rectangle, then if the area exceeds the cap, shrink the dragged side to the cap while holding the anchor corner fixed. The `note` says which rule applied.

### Cursor and handles

| Where the pointer is | Cursor |
|---|---|
| Map, Draw area tool, outside a box | `crosshair` |
| Inside the box | `move` |
| Corner handle NW/SE | `nwse-resize` |
| Corner handle NE/SW | `nesw-resize` |
| Edge handle N/S | `ns-resize` |
| Edge handle E/W | `ew-resize` |
| Dragging the map (pan), other steps | default MapLibre cursor |

The cursor is set on the map canvas container from the hovered target, not from the generic map-drag style, which is the cause of the open-hand look today. While the Draw area tool is active, map panning with the pointer is off, and panning stays available with the right mouse button, two-finger drag, scroll zoom and the arrow keys on the map. A "Pan map" toggle appears next to the tool for pointer-only users.

### "Use the whole Zona Río area"

`useWholeArea` sets the box to the Zona Río rectangle, or to the largest box of at most 4 km² centered on it if the rectangle exceeds the cap. In the screenshot's fixture the size is about 1.9 km², so the whole rectangle fits (estimated from the on-screen ratio of the two boxes and the displayed 0.58 km², to be confirmed from the constant when implementing). The note text states which case happened.

### Area step layout

```
Step 1  Area
  Name:  [ nueva                    ]
  Choose how:
    ( Draw area on the map )   [ Use the whole Zona Río area ]
  Size   0.58 km² of 4 km² allowed   [██░░░░]   Valid
  > Type exact corners          (collapsed)
  [ Prepare area ]   (reason beside it when disabled)
```

On the map: the Zona Río rectangle as a labeled thin outline with the outside dimmed, the study box in the strong color with a translucent fill, eight handles, live size readout.

### Pure pieces and tests

- `study-area/box-interaction.ts`: the reducer above. Unit tests per event, plus a `fast-check` property (R13.20): box inside Zona Río, area at most 4 km², axis-aligned, deterministic replay.
- `study-area/cursor-for.ts`: pure map from hover target and tool to cursor string. Table test.
- `study-area/whole-area.ts`: pure function returning the box and note. Tests for both the fits and too-large cases.
- Component and browser tests: draw by pointer, resize by handle, move, Escape cancels, whole-area button, read-only role shows no tool and no crosshair.

## Accessibility

- Step headers are buttons in an ordered list. The current one carries `aria-current="step"`. Status is text.
- Switching steps moves focus to that step's heading. Closing an inline editor returns focus to its trigger.
- Map selection and list selection stay linked both ways (R5.6), so the list is the accessible path to every map object.
- One polite live region announces status changes and new To do items.
- No status relies on color. Warnings carry an icon and text.

## Truthfulness

- `SYNTHETIC DEMAND` stays in the Label_Bar at all times, and a short synthetic line stays on the map wherever desire lines show.
- Starter values and Trips copy say "assumptions, not measured".
- A failed or partial build is shown as failed or partial (R7.6).
- Technical_Details keeps the full provenance reachable from every number.

## Testing strategy

- Unit: `deriveSetupProgress` table tests per status rule; `todo-list`; `road-name`; label budget; `starter-values` determinism; map-focus table.
- Property (`fast-check`): R11.7 (step invariants); label budget never exceeds 12 and never places two overlapping rectangles; starter values total below the cap and untouched edited cells; switching Simple and Advanced leaves the `DemandDraft` equal (round trip).
- Catalog: every new key in `en-US` and `es-MX`; each Plain_Term differs from its Technical_Term.
- Component: each step per role (read-only and editable) against the exhaustive Control_Permission_Map test.
- Accessibility: axe on every step in both locales; keyboard-only run from blank area to created scenario.
- Measurement (R12): scripted task test records steps and clicks; overlay label count and frame time on Zona Río in `PERFORMANCE.md`. No threshold is asserted.

## Risks and open questions

1. **Ordering against `2d-editor` tasks 15 to 18.** These are unchecked. Building them in the old layout and re-laying them out later doubles the work. Recommendation: merge this spec's tasks 1 to 3 first, then build `2d-editor` 15 to 18 inside the Setup_Panel.
2. **Starter values are a product decision.** The base volumes need an owner (Admin or product) to accept them as reasonable examples. Until then, they ship behind "Start empty" as the default and "Start from typical weekday morning" as the alternative.
3. **Name fallback "near {street}"** needs a nearest-street lookup over the feature index already loaded in the browser. If it cannot be done under 50 ms for the Zona Río fixture, fall back to "Unnamed road segment" only.
4. **Plain_Term wording** for es-MX needs review by a native speaker before release.
5. **Single "Simple" passenger-car field** hides other vehicle types behind a toggle. If the walkthrough (R12.3) shows users miss them, promote truck and taxi to visible fields.
