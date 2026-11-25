# Overlapped trajectory upload for the SUMO runner

The runner used to parse, project, chunk, encode and upload `fcd.xml` on one thread after SUMO exited. This change starts a niced child process (`trajectory_worker`) before the simulation. The child tails `fcd.xml`, cuts it at complete `<timestep>` elements, and runs the same `chunk_frames` → `trajectory_object` code as before. It streams framed gzip chunks over a pipe to the runner, which uploads them on four PUT threads. If anything about the overlapped result is in doubt, `finish` returns `None` and the runner re-runs the original sequential path over the finished file, relying on the "412 with an equal checksum is accepted" rule for chunks that were already written. `OrderedUploader` becomes thread-safe and gains `put_concurrent` for the small objects. Phase timing logs are added on both paths.

Watch for: the fallback re-put needs an `s3:GetObject` that the `sumo-task` role does not have, so on Fargate any fallback after the first overlapped chunk exits `6` (likely). A reused work directory with a leftover `fcd.complete` makes the overlap accept the previous run's trajectories as this run's (confirmed with a local probe). The documented upload order in the simulation-lifecycle design is no longer what the code does.

**Verdict**: NEEDS_CHANGES (request changes; the blocking fix is small)

## High-level view

The byte-identity design holds up. The worker calls the same conversion and chunking functions as the sequential path, `iter_fcd` and the tailer share one `iterparse` event loop, and the tailer only accepts the stream once it has read past `is_done()` to EOF and found `</fcd-export>` right after a complete timestep. A truncated or still-buffered file therefore fails closed. The property test that writes the file in arbitrary byte pieces at small frame and vehicle caps, and the local real-SUMO comparison in PERFORMANCE.md, are good evidence that the overlapped objects match the sequential ones.

The fallback is the weak point. It re-puts every chunk the overlap already wrote and expects the `412` branch of `OrderedUploader._write` to `GET` the existing object and compare checksums. The runner's IAM grant on run outputs is `PutObject` only, so in a deployed environment that `GET` is denied and the run fails with `UPLOAD_FAILED` instead of falling back. This happens on exactly the paths the fallback exists for: a worker crash mid-run, a failed chunk PUT, a non-zero worker exit after the end frame. The uploader already knows in memory which keys it wrote and with which checksum, so it does not need the `GET`.

The overlap trusts whatever `fcd.xml` and `fcd.complete` it finds in the work directory. `execute_run` uses `mkdir(exist_ok=True)` and nothing removes either file before the worker starts. In a fresh Fargate task that cannot happen, but in a reused local work directory the worker can finish reading a stale, complete file before SUMO truncates it, and `finish` accepts that result.

Lifecycle handling has gaps at the edges. The worker has no drain deadline, so a hung worker ends in the run's wall-clock timeout rather than a fallback. A failure to start the worker crashes the run with exit `1`. The new "manifest refuses while a put is in flight" guard has a check-then-act window. The `traj_fallback` log line carries no reason, which matters because the stated goal of the logs is diagnosing the next Fargate run.

Two process consequences need recording. Chunks are now written during `RUNNING`, out of index order, and before `metrics.json`. The design's upload order list no longer describes the code, and a cancel or failure during the simulation now leaves chunk objects under `outputs/` that no sweeper removes. PERFORMANCE.md is honest that Fargate, real S3, worker memory and multi-chunk behaviour are not measured. It does overstate one result: it calls the simulation step "unchanged within noise" when the overlapped run was slower in all three pairs.

<details>
<summary>Issues (16)</summary>

1. **Fallback re-put needs a denied `GetObject`** (blocking, likely) — `upload.py:84-96` with `permissions.ts:1303-1318`. Skip the write in `OrderedUploader` when the key is already in `_checksums` with an equal checksum, fail with exit 6 when it differs, and test with a store whose `get` raises.
2. **Stale `fcd.complete`/`fcd.xml` accepted as this run's trajectories** (should-fix, confirmed) — `trajectory_upload.py:187-204`, `pipeline.py:298`. Unlink both files before `Popen`, and signal "done" over the worker's stdin instead of with a file marker.
3. **Design upload order is out of date** (should-fix, confirmed) — `.kiro/specs/simulation-lifecycle/design.md:669` still lists `metrics.json` first and the chunks in index order. Update it in this PR, since the simulation-agent owns both the spec and the code.
4. **Stranded chunk objects on cancel or failure during the simulation** (should-fix, confirmed) — chunks are now written while the run is `RUNNING`, and the orphan sweeper does not cover `runOutputs`. Document this in the design, or record a cleanup decision.
5. **No drain deadline for the worker** (should-fix, confirmed) — `trajectory_upload.py:258-259` waits until the run's wall-clock limit. Add a no-progress deadline after `signal_done` that kills the worker and falls back.
6. **Worker left running on the `proc.wait` timeout** (should-fix, confirmed) — `trajectory_upload.py:275-280` sets `code = -1` but does not kill the worker, so it competes with the sequential fallback. Kill it before returning `None`.
7. **Worker start or `signal_done` failure crashes the run** (should-fix, confirmed) — `pipeline.py:542/551`, `trajectory_upload.py:187-204`. Catch `OSError` (including `BrokenPipeError` on the stdin write), abort the overlap and continue sequentially.
8. **`put_manifest` guard has a check-then-act window** (should-fix, confirmed, not reachable from the current pipeline) — `upload.py:155-170`. Set a "manifest pending" flag in the same critical section as the in-flight check, and make `put` refuse once it is set.
9. **`traj_fallback` has no reason** (should-fix, confirmed) — `pipeline.py:580`, with the worker's stderr sent to DEVNULL. Return and log a fixed reason code (worker exit, tail incomplete, PUT failed, index mismatch, wait timeout).
10. **Fallback-after-partial-overlap is untested** (should-fix, confirmed) — no test has the overlap write chunks and the sequential path re-put them, with `GET` allowed or denied. Add both.
11. **Untested failure branches** (should-fix, confirmed) — no tests for an end-count or index mismatch, the `proc.wait` timeout, start failure, a stale work dir, SIGTERM with PUTs in flight, or a BOM or comment between timesteps. Add example tests.
12. **New properties not traced to the design** (should-fix, confirmed) — the two Hypothesis tests do not carry `Property N` / `Validates: Requirements X.Y`, and design.md has no entry for them (testing.md). Add both.
13. **PERFORMANCE.md overstates "unchanged within noise"** (should-fix, confirmed) — the overlapped `simulation` step is higher in all three pairs (mean 1,929 vs 1,909 ms, +1.0 %, ranges disjoint). Reword as "1 % higher in all three runs, n = 3 too small to attribute".
14. **SIGTERM logged as a fallback** (nit, confirmed) — `trajectory_upload.py:271` catches `RunTerminated` from a PUT future as a PUT failure. Call `control.check()` before returning `None`.
15. **`SIMTJ_OVERLAP_UPLOAD` parsing and placement** (nit, confirmed) — any value except `"0"` enables the overlap, the variable is read with `os.environ` in `_execute` instead of in task/context parsing, and it is undocumented. Parse it strictly in `task.py`/`RunContext` and document it.
16. **Wall-clock assertion and over-released semaphore** (nit, confirmed) — `test_overlap_upload.py:434` asserts `< 5` s, which testing.md forbids. `abort` (`trajectory_upload.py:310-314`) over-releases a `BoundedSemaphore` that PUT threads still hold, so they raise `ValueError` in `finally`. Drop the timing assertion and use a stop-aware acquire.

</details>

<details>
<summary>Details</summary>

### Fallback re-puts depend on an S3 read the runner cannot make

`finish` returns `None` whenever the overlapped result is untrusted, and the pipeline then runs `upload_trajectories_sequential` over the same keys. The comment at `pipeline.py:577-579` and the module docstring of `trajectory_upload.py` both rest on the `412` rule. That rule lives in `OrderedUploader._write`:

```python
except ObjectExists:
    try:
        existing = self._store.get(key)
    except Exception:  # any read failure is exit 6
        raise _upload_failure() from None
```

The `sumo-task` grants in `infrastructure/cdk/lib/permissions.ts:1303-1318` are `s3:GetObject` on the input patterns (`networkRevision`, `scenarioVersion`, `demand`, `runInputs`) and `s3:PutObject` on `runOutputs`. There is no read on `projects/*/runs/*/outputs/*`. `PutObject` with `If-None-Match: *` returns `412` on an existing key, the follow-up `GET` is denied, and the run exits `6` `UPLOAD_FAILED`.

Before this change the `412` branch was a rare edge, reached only when botocore retried a PUT that had already landed. Now it is the designed recovery path. Every fallback in which at least one overlapped chunk was already written fails in a deployed environment: a worker crash after chunk 1, one failed chunk PUT, a worker that exits non-zero after its end frame, or a `proc.wait` timeout. The run fails closed, so no wrong data is published. But the change's contract, "falls back to the original sequential path", does not hold on Fargate, and runs that would have succeeded before now fail. Every test uses `RecordingStore` or the local store, and both allow `get`, so the suite cannot see this. Confidence is **likely**: the missing grant is confirmed, and the S3 response sequence is standard behaviour that has not been exercised against the deployed role.

The cleanest fix needs no IAM change. `OrderedUploader` already records the checksum of every key it wrote in this process. In `put`, if `key in self._checksums`, compare checksums in memory. Return without a PUT when they are equal, and raise `_upload_failure()` when they differ. That keeps the existing `412`→`GET` path for cross-process retries and makes the in-process fallback independent of S3 reads. It also turns the stale-chunk case into a deterministic exit 6 without a network round trip. Granting `s3:GetObject` on `runOutputs` to `sumo-task` would also work, but it widens the role and needs an infra-agent request. Either way, add a test whose store's `get` raises.

### What the tailer guarantees, and the stale work directory it trusts

The tailing cases in the brief (partial writes, SUMO buffering, the final timestep, empty `<timestep .../>`, BOM and declaration, the closing tag, SUMO killed mid-write) all fail closed. `FcdTail.finish` requires exactly `</fcd-export>` after the last complete timestep, and SUMO writes that tag only on close, which `engine.run` waits for before `signal_done`. A BOM or a comment between timesteps has no test.

What the tailer does not check is that the file it reads belongs to this SUMO execution. `execute_run` does `ctx.work_dir.mkdir(parents=True, exist_ok=True)`, and nothing unlinks `fcd.xml` or `fcd.complete` before `overlap.start()`. A throwaway probe script run with `uv run python` (not kept) pre-seeded a work dir with a complete `fcd.xml` holding vehicle `veh-1` and an empty `fcd.complete`. It started the overlap, waited 2 s, then overwrote `fcd.xml` with vehicle `veh-2` the way SUMO truncates it. Output:

```
accepted: True chunks: 1
contains old vehicle veh-1: True new veh-2: False
```

The worker saw `done` immediately, read the old file to its closing tag, emitted an end frame and exited `0`, and `finish` accepted it. Without the stale marker, the worker reads old chunks, uploads all but the last, then hits the truncated file and falls back. The fallback produces different bytes for the same keys, which gives a `412` and exit 6: the stale-chunk scenario from the review brief. A fresh Fargate task never has these files, and the local CLI `rmtree`s the work dir in `finally`. The precondition is a reused directory after a hard kill, or a test harness that sets `SIMTJ_WORK_DIR`. It is still the only path I found to a successful run with the wrong trajectories. Fix it by unlinking both files (`missing_ok=True`) before `Popen`. Better, signal "done" by writing a line to, or closing, the worker's stdin, so no filesystem marker can go stale.

### Worker lifecycle gaps around `start`, `finish` and the fallback

```
 runner main thread         traj-read thread        traj-put x4         worker (nice +10)
 ──────────────────         ────────────────        ───────────         ─────────────────
 overlap.start() ─Popen────────────────────────────────────────────────▶ tail fcd.xml
 engine.run (TraCI)         read_frame ◀──pipe── frames ◀────────────── chunk_frames/gzip
                            slots.acquire ──submit──▶ uploader.put
 signal_done ─fcd.complete──────────────────────────────────────────────▶ drain, end frame
 metrics
 finish(): wait _ended, futures, proc.wait(5 s) ──▶ windows | None → sequential fallback
 put_concurrent(small) → put_manifest → DDB pointer          ExitStack: abort()
```

`finish` loops on `_ended.wait(0.1)` with only `control.check()` inside, so the sole bound on a stuck or very slow worker is the run's wall-clock limit. That ends the run as a timeout. The brief lists "timeout" as a fallback trigger, but the only timeout that falls back is the 5 s `proc.wait` after the end frame. When that one fires (`trajectory_upload.py:275-280`), `code = -1` marks the result as failed, but the worker is not killed. It keeps its CPU and memory while the sequential path parses the whole file again, until `abort` runs at `ExitStack` exit. Kill the worker whenever `finish` is about to return `None`. Add a no-progress deadline after `signal_done`, for example no frame within N seconds while `fcd.xml` has unread bytes, that aborts and falls back while there is still time to run the sequential path.

`overlap.start()` runs outside any guard. A `Popen` `OSError` such as ENOMEM, or a `BrokenPipeError` when the child dies before the config line is written, propagates to the generic handler and the run exits `1`. The same applies to `signal_done`'s `write_bytes` failing. The intent is that worker problems fall back, so these should abort the overlap and set `overlap = None`. The pipeline fallback test (`raise SystemExit(3)` without reading stdin) passes only because the parent's small write usually lands before the child exits.

One wrinkle in `abort` (`trajectory_upload.py:310-314`): it releases the `BoundedSemaphore` up to `MAX_INFLIGHT` times while PUT threads may still hold slots, and those threads' own `release()` in `finally` then raises `ValueError`. Nothing reads those futures, so this is untidy rather than wrong.

On SIGTERM, a PUT future can raise `RunTerminated`. `finish` catches it at `trajectory_upload.py:271` as a PUT failure and returns `None`, the pipeline logs `traj_fallback`, and the sequential path parses its first chunk (up to 200,000 frames) before its first `control.check()`. No write happens, because `put` checks the flag, but the log is misleading and the cancel is delayed. A `control.check()` just before `finish` returns `None` fixes both.

### The manifest-after-all-puts guard in `OrderedUploader`

In the current pipeline the manifest is safe for another reason: `finish` or the sequential path has awaited every chunk future, and `put_concurrent` returns only after its pool exits, all before `build_result_manifest` reads `uploader.checksums`. The new guard in `put_manifest` is weaker than the module docstring says, though. It checks `_inflight == 0` under `_lock`, releases the lock, writes the manifest, and only then sets `_manifest_written`. A `put` that starts in that window passes its own `_manifest_written` check and writes an object the manifest does not list. The guard also runs after the manifest body was built from a `checksums` snapshot, so it cannot promise that the map was complete at build time. Set a `_manifest_pending` flag in the same critical section as the in-flight check, refuse new `put`s once it is set, and clear it if the manifest write fails. Taking a builder callable so the snapshot is read under the same guard would also work. `put_concurrent`'s "first failure" is the first in submission order, not in time, with `RunTerminated` preferred. That matches the docstring loosely; a reword is enough.

### Upload order, stranded chunks and the spec

`.kiro/specs/simulation-lifecycle/design.md:669` fixes the order as `metrics.json`, then the chunks in index order, then the small outputs, then `manifest.json`. The code now writes chunks during the simulation, with up to four in parallel so not in index order, and then writes `metrics.json` and the rest concurrently. Requirement 5.11, everything before the manifest, still holds. The design text does not, and steering asks for the spec to change with the behaviour.

Writing during `RUNNING` also moves where stranded artifacts appear. Before, a cancel, a SUMO failure or a wall-clock timeout during the simulation left nothing under `outputs/`. Now it leaves every chunk uploaded so far, with no manifest. The `orphan-sweeper` deletes only `networkRevision`, `zoneSet` and `scenarioVersion` objects (`permissions.ts:746-752`), and the engineering invariant says to reconcile or clean up stranded artifacts. The cost is small. A deterministic rerun under the same run ID reproduces equal bytes, which brings it back to the `GET` problem above. Record the change in the design, and either accept it explicitly or route it to a cleanup decision.

### Isolation from the TraCI loop and memory

The worker's CPU work stays off the runner's GIL, and a slow uploader stalls the worker on the pipe, never SUMO. Parent memory is bounded at one frame being read plus four in flight, with the frame reader capping a body at 64 MiB. What changes is timing. The worker's chunk-sized allocation (one chunk's Python frame lists, up to 200,000 frames, plus a 4 MiB read in `FcdTail`) now coexists with SUMO, where before it happened after SUMO exited. It should fit in 4096 MiB for Zona Río, but worker memory and GIL contention from the PUT threads during a multi-chunk run are both unmeasured, as PERFORMANCE.md says. The `proc.wait` timeout case above is the one path where the sequential fallback runs next to a live worker.

### Test coverage

The byte-identity evidence is good. One property cuts the tailer's input at arbitrary bytes, mid-tag included. The other compares keys, gzip bytes, indices and windows against the sequential store at frame caps 4–12 and vehicle caps 4–8. The parametrised worker-process tests assert that the small caps really split the stream. Suites pass locally: 19 passed in 3.9 s for `test_overlap_upload.py`, 4 passed in 14.9 s for `test_overlap_pipeline.py` with real netconvert and duarouter and the labelled fake engine. `ruff check` and `ruff format --check` are clean.

Not tested: overlap writes chunks 1..k and then the fallback re-puts them. `test_a_worker_that_dies_after_some_chunks` stops at `None`, the pipeline fallback test uses a worker that uploads nothing, and `test_a_chunk_put_twice_with_equal_bytes` runs the sequential path twice. No test uses a store whose `get` is denied. Also not tested: the end-count or index-mismatch branches; the `proc.wait` timeout; `start()` failure; a stale `fcd.complete`/`fcd.xml`; SIGTERM while PUTs are in flight; a BOM or a comment between timesteps. The two property tests do not follow the `Property N` / `Validates: Requirements X.Y` naming in testing.md, and design.md has no property entries for them. `test_termination_stops_the_worker...` asserts elapsed wall time `< 5` s, which testing.md rules out. The 1.5 s and 2 s worker sleeps make the suite slower but not flaky.

### PERFORMANCE.md

The section states its environment and lists Fargate, real S3, worker memory and multi-chunk behaviour as not measured. One sentence overstates. The overlapped `simulation` step is 1,933 / 1,935 / 1,918 ms against 1,917 / 1,898 / 1,913 ms. That is higher in all three pairs, with disjoint ranges and a mean of +19 ms (+1.0 %), so "unchanged within noise … did not measurably slow the TraCI loop" claims more than three runs support. State the difference and the sample size instead.

### Smaller items

`SIMTJ_OVERLAP_UPLOAD` is read with `os.environ.get(...) != "0"` inside `_execute`. Any other value, including `false`, enables the overlap. Every other runner setting goes through `task.py` and `RunContext`, and the variable is not documented in the design or the task definition.

</details>

<details>
<summary>File map</summary>

- `containers/sumo-runner/src/simtj_runner/pipeline.py`: starts and aborts the overlap via `ExitStack`, calls `signal_done` after SUMO, falls back to the sequential path, adds phase logs, and uploads the small objects through `put_concurrent`.
- `containers/sumo-runner/src/simtj_runner/trajectories.py`: `iter_fcd` split into a shared event loop plus `steps_from_segment`.
- `containers/sumo-runner/src/simtj_runner/upload.py`: thread-safe `put` with a SIGTERM check, `put_concurrent`, and the in-flight guard in `put_manifest`.
- `containers/sumo-runner/src/simtj_runner/fcd_tail.py` (new): timestep-boundary splitter and the polling tailer.
- `containers/sumo-runner/src/simtj_runner/trajectory_worker.py` (new): niced worker process, frame protocol, `produce`.
- `containers/sumo-runner/src/simtj_runner/trajectory_upload.py` (new): sequential upload with timings, `OverlappedTrajectoryUpload`.
- `containers/sumo-runner/src/simtj_runner/test_overlap_upload.py` (new): tailer and byte-identity properties, worker-process and uploader tests.
- `containers/sumo-runner/src/simtj_runner/test_overlap_pipeline.py` (new): full-pipeline overlap, fallback, slow-worker and SIGTERM tests (fake engine).
- `containers/sumo-runner/PERFORMANCE.md`: local real-SUMO measurements of both modes.

Full diff: `git diff -- containers/sumo-runner` plus the untracked files listed above.

</details>

## Resolution

Paths are under `containers/sumo-runner/src/simtj_runner/` unless noted. Not committed, not deployed. No change to `infrastructure/cdk` or `packages/contracts`.

| # | Fix |
|---|---|
| 1 | `upload.py:111-122`: `put` compares a key already in `_checksums` in memory (equal returns without a PUT, different exits 6); the `412` -> `GET` path stays for keys this process did not write. No IAM change. Tests `test_overlap_upload.py:564` and `:582` (store whose `get` raises; overlap writes chunks 1..k, then the sequential path re-puts them with equal and with different bytes). |
| 2 | `trajectory_upload.py:241-242` unlinks `fcd.xml` and `fcd.complete` before `Popen`. "Done" is a line plus close on the worker's stdin (`trajectory_upload.py:264`, `trajectory_worker.py:226`); the marker file and `WorkerConfig.done_path` are gone. Test `test_overlap_upload.py:642` pre-seeds the stale work dir. |
| 3, 4 | `.kiro/specs/simulation-lifecycle/design.md:669-672`: new upload order, overlap and fallback design, env switch, stranded chunks. Stranded chunks are accepted for now (deterministic under the same `runId`). **Open item, not implemented:** a cleanup of `runOutputs` for runs without a manifest needs `infra-agent` (extend `orphan-sweeper` or a lifecycle rule). |
| 5, 6 | `trajectory_upload.py:371` and `:376-384`: no-progress deadline after `signal_done` (`NO_PROGRESS_SECONDS`, 60 s, a hypothesis not measured on Fargate) kills the worker. `finish` (`:351`) kills the worker on every `None`, including the `proc.wait` timeout. Tests `test_overlap_upload.py:710`, `:733`. |
| 7 | `trajectory_upload.py:237-262` (start) and `:264-280` (signal_done) catch `OSError`/`ValueError` and fall back. Tests `:748`, `:762`. |
| 8 | `upload.py:168-190`: `_manifest_pending` is set in the same critical section as the in-flight check, `put` refuses once it is set, a failed manifest write clears it. Docstring fixed. Tests `:605`, `:630`. |
| 9 | Fixed reason codes (`FALLBACK_REASONS`, `trajectory_upload.py:67`), logged by `pipeline.py:588` as `outcome` (upper case) and `count` (worker exit code). Worker stderr is piped to a bounded, sanitized tail (`sanitize_tail`, `stderr_tail`). **Deviation:** the tail is not logged, because the logger's field set is closed (requirement 15.5, Property 34); it is available on the object and in tests. |
| 10, 11 | Tests added in `test_overlap_upload.py`: fallback after partial overlap (`:564`, `:582`), end-count and index mismatch (`:697`), proc.wait / drain timeout (`:710`, `:733`), start failure (`:748`), done-signal failure (`:762`), stale work dir (`:642`), SIGTERM with PUTs in flight (`:804`), BOM and comment between timesteps (`:842`). `test_overlap_pipeline.py` asserts the fallback log `outcome`/`count`. |
| 12 | Hypothesis tests are `test_property_37_...` (`:177`) and `test_property_38_...` (`:220`) with `Feature`/`Validates` docstrings. `design.md:1002` and `:1005` add Properties 37 and 38. |
| 13 | `containers/sumo-runner/PERFORMANCE.md:143`: states +1.0 % (1,929 vs 1,909 ms, higher in all three pairs, n = 3 too small to attribute). Notes the figures predate these fixes and were not re-measured. |
| 14 | `trajectory_upload.py:366`: `finish` calls `control.check()` before returning `None`; a `RunTerminated` from a PUT future is re-raised (`:395` area), not treated as a PUT failure. Test `:804` asserts no fallback reason is set. |
| 15 | `context.py:16` (`overlap_upload_from_env`, accepts `1/0/true/false`, case-insensitive), `RunContext.overlap_upload` (`context.py:43`), used by `task.py:67` (invalid value gives `INPUT_MISSING` like other config errors), `cli.py:244` and `pipeline.py:534`. Documented in `task.py` docstring and design.md:671. Tests in `test_overlap_config.py`. |
| 16 | The `< 5` s assertion is removed. `abort` no longer releases the semaphore; the reader acquires with a stop-aware timeout loop (`trajectory_upload.py:316`). Test `:804` checks no `ValueError` in the PUT futures. |

Checks run (single-shot): `uv run pytest -q -m "not ddb" containers/sumo-runner` 444 passed, 9 deselected; `uv run ruff check .` clean; `uv run ruff format --check .` clean.

Needed from infra-agent: none for this change. Follow-up request: a cleanup for `runOutputs` of runs that end without a result manifest (design.md:672).
