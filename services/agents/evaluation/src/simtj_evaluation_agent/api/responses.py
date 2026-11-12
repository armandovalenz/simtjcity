"""Response helpers for the Evaluation_API (task 10.2): every error is an Error_Envelope.

``retryable`` comes from ``ERROR_CODE_TABLE`` and no exception text can reach a client (9.7).
"""

from collections.abc import Mapping, Sequence
from typing import Any, NamedTuple

from simtj_evaluation_agent.access import AccessOutcome
from simtj_evaluation_agent.contracts import (
    ERROR_CODE_TABLE,
    ContractIssues,
    to_error_envelope,
    to_wire,
)


class ApiResponse(NamedTuple):
    status: int
    body: Mapping[str, Any]


def issues_response(issues: ContractIssues, correlation_id: str) -> ApiResponse:
    envelope = to_error_envelope(issues, correlation_id)
    return ApiResponse(ERROR_CODE_TABLE[issues.code]["http"], to_wire(envelope))


def error_response(code: str, correlation_id: str, field_errors: Sequence[Any] = ()) -> ApiResponse:
    return issues_response(
        ContractIssues(code=code, field_errors=tuple(field_errors)), correlation_id
    )


def denied_response(outcome: AccessOutcome, correlation_id: str) -> ApiResponse:
    """403 or 404 for a denied access decision. The 404 body is the same for every cause."""
    assert outcome.code is not None
    return error_response(outcome.code, correlation_id)
