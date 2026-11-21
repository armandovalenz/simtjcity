"""Ports the runner pipeline depends on. Adapters (AWS, local, fake) implement them."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol


class ObjectMissing(Exception):  # noqa: N818 - a plain "not found" signal
    """``BlobStore.get`` found no object under the key."""


class ObjectExists(Exception):  # noqa: N818 - a plain "precondition failed" signal
    """``BlobStore.put_new`` found an object under the key (S3 ``412``)."""


class BlobStore(Protocol):
    """Immutable object storage (S3 in the task, a directory in Local_Runner_Mode)."""

    def get(self, key: str) -> bytes:
        """Raise ``ObjectMissing`` when the key does not exist."""
        ...

    def put_new(self, key: str, body: bytes, content_type: str, *, correlation_id: str) -> None:
        """Write only if the key is absent (``If-None-Match: *``), with ``correlation-id``
        metadata. Raise ``ObjectExists`` when it is present."""
        ...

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

    def record_result_manifest_checksum(self, run_id: str, checksum: str) -> bool:
        """``SET resultManifestChecksum`` on the run item, conditional on ``status = RUNNING``
        (SL-9). Return ``False`` when the condition failed."""
        ...

    def is_cancel_requested(self, run_id: str) -> bool: ...


class EventSink(Protocol):
    """Run events (MQTT in the task). Publishing never decides run state."""

    def publish(self, event: Mapping[str, Any], *, project_id: str) -> None: ...


# (vehicleId, x, y, speedMps, angle, vTypeId) in SUMO local coordinates; ``vTypeId`` is SUMO's
# vType ID, mapped to a vehicle class by the pipeline.
RawVehicle = tuple[str, float, float, float, float, str]


class EngineControl(Protocol):
    """What an engine may call between batches: deadline and SIGTERM checks, and the hooks
    that publish progress and telemetry."""

    def check(self) -> None:
        """Raise ``RunTerminated`` after SIGTERM, or ``RunnerFailure`` (exit 5) after the
        wall-clock limit."""
        ...

    def on_batch(self, sim_time: float, positions: Callable[[], list[RawVehicle]]) -> None:
        """Called after each batch with the simulated time and a lazy telemetry source."""
        ...

    def on_finished(self) -> None:
        """Called once after the last batch (the single progress event at 100)."""
        ...


class Engine(Protocol):
    """A SUMO execution: TraCI-driven in the task, a labelled fake in unit tests."""

    @property
    def sumo_version(self) -> str:
        """The version recorded in the result manifest (``<pin>-fake`` for the fake)."""
        ...

    def run(
        self, sumocfg_path: Path, *, seed: int, duration_seconds: int, control: EngineControl
    ) -> None:
        """Run to ``end``; raise ``RunnerFailure`` (exit 4) when SUMO fails. Success is decided
        by the manifest, not by this call returning."""
        ...


class Clock(Protocol):
    """Injected clock; no wall-clock reads in logic under test."""

    def now_iso(self) -> str: ...

    def monotonic(self) -> float: ...


@dataclass(frozen=True)
class RunnerPorts:
    blobs: BlobStore
    status: RunStatusStore
    events: EventSink
    engine: Engine
    clock: Clock
    ecs_task_arn: Callable[[], str | None] = lambda: None
