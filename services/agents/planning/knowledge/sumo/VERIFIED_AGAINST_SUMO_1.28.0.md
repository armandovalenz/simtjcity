# Defaults and names checked against SUMO 1.28.0

Date: 2026-12-01. SimTJ City pins `eclipse-sumo==1.28.0` (`uv.lock`). The online SUMO documentation describes SUMO in general, so the values quoted in this folder were checked against the real 1.28.0 binaries.

## How it was checked

1. Installed `eclipse-sumo==1.28.0` and `traci==1.28.0` from PyPI in a throwaway virtual environment (nothing in the repository was changed).
2. Read every option default with `--save-template` for `sumo`, `netconvert`, `duarouter` and `od2trips`.
3. Read vehicle type defaults through TraCI from a running 1.28.0 simulation on a small generated grid.
4. Ran a small simulation with `--tripinfo-output`, `--summary-output`, `--statistic-output`, `--fcd-output` and an `edgeData` definition, and read the attribute names.

All checked values matched the documentation unless stated below.

## Results

| Statement in these files | Result on 1.28.0 |
|---|---|
| Default seed 23423 (`sumo`, `duarouter`, `od2trips`) | Confirmed |
| Simulation step 1 s (`--step-length`), TraCI delta 1.0 | Confirmed |
| Teleport timeout 300 s (`--time-to-teleport`) | Confirmed |
| Default collision action `teleport` | Confirmed |
| `--route-steps` 200 | Confirmed |
| Generated signal cycle 90 s (`--tls.cycle.time`), main green 31 s (`--tls.green.time`) | Confirmed |
| Left-turn green phase 6 s (`--tls.left-green.time`) | Confirmed |
| Actuated green range 5 to 50 s (`--tls.min-dur`, `--tls.max-dur`) | Confirmed |
| Yielding left turns below 70 km/h (`--tls.minor-left.max-speed`) | Confirmed: 19.44 m/s |
| No all-red phase by default (`--tls.allred.time`) | Confirmed: 0 |
| Default layout `opposites`; default type `static` | Confirmed |
| Signal guess distance 25 m; joined ids abbreviate after 4 (`--max-join-ids`) | Confirmed |
| Passenger vType: length 5, minGap 2.5, accel 2.6, decel 4.5, sigma 0.5, tau 1.0, speed deviation 0.1, maxSpeed 55.56 | Confirmed |
| Option names cited in `02` (`--geometry.remove`, `--ramps.guess`, `--junctions.join`, `--tls.guess-signals`, `--tls.discard-simple`, `--tls.join`, `--tls.default-type`, `--osm.turn-lanes`, `--remove-edges.by-vclass`, `--remove-edges.isolated`, `--lefthand`, `--output.original-names`) | All exist |
| Option names cited in `05` (`--tripinfo-output`, `--summary-output`, `--statistic-output`, `--fcd-output`, `--fcd-output.attributes`, `--tripinfo-output.write-unfinished`, `--collision.check-junctions`, `--time-to-teleport`) | All exist |
| `tripinfo` attributes `duration`, `waitingTime`, `waitingCount`, `timeLoss`, `departDelay` | Confirmed |
| `summary` attributes `arrived`, `halting`, `meanWaitingTime` | Confirmed |
| `edgeData` attributes `sampledSeconds`, `traveltime`, `density`, `occupancy`, `waitingTime`, `speed`, `departed`, `arrived`, `entered`, `left`, `laneChangedFrom`, `laneChangedTo` | Confirmed |
| `statistic` element `teleports` with `total`, `jam`, `yield`, `wrongLane` | Confirmed |
| `fcd` attributes `x`, `y`, `angle`, `speed`, `type` | Confirmed |

## Differences found

| Topic | Documentation says | 1.28.0 does | Action |
|---|---|---|---|
| `--step-length` range | "between 0.001 and 1.0" | Larger values are technically allowed; the docs warn that models are untested above 1. | `01` reworded in both languages. |
| Defaults by vehicle class | One table, passenger values | Defaults depend on `vClass`; a bus type gets length 12, accel 1.2, decel 4.0, maxSpeed 27.78, speed deviation 0. | Note added to `03` in both languages. |
| Global `--default.departlane` and `--default.departspeed` | The vehicle attribute table lists `first` and `0` as defaults | The option defaults in the 1.28.0 template are `best_prob` and `avg`. | Not quoted in these files. Spín must not state a departure default. Demand files may set their own values. |

## Not covered

- The checks were run on x86_64 Linux. The product runs on Linux ARM64. Documented behavior is expected to be the same, but it was not run on ARM64.
- Behavior of the sumo-runner patch applier, the demand builder and the result manifests was not re-tested. Those come from repository code, not from SUMO documentation.
- Documentation statements not listed above (for example the description of right-of-way logic, OSM id mapping and vClass lane permissions) were not individually verified against the binary.
