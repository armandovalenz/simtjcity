"""Ordered upload (design "Result manifest and upload", requirements 2.5, 5.11, 13.3, 13.5).

Every output goes through ``OrderedUploader.put``; ``manifest.json`` goes through
``put_manifest`` and only after every ``put``, exactly once. Each key comes from the Key_Builder
(via ``OutputKeys``), must start with the Output_Prefix, and is written with ``If-None-Match: *``
and ``correlation-id`` metadata. A ``412`` is accepted only when the existing object has the same
SHA-256 (an upload retried inside one process); any other failure exits ``6``.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, Final

from simtj_contracts import KeyBuilderError

from simtj_runner.checksums import sha256_checksum
from simtj_runner.control import RunTerminated
from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.manifest import OutputKeys, manifest_bytes
from simtj_runner.ports import BlobStore, ObjectExists

MANIFEST_NAME: Final[str] = "manifest.json"
METRICS_NAME: Final[str] = "metrics.json"


class UploadOrderError(RuntimeError):
    """A caller defect: ``manifest.json`` through ``put``, a second manifest, or a ``put`` after
    the manifest. Never a user error."""


def _upload_failure() -> RunnerFailure:
    return RunnerFailure(RunnerExit.INFRASTRUCTURE_ERROR, "UPLOAD_FAILED")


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
        self._manifest_written = False

    @property
    def checksums(self) -> dict[str, str]:
        """``{S3 key: checksum}`` of every uploaded object except the manifest (13.3)."""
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

    def _write(self, key: str, body: bytes, content_type: str) -> str:
        checksum = sha256_checksum(body)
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
        """Upload one output; returns its ``sha256:`` checksum. Refuses ``manifest.json``."""
        if self._manifest_written:
            raise UploadOrderError("nothing is uploaded after the manifest")
        key = self._key_for(name_or_key)
        checksum = self._write(key, body, content_type)
        self._checksums[key] = checksum
        return checksum

    def put_manifest(self, manifest: Any) -> str:
        """Upload ``manifest.json`` last and once. Checks the SIGTERM flag first (6.8)."""
        if self._manifest_written:
            raise UploadOrderError("the manifest is written once")
        if self._terminated():
            raise RunTerminated
        checksum = self._write(self._keys.manifest, manifest_bytes(manifest), "application/json")
        self._manifest_written = True
        return checksum
