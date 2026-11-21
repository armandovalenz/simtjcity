"""Ordered upload (design "Result manifest and upload", requirements 2.5, 5.11, 13.3, 13.5).

Every output goes through ``OrderedUploader.put``; ``manifest.json`` goes through
``put_manifest`` and only after every ``put``, exactly once. Each key comes from the Key_Builder
(via ``OutputKeys``), must start with the Output_Prefix, and is written with ``If-None-Match: *``
and ``correlation-id`` metadata. A ``412`` is accepted only when the existing object has the same
SHA-256 (an upload retried inside one process); any other failure exits ``6``.

A key this process already wrote is never sent again: an equal checksum returns without a PUT, a
different one exits ``6``. That makes a fallback re-put independent of any S3 read (the runner's
role has no ``GetObject`` on run outputs). The ``412`` -> ``GET`` path remains only for keys this
process did not write; on Fargate that read is denied, so such a ``412`` exits ``6`` there (an SDK
retry whose first PUT landed fails closed). Concurrent puts of one key are serialized by a
per-key reservation, so a key is never sent twice at once.

``put`` is thread-safe, so outputs can be written concurrently (``put_concurrent``, and the
overlapped trajectory upload). The manifest rules do not change: ``put_manifest`` refuses to start
while any ``put`` is in flight and, from the moment it passes that check, makes every later
``put`` refuse (until the manifest write fails, which clears the flag). The SIGTERM flag is read
before every write.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Final

from simtj_contracts import KeyBuilderError

from simtj_runner.checksums import sha256_checksum
from simtj_runner.control import RunTerminated
from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.manifest import OutputKeys, manifest_bytes
from simtj_runner.ports import BlobStore, ObjectExists

DEFAULT_UPLOAD_WORKERS: Final[int] = 8
MANIFEST_NAME: Final[str] = "manifest.json"
METRICS_NAME: Final[str] = "metrics.json"


class UploadOrderError(RuntimeError):
    """A caller defect: ``manifest.json`` through ``put``, a second manifest, or a ``put`` after
    the manifest. Never a user error."""


def _upload_failure() -> RunnerFailure:
    return RunnerFailure(RunnerExit.INFRASTRUCTURE_ERROR, "UPLOAD_FAILED")


class _Reservation:
    """The first ``put`` of a key, in flight: its checksum, and whether its write succeeded."""

    def __init__(self, checksum: str) -> None:
        self.checksum = checksum
        self.done = threading.Event()
        self.ok = False

    def wait(self) -> bool:
        """Block until the first write ends; ``True`` when it succeeded."""
        self.done.wait()
        return self.ok


class OrderedUploader:
    def __init__(
        self,
        store: BlobStore,
        keys: OutputKeys,
        correlation_id: str,
        terminated: Callable[[], bool] = lambda: False,
    ) -> None:
        self._store = store
        self._keys = keys
        self._correlation_id = correlation_id
        self._terminated = terminated
        self._checksums: dict[str, str] = {}
        self._reserved: dict[str, _Reservation] = {}  # keys whose first write is in flight
        self._manifest_written = False
        self._manifest_pending = False
        self._inflight = 0
        self._lock = threading.Lock()  # guards the five fields above
        self._manifest_lock = threading.Lock()  # one manifest write at a time

    @property
    def checksums(self) -> dict[str, str]:
        """``{S3 key: checksum}`` of every uploaded object except the manifest (13.3)."""
        with self._lock:
            return dict(self._checksums)

    def _key_for(self, name_or_key: str) -> str:
        if name_or_key.startswith("projects/"):
            key = name_or_key
        elif name_or_key == METRICS_NAME:
            key = self._keys.metrics
        else:
            try:
                key = self._keys.output(name_or_key)
            except KeyBuilderError:
                raise UploadOrderError("name is not an uploadable output") from None
        if key == self._keys.manifest or not key.startswith(self._keys.prefix):
            raise UploadOrderError("key is not an uploadable output")
        return key

    def _write(self, key: str, body: bytes, content_type: str, checksum: str | None = None) -> str:
        checksum = checksum or sha256_checksum(body)
        try:
            self._store.put_new(key, body, content_type, correlation_id=self._correlation_id)
        except ObjectExists:
            try:
                existing = self._store.get(key)
            except Exception:  # noqa: BLE001 - any read failure is exit 6
                raise _upload_failure() from None
            if sha256_checksum(existing) != checksum:
                raise _upload_failure() from None
        except Exception:  # noqa: BLE001 - any other write failure is exit 6
            raise _upload_failure() from None
        return checksum

    def put(self, name_or_key: str, body: bytes, content_type: str) -> str:
        """Upload one output; returns its ``sha256:`` checksum. Refuses ``manifest.json``.
        Thread-safe. Raises ``RunTerminated`` instead of writing after SIGTERM.

        The check and the write are atomic per key: the first ``put`` of a key reserves it under
        ``_lock``. A concurrent ``put`` of the same key never sends a second PUT: with other bytes
        it exits ``6`` at once, with equal bytes it waits for the first and returns its checksum,
        or exits ``6`` when the first write failed. A later ``put`` after a failed write may try
        again."""
        key = self._key_for(name_or_key)
        checksum = sha256_checksum(body)
        with self._lock:
            if self._manifest_written or self._manifest_pending:
                raise UploadOrderError("nothing is uploaded after the manifest")
            self._inflight += 1
        try:
            if self._terminated():
                raise RunTerminated
            mine: _Reservation | None = None
            with self._lock:
                known = self._checksums.get(key)
                other = self._reserved.get(key) if known is None else None
                if known is None and other is None:
                    mine = _Reservation(checksum)
                    self._reserved[key] = mine
            if known is not None:  # written by this process: compare in memory, no S3 read
                if known != checksum:
                    raise _upload_failure()
                return known
            if other is not None:  # being written by another thread right now
                if other.checksum != checksum or not other.wait():
                    raise _upload_failure()
                return checksum
            assert mine is not None
            try:
                self._write(key, body, content_type, checksum)
                with self._lock:
                    self._checksums[key] = checksum
                mine.ok = True
            finally:
                with self._lock:
                    del self._reserved[key]
                mine.done.set()
            return checksum
        finally:
            with self._lock:
                self._inflight -= 1

    def put_concurrent(
        self,
        items: Sequence[tuple[str, Callable[[], bytes], str]],
        *,
        max_workers: int = DEFAULT_UPLOAD_WORKERS,
    ) -> dict[str, float]:
        """Upload ``(name_or_key, body producer, content type)`` items on a bounded pool and
        return only when every one is done. The producer runs in the worker (so gzip overlaps
        other PUTs). On the first failure the items not yet started are dropped and that
        failure is raised; ``RunTerminated`` takes precedence over a failed write. Returns
        ``{name_or_key: seconds}`` (production plus PUT) for the phase logs."""
        if not items:
            return {}

        def one(item: tuple[str, Callable[[], bytes], str]) -> tuple[str, float]:
            name, produce, content_type = item
            started = time.perf_counter()
            self.put(name, produce(), content_type)
            return name, time.perf_counter() - started

        timings: dict[str, float] = {}
        failure: BaseException | None = None
        with ThreadPoolExecutor(max_workers=max(1, min(max_workers, len(items)))) as pool:
            futures = [pool.submit(one, item) for item in items]
            for future in futures:
                try:
                    name, seconds = future.result()
                    timings[name] = seconds
                except BaseException as error:  # noqa: BLE001 - re-raised below
                    for other in futures:
                        other.cancel()
                    if failure is None or isinstance(error, RunTerminated):
                        failure = error
        if failure is not None:
            raise failure
        return timings

    def put_manifest(self, manifest: Any) -> str:
        """Upload ``manifest.json`` last and once. Checks the SIGTERM flag first (6.8)."""
        with self._manifest_lock:
            with self._lock:
                if self._manifest_written:
                    raise UploadOrderError("the manifest is written once")
                if self._inflight or self._manifest_pending:
                    raise UploadOrderError("the manifest waits for every upload")
                self._manifest_pending = True
            try:
                if self._terminated():
                    raise RunTerminated
                checksum = self._write(
                    self._keys.manifest, manifest_bytes(manifest), "application/json"
                )
            except BaseException:
                with self._lock:
                    self._manifest_pending = False
                raise
            with self._lock:
                self._manifest_written = True
            return checksum
