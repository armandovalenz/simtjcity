"""Overlapped trajectory upload and the concurrent uploader (no SUMO binary needed).

The central claim: tailing ``fcd.xml`` while it is written and uploading chunks from a worker
process gives the same objects, byte for byte, as the sequential path over the finished file."""

from __future__ import annotations

import io
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st
from simtj_contracts import VEHICLE_CLASSES

from simtj_runner import trajectory_upload
from simtj_runner import upload as upload_module
from simtj_runner.checksums import sha256_checksum
from simtj_runner.control import RunControl, RunTerminated
from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.fcd_tail import FcdTail, FcdTailError, tail_steps
from simtj_runner.manifest import OutputKeys
from simtj_runner.projection import SumoProjection
from simtj_runner.test_trajectories import _recorded_projection
from simtj_runner.testing.zona_rio import RecordingStore
from simtj_runner.trajectories import iter_fcd, steps_from_segment
from simtj_runner.trajectory_upload import (
    DONE_FILE,
    OverlappedTrajectoryUpload,
    clamped_window,
    sanitize_tail,
    upload_trajectories_sequential,
)
from simtj_runner.trajectory_worker import (
    ChunkFrame,
    WorkerConfig,
    produce,
    read_frame,
    write_frame,
)
from simtj_runner.upload import OrderedUploader, UploadOrderError

PROJECT = "prj-ovl"
RUN = "run-ovl"
CORRELATION = "11111111-2222-3333-4444-555555555555"
SAMPLE = 1
VTYPE = sorted(VEHICLE_CLASSES)[0]
HEADER = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    "<!-- generated on today by test, options: fcd output /tmp/x/fcd.xml -->\n"
    '<fcd-export xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
    'xsi:noNamespaceSchemaLocation="http://sumo.dlr.de/xsd/fcd_file.xsd">\n'
)
FOOTER = "</fcd-export>\n"
KEYS = OutputKeys(PROJECT, RUN)

Step = tuple[int, list[tuple[int, float, float]]]  # time, [(vehicle number, x, y)]


class _Clock:
    def now_iso(self) -> str:
        return "2026-01-01T00:00:00.000Z"

    def monotonic(self) -> float:
        return 0.0


def _control() -> RunControl:
    return RunControl(_Clock(), 0.0, 3600)


def _projection() -> SumoProjection:
    return SumoProjection(_recorded_projection(), (0.0, 0.0))


def fcd_text(steps: list[Step]) -> str:
    lines = []
    for time_s, vehicles in steps:
        if not vehicles:
            lines.append(f'    <timestep time="{time_s:.2f}"/>\n')
            continue
        lines.append(f'    <timestep time="{time_s:.2f}">\n')
        for number, x, y in vehicles:
            lines.append(
                f'        <vehicle id="veh-{number}" x="{x:.2f}" y="{y:.2f}" angle="90.00" '
                f'type="{VTYPE}" speed="8.00"/>\n'
            )
        lines.append("    </timestep>\n")
    return HEADER + "".join(lines) + FOOTER


@st.composite
def fcd_steps(draw: st.DrawFn) -> list[Step]:
    count = draw(st.integers(1, 25))
    times = sorted(draw(st.sets(st.integers(0, 600), min_size=count, max_size=count)))
    steps: list[Step] = []
    for time_s in times:
        numbers = draw(st.lists(st.integers(0, 7), max_size=4, unique=True))
        vehicles = [
            (n, draw(st.floats(496300.0, 505300.0)), draw(st.floats(3595400.0, 3600500.0)))
            for n in numbers
        ]
        steps.append((time_s, vehicles))
    return steps


CAPS = st.tuples(st.integers(4, 12), st.integers(4, 8))  # (max_frames, max_vehicles) >= one step


def _uploader(store: RecordingStore, terminated: Callable[[], bool] = lambda: False) -> Any:
    return OrderedUploader(store, KEYS, CORRELATION, terminated)


def _sequential(
    fcd: Path, max_frames: int, max_vehicles: int
) -> tuple[RecordingStore, list[tuple[int | float, int | float]]]:
    store = RecordingStore()
    result = upload_trajectories_sequential(
        fcd_path=fcd,
        projection=_projection(),
        uploader=_uploader(store),
        control=_control(),
        run_id=RUN,
        project_id=PROJECT,
        sample_seconds=SAMPLE,
        duration_seconds=700,
        max_frames=max_frames,
        max_vehicles=max_vehicles,
    )
    return store, result.windows


def _config(fcd: Path, max_frames: int, max_vehicles: int) -> WorkerConfig:
    return WorkerConfig(
        fcd_path=str(fcd),
        projection=_recorded_projection(),
        net_offset=(0.0, 0.0),
        run_id=RUN,
        project_id=PROJECT,
        sample_seconds=SAMPLE,
        duration_seconds=700,
        max_frames=max_frames,
        max_vehicles=max_vehicles,
    )


def _writer(path: Path, text: str, pieces: list[int], done: threading.Event) -> threading.Thread:
    """Append ``text`` to ``path`` in pieces cut at arbitrary bytes (mid-tag included), the way a
    buffered writer exposes a file, then set ``done``."""
    data = text.encode()
    cuts = sorted({min(len(data), p) for p in pieces} | {len(data)})

    def run() -> None:
        previous = 0
        with path.open("wb") as handle:
            for cut in cuts:
                handle.write(data[previous:cut])
                handle.flush()
                previous = cut
                time.sleep(0.0005)
        done.set()

    thread = threading.Thread(target=run)
    thread.start()
    return thread


# --- the tailer ----------------------------------------------------------------------------


@given(steps=fcd_steps(), cuts=st.lists(st.integers(1, 4000), max_size=12))
@settings(suppress_health_check=[HealthCheck.function_scoped_fixture])
def test_property_37_tail_segments_parse_to_the_steps_of_the_whole_file(
    tmp_path_factory: pytest.TempPathFactory, steps: list[Step], cuts: list[int]
) -> None:
    """Feature: simulation-lifecycle, Property 37: A tailed fcd.xml parses to the steps of the
    finished file.
    Validates: Requirements 12.9. Any split of the byte stream gives, segment by segment,
    the steps ``iter_fcd`` reads from the finished file, and the tail check accepts the end."""
    path = tmp_path_factory.mktemp("tail") / "fcd.xml"
    text = fcd_text(steps)
    path.write_text(text)
    expected = list(iter_fcd(path, _projection()))
    data = text.encode()
    points = sorted({min(len(data), c) for c in cuts} | {len(data)})
    tail, got, previous = FcdTail(), [], 0
    for point in points:
        segment = tail.feed(data[previous:point])
        previous = point
        if segment:
            got += steps_from_segment(segment, _projection())
    tail.finish()
    assert got == expected


def test_a_partial_final_timestep_is_an_error_not_a_step() -> None:
    text = fcd_text([(0, [(1, 497000.0, 3596000.0)]), (1, [(1, 497001.0, 3596000.0)])])
    cut = text.index('<timestep time="1.00">') + 30  # inside the second timestep
    tail = FcdTail()
    segment = tail.feed(text.encode()[:cut])
    assert len(steps_from_segment(segment, _projection())) == 1  # only the complete one
    with pytest.raises(FcdTailError):
        tail.finish()


def test_a_missing_file_after_done_is_an_error(tmp_path: Path) -> None:
    with pytest.raises(FcdTailError):
        list(tail_steps(tmp_path / "fcd.xml", _projection(), lambda: True))


# --- identical bytes -----------------------------------------------------------------------


@given(steps=fcd_steps(), caps=CAPS, cuts=st.lists(st.integers(1, 4000), max_size=8))
@settings(suppress_health_check=[HealthCheck.function_scoped_fixture])
def test_property_38_tailed_chunks_equal_the_sequential_objects_byte_for_byte(
    tmp_path_factory: pytest.TempPathFactory,
    steps: list[Step],
    caps: tuple[int, int],
    cuts: list[int],
) -> None:
    """Feature: simulation-lifecycle, Property 38: Overlapped chunks equal the sequential objects
    byte for byte.
    Validates: Requirements 12.9. With the file written in arbitrary pieces while the
    worker logic tails it, every chunk (key, gzip bytes, index, window) equals the sequential
    path's, at any frame and vehicle cap, including a chunk closed by a cap in the middle of the
    stream."""
    max_frames, max_vehicles = caps
    directory = tmp_path_factory.mktemp("ovl")
    fcd = directory / "fcd.xml"
    sequential_fcd = directory / "whole.xml"
    sequential_fcd.write_text(fcd_text(steps))
    expected_store, expected_windows = _sequential(sequential_fcd, max_frames, max_vehicles)

    done = threading.Event()
    emitted: list[ChunkFrame] = []
    writer = _writer(fcd, fcd_text(steps), cuts, done)
    try:
        produce(
            _config(fcd, max_frames, max_vehicles),
            emitted.append,
            is_done=done.is_set,
            sleep=lambda s: time.sleep(0.0005),
        )
    finally:
        writer.join()
    assert {f.key: f.body for f in emitted} == expected_store.objects
    assert [f.chunk_index for f in emitted] == list(range(1, len(emitted) + 1))
    assert [clamped_window(f.start, f.end, 700) for f in emitted] == expected_windows


def test_frames_round_trip_and_a_torn_frame_is_rejected() -> None:
    import io

    buffer = io.BytesIO()
    write_frame(buffer, {"type": "chunk", "key": "k"}, b"abc")
    write_frame(buffer, {"type": "end"})
    buffer.seek(0)
    first = read_frame(buffer)
    assert first is not None and first[0]["key"] == "k" and first[1] == b"abc"
    second = read_frame(buffer)
    assert second is not None and second[0]["type"] == "end"
    assert read_frame(buffer) is None
    with pytest.raises(ValueError, match="torn"):
        read_frame(io.BytesIO(buffer.getvalue()[:-1][: 4 + 40]))


# --- the worker process --------------------------------------------------------------------


def _overlap(
    fcd: Path,
    store: RecordingStore,
    *,
    caps: tuple[int, int] = (7, 5),
    command: list[str] | None = None,
    uploader: Any = None,
    **options: Any,
) -> OverlappedTrajectoryUpload:
    return OverlappedTrajectoryUpload(
        fcd_path=fcd,
        projection_string=_recorded_projection(),
        net_offset=(0.0, 0.0),
        uploader=uploader or _uploader(store),
        run_id=RUN,
        project_id=PROJECT,
        sample_seconds=SAMPLE,
        duration_seconds=700,
        max_frames=caps[0],
        max_vehicles=caps[1],
        worker_command=command,
        **options,
    )


def _run_overlapped(
    fcd: Path,
    steps: list[Step],
    caps: tuple[int, int],
    store: RecordingStore,
    *,
    command: list[str] | None = None,
    control: RunControl | None = None,
    pieces: list[int] | None = None,
    uploader: Any = None,
    before_start: Callable[[], None] = lambda: None,
    **options: Any,
) -> Any:
    overlap = _overlap(fcd, store, caps=caps, command=command, uploader=uploader, **options)
    done = threading.Event()
    before_start()
    overlap.start()
    try:
        writer = _writer(fcd, fcd_text(steps), pieces or [50, 400, 900], done)
        writer.join()
        overlap.signal_done()
        return overlap.finish(control or _control())
    finally:
        overlap.abort()


STEPS: list[Step] = [
    (t, [(n, 497000.0 + 10 * t + n, 3596000.0 + n) for n in range(t % 4 + 1)]) for t in range(40)
]


@pytest.mark.parametrize("caps", [(4, 4), (7, 5), (4000, 4000)])
def test_the_worker_process_uploads_the_same_objects_as_the_sequential_path(
    tmp_path: Path, caps: tuple[int, int]
) -> None:
    (tmp_path / "whole.xml").write_text(fcd_text(STEPS))
    expected, windows = _sequential(tmp_path / "whole.xml", *caps)
    store = RecordingStore()
    result = _run_overlapped(tmp_path / "fcd.xml", STEPS, caps, store)
    assert result is not None and result.overlapped
    assert store.objects == expected.objects
    assert {k: sha256_checksum(v) for k, v in store.objects.items()} == {
        k: sha256_checksum(v) for k, v in expected.objects.items()
    }
    assert result.windows == windows
    assert len(result.timings) == len(expected.objects)
    assert caps[0] == 4000 or len(expected.objects) > 1  # the small caps really split the stream
    assert all(corr == CORRELATION for _k, _t, corr in store.puts)


def test_a_worker_that_fails_gives_none_so_the_caller_falls_back(tmp_path: Path) -> None:
    store = RecordingStore()
    command = [sys.executable, "-c", "import sys; sys.stdin.read(); sys.exit(3)"]
    assert _run_overlapped(tmp_path / "fcd.xml", STEPS, (7, 5), store, command=command) is None


def test_a_worker_that_dies_after_some_chunks_never_counts_as_success(tmp_path: Path) -> None:
    script = (
        "import sys, os\n"
        "from simtj_runner import trajectory_worker as w\n"
        "cfg = w.WorkerConfig.from_json(sys.stdin.readline())\n"
        "out = sys.stdout.buffer\n"
        "def emit(f):\n"
        "    w.write_frame(out, {'type': 'chunk', 'key': f.key, 'chunkIndex': f.chunk_index,\n"
        "        'startSimTimeSeconds': f.start, 'endSimTimeSeconds': f.end,\n"
        "        'parseMs': 0, 'encodeMs': 0}, f.body)\n"
        "    os._exit(0)\n"  # exits cleanly after one chunk, with no end frame
        "w.produce(cfg, emit, is_done=lambda: False)\n"
    )
    store = RecordingStore()
    command = [sys.executable, "-c", script]
    assert _run_overlapped(tmp_path / "fcd.xml", STEPS, (4, 4), store, command=command) is None


def test_a_slow_worker_still_gives_identical_objects(tmp_path: Path) -> None:
    (tmp_path / "whole.xml").write_text(fcd_text(STEPS))
    expected, _ = _sequential(tmp_path / "whole.xml", 7, 5)
    lag = (
        "import time; time.sleep(1.5)\n"
        "from simtj_runner.trajectory_worker import main\n"
        "raise SystemExit(main())\n"
    )
    store = RecordingStore()
    result = _run_overlapped(
        tmp_path / "fcd.xml", STEPS, (7, 5), store, command=[sys.executable, "-c", lag]
    )
    assert result is not None and store.objects == expected.objects


def test_a_failed_put_gives_none_and_the_sequential_retry_fails_with_exit_6(
    tmp_path: Path,
) -> None:
    (tmp_path / "whole.xml").write_text(fcd_text(STEPS))
    expected, _ = _sequential(tmp_path / "whole.xml", 7, 5)
    bad_key = sorted(expected.objects)[1]
    store = RecordingStore(fail_put_for={bad_key})
    assert _run_overlapped(tmp_path / "fcd.xml", STEPS, (7, 5), store) is None
    with pytest.raises(RunnerFailure) as failure:
        upload_trajectories_sequential(
            fcd_path=tmp_path / "whole.xml",
            projection=_projection(),
            uploader=_uploader(store),
            control=_control(),
            run_id=RUN,
            project_id=PROJECT,
            sample_seconds=SAMPLE,
            duration_seconds=700,
            max_frames=7,
            max_vehicles=5,
        )
    assert failure.value.exit_code is RunnerExit.INFRASTRUCTURE_ERROR


def test_a_chunk_put_twice_with_equal_bytes_is_accepted_after_a_fallback(tmp_path: Path) -> None:
    (tmp_path / "whole.xml").write_text(fcd_text(STEPS))
    store, _ = _sequential(tmp_path / "whole.xml", 7, 5)
    first = dict(store.objects)
    again = upload_trajectories_sequential(
        fcd_path=tmp_path / "whole.xml",
        projection=_projection(),
        uploader=_uploader(store),
        control=_control(),
        run_id=RUN,
        project_id=PROJECT,
        sample_seconds=SAMPLE,
        duration_seconds=700,
        max_frames=7,
        max_vehicles=5,
    )
    assert store.objects == first and len(again.windows) == len(first)


def test_termination_stops_the_worker_and_raises_run_terminated(tmp_path: Path) -> None:
    store = RecordingStore()
    control = _control()
    overlap = OverlappedTrajectoryUpload(
        fcd_path=tmp_path / "fcd.xml",
        projection_string=_recorded_projection(),
        net_offset=(0.0, 0.0),
        uploader=_uploader(store, lambda: control.terminated),
        run_id=RUN,
        project_id=PROJECT,
        sample_seconds=SAMPLE,
        duration_seconds=700,
    )
    overlap.start()
    proc = overlap._proc  # noqa: SLF001
    assert proc is not None and proc.poll() is None  # waiting for an fcd.xml that never comes
    control.terminate()
    try:
        with pytest.raises(RunTerminated):
            overlap.finish(control)
    finally:
        overlap.abort()
    assert proc.poll() is not None
    assert store.objects == {}


# --- the concurrent uploader ---------------------------------------------------------------


def test_put_concurrent_uploads_everything_and_the_manifest_sees_every_checksum() -> None:
    store = RecordingStore()
    uploader = _uploader(store)
    items = [
        (f"x-{i}.xml", (lambda i=i: f"<a>{i}</a>".encode()), "application/xml") for i in range(20)
    ]
    timings = uploader.put_concurrent(items, max_workers=6)
    assert len(timings) == 20 and len(uploader.checksums) == 20
    assert all(key in store.objects for key in uploader.checksums)
    assert {c for _k, _t, c in store.puts} == {CORRELATION}


def test_put_concurrent_raises_the_first_failure_and_exits_6() -> None:
    store = RecordingStore(fail_put_for={KEYS.output("b.xml")})
    uploader = _uploader(store)
    items = [(n, (lambda: b"<a/>"), "application/xml") for n in ("a.xml", "b.xml", "c.xml")]
    with pytest.raises(RunnerFailure) as failure:
        uploader.put_concurrent(items)
    assert failure.value.exit_code is RunnerExit.INFRASTRUCTURE_ERROR


def test_a_412_with_another_checksum_still_fails_in_the_pool() -> None:
    store = RecordingStore()
    store.objects[KEYS.output("a.xml")] = b"different"
    with pytest.raises(RunnerFailure):
        _uploader(store).put_concurrent([("a.xml", lambda: b"<a/>", "application/xml")])


def test_termination_stops_the_pool_before_any_write() -> None:
    store = RecordingStore()
    uploader = _uploader(store, lambda: True)
    with pytest.raises(RunTerminated):
        uploader.put_concurrent([("a.xml", lambda: b"<a/>", "application/xml")])
    assert store.objects == {}


def test_the_manifest_waits_for_every_put_and_is_written_once() -> None:
    gate, started = threading.Event(), threading.Event()

    class SlowStore(RecordingStore):
        def put_new(self, key: str, body: bytes, content_type: str, *, correlation_id: str) -> None:
            started.set()
            gate.wait(5)
            super().put_new(key, body, content_type, correlation_id=correlation_id)

    uploader = _uploader(SlowStore())
    thread = threading.Thread(target=uploader.put, args=("a.xml", b"<a/>", "application/xml"))
    thread.start()
    assert started.wait(5)
    with pytest.raises(UploadOrderError, match="waits"):
        uploader.put_manifest({})
    gate.set()
    thread.join()
    assert len(uploader.checksums) == 1


# --- review findings: re-put without a read, fallback after a partial overlap ----------------


class DenyGetStore(RecordingStore):
    """The deployed runner role has no ``GetObject`` on run outputs: any read fails."""

    def get(self, key: str) -> bytes:
        self.gets.append(key)
        raise PermissionError("GetObject is denied")


def test_a_key_this_process_wrote_is_not_sent_again_and_never_read() -> None:
    store = DenyGetStore()
    uploader = _uploader(store)
    first = uploader.put("a.xml", b"<a/>", "application/xml")
    assert uploader.put("a.xml", b"<a/>", "application/xml") == first
    assert len(store.puts) == 1 and store.gets == []


def test_a_key_this_process_wrote_with_other_bytes_exits_6_without_a_request() -> None:
    store = DenyGetStore()
    uploader = _uploader(store)
    uploader.put("a.xml", b"<a/>", "application/xml")
    with pytest.raises(RunnerFailure) as failure:
        uploader.put("a.xml", b"<b/>", "application/xml")
    assert failure.value.exit_code is RunnerExit.INFRASTRUCTURE_ERROR
    assert len(store.puts) == 1 and store.gets == []


def _failed_overlap_then_sequential(
    tmp_path: Path, sequential_steps: list[Step]
) -> tuple[DenyGetStore, RecordingStore, Any]:
    """The overlap writes chunks 1..k and fails on the last chunk's PUT; the sequential path then
    runs over ``sequential_steps`` with the same uploader and a store whose reads are denied."""
    (tmp_path / "whole.xml").write_text(fcd_text(STEPS))
    expected, _ = _sequential(tmp_path / "whole.xml", 7, 5)
    last = sorted(expected.objects)[-1]
    store = DenyGetStore(fail_put_for={last})
    uploader = _uploader(store)
    assert _run_overlapped(tmp_path / "fcd.xml", STEPS, (7, 5), store, uploader=uploader) is None
    written = set(store.objects)
    assert written and written < set(expected.objects)  # chunks 1..k, not all
    store.fail_put_for.clear()
    (tmp_path / "again.xml").write_text(fcd_text(sequential_steps))
    return store, expected, uploader


def test_fallback_after_a_partial_overlap_with_equal_bytes_needs_no_read(tmp_path: Path) -> None:
    store, expected, uploader = _failed_overlap_then_sequential(tmp_path, STEPS)
    result = upload_trajectories_sequential(
        fcd_path=tmp_path / "again.xml",
        projection=_projection(),
        uploader=uploader,
        control=_control(),
        run_id=RUN,
        project_id=PROJECT,
        sample_seconds=SAMPLE,
        duration_seconds=700,
        max_frames=7,
        max_vehicles=5,
    )
    assert store.objects == expected.objects and len(result.windows) == len(expected.objects)
    assert store.gets == []


def test_fallback_after_a_partial_overlap_with_other_bytes_exits_6(tmp_path: Path) -> None:
    moved = [(t, [(n, x + 25.0, y) for n, x, y in v]) for t, v in STEPS]
    store, _expected, uploader = _failed_overlap_then_sequential(tmp_path, moved)
    with pytest.raises(RunnerFailure) as failure:
        upload_trajectories_sequential(
            fcd_path=tmp_path / "again.xml",
            projection=_projection(),
            uploader=uploader,
            control=_control(),
            run_id=RUN,
            project_id=PROJECT,
            sample_seconds=SAMPLE,
            duration_seconds=700,
            max_frames=7,
            max_vehicles=5,
        )
    assert failure.value.exit_code is RunnerExit.INFRASTRUCTURE_ERROR
    assert store.gets == []


# --- review findings: the manifest guard ------------------------------------------------------


def test_a_put_is_refused_once_the_manifest_write_has_started(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("simtj_runner.upload.manifest_bytes", lambda _m: b"{}\n")
    gate, started = threading.Event(), threading.Event()

    class SlowManifest(RecordingStore):
        def put_new(self, key: str, body: bytes, content_type: str, *, correlation_id: str) -> None:
            if key == KEYS.manifest:
                started.set()
                gate.wait(5)
            super().put_new(key, body, content_type, correlation_id=correlation_id)

    uploader = _uploader(SlowManifest())
    thread = threading.Thread(target=uploader.put_manifest, args=({},))
    thread.start()
    try:
        assert started.wait(5)
        with pytest.raises(UploadOrderError):
            uploader.put("late.xml", b"<a/>", "application/xml")
    finally:
        gate.set()
        thread.join()


def test_a_failed_manifest_write_clears_the_guard(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("simtj_runner.upload.manifest_bytes", lambda _m: b"{}\n")
    store = RecordingStore(fail_put_for={KEYS.manifest})
    uploader = _uploader(store)
    with pytest.raises(RunnerFailure):
        uploader.put_manifest({})
    uploader.put("a.xml", b"<a/>", "application/xml")  # not refused: nothing was written


# --- review findings: stale work directory ----------------------------------------------------


def test_a_stale_work_directory_is_never_read_as_this_runs_trajectories(tmp_path: Path) -> None:
    old = [(0, [(99, 497000.0, 3596000.0)]), (1, [(99, 497001.0, 3596000.0)])]
    (tmp_path / "whole.xml").write_text(fcd_text(STEPS))
    expected, _ = _sequential(tmp_path / "whole.xml", 7, 5)

    def seed_stale() -> None:
        (tmp_path / "fcd.xml").write_text(fcd_text(old))
        (tmp_path / DONE_FILE).write_bytes(b"")

    store = RecordingStore()
    overlap = _overlap(tmp_path / "fcd.xml", store)
    seed_stale()
    overlap.start()
    try:
        assert not (tmp_path / "fcd.xml").exists() and not (tmp_path / DONE_FILE).exists()
        done = threading.Event()
        _writer(tmp_path / "fcd.xml", fcd_text(STEPS), [50, 400, 900], done).join()
        overlap.signal_done()
        result = overlap.finish(_control())
    finally:
        overlap.abort()
    assert result is not None and store.objects == expected.objects  # no veh-99 chunk


# --- review findings: worker lifecycle --------------------------------------------------------

_PRELUDE = (
    "import sys, threading, time\n"
    "from simtj_runner import trajectory_worker as w\n"
    "cfg = w.WorkerConfig.from_json(sys.stdin.readline())\n"
    "out = sys.stdout.buffer\n"
    "done = threading.Event()\n"
    "threading.Thread(target=lambda: (sys.stdin.readline(), done.set()), daemon=True).start()\n"
    "def emit(f, skip=()):\n"
    "    if f.chunk_index in skip: return\n"
    "    w.write_frame(out, {'type': 'chunk', 'key': f.key, 'chunkIndex': f.chunk_index,\n"
    "        'startSimTimeSeconds': f.start, 'endSimTimeSeconds': f.end,\n"
    "        'parseMs': 0, 'encodeMs': 0}, f.body)\n"
)


def _script(body: str) -> list[str]:
    return [sys.executable, "-c", _PRELUDE + body]


@pytest.mark.parametrize(
    "body",
    [
        "n, _, _ = w.produce(cfg, emit, is_done=done.is_set)\n"
        "w.write_frame(out, {'type': 'end', 'chunks': n + 1})\n",  # end count disagrees
        "n, _, _ = w.produce(cfg, lambda f: emit(f, skip=(1,)), is_done=done.is_set)\n"
        "w.write_frame(out, {'type': 'end', 'chunks': n - 1})\n",  # indices do not start at 1
    ],
    ids=["end-count", "index-gap"],
)
def test_an_end_count_or_index_mismatch_falls_back(tmp_path: Path, body: str) -> None:
    store = RecordingStore()
    overlap = _overlap(tmp_path / "fcd.xml", store, command=_script(body))
    overlap.start()
    try:
        _writer(tmp_path / "fcd.xml", fcd_text(STEPS), [50, 400], threading.Event()).join()
        overlap.signal_done()
        assert overlap.finish(_control()) is None
    finally:
        overlap.abort()
    assert overlap.fallback_reason == "index_mismatch"


def test_a_worker_that_hangs_after_its_end_frame_is_killed_and_falls_back(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(trajectory_upload, "_WORKER_GRACE_SECONDS", 0.3)
    body = (
        "n, _, _ = w.produce(cfg, emit, is_done=done.is_set)\n"
        "w.write_frame(out, {'type': 'end', 'chunks': n})\n"
        "time.sleep(600)\n"
    )
    store = RecordingStore()
    overlap = _overlap(tmp_path / "fcd.xml", store, command=_script(body))
    overlap.start()
    proc = overlap._proc  # noqa: SLF001
    try:
        _writer(tmp_path / "fcd.xml", fcd_text(STEPS), [50, 400], threading.Event()).join()
        overlap.signal_done()
        assert overlap.finish(_control()) is None
        assert proc is not None and proc.poll() is not None  # killed before finish returned
    finally:
        overlap.abort()
    assert overlap.fallback_reason == "worker_linger"


def test_a_worker_with_no_progress_after_done_is_killed_and_falls_back(tmp_path: Path) -> None:
    body = "done.wait(); time.sleep(600)\n"  # never emits a frame
    store = RecordingStore()
    overlap = _overlap(tmp_path / "fcd.xml", store, command=_script(body), no_progress_seconds=0.3)
    overlap.start()
    proc = overlap._proc  # noqa: SLF001
    try:
        overlap.signal_done()
        assert overlap.finish(_control()) is None
        assert proc is not None and proc.poll() is not None
    finally:
        overlap.abort()
    assert overlap.fallback_reason == "no_progress"


def test_a_worker_that_cannot_start_falls_back_with_start_failed(tmp_path: Path) -> None:
    store = RecordingStore()
    overlap = _overlap(
        tmp_path / "fcd.xml", store, command=[str(tmp_path / "no-such-worker-binary")]
    )
    overlap.start()  # must not raise
    try:
        overlap.signal_done()  # must not raise either
        assert overlap.finish(_control()) is None
    finally:
        overlap.abort()
    assert overlap.fallback_reason == "start_failed"


def test_a_failed_done_signal_falls_back_with_done_signal_failed(tmp_path: Path) -> None:
    store = RecordingStore()
    overlap = _overlap(
        tmp_path / "fcd.xml",
        store,
        command=[sys.executable, "-c", "import sys; sys.stdin.readline()"],  # exits after config
    )
    overlap.start()
    proc = overlap._proc  # noqa: SLF001
    assert proc is not None
    try:
        proc.wait()  # the read end of the stdin pipe is now closed
        overlap.signal_done()  # BrokenPipeError is absorbed
        assert overlap.finish(_control()) is None
    finally:
        overlap.abort()
    assert overlap.fallback_reason == "done_signal_failed"


def test_a_worker_failure_is_reported_with_its_exit_code_and_a_sanitized_stderr(
    tmp_path: Path,
) -> None:
    secret = "AKIA" + "A" * 24
    body = f"sys.stderr.write('boom {secret} me@example.org\\n')\nsys.exit(3)\n"
    store = RecordingStore()
    overlap = _overlap(tmp_path / "fcd.xml", store, command=_script(body))
    overlap.start()
    try:
        overlap.signal_done()
        assert overlap.finish(_control()) is None
    finally:
        overlap.abort()
    assert overlap.fallback_reason == "worker_exit" and overlap.worker_exit_code == 3
    assert "boom" in overlap.stderr_tail
    assert secret not in overlap.stderr_tail and "example.org" not in overlap.stderr_tail


def test_sanitize_tail_is_bounded_and_printable() -> None:
    tail = sanitize_tail(b"x\x00\xff\n" * 1000)
    assert len(tail) <= 300 and tail.isprintable()


def test_sigterm_with_puts_in_flight_raises_run_terminated_not_a_fallback(
    tmp_path: Path,
) -> None:
    gate, started = threading.Event(), threading.Event()

    class BlockedStore(RecordingStore):
        def put_new(self, key: str, body: bytes, content_type: str, *, correlation_id: str) -> None:
            started.set()
            gate.wait(10)
            super().put_new(key, body, content_type, correlation_id=correlation_id)

    control = _control()
    store = BlockedStore()
    overlap = _overlap(
        tmp_path / "fcd.xml", store, uploader=_uploader(store, lambda: control.terminated)
    )
    overlap.start()
    proc = overlap._proc  # noqa: SLF001
    try:
        _writer(tmp_path / "fcd.xml", fcd_text(STEPS), [50, 400], threading.Event()).join()
        overlap.signal_done()
        assert started.wait(10)  # at least one PUT is in flight
        control.terminate()
        gate.set()
        with pytest.raises(RunTerminated):
            overlap.finish(control)
    finally:
        gate.set()
        overlap.abort()
    assert overlap.fallback_reason is None and proc is not None and proc.poll() is not None
    for future in overlap._futures:  # noqa: SLF001
        if not future.cancelled():
            assert not isinstance(future.exception(), ValueError)  # no over-released semaphore


# --- review findings: BOM and comments between timesteps ---------------------------------------


def test_a_bom_and_comments_between_timesteps_parse_like_the_whole_file(tmp_path: Path) -> None:
    text = fcd_text(STEPS[:6])
    marker = '    <timestep time="3.00"'
    text = text.replace(marker, "    <!-- a comment -->\n" + marker, 1)
    data = b"\xef\xbb\xbf" + text.encode()
    path = tmp_path / "bom.xml"
    path.write_bytes(data)
    expected = list(iter_fcd(path, _projection()))
    tail, got = FcdTail(), []
    for index in range(0, len(data), 37):  # odd piece size: cuts fall inside tags and comments
        segment = tail.feed(data[index : index + 37])
        if segment:
            got += steps_from_segment(segment, _projection())
    tail.finish()
    assert got == expected and len(got) == 6


# --- review 2: the no-progress deadline measures the worker, not S3 ---------------------------


class _FakeClock:
    """Monotonic seconds that move only when a test moves them. Counts the reads made by the
    main thread, which is where ``finish`` runs the stall check."""

    def __init__(self) -> None:
        self.now = 1000.0
        self.main_reads = 0

    def __call__(self) -> float:
        if threading.current_thread() is threading.main_thread():
            self.main_reads += 1
        return self.now


def _wait_until(predicate: Callable[[], bool], what: str) -> None:
    for _ in range(20_000):  # bounded: about 20 s of polling at most
        if predicate():
            return
        time.sleep(0.001)
    raise AssertionError(what)


def test_slow_puts_after_done_are_backpressure_not_a_worker_stall(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Every PUT after SUMO exits "takes" 1 s on the injected clock, against a 0.3 s deadline,
    and one PUT runs at a time, so the reader waits for a slot again and again. The clock moves
    only while the reader waits for a slot or has ended (checked under the overlap's progress
    lock), and a PUT that moved it during a slot wait completes only after the stall check has
    read the moved clock. So every slow PUT is seen by the deadline while it is still in flight,
    and the outcome does not depend on thread timing: the healthy worker is accepted, with no
    reason. Before the fix the deadline counted the slot wait as a stall and killed the worker."""
    monkeypatch.setattr(trajectory_upload, "_WAIT_SLICE_SECONDS", 0.01)  # faster stall checks
    (tmp_path / "whole.xml").write_text(fcd_text(STEPS))
    expected, windows = _sequential(tmp_path / "whole.xml", 4, 4)
    clock = _FakeClock()
    holder: dict[str, OverlappedTrajectoryUpload] = {}
    seen_in_flight: list[str] = []  # PUTs the stall check saw while they were still running
    one_at_a_time = threading.Lock()  # a throttled bucket: PUTs queue behind each other

    class SlowStore(RecordingStore):
        def put_new(self, key: str, body: bytes, content_type: str, *, correlation_id: str) -> None:
            with one_at_a_time:
                overlap = holder["overlap"]
                state: dict[str, Any] = {}

                def advance() -> bool:
                    with overlap._progress_lock:  # noqa: SLF001
                        waiting = overlap._slot_waiting  # noqa: SLF001
                        if overlap._done_at is None or not (  # noqa: SLF001
                            waiting or overlap._ended.is_set()  # noqa: SLF001
                        ):
                            return False
                        clock.now += 1.0  # this PUT takes 1 s, over the 0.3 s deadline
                        state.update(waiting=waiting, reads=clock.main_reads)
                        return True

                _wait_until(advance, "the reader never waited for a slot after done")
                if state["waiting"]:  # hold this PUT until a stall check has seen the moved clock
                    _wait_until(  # or until the reader ended: then no stall check runs again
                        lambda: clock.main_reads > state["reads"] or overlap._ended.is_set(),  # noqa: SLF001
                        "no stall check ran",
                    )
                    if clock.main_reads > state["reads"]:
                        seen_in_flight.append(key)
                super().put_new(key, body, content_type, correlation_id=correlation_id)

    store = SlowStore()
    overlap = _overlap(
        tmp_path / "fcd.xml", store, caps=(4, 4), no_progress_seconds=0.3, clock=clock
    )
    holder["overlap"] = overlap
    overlap.start()
    try:
        _writer(tmp_path / "fcd.xml", fcd_text(STEPS), [50, 400, 900], threading.Event()).join()
        overlap.signal_done()
        result = overlap.finish(_control())
    finally:
        overlap.abort()
    assert result is not None and result.overlapped
    assert overlap.fallback_reason is None
    assert store.objects == expected.objects and result.windows == windows
    assert len(seen_in_flight) >= 5  # the backpressure really happened, several times
    done_at = overlap._done_at  # noqa: SLF001
    assert done_at is not None and clock.now - done_at >= 10 * 0.3  # far past the deadline


def test_a_completed_put_counts_as_progress_and_the_deadline_still_fires_after(
    tmp_path: Path,
) -> None:
    """Pure rule, no worker process: a PUT that takes 1 s on the injected clock resets the 0.3 s
    deadline when it completes; with no further progress the deadline then fires."""
    clock = _FakeClock()

    class SlowUploader:
        def put(self, name_or_key: str, body: bytes, content_type: str) -> str:
            clock.now += 1.0
            return sha256_checksum(body)

    overlap = _overlap(
        tmp_path / "fcd.xml",
        RecordingStore(),
        uploader=SlowUploader(),
        no_progress_seconds=0.3,
        clock=clock,
    )
    overlap._done_at = clock.now  # noqa: SLF001 - SUMO has exited
    assert overlap._slots.acquire(blocking=False)  # noqa: SLF001 - the reader's slot for this PUT
    overlap._put({"key": "k", "chunkIndex": 1, "parseMs": 0, "encodeMs": 0}, b"x")  # noqa: SLF001
    assert not overlap._stalled()  # noqa: SLF001 - 1 s after done, but the PUT just completed
    clock.now += 0.31
    assert overlap._stalled()  # noqa: SLF001


def test_an_accepted_result_carries_no_stale_fallback_reason(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A stall noted after the worker had already written everything does not stop acceptance;
    the accepted result then must not report it."""
    overlap = _overlap(tmp_path / "fcd.xml", RecordingStore())
    overlap._note("no_progress")  # noqa: SLF001
    accepted = trajectory_upload.TrajectoryUpload(overlapped=True)
    monkeypatch.setattr(overlap, "_finish", lambda _control: accepted)
    assert overlap.finish(_control()) is accepted
    assert overlap.fallback_reason is None


# --- review 2: the fallback reason is the first cause -----------------------------------------


def test_a_put_failure_during_the_simulation_is_reported_as_put_failed(tmp_path: Path) -> None:
    """Chunk 1's PUT fails while SUMO is still running. The reader then kills the worker on its
    next frame and the done signal meets a dead pipe; neither is reported as ``worker_exit``.
    The other PUTs wait until chunk 1 has failed, so the reader cannot drain every pre-done frame
    first: the order of events is fixed, not raced."""
    (tmp_path / "whole.xml").write_text(fcd_text(STEPS))
    expected, _ = _sequential(tmp_path / "whole.xml", 4, 4)
    assert len(expected.objects) >= 6  # chunks 1..5 are emitted before done, plus the last
    first_key = sorted(expected.objects)[0]
    failed = threading.Event()
    holder: dict[str, OverlappedTrajectoryUpload] = {}

    class FailFirst(RecordingStore):
        def put_new(self, key: str, body: bytes, content_type: str, *, correlation_id: str) -> None:
            if key == first_key:
                failed.set()
                raise OSError("injected failure")
            # hold this PUT's slot until the overlap has recorded chunk 1's failure, so the
            # next slot the reader gets comes with the failure already visible
            for _ in range(10_000):
                if holder["overlap"]._failed:  # noqa: SLF001
                    break
                time.sleep(0.001)
            super().put_new(key, body, content_type, correlation_id=correlation_id)

    store = FailFirst()
    overlap = _overlap(tmp_path / "fcd.xml", store, caps=(4, 4))
    holder["overlap"] = overlap
    overlap.start()
    proc = overlap._proc  # noqa: SLF001
    assert proc is not None
    try:
        _writer(tmp_path / "fcd.xml", fcd_text(STEPS), [50, 400, 900], threading.Event()).join()
        assert failed.wait(10)
        proc.wait(timeout=10)  # still "during the simulation": the runner killed the worker
        overlap.signal_done()  # meets the pipe the runner closed
        assert overlap.finish(_control()) is None
    finally:
        overlap.abort()
    assert overlap.fallback_reason == "put_failed"


def test_a_worker_that_exits_before_reading_its_config_is_a_worker_exit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """``Popen`` succeeds, the worker exits ``3`` before the config line is written, so the write
    breaks the pipe. That is the worker's exit, not a start failure. The patched ``Popen`` waits
    for the exit before returning, so the broken pipe is certain, not a race."""
    real_popen = subprocess.Popen

    def exited_first(*args: Any, **kwargs: Any) -> subprocess.Popen[bytes]:
        proc = real_popen(*args, **kwargs)
        proc.wait(timeout=30)
        return proc

    monkeypatch.setattr(trajectory_upload.subprocess, "Popen", exited_first)
    store = RecordingStore()
    overlap = _overlap(
        tmp_path / "fcd.xml", store, command=[sys.executable, "-c", "raise SystemExit(3)"]
    )
    overlap.start()  # must not raise
    try:
        assert overlap._reader is None  # noqa: SLF001 - abandoned before any thread started
        overlap.signal_done()
        assert overlap.finish(_control()) is None
    finally:
        overlap.abort()
    assert overlap.fallback_reason == "worker_exit" and overlap.worker_exit_code == 3


# --- review 2: a thread that cannot start abandons the overlap --------------------------------


def test_a_thread_start_failure_abandons_the_overlap_and_the_run_continues(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "whole.xml").write_text(fcd_text(STEPS))
    expected, windows = _sequential(tmp_path / "whole.xml", 7, 5)

    def no_threads(*_args: Any, **_kwargs: Any) -> Any:
        raise RuntimeError("can't start new thread")

    monkeypatch.setattr(trajectory_upload, "ThreadPoolExecutor", no_threads)
    store = RecordingStore()
    uploader = _uploader(store)
    overlap = _overlap(tmp_path / "fcd.xml", store, uploader=uploader)
    overlap.start()  # must not raise
    proc = overlap._proc  # noqa: SLF001
    try:
        _writer(tmp_path / "fcd.xml", fcd_text(STEPS), [50, 400, 900], threading.Event()).join()
        overlap.signal_done()
        assert overlap.finish(_control()) is None
    finally:
        overlap.abort()
    assert overlap.fallback_reason == "start_failed"
    assert proc is not None and proc.poll() is not None  # the worker did not outlive the abandon
    assert store.objects == {}
    result = upload_trajectories_sequential(  # what the pipeline does next
        fcd_path=tmp_path / "fcd.xml",
        projection=_projection(),
        uploader=uploader,
        control=_control(),
        run_id=RUN,
        project_id=PROJECT,
        sample_seconds=SAMPLE,
        duration_seconds=700,
        max_frames=7,
        max_vehicles=5,
    )
    assert store.objects == expected.objects and result.windows == windows


# --- review 2: stdin end of file without "done" is an abort -----------------------------------


@pytest.mark.parametrize(
    ("stdin_tail", "exit_code", "ends"),
    [(b"", 3, False), (b"done\n", 0, True)],
    ids=["eof-aborts", "done-finishes"],
)
def test_stdin_end_of_file_without_done_aborts_the_worker(
    tmp_path: Path, stdin_tail: bytes, exit_code: int, ends: bool
) -> None:
    """The fcd file is complete, so a worker that took end of file for "done" would write an end
    frame and exit 0. Only the explicit ``done`` line may do that."""
    fcd = tmp_path / "fcd.xml"
    fcd.write_text(fcd_text(STEPS))
    proc = subprocess.Popen(
        [sys.executable, "-m", "simtj_runner.trajectory_worker"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    config = (_config(fcd, 7, 5).to_json() + "\n").encode()
    out, err = proc.communicate(config + stdin_tail, timeout=60)  # then stdin is closed
    types: list[str] = []
    stream = io.BytesIO(out)
    while True:
        try:
            frame = read_frame(stream)
        except ValueError:  # the abort may cut a frame
            break
        if frame is None:
            break
        types.append(frame[0]["type"])
    assert proc.returncode == exit_code
    assert ("end" in types) is ends
    if not ends:
        assert b"StdinClosed" in err


# --- review 2: concurrent puts of one key send one PUT ----------------------------------------


@pytest.mark.parametrize("equal", [True, False], ids=["equal-bytes", "other-bytes"])
def test_concurrent_puts_of_one_key_send_a_single_put(
    monkeypatch: pytest.MonkeyPatch, equal: bool
) -> None:
    """The first put of ``a.xml`` is held inside the store. A second put of the same key never
    reaches the store: with other bytes it exits 6 at once, with equal bytes it waits for the
    first and returns its checksum. The store denies reads, so no ``412`` -> ``GET`` either."""
    gate, started, waiting = threading.Event(), threading.Event(), threading.Event()
    attempts: list[str] = []  # every PUT that reached the store, finished or not

    class GatedDenyGet(DenyGetStore):
        def put_new(self, key: str, body: bytes, content_type: str, *, correlation_id: str) -> None:
            attempts.append(key)
            started.set()
            assert gate.wait(10)
            super().put_new(key, body, content_type, correlation_id=correlation_id)

    original_wait = upload_module._Reservation.wait  # noqa: SLF001

    def observed_wait(self: Any) -> bool:
        waiting.set()  # the second put found the reservation
        return original_wait(self)  # type: ignore[no-any-return]

    monkeypatch.setattr(upload_module._Reservation, "wait", observed_wait)  # noqa: SLF001
    store = GatedDenyGet()
    uploader = _uploader(store)
    results: dict[str, str] = {}
    first = threading.Thread(
        target=lambda: results.__setitem__("first", uploader.put("a.xml", b"<a/>", "text/xml"))
    )
    first.start()
    second: threading.Thread | None = None
    try:
        assert started.wait(10)  # the first PUT is in flight
        if equal:
            second = threading.Thread(
                target=lambda: results.__setitem__(
                    "second", uploader.put("a.xml", b"<a/>", "text/xml")
                )
            )
            second.start()
            assert waiting.wait(10)
        else:
            with pytest.raises(RunnerFailure) as failure:
                uploader.put("a.xml", b"<b/>", "text/xml")
            assert failure.value.exit_code is RunnerExit.INFRASTRUCTURE_ERROR
            assert not waiting.is_set()  # decided at once, without waiting for the first
    finally:
        gate.set()
        first.join(10)
        if second is not None:
            second.join(10)
    assert results["first"] == sha256_checksum(b"<a/>")
    if equal:
        assert results["second"] == results["first"]
    assert attempts == [KEYS.output("a.xml")] and len(store.puts) == 1 and store.gets == []
    assert store.objects == {KEYS.output("a.xml"): b"<a/>"}
