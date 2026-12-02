"""The ``UNRESOLVED_TARGET`` guard rule (spin-agent-delegation 3a.2, requirements 23 and 24).

A report may name only places the tools offered, copied exactly, and must mention each in the
recommendation. These tests fail if the rule is removed: every rejected case would be accepted.
The model output here is SYNTHETIC test input, never a real model response.
"""

import json
from typing import Any

from simtj_evaluation_agent.guard.guard import GUARD_REASONS, guard_report
from simtj_evaluation_agent.testing.fixtures import complete_comparison_fixture
from simtj_evaluation_agent.testing.generators import accepted_output, context_for, ledger_for

NAME = "Paseo Sintetico"
SEGMENT: dict[str, Any] = {
    "kind": "ROAD_SEGMENT",
    "id": "e-paseo-1",
    "networkRevisionId": "net-zonario01",
    "displayName": NAME,
}
UNNAMED: dict[str, Any] = {
    "kind": "ROAD_SEGMENT",
    "id": "e-unnamed-4",
    "networkRevisionId": "net-zonario01",
}
SIGNAL: dict[str, Any] = {
    "kind": "TRAFFIC_SIGNAL",
    "id": "j-cruce-9",
    "networkRevisionId": "net-zonario01",
    "displayName": "Calle Sintetica Dos / Paseo Sintetico",
}


def _run(targets: list[dict[str, Any]] | None, text_suffix: str, offered: list[dict[str, Any]]):
    comparison = complete_comparison_fixture()
    ctx = context_for(comparison, "en-US")
    ledger = ledger_for(comparison)
    ledger.places = offered
    output = accepted_output(ctx)
    output["recommendation"] = output["recommendation"].rstrip(".") + text_suffix
    if targets is not None:
        output["recommendationTargets"] = targets
    return guard_report(json.dumps(output), ctx, ledger)


def test_the_reason_is_part_of_the_closed_list() -> None:
    assert "UNRESOLVED_TARGET" in GUARD_REASONS


def test_a_target_the_tool_offered_and_the_text_mentions_is_accepted() -> None:
    result = _run([SEGMENT], f", starting with {NAME}.", [SEGMENT])
    assert result.report is not None and result.reasons == ()
    assert [t.display_name for t in result.report.recommendation_targets] == [NAME]


def test_no_targets_is_accepted_with_or_without_places() -> None:
    assert _run(None, ".", [SEGMENT]).report is not None
    assert _run(None, ".", []).report is not None


def test_several_targets_are_accepted_when_each_is_offered_and_mentioned() -> None:
    text = f", at {NAME}, at Calle Sintetica Dos / Paseo Sintetico and at e-unnamed-4."
    result = _run([SEGMENT, SIGNAL, UNNAMED], text, [SEGMENT, SIGNAL, UNNAMED])
    assert result.report is not None, result.reasons


def test_an_unnamed_place_is_mentioned_by_its_id() -> None:
    assert (
        _run([UNNAMED], ", at the unnamed road segment e-unnamed-4.", [UNNAMED]).report is not None
    )
    rejected = _run([UNNAMED], ", at an unnamed road segment.", [UNNAMED])
    assert rejected.report is None and rejected.reasons == ("UNRESOLVED_TARGET",)


def test_an_invented_name_is_rejected() -> None:
    invented = {**SEGMENT, "displayName": "Avenida Inventada"}
    result = _run([invented], ", starting with Avenida Inventada.", [SEGMENT])
    assert result.report is None and result.reasons == ("UNRESOLVED_TARGET",)


def test_an_invented_id_is_rejected() -> None:
    invented = {**SEGMENT, "id": "e-made-up"}
    result = _run([invented], f", starting with {NAME}.", [SEGMENT])
    assert result.report is None and result.reasons == ("UNRESOLVED_TARGET",)


def test_a_name_that_differs_from_the_tool_even_in_case_is_rejected() -> None:
    altered = {**SEGMENT, "displayName": NAME.upper()}
    result = _run([altered], f", starting with {NAME.upper()}.", [SEGMENT])
    assert result.reasons == ("UNRESOLVED_TARGET",)


def test_a_name_invented_for_an_unnamed_place_is_rejected() -> None:
    named = {**UNNAMED, "displayName": "Calle Inventada"}
    result = _run([named], ", at Calle Inventada.", [UNNAMED])
    assert result.reasons == ("UNRESOLVED_TARGET",)


def test_a_wrong_kind_or_network_revision_is_rejected() -> None:
    assert _run([{**SEGMENT, "kind": "INTERSECTION"}], f", at {NAME}.", [SEGMENT]).reasons == (
        "UNRESOLVED_TARGET",
    )
    other = {**SEGMENT, "networkRevisionId": "net-other"}
    assert _run([other], f", at {NAME}.", [other]).reasons == (
        "UNRESOLVED_TARGET",
    )  # not a revision of the runs


def test_a_target_the_text_does_not_mention_is_rejected() -> None:
    result = _run([SEGMENT], ", starting somewhere else.", [SEGMENT])
    assert result.report is None and result.reasons == ("UNRESOLVED_TARGET",)


def test_a_target_with_no_offered_place_at_all_is_rejected() -> None:
    result = _run([SEGMENT], f", at {NAME}.", [])
    assert result.reasons == ("UNRESOLVED_TARGET",)


def test_a_place_named_twice_is_rejected() -> None:
    result = _run([SEGMENT, SEGMENT], f", at {NAME}.", [SEGMENT])
    assert result.reasons == ("UNRESOLVED_TARGET",)


def test_cross_streets_must_match_the_tool() -> None:
    offered = {**SEGMENT, "crossStreets": ["Calle Sintetica Dos"]}
    assert _run([offered], f", at {NAME}.", [offered]).report is not None
    for wrong in ({**SEGMENT}, {**SEGMENT, "crossStreets": ["Calle Inventada"]}):
        assert _run([wrong], f", at {NAME}.", [offered]).reasons == ("UNRESOLVED_TARGET",)
