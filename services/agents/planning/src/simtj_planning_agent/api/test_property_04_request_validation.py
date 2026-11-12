import json
from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import ContractIssues, CreatePlanningRequest

from simtj_planning_agent.api.admission import validate_create_request
from simtj_planning_agent.contract_refs import (
    MAX_PLANNING_NOTE_LENGTH,
    PLANNING_GOALS,
    SUPPORTED_LOCALES,
)

_ID_TAIL = st.from_regex(r"[a-z0-9][a-z0-9-]{0,20}", fullmatch=True)
_NOTE = st.text(
    alphabet=st.characters(blacklist_categories=("Cs",), max_codepoint=0x2FFF),
    min_size=0,
    max_size=MAX_PLANNING_NOTE_LENGTH,
)


@st.composite
def _valid_body(draw: st.DrawFn) -> dict[str, Any]:
    body: dict[str, Any] = {
        "areaId": "area-" + draw(_ID_TAIL),
        "scenarioId": "scn-" + draw(_ID_TAIL),
        "sourceScenarioVersionId": f"v{draw(st.integers(1, 999999)):06d}",
        "goal": draw(st.sampled_from(PLANNING_GOALS)),
        "locale": draw(st.sampled_from(SUPPORTED_LOCALES)),
    }
    if draw(st.booleans()):
        body["note"] = draw(_NOTE)
    return body


@st.composite
def _mutated_body(draw: st.DrawFn) -> tuple[str, dict[str, Any]]:
    body = draw(_valid_body())
    kind = draw(st.sampled_from(["goal", "note", "locale-missing", "locale-bad", "scenario"]))
    if kind == "goal":
        body["goal"] = draw(st.text(max_size=20).filter(lambda s: s not in PLANNING_GOALS))
    elif kind == "note":
        body["note"] = "n" * draw(st.integers(MAX_PLANNING_NOTE_LENGTH + 1, 2000))
    elif kind == "locale-missing":
        del body["locale"]
    elif kind == "locale-bad":
        body["locale"] = draw(st.text(max_size=10).filter(lambda s: s not in SUPPORTED_LOCALES))
    else:
        del body["scenarioId"]
    return {
        "goal": "/goal",
        "note": "/note",
        "locale-missing": "/locale",
        "locale-bad": "/locale",
        "scenario": "/scenarioId",
    }[kind], body


@st.composite
def _case(draw: st.DrawFn) -> tuple[str | None, dict[str, Any]]:
    if draw(st.booleans()):
        return None, draw(_valid_body())
    return draw(_mutated_body())


@given(_case())
def test_property_4_request_validation_reports_the_offending_path(
    case: tuple[str | None, dict[str, Any]],
) -> None:
    """Feature: ai-planning-agent, Property 4: Request validation reports the offending path

    Validates: Requirements 1.1, 1.2, 1.3, 14.1
    """
    path, body = case
    result = validate_create_request(json.dumps(body))
    if path is None:
        assert isinstance(result, CreatePlanningRequest)
        return
    assert isinstance(result, ContractIssues)
    assert result.code == "VALIDATION_ERROR"
    assert [fe.path for fe in result.field_errors] == [path]
