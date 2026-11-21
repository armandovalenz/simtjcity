"""Feature: ai-evaluation-agent, Property 4: Request validation reports the offending path.

Validates: Requirements 1.1, 1.2, 1.3, 18.1, 20.4

Known contract parity gap (not weakened here): a missing required enum is ``INVALID_ENUM`` in
TypeScript but ``REQUIRED`` in Python, so this test asserts the PATH only for ``/locale``.
"""

import json
import re
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.api.admission import RequestRejection, validate_create_request
from simtj_evaluation_agent.api.report_list import parse_list_query
from simtj_evaluation_agent.contracts import (
    GOAL_METRIC,
    ID_PATTERNS,
    MAX_COMPARISON_RUNS,
    ContractIssues,
    CreateEvaluationRequest,
)
from simtj_evaluation_agent.testing.generators import ids

_LOCALE = st.sampled_from(["en-US", "es-MX"])
_GOAL = st.one_of(st.none(), st.sampled_from(sorted(GOAL_METRIC)))


@st.composite
def valid_bodies(draw: st.DrawFn) -> dict[str, Any]:
    body: dict[str, Any] = {"locale": draw(_LOCALE)}
    goal = draw(_GOAL)
    if goal is not None:
        body["goal"] = goal
    if draw(st.booleans()):
        body["comparisonId"] = draw(ids("cmp"))
    else:
        body["baselineRunId"] = draw(ids("run"))
        body["comparisonRunIds"] = draw(
            st.lists(
                ids("run").filter(lambda r: r != body["baselineRunId"]),
                min_size=1,
                max_size=MAX_COMPARISON_RUNS,
                unique=True,
            )
        )
    return body


def _paths(rejection: RequestRejection) -> list[str]:
    return [fe.path for fe in rejection.issues.field_errors]


def check_create_body(
    body: dict[str, Any], change: str, bad_goal: str, bad_locale: str, cmp_id: str, run_id: str
) -> None:
    parsed = validate_create_request(json.dumps(body).encode())
    assert isinstance(parsed, CreateEvaluationRequest)  # every valid body of either form
    mutated = dict(body)
    if change == "both":
        mutated.update(
            {"comparisonId": cmp_id, "baselineRunId": run_id, "comparisonRunIds": [run_id]}
        )
        expected = "/comparisonId"
    elif change == "neither":
        for key in ("comparisonId", "baselineRunId", "comparisonRunIds"):
            mutated.pop(key, None)
        expected = "/comparisonId"
    elif change == "bad_goal":
        mutated["goal"] = bad_goal
        expected = "/goal"
    elif change == "missing_locale":
        mutated.pop("locale")
        expected = "/locale"
    else:
        mutated["locale"] = bad_locale
        expected = "/locale"
    rejection = validate_create_request(json.dumps(mutated).encode())
    assert isinstance(rejection, RequestRejection)
    assert rejection.status == 400 and rejection.issues.code == "VALIDATION_ERROR"
    assert _paths(rejection) == [expected]


_COMPARISON_ID = re.compile(ID_PATTERNS["cmp"])


_BODY_CASES = st.tuples(
    st.just("body"),
    valid_bodies(),
    st.sampled_from(["both", "neither", "bad_goal", "missing_locale", "bad_locale"]),
    st.text(min_size=1, max_size=12).filter(lambda t: t not in GOAL_METRIC),
    st.text(max_size=8).filter(lambda t: t not in ("en-US", "es-MX")),
    ids("cmp"),
    ids("run"),
)
_QUERY_CASES = st.tuples(
    st.just("query"),
    st.one_of(
        st.just(None),
        st.just({}),
        st.just({"comparisonId": ""}),
        st.just({"comparisonId": ["cmp-a", "cmp-b"]}),
        st.text(max_size=20)
        .filter(lambda t: t and not _COMPARISON_ID.fullmatch(t))
        .map(lambda t: {"comparisonId": t}),
    ),
    ids("cmp"),
)


def check_list_query(query: Any, good: str) -> None:
    bad = parse_list_query(query)
    assert isinstance(bad, ContractIssues)
    assert bad.code == "VALIDATION_ERROR"
    assert [fe.path for fe in bad.field_errors] == ["/comparisonId"]
    assert parse_list_query({"comparisonId": good}) == good


@given(st.one_of(_BODY_CASES, _QUERY_CASES))
def test_property_4_request_validation_reports_the_offending_path(case: tuple) -> None:
    if case[0] == "body":
        check_create_body(*case[1:])
    else:
        check_list_query(*case[1:])
