"""Strands adapter of the pure ``BudgetTracker`` (Requirement 8; design "Budget_Hook").

Checked against the pinned ``strands-agents`` 1.64.0 (R-08): ``BeforeToolCallEvent`` exposes
``cancel_tool``; ``BeforeModelCallEvent`` and ``AfterModelCallEvent`` exist, and the per-call
usage is on ``AfterModelCallEvent.stop_response.message["metadata"]["usage"]`` (the agent's
``accumulated_usage`` is updated only after the event). An exception raised in a hook ends the
loop wrapped in ``EventLoopException``, whose ``__cause__`` is the ``BudgetExceeded``.
"""

import time
from collections.abc import Callable
from typing import Any

from strands.hooks import (
    AfterModelCallEvent,
    BeforeModelCallEvent,
    BeforeToolCallEvent,
    HookProvider,
    HookRegistry,
)

from simtj_planning_agent.agent.budget import BudgetExceeded, BudgetTracker, Stop


class BudgetHook(HookProvider):
    def __init__(self, tracker: BudgetTracker, monotonic: Callable[[], float] = time.monotonic):
        self.tracker = tracker
        self._now = monotonic

    def register_hooks(self, registry: HookRegistry, **_: Any) -> None:
        registry.add_callback(BeforeToolCallEvent, self._before_tool)
        registry.add_callback(BeforeModelCallEvent, self._before_model)
        registry.add_callback(AfterModelCallEvent, self._after_model)

    def _raise_if(self, decision: object) -> None:
        if isinstance(decision, Stop):
            raise BudgetExceeded(decision.reason)

    def _before_tool(self, event: BeforeToolCallEvent) -> None:
        tick = self.tracker.on_tick(self._now())
        decision = tick if isinstance(tick, Stop) else self.tracker.on_tool_call()
        if isinstance(decision, Stop):
            event.cancel_tool = decision.reason  # the tool body never runs
        self._raise_if(decision)

    def _before_model(self, event: BeforeModelCallEvent) -> None:
        self._raise_if(self.tracker.on_tick(self._now()))
        model = event.agent.model
        # One call cannot overshoot the budget by more than its input (design).
        model.update_config(max_tokens=max(1, min(4096, self.tracker.remaining_tokens())))

    def _after_model(self, event: AfterModelCallEvent) -> None:
        usage: dict[str, Any] = {}
        response = event.stop_response
        if response is not None:
            usage = (response.message.get("metadata") or {}).get("usage") or {}
        decision = self.tracker.on_usage(
            int(usage.get("inputTokens", 0)), int(usage.get("outputTokens", 0))
        )
        if not isinstance(decision, Stop):
            decision = self.tracker.on_tick(self._now())
        self._raise_if(decision)
