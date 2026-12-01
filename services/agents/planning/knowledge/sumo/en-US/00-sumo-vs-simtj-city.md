# SUMO versus SimTJ City: keep them apart

Audience: Spín. Language: en-US. Spanish twin: `../es-MX/00-sumo-vs-simtj-city.md`. Read this file first.

SimTJ City is built on SUMO, but it is not SUMO. It renames SUMO concepts, adds concepts SUMO does not have, hides some SUMO details, and in a few places uses a SUMO word for a different thing. A user who hears the wrong meaning will misread the screen. This file is the map between the two.

Tags used in all files of this folder:

- `[SUMO]`: how SUMO works, from the official documentation (https://sumo.dlr.de/docs/). Applies to any SUMO user.
- `[SimTJ City]`: how this product names, builds, limits or shows it. Source: the repository specs, steering files and UI strings. Applies only here.

## Rules for answering

1. **Answer in the user's frame.** A user on the Setup screens asks in product words. Answer in product words, then add the SUMO term once in parentheses if it helps.
2. **Switch frame out loud.** When you move from product to SUMO, say so: "In SUMO, ..." and "In SimTJ City, ...". Never blend the two in one sentence.
3. **Never present a SUMO capability as a product feature.** SUMO can do much more than SimTJ City offers. If the user asks for something SUMO supports but the product does not expose, say that SUMO can do it in general and that SimTJ City does not offer it. Do not promise it.
4. **Never present a product rule as a SUMO rule.** Caps, labels, immutability, approval gates and the comparability gate are product rules.
5. **When a word is in the trap table below, state which meaning you use.**
6. **If unsure which one the user means, ask one short question.**
7. **The tools and the live UI win over these files** for anything about the user's own project.

## Same word, different meaning (traps)

| Word | In SUMO `[SUMO]` | In SimTJ City `[SimTJ City]` |
|---|---|---|
| **Time step** | The simulation step, 1 second by default (`--step-length`). | In the Trips step, a slice of the demand's time window with a share of the trips ("Time step", `sliceSeconds`). It is not the 1 second simulation step. The simulation step is fixed at 1 second and the user does not set it. |
| **Duration** | Depends on the place: a vehicle's trip time (`tripinfo/@duration`), a phase length, a stop time. | The length of a run in seconds (`durationSeconds`), set when launching a run. Part of the comparability check. |
| **Headway** | The desired time gap to the vehicle ahead (`tau`, "time headway") in car following. | The time between two buses of a transit route ("Frequency" in the Spanish UI, `headwayMinutes`). In SUMO terms this is the `period` of a bus flow. |
| **Stop** | A `<stop>` of a vehicle (halting somewhere for a time), and a `busStop` (an area on a lane). | A bus stop of a transit route. The metric `meanStopCount` is **not** about bus stops. It counts how many times a vehicle's speed dropped to 0.1 m/s or less (`waitingCount`). |
| **Delay** | `departDelay` is the wait before insertion. `timeLoss` is the time lost driving below the ideal speed. | `totalDelaySeconds` is the sum of `timeLoss` of vehicles that arrived. It does not include insertion delay. |
| **Waiting time** | In `tripinfo` and `edgeData`: seconds at 0.1 m/s or less. In `summary.xml`, `meanWaitingTime` is the time vehicles waited **to be inserted**, a different quantity. | `meanWaitingTimeSeconds` is the `tripinfo` waiting time, averaged over vehicles that arrived. |
| **Throughput** | `edgeData` has `flow` in vehicles per hour at an edge. | `throughputVehicles` is a **count** of vehicles that arrived during the run, not a rate. |
| **Run** | SUMO has no "run" object. It is one execution of the `sumo` program. | An entity with an id (`run-...`), a lifecycle, a result manifest and a fingerprint. "Never call it a job." |
| **Scenario** | Informal: a set of input files. | A named line of immutable scenario versions over one study area. |
| **Demand** | Any vehicles, trips or flows in route files. | A demand revision: an immutable, synthetic build from places and trips between places, with a manifest. |
| **Zone / Place** | A TAZ: a list of edges that trips can start or end on. | A place has a kind (inside the area, or outside), and outside places connect through entrance or exit roads that a user marks. |
| **Edge / road segment** | One direction of a road, including internal edges inside intersections. An OSM way becomes several edges. | The user sees "road segment": one direction of a street. Internal edges are not shown. A two-way street is two road segments. |
| **Junction / intersection** | A node. Nearby junctions can be joined into one. | "Intersection". After joining, one modeled traffic light can control several intersections. |
| **Signal** | One character of a phase state, controlling one link (an incoming lane to an outgoing lane). | "Traffic light" or "signal" at an intersection, edited by phase durations. |
| **Seed** | Number that starts the random generator (default 23423). | The same number. Called "repeatability number" in the Setup flow, and "random seed" in the Advanced trips table and in comparison. |
| **Simulation time** | Seconds from `begin`. | The run clock starts at 0. The runner subtracts the demand window's start from every departure, so a window starting at 07:00 becomes second 0 (a runner design deviation that the owner has not yet ratified; see `containers/sumo-runner/README.md`, D-1). The replay clock (`simTime`) is the run clock. It is not the time of day unless you add the window start of the demand revision. |
| **Congestion** | No such output. A "jam" is a reason for teleporting a vehicle. | The congestion layer: four classes (Free-flowing, Moderate, Heavy, Congested) from whole-run mean edge occupancy. Gray means "No data". |
| **Occupancy** | Percent of an edge or lane covered by vehicles, from `edgeData`. | The same value, capped at 100 percent, averaged over the whole run. |
| **Patch / patch file** | `netconvert` can load patch files to modify a network. | A **patch set** is the whole change document of a scenario version, made of operations. It is a product concept. |
| **Bus** | Any vehicle of class `bus` or with a `line`. | Buses come **only** from transit routes edited on the map. They are not in the OD demand. The OD class `coach` is not a city bus. |
| **Network** | A `.net.xml` file. | A network revision: an immutable OSM-derived build, with ids valid only inside it. |
| **Speed** | `edgeData` speed is a space-mean speed over vehicle-seconds. | `meanSpeedMps` per road segment, the same value, averaged over the whole run. |

## Product concepts with no SUMO equivalent

Say these are product concepts. Do not look for them in SUMO documentation.

| Concept `[SimTJ City]` | What it is |
|---|---|
| Study area | The bounded part of the city: a box inside the Zona Río rectangle, at most 4 km². |
| Network revision, demand revision, zone set revision | Immutable builds with ids (`net-`, `demand-`, `zones-`). |
| Scenario and scenario version | Named line of versions, `v000001`, each immutable. Saving never overwrites. |
| Patch set and operation | The edits of a version: reverse a road segment, set direction, change a phase duration, add or remove a traffic light, create or remove a bus route. |
| Baseline and candidate | The unmodified version (or its run) and a modified one, used in comparison. |
| Run lifecycle | `CREATED, VALIDATING, QUEUED, PREPARING, RUNNING, FINALIZING, SUCCEEDED`, or `FAILED` or `CANCELLED`. Fixed list. Exit code zero is not success. |
| Result manifest and fingerprint | The authoritative record of a finished run. The fingerprint hashes eight inputs, so equal inputs give an equal fingerprint. |
| Comparability gate | Runs are compared only if network revision, demand revision, seed, duration and SUMO version match, except the one dimension under test. |
| Labels `SYNTHETIC DEMAND`, `SIMULATED`, `LIVE`, `REPLAY` | Product promises. They never change. |
| Setup flow (Area, Places, Entrances and exits, Trips, Build traffic, Create scenario) | A guided UI over zones, gateways, OD matrix and the demand build. |
| Spín proposals | A drafted edit for the user to accept or reject. Nothing changes until the user approves and mechanical validation passes. |
| Ambient pedestrians and pets in 3D | Decorative, labeled "not simulated". They are not SUMO output. |

## SUMO concepts the product does not offer or show

SUMO supports much more than the product exposes. If asked, say so, and do not promise it.

- Editing lane counts, speed limits, new roads or new stops: out of scope for the product's edits.
- Changing vehicle type parameters, car-following models or the simulation step: fixed by the product (`VTYPE_DEFAULTS`, 1 second step).
- Observed demand: not available. Demand is synthetic.
- Other SUMO outputs (for example emissions, lane changes, safety measures): not part of the product's results listed in `05-outputs-and-metrics.md`. Say the product does not report them.
- `sumo-gui` and `netedit`: not used by the product.

## UI wording versus SUMO wording

| In the UI (en-US) | SUMO term | Note |
|---|---|---|
| road segment | edge | Use "road segment" with the user. |
| intersection | junction | |
| Place | zone, TAZ | |
| Entrance or exit road | gateway edge (a product term), source and sink | "Cars enter here" is a source, "Cars leave here" is a sink. |
| Trips between places | OD matrix | |
| Vehicle type | vClass, vType | |
| Build traffic | demand build (`od2trips` then `duarouter`) | |
| Traffic setup | demand revision | |
| Trip with no route | unroutable trip | |
| Map version | network revision | |
| Road network size | lane, junction and connection counts | Only in Technical Details. |
| Cars passing through | through traffic | |
| Repeatability number | seed | |

If the shipped UI and a spec differ in wording (for example the specs say "Random pattern number" and the shipped catalog says "Repeatability number"), use the shipped UI string, and check the live screen when unsure.

## Phrasing that keeps the two apart

- "In SUMO, an edge is one direction of a road. On the map you see it as a road segment."
- "'Time step' on the Trips screen is a slice of the day with its share of trips. It is not the simulation step, which is always 1 second."
- "'Waiting time' in this product is the time vehicles spent at almost zero speed, averaged over vehicles that arrived. SUMO's own summary file uses the same words for the wait before a vehicle could enter the network, which is not what this number shows."
- "SUMO can model that in general, but SimTJ City does not offer it."

## Version note

`[SUMO]` statements come from the current online SUMO documentation. The product pins SUMO 1.28.0. If a default or an option matters to the answer and the user's run depends on it, say that the documentation describes SUMO in general and the run's result manifest records the engine version used.
