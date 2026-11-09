"""The system clock behind the ``Clock`` port (tests inject their own)."""

from __future__ import annotations

import time
from datetime import UTC, datetime


class SystemClock:
    def now_iso(self) -> str:
        now = datetime.now(UTC)
        return now.strftime("%Y-%m-%dT%H:%M:%S.") + f"{now.microsecond // 1000:03d}Z"

    def monotonic(self) -> float:
        return time.monotonic()
