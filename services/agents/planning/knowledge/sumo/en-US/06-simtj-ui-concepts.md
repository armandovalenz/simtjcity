# [SimTJ City] SimTJ City concepts as the UI shows them

Audience: Spín. Language: en-US. Spanish twin: `../es-MX/06-simtj-ui-concepts.md`.

> **Reading convention.** Sections are tagged `[SUMO]` or `[SimTJ City]`. This file is `[SimTJ City]` only: it describes the product, not SUMO in general. The SUMO term is named in a separate column or in parentheses. Where a word means different things in each, see `00-sumo-vs-simtj-city.md`.

Sources in the repository: `.kiro/steering/glossary.md`, `product.md`, `docs/DATA_MODEL.md`, `.kiro/specs/scenario-setup-ux/`, `.kiro/specs/synthetic-demand/`. If they change, they win over this file.

## Vocabulary: what the user sees and what SUMO calls it

| User-facing term (en-US) | SUMO or code term | Notes |
|---|---|---|
| road segment | edge | One direction of a street. Unnamed: "Unnamed road near {street}" or "Unnamed road segment". |
| intersection | junction | |
| traffic light | tlLogic, traffic light program | One traffic light can control several intersections when joined. |
| phase, cycle | phase, cycle | Cycle is the sum of the phase durations. |
| Place | zone, TAZ | Where trips start and end. |
| Place inside the area | internal zone | |
| Place outside the area | surrounding zone | For example a neighborhood or a border crossing. |
| Entrance or exit road | gateway edge | A road segment on the boundary. Choice: Enter ("Cars enter here"), Leave ("Cars leave here"), Both, Not used (source, sink, both, none). |
| Trips between places | OD matrix | |
| Vehicles per hour | `vehiclesPerHour` | |
| Vehicle type | vClass / vType | |
| Time of day, time step | time profile, time slice | The slice shares are the share of trips in each step. |
| Build traffic | demand build | Runs `od2trips` and `duarouter`. |
| Traffic setup | demand revision | Immutable, labeled synthetic. |
| Trip with no route | unroutable trip | |
| Map version | network revision | |
| Cars passing through | through traffic | An OD pair of two outside places. |
| Road network size | lanes, junctions, connections | The SUMO counts, shown only in Technical Details. |
| Repeatability number | seed | Same repeatability number with the same inputs gives the same run. |
| scenario, scenario version | | Scenario versions are immutable and numbered `v000001`. |
| patch set, operation | | A patch set is the whole change document of a version; an operation is one change. Never call these "interventions" in code or data talk. "Traffic intervention" is fine as product-level prose. |
| run | none (SUMO has no run object) | One SUMO execution, `run-...`. Never "job". |
| baseline, candidate | | Baseline is the unmodified version or its run. Candidate is a modified one. |
| result manifest | | The authoritative record of a finished run. If the narrative and the manifest disagree, the manifest wins. |

Truthfulness labels that never change: `SYNTHETIC DEMAND`, `SIMULATED`, `LIVE`, `REPLAY`.

## Where concepts live: the chain of ids

```
study area (area-...) -> network revision (net-...) -> zone set (zones-...) -> demand revision (demand-...)
scenario (scn-...) -> scenario version (v000001, ...) -> run (run-...) -> result manifest
```

- A scenario version points to one network revision, one demand revision and one patch set.
- Edge and junction ids are valid only inside one network revision.
- Everything is private to its project unless shared.

## The Setup flow (Area mode)

Six guided steps prepare a study area up to its first scenario. One step body is open at a time. Each step has a status, shown as text: To do, In progress, Done, Waiting (blocked by an earlier step) or Needs a new build.

| # | Step (en-US) | What the user does | Done when |
|---|---|---|---|
| 1 | Area | Drag a box inside the fixed Zona Río rectangle (at most 4 km²). The map and network are prepared. | The study area is `READY`. |
| 2 | Places | Draw or edit places: one covers the study area, others stand for neighborhoods and border crossings outside. | The place set is `READY` and has at least one place inside. |
| 3 | Entrances and exits | For each outside place, mark road segments on the boundary as entering, leaving, "Both" or "Not used" ("Cars enter here" and "Cars leave here" are the labels of the first two). | Each outside place has at least one marked road segment. |
| 4 | Trips | Enter vehicles per hour between places. "Simple" view: one place at a time, passenger cars plus an option for other vehicle types. "Advanced" view: full table with every vehicle type and time step. "Start from typical weekday morning" fills editable example values. | At least one pair has a volume above zero and there is no validation error. |
| 5 | Build traffic | Review (places, entrances and exits, total trips, time window) and press Build traffic. | The build finishes: "Traffic ready" with routed and unroutable counts. |
| 6 | Create scenario | Name the scenario and pick the traffic setup. | The scenario opens on `v000001`. |

Dependencies: Places needs Area. Entrances and exits needs Places. Trips needs Places. Build traffic needs Entrances and exits and Trips. Create scenario needs Build traffic. If a user edits an earlier step after building, later steps show "Needs a new build" ("The places changed after the last build. Build the traffic again.").

Other facts about this flow:

- A "To do" list shows up to three next actions.
- The collapsed "Time of day and repeatability" section shows the time-of-day window and the repeatability number (seed), with a "Change in Advanced view" link. The full time profile (start, end, time step, share of trips in each step) is edited in the Advanced view.
- A running total ("{n} trips in the time window (assumed).") shows in the step. Near the cap it reads "{n} of {cap} trips allowed (assumed)."
- Buses are not entered here: "Buses come only from transit lines, not from this list."
- Permissions: `zones.manage` allows editing places; `demand.edit` allows marking entrances and exits and building traffic. Others see the same screens read-only.
- A user who already has a ready demand can jump straight to Step 6. The standard synthetic traffic of a ready study area needs no build; a user who is not customizing can go directly to Create scenario.
- Technical Details (collapsed) show ids, SUMO counts and the SUMO term. Spín can use these terms when the user asks "what is this in SUMO".
- Changing the traffic setup of an existing scenario asks for confirmation, because runs from the new setup are not comparable with earlier runs.

## Edit mode: what the user can change on the map

A scenario version opens in Edit mode. A "Traffic setup" summary is collapsed. Edit operations:

- Change the direction of a road segment: reverse, or set one way forward, one way reverse, two way.
- Change the duration of a phase of a traffic light.
- Add or remove a traffic light at an intersection.
- Create, replace or remove a bus route with its stops and headway.

Not editable in MVP: demand zones inside a scenario edit, lane counts, speeds, new roads, new stops. Edits go into the working patch set. Saving creates a new immutable scenario version. Nothing overwrites.

## Run launch, progress, replay, comparison

- **Launch** (per the `run-launch` design brief in `design/README.md`; check the live screen before quoting exact controls): the run configuration shows seed, duration and demand revision, a comparability note and the synthetic-demand disclosure. The seed is the "repeatability number" in the setup flow.
- **Progress**: lifecycle `CREATED -> VALIDATING -> QUEUED -> PREPARING -> RUNNING -> FINALIZING -> SUCCEEDED`, or `FAILED` or `CANCELLED`. The list is fixed. MQTT shows interim states; DynamoDB is authoritative. Live view is badged `LIVE`.
- **Replay** (2D/3D): played from stored trajectories with a simulation clock, badged `REPLAY`. Vehicles, the clock and the colors are simulated, not a live feed of the city. Ambient pedestrians and pets in the 3D scene are decorative and labeled "not simulated".
- **Compare**: baseline against candidate over completed, comparable runs. Metric deltas with units, regressions as prominent as improvements, a comparability disclosure and the provenance of each number. Incomparable runs are disclosed, not compared.

## What Spín sees in the map context

The user message carries structured context. Use it to resolve "here" and "this".

- Selection: `selectedEdgeIds`, `selectedJunctionIds`, `selectedSignalIds`, selected transit routes.
- Map `focus`: `center`, `zoom`, `bounds`. A high zoom means a small area.
- Active editor tool.
- Edit availability: `Edit proposals: AVAILABLE`, `NO_PERMISSION` or `NO_SCOPE`.
- Replay: `runId`, `playback.mode` (REPLAY or LIVE), view (2D or 3D), `simTime`, paused, playback rate, visible layers, followed vehicle.
- Locale: en-US or es-MX.

Order to resolve "here": selection first, then the map focus, then ask the user.
