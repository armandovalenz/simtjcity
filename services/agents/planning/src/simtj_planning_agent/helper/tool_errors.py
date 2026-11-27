"""Data-free tool errors shared by the Helper tool modules (pure)."""

from typing import Any, Final

from simtj_planning_agent.tools.caps import HttpOutcome, to_tool_error


class ToolError(Exception):
    """A failed read. ``payload`` is ``{"error": {"code": ...}}``: no body, no detail."""

    def __init__(self, payload: dict[str, Any]) -> None:
        super().__init__("tool error")
        self.payload = payload


class DataMissing(Exception):
    """Not an error: the data does not exist for this request (``available: false``)."""

    def __init__(self, reason: str, **extra: Any) -> None:
        super().__init__(reason)
        self.payload: dict[str, Any] = {"available": False, "reason": reason, **extra}


INVALID: Final = {"error": {"code": "INVALID_INPUT"}}
NOT_FOUND: Final = {"error": {"code": "NOT_FOUND"}}
UNAVAILABLE: Final = {"error": {"code": "SERVICE_UNAVAILABLE"}}


def ok_or_raise(outcome: HttpOutcome) -> Any:
    error = to_tool_error(outcome)
    if error is not None:
        raise ToolError(error)
    return outcome.body
