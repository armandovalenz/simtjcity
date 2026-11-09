"""Ports the runner pipeline depends on. Adapters (AWS, local, fake) implement them."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Protocol


class BlobStore(Protocol):
    """Immutable object storage (S3 in the task, a directory in Local_Runner_Mode)."""

    def get(self, key: str) -> bytes: ...

    def put(self, key: str, body: bytes, content_type: str) -> None: ...

    def exists(self, key: str) -> bool: ...


class RunStatusStore(Protocol):
    """Authoritative run state (DynamoDB). Transitions are conditional and monotonic."""

    def transition(
        self,
        run_id: str,
        from_status: str,
        to_status: str,
        correlation_id: str,
        fields: Mapping[str, Any] | None = None,
    ) -> str:
        """Return ``APPLIED``, ``ALREADY_APPLIED`` or ``REJECTED``."""
        ...

    def is_cancel_requested(self, run_id: str) -> bool: ...


class EventSink(Protocol):
    """Run events (MQTT in the task). Publishing never decides run state."""

    def publish(self, event: Mapping[str, Any], *, project_id: str) -> None: ...


class Engine(Protocol):
    """A SUMO execution: TraCI-driven in the task, a labelled fake in unit tests."""

    def run(self, sumocfg_path: str, *, seed: int, duration_seconds: int) -> int:
        """Return the engine exit code; success is decided by the manifest, not this value."""
        ...


class Clock(Protocol):
    """Injected clock; no wall-clock reads in logic under test."""

    def now_iso(self) -> str: ...

    def monotonic(self) -> float: ...
