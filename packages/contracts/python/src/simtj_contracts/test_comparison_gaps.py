"""Python side of the comparison, playback and realtime gaps (DC-31).

Mirrors ``src/comparison/comparison-gaps.test.ts``: the generated constants and the package
root carry the new names, the CR-04 ``deltaPercent`` rules reject what TypeScript rejects at the
same paths, and ``EdgeMetrics`` rejects a repeated ``edgeId``. Shared fixtures and the
TS-written corpora cover the rest of the parity.
"""

from __future__ import annotations

import copy
from pathlib import Path

import pytest
from hypothesis import given
from hypothesis import strategies as st

import simtj_contracts
from simtj_contracts._generated import constants as c
from simtj_contracts.validation import load_json, parse_contract

FIXTURES = Path(__file__).resolve().parents[3] / "fixtures"
BASE = load_json(
    (FIXTURES / "valid/comparison-result/1.0.0/comparable-street-change.json").read_text()
)


def _errors(name: str, document: object) -> list[tuple[str, str]]:
    result = parse_contract(name, document)
    if result.ok:
        return []
    assert result.issues is not None
    return sorted((fe.path, fe.code) for fe in result.issues.field_errors)


def _result_with(delta: dict[str, object]) -> dict[str, object]:
    doc = copy.deepcopy(BASE)
    doc["deltas"] = [delta]
    return doc


def _delta(**overrides: object) -> dict[str, object]:
    delta: dict[str, object] = {
        "candidateRunId": "run-candidate0",
        "metric": "meanTravelTimeSeconds",
        "unit": "seconds",
        "baseline": 100,
        "candidate": 90,
        "delta": -10,
        "deltaPercent": -10,
        "betterDirection": "LOWER",
        "outcome": "IMPROVED",
    }
    delta.update(overrides)
    return delta


def test_new_constants_are_generated() -> None:
    assert c.COMPARISON_ALGORITHM_VERSION == "1"
    assert c.LIMITATION_CODES == ("SINGLE_SEED",)
    assert c.DEMAND_COMPARABILITY_FIELDS == (
        "networkRevisionId",
        "interventionsChecksum",
        "demandRevisionId",
        "seed",
        "durationSeconds",
        "sumoVersion",
    )
    assert c.MAX_COMPARISON_LIST_PAGE == 50
    assert c.MAX_LINEAGE_DEPTH == 50
    assert c.MAX_DELTA_PERCENT == 1e15
    for code in (
        "RUN_PROJECT_MISMATCH",
        "RUN_NOT_SUCCEEDED",
        "DEMAND_REVISION_NOT_DIFFERENT",
        "COMPARABILITY_MISMATCH",
    ):
        assert code in c.FIELD_ERROR_CODES
    assert simtj_contracts.PROJECT_ITEMS_PK_ATTRIBUTE == "ProjectItemsPK"


def test_root_exports_the_realtime_x17_names() -> None:
    for name in (
        "MAX_MQTT_PAYLOAD_BYTES",
        "MAX_TELEMETRY_PARTS",
        "MAX_TELEMETRY_VEHICLES_PER_PART",
        "MAX_SUMO_ID_LENGTH",
        "SERVICE_REGION_BBOX_WGS84",
        "to_wire",
        "to_error_envelope",
        "ContractIssues",
        "canonical_json",
    ):
        assert hasattr(simtj_contracts, name), name
        assert name in simtj_contracts.__all__, name
    # The submodule keeps its meaning: it is a module, not a function that shadows it.
    assert hasattr(simtj_contracts.canonical_json, "canonical_json_text") or hasattr(
        simtj_contracts.canonical_json, "__file__"
    )


def test_out_of_range_percent_is_declared_not_clamped() -> None:
    declared = _delta(
        metric="meanStopCount",
        unit="stops",
        baseline=1e-20,
        candidate=3,
        delta=3,
        deltaPercent=None,
        deltaPercentReason="OUT_OF_RANGE",
        betterDirection="LOWER",
        outcome="REGRESSED",
    )
    assert _errors("ComparisonResult", _result_with(declared)) == []
    bare = {k: v for k, v in declared.items() if k != "deltaPercentReason"}
    assert _errors("ComparisonResult", _result_with(bare)) == [
        ("/deltas/0/deltaPercent", "INVARIANT_VIOLATED")
    ]


def test_representable_percent_must_not_be_omitted_or_carry_a_reason() -> None:
    omitted = _delta(deltaPercent=None, deltaPercentReason="OUT_OF_RANGE")
    assert _errors("ComparisonResult", _result_with(omitted)) == [
        ("/deltas/0/deltaPercent", "INVARIANT_VIOLATED")
    ]
    with_reason = _delta(deltaPercentReason="OUT_OF_RANGE")
    assert _errors("ComparisonResult", _result_with(with_reason)) == [
        ("/deltas/0/deltaPercentReason", "INVARIANT_VIOLATED")
    ]


def test_zero_baseline_reason_is_zero_baseline_only() -> None:
    zero = _delta(baseline=0, candidate=3, delta=3, deltaPercent=None, outcome="REGRESSED")
    assert _errors("ComparisonResult", _result_with(zero)) == []
    with_reason = {**zero, "deltaPercentReason": "ZERO_BASELINE"}
    assert _errors("ComparisonResult", _result_with(with_reason)) == []
    wrong = {**zero, "deltaPercentReason": "OUT_OF_RANGE"}
    assert _errors("ComparisonResult", _result_with(wrong)) == [
        ("/deltas/0/deltaPercentReason", "INVARIANT_VIOLATED")
    ]


def test_percent_beyond_the_bound_is_rejected_by_the_base_model() -> None:
    huge = _delta(deltaPercent=1e15 + 1)
    paths = [path for path, _ in _errors("ComparisonResult", _result_with(huge))]
    assert "/deltas/0/deltaPercent" in paths


@pytest.mark.parametrize(
    ("name", "document", "expected"),
    [
        (
            "CreateComparisonRequest",
            {"projectId": "prj-a", "baselineRunId": "run-a", "comparisonRunIds": [], "x": 1},
            [("/comparisonRunIds", "TOO_FEW_ITEMS"), ("/x", "UNDECLARED_PROPERTY")],
        ),
        (
            "ComparisonListResponse",
            {"items": []},
            [("/nextToken", "REQUIRED")],
        ),
    ],
)
def test_request_and_list_rejections(
    name: str, document: object, expected: list[tuple[str, str]]
) -> None:
    assert _errors(name, document) == expected


@given(st.lists(st.sampled_from(["edge-a", "edge-b", "edge-c"]), max_size=6))
def test_edge_metrics_rejects_exactly_repeated_edge_ids(edge_ids: list[str]) -> None:
    items = [
        {
            "edgeId": edge_id,
            "meanSpeedMps": 5,
            "meanWaitingTimeSeconds": 1,
            "occupancyPercent": 10,
        }
        for edge_id in edge_ids
    ]
    document = {"schemaVersion": "1.0.0", "networkRevisionId": "net-a", "items": items}
    seen: set[str] = set()
    expected: list[tuple[str, str]] = []
    for index, edge_id in enumerate(edge_ids):
        if edge_id in seen:
            expected.append((f"/items/{index}/edgeId", "DUPLICATE"))
        seen.add(edge_id)
    assert _errors("EdgeMetrics", document) == sorted(expected)
