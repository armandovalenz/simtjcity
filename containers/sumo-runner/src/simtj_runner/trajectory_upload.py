"""Trajectory upload, two ways that give the same objects.

``upload_trajectories_sequential`` is the original path: after SUMO exits, ``iter_fcd`` ->
``chunk_frames`` -> ``trajectory_object`` -> ``put``, one chunk at a time, now with per-phase
timings.

``OverlappedTrajectoryUpload`` runs the same chain in a separate low-priority process
(``trajectory_worker``) while SUMO is still running, and uploads the finished chunks on a small
thread pool. Isolation from the TraCI loop:

* the CPU work (XML parse, projection, JSON, gzip) is in another process: no shared GIL, and it
  runs at ``nice`` +10, so SUMO keeps its core;
* the runner's only added work during the simulation is a reader thread that blocks on a pipe and
  a few PUT threads that block on the network; both release the GIL while they wait;
* memory is bounded: the worker holds one chunk, the pipe holds a few KiB, and at most
  ``MAX_INFLIGHT`` encoded chunks wait for a PUT; a slow uploader stalls the worker, never SUMO.

It never decides success. ``finish`` returns the chunk windows only when the worker reported a
clean end, every chunk is uploaded and the indices are ``1..n``. Anything else returns ``None`` and
the caller runs the sequential path, which re-puts the same keys. ``OrderedUploader`` skips a key
this process already wrote when its checksum is equal (no S3 read) and exits ``6`` when it differs.
``fallback_reason`` then holds one fixed code (``FALLBACK_REASONS``) for the log: the first cause,
never a consequence (a worker the runner killed itself is not reported as ``worker_exit``). An
accepted result has no reason.

The no-progress deadline measures the worker alone: a frame read or a completed PUT is progress,
and the time the reader spends waiting for a free PUT slot (S3 backpressure) is not a stall.

"SUMO is done" travels over the worker's stdin, never through a file, and ``fcd.xml`` is removed
before the worker starts, so nothing left in a reused work directory is read as this run's.
"""

from __future__ import annotations

import re
import subprocess  # noqa: S404 - starts our own worker module with a fixed argument list
import sys
import threading
import time
from collections import deque
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Final

from simtj_contracts._generated.constants import (
    MAX_FRAMES_PER_TRAJECTORY_CHUNK,
    MAX_VEHICLES_PER_TRAJECTORY_CHUNK,
)

from simtj_runner.control import RunControl, RunTerminated
from simtj_runner.projection import SumoProjection
from simtj_runner.trajectories import (
    TrajectoryError,
    chunk_frames,
    iter_fcd,
    trajectory_object,
)
from simtj_runner.trajectory_worker import WorkerConfig, read_frame
from simtj_runner.upload import OrderedUploader

GZIP: Final[str] = "application/gzip"
DONE_FILE: Final[str] = "fcd.complete"  # marker of older versions; removed before start
UPLOAD_THREADS: Final[int] = 4
MAX_INFLIGHT: Final[int] = 4
_WAIT_SLICE_SECONDS: Final[float] = 0.1
_WORKER_GRACE_SECONDS: Final[float] = 5.0
# No progress (frame read or PUT completed) for this long after SUMO exited, while the reader is
# not waiting for a PUT slot: the worker is stuck, kill it and fall back. Hypothesis, not
# measured on Fargate: one chunk of up to 200,000 frames must fit in it.
NO_PROGRESS_SECONDS: Final[float] = 60.0
STDERR_TAIL_CHARS: Final[int] = 300
FALLBACK_REASONS: Final[tuple[str, ...]] = (
    "worker_exit",  # the worker exited non-zero on its own (or before reading its config)
    "tail_incomplete",  # no end frame, and no other cause recorded
    "put_failed",  # a chunk PUT raised
    "index_mismatch",  # end count, indices or windows disagree
    "no_progress",  # the worker sent nothing for NO_PROGRESS_SECONDS after SUMO exited
    "worker_linger",  # the worker outlived its end frame by _WORKER_GRACE_SECONDS
    "start_failed",  # unlink, Popen or the reader/pool threads could not start
    "done_signal_failed",  # the done line could not be written to a worker that had not failed
)
_SECRETISH: Final[re.Pattern[str]] = re.compile(r"[A-Za-z0-9+/=_\-]{20,}|\S+@\S+")


def sanitize_tail(raw: bytes) -> str:
    """Bounded, printable-ASCII tail of the worker's stderr with long token-like strings and e-mail
    addresses removed. For the fallback log only."""
    text = raw.decode("ascii", "replace")
    text = "".join(c if c == " " or c.isprintable() else " " for c in text)
    return _SECRETISH.sub("<redacted>", text)[-STDERR_TAIL_CHARS:].strip()


@dataclass
class ChunkTiming:
    """Milliseconds of one chunk: parse/convert/chunk, JSON+gzip, S3 PUT."""

    chunk_index: int
    parse_ms: int = 0
    encode_ms: int = 0
    put_ms: int = 0


@dataclass
class TrajectoryUpload:
    """What a trajectory upload produced: the manifest windows and the phase timings."""

    windows: list[tuple[int | float, int | float]] = field(default_factory=list)
    timings: list[ChunkTiming] = field(default_factory=list)
    overlapped: bool = False
    drain_ms: int = 0  # overlapped only: wait after SUMO exited until the last PUT finished


def clamped_window(
    chunk_start: int | float, chunk_end: int | float, duration_seconds: int
) -> tuple[int | float, int | float]:
    """The manifest window of a chunk: its end may pass ``durationSeconds`` (its last frame needs
    a window), the manifest range is clamped to the run (DC-32 ``OUT_OF_RANGE``)."""
    end = min(chunk_end, duration_seconds)
    if end <= chunk_start:
        raise TrajectoryError("chunk window is empty after the clamp")
    return chunk_start, end


def upload_trajectories_sequential(
    *,
    fcd_path: Path,
    projection: SumoProjection,
    uploader: OrderedUploader,
    control: RunControl,
    run_id: str,
    project_id: str,
    sample_seconds: int,
    duration_seconds: int,
    max_frames: int = MAX_FRAMES_PER_TRAJECTORY_CHUNK,
    max_vehicles: int = MAX_VEHICLES_PER_TRAJECTORY_CHUNK,
) -> TrajectoryUpload:
    """Chunk ``fcd.xml`` and upload each chunk before reading the next. Raises
    ``TrajectoryError`` for a stream outside the contract bounds."""
    result = TrajectoryUpload()
    chunks = iter(
        chunk_frames(
            iter_fcd(fcd_path, projection),
            run_id=run_id,
            sample_seconds=sample_seconds,
            duration_seconds=duration_seconds,
            max_frames=max_frames,
            max_vehicles=max_vehicles,
        )
    )
    while True:
        started = time.perf_counter()
        chunk = next(chunks, None)
        if chunk is None:
            return result
        parsed = time.perf_counter()
        control.check()
        key, body = trajectory_object(chunk, project_id)
        encoded = time.perf_counter()
        uploader.put(key, body, GZIP)
        done = time.perf_counter()
        result.windows.append(
            clamped_window(
                chunk["startSimTimeSeconds"], chunk["endSimTimeSeconds"], duration_seconds
            )
        )
        result.timings.append(
            ChunkTiming(
                chunk["chunkIndex"],
                round((parsed - started) * 1000),
                round((encoded - parsed) * 1000),
                round((done - encoded) * 1000),
            )
        )


class OverlappedTrajectoryUpload:
    def __init__(
        self,
        *,
        fcd_path: Path,
        projection_string: str,
        net_offset: tuple[float, float],
        uploader: OrderedUploader,
        run_id: str,
        project_id: str,
        sample_seconds: int,
        duration_seconds: int,
        max_frames: int = MAX_FRAMES_PER_TRAJECTORY_CHUNK,
        max_vehicles: int = MAX_VEHICLES_PER_TRAJECTORY_CHUNK,
        worker_command: list[str] | None = None,
        no_progress_seconds: float = NO_PROGRESS_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._fcd_path = fcd_path
        self._config = WorkerConfig(
            fcd_path=str(fcd_path),
            projection=projection_string,
            net_offset=net_offset,
            run_id=run_id,
            project_id=project_id,
            sample_seconds=sample_seconds,
            duration_seconds=duration_seconds,
            max_frames=max_frames,
            max_vehicles=max_vehicles,
        )
        self._uploader = uploader
        self._duration = duration_seconds
        self._command = worker_command or [sys.executable, "-m", "simtj_runner.trajectory_worker"]
        self._no_progress = no_progress_seconds
        self._clock = clock  # monotonic seconds; injected only by tests of the stall deadline
        self._proc: subprocess.Popen[bytes] | None = None
        self._reader: threading.Thread | None = None
        self._err_reader: threading.Thread | None = None
        self._pool: ThreadPoolExecutor | None = None
        self._slots = threading.BoundedSemaphore(MAX_INFLIGHT)
        self._ended = threading.Event()
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._futures: list[Future[ChunkTiming]] = []
        self._windows: dict[int, tuple[int | float, int | float]] = {}
        self._ok = False  # the worker's end frame arrived and agrees with the chunk count
        self._end_chunks = -1
        self._failed = False
        self._abandoned = False  # start() gave up: the caller runs the sequential path
        self._runner_killed = False  # the runner sent SIGKILL itself; not the worker's own exit
        # The stall deadline. ``_progress_lock`` makes "waiting for a slot", the last progress
        # time and the clock read in ``_stalled`` one consistent snapshot.
        self._progress_lock = threading.Lock()
        self._slot_waiting = False  # the reader holds a frame and waits for a free PUT slot
        self._done_at: float | None = None
        self._last_progress = clock()
        self._stderr: deque[bytes] = deque(maxlen=64)
        self._reason_lock = threading.Lock()
        self._reason: str | None = None
        self.worker_exit_code: int | None = None

    @property
    def fallback_reason(self) -> str | None:
        """The fixed reason code of a ``None`` from ``finish`` (``FALLBACK_REASONS``); ``None``
        after an accepted result."""
        return self._reason

    @property
    def stderr_tail(self) -> str:
        """Sanitized, bounded tail of the worker's stderr."""
        return sanitize_tail(b"".join(self._stderr))

    def _note(self, reason: str) -> None:
        with self._reason_lock:
            if self._reason is None:  # the first cause is the one that counts
                self._reason = reason

    def _progress(self) -> None:
        with self._progress_lock:
            self._last_progress = self._clock()

    def start(self) -> None:
        """Start the worker and its reader, stderr and PUT threads. A failure abandons the overlap
        and the caller carries on sequentially: ``start_failed`` when the unlink, ``Popen`` or a
        thread cannot start, ``worker_exit`` when the worker exited before it read its config (a
        broken pipe on the config write). ``fcd.xml`` and the old done marker are removed
        first."""
        try:
            self._fcd_path.unlink(missing_ok=True)
            (self._fcd_path.parent / DONE_FILE).unlink(missing_ok=True)
            self._proc = subprocess.Popen(  # noqa: S603 - fixed argument list, no shell
                self._command,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                start_new_session=True,  # SUMO's SIGTERM-forwarding group is not ours to share
            )
        except OSError:
            self._abandon("start_failed")
            return
        try:
            assert self._proc.stdin is not None
            self._proc.stdin.write((self._config.to_json() + "\n").encode())
            self._proc.stdin.flush()  # stdin stays open until the "done" line
        except OSError:
            self._abandon(self._config_write_reason(self._proc))
            return
        try:
            self._pool = ThreadPoolExecutor(
                max_workers=UPLOAD_THREADS, thread_name_prefix="traj-put"
            )
            self._reader = threading.Thread(target=self._read, name="traj-read", daemon=True)
            self._reader.start()
            self._err_reader = threading.Thread(
                target=self._read_stderr, name="traj-err", daemon=True
            )
            self._err_reader.start()
        except RuntimeError:  # "can't start new thread": no reader means no overlap
            self._abandon("start_failed")

    def _config_write_reason(self, proc: subprocess.Popen[bytes]) -> str:
        """The config line could not be written: a worker that exited on its own is the cause."""
        try:
            self.worker_exit_code = proc.wait(timeout=_WORKER_GRACE_SECONDS)
        except subprocess.TimeoutExpired:
            return "start_failed"  # alive with its stdin gone: killed by _abandon
        return "worker_exit"

    def _abandon(self, reason: str) -> None:
        self._abandoned = True
        self._note(reason)
        self._kill()  # a reader that did start sees end of file and ends
        if self._pool is not None:
            self._pool.shutdown(wait=False)

    def signal_done(self) -> None:
        """SUMO has exited cleanly: tell the worker over stdin that it may read ``fcd.xml`` to its
        end and stop."""
        proc = self._proc
        if self._abandoned or proc is None or proc.stdin is None:
            return
        with self._progress_lock:
            self._done_at = self._clock()
        try:
            proc.stdin.write(b"done\n")
            proc.stdin.flush()
            proc.stdin.close()
        except (OSError, ValueError):
            self._failed = True
            if not self._runner_killed:  # a kill by the runner already has its own reason
                try:
                    code: int | None = proc.wait(timeout=_WORKER_GRACE_SECONDS)
                except subprocess.TimeoutExpired:
                    code = None
                # a worker that already died with a failure is the cause, not the broken pipe
                self._note("worker_exit" if code not in (None, 0) else "done_signal_failed")
            self._kill()

    def _kill(self) -> None:
        proc = self._proc
        if proc is None:
            return
        if proc.poll() is None:
            self._runner_killed = True  # set before the signal: readers of the flag see it first
            proc.kill()
        try:
            if proc.stdin is not None:
                proc.stdin.close()
        except (OSError, ValueError):
            pass

    def _read_stderr(self) -> None:
        assert self._proc is not None and self._proc.stderr is not None
        try:
            while chunk := self._proc.stderr.read(512):
                self._stderr.append(chunk)
        except (OSError, ValueError):
            pass

    def _wait_for_slot(self) -> None:
        """Block until a PUT slot is free or the run is stopped. The time spent here is S3
        backpressure, not a worker stall, so ``_stalled`` is paused; leaving counts as progress."""
        with self._progress_lock:
            self._slot_waiting = True
        try:
            while not self._slots.acquire(timeout=_WAIT_SLICE_SECONDS):
                if self._stop.is_set():
                    return
        finally:
            with self._progress_lock:
                self._last_progress = self._clock()
                self._slot_waiting = False

    def _read(self) -> None:
        assert self._proc is not None
        assert self._proc.stdout is not None
        end_of_stream = False
        try:
            while not self._stop.is_set():
                frame = read_frame(self._proc.stdout)
                if frame is None:
                    end_of_stream = True
                    break
                self._progress()
                header, body = frame
                if header.get("type") == "end":
                    self._end_chunks = int(header["chunks"])
                    self._ok = True
                    break
                self._wait_for_slot()
                if self._stop.is_set() or self._failed:
                    break  # a slot acquired here is irrelevant: the run is being abandoned
                assert self._pool is not None
                with self._lock:
                    self._windows[int(header["chunkIndex"])] = (
                        header["startSimTimeSeconds"],
                        header["endSimTimeSeconds"],
                    )
                    self._futures.append(self._pool.submit(self._put, header, body))
        except Exception:  # noqa: BLE001 - a torn pipe or bad frame means "fall back"
            self._failed = True
        finally:
            if not self._ok:
                if end_of_stream:  # the worker closed its stdout: let it exit with its own code
                    try:
                        self._proc.wait(timeout=_WORKER_GRACE_SECONDS)
                    except subprocess.TimeoutExpired:
                        pass
                self._kill()  # a failed run must not leave the worker blocked on the pipe
            self._ended.set()

    def _put(self, header: dict[str, object], body: bytes) -> ChunkTiming:
        try:
            started = time.perf_counter()
            self._uploader.put(str(header["key"]), body, GZIP)
            return ChunkTiming(
                int(header["chunkIndex"]),  # type: ignore[call-overload]
                int(header["parseMs"]),  # type: ignore[call-overload]
                int(header["encodeMs"]),  # type: ignore[call-overload]
                round((time.perf_counter() - started) * 1000),
            )
        except RunTerminated:
            self._failed = True  # not a fallback: the caller's control.check() raises
            raise
        except BaseException:
            self._note("put_failed")  # before _failed: the reader then kills the worker
            self._failed = True
            raise
        finally:
            self._progress()  # a completed PUT is progress, whatever its outcome
            self._slots.release()

    def finish(self, control: RunControl) -> TrajectoryUpload | None:
        """Wait for the worker and the PUTs. ``RunTerminated`` and the wall-clock limit surface
        from ``control.check`` within 0.1 s, also on the way to a fallback (so SIGTERM is never
        logged as one). Returns ``None`` when the overlapped result cannot be trusted, with the
        worker killed and ``fallback_reason`` set; the caller then runs the sequential path. An
        accepted result clears ``fallback_reason``."""
        result = self._finish(control)
        if result is None:
            self._kill()
            if self._proc is not None:
                try:
                    self.worker_exit_code = self._proc.wait(timeout=_WORKER_GRACE_SECONDS)
                except subprocess.TimeoutExpired:  # pragma: no cover - SIGKILL cannot be ignored
                    pass
            if self._err_reader is not None:
                self._err_reader.join(timeout=_WORKER_GRACE_SECONDS)
            control.check()
            self._note("tail_incomplete")  # only when no other cause was recorded
        else:
            with self._reason_lock:
                self._reason = None  # a stall noted after the worker had finished is not a cause
        return result

    def _stalled(self) -> bool:
        """No progress for ``no_progress_seconds`` after done, while the reader was not waiting
        for a PUT slot and had not ended."""
        with self._progress_lock:
            now = self._clock()
            if self._done_at is None or self._slot_waiting or self._ended.is_set():
                return False
            return now - max(self._done_at, self._last_progress) > self._no_progress

    def _finish(self, control: RunControl) -> TrajectoryUpload | None:
        if self._abandoned:
            return None
        waited = time.perf_counter()
        while not self._ended.wait(_WAIT_SLICE_SECONDS):
            control.check()
            if self._stalled():
                self._note("no_progress")
                self._kill()  # the reader sees EOF and ends
        control.check()
        with self._lock:
            futures = list(self._futures)
        timings: list[ChunkTiming] = []
        for future in futures:
            while True:
                try:
                    timings.append(future.result(timeout=_WAIT_SLICE_SECONDS))
                    break
                except TimeoutError:
                    control.check()
                except RunTerminated:
                    raise
                except Exception:  # noqa: BLE001 - the PUT failed: fall back
                    self._failed = True
                    self._note("put_failed")
                    break
        if self._proc is not None:
            try:
                code: int | None = self._proc.wait(timeout=_WORKER_GRACE_SECONDS)
            except subprocess.TimeoutExpired:
                code = None
                self._failed = True
                self._note("worker_linger")  # it outlived the end of its stream
                self._kill()
            self.worker_exit_code = code
            if code is not None and code != 0:
                self._failed = True
                if not self._runner_killed:  # a kill by the runner is not the worker's exit
                    self._note("worker_exit")
        if self._failed or not self._ok:
            return None  # finish() records tail_incomplete when nothing else was noted
        timings.sort(key=lambda t: t.chunk_index)
        indices = [t.chunk_index for t in timings]
        if (
            not timings
            or indices != list(range(1, len(timings) + 1))
            or len(timings) != self._end_chunks
        ):
            self._note("index_mismatch")
            return None
        try:
            windows = [clamped_window(*self._windows[index], self._duration) for index in indices]
        except TrajectoryError:
            self._note("index_mismatch")
            return None
        return TrajectoryUpload(
            windows, timings, True, round((time.perf_counter() - waited) * 1000)
        )

    def abort(self) -> None:
        """Stop everything; safe to call more than once and after ``finish``."""
        self._stop.set()
        self._kill()
        proc = self._proc
        if proc is not None:
            try:
                proc.wait(timeout=_WORKER_GRACE_SECONDS)
            except subprocess.TimeoutExpired:  # pragma: no cover - SIGKILL cannot be ignored
                pass
        if self._reader is not None:
            self._reader.join(timeout=_WORKER_GRACE_SECONDS)
        if self._err_reader is not None:
            self._err_reader.join(timeout=_WORKER_GRACE_SECONDS)
        if proc is not None:
            for stream in (proc.stdout, proc.stderr):
                if stream is not None:
                    stream.close()
        if self._pool is not None:
            self._pool.shutdown(wait=True, cancel_futures=True)
