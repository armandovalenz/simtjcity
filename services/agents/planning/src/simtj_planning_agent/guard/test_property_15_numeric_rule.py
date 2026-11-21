from decimal import Decimal
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.guard.assumptions import synthetic_assumption
from simtj_planning_agent.guard.guard import guard_output
from simtj_planning_agent.guard.numeric import numeric_tokens
from simtj_planning_agent.testing.guard_support import (
    SAFE_RATIONALE,
    SAFE_RISK,
    TEST_WORDING,
    make_candidate,
    make_ctx,
    make_index,
    make_output,
    to_raw,
)
from simtj_planning_agent.tools.ledger import ToolLedger

_LOCALES = st.sampled_from(["en-US", "es-MX"])
_PARAMS = st.integers(1, 300)  # durationSeconds
_LEDGER_VALUES = st.integers(1, 99999)
_FIELDS = ["rationale", "assumption", "risk"]


def _fmt(n: int) -> str:
    return f"{n:,}"  # `,` grouping is read the same in both locales


def _put(candidate: dict[str, Any], field: str, text: str) -> None:
    if field == "rationale":
        candidate["rationale"] = f"{SAFE_RATIONALE} {text}"
    elif field == "assumption":
        candidate["assumptions"].append(f"Extra note {text}")
    else:
        candidate["risks"].append(f"{SAFE_RISK} {text}")


@st.composite
def _case(draw: st.DrawFn) -> dict[str, Any]:
    locale = draw(_LOCALES)
    duration = draw(_PARAMS)
    ledger_values = draw(st.lists(_LEDGER_VALUES, min_size=1, max_size=4, unique=True))
    demand_digits = draw(st.integers(100000, 999999999))
    # a value outside everything the candidate may mention
    forbidden = draw(st.integers(1000000, 99999999).filter(lambda n: n != demand_digits))
    allowed_pick = draw(st.sampled_from(["duration", "edge", "ledger"]))
    return {
        "locale": locale,
        "duration": duration,
        "ledger_values": ledger_values,
        "demand_digits": demand_digits,
        "forbidden": forbidden,
        "allowed_pick": allowed_pick,
        "field": draw(st.sampled_from(_FIELDS)),
        "with_decimal": draw(st.booleans()),
    }


@given(_case())
def test_property_15_every_number_in_candidate_text_traces_to_an_operation_or_a_tool_result(
    case: dict[str, Any],
) -> None:
    """Feature: ai-planning-agent, Property 15: Every number in candidate text traces to an operation or a tool result

    Validates: Requirements 3.5, 3.7, 14.5
    """
    demand = f"demand-r{case['demand_digits']}"
    ctx = make_ctx(locale=case["locale"], demand_revision_id=demand)
    index = make_index(edges=["e105", "e2"], signals={"j7": ["phase-3"]})
    ops = [
        {"opId": "op-a", "type": "REVERSE_DIRECTION", "edgeId": "e105"},
        {
            "opId": "op-b",
            "type": "SET_SIGNAL_PHASE",
            "junctionId": "j7",
            "phaseId": "phase-3",
            "durationSeconds": case["duration"],
        },
    ]
    ledger = ToolLedger()
    ledger.record(
        "get_baseline_metrics",
        ok=True,
        result={"metrics": {"a": case["ledger_values"][0]}, "list": case["ledger_values"][1:]},
    )

    def run(candidate: dict[str, Any]) -> list[str]:
        raw = to_raw(make_output([candidate]))
        result = guard_output(raw, ctx, index, ledger, TEST_WORDING)
        return [r.reason for r in result.rejections]

    # 1. only allowed tokens (IDs, parameters, ledger values): kept
    pick = case["allowed_pick"]
    allowed_text = {
        "duration": f"phase length {case['duration']} seconds",
        "edge": "edge number 105 and junction 7 and phase 3",
        "ledger": f"measured {_fmt(case['ledger_values'][0])} earlier",
    }[pick]
    ok = make_candidate(ctx, operations=ops)
    _put(ok, case["field"], allowed_text)
    assert run(ok) == []
    assert Decimal(case["demand_digits"]) not in numeric_tokens(allowed_text)

    # 2. one token outside the allowed set removes the candidate, whatever the locale
    bad_text = f"about {_fmt(case['forbidden'])}" + (".5" if case["with_decimal"] else "")
    bad = make_candidate(ctx, operations=ops)
    _put(bad, case["field"], bad_text)
    assert run(bad) == ["NUMERIC_TOKEN"]

    # 3. the exact synthetic assumption never triggers, its digits elsewhere do
    exact = synthetic_assumption(case["locale"], demand)
    base = make_candidate(ctx, operations=ops)
    assert base["assumptions"] == [exact]
    assert run(base) == []
    leaked = make_candidate(ctx, operations=ops)
    _put(leaked, case["field"], str(case["demand_digits"]))
    assert run(leaked) == ["NUMERIC_TOKEN"]
