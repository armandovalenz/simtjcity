# simulation-lifecycle measurements

Measured numbers only (`testing.md`). Everything below was measured **locally** on one developer
machine. Nothing is a cloud, Step Functions or Fargate figure: no cloud run has happened. One run
of each item, nothing averaged; treat the third digit as noise.

Machine: Apple M5, macOS, `arm64`, Docker Desktop (native arm64, no emulation), Python 3.12 via
`uv`, Node 24. Pinned_Sumo_Version: `eclipse-sumo` **1.28.0** (the `uv.lock` pin). Input: Zona Río
reference network (`fixtures/zona-rio`) and the 300-trip demand fixture, seed 42,
`durationSeconds` 3600.

## Gate G3 local run, 2026-11-09 (task 19.7)

Command: `pnpm --filter @simtj/simulation test:g3` (Local_Runner_Mode, real SUMO 1.28.0,
`SIMTJ_SCENARIO_ENGINE_MODULE` unset).

| Item | Measured |
|---|---|
| Baseline `local` wall time (runner process, empty patch set) | 5.6 s (test-reported `wallSeconds`) |
| Trajectory chunks | 1 |
| Total output bytes under the Output_Prefix | 939,392 B |
| Whole G3 test file | 5 tests passed, 15.9 s (verbose run), 13.1 s (first run) |

## Stage timings and sizes (from `containers/sumo-runner/PERFORMANCE.md`, measured 2026-11-08)

Same machine, `uv run python -m simtj_runner.cli local`, `/usr/bin/time -l`.

| Item | Measured |
|---|---|
| Whole process wall time (includes `uv run` start) | 5.08 s |
| Peak resident set size | 162 MiB |
| `patchApplySeconds` (empty patch set) | 0.007 s |
| `rerouteSeconds` | 0.58 s |
| `simulationSeconds` (3,600 simulated s) | 1.79 s |
| `uploadSeconds` (chunk, gzip, 9 PUTs to a local directory; **not** S3) | 1.21 s |
| Chunks / frames / raw JSON / gzip | 1 / 141,214 / 5,674,285 B / 863,240 B |
| `fcd.xml` (never uploaded) | 15,616,275 B |
| Outcome | 300 inserted, 265 arrived, 35 running, 84 teleports, mean travel time 482.6 s |
| Patch application with a network rebuild (`twin-removal`, `lone-reversal`, `direction-and-signal`) | 1.39 to 1.45 s |

## Test job runtimes, 2026-11-09 (task 23 run, SUMO 1.28.0)

| Command | Result | Wall time |
|---|---|---|
| `uv run pytest containers/sumo-runner` (DynamoDB Local up) | 380 passed | 347.8 s |
| `uv run pytest containers/sumo-runner -m sumo` | 30 passed (350 deselected) | 327.9 s |
| `uv run pytest containers/sumo-runner -m ddb` | 9 passed | 1.9 s |
| `uv run pytest` (whole repo, DynamoDB Local up) | 15,383 passed | 769.5 s |
| `pnpm --filter @simtj/simulation test` | 389 passed | 8.6 s |
| `pnpm --filter @simtj/simulation test:ddb` | 24 passed | 14.2 s |

The `sumo` job is dominated by Property 2 (`test_property_2_applying_a_patch_set_twice_gives_identical_files`,
100 examples, real `netconvert` twice per example): 276 s in the 2026-11-08 run, 323 s in an earlier
solo run (PERFORMANCE.md). That is the CI cost of the `sumo` job (SR-09).

## Sumo_Runner image

Command: `docker buildx build --platform linux/arm64 --build-arg SUMO_VERSION=1.28.0 -t simtj-sumo-runner:local -f containers/sumo-runner/Dockerfile --load .`

| Item | Measured |
|---|---|
| Build wall time, 2026-11-09 | 39 s, **layer-cached** rebuild, not a cold figure |
| Build wall time, `--no-cache`, 2026-11-09 (PERFORMANCE.md) | 40.8 s |
| Image size (`docker image inspect .Size`, uncompressed, arm64) | 1,303,256,888 B (about 1.30 GB) |
| `containers/sumo-runner/scripts/test-image.sh simtj-sumo-runner:local` | all checks passed |
| Baseline inside the image (uid 10001, container filesystem) | `local` wall time 5.80 s, exit 0 |

Compressed registry size and in-container memory were not measured.

## Not run: needs a human-approved dev deploy (IR-012)

| Item | Status |
|---|---|
| Dev-environment `wallClockSeconds` of a Fargate run (17.5) | not run: needs a human-approved dev deploy (IR-012) |
| `estimatedCostUsd` (17.5) | not run: needs a human-approved dev deploy (IR-012) |
| Fargate task size (vCPU, memory, ephemeral storage) actually used (17.5) | not run: needs a human-approved dev deploy (IR-012) |
| S3 upload time, Fargate memory, Step Functions overhead | not run: same reason |

These stay empty until that run happens. They are never filled with an estimate.

## Hypotheses (A-04)

Not measured as targets; the values are defaults awaiting evidence from a deployed run.

| Constant | Value | Status |
|---|---|---|
| `DEFAULT_TRAJECTORY_SAMPLE_SECONDS` | 1 | hypothesis (A-04) |
| `DEFAULT_RUN_DURATION_SECONDS` | 3,600 | hypothesis (A-04) |

## Edge metrics and trajectory windows (DC-32 X-01, X-02), measured 2026-11-11
Same machine and input as above (Apple M5, `arm64`, SUMO 1.28.0, Zona Río baseline, seed 42,
3600 s, empty patch set), `uv run python -m simtj_runner.cli local`, `/usr/bin/time -l`, one run
after the change, nothing averaged. Runner exit code 0.
| Item | Measured |
|---|---|
| `local` wall time, whole process | 4.81 s (steps ms: versions 257, inputs 8, patch 9, reroute 572, simulation 1,911, metrics 25, upload 1,254) |
| Peak resident set size of the process | 179,863,552 B (`/usr/bin/time -l`) |
| `edge-metrics.json` | 62,338 B, 645 edges (only edges a vehicle sampled) |
| Largest values in it | occupancy 37.54 %, mean speed 28.85 m/s, mean waiting 253.43 s per vehicle (whole-run averages) |
| `edge-metrics.json` across 3 real runs of the same inputs | byte-identical (same SHA-256 each time) |
| `manifest.trajectoryChunks` | 1 entry, 25 to 3600 s (last end clamped to `durationSeconds`) |
The `metrics` step (which now also parses `edgedata.xml`) took 25 ms here. The first of the
three real runs took 59 s wall at 6 % CPU on this machine; its steps were not timed and the cause
was not investigated (the other two took about 5 s). The 4.81 s figure is not an average. No
cloud, Fargate or S3 figure exists.
