# Playback performance record

Every number below was **measured** by `pnpm --filter @simtj/web bench:playback` and is copied from its
output. Every performance target stays a **hypothesis** until it is measured on a GPU machine. All
numbers recorded so far come from a **software WebGL renderer (SwiftShader)**, so they are **not GPU numbers** and say nothing about how the
replay runs on a user's machine.

## Benchmark_Machine

The machine that produced the numbers in this file. It is a development laptop, not the intended
Benchmark_Machine: nobody has yet run the benchmark with a real GPU.

| Item                      | Value                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| CPU                       | Apple M5, 10 cores                                                                                 |
| GPU                       | present, **not used**: Chromium headless rendered with SwiftShader                                 |
| RAM                       | 16 GiB                                                                                             |
| OS                        | macOS, Darwin 25.6.0, arm64                                                                        |
| Browser                   | Chromium 156.0.8078.4 (Playwright 1.64.1, headless)                                                |
| WebGL renderer (unmasked) | `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)` |
| Rendering                 | **software**                                                                                       |
| Viewport                  | 1,920 × 1,080 at device pixel ratio 1                                                              |
| Base map                  | blank background style (no basemap tiles), so basemap cost is not in these numbers                 |
| Terrain                   | local SYNTHETIC raster-dem (Terrain-RGB slope), not Tijuana elevation                              |

- Commit: `e3e398d` plus uncommitted changes of the `feat/3d-playback-3` working tree (nothing is committed yet).
- Date: 2026-11-11 (the machine clock of the runs, UTC).
- Each row plays 60 s of wall time at speed 1 after the first chunk loaded. fps comes from an
  independent `requestAnimationFrame` loop recorded during those 60 s. JS heap is
  `performance.memory.usedJSHeapSize` (main thread only, GPU memory is not included), peak of the readings
  taken every 5 s. "Vehicles shown" is the Scene_Summary reading (smallest to largest); it is below the
  target whenever the 6.5 frame-rate fallback reduced the fleet.

## Commands

```bash
pnpm --filter @simtj/web bench:playback                         # synthetic fixture, 100 and 300 vehicles
SIMTJ_BENCH_SOURCE=real pnpm --filter @simtj/web bench:playback # committed real SUMO baseline
SIMTJ_BENCH_GPU=1 pnpm --filter @simtj/web bench:playback       # on the Benchmark_Machine, real GPU
```

The script builds the test build, starts `vite preview` and answers every request with `page.route`.
It asserts nothing about fps. The report prints the WebGL renderer and refuses to mark a hypothesis
"met" or "not met" while that renderer is a software one.

## Results: synthetic fixture (100 and 300 concurrent vehicles)

Fixture source: **SYNTHETIC** generator (`bench/synthetic-fixture.ts`, seed 20261031): 100 or 300
vehicles driving along the Zona Río roads fixture polylines, 120 s at 1 s samples, two chunks. It is
not SUMO output and not observed traffic. Software WebGL.

| Vehicles (target / shown) | Terrain | fps p50 | fps p5 | JS heap peak | First chunk | Decode max |
| ------------------------- | ------- | ------- | ------ | ------------ | ----------- | ---------- |
| 100 / 100-100             | off     | 59.9    | 59.9   | 26.9 MiB     | 142 ms      | 11.7 ms    |
| 100 / 25-100              | on      | 20.0    | 15.0   | 42.5 MiB     | 133 ms      | 8.3 ms     |
| 300 / 25-300              | off     | 59.9    | 30.0   | 59.8 MiB     | 135 ms      | 20.9 ms    |
| 300 / 25-39               | on      | 15.0    | 1.1    | 42.9 MiB     | 1620 ms     | 27.8 ms    |

## Results: committed real SUMO baseline

Fixture source: `services/simulation/fixtures/outputs/baseline-real` (real SUMO 1.28.0 output over
the Zona Río fixture, synthetic demand, SIMULATED). It never has more than 60 concurrent vehicles,
so it cannot give the 100 or 300 vehicle rows. The run plays its busiest minute (from 2,550 s, 56 to
59 vehicles). Software WebGL.

| Vehicles (target / shown) | Terrain | fps p50 | fps p5 | JS heap peak | First chunk | Decode max |
| ------------------------- | ------- | ------- | ------ | ------------ | ----------- | ---------- |
| n/a / 25-59               | off     | 59.9    | 20.0   | 40.2 MiB     | 1765 ms     | 106.9 ms   |
| n/a / 25-58               | on      | 20.0    | 8.6    | 52.4 MiB     | 185 ms      | 78.0 ms    |

## Road_Guard precompute (Requirement 30)

Observed in `packages/playback/src/road-guard.test.ts` on the Zona Río `roads.geojson` (3,027 edges, 1,464
drivable, 2,865 indexed segments, 870 junction areas, 14,928 grid-cell entries), Node v24.22.2,
darwin/arm64 (Apple M5), three runs, `performance.now()`:

| Step                                                                                             | Observed      |
| ------------------------------------------------------------------------------------------------ | ------------- |
| Build the index, once per roads document                                                         | 2.7 to 3.5 ms |
| Guard flags for 200 synthetic tracks of 400 frames (80,000 frames, driving along drivable edges) | 7.7 to 7.8 ms |

The 200 by 400 tracks are a synthetic workload, not a recorded run, and this is Node, not a browser. The
committed `baseline-real` chunk (300 vehicles, 141,214 frames) had 54 off-road frames (0.04 %) and 115
hidden segments (0.08 %) in `road-guard.real-run.test.ts`. Not measured: the cost inside a browser tab,
the extra frame time of the guard (there is none per frame, the flags are read), and memory of the flags
(two bytes per frame).

## Hypotheses

A status is "met" or "not met" only with a recorded number from a GPU renderer. None exists, so every
hypothesis is **not measured**. The software numbers are listed as evidence of what was observed, not as
a verdict.

| Hypothesis                                                          | Status       | Observed (software WebGL only)                                                                         |
| ------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------ |
| fps p50 ≥ 30 at 300 vehicles                                        | not measured | 59.9 (terrain off), 15.0 (terrain on)                                                                  |
| fps p5 ≥ 20 at 300 vehicles                                         | not measured | 30.0 (terrain off), 1.1 (terrain on)                                                                   |
| fps p50 ≥ 30 and p5 ≥ 20 at 300 vehicles with pedestrians on (A-33) | not measured | no pedestrian row has been run                                                                         |
| First chunk ≤ 3 s                                                   | not measured | 133 to 1,765 ms across the six rows, from a local route stub, not a network                            |
| Chunk decode ≤ 200 ms (A-07)                                        | not measured | 8.3 to 106.9 ms across the six rows                                                                    |
| `PREFETCH_WINDOW_SECONDS` = 60 (A-06)                               | not measured | not measured                                                                                           |
| `CHUNK_CACHE_CAPACITY` = 4 (A-06)                                   | not measured | not measured                                                                                           |
| `ENTRY_PITCH_DEGREES` = 60 (A-06)                                   | not measured | not measured                                                                                           |
| `FPS_FALLBACK_THRESHOLD` = 20 (A-06)                                | not measured | the fallback engaged and restored vehicles in these runs (shown below target), no verdict on the value |

### Ambient pedestrians (Requirement 23, A-33): not measured

The benchmark grid is now vehicles {100, 300} x terrain {off, on} x pedestrians {off, on at
`MAX_AMBIENT_PEDESTRIANS`}, and the report has a Pedestrians column. **No pedestrian row has been run.**
The code is written and unit-tested; the measurement is a human run on the Benchmark_Machine
(`pnpm --filter @simtj/web bench:playback`). Until then every cell below is "not measured".

| Vehicles | Terrain | Pedestrians | fps p50      | fps p5       | JS heap peak | Figures      |
| -------- | ------- | ----------- | ------------ | ------------ | ------------ | ------------ |
| 100      | off     | on          | not measured | not measured | not measured | not measured |
| 100      | on      | on          | not measured | not measured | not measured | not measured |
| 300      | off     | on          | not measured | not measured | not measured | not measured |
| 300      | on      | on          | not measured | not measured | not measured | not measured |

#### Sidewalk plan (P-1, Requirements 23.5, 23.18): not measured

Figures now walk the lines of `sidewalks.geojson` when the network revision has them, and the offset
roads centerlines (A-34) otherwise. The benchmark above still builds its plan from the roads fixture, so
it exercises only the centerline fallback, and even that row has not been run. **No row has been run
with the sidewalk plan**, and the benchmark was not run for this change. The sidewalk lines are
longer-tailed than the road edges (1,333 lines in the Zona Río reference, 1,089 of them derived offsets),
so the frame cost is not inferred from the fallback rows. A human re-measures on the Benchmark_Machine
(task 46.9).

| Vehicles | Terrain | Plan      | Pedestrians | fps p50      | fps p5       | JS heap peak | Figures      |
| -------- | ------- | --------- | ----------- | ------------ | ------------ | ------------ | ------------ |
| 100      | off     | sidewalks | on          | not measured | not measured | not measured | not measured |
| 100      | on      | sidewalks | on          | not measured | not measured | not measured | not measured |
| 300      | off     | sidewalks | on          | not measured | not measured | not measured | not measured |
| 300      | on      | sidewalks | on          | not measured | not measured | not measured | not measured |

The smoothed vehicle heading (Requirement 21 criterion 21) is on by default. The layer has a
`setSmoothHeading` switch. A human measures its cost by running the benchmark twice, once with
`SIMTJ_BENCH_SMOOTH_HEADING=0` (raw heading, rows are labelled "(raw heading)") and once without. Neither
run has been taken, so the cost is not measured. If a human run records an fps failure, switch the
default to the raw heading.

## 3D models (ADR-014, Requirements 24 and 25): not measured

Vehicles, people and the dog are drawn from glTF models (task 47). **No benchmark row has been run
with the models**, and the benchmark was not run for this change. The grid gains a `Models` column
(`models`, or `boxes` with `SIMTJ_BENCH_MODELS=0`, read by the test build through `?models=0`), so a
human can measure the models' cost by comparing two runs (task 47.12).

| Vehicles | Terrain | Pedestrians  | Models | fps p50      | fps p5       | JS heap peak | Model load   |
| -------- | ------- | ------------ | ------ | ------------ | ------------ | ------------ | ------------ |
| 100      | off     | off          | models | not measured | not measured | not measured | not measured |
| 300      | off     | off          | models | not measured | not measured | not measured | not measured |
| 300      | on      | off          | models | not measured | not measured | not measured | not measured |
| 100      | off     | on (600 cap) | models | not measured | not measured | not measured | not measured |
| 300      | off     | on (600 cap) | models | not measured | not measured | not measured | not measured |
| 300      | on      | on (600 cap) | models | not measured | not measured | not measured | not measured |

Observed in the browser tests, not benchmark numbers (Chromium headless, SwiftShader software WebGL,
Apple M-series laptop, local Vite server, committed `baseline-real` fixture at 2,600 s, 2026-11-22):

| What                                               | Before (boxes, plain figures) | With models                                   |
| -------------------------------------------------- | ----------------------------- | --------------------------------------------- |
| Vehicle draw calls, 59 vehicles in 2 classes       | 2 (one per class)             | 17 (one per drawn variant)                    |
| Pedestrian draw calls, street view, 3 people 1 dog | 3                             | 23 (variants × material slots + leash)        |
| Vehicle model load (30 variants, 29 files)         | n/a                           | 682 to 708 ms                                 |
| People and dog load (12 people + dog, 13 files)    | n/a                           | 75 to 77 ms (files cached by the test server) |

Draw calls are bounded by the variants, not the counts: at most 30 vehicle calls (one per variant), and
at most about 7 per person variant (one per textured slot) × 12 + 1 dog + 1 leash for the figures.
Bone textures (computed, not measured): 151,671 bytes per person on average, about 1.8 MB for a run's
12, 76,800 bytes for the dog.

Bytes (production `vite build`, measured 2026-11-22): the `playback` JavaScript chunk grows from
683,625 to 826,321 bytes (179,704 to 218,261 gzip), for GLTFLoader and the generated catalogues. The
models are separate hashed files fetched on demand: vehicles 3,349,036 bytes (29 files, loaded when 3D
playback opens), people 16,182,936 bytes (28 files, a run loads its 12 when the pedestrian toggle
turns on), dog 117,280 bytes. None of them is fetched at app start.

## Sky, light and hillshade: not measured

**Not measured.** The sky and fog (`setSky`), the scene light (`setLight`), the terrain hillshade
layer (`terrain/atmosphere.ts`) and the height-tinted building colour add GPU work per frame, and
no benchmark has been run with them on. No fps, frame time or memory figure is claimed for them. The
fps and memory rows above predate them and do not include their cost. A human measures this on the
Benchmark_Machine with a real GPU and fills this section in.

**3D buildings (not measured).** The `simtj-pb-buildings` fill-extrusion layer is now on by default
(a Buildings switch in the Scene layers list turns it off). Extruded footprints cost GPU time per
frame and tile memory that grows with building density and zoom. No fps, frame time or memory figure
exists for the default-on case, and none is claimed. `fill-extrusion-opacity` stays at 0.85, which
makes the layer translucent and so more expensive than an opaque one. Measure with the Buildings
switch on and off on the Benchmark_Machine before calling any hypothesis met.

**Terrain, fog, haze and status chip (not measured).** Terrain and its hillshade are now on by
default whenever the terrain source exists (the Terrain button turns them off). Terrain adds a DEM
tile fetch, per-vertex elevation and, with it on, drapes every layer through terrain tiles; the
vehicle, pedestrian and congestion layers also sample elevation per frame. Sky fog (MapLibre draws it
only over terrain and only from pitch 60) and the `SceneHaze` gradient overlay add a small fragment
cost; the status chip polls `map.loaded()` twice a second. No fps, frame time or memory figure exists
for terrain on versus off with these, and none is claimed. Measure terrain on and off with the
benchmark's terrain modes on the Benchmark_Machine.

## Lighting and shadows (P2, not started)

| Item                            | Status       | Evidence                                                                                            |
| ------------------------------- | ------------ | --------------------------------------------------------------------------------------------------- |
| Headroom exists at 300 vehicles | not measured | no number; terrain on at 300 vehicles already measured 15.0 fps p50 on software WebGL (table above) |

No lighting or shadow work starts until a measured number on the Benchmark_Machine shows headroom (A-30,
Requirement 21 criterion 23). The default stays off.

## What the numbers do and do not show

- Software rasterization of a 1,920 × 1,080 frame dominates; terrain on cost the most. The rows say
  nothing about a GPU.
- With terrain on, the runs recorded the 6.5 fallback shrinking the fleet, so the "300" terrain-on row
  was not 300 visible vehicles for the whole minute. Compare the shown column.
- Variation between rows of the same target is large and unexplained (one 300-vehicle run: 25-300
  vehicles shown, another 25-39). One run per row was taken; no repeat statistics exist.
- A human still needs to run the benchmark on a machine with a real GPU and replace the "not measured"
  statuses with "met" or "not met" from that output.

## Defects found by the benchmark

- The frame-rate fallback never restored vehicles: the Playback_Loop trimmed its frame history to
  exactly the 5 s window, so the detail model never saw a full window. Fixed by keeping one extra second
  of history (`controls/playback-loop.ts`), covered by a test in `controls/controls.test.tsx`. The
  results above are from after the fix.

## Replay 2D

**Not measured.** No Replay 2D benchmark has been run. This section states no vehicle capacity for
Replay 2D; the icon sizes, the icon-to-circle zoom (`ICON_MIN_ZOOM` 15) and the circle radii in
`layers2d/constants-2d.ts` are hypotheses (A-20), not results.

- Benchmark_Machine: not recorded (CPU, GPU, RAM, OS, browser, WebGL renderer and viewport are filled in from the report).
- Commit: not recorded.
- Date: not recorded.
- Command (a human runs it on the Benchmark_Machine with a real GPU; agents write and unit-test it but do not run it):
  `pnpm --filter @simtj/web bench:playback -- --view 2d`
  (needs the shell's replay route, X-12 and X-13; `SIMTJ_BENCH_REPLAY_URL` overrides the path).
- Fixture source: SYNTHETIC generator (`bench/synthetic-fixture.ts`, seed 20261031), 1,000 or 5,000
  vehicles, never committed. Not SUMO output and not observed traffic. Blank base map.
- Each row plays 60 s of wall time at speed 1. Icon mode runs at zoom 16, circle mode at zoom 13.
  "Update" is the per-frame time of the Interpolator, `buildReplayFeatures` and `setData`.

| Vehicles | Mode   | fps p50      | fps p5       | Update p50   | Update p95   | JS heap peak | First chunk  |
| -------- | ------ | ------------ | ------------ | ------------ | ------------ | ------------ | ------------ |
| 1,000    | icon   | not measured | not measured | not measured | not measured | not measured | not measured |
| 1,000    | circle | not measured | not measured | not measured | not measured | not measured | not measured |
| 5,000    | icon   | not measured | not measured | not measured | not measured | not measured | not measured |
| 5,000    | circle | not measured | not measured | not measured | not measured | not measured | not measured |

| Replay 2D hypothesis                        | Status       | Evidence     |
| ------------------------------------------- | ------------ | ------------ |
| fps p50 ≥ 30 at 1,000 vehicles, icon mode   | not measured | not measured |
| fps p5 ≥ 20 at 1,000 vehicles, icon mode    | not measured | not measured |
| fps p50 ≥ 30 at 5,000 vehicles, circle mode | not measured | not measured |
