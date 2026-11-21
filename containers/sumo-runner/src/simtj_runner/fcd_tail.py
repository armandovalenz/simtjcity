"""Read ``fcd.xml`` while SUMO is still writing it (overlapped trajectory upload).

``FcdTail`` cuts the growing byte stream at timestep boundaries: only whole ``<timestep>``
elements (``<timestep ...>...</timestep>`` or the self-closing ``<timestep .../>``) are handed on,
so a partly written timestep is never parsed. ``tail_steps`` polls the file and yields the same
``FcdStep`` values ``iter_fcd`` yields for the finished file (same conversion code), then checks
the tail of the file once the writer is done.

Anything unexpected raises ``FcdTailError``. The caller never repairs it: it discards the
overlapped result and runs the sequential path, which reproduces the original behaviour.
"""

from __future__ import annotations

import re
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from simtj_runner.projection import SumoProjection
from simtj_runner.trajectories import FcdStep, steps_from_segment

_BOUNDARY: Final[re.Pattern[bytes]] = re.compile(rb"</timestep>|<timestep\b[^>]*/>")
_ROOT_OPEN: Final[bytes] = b"<fcd-export"
_ROOT_CLOSE: Final[bytes] = b"</fcd-export>"
_MAX_HEADER_BYTES: Final[int] = 1 << 20
READ_BYTES: Final[int] = 4 << 20
POLL_SECONDS: Final[float] = 0.05


class FcdTailError(Exception):
    """``fcd.xml`` is not the stream the tailer can follow. No value is echoed."""


class FcdTail:
    """Incremental splitter: ``feed`` returns complete timesteps, ``finish`` checks the end."""

    def __init__(self) -> None:
        self._pending = bytearray()
        self._header_done = False

    def feed(self, data: bytes) -> bytes:
        """Append ``data``; return the bytes of every timestep now complete (``b""`` if none)."""
        self._pending += data
        if not self._header_done:
            start = self._pending.find(_ROOT_OPEN)
            end = self._pending.find(b">", start) if start >= 0 else -1
            if end < 0:
                if len(self._pending) > _MAX_HEADER_BYTES:
                    raise FcdTailError("no fcd-export root element")
                return b""
            if self._pending[end - 1 : end] == b"/":
                raise FcdTailError("empty fcd-export root element")
            del self._pending[: end + 1]
            self._header_done = True
        last = -1
        for match in _BOUNDARY.finditer(self._pending):
            last = match.end()
        if last < 0:
            return b""
        segment = bytes(self._pending[:last])
        del self._pending[:last]
        return segment

    def finish(self) -> None:
        """The writer is done and the file is read to its end: only the root's closing tag may
        remain. A partial timestep, a missing closing tag or an unread header is an error."""
        if not self._header_done or bytes(self._pending).strip() != _ROOT_CLOSE:
            raise FcdTailError("fcd.xml does not end after a complete timestep")


@dataclass
class TailStats:
    """Seconds spent sleeping for the writer (idle) and bytes read, for the phase logs."""

    idle_seconds: float = 0.0
    bytes_read: int = 0


def tail_steps(
    path: Path,
    projection: SumoProjection,
    is_done: Callable[[], bool],
    *,
    stats: TailStats | None = None,
    poll_seconds: float = POLL_SECONDS,
    read_bytes: int = READ_BYTES,
    sleep: Callable[[float], None] = time.sleep,
) -> Iterator[FcdStep]:
    """Yield the timesteps of ``path`` as they are written, until ``is_done()`` is true and the
    file is read to its end. ``is_done`` is read before the final read, so bytes written before
    it turned true are never missed."""
    stats = stats if stats is not None else TailStats()
    tail = FcdTail()
    handle = None
    try:
        while True:
            done = is_done()
            if handle is None:
                try:
                    handle = path.open("rb")
                except FileNotFoundError:
                    if done:
                        raise FcdTailError("fcd.xml was never written") from None
                    _idle(stats, sleep, poll_seconds)
                    continue
            data = handle.read(read_bytes)
            if data:
                stats.bytes_read += len(data)
                segment = tail.feed(data)
                if segment:
                    yield from steps_from_segment(segment, projection)
                continue
            if done:
                break
            _idle(stats, sleep, poll_seconds)
    finally:
        if handle is not None:
            handle.close()
    tail.finish()


def _idle(stats: TailStats, sleep: Callable[[float], None], seconds: float) -> None:
    started = time.perf_counter()
    sleep(seconds)
    stats.idle_seconds += time.perf_counter() - started
