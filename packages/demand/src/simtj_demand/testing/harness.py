"""Test support for the persistence properties (11 and 17): instrumented FAKES, not exported.

Everything here wraps the in-memory fakes of ``fakes.py``; nothing touches AWS or SUMO.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from simtj_contracts import DemandRequest

from simtj_demand.allocation import cell_trip_total
from simtj_demand.testing.fakes import InMemoryBlobs, InMemoryStore, RecordingIdSource

ACTIVE = ("PENDING", "BUILDING")


class PositionalIds(RecordingIdSource):
    """Hands out ``demand-pbt<N>`` (``w`` appended for a racing winner) and logs each call."""

    def __init__(self, events: list[str]) -> None:
        super().__init__()
        self.events = events
        self.build_no = 0
        self.winner = False

    def new_demand_revision_id(self) -> str:
        self.calls.append("demand_revision_id")
        self.events.append("id")
        return f"demand-pbt{self.build_no}" + ("w" if self.winner else "")


def log_blob_puts(blobs: InMemoryBlobs, events: list[str]) -> None:
    """Append ``"put"`` to ``events`` on every ``put_if_absent`` attempt (before it can fail)."""
    original = blobs.put_if_absent

    def put(key: str, body: bytes, content_type: str) -> None:
        events.append("put")
        original(key, body, content_type)

    blobs.put_if_absent = put  # type: ignore[method-assign]


class StatusWatch:
    """Records every Demand_Build status change made through the store, and rule violations.

    ``violations`` lists a change out of a terminal status, and a Demand_Build item that lost its
    ``ProjectItemsPK`` after a transition.
    """

    def __init__(self, store: InMemoryStore, project_items_pk: str) -> None:
        self.store = store
        self.project_items_pk = project_items_pk
        self.transitions: list[tuple[str, str, str]] = []
        self.violations: list[str] = []
        for name in ("update_status", "transact_publish"):
            setattr(store, name, self._wrap(getattr(store, name)))

    def _statuses(self) -> dict[str, str]:
        return {
            sk: str(item.get("status"))
            for (_, sk), item in self.store.items.items()
            if sk.startswith("DBUILD#")
        }

    def _wrap(self, method: Callable[..., Any]) -> Callable[..., Any]:
        def wrapped(*args: Any, **kwargs: Any) -> Any:
            before = self._statuses()
            try:
                return method(*args, **kwargs)
            finally:
                after = self._statuses()
                for sk, status in after.items():
                    old = before.get(sk)
                    if old is not None and old != status:
                        self.transitions.append((sk, old, status))
                        if old not in ACTIVE:
                            self.violations.append(f"{sk}: {old} -> {status}")
                    item = next(i for (_, k), i in self.store.items.items() if k == sk)
                    if item.get("ProjectItemsPK") != self.project_items_pk:
                        self.violations.append(f"{sk}: ProjectItemsPK lost")

        return wrapped


def total_trips(request: DemandRequest) -> int:
    window = request.time_profile.time_window  # type: ignore[union-attr]
    return sum(cell_trip_total(c.vehicles_per_hour, window) for c in request.od_matrix)


class RealMonotonicClock:
    """Real tools compare their deadline with ``time.monotonic()``, so this clock reads it.

    ``now()`` stays deterministic (a fixed FAKE wall time); only ``monotonic()`` is real.
    """

    def __init__(self) -> None:
        from simtj_demand.testing.fakes import FakeClock

        self._wall = FakeClock()

    def now(self) -> str:
        return self._wall.now()

    def monotonic(self) -> float:
        import time

        return time.monotonic()
