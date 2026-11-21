"""Pure execution budget of one agent attempt (Requirement 8; design "Budget_Hook").

``BudgetTracker`` decides; the Strands adapter in ``agent/budget_hook.py`` only reports events
to it. Keeping the decision here (no ``strands`` import) makes it a pure-core module that the
static test checks and Property 21 exercises directly.

- At most ``MAX_TOOL_CALLS`` tool calls run; the next one is stopped before it runs (8.1).
- Cumulative input plus output tokens reaching ``MAX_TOTAL_TOKENS`` stops the loop (8.2).
- A monotonic deadline of ``RUNTIME_ATTEMPT_DEADLINE_SECONDS`` stops the loop.

The first stop reason sticks: once stopped, every later event repeats it.
"""

from dataclasses import dataclass
from typing import Literal

from simtj_planning_agent.limits import (
    MAX_TOOL_CALLS,
    MAX_TOTAL_TOKENS,
    RUNTIME_ATTEMPT_DEADLINE_SECONDS,
)

type StopReason = Literal["TOOL_LIMIT", "TOKEN_LIMIT", "ATTEMPT_TIMEOUT"]


@dataclass(frozen=True, slots=True)
class Continue:
    pass


@dataclass(frozen=True, slots=True)
class Stop:
    reason: StopReason


CONTINUE = Continue()
type Decision = Continue | Stop


class BudgetExceeded(Exception):
    """Raised by the hook to end the Strands loop; ``reason`` is the attempt outcome."""

    def __init__(self, reason: StopReason) -> None:
        super().__init__(reason)
        self.reason: StopReason = reason


class BudgetTracker:
    """Counts tool calls and tokens and watches the deadline. Time is passed in (monotonic s)."""

    def __init__(
        self,
        started_at: float,
        *,
        max_tool_calls: int = MAX_TOOL_CALLS,
        max_total_tokens: int = MAX_TOTAL_TOKENS,
        deadline_seconds: float = RUNTIME_ATTEMPT_DEADLINE_SECONDS,
    ) -> None:
        self._started = started_at
        self._max_calls = max_tool_calls
        self._max_tokens = max_total_tokens
        self._deadline = deadline_seconds
        self.tool_calls = 0
        self.input_tokens = 0
        self.output_tokens = 0
        self._stopped: Stop | None = None

    @property
    def total_tokens(self) -> int:
        return self.input_tokens + self.output_tokens

    def _stop(self, reason: StopReason) -> Stop:
        if self._stopped is None:
            self._stopped = Stop(reason)
        return self._stopped

    def on_tool_call(self) -> Decision:
        """Before a tool body runs. The call that would exceed the limit does not run."""
        if self._stopped is not None:
            return self._stopped
        if self.tool_calls >= self._max_calls:
            return self._stop("TOOL_LIMIT")
        self.tool_calls += 1
        return CONTINUE

    def on_usage(self, input_tokens: int, output_tokens: int) -> Decision:
        """After a model call, with that call's usage."""
        self.input_tokens += max(0, input_tokens)
        self.output_tokens += max(0, output_tokens)
        if self._stopped is not None:
            return self._stopped
        if self.total_tokens >= self._max_tokens:
            return self._stop("TOKEN_LIMIT")
        return CONTINUE

    def on_tick(self, now: float) -> Decision:
        if self._stopped is not None:
            return self._stopped
        if now - self._started >= self._deadline:
            return self._stop("ATTEMPT_TIMEOUT")
        return CONTINUE

    def remaining_tokens(self) -> int:
        return max(0, self._max_tokens - self.total_tokens)

    @property
    def stopped(self) -> Stop | None:
        return self._stopped
