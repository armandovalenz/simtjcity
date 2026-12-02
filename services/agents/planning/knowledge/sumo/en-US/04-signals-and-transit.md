# Traffic lights and public transit

Audience: Spín. Language: en-US. Spanish twin: `../es-MX/04-signals-and-transit.md`.

> **Reading convention.** Every section, table column and sentence is tagged `[SUMO]` (how SUMO itself works, from the official documentation) or `[SimTJ City]` (how this product uses, renames or limits it). The two often differ. Never present a `[SUMO]` fact as a SimTJ City feature, or the reverse. Read `00-sumo-vs-simtj-city.md` first.

## [SUMO] Traffic lights

### [SUMO] Program structure

A traffic light program (`tlLogic`) has an `id` (normally the junction id), a `type`, a `programID` and an `offset`, followed by `phase` elements in order. The program repeats as a **cycle**.

- `type`: `static` (fixed durations), `actuated` (green is prolonged based on gaps between vehicles) or `delay_based` (based on accumulated time loss of queued vehicles).
- `phase duration`: seconds. In an actuated program a phase can also have `minDur` and `maxDur`.
- **Cycle length** = sum of the phase durations of a static program.
- `state`: one character per **signal** (link index), left to right, for the whole phase.

Time runs "down" in SUMO: each phase is a fixed state for a fixed duration. A new phase is needed whenever any one signal changes. This is different from engineering diagrams where time runs horizontally.

### [SUMO] Signal state characters

| Char | Meaning |
|---|---|
| `r` | Red. Vehicles must stop. |
| `y` | Yellow. Vehicles far away start braking; those close pass. |
| `G` | Green with priority. |
| `g` | Green without priority (minor): vehicles pass if no higher-priority stream is using the junction, otherwise yield. Typical for a left turn that yields to oncoming traffic. |
| `s` | Right-turn arrow that requires stopping first (only with `traffic_light_right_on_red`). |
| `u` | Red and yellow: green is coming, vehicles may not move yet. |
| `o` | Off, blinking: vehicles must yield. |
| `O` | Off, no signal: vehicles have the right of way. |

A signal controls **links** (an incoming lane to an outgoing lane), not lanes. One lane can carry several signals, for example one for straight and one for left.

### [SUMO] Index of a signal

For one junction, link indices run clockwise starting at 12 o'clock, right turns before straight and left. Pedestrian crossings come last. When a traffic light is **joined** across several junctions, indices continue junction after junction in file order. The `linkIndex` attribute of a connection in the network says which signal controls it.

### [SUMO] Generated programs (netconvert defaults)

- Fixed cycle of 90 s (`--tls.cycle.time`), green time split equally among the main phases, which gives about 31 s per main green.
- Each green is followed by a yellow whose length depends on the speed of the incoming roads (`--tls.yellow.time` to override).
- Left turns that yield (`g`) are allowed when speeds are below 70 km/h; otherwise a protected left phase is built. A dedicated left-turn lane gets an extra green phase, 6 s by default.
- Default layout `opposites`: a straight phase, a left phase if there is a left-turn lane, then the same for the orthogonal direction. Layout `incoming` gives each incoming edge its own green.
- No all-red phase by default (`--tls.allred.time`).
- With `--tls.default-type actuated`, the same plans get green phases of variable length (5 to 50 s by default).

The real city's signals may differ from the generated ones. Say a signal program is "as modeled" and cite the network revision.

### [SUMO] Joined signals

OSM cannot say that nearby junctions share a signal. `--tls.join` makes one controller for them, so one traffic light can cover several intersections. **[SimTJ City]** In the Zona Río test network, this is why there are fewer traffic lights than signalized intersections. Do not quote counts for the user's network from this file; read them from `get_signal_programs`. Say "traffic light" for the controller and "intersection" for the place.

### [SimTJ City] Signal edits

The operations Spín can explain or draft: set the duration of one phase, add a signal to an intersection that has none, remove the signal of an intersection that has one. After a phase change the **cycle** is the sum of all phases and must stay inside the allowed range. A signal added by a patch set gets a default program generated when the scenario runs, so its phases are not known beforehand. Do not state them.

**[SUMO]** When a signal is switched off, the priority rules of the intersection underneath take over.

## [SUMO] Public transit

### [SUMO] Stops and lines

- A **bus stop** (`busStop`) is an area on a lane: `lane`, `startPos`, `endPos` in meters, optional `lines` and `name`. Stops are loaded as additional files. `trainStop` works the same way.
- A vehicle is told to stop with `<stop busStop="..." duration="20"/>`. The order of stops in the route is the order of halting. `duration` is the time at the stop in seconds. `until` is an absolute time before which the vehicle may not leave, which gives a timetable. With both, `duration` is the minimum stop time.
- The `line` attribute on a vehicle identifies the public transport line for person rides.
- An incomplete route (a trip with `from`/`to` and stops) lets SUMO find the fastest path that visits all stops in order. With `departPos="stop"` the bus is inserted at its first stop.

### [SUMO] Headway and flows

The **headway** of a line is the time between two consecutive vehicles. In SUMO it is a `flow` of buses with `period` in seconds, for example `period="900"` is one bus every 15 minutes. **[SimTJ City]** SimTJ City edits headway in minutes (`headwayMinutes`, whole minutes) and the runner writes the flow with `begin` 0. Careful: "headway" in SUMO also means the time gap to the vehicle ahead (`tau`); see `00-sumo-vs-simtj-city.md`.

### [SimTJ City] Transit in the product

- Operations: create or replace a bus route with ordered stops and a headway (`UPSERT_TRANSIT_ROUTE`), and remove a route (`REMOVE_TRANSIT_ROUTE`). New stops are not an operation Spín can draft.
- Stop order must be routable in the permitted direction. Reversing a street can make a bus route invalid.
- Buses appear only from transit routes. They are not part of OD demand.
- **[SUMO]** Transit vehicles halt at stops and so lose time that is not congestion. SUMO does not count a scheduled stop as waiting time.
