# Demand, vehicles and routes

Audience: Spín. Language: en-US. Spanish twin: `../es-MX/03-demand-and-vehicles.md`.

> **Reading convention.** Every section, table column and sentence is tagged `[SUMO]` (how SUMO itself works, from the official documentation) or `[SimTJ City]` (how this product uses, renames or limits it). The two often differ. Never present a `[SUMO]` fact as a SimTJ City feature, or the reverse. Read `00-sumo-vs-simtj-city.md` first.

## [SUMO] The three parts of a vehicle

A vehicle is a vehicle type (`vType`), a route, and the vehicle itself. Types and routes can be shared. If no type is given, SUMO uses a default type.

| Element | Meaning |
|---|---|
| `vType` | Physical and driving properties of a class of vehicles. |
| `route` | An ordered, connected list of edges. A route needs at least one edge, and each next edge must be reachable. |
| `vehicle` | One vehicle with a type, a route and a `depart` time. |
| `trip` | A vehicle with only origin and destination edges (`from`, `to`, optional `via`). SUMO or `duarouter` computes the fastest path. |
| `flow` | Repeated vehicles or trips between `begin` and `end`, by `vehsPerHour`, `period`, `probability` or `number`. Ids are `flowId.runningNumber`. |

Trips and flows can also go from a **traffic assignment zone** (TAZ) to another (`fromTaz`, `toTaz`). SUMO then picks the departure and arrival edges from the zone's edge list.

## [SUMO] Vehicle type parameters

Key attributes of a `vType` and the SUMO defaults for passenger cars:

| Attribute | Meaning | Default |
|---|---|---|
| `length` | Net length of the vehicle (m). | 5.0 |
| `minGap` | Empty space kept behind the leader when standing (m). | 2.5 |
| `accel` / `decel` | Acceleration and deceleration a driver chooses (m/s²). | 2.6 / 4.5 |
| `maxSpeed` | Technical maximum speed (m/s). | vClass-specific |
| `sigma` | Driver imperfection in [0, 1]. Above 0 drivers randomly vary speed. | 0.5 |
| `tau` | Desired time headway (s). | 1.0 |
| `speedFactor` | Factor on the speed limit. Default is a normal distribution with mean 1 and deviation 0.1, so about 95 percent of passenger cars drive between 80 and 120 percent of the limit. | distribution |
| `vClass` | The abstract vehicle class: decides which lanes the vehicle may use. Default `passenger`. | passenger |
| `carFollowModel` | Default is Krauss. Others exist (IDM, Wiedemann, EIDM and more). | Krauss |

`accel` and `decel` describe the driver's choice in city traffic, not the best the car can do.

**[SUMO]** Defaults depend on `vClass`. Checked on SUMO 1.28.0: a type with no attributes gets the passenger values above (maximum speed 55.56 m/s). A type with only `vClass="bus"` gets length 12 m, `accel` 1.2, `decel` 4.0, maximum speed 27.78 m/s and speed deviation 0.

**[SimTJ City]** SimTJ City fixes the type parameters per vehicle class in a versioned table (`VTYPE_DEFAULTS`). A user cannot change them in a demand build.

## [SimTJ City] Vehicle classes

OD demand accepts `passenger`, `taxi`, `motorcycle`, `delivery`, `truck`, `trailer` and `coach` (and `bicycle` later). **Buses are not part of OD demand.** They come only from transit routes, stops and headways that the user edits on the map.

The UI says "Vehicle type" for a vehicle class.

## [SUMO] How a vehicle enters the network (insertion)

A vehicle is inserted at its departure time only if there is room: it must not overlap other vehicles (including `minGap`), keep a safe distance to leaders and followers, and be able to brake for upcoming non-priority intersections and stops. If not, insertion is delayed and retried every step. The delay is recorded as `departDelay`. In a congested network this makes vehicles wait outside; the summary counts them as "waiting".

Departure attributes (`departLane`, `departPos`, `departSpeed`) decide where and how fast a vehicle starts. Insertion is also limited by `--max-depart-delay` and `--max-num-vehicles` when those options are set.

## [SUMO] Routing

- A complete route is followed as given.
- Trips and flows without a full route are routed on the fastest path by travel time. Without other data, travel time is edge length divided by the allowed speed.
- `duarouter` can add randomness to travel times (`--weights.random-factor`) so that vehicles do not all take the same path.
- A route that crosses an edge the vehicle class may not use, or a missing connection, is an error. A trip with no possible route is an **unroutable trip**.
- **[SUMO]** Rerouting during the run is possible (rerouting devices, rerouters, TraCI). **[SimTJ City]** SimTJ City routes demand when it builds a demand revision and checks it again, and reroutes against the candidate network of a run, and counts what cannot be routed. A run does not hide dropped trips.

## [SimTJ City] How SimTJ City builds synthetic demand (uses SUMO tools, but the steps and names are the product's)

Pipeline of a demand build (decision D-14):

1. The planner defines **places** (zones). A place inside the study area uses the edges inside its polygon. A place outside (Surrounding_Zone) uses **entrance or exit roads** (gateway edges) on the study area boundary.
2. The planner enters **trips between places**: vehicles per hour for each pair of places, each vehicle type, and a time-of-day split (time steps with shares).
3. The OD matrix goes to `od2trips`, which makes individual trips. Integer trips per time slice are computed by the largest-remainder method, so there is no random rounding.
4. `duarouter` routes the trips. Trips with no route are counted and listed.
5. The result is an immutable **demand revision** (`demand-...`), with a manifest of assumptions, routed and unroutable counts, and checksums. Same inputs and same seed give byte-identical files.

Rules to repeat to users:

- The volumes are **assumptions**. They are labeled **synthetic**. They are not measured traffic.
- A build fails if too many trips are unroutable (`DEMAND_UNROUTABLE_THRESHOLD`). The usual fix is to check entrances and exits and truck volumes.
- A trip total over the cap (`maxDemandTrips`) is rejected before any SUMO tool runs.
- Through traffic (an OD pair of two outside places) crosses the study area without starting or ending in it.
- A default demand revision is created automatically for a `READY` study area from documented assumptions. An Admin can replace it.

## [SimTJ City] From demand revision to a run

The runner takes the demand revision's trips and routes, applies the scenario version's patch set to the network, **re-routes** the trips on the candidate network, and drops unroutable trips with a count. Departure times of the demand window are shifted so the run clock starts at 0 (a demand window starting at 07:00 becomes second 0 of the run). The demand revision itself is never modified. The departure shift is a runner design deviation that is still to be ratified (`containers/sumo-runner/README.md`, D-1), so describe it as the current behavior, not as a settled rule.
