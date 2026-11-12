"""The pure attempt budget (task 13.1, Requirements 10.1 to 10.3).

``BudgetTracker`` decides, from events only, whether the tool loop may continue. It reads no
clock: ``on_tick`` receives ``now`` as a number of seconds. The Strands ``BudgetHook`` that feeds
it lives in ``budget_hook.py``.
"""

from dataclasses import dataclass, field
from typing import Final, Literal

from simtj_evaluation_agent.limits import (
    MAX_TOOL_CALLS,
    MAX_TOTAL_TOKENS,
    RUNTIME_ATTEMPT_DEADLINE_SECONDS,
)

StopReason = Literal["TOOL_LIMIT", "TOKEN_LIMIT", "ATTEMPT_TIMEOUT"]
REASONS: Final = ("TOOL_LIMIT", "TOKEN_LIMIT", "ATTEMPT_TIMEOUT")


@dataclass(frozen=True)
class Continue:
    pass


@dataclass(frozen=True)
class Stop:
    reason: StopReason


class BudgetExceeded(Exception):  # noqa: N818 - named by the design
    """Raised by the hook to end the loop; carries the typed reason, never text."""

    def __init__(self, reason: StopReason) -> None:
        super().__init__(reason)
        self.reason: StopReason = reason


@dataclass
class BudgetTracker:
    """Counts tool calls, tokens and elapsed time. Once stopped it stays stopped."""

    started_at: float
    max_tool_calls: int = MAX_TOOL_CALLS
    max_tokens: int = MAX_TOTAL_TOKENS
    deadline_seconds: float = RUNTIME_ATTEMPT_DEADLINE_SECONDS
    tool_calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    stopped: StopReason | None = field(default=None)

    def _stop(self, reason: StopReason) -> Stop:
        if self.stopped is None:
            self.stopped = reason
        return Stop(self.stopped)

    def on_tool_call(self) -> Continue | Stop:
        """The tool call after ``max_tool_calls`` is refused (10.1)."""
        if self.stopped is not None:
            return Stop(self.stopped)
        if self.tool_calls >= self.max_tool_calls:
            return self._stop("TOOL_LIMIT")
        self.tool_calls += 1
        return Continue()

    def on_usage(self, input_tokens: int, output_tokens: int) -> Continue | Stop:
        """Tokens are summed after every model call; reaching the limit stops (10.2)."""
        self.input_tokens += max(0, input_tokens)
        self.output_tokens += max(0, output_tokens)
        if self.stopped is not None:
            return Stop(self.stopped)
        if self.input_tokens + self.output_tokens >= self.max_tokens:
            return self._stop("TOKEN_LIMIT")
        return Continue()

    def on_tick(self, now: float) -> Continue | Stop:
        if self.stopped is not None:
            return Stop(self.stopped)
        if now - self.started_at >= self.deadline_seconds:
            return self._stop("ATTEMPT_TIMEOUT")
        return Continue()

    def remaining_tokens(self) -> int:
        return max(0, self.max_tokens - self.input_tokens - self.output_tokens)
