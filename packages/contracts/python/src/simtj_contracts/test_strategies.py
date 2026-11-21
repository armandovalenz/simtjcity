"""Property: every wire document ``simtj_contracts.strategies`` yields parses against its
Contract (DC-34). A strategy that built an invalid document would make every product-agent
test that uses it meaningless, so each one is checked against the real Contract here.
"""

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts import parse_contract
from simtj_contracts import strategies as strat
from simtj_contracts._generated.constants import ID_PATTERNS, MAX_SUMO_ID_LENGTH


def _assert_parses(contract: str, wire: object) -> None:
    result = parse_contract(contract, wire)
    assert result.ok, (contract, result.issues)


@given(strat.patch_sets())
def test_patch_sets_parse(wire: object) -> None:
    """Property: generated PatchSet wires parse. Validates: Requirements 4.5 to 4.8."""
    _assert_parses("PatchSet", wire)


@given(strat.network_id_indexes())
def test_network_id_indexes_parse(wire: object) -> None:
    """Property: generated NetworkIdIndex wires parse."""
    _assert_parses("NetworkIdIndex", wire)


@given(strat.planning_proposals())
def test_planning_proposals_parse(wire: object) -> None:
    """Property: generated PlanningProposal wires parse. Validates: Requirement 14.5, 14.6."""
    _assert_parses("PlanningProposal", wire)


@given(strat.runs())
def test_runs_parse(wire: object) -> None:
    """Property: generated Run wires parse for every status coupling they cover."""
    _assert_parses("Run", wire)


@given(strat.result_manifests())
def test_result_manifests_parse(wire: object) -> None:
    """Property: generated SUCCEEDED ResultManifest wires parse (RF-08, RF-25)."""
    _assert_parses("ResultManifest", wire)


@given(strat.comparison_results())
def test_comparison_results_parse(wire: object) -> None:
    """Property: generated ComparisonResult wires parse (comparable and incomparable)."""
    _assert_parses("ComparisonResult", wire)


@given(strat.comparison_results(comparable=True, kind="STREET_CHANGE"))
def test_pinned_comparison_results_are_comparable(wire: dict[str, object]) -> None:
    """The pinned arguments are honoured."""
    assert wire["comparable"] is True
    assert wire["comparisonKind"] == "STREET_CHANGE"
    _assert_parses("ComparisonResult", wire)


@pytest.mark.parametrize("prefix", sorted(ID_PATTERNS))
def test_ids_match_their_pattern(prefix: str) -> None:
    """Property: ``ids(prefix)`` matches ``ID_PATTERNS[prefix]``."""
    import re

    pattern = re.compile(ID_PATTERNS[prefix])

    @given(strat.ids(prefix))
    def check(value: str) -> None:
        assert pattern.fullmatch(value)

    check()


@given(strat.sumo_ids())
def test_sumo_ids_are_printable_without_slash(value: str) -> None:
    assert 1 <= len(value) <= MAX_SUMO_ID_LENGTH
    assert "/" not in value
    assert all(0x21 <= ord(ch) <= 0x7E for ch in value)


@given(st.data())
def test_operations_parse_inside_a_patch_set(data: st.DataObject) -> None:
    """Each operation kind is accepted alone in a PatchSet."""
    operation = data.draw(strat.operations())
    _assert_parses(
        "PatchSet",
        {"schemaVersion": "1.0.0", "baseNetworkRevisionId": "net-a", "operations": [operation]},
    )
