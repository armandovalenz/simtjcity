"""The trajectory worker: a separate, low-priority process that turns ``fcd.xml`` into gzip chunks
while SUMO is still running (overlapped upload).

It runs in its own process, not a thread, so its XML parsing, projection and JSON work never
compete for the GIL with the TraCI loop of the runner. It lowers its own priority with ``nice``.
It never talks to S3: it writes framed chunk objects to stdout and the runner uploads them. It
uses ``tail_steps`` -> ``chunk_frames`` -> ``trajectory_object``, the code of the sequential
path, so chunk boundaries, keys and gzip bytes are the same by construction.

Wire format on stdout, repeated: ``u32 big-endian header length``, a JSON header, then
``header["bodyLen"]`` body bytes. Header ``type`` is ``chunk`` (``key``, ``chunkIndex``,
``startSimTimeSeconds``, ``endSimTimeSeconds``, ``parseMs``, ``encodeMs``, ``bodyLen``) or, last,
``end`` (``chunks``, ``parseMs``, ``encodeMs``, ``bodyLen`` 0). No ``end`` frame means failure.

Run as ``python -m simtj_runner.trajectory_worker`` with one JSON configuration line on stdin.
The runner then keeps stdin open. The line ``done`` means "SUMO has exited, read ``fcd.xml`` to
its end and stop". End of file, or any other line, without ``done`` first means the runner is gone
or gave up: the worker aborts with exit ``3`` and writes no end frame. There is no marker file, so
nothing stale on disk can say "done". Exit codes: ``0`` end frame written, ``3`` any failure. A
failure echoes only the exception class name to stderr, never a value.
"""

from __future__ import annotations

import json
import os
import struct
import sys
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, BinaryIO, Final

from simtj_contracts._generated.constants import (
    MAX_FRAMES_PER_TRAJECTORY_CHUNK,
    MAX_VEHICLES_PER_TRAJECTORY_CHUNK,
)

from simtj_runner.fcd_tail import POLL_SECONDS, TailStats, tail_steps
from simtj_runner.projection import SumoProjection
from simtj_runner.trajectories import chunk_frames, trajectory_object

NICE_INCREMENT: Final[int] = 10
EXIT_FAILED: Final[int] = 3
DONE_LINE: Final[str] = "done"
MAX_HEADER_BYTES: Final[int] = 1 << 16
MAX_BODY_BYTES: Final[int] = 64 << 20
_LENGTH: Final[struct.Struct] = struct.Struct(">I")


@dataclass(frozen=True)
class WorkerConfig:
    fcd_path: str
    projection: str
    net_offset: tuple[float, float]
    run_id: str
    project_id: str
    sample_seconds: int
    duration_seconds: int
    max_frames: int = MAX_FRAMES_PER_TRAJECTORY_CHUNK
    max_vehicles: int = MAX_VEHICLES_PER_TRAJECTORY_CHUNK

    def to_json(self) -> str:
        return json.dumps(
            {
                "fcdPath": self.fcd_path,
                "projection": self.projection,
                "netOffset": list(self.net_offset),
                "runId": self.run_id,
                "projectId": self.project_id,
                "sampleSeconds": self.sample_seconds,
                "durationSeconds": self.duration_seconds,
                "maxFrames": self.max_frames,
                "maxVehicles": self.max_vehicles,
            }
        )

    @staticmethod
    def from_json(text: str) -> WorkerConfig:
        raw = json.loads(text)
        return WorkerConfig(
            fcd_path=raw["fcdPath"],
            projection=raw["projection"],
            net_offset=(float(raw["netOffset"][0]), float(raw["netOffset"][1])),
            run_id=raw["runId"],
            project_id=raw["projectId"],
            sample_seconds=int(raw["sampleSeconds"]),
            duration_seconds=int(raw["durationSeconds"]),
            max_frames=int(raw["maxFrames"]),
            max_vehicles=int(raw["maxVehicles"]),
        )


@dataclass(frozen=True)
class ChunkFrame:
    key: str
    chunk_index: int
    start: int | float
    end: int | float
    parse_ms: int
    encode_ms: int
    body: bytes


def write_frame(out: BinaryIO, header: dict[str, Any], body: bytes = b"") -> None:
    header = {**header, "bodyLen": len(body)}
    raw = json.dumps(header, sort_keys=True, separators=(",", ":")).encode()
    out.write(_LENGTH.pack(len(raw)) + raw + body)
    out.flush()


def read_frame(stream: BinaryIO) -> tuple[dict[str, Any], bytes] | None:
    """One frame, or ``None`` at a clean end of stream. A torn or oversized frame raises
    ``ValueError``."""
    prefix = stream.read(_LENGTH.size)
    if not prefix:
        return None
    if len(prefix) != _LENGTH.size:
        raise ValueError("torn frame")
    (length,) = _LENGTH.unpack(prefix)
    if length > MAX_HEADER_BYTES:
        raise ValueError("oversized header")
    raw = stream.read(length)
    if len(raw) != length:
        raise ValueError("torn frame")
    header = json.loads(raw)
    body_len = header["bodyLen"]
    if not isinstance(body_len, int) or not 0 <= body_len <= MAX_BODY_BYTES:
        raise ValueError("oversized body")
    body = stream.read(body_len) if body_len else b""
    if len(body) != body_len:
        raise ValueError("torn frame")
    return header, body


def produce(
    config: WorkerConfig,
    emit: Callable[[ChunkFrame], None],
    *,
    is_done: Callable[[], bool],
    sleep: Callable[[float], None] = time.sleep,
) -> tuple[int, int, int]:
    """Emit every chunk of ``fcd.xml`` as it completes; return ``(chunks, parse_ms, encode_ms)``.

    ``parse_ms`` per chunk is the active time (reading, XML parse, WGS84 conversion, chunking)
    since the previous chunk, with the time asleep waiting for SUMO taken out."""
    projection = SumoProjection(config.projection, config.net_offset)
    stats = TailStats()
    steps = tail_steps(
        Path(config.fcd_path),
        projection,
        is_done,
        stats=stats,
        sleep=sleep,
        poll_seconds=POLL_SECONDS,
    )
    chunks = parse_total = encode_total = 0
    mark = time.perf_counter()
    idle_mark = 0.0
    for chunk in chunk_frames(
        steps,
        run_id=config.run_id,
        sample_seconds=config.sample_seconds,
        duration_seconds=config.duration_seconds,
        max_frames=config.max_frames,
        max_vehicles=config.max_vehicles,
    ):
        parsed = time.perf_counter()
        parse_ms = max(0, round((parsed - mark - (stats.idle_seconds - idle_mark)) * 1000))
        key, body = trajectory_object(chunk, config.project_id)
        encoded = time.perf_counter()
        encode_ms = round((encoded - parsed) * 1000)
        emit(
            ChunkFrame(
                key,
                chunk["chunkIndex"],
                chunk["startSimTimeSeconds"],
                chunk["endSimTimeSeconds"],
                parse_ms,
                encode_ms,
                body,
            )
        )
        chunks += 1
        parse_total += parse_ms
        encode_total += encode_ms
        mark = time.perf_counter()
        idle_mark = stats.idle_seconds
    return chunks, parse_total, encode_total


def main() -> int:
    out = sys.stdout.buffer
    sys.stdout = sys.stderr  # nothing but frames may reach the pipe
    try:
        os.nice(NICE_INCREMENT)
    except OSError:  # pragma: no cover - priority is best effort
        pass
    parent = os.getppid()

    def sleep(seconds: float) -> None:
        time.sleep(seconds)
        if os.getppid() != parent:  # the runner is gone: stop instead of waiting forever
            raise SystemExit(EXIT_FAILED)

    try:
        config = WorkerConfig.from_json(sys.stdin.readline())

        def emit(frame: ChunkFrame) -> None:
            write_frame(
                out,
                {
                    "type": "chunk",
                    "key": frame.key,
                    "chunkIndex": frame.chunk_index,
                    "startSimTimeSeconds": frame.start,
                    "endSimTimeSeconds": frame.end,
                    "parseMs": frame.parse_ms,
                    "encodeMs": frame.encode_ms,
                },
                frame.body,
            )

        done = threading.Event()

        def watch_stdin() -> None:
            try:
                line = sys.stdin.readline()
            except Exception:  # noqa: BLE001 - an unreadable stdin is an abort
                line = ""
            if line.strip() == DONE_LINE:
                done.set()
                return
            # End of file (or anything else) without the done line: the runner is gone or gave
            # up. Abort at once, even while the main thread is blocked on a full stdout pipe:
            # exit 3 and no end frame, so nothing can read this as a finished stream.
            sys.stderr.write("worker failed: StdinClosed\n")
            sys.stderr.flush()
            os._exit(EXIT_FAILED)

        threading.Thread(target=watch_stdin, name="done-watch", daemon=True).start()
        chunks, parse_ms, encode_ms = produce(config, emit, is_done=done.is_set, sleep=sleep)
        write_frame(
            out, {"type": "end", "chunks": chunks, "parseMs": parse_ms, "encodeMs": encode_ms}
        )
    except Exception as error:  # noqa: BLE001 - any failure is "fall back"
        sys.stderr.write(f"worker failed: {type(error).__name__}\n")  # class name only
        return EXIT_FAILED
    return 0


if __name__ == "__main__":
    sys.exit(main())
