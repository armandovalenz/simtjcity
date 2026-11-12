"""Query parsing and list keys for ``GET …/evaluation-requests?comparisonId=`` (task 3.1, 20.4).

The store read and the Report_List_Entry builder come in tasks 9.2 and 10.4.
"""

import re
from collections.abc import Mapping, Sequence

from simtj_evaluation_agent.contracts import ID_PATTERNS, ContractIssues, field_issue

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
