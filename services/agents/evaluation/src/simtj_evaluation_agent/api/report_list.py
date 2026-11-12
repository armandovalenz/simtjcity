"""Query parsing and list keys for ``GET …/evaluation-requests?comparisonId=`` (task 3.1, 20.4).

The store read and the Report_List_Entry builder come in tasks 9.2 and 10.4.
"""

import re
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import Any, Final

from simtj_evaluation_agent.api.responses import ApiResponse, error_response, issues_response
from simtj_evaluation_agent.contracts import (
    ID_PATTERNS,
    MAX_EVALUATION_REPORTS_PAGE,
    ContractIssues,
    field_issue,
    parse_contract,
)
from simtj_evaluation_agent.keys import comparison_pk, evaluation_key_pk
from simtj_evaluation_agent.ports import EvaluationStore, StoreUnavailable

_COMPARISON_ID = re.compile(ID_PATTERNS["cmp"])


def _invalid(code: str) -> ContractIssues:
    return ContractIssues(
        code="VALIDATION_ERROR", field_errors=(field_issue("/comparisonId", code),)
    )


def parse_list_query(query: Mapping[str, str | Sequence[str]] | None) -> str | ContractIssues:
    """The ``comparisonId`` or one ``VALIDATION_ERROR`` entry at ``/comparisonId``."""
    if not query or "comparisonId" not in query:
        return _invalid("REQUIRED")
    value = query["comparisonId"]
    if not isinstance(value, str):  # repeated parameter
        return _invalid("INVALID_FORMAT")
    if value == "":
        return _invalid("REQUIRED")
    if _COMPARISON_ID.fullmatch(value) is None:
        return _invalid("INVALID_FORMAT")
    return value


# Largest sort-key inversion base: 13 digits (EA-13).
LIST_INVERSION_BASE: Final = 9_999_999_999_999


def epoch_millis(timestamp: str) -> int:
    """Epoch milliseconds of an ISO-8601 ``Z`` timestamp (integer arithmetic, no float)."""
    moment = datetime.fromisoformat(timestamp.replace("Z", "+00:00")).astimezone(UTC)
    delta = moment - datetime(1970, 1, 1, tzinfo=UTC)
    return (delta.days * 86_400 + delta.seconds) * 1000 + delta.microseconds // 1000


def list_entry_sort_key(created_at: str, request_id: str) -> str:
    """``LIST#`` + inverted millis (13 digits) + ``#`` + requestId (newest first, 20.1)."""
    return f"LIST#{LIST_INVERSION_BASE - epoch_millis(created_at):013d}#{request_id}"


def to_summary(entry: Mapping[str, Any]) -> dict[str, Any]:
    """Exactly ``requestId``, ``reportId``, ``goal``, ``locale``, ``createdAt`` (20.3)."""
    return {
        "requestId": entry["requestId"],
        "reportId": entry["reportId"],
        "goal": entry.get("goal"),
        "locale": entry["locale"],
        "createdAt": entry["createdAt"],
    }


def list_reports(
    store: EvaluationStore,
    project_id: str,
    query: Mapping[str, str | Sequence[str]] | None,
    correlation_id: str,
) -> ApiResponse:
    """``GET …/evaluation-requests?comparisonId=`` after the access check (task 10.4, Req. 20).

    Order: parse the query, check the Comparison_Pointer, one ascending ``Query`` over the
    ``LIST#`` entries, drop entries of another project, build the summaries, and validate the
    body against ``EvaluationReportList`` before returning. No Report_Artifact is read.
    """
    comparison_id = parse_list_query(query)
    if isinstance(comparison_id, ContractIssues):
        return issues_response(comparison_id, correlation_id)
    try:
        pointer = store.get_item(comparison_pk(comparison_id), "META")
        if pointer is None or pointer.get("projectId") != project_id:
            return error_response("NOT_FOUND", correlation_id)
        entries = store.query_prefix(
            evaluation_key_pk(comparison_id), "LIST#", limit=MAX_EVALUATION_REPORTS_PAGE
        )
    except StoreUnavailable:
        return error_response("SERVICE_UNAVAILABLE", correlation_id)
    body = {"items": [to_summary(e) for e in entries if e.get("projectId") == project_id]}
    if not parse_contract("EvaluationReportList", body).ok:
        return error_response("INTERNAL_ERROR", correlation_id)
    return ApiResponse(200, body)
