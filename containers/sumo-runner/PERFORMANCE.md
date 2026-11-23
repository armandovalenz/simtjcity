# simtj_runner measurements

Measured numbers only. Performance targets are hypotheses until recorded here (`testing.md`).
Nothing below is a cloud or Fargate figure: no cloud run has happened.

## Environment

| Item | Value |
|---|---|
| Machine | Apple M5, macOS 26.6.2, `arm64` (local, not the Fargate ARM64 task) |
| Python | 3.12.13 (`uv run`) |
| SUMO | `eclipse-sumo` 1.28.0 from the `uv.lock` pin (`sumo`, `netconvert`, `duarouter`) |
| Input | Zona Río reference network (`fixtures/zona-rio/reference`: 3,027 edges, 1,439 nodes, 40 signal programs, 984 twin pairs) and demand fixture (300 trips) |
| Method | One run of each step, wall clock (`time.perf_counter`), warm file cache, nothing averaged. Treat the third digit as noise. |

## Steps (tasks 13 to 16)

| Step | Measured |
|---|---|
| `netconvert` plain export of the reference network (`--plain-output.lanes true`) | 0.676 s |
| `parse_plain` (5 plain files, 3,027 edges) | 0.073 s |
| `write_plain` | 0.108 s |
| `find_twins` | 0.002 s |
| `apply_direction_ops` (one twin removal and one lone reversal) | 0.006 s |
| `netconvert` rebuild from the edited plain files, every heuristic off | 0.518 s |
| `sumolib.net.readNet` + `BusGraph.from_sumolib` | 0.151 s |
| `routes_to_trips` (300 vehicles) | 0.002 s |
| `duarouter` (300 trips, the options of the design) | 0.474 s |
| `check_route_file` on the demand file (base network) | 0.183 s |
| `check_route_file` on the rerouted file (base network) | 0.208 s |
| Routability of the fixture on the reference network | 300 requested, 300 routed, 0 unroutable |

## Test suite (`uv run pytest containers/sumo-runner`)

| Selection | Result |
|---|---|
| Whole suite (`DYNAMODB_LOCAL_ENDPOINT` set) | 304 passed in about 9.8 s |
| `-m "not sumo and not ddb"` | 291 passed in 2.4 s |
| `-m sumo` (real `netconvert`, `duarouter`, `sumo`) | 5 passed in 5.1 s |
| `-m ddb` (DynamoDB Local, Property 8 included) | 8 passed in 2.5 s |

Every property runs on the central Hypothesis profile (100 examples), with no override.

## Observed behaviour of SUMO 1.28.0 that the code relies on

- `summary.xml` `arrived` is cumulative: at the last step it equals the number of `tripinfo`
  elements (a 6-vehicle plus 2-bus run gave 8 and 8).
- Every XML output starts with a comment naming the generation time and the absolute paths of the
  configuration. No option removes it, so `outputs.strip_generated_comment` does.
- `summary.xml` (per-step `duration`) and `stats.xml` (`<performance>` clock fields) hold wall-clock
  values. `tripinfo.xml` and `fcd.xml` are byte-identical across two runs of the same inputs once the
  comment is stripped (tested on a 6-vehicle plus bus run).

## Zona Río baseline, Local_Runner_Mode, real SUMO (tasks 18, 19)
Measured 2026-11-08 on the machine above (Apple M5, `arm64`, local, not a Fargate task), `eclipse-sumo`
1.28.0, `uv run python -m simtj_runner.cli local` over the reference network and the 300-trip demand
fixture, `EMPTY` patch set, seed 42, `durationSeconds` 3600, warm cache. One run each, nothing averaged;
treat the third digit as noise. Not a cloud or Fargate figure.
| Item | Measured |
|---|---|
| Whole process wall time (`/usr/bin/time -l`, includes `uv run` start) | 5.08 s |
| Peak resident set size of the process | 162 MiB (169,721,856 B) |
| Stage `patchApplySeconds` (empty patch set, byte copy) | 0.007 s |
| Stage `rerouteSeconds` (`check_route_file` twice, `duarouter`) | 0.58 s |
| Stage `simulationSeconds` (TraCI, 3,600 simulated s in batches of 10 s, includes SUMO start and the 1 s TraCI connect retry) | 1.79 s |
| Stage `uploadSeconds` (metrics, FCD to chunks, gzip, 9 PUTs to a local directory) | 1.21 s |
| `fcd.xml` size (never uploaded) | 15,616,275 B |
| `tripinfo.xml` / `summary.xml` | 118,864 B / 989,307 B |
| Trajectory chunks | 1 chunk, 141,214 frames, 5,674,285 B raw JSON, 863,240 B gzip |
| `iter_fcd` + `chunk_frames` alone | 0.43 s |
| `chunk_frames` + `trajectory_object` (JSON + gzip level 6) | 1.95 s in a separate measurement (dominates `uploadSeconds`) |
| All uploaded objects | 9 objects, 939,249 B |
| Outcome | 300 inserted, 265 arrived, 35 running, 84 teleports, mean travel time 482.6 s |
The upload figure is chunking plus gzip plus local file writes. A PUT to S3 over the network is not
included and has not been measured.
Patch application with a rebuilt network (same machine, one run each, `fixtures/patch-sets/`):
`patchApplySeconds` 1.39 to 1.45 s for `twin-removal`, `lone-reversal` and `direction-and-signal` (plain
export, edit, rebuild, post-checks). `uploadSeconds` was 1.79 to 1.87 s there because
`candidate.net.xml.gz` is uploaded too.
## Test suite with the runner (tasks 18, 19), same machine
`DYNAMODB_LOCAL_ENDPOINT=http://127.0.0.1:18100 uv run pytest containers/sumo-runner`: **373 passed in
350.7 s**. Slowest by far: Property 2 (`test_property_2_applying_a_patch_set_twice_gives_identical_files`,
100 examples, each applies a patch set twice with the real `netconvert`) at 276 s in that run and 323 s
in an earlier solo run. Every other `sumo` test takes 1 to 7 s. Property 2 is the `sumo` job's CI cost.
In a 24-example sample of its generator, 20 patch sets rebuilt the network, 4 did not (no topology
change) and none failed.
## Sumo_Runner image (task 21), measured 2026-11-09
Host: Apple M5, macOS, Docker Engine 29.2.0 client / 29.8.2 server (Docker Desktop), buildx 0.37.2,
daemon architecture `aarch64`. The image is `linux/arm64` on an arm64 host: native, no emulation. This
is not a Fargate task. Base images are local-cached pulls; registry download time is not in the build time.
| Item | Measured |
|---|---|
| Command | `docker buildx build --platform linux/arm64 --build-arg SUMO_VERSION=1.28.0 -t simtj-sumo-runner:local -f containers/sumo-runner/Dockerfile --load .` |
| Build wall time, `--no-cache`, one run | 40.8 s (a cached rebuild after one `apt` line change: 38.6 s; not a cold figure) |
| Image size (`docker image inspect .Size`, uncompressed) | 1,303,254,001 B (about 1.30 GB). Compressed registry size not measured. |
| `scripts/test-image.sh simtj-sumo-runner:local` | 12 checks, all passed |
| Pin check | build with `SUMO_VERSION=1.27.0` fails in `check_sumo_pin.py` (exit 1); build without the argument fails (exit 2) |
Base images are pinned by digest (`python:3.12-slim-bookworm@sha256:935c3c5b...`, `uv 0.10.11@sha256:3472e43b...`).
Runtime apt packages: `tini` plus `libatomic1 libexpat1 libgl1 libx11-6 libxext6 libxrender1`. The first
build omitted the libraries and `test-image.sh` failed on them (the `eclipse-sumo` binaries link X11/GL, the
`osmium` wheel links expat); they were found with `ldd` and added.
Deviations: the realtime Python publisher (X-09) is not a workspace member, so it is not copied or
installed. `run`, `prepare-network` and `build-demand` ignore their arguments and have no `--help`;
`test-image.sh` therefore checks that each dispatch target is reached and fails by itself on the missing
job environment (not exit 64, no import error), not that `--help` prints usage.
### Zona Río baseline inside the image, Local_Runner_Mode, real SUMO
`docker run --entrypoint sh simtj-sumo-runner:local`, then `simtj_runner.cli build-inputs --fixture
/opt/simtj/fixtures/zona-rio --patch-set EMPTY --seed 42 --duration 3600` and `simtj_runner.cli local`,
as uid 10001, SUMO 1.28.0, one run, container filesystem (no volume).
| Item | Measured |
|---|---|
| Exit code (Runner_Exit_Code) | 0 |
| `local` wall time | 5.80 s (steps: versions 0.51, patch 0.03, reroute 0.92, simulation 2.03, metrics 0.02, upload 1.36) |
| Outputs | 9 objects plus `events.jsonl` and `run-item.json`; `resultManifestChecksum` recorded |
| Metrics | 265 vehicles arrived, `meanTravelTimeSeconds` 482.645, `totalDelaySeconds` 109,304.49, equal to the host figures above |
| Run item status | `RUNNING` by design: only the Finalizer (services/simulation) writes `SUCCEEDED` |
Memory inside the container was not measured.
## Not measured yet
Fargate task wall time, memory and cost, S3 upload time, compressed image size, and the
dev-environment run (task 22; it needs a human-approved deploy).

### Edge metrics (X-02), local, real SUMO, measured 2026-11-11
Zona Río baseline, seed 42, 3600 s, `local`, one run: 4.81 s wall, 179,863,552 B peak RSS,
simulation step 1,911 ms, metrics step 25 ms (includes parsing `edgedata.xml`), upload 1,254 ms.
`edge-metrics.json` is 62,338 B for 645 edges. Compare the table above (5.80 s in the image, 5.08 s
on the host before the change): one run each, so differences of this size are not attributed to the
`edgeData` output. Not measured: cost of `edgeData` on a larger network, Fargate figures.

## Overlapped trajectory upload, local, real SUMO (measured on the machine above, Apple M5, not Fargate)
`uv run python -m simtj_runner.cli local` over the Zona Río reference network and the 300-trip demand
fixture, seed 42, 3600 s, `SIMTJ_OVERLAP_UPLOAD=0` (sequential, the previous behaviour) against `=1`
(worker process tails `fcd.xml` during the simulation). Three runs of each, interleaved; `/usr/bin/time`
wall time includes the `uv run` start. Output is a local directory, so the PUT figure is a file write.
| Item | Sequential (3 runs) | Overlapped (3 runs) |
|---|---|---|
| Process wall time | 4.51, 4.42, 4.52 s | 4.17, 4.12, 4.06 s |
| Step `simulation` | 1,917 / 1,898 / 1,913 ms | 1,933 / 1,935 / 1,918 ms |
| Step `upload` (after SUMO exits) | 1,259 / 1,185 / 1,185 ms | 772 / 847 / 791 ms |
| Parse + convert + chunk (`traj_parse_total`) | 460 / 432 / 432 ms | 463 / 482 / 473 ms (in the worker, during SUMO) |
| JSON + gzip level 6 (`traj_encode_total`) | 779 / 734 / 735 ms | 728 / 774 / 735 ms |
| PUT (`traj_put_total`) | 1 ms | 1 ms |
| Objects | 1 chunk, 8 small objects | same |
The overlapped `simulation` step was higher in all three pairs: mean 1,929 ms against 1,909 ms
(+19 ms, +1.0 %). Three runs per mode are too few to attribute that to the worker, and it is not shown
to be noise either. These figures were taken before the review fixes of 2026-11-21 (done signal over
stdin, stale-file removal, no-progress deadline) and were not repeated afterwards. Gain is about 0.4 s of upload and about 0.35 s of wall time. It is small because
this fixture produces **one** chunk (141,214 frames fit under the cap): a chunk is only emitted once
the next timestep closes it, so the JSON + gzip of that chunk cannot start before SUMO exits. Only the
parse step is hidden. A run with many chunks (the Fargate runs wrote 58 objects) can hide encoding
too; that is not measured.
Output bytes: every trajectory chunk, `tripinfo.xml.gz`, `metrics.json`, `edge-metrics.json` and every
other object were byte-identical between modes. `stats.xml`, `summary.xml.gz` (SUMO wall-clock fields,
see above) and `manifest.json` (their checksums and `stageTimings`) differ between any two runs, as they
did before this change.
Phase logging added (`runner.step.finished`, steps `traj_parse`, `traj_encode`, `traj_put` per chunk with
`count` = chunk index, and `*_total`, `traj_drain` or `traj_sequential`, `upload_small`,
`upload_small_sum`) so the next Fargate run shows whether upload is CPU bound (encode and parse
dominate) or S3 bound (`traj_put_total` dominates).
Not measured: Fargate wall time, real S3 PUT latency, memory of the worker, behaviour with 2 vCPU
under a multi-chunk run.
