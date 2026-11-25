"""Feature: ai-evaluation-agent, Property 21: Required limitations are present, exact and first.

Validates: Requirements 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7
"""

import json
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.contracts import MAX_LIMITATIONS, SYNTHETIC_DEMAND_LIMITATION
from simtj_evaluation_agent.guard.guard import guard_report
from simtj_evaluation_agent.guard.limitations import required_limitations
from simtj_evaluation_agent.guard.overlay import overlay
from simtj_evaluation_agent.testing.generators import (
    GOALS,
    LOCALES,
    accepted_output,
    comparison_wires,
    context_for,
    ledger_for,
    parse_comparison,
)

_MODEL_TEXT = st.text(alphabet="xyz ", min_size=3, max_size=40)


def _distinct(values: list[Any]) -> str:
    return ", ".join(dict.fromkeys(str(v) for v in values))


@given(
    comparison_wires(),
    st.sampled_from(LOCALES),
    st.sampled_from(GOALS),
    st.lists(_MODEL_TEXT, max_size=5),
    st.booleans(),
)
def test_property_21_required_limitations_are_present_exact_and_first(
    wire: dict[str, Any], locale: str, goal: str | None, model_texts: list[str], echo_required: bool
) -> None:
    c = parse_comparison(wire)
    ctx = context_for(c, locale, goal)
    required = list(required_limitations(c))
    provenance = wire["provenance"]
    # Independent references built from the wire document, not from the code under test.
    synthetic = (
        f"{SYNTHETIC_DEMAND_LIMITATION} ({_distinct([p['demandRevisionId'] for p in provenance])})"
    )
    seed = (
        f"Each run uses one seed ({_distinct([p['seed'] for p in provenance])}); "
        "differences may reflect random variation."
    )
    network = (
        "Results apply only to network revision "
        f"{_distinct([p['networkRevisionId'] for p in provenance])} of this study area."
    )
    unroutable = [
        f"Trips that could not be routed: baseline {d['baseline']['unroutableTrips']}, "
        f"candidate {d['candidate']['unroutableTrips']} for run {d['runId']}. "
        "Metrics cover routed trips only."
        for d in wire["disclosures"]
        if d["code"] == "UNROUTABLE_TRIPS_DIFFER"
    ]
    assert required[:3] == [synthetic, seed, network]
    assert required[3 : 3 + len(unroutable)] == unroutable

    model_limitations = ([*required[:2]] if echo_required else []) + model_texts
    output = {**accepted_output(ctx), "limitations": model_limitations}
    deduped_extras = [x for x in dict.fromkeys(model_limitations) if x not in required]
    expected = required + deduped_extras
    assert overlay(output, ctx)["limitations"] == expected

    result = guard_report(json.dumps(output), ctx, ledger_for(c))
    if len(expected) > MAX_LIMITATIONS:
        assert result.report is None and "SCHEMA" in result.reasons
        return
    assert result.report is not None, result.reasons
    final = list(result.report.limitations)
    assert final == expected and final[: len(required)] == required
    assert final.count(synthetic) == 1 and final.count(seed) == 1 and final.count(network) == 1
    for text in unroutable:
        assert final.count(text) == 1
    if wire["limitations"]:
        assert final.count(seed) == 1  # SINGLE_SEED renders to the 14.3 sentence: no second copy
    assert final  # never empty
