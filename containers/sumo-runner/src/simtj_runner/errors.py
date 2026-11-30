"""The runner's failure type: an exit code, a detail code and a templated message.

Every pure module raises ``RunnerFailure`` for a defect the user can act on or an operator can
name. ``message`` is rendered from ``messages.TEMPLATES`` only, so no tool output, path or
exception text can reach a failure report (requirements 8.7, 15.5).
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Final

from simtj_runner.exit_codes import DEFAULT_CODE_BY_EXIT, RunnerExit
from simtj_runner.messages import detail_code_of, render_message

# detailCode -> ErrorCode where the design table names one besides the default of the exit code.
CODE_BY_DETAIL: Final[dict[str, str]] = {
    "STOP_UNPLACEABLE": "UNKNOWN_REFERENCE",
    "SIGNAL_TARGET_UNKNOWN": "UNKNOWN_REFERENCE",
    "SIGNAL_CONFLICT": "CONFLICTING_OPERATIONS",
    "SIGNAL_TARGET_INVALID": "UNKNOWN_REFERENCE",
    "SIGNAL_PROGRAM_REJECTED": "VALIDATION_ERROR",
    "UNROUTABLE_OVER_LIMIT": "DEMAND_UNROUTABLE_THRESHOLD",
    "DEMAND_BUS_VTYPE": "OD_BUS_NOT_ALLOWED",
}


class RunnerFailure(Exception):  # noqa: N818 - a domain failure, not only an error
    """A failure that ends the run with ``exit_code`` and writes a ``RunnerFailureReport``."""

    def __init__(
        self,
        exit_code: RunnerExit,
        template_key: str,
        *,
        code: str | None = None,
        ids: Sequence[str] = (),
        counts: Mapping[str, int] | None = None,
        **values: Any,
    ) -> None:
        self.exit_code = exit_code
        self.template_key = template_key
        self.detail_code = detail_code_of(template_key)
        self.code = (
            code
            if code is not None
            else CODE_BY_DETAIL.get(self.detail_code, DEFAULT_CODE_BY_EXIT[exit_code])
        )
        self.values = dict(values)
        self.ids = tuple(ids)
        self.counts = dict(counts) if counts is not None else None
        # Rendering validates every placeholder, so a bad value fails here, at the raise site.
        self.message = render_message(template_key, **values)
        super().__init__(self.detail_code)

    @property
    def op_id(self) -> str | None:
        return self.values.get("opId")

    @property
    def route_id(self) -> str | None:
        return self.values.get("routeId")

    @property
    def entry_index(self) -> int | None:
        value = self.values.get("index")
        return value if isinstance(value, int) else None


def validation_failure(template_key: str, **kwargs: Any) -> RunnerFailure:
    """Exit ``3`` (``VALIDATION_FAILED``)."""
    return RunnerFailure(RunnerExit.VALIDATION_FAILED, template_key, **kwargs)


def sumo_failure(template_key: str, **kwargs: Any) -> RunnerFailure:
    """Exit ``4`` (``SUMO_ERROR``)."""
    return RunnerFailure(RunnerExit.SUMO_ERROR, template_key, **kwargs)
