"""The Strands ``BudgetHook`` (task 13.1): feeds the pure ``BudgetTracker`` from agent events.

Hook event names were checked against the pinned ``strands-agents`` 1.64.0:
``BeforeModelCallEvent`` (carries ``agent``; only ``cancel`` is writable), ``AfterModelCallEvent``
(no usage field, so usage is read from ``agent.event_loop_metrics.accumulated_usage``) and
``BeforeToolCallEvent`` (``cancel_tool`` is writable). Because ``BeforeModelCallEvent`` cannot
carry ``max_tokens``, the remaining budget is applied with ``model.update_config`` (10.2).
"""

from collections.abc import Callable
from typing import Any

from strands.hooks import (
    AfterModelCallEvent,
    BeforeModelCallEvent,
    BeforeToolCallEvent,
    HookProvider,
    HookRegistry,
)

from simtj_evaluation_agent.agent.budget import BudgetExceeded, BudgetTracker, Continue, Stop


class BudgetHook(HookProvider):
    def __init__(
        self, tracker: BudgetTracker, now: Callable[[], float], max_tokens_per_call: int
    ) -> None:
        self.tracker = tracker
        self._now = now
        self._per_call = max_tokens_per_call
        self._seen_input = 0
        self._seen_output = 0

    def register_hooks(self, registry: HookRegistry, **kwargs: Any) -> None:
        registry.add_callback(BeforeModelCallEvent, self.before_model)
        registry.add_callback(AfterModelCallEvent, self.after_model)
        registry.add_callback(BeforeToolCallEvent, self.before_tool)

    def _raise_on(self, decision: object) -> None:
        if isinstance(decision, Stop):
            raise BudgetExceeded(decision.reason)

    def sync(self, agent: Any) -> Continue | Stop:
        """Feed the tracker the usage the loop has accumulated since the last sync.

        The SDK updates ``accumulated_usage`` after ``AfterModelCallEvent`` fires, so a call's usage
        is first visible at the next hook. The runtime also calls ``sync`` once after the loop ends.
        """
        usage = agent.event_loop_metrics.accumulated_usage
        total_in, total_out = int(usage["inputTokens"]), int(usage["outputTokens"])
        decision = self.tracker.on_usage(total_in - self._seen_input, total_out - self._seen_output)
        self._seen_input, self._seen_output = total_in, total_out
        return decision

    def before_model(self, event: BeforeModelCallEvent) -> None:
        self._raise_on(self.sync(event.agent))
        self._raise_on(self.tracker.on_tick(self._now()))
        remaining = self.tracker.remaining_tokens()
        event.agent.model.update_config(max_tokens=max(1, min(self._per_call, remaining)))

    def after_model(self, event: AfterModelCallEvent) -> None:
        self._raise_on(self.sync(event.agent))

    def before_tool(self, event: BeforeToolCallEvent) -> None:
        self._raise_on(self.sync(event.agent))
        decision = self.tracker.on_tool_call()
        if isinstance(decision, Stop):
            event.cancel_tool = True  # the seventh call is never executed (10.1)
            self._raise_on(decision)
        self._raise_on(self.tracker.on_tick(self._now()))
