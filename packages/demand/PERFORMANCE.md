# packages/demand performance (measured)

Measured numbers only. No target is asserted.

## Environment

- Machine: Apple M5, 16 GiB RAM, macOS 26.6.2 (darwin, arm64)
- SUMO: `eclipse-sumo` 1.28.0 wheel (`od2trips` and `duarouter` real, from the uv environment)
- Python 3.12 via `uv`, Hypothesis profile `local` (100 examples per property, `deadline=None`, central `conftest.py`)
- Network: `fixtures/zona-rio/reference/network.net.xml.gz`, decompressed once per session

## SUMO properties, wall time per property

Command: `uv run pytest packages/demand -m sumo --durations=15 -q -k "property_"` (4 passed in 259.28 s).

| Property | Test | Wall time (s) | `build_artifacts` calls | Derived s per build |
|---|---|---|---|---|
| 1 Byte-identical artifacts | `test_property_01_byte_identical.py` | 96.62 | 2 per example | about 0.48 |
| 4 Truck and trailer lane permissions | `test_property_04_vclass_permissions.py` | 55.75 | 1 per example that has a heavy cell | not derived (the count of built examples was not recorded) |
| 5 OD conservation per Time_Slice | `test_property_05_od_conservation.py` | 53.12 | 1 per example | about 0.53 |
| 7 Zone edge membership | `test_property_07_zone_edge_membership.py` | 53.31 | 1 per example | about 0.53 |
| Total of the four | | 258.80 | | |

"Derived s per build" is wall time divided by the nominal call count (100 examples, 2 builds for Property 1). It is
an estimate: Hypothesis may run slightly more or fewer examples, and the figure includes generation, XML parsing and
the property's own assertions. Property 4 uses `assume` to discard cases without a truck or trailer, so its build
count was not measured.

## Whole package suite

Command: `uv run pytest packages/demand -q --durations=0`: 254 passed in 249.57 s (a separate run, so it differs
from the 259.28 s above by run-to-run variation).

Single example builds (`test_pipeline.py`, 2 `od2trips` plus 1 `duarouter` call): `test_real_build_on_the_fixture_network`
0.89 s (call) and `test_seed_changes_the_trips` 1.09 s (two builds), single runs.

## Property 2 through `run_build` (task 10.10)

Same environment as above. Command: `uv run pytest packages/demand/src/simtj_demand/test_property_02_seeds_and_checksums.py -q -m sumo --durations=3`
(1 passed, 263.57 s call time, 263.88 s total, a single run).

`test_property_02_seeds_and_checksums.py` calls `run_build` twice per example (two seeds) with the real `od2trips` and
`duarouter`, the fixture network and in-memory `Store` and `Blobs` (FAKES). Nominal 200 builds, so about 1.3 s per
`run_build`. That is higher than the roughly 0.5 s per `build_artifacts` call of Properties 1, 4, 5 and 7 because each
`run_build` also parses the network into a `NetGraph` (`build_artifacts` receives no pre-parsed graph through the
orchestrator), verifies checksums and persists five objects. The split between these costs was not measured. Examples whose
build ends over `maxUnroutableFraction` are discarded with `assume` (valid `FAILED` outcome); how many were discarded was
not recorded, so the per-build figure is a nominal estimate.

## Zona_Rio_Demand_Fixture build (task 14.1)

Same machine as above (Apple M5, macOS, **arm64**), `eclipse-sumo` 1.28.0 wheel and `sumolib` 1.28.0, real
`od2trips` and `duarouter`, no fakes. Inputs: `fixtures/zona-rio/demand/od-inputs.json` (seed 42, A-07 Time_Profile,
6 OD cells, 12 Traffic_Inputs), network `net-fixture-zona-rio-v1`, zone set `zones-fixture-zona-rio-v1`.

Trips: 300 requested, 300 routed, 0 unroutable (250 `passenger`, 50 `truck`).

| File | Bytes |
|---|---|
| `manifest.json` | 2,450 |
| `od-inputs.json` | 1,763 |
| `routes.rou.xml` | 159,447 |
| `trips.trips.xml` | 56,373 |
| `vtypes.add.xml` | 284 |
| `CHECKSUMS` | 440 |
| Five demand files plus `CHECKSUMS` | 220,757 (below the 1 MB limit of 8.4) |

The design's hypothesis of about 150 KB of routes measured 159,447 bytes.

Build time, wall clock (`/usr/bin/time -p`, single-shot CLI including `uv run` start-up):

| Command | Runs | `real` (s) |
|---|---|---|
| `uv run simtj-demand build-local …` (first build) | 1 | 0.92 |
| `uv run simtj-demand rebuild-fixture` | 3 | 0.94, 0.92, 0.93 |
| `uv run simtj-demand rebuild-fixture --check` | 1 | 0.94 |

`demand.build.completed` logged `durationMs` 685 for the `--check` build (the `run_build` part alone).
Test times (`uv run pytest … --durations=10`, one run): `test_two_processes_build_identical_artifacts` 2.39 s (two
processes), `test_rebuild_fixture_check_matches_every_committed_checksum` 1.07 s,
`test_rebuild_fixture_check_reports_role_and_both_checksums_on_a_difference` 0.95 s.

A first input set used Otay gateway `157317899#1` as a source. It lies outside the passenger/truck strongly connected
component of the fixture network: 16 of 300 trips (5.3 %) were unroutable, and the build failed with
`DEMAND_UNROUTABLE_THRESHOLD` against the unchanged 0.02 limit (risk R-G). Only gateway edges inside that component were
then marked. Checksums on x86_64 have not been measured (R-C).
