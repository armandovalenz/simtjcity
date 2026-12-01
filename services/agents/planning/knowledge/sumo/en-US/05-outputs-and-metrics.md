# SUMO outputs and the metrics of a run

Audience: Spín. Language: en-US. Spanish twin: `../es-MX/05-outputs-and-metrics.md`.

> **Reading convention.** Every section, table column and sentence is tagged `[SUMO]` (how SUMO itself works, from the official documentation) or `[SimTJ City]` (how this product uses, renames or limits it). The two often differ. Never present a `[SUMO]` fact as a SimTJ City feature, or the reverse. Read `00-sumo-vs-simtj-city.md` first.

Everything here is **simulated** output. Numbers you quote must come from `get_run_results` or another tool, never from this file.

## [SUMO] outputs, chosen by [SimTJ City]

| SUMO output | File | What it holds | Used for |
|---|---|---|---|
| Trip information (`--tripinfo-output`) | `tripinfo.xml` | One row per vehicle, written when it arrives. | The five D-02 metrics. |
| Summary (`--summary-output`) | `summary.xml` | One row per time step: loaded, inserted, running, waiting, arrived, halting, mean speed. | Throughput, run sanity checks. |
| Statistics (`--statistic-output`) | `stats.xml` | Whole-run totals: vehicles, teleports, collisions, emergency stops, trip statistics. | Run validation and warnings. |
| Floating car data (`--fcd-output`) | `fcd.xml` | Every vehicle at every step: x, y, angle, speed, type. | 3D replay trajectories (converted to longitude/latitude and chunked into S3). |
| Edge data (`edgeData`, whole run) | `edgedata.xml` | One row per edge that a vehicle used. | Congestion layer (`edge-metrics.json`). |
| Traffic light states (`SaveTLSStates`) | `tls-states.xml` | State string of each traffic light at each second. | Signals in the 3D replay. |
| Log | `sumo.log` | Warnings and errors. | Diagnostics. |

`tripinfo`, `summary`, `statistic`, `fcd` and `edgeData` are standard SUMO outputs. XML is the default; `.csv` and `.parquet` are also possible. Output files can be large; gzip is possible with a `.gz` extension.

## [SimTJ City] The five comparison metrics (decision D-02), computed from [SUMO] fields

| Metric in SimTJ City | SUMO source | Formula | Plain meaning |
|---|---|---|---|
| `meanTravelTimeSeconds` | `tripinfo/@duration` | sum / n | Average time a vehicle needed from insertion to arrival, seconds. |
| `meanWaitingTimeSeconds` | `tripinfo/@waitingTime` | sum / n | Average seconds per vehicle at speed 0.1 m/s or less. A scheduled stop does not count. |
| `totalDelaySeconds` | `tripinfo/@timeLoss` | sum | Total seconds lost by driving slower than the ideal speed (includes waiting). The ideal speed includes the vehicle's speed factor. |
| `throughputVehicles` | last `summary` step `@arrived` | the value | Number of vehicles that reached their destination within the run. |
| `meanStopCount` | `tripinfo/@waitingCount` | sum / n | Average number of times a vehicle's speed dropped to 0.1 m/s or less. |

`n` is every vehicle that arrived by the end of the run, buses included. A vehicle that has not arrived is **not** in these metrics. In a congested run, many vehicles may still be in the network or waiting for insertion, which makes the averages look better than the experience of those vehicles. If the result manifest or tools report such counts, mention them.

Two other definitions help:

- **Depart delay** `[SUMO]`: time between the planned departure and the real insertion, because there was no room.
- **Time loss vs waiting time** `[SUMO]`: time loss counts all slow driving and includes waiting time, waiting time counts only standing still.

## [SUMO] edge data and the [SimTJ City] congestion layer

`[SUMO]` `edgeData` aggregates by edge: `sampledSeconds` (vehicle-seconds on the edge), `traveltime`, `density` (vehicles per km), `occupancy` (percent of the edge occupied; 100 would be bumper to bumper), `waitingTime` (sum over vehicles), `speed` (mean speed), `departed`, `arrived`, `entered`, `left`, lane changes. SUMO's `speed` here is a space-mean speed, so slow vehicles weigh more.

**[SimTJ City]** SimTJ City writes one interval for the whole run and leaves out edges that no vehicle used. From it, `edge-metrics.json` carries three values per road segment: mean speed (m/s), mean waiting time per vehicle that was on the segment (seconds), and occupancy percent (capped at 100). The 2D/3D **congestion layer** colors each road segment by its **whole-run mean occupancy** in four classes: Free-flowing, Moderate, Heavy, Congested. A gray road segment is "No data": no vehicle used it, which is not the same as 0 percent occupied. Colors do not change as the replay moves, because they are a whole-run average. Do not state class thresholds.

> **Naming rule (decided).** The four class names are the values the tool returns: `Free-flowing`, `Moderate`, `Heavy`, `Congested`. Keep these exact names. In a Spanish reply, write the English name and add the Spanish gloss in parentheses, for example "`Heavy` (intenso)". Glosses: fluido, moderado, intenso, congestionado. They are not shipped UI strings; the UI legend shows numbers. Never replace the tool name with the gloss alone.

## [SimTJ City] Signal states and trajectories

- The runner exports signal states from the same SUMO process that writes the trajectories. Only changes are kept and they are cut into windows. A network with no traffic light writes no signal file.
- Trajectories are full-run data in S3, delivered in chunks for replay. MQTT carries only run status and bounded live samples. MQTT is not the database.
- The replay has no per-moment time series of metrics. You cannot give counts or speeds "at this moment".

## [SUMO] Things that go wrong (the last two rows are [SimTJ City] handling)

| Event | Meaning |
|---|---|
| **Teleport** | SUMO removes a stuck vehicle and puts it on a later edge. Reasons: jam (no space ahead), yield (cannot find a gap), wrong lane (cannot reach the next edge on its route), collision, or timeout (`--time-to-teleport`, default 300 s). Many teleports mean the model is gridlocked or the network is wrong. Report them. |
| **Collision** | A follower's gap fell below `minGap` (default threshold). The default action is teleporting the follower. |
| **Emergency stop** | Hard braking, for example a yellow phase too short for the speed. |
| **Insertion backlog** | Vehicles cannot enter because there is no room. They count as waiting and add depart delay. |
| **No arrivals** `[SimTJ City]` | No vehicle reached its destination in the run. The runner ends with the exit code `NO_ARRIVALS`. |
| **Unroutable trip** `[SimTJ City]` | A trip with no possible route. It is counted and excluded, not hidden. |

Exit code zero is not success. A run is `SUCCEEDED` only after its result manifest, checksums and required metric files validate.

## [SimTJ City] Comparability

Two runs are comparable only if network revision, demand revision, seed, duration and SUMO engine version match, except the one thing under test. The immutable run fingerprint is a SHA-256 over eight fields: network revision id, scenario version id, patch set checksum, demand revision id, SUMO version, seed, duration and SUMO configuration checksum. Same fingerprint, same inputs.
