"""The real ``Clock`` and ``IdSource`` (the only ambient time and randomness in the handlers).

Handlers receive these through their deps, so tests inject ``FakeClock`` and ``SeqIdSource``.
"""

import uuid
from datetime import UTC, datetime

from ulid import ULID


class SystemClock:
    def now(self) -> datetime:
        return datetime.now(UTC)

    def now_iso(self) -> str:
        moment = self.now()
        return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"


class UlidIdSource:
    """``req-`` and ``rep-`` plus a lowercase ULID (EA-24); a random UUID for correlation IDs."""

    def request_id(self) -> str:
        return "req-" + str(ULID()).lower()

    def report_id(self) -> str:
        return "rep-" + str(ULID()).lower()

    def correlation_id(self) -> str:
        return str(uuid.uuid4())
