"""Event sequence numbers (design "Event sequence", SL-2).

``sequence`` = Lifecycle_Rank of the stage x 1,000,000 + a counter local to the single process
that owns the stage. The Lambda functions and the container never share a counter, and the
sequence still increases strictly across both publishers (requirements 4.4, A-06).
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable
from typing import Final

from simtj_contracts._generated.constants import RUN_STATUS_RANK

SEQUENCE_STAGE_STRIDE: Final[int] = 1_000_000
LIFECYCLE_RANK = RUN_STATUS_RANK


def event_sequence(stage: str, counter: int) -> int:
    """``rank(stage) * stride + counter`` with ``counter`` in ``0 .. stride - 1``."""
    if stage not in LIFECYCLE_RANK:
        raise ValueError("unknown stage")
    if isinstance(counter, bool) or not isinstance(counter, int):
        raise ValueError("counter must be an integer")
    if not 0 <= counter < SEQUENCE_STAGE_STRIDE:
        raise ValueError("counter outside the stage range")
    return LIFECYCLE_RANK[stage] * SEQUENCE_STAGE_STRIDE + counter


def event_id(run_id: str, sequence: int) -> str:
    """``ev-`` + the first 32 hex characters of SHA-256(``runId:sequence``).

    Matches ``^ev-[a-z0-9][a-z0-9-]{0,47}$``. A retried publish reuses the event object, so it
    keeps both values (requirement 4.4).
    """
    digest = hashlib.sha256(f"{run_id}:{sequence}".encode()).hexdigest()
    return f"ev-{digest[:32]}"


class StageCounter:
    """Counter local to one stage in this process: ``1, 2, ...`` (``0`` is the stage event).

    ``next()`` returns ``None`` once the stride is used up. The caller stops publishing for that
    stage and the exhaustion is reported once through ``on_exhausted`` (``SEQUENCE_EXHAUSTED``).
    """

    def __init__(self, stage: str, on_exhausted: Callable[[str], None] | None = None) -> None:
        if stage not in LIFECYCLE_RANK:
            raise ValueError("unknown stage")
        self.stage = stage
        self._next = 1
        self._exhausted_reported = False
        self._on_exhausted = on_exhausted

    def next(self) -> int | None:
        if self._next >= SEQUENCE_STAGE_STRIDE:
            if not self._exhausted_reported:
                self._exhausted_reported = True
                if self._on_exhausted is not None:
                    self._on_exhausted(self.stage)
            return None
        counter = self._next
        self._next += 1
        return event_sequence(self.stage, counter)
