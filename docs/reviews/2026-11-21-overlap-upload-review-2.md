# Overlapped trajectory upload, second pass: review-finding fixes

This pass checks the simulation-agent's fixes for the 16 findings of `2026-11-21-overlap-upload-review.md` against the uncommitted code on `feat/simulation-lifecycle-overlap-upload`, and looks for regressions the fixes introduced. The blocking item is fixed. `OrderedUploader.put` decides re-puts of keys it already wrote in memory, so a fallback no longer needs the denied `GetObject`, and a test with a read-denying store covers the case where the overlap writes chunks 1..k and then the fallback runs. The stale work directory, worker lifecycle, manifest guard, switch parsing and semaphore fixes hold up when traced through the code. Two probes against the real worker process found two problems in the new code. The 60 s no-progress deadline counts S3 backpressure as a worker stall, so slow PUTs kill a healthy worker. A PUT failure during the simulation is logged as `WORKER_EXIT` instead of `PUT_FAILED`. Neither produces a wrong or partial run: both end in a correct sequential fallback.

Watch for: slow S3 PUTs after SUMO exits kill a healthy worker and force a full re-parse on the same slow S3 (confirmed by probe). The `traj_fallback` reason, the main diagnostic for the next Fargate run, points at the worker when S3 failed (confirmed by probe). The Local_Runner_Mode CLI rejects a bad `SIMTJ_OVERLAP_UPLOAD` only after it has written `run-item.json` (confirmed).

**Verdict**: APPROVED. In the requested scale this is approve with changes: no blocking findings, three should-fix items.

## High-level view

The in-memory re-put rule closes finding 1 without an IAM change. The concurrency question behind it, whether two threads could put the same key at once and both miss `_checksums`, does not arise in the pipeline. The overlap's keys are distinct chunk keys. `_finish` snapshots the futures only after the reader has ended, so no submission can come later, and it waits on every future, including after a failed one, before it returns `None`. The sequential fallback therefore never runs alongside an overlap PUT. The check-then-write in `put` is still not atomic per key, so that precondition should be written down.

The stdin done signal and the unlink before `Popen` close the stale-file hole. `overlap.start()` runs before `engine.run`, so SUMO cannot have opened `fcd.xml` when it is unlinked. The worker treats stdin end-of-file as "done", not as an abort. That cannot produce a false acceptance: every runner path kills the worker before it closes stdin, the tail check still requires `</fcd-export>`, and with the runner gone nobody reads the output. It still contradicts the intent of an explicit done line.

The no-progress deadline measures frames received by the reader thread, and the reader stops reading frames while it waits for a free PUT slot. When four PUTs are slower than the deadline, a healthy worker blocked on a full pipe is killed and the run falls back with `WAIT_TIMEOUT`. On worker speed alone, 60 s leaves a wide margin: one 141,214-frame chunk took about 1.2 s of parse and encode locally. Fargate ARM64 is not measured. `_last_progress` is a float written by one thread and read by another, updated only on frames, which is safe under the GIL.

The fallback reason codes are a real improvement, but the first cause is not always the one recorded. When a PUT fails mid-run, the reader kills the worker, and `signal_done` then sees a broken pipe and a dead worker and records `worker_exit`. A worker that dies before the config line is written is recorded as `start_failed`. The pipeline fallback test depends on that second race going one way.

The manifest guard cannot deadlock: `_manifest_lock` is always taken before `_lock`, and `put` never takes `_manifest_lock`. After a failed manifest write, `put` and `put_concurrent` are allowed again, as documented. The reader holds a PUT slot past its loop only on the abandon path, so no slot leaks on a run that continues. The switch is parsed strictly, and the Fargate path exits `INPUT_MISSING` before any side effect, silently, like every other `context_from_env` rejection. The CLI path exits only after it has created the run item.

## Resolution check

| # | Finding | Status | Reason |
|---|---|---|---|
| 1 | Fallback re-put needs denied `GetObject` | verified | `upload.py:117-122` compares in memory. `test_fallback_after_a_partial_overlap_*` makes the overlap write chunks 1..k against `DenyGetStore`, then re-puts with equal and with different bytes, and asserts `gets == []`. |
| 2 | Stale `fcd.complete`/`fcd.xml` | verified | Unlinked before `Popen` (`trajectory_upload.py:241-242`), and `start()` precedes `engine.run` (`pipeline.py:546-548`). Done travels over stdin. The test seeds both stale files and asserts no `veh-99` chunk. EOF also counts as done (nit 6). |
| 3 | Design upload order out of date | verified | `design.md:669` describes concurrent chunks during `RUNNING`, then the pool, then the manifest. |
| 4 | Stranded chunks | verified (accepted) | Documented at `design.md:672` as accepted, with an infra-agent follow-up. Out of scope by user decision. |
| 5 | No drain deadline | verified, with a regression | The deadline exists and is tested (`:733`), but it fires on S3 backpressure (should-fix 1). |
| 6 | Worker left running on `proc.wait` timeout | verified | `finish` kills on every `None` (`trajectory_upload.py:355-366`). The test asserts the worker is dead before `finish` returns. |
| 7 | Start / done-signal failure crashes the run | verified | `start()` catches `OSError`, and `signal_done` catches `OSError` and `ValueError`. Both have tests. The resolution's "`OSError`/`ValueError`" applies only to `signal_done`. |
| 8 | Manifest guard window | verified | The pending flag is set under the same `_lock` as the in-flight check. No lock-order inversion. Tests cover refusal while pending and clearing after a failure. |
| 9 | `traj_fallback` has no reason | partially fixed | Codes are logged and stderr stays out of logs, but a PUT failure during the run is recorded as `WORKER_EXIT` (should-fix 2). |
| 10 | Fallback after partial overlap untested | verified | Unit-level tests with equal and different bytes and a denied `GET`. No pipeline-level variant, which is acceptable. |
| 11 | Untested failure branches | verified | End count, index gap, wait timeout, start failure, done-signal failure, stale dir, SIGTERM with PUTs in flight, BOM and comment. The SIGTERM test raises from the `_ended` wait loop, not from a future, which is the reachable path. |
| 12 | Properties not traced | verified, nit | Names and docstrings match the Property 36 convention, and `design.md:1002-1007` has the entries. They trace to criteria that are not `FOR ALL` (nit 5). |
| 13 | PERFORMANCE.md overstates | verified | Line 143 states +1.0 % and n = 3. |
| 14 | SIGTERM logged as fallback | verified | `control.check()` before `None`, and `RunTerminated` from a future is re-raised. The test asserts `fallback_reason is None`. |
| 15 | `SIMTJ_OVERLAP_UPLOAD` parsing | partially fixed | Strict parse in `context.py`, used by `task.py`. The CLI parses after `status.create` (should-fix 3). |
| 16 | Wall-clock assert, over-released semaphore | verified | The `< 5` s assert is gone, `abort` no longer releases, and the acquire loop is stop-aware. The test checks that no future raised `ValueError`. |

<details>
<summary>Issues (9)</summary>

1. **No-progress deadline kills a healthy worker under S3 backpressure** (should-fix, confirmed by probe). `trajectory_upload.py:310`, `:316-318`, `:371-374`. Count a completed PUT, or time spent waiting for a slot, as progress, or stop the deadline clock while the reader waits for a slot.
2. **Fallback reason misattributed** (should-fix, confirmed by probe). `trajectory_upload.py:278`, `:332`, `:346`, `:253`. Note `put_failed` in `_put` when a PUT fails, remember that the runner killed the worker so `signal_done` does not report it as `worker_exit`, classify a `BrokenPipeError` on the config write by the worker's exit code, and split `wait_timeout` into "no progress" and "outlived its end frame".
3. **CLI rejects a bad switch after creating the run item** (should-fix, confirmed). `cli.py:233-246`. Parse `SIMTJ_OVERLAP_UPLOAD` before `status.create`, as design.md:671 says ("before any work"), and add a `run_local` test.
4. **Racy reason assertion in the pipeline fallback test** (nit, confirmed race, low frequency). `test_overlap_pipeline.py:117,128`. Make the fake worker read its config line before it exits, or fix issue 2's `start()` classification.
5. **Properties 37/38 trace to non-`FOR ALL` criteria** (nit, confirmed). Add a `FOR ALL` criterion for overlapped equals sequential to requirements.md and point both properties at it.
6. **Stdin EOF counts as "done"** (nit, confirmed, not exploitable today). `trajectory_worker.py:226-231`. Exit `3` on EOF without a `done` line.
7. **Per-key check-then-write in `put` is not atomic** (nit, confirmed, not reachable from the pipeline). `upload.py:117-125`. Reserve the key under `_lock`, or document the single-writer-per-key precondition.
8. **Design promises an SDK-retry `412` recovery the role cannot perform** (nit, likely). `design.md:668`. Say that on Fargate a `412` for a key this process did not write exits `6` because `GetObject` is denied, or request the grant from infra-agent.
9. **Thread start failure after `Popen` escapes** (nit, confirmed, unlikely). `trajectory_upload.py:258-262`. A `RuntimeError` from `ThreadPoolExecutor` or `Thread.start` exits `1`. Include it in the guarded block.

</details>

<details>
<summary>Details</summary>

### Why the fallback cannot race an overlap PUT on the same key

`put` reads `_checksums` under `_lock`, releases it, writes, then records the checksum. Two concurrent puts of one key would both miss and both send. The loser would get a `412`, then a denied `GET`, then exit `6`. The pipeline never does this:

```
 traj-read thread                        main thread (_finish)
 ────────────────                        ─────────────────────
 read_frame → acquire slot → submit      wait _ended  (set only in the reader's finally)
 ...                                     snapshot _futures   ← no submit can follow
 finally: _ended.set()                   for each future: result(), on Exception note and continue
                                         proc.wait → return None
                                         ───────────────────────────
                                         sequential fallback (same uploader, same thread)
```

Every future is resolved before `finish` returns. The `RunTerminated` and wall-clock exits propagate without a fallback, and `abort` then shuts the pool down with `wait=True`. Each overlap future carries a distinct chunk key. A duplicate `chunkIndex` from a faulty worker would produce two concurrent puts of one key, but the index check rejects that result, and the fallback then finds the winner's checksum in memory. The precondition "one writer per key at a time" holds by construction. It is written nowhere, so a later caller of `put_concurrent` with a repeated name would hit the `GET` path (nit 7).

The design sentence at `design.md:668` now says a `412` for a key this process did not write "covers an upload retried by the SDK". On Fargate that recovery cannot happen, because the `GET` is denied. A PUT that lands while its response is lost, followed by a botocore retry, exits `6` in both the overlap and the fallback. This is the behaviour from before this change. The new sentence describes it as working (nit 8, likely: this is SDK retry behaviour, not tested against the deployed role).

### Done over stdin, and what end-of-file means

The worker's `watch_stdin` thread sets `done` after the next `readline()` returns, whether that is the `done` line or end-of-file (`trajectory_worker.py:226-231`). The runner closes stdin without a `done` line only inside `_kill`, after `SIGKILL`. If the runner itself dies, the worker reads `fcd.xml` to its current end, the tail check fails unless SUMO has closed the file, the write to the dead pipe raises, and the worker exits `3`. The `done` line therefore carries no information. A future change that closes stdin early, for example a `with Popen(...)` block, would quietly become "SUMO is done", with only the closing-tag check left to fail closed (nit 6).

The unlink cannot race SUMO: `start()` is at `pipeline.py:546`, `engine.run` at `:548`, and SUMO's `fcd-output` is `fcd.xml` in the same work directory.

### The no-progress deadline sees S3 backpressure as a stuck worker

`_last_progress` is set when a frame is read (`trajectory_upload.py:310`). When all four slots are taken, the reader holds the frame it just read and loops in `_slots.acquire(timeout=0.1)` (`:316-318`) without reading more. The worker then blocks writing the next frame into the full pipe. If that wait passes `NO_PROGRESS_SECONDS` after `signal_done`, `_stalled()` fires and the healthy worker is killed. A throwaway probe (`/tmp/ovl-probe`, not in the repo) used 650 small chunks, a store whose `put_new` sleeps 1 s, and `no_progress_seconds=0.3`:

```
accepted: False reason: wait_timeout exit: -9 uploaded: 70
```

With 60 s this needs one chunk PUT slower than 60 s after SUMO exits. Under S3 throttling with botocore's retries and 60 s read timeouts, that is plausible. The fallback then parses the whole file again and re-puts on the same slow S3, after up to 60 s of waiting. Chunks already written are skipped in memory, so the output is still correct, but the run loses time and logs `WAIT_TIMEOUT`, which points the investigation at the worker. A second probe with smaller bodies showed that when the worker has already finished into the pipe buffer, the stall still fires and leaves `fallback_reason = "wait_timeout"` on an accepted result. That reason is not logged on success, but the field is then wrong.

On worker speed, the deadline has headroom. PERFORMANCE.md measured 460 ms parse and 735 ms encode for one 141,214-frame chunk on an Apple M5. Between frames the worker needs at most one chunk's parse and encode, about 1.7 s scaled to 200,000 frames, and after SUMO exits it no longer competes with SUMO for CPU. Even several times slower on Fargate ARM64, the gap stays well under 60 s. That is extrapolated, not measured.

Count a completed PUT as progress (set `_last_progress` in `_put`'s `finally`), or pause the stall clock while the reader is in the slot loop, so the deadline measures the worker alone.

### Fallback reasons recorded from the wrong event

`_note` keeps the first reason. The ordering of events makes the first reason the wrong one in two cases.

A PUT that fails while SUMO is running sets `_failed` (`:346`). On the next frame the reader breaks and kills the worker (`:319`, `:332`). After SUMO exits, `signal_done` writes to the dead pipe, sees `poll() == -9`, and notes `worker_exit` (`:278`). `_finish` then notes `put_failed`, which is dropped. The pipeline logs `outcome=WORKER_EXIT` with no `count`, because `-9` is filtered out. Probe output for a failure injected on chunk 1 of a multi-chunk run:

```
put-fail-during-sim result: False reason: worker_exit exit: -9
```

This is the common multi-chunk case (the Fargate runs wrote 58 objects). A PUT failure is reported correctly only when no further frame reaches the reader before SUMO exits. Finding 9 aimed to make the next Fargate failure diagnosable, and here the code reports the opposite subsystem.

A worker that exits before the parent writes the config line makes `start()` raise `BrokenPipeError`, which records `start_failed`, although `Popen` succeeded and the worker exited with its own code. `test_a_failing_worker_falls_back_and_the_run_is_still_identical` uses `raise SystemExit(3)` without reading stdin and asserts `WORKER_EXIT`. It passes because Python's start-up (tens of ms) is slower than the parent's write (microseconds). If the parent is descheduled under CI load, the test fails (nit 4). `wait_timeout` also names two different events: no progress after done (`:383`), and a worker that outlived its end frame by 5 s (`:407`).

### `SIMTJ_OVERLAP_UPLOAD` in Local_Runner_Mode

`run_local` builds the event sink, calls `status.create(...)`, which writes `run-item.json` with `QUEUED`, and only then parses the switch (`cli.py:233-246`). A bad value returns `INPUT_MISSING` and leaves a run item that never leaves `QUEUED`. A rerun with the corrected value then fails in `create` with `FileExistsError`. design.md:671 says "exit `INPUT_MISSING` before any work". No test calls `run_local` with an invalid value. The Fargate path returns before any AWS client exists. Like every other `context_from_env` rejection, it logs nothing, so the operator sees only the exit code. That silence is the existing pattern, not new, and leaves nothing unsanitized.

### Test evidence and determinism

Byte identity with the sequential path is still shown by Property 38, which tails a file written in arbitrary pieces at small caps and compares keys, gzip bytes, indices and windows. The worker-process examples at three cap settings cover the frame protocol and the header windows. The fake-engine pipeline test covers the full run. Properties 37 and 38 claim `Validates: Requirements 12.3, 12.4(, 13.3)`. Those are naming, contiguity and cap criteria, not `FOR ALL` criteria, and no requirement states that the overlapped output equals the sequential output. testing.md traces criterion → property → test, so the property has no criterion to trace to (nit 5).

The fixes removed the wall-clock assertion. The remaining short timeouts (`no_progress_seconds=0.3`, `_WORKER_GRACE_SECONDS=0.3`) are used only against workers that never progress or never exit, so speed cannot change the outcome. Hypothesis deadlines are off in the root `conftest.py` profiles. The only timing-dependent assertion found is the one in nit 4. Every PUT in the worker-process tests carries the correlation ID, and the stderr tail is exposed on the object only and never logged.

Not tested: slow PUTs combined with the no-progress deadline; the reason recorded for a PUT failure during the simulation; the CLI path with an invalid switch.

Checks run (single-shot): `uv run pytest -q -m "not ddb"` over the three overlap test files gave 54 passed in 25.8 s. `test_overlap_upload.py` repeated 3 times gave 36 passed each time (6.4 s, 6.6 s, 8.4 s). `uv run ruff check containers/sumo-runner`: all checks passed. `uv run ruff format --check containers/sumo-runner`: 72 files already formatted. No DynamoDB Local, no watch mode. The probes were throwaway scripts in `/tmp/ovl-probe` that use the test helpers and do not modify source.

</details>

<details>
<summary>File map</summary>

- `containers/sumo-runner/src/simtj_runner/upload.py`: in-memory re-put rule, `_manifest_pending`.
- `containers/sumo-runner/src/simtj_runner/trajectory_upload.py` (new): unlink before start, stdin done, reason codes, stderr tail, no-progress deadline, kill on every `None`, stop-aware acquire.
- `containers/sumo-runner/src/simtj_runner/trajectory_worker.py` (new): stdin watcher replaces the done file.
- `containers/sumo-runner/src/simtj_runner/fcd_tail.py` (new): timestep splitter and polling tailer.
- `containers/sumo-runner/src/simtj_runner/context.py`, `task.py`, `cli.py`: `overlap_upload_from_env` and `RunContext.overlap_upload`.
- `containers/sumo-runner/src/simtj_runner/pipeline.py`: switch from `RunContext`, `traj_fallback` with `outcome`/`count`.
- `containers/sumo-runner/src/simtj_runner/test_overlap_upload.py`, `test_overlap_pipeline.py`, `test_overlap_config.py` (new): tests for the findings.
- `containers/sumo-runner/PERFORMANCE.md`: reworded simulation-step comparison.
- `.kiro/specs/simulation-lifecycle/design.md`: upload order, overlap design, switch, stranded chunks, Properties 37 and 38.

Full diff: `git diff -- containers/sumo-runner .kiro/specs/simulation-lifecycle/design.md` plus the untracked files above.

</details>

## Resolution

All nine findings are fixed on `feat/simulation-lifecycle-overlap-upload`, uncommitted. The changes are limited to `containers/sumo-runner/**` and `.kiro/specs/simulation-lifecycle/**`. SUMO options and the bytes of every output are unchanged, and Properties 37 and 38 still pass. Stranded chunks and the PERFORMANCE.md timing figures were left alone, as decided. Paths below are relative to `containers/sumo-runner/src/simtj_runner/` unless they say otherwise. Line numbers are those of the working tree.

| # | Fix | Test |
|---|---|---|
| 1 | The deadline measures the worker alone. A completed PUT is progress (`trajectory_upload.py:427`, `_put`'s `finally`). The time the reader holds a frame while it waits for a slot is not a stall: `_wait_for_slot` (`:357`) sets `_slot_waiting`, `_stalled` (`:453`) returns `False` while it is set or the reader has ended, and leaving the wait counts as progress. The flag, the last-progress time and the clock read share `_progress_lock`, so the check sees one consistent snapshot. The clock is injectable (`clock=`). An accepted result clears the reason (`:450`). | `test_overlap_upload.py:887` `test_slow_puts_after_done_are_backpressure_not_a_worker_stall`: a real worker, one PUT at a time, each PUT moves the injected clock 1 s against a 0.3 s deadline while the reader waits for a slot. The test asserts acceptance, `fallback_reason is None`, objects and windows equal to the sequential path, and at least 5 slow PUTs seen by the stall check while in flight. `:952` checks the completed-PUT rule without a worker process. `:979` checks that a stale reason is cleared on acceptance. |
| 2 | `_put` records `put_failed` before it sets `_failed` (`:423`), and `RunTerminated` records nothing. `_kill` sets `_runner_killed` before it signals (`:341`). `signal_done` (`:327`) and `_finish` (`:499`) skip `worker_exit` for a worker the runner killed. `signal_done` now waits for the exit code instead of polling once. A broken pipe on the config write is classified by `_config_write_reason` (`:298`): `worker_exit` with its exit code if the worker exited, `start_failed` only if it is still alive (it is then killed). On end of stream without an end frame, the reader lets the worker exit with its own code before it kills it. `wait_timeout` is split into `no_progress` and `worker_linger` (`FALLBACK_REASONS`, `:74`). The pipeline log upper-cases the code (`pipeline.py:591`) and needs no other change. design.md:670 lists the new codes and defines each one. | `test_overlap_upload.py:995`: chunk 1's PUT fails during the simulation in a run of at least 6 chunks, the worker is killed before done, and the reason is `put_failed`. `:1037`: a patched `Popen` waits for a worker that exits `3`, so the config write breaks the pipe every time, and the result is `worker_exit` with code 3. The renamed codes are covered by `:713` (`worker_linger`) and `:736` (`no_progress`). |
| 3 | `run_local` parses `SIMTJ_OVERLAP_UPLOAD` as its first statement (`cli.py:224`), before the tools, the event sink and `status.create`. | `test_overlap_config.py:50`: `run_local` with `yes` returns `INPUT_MISSING`, writes no `run-item.json`, and leaves `out/` empty. |
| 4 | The fake failing worker reads its config line before it exits (`test_overlap_pipeline.py:121`). The fix in 2 would also report `WORKER_EXIT` without that read. | `test_a_failing_worker_falls_back_and_the_run_is_still_identical`, run 3 times. |
| 5 | New criterion `.kiro/specs/simulation-lifecycle/requirements.md:284` (12.9, `FOR ALL` streams, splits and caps: same keys, gzip bytes, indices and windows as the sequential path). Properties 37 and 38 in design.md (`:1002`, `:1005`) and the test docstrings (`test_overlap_upload.py:180`, `:223`) now say `Validates: Requirements 12.9`. | Properties 37 and 38, unchanged, 100 examples each. |
| 6 | The worker treats only the line `done` as done (`trajectory_worker.py:233`). End of file or any other line makes it write `StdinClosed` to stderr and `os._exit(3)` (`:241`), with no end frame, even while the main thread is blocked on a full pipe. The module docstring and design.md:670 say the same. | `test_overlap_upload.py:1115`, parametrized over a complete `fcd.xml`: end of file without `done` gives exit 3 and no end frame, and `done` gives exit 0 and an end frame. |
| 7 | `put` reserves the key under `_lock` (`upload.py:144-147`, `_Reservation` at `:54`). A concurrent put of the same key with other bytes exits `6` at once. With equal bytes it waits for the first put and returns its checksum, or exits `6` if the first write failed. It never sends a second PUT. A later put after a failed write may retry, so the fallback path is unchanged. | `test_overlap_upload.py:1150`, equal and other bytes, against a store that denies reads and holds the first PUT: exactly one PUT reaches the store and `gets == []`. |
| 8 | design.md:668 now says that on Fargate a `412` for a key this process did not write exits `6`, because the role has no `GetObject` on run outputs, so an SDK retry whose first PUT landed fails closed. The equal-checksum branch is reachable only where reads are allowed (Local_Runner_Mode). The `upload.py` docstring says the same. No IAM change was requested. | Documentation only. The existing `412` tests are unchanged. |
| 9 | The pool and thread creation is inside its own guarded block in `start()` (`trajectory_upload.py:295`). A `RuntimeError` there abandons the overlap (`_abandon`: `start_failed`, worker killed, pool shut down). | `test_overlap_upload.py:1068`: `ThreadPoolExecutor` raises, `start()` does not, the reason is `start_failed`, the worker is dead, and the sequential path then writes the same objects and windows. |

Mutation check. Each new test was run against a temporary edit that restores the old behaviour, and every edit was reverted afterwards. Each test fails on its mutant: slot wait counted as a stall (failed 5 of 5 runs), completed PUT not counted as progress, stale reason kept on acceptance, no `put_failed` note together with `worker_exit` on a runner kill, config-write pipe classified `start_failed`, end of file read as done, no per-key reservation, and an unguarded thread start.

Checks run, single-shot, macOS on Apple silicon:

- `uv run pytest -q -m "not ddb" containers/sumo-runner`: 455 passed, 9 deselected, in 352.7 s.
- `uv run ruff check .`: all checks passed.
- `uv run ruff format --check .`: 283 files already formatted.
- `test_overlap_upload.py` 3 times: 46 passed each run (7.5 s, 7.4 s, 7.6 s).
- `test_overlap_pipeline.py` 3 times: 4 passed each run (15.7 s, 15.0 s, 15.1 s).

No DynamoDB Local, no watch mode, no Docker build, no deploy. The pipeline tests use the labelled fake engine.

Open points:

- A config-write broken pipe from a worker that is still alive after 5 s is recorded as `start_failed`, not `worker_exit`, because the runner kills that worker itself.
- A malformed frame from a live worker is recorded as `TAIL_INCOMPLETE`. No separate code was added.
- The slow-PUT test reads three private fields of `OverlappedTrajectoryUpload` (`_progress_lock`, `_slot_waiting`, `_ended`) so that it can move the injected clock only while the reader is backpressured. That is what makes the test deterministic.
- `.kiro/specs/simulation-lifecycle/tasks.md` has no task entries for Properties 37 and 38 or for criterion 12.9. They were not added because this change did not ask for them.
