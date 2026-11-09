# Gate G2 evidence — `synthetic-demand` (tasks 15.1–15.3 and 16)

Recorded 2026-11-08 by `geo-agent`. Every number below was observed in the runs described here.
Nothing in this file is a cloud, Fargate or container run: all builds are local, with the
`eclipse-sumo` wheel.

## Environment

| Item | Value |
|---|---|
| Machine | Apple M5, macOS 26.6.2, `uname -m` = **arm64** |
| Python | 3.12.13 (uv-managed) |
| Node / pnpm | Node 24 (`/opt/homebrew/opt/node@24`), pnpm 11.28.9 |
| SUMO (wheel) | `eclipse-sumo` 1.28.0: `od2trips --version` → `Eclipse SUMO od2trips 1.28.0`, `duarouter` → `1.28.0`; `sumolib` 1.28.0 |
| SUMO (image) | **None.** `containers/sumo-runner` has no Dockerfile and no `build-demand` entrypoint yet (X-04). Not measured. |
| Build architecture | arm64 only. **x86_64 is unverified** (R-C): no x86_64 build was run, so the committed `CHECKSUMS` are claimed for arm64 + SUMO 1.28.0 only. |

## Clean clone and overlay (stated explicitly)

The gate ran on a fresh clone, not on the working tree:

1. `git clone` of the local repository at HEAD `7b0825eb9dcdb22383e8d0f58da7825b9ddbedae` into
   `/tmp/g2final.XYBMCe/repo`.
2. **Overlay of the uncommitted work:** `git diff HEAD --binary` (64 tracked files changed, 18,503
   patch lines, sha256 `0d0ec700…81223`) applied with `git apply`, then the 161 untracked,
   non-ignored files (`git ls-files -o --exclude-standard`) copied with `rsync`. Git-ignored files
   were **not** copied, so the clone has exactly what a commit of the current tree would carry.
3. `git status --short` of the clone was identical to the working tree's.
4. No `.hypothesis/` database in the clone, and `-p no:cacheprovider` on every pytest run.

Nothing was committed and no branch was created in the user's repository.

## Task 16 checks (all on the clean clone)

| Command | Exit | Result | Wall time |
|---|---|---|---|
| `uv sync --locked` | 0 | lock satisfied | 0.21 s (`real`, warm uv cache) |
| `uv run pytest` | 0 | **13393 passed**, 0 failed, 0 skipped reported | 415.80 s (pytest), 417.61 s `real` |
| `uv run pytest packages/demand -m sumo` | 0 | **15 passed**, 489 deselected | 311.34 s (pytest), 311.64 s `real` |
| `uv run ruff check .` | 0 | All checks passed | — |
| `uv run ruff format --check .` | 0 | 186 files already formatted | — |
| `uv run simtj-demand rebuild-fixture --check` | 0 | `OK all five checksums match CHECKSUMS`; 300 requested, 300 routed, 0 unroutable; `durationMs` 745 | 1.27 s `real` |

**Seeded fixture rebuilt with identical checksums.** `rebuild-fixture --check` rebuilt
`demand-fixture-zona-rio-v1` with the real `od2trips` and `duarouter` and matched every one of the
five `CHECKSUMS` entries. Independently, `shasum -a 256` over the five committed files reproduces
`CHECKSUMS` byte for byte:

```
sha256:111e52603b200bb5b1c343f50c6c18d8ac6ba1138a3d92ba9c0afc968090e6b1  manifest.json
sha256:8ebf98b4b2b923050f6fdddd9da5bc5393421b54cf18fe8a1df6cbed40ab01dc  od-inputs.json
sha256:c6a4ee09b23aa7d3273baf04a88ad627071459123b0bc645d725b9e5b283b19a  routes.rou.xml
sha256:c442cea98b6ef074e0b6bdc3cca87eeea82345a047029fee3a74e2ba8d98c2d0  trips.trips.xml
sha256:5d8a2bc3f9de2d6b7187b26f7b3bcef962a17e9d87fab802febf3801aa3422be  vtypes.add.xml
```

### Per-property and per-build times (clean clone, `-m sumo` run, single run each)

| Test | Call time (s) |
|---|---|
| Property 2 (`run_build`, 2 builds per example) | 116.40 |
| Property 1 (2 `build_artifacts` per example) | 73.79 |
| Property 7 | 38.84 |
| Property 4 | 38.77 |
| Property 5 | 35.57 |
| `test_two_processes_build_identical_artifacts` | 2.11 |
| `test_rebuild_fixture_check_matches_every_committed_checksum` | 0.82 |
| `test_real_build_on_the_fixture_network` (one build) | 0.60 |

Derived per-build estimate: Property 1 ≈ 0.37 s per `build_artifacts` (73.79 s / 200 nominal
builds); Property 5 ≈ 0.36 s. These are wall time divided by the nominal example count and
include generation and assertions. The fixture CLI build was 1.27 s `real` including `uv run`
start-up (745 ms `durationMs` inside `run_build`). In the full-suite run the same properties took
108.08 / 76.16 / 39.08 / 39.38 / 36.75 s. Earlier working-tree figures are in `PERFORMANCE.md`.

### Fixture size

Five demand files plus `CHECKSUMS`: **220,757 bytes** (below the 1 MB limit of 8.4). Whole
`fixtures/zona-rio/demand/` directory including `README.md` and `ATTRIBUTION.md`: 224,710 bytes.
`fixtures/zona-rio/SHA256SUMS` lists 0 `demand/` paths.

### CI property seeds

The `ci` profile in the root `conftest.py` sets `derandomize=True` and `database=None`, so every
property runs with Hypothesis's fixed per-test derandomized seed, 100 examples, and the same
inputs on every CI run. There are no explicit seed numbers to report. No CI job was run. The
local stand-in for the CI profile is in "CI-profile run" below.

## Defects found by the clean clone, and what was changed

The first clean-clone run (`/tmp/g2clone.OiAeHA`, before the fixes) failed with
`6 failed, 13382 passed, 4 errors`. A second one (`/tmp/g2clone2.5DK5bL`) failed with
`1 failed, 13390 passed`. Both were real defects that the working tree had hidden. No test was
weakened, skipped or deleted, and no `@settings` or `max_examples` was added.

1. **Lane-permission network was git-ignored.**
   `packages/demand/src/simtj_demand/testdata/lane-permissions.net.xml` matched `*.net.xml` in
   `.gitignore` and was never going to be committed, so 6 tests failed and 4 errored in the clone.
   Moved to `packages/demand/src/simtj_demand/fixtures/lane-permissions.net.xml`, which the
   `!**/fixtures/**/*.net.xml` allowlist commits. References updated in `test_routability.py`,
   `test_cli.py`, `tasks.md` (5.5) and `design.md` ("Lane permissions"). `.gitignore` is not
   owned by this agent and was not touched.
2. **Property 2 tripped `filter_too_much`** (9 inputs kept, 50 filtered, seed
   `244185961735439655091816686807901186092`). With the 0.02 `maxUnroutableFraction` default most
   generated cases ended `FAILED` and were discarded with `assume`. It passed in the working tree
   only because a local example database existed. Fix: the Property 2 test world sets
   `max_unroutable_fraction=1.0`. Property 2 checks seeds, checksums and labels, not the R-G
   threshold (Property 10 covers that). The assertions are unchanged, and more cases now reach
   them. `DEMAND_EMPTY` and the trip-ID cap are still discarded.
3. **Property 3 counterexample: a real builder bug.** `sliceShares = [1.1]` (one slice, factor
   1.1) was rejected only at `/timeProfile/sliceShares/0` (`OUT_OF_RANGE`, share above
   `MAX_SLICE_SHARE`). Requirement 11.10 requires `/timeProfile/sliceShares` for shares that do
   not sum to 1, and that check lives in layer 2, which never runs once the schema fails. This is
   the same pattern as the Property 16 find below. Fix: `request._slice_share_defect` adds the 11.10
   issue next to the schema issues. The counterexample is committed as
   `test_share_above_one_still_reports_the_sum_defect_at_slice_shares`, plus a negative example.
   The `@reproduce_failure` blob now gives `DidNotReproduce`, which means it passes.

## Earlier findings carried into this gate

- **Fixture gateway edge dropped.** The first fixture input set used Otay gateway `157317899#1`
  as a source. It lies outside the passenger/truck strongly connected component of the fixture
  network, so 16 of 300 trips (5.3 %) were unroutable and the build failed with
  `DEMAND_UNROUTABLE_THRESHOLD` against the unchanged 0.02 limit (R-G). The limit was kept, the
  edge was dropped from `trafficInputs`, and the committed build routes 300 of 300.
- **DC-28, strict xfail removed.** The shared draft fixtures `valid` and `zone-has-no-sink` had
  `trafficInputs: []` and relied on zone-set lists for a Surrounding_Zone, which D-14 / 13.5 do not
  allow. Those draft cases carried a strict xfail until `contracts-agent` fixed the fixtures
  (DC-28, `packages/contracts/DECISIONS.md`), and the xfail was removed afterwards. The record
  of that marker comes from the earlier session; it is not in git history, because none of this
  work is committed. Verified now: `grep xfail` finds no marker under `packages/`, the root
  `conftest.py` or `pyproject.toml`, and every draft case of
  `test_orchestrator.py::test_builder_expectation_of_every_demand_draft_fixture` and
  `test_request.py::test_demand_draft_fixture_schema_expectation` passes. The DC-28 fixture
  change is still **uncommitted** and lives in the overlay.
- **Property 16 find.** The `DemandRequest` contract runs its OD_Key uniqueness refinement only
  when the field-level rules pass, so a request with a `bus` cell or a negative volume lost its
  `DUPLICATE` entries, against 11.16 ("an entry for every defect"). The builder compensates in
  `request._duplicate_od_keys`. The counterexample is committed as
  `test_duplicate_od_key_is_reported_next_to_a_bus_cell_and_a_field_defect`. The contract itself
  is unchanged. Whether the contract should run the refinement regardless is a `data-contracts`
  question, filed under X-01.

## Tasks 15.1–15.3 delivered

- **15.1** `testing/log_guard.py` + autouse fixture and `pytest_runtest_makereport` hook in the
  package `conftest.py`. Every `JsonLogger.log` and FAKE `CapturingLogger.log` call is recorded,
  `capsys` tests included, and so is each test's captured stdout and stderr. A test fails on
  `X-Amz-Signature`, `Eclipse SUMO`, OD structure markers (`odMatrix`, `vehiclesPerHour`,
  `originZoneId`, `destinationZoneId`) or a catalogue line with a field outside the closed set.
  Assumption: OD *values* are bare integers like `60`, and a substring scan for them gives false
  positives on every `durationMs`, so the check matches the OD structure instead. A manual negative
  run (temporary file, deleted afterwards) confirmed all four leak kinds fail and a clean `print`
  passes. Unit tests are in `test_log_guard.py`. Limitation: output a test reads itself through
  `capsys` is consumed there and not rescanned. Logger calls inside those tests are still covered.
- **15.2** `test_static.py`: `build_artifacts` and `run_build` take no parameter containing
  `patch`, `scenario`, `intervention` or `operation`. Neither do the `JobInput` and `DemandRequest`
  fields. No production module imports or calls `scenario_interventions_key`,
  `scenario_manifest_key` or `_scenario_version_key`. The detectors have their own positive and
  negative tests.
- **15.3** `packages/demand/README.md`: public API, CLI, synthetic-label rule, SD-12/X-04 load order
  and measured times, with unmeasured targets labeled "hypothesis".

## Root TypeScript checks (not in task 16's list, run on request, same clean clone)

| Command | Exit | Result |
|---|---|---|
| `pnpm install --frozen-lockfile` | 0 | 2.40 s |
| `pnpm build` | 0 | 10.78 s |
| `pnpm lint` | **1** | `WS-PBT packages/contracts/src/demand/demand-pointer.test.ts:105/127/144: property run-count/seed override 'numRuns' is not allowed (Requirement 7.10)` |
| `pnpm typecheck` (after build, CI order) | 0 | first attempt before `pnpm build` exited 2 (`@simtj/contracts` unresolved, no `dist/`). CI runs build first |
| `pnpm test` (after build, CI order) | 0 | first attempt before build exited 1 for the same reason; after build: contracts 1456, geospatial 139, services/api 604, infrastructure/cdk 984 tests passed, other workspaces 1 each |
| `pnpm --filter @simtj/contracts check:generated` | 0 | — |
| `pnpm format:check` | **1** | script does not exist in root `package.json` (`tech.md` lists it). `pnpm exec prettier --check .` exits 1: 124 files (63 `infrastructure/cdk`, 54 `packages/contracts`, 5 `packages/geospatial`, 2 `scripts`) |

The `pnpm lint` failure is in `contracts-agent`'s uncommitted `demand-pointer.test.ts` (X-01
work), outside this agent's paths and outside task 16's list. It must be fixed before that
contracts PR merges.

## CI-profile run

`CI=1 uv run pytest packages/demand -q -p no:cacheprovider` on the clean clone loads the `ci`
profile (derandomized, `database=None`). Exit 0, **504 passed** in 307.00 s (307.36 s `real`).
Property 2 took 115.19 s, Property 1 68.13 s, Property 4 36.78 s, Property 5 36.35 s and
Property 7 36.15 s. This is a local stand-in for the profile. It is not a GitHub Actions run.

## Open Request_Register rows and contract gaps

| ID | Status at this gate | What is still open |
|---|---|---|
| X-01 | Open, uncommitted | `DemandPointer`, `DemandOdInputs`, `PerClassCounts` and the draft cases exist in the working tree only (contracts PR not merged); `pnpm lint` fails on it. The Property 16 refinement-skip question is still to be raised. |
| X-02 | **Open** (IR-010) | `demand-build-task` has no `s3:DeleteObject` on `projects/*/demand/*` (only Get/Put). `LIMITS_PARAMETER_PREFIX` is not set on the task. No Choice on `$.Containers[0].ExitCode` was found in `infrastructure/cdk/lib`. |
| X-03 | **Open** (IR-011) | `orphan-sweeper` deletes on `networkRevision`, `zoneSet`, `scenarioVersion` only, not `demand`. |
| X-04 | **Open** | No SUMO image, no `build-demand` entrypoint, no run-time `vtypes.add.xml` load order, image SUMO version unknown. |
| X-05 | Open (optional) | No `assumptions.toolOptions`. |
| X-06 | Partly closed | `SHA256SUMS` lists no `demand/` path (test passes). The `DEMANDFP#` claim item and the "no GSI1 on FAILED pointers" rule are not in `docs/DATA_MODEL.md` or the geospatial-persistence item table. |
| X-07 | Closed except the optional CI job | `deadline=None` in both profiles, `sumo` marker registered, `sumolib`/`boto3`/`python-ulid` pinned and locked (all uncommitted root-manifest changes). There is no separate `-m sumo` CI job. `uv run pytest` runs the SUMO tests. |
| X-11 | Closed in infra code | A-48: `demand-build-task` has `dynamodb:ConditionCheckItem` on projects with `LeadingKeys PROJECT#*`. Builder side is implemented and tested. |
| R-C | Open | x86_64 checksums unverified. |

## Tests not run, with blockers

- Cloud integration tests of design "Integration" (`POST /demand-builds` in `dev`, repeated-request
  reuse, real S3 `If-None-Match`, forced task kill): need deployed infrastructure and
  credentials. Human-run, not tasks here.
- Fixture rebuild inside the ARM64 SUMO image (R-B): blocked by X-04 (no image).
- x86_64 rebuild (R-C): no x86_64 machine or CI run used.
- GitHub Actions CI: not run. The local `CI=1` run stands in for the profile only.

## Other notes

- `docs/SPEC_PROGRESS.md` (uncommitted, not edited here) already says "gate G2 passed". That was
  written before this run. The two clean-clone failures above show it was not true at the time.
- All demand in this package and fixture is **synthetic** (`SYNTHETIC_DEMAND`), never observed.
