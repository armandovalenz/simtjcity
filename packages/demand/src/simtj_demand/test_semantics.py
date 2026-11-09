"""Unit tests for semantics.py (checks 1 to 14)."""

import copy
from typing import Any

import pytest
from simtj_contracts import VEHICLE_CLASSES, DemandRequest

from simtj_demand.semantics import DemandLimits, validate_semantics
from simtj_demand.zones import ZoneIndex, ZoneRecord

LIMITS = DemandLimits(
    max_demand_trips=20_000,
    max_demand_window_seconds=7_200,
    max_demand_build_seconds=600,
    max_unroutable_fraction=0.02,
)


def _index() -> ZoneIndex:
    zones = {
        "zone-in": ZoneRecord(
            "zone-in", "INTERNAL", frozenset(), frozenset({"e1", "e2"}), frozenset({"e1", "e2"})
        ),
        "zone-out": ZoneRecord(
            "zone-out", "SURROUNDING", frozenset({"g1", "g2"}), frozenset({"g1"}), frozenset({"g2"})
        ),
        "zone-dead": ZoneRecord(
            "zone-dead", "SURROUNDING", frozenset({"d1"}), frozenset(), frozenset({"d1"})
        ),
    }
    return ZoneIndex(zones=zones)


def _base() -> dict[str, Any]:
    return {
        "schemaVersion": "1.0.0",
        "projectId": "prj-test",
        "networkRevisionId": "net-test",
        "zoneSetRevisionId": "zones-test",
        "seed": 1,
        "timeProfile": {
            "timeWindow": {"startSeconds": 25200, "endSeconds": 28800},
            "sliceSeconds": 900,
            "sliceShares": [0.25, 0.25, 0.25, 0.25],
        },
        "trafficInputs": [
            {"zoneId": "zone-out", "edgeId": "g1", "direction": "SOURCE"},
            {"zoneId": "zone-out", "edgeId": "g2", "direction": "SINK"},
        ],
        "odMatrix": [
            {
                "originZoneId": "zone-in",
                "destinationZoneId": "zone-out",
                "vehicleClass": "passenger",
                "vehiclesPerHour": 100,
            }
        ],
    }


def _run(mutate=None, *, limits: DemandLimits = LIMITS, bicycle: bool = False):
    raw = copy.deepcopy(_base())
    if mutate is not None:
        mutate(raw)
    req = DemandRequest.model_validate(raw)
    return validate_semantics(req, _index(), limits, bicycle_enabled=bicycle)


def _codes(issues) -> list[tuple[str, str | None]]:
    return [(i.code, i.path) for i in issues]


def _window(start: int, end: int, slice_s: int, shares: list[float]):
    def mutate(raw: dict[str, Any]) -> None:
        raw["timeProfile"] = {
            "timeWindow": {"startSeconds": start, "endSeconds": end},
            "sliceSeconds": slice_s,
            "sliceShares": shares,
        }

    return mutate


def test_valid_request_has_no_issues() -> None:
    assert _run() == []


@pytest.mark.parametrize(
    ("length", "expected"),
    [
        (3599, [("VALIDATION_ERROR", "/timeProfile/timeWindow")]),
        (3600, []),
        (7200, []),
        (10800, [("VALIDATION_ERROR", "/timeProfile/timeWindow")]),
    ],
)
def test_window_length_boundaries(length: int, expected: list) -> None:
    issues = _run(_window(0, length, length, [1.0]))
    assert [x for x in _codes(issues) if x[1] == "/timeProfile/timeWindow"] == expected
    if not expected:
        assert issues == []


def test_start_not_minute_aligned_is_rejected_11_13() -> None:
    issues = _run(_window(25230, 25230 + 3600, 900, [0.25] * 4))
    assert _codes(issues) == [("VALIDATION_ERROR", "/timeProfile")]


def test_slice_not_minute_aligned_is_rejected_11_13() -> None:
    issues = _run(_window(0, 3600, 450, [0.125] * 8))
    assert _codes(issues) == [("VALIDATION_ERROR", "/timeProfile")]


def test_slice_not_dividing_window_is_rejected_11_9() -> None:
    issues = _run(_window(0, 3600, 1500, [0.5, 0.5]))
    assert ("VALIDATION_ERROR", "/timeProfile") in _codes(issues)


def test_share_count_mismatch_is_rejected_11_14() -> None:
    issues = _run(_window(0, 2700 + 900, 1200, [0.25] * 4))
    assert _codes(issues) == [("VALIDATION_ERROR", "/timeProfile/sliceShares")]
    issues = _run(_window(0, 3600, 1200, [0.25] * 4))  # 1200 divides 3600 into 3
    assert _codes(issues) == [("VALIDATION_ERROR", "/timeProfile/sliceShares")]


def test_shares_not_summing_to_one_is_rejected_11_10() -> None:
    issues = _run(_window(0, 3600, 900, [0.25, 0.25, 0.25, 0.2502]))
    assert _codes(issues) == [("VALIDATION_ERROR", "/timeProfile/sliceShares")]
    assert _run(_window(0, 3600, 900, [0.25, 0.25, 0.25, 0.25001])) == []


def test_cell_count_boundary() -> None:
    # Duplicate OD keys are a schema-layer defect; only the count rule is under test here.
    capacity = len(_index().zones) ** 2 * len(VEHICLE_CLASSES)
    model = DemandRequest.model_validate(_base())
    cell = model.od_matrix[0]
    over = model.model_copy(update={"od_matrix": [cell] * (capacity + 1)})
    at = model.model_copy(update={"od_matrix": [cell] * capacity})
    assert ("VALIDATION_ERROR", "/odMatrix") in _codes(
        validate_semantics(over, _index(), LIMITS, bicycle_enabled=False)
    )
    assert ("VALIDATION_ERROR", "/odMatrix") not in _codes(
        validate_semantics(at, _index(), LIMITS, bicycle_enabled=False)
    )


def test_unknown_zones() -> None:
    def mutate(raw: dict[str, Any]) -> None:
        raw["odMatrix"][0]["originZoneId"] = "zone-nope"
        raw["odMatrix"][0]["destinationZoneId"] = "zone-nope2"

    assert _codes(_run(mutate)) == [
        ("OD_UNKNOWN_ZONE", "/odMatrix/0/originZoneId"),
        ("OD_UNKNOWN_ZONE", "/odMatrix/0/destinationZoneId"),
    ]


def test_surrounding_self_pair() -> None:
    def mutate(raw: dict[str, Any]) -> None:
        raw["odMatrix"][0]["originZoneId"] = "zone-out"
        raw["odMatrix"][0]["destinationZoneId"] = "zone-out"

    assert ("OD_SURROUNDING_SELF_PAIR", "/odMatrix/0") in _codes(_run(mutate))


def test_internal_self_pair_is_allowed() -> None:
    def mutate(raw: dict[str, Any]) -> None:
        raw["odMatrix"][0]["destinationZoneId"] = "zone-in"

    assert _run(mutate) == []


def _bicycle(raw: dict[str, Any]) -> None:
    raw["odMatrix"][0]["vehicleClass"] = "bicycle"


def test_bicycle_off_and_on() -> None:
    assert _codes(_run(_bicycle)) == [("INVALID_ENUM", "/odMatrix/0/vehicleClass")]
    assert _run(_bicycle, bicycle=True) == []


def test_traffic_input_not_gateway() -> None:
    def mutate(raw: dict[str, Any]) -> None:
        raw["trafficInputs"][0]["edgeId"] = "not-a-gateway"

    issues = _codes(_run(mutate))
    assert ("TRAFFIC_INPUT_NOT_GATEWAY", "/trafficInputs/0/edgeId") in issues


def test_traffic_input_on_internal_or_unknown_zone() -> None:
    def internal(raw: dict[str, Any]) -> None:
        raw["trafficInputs"][0].update(zoneId="zone-in", edgeId="e1")

    def unknown(raw: dict[str, Any]) -> None:
        raw["trafficInputs"][0]["zoneId"] = "zone-x"

    assert ("TRAFFIC_INPUT_NOT_GATEWAY", "/trafficInputs/0/edgeId") in _codes(_run(internal))
    assert ("TRAFFIC_INPUT_NOT_GATEWAY", "/trafficInputs/0/edgeId") in _codes(_run(unknown))


def test_zone_has_no_source() -> None:
    def mutate(raw: dict[str, Any]) -> None:
        raw["odMatrix"][0]["originZoneId"] = "zone-out"
        raw["trafficInputs"] = [{"zoneId": "zone-out", "edgeId": "g2", "direction": "SINK"}]
        raw["odMatrix"][0]["destinationZoneId"] = "zone-in"

    assert _codes(_run(mutate)) == [("ZONE_HAS_NO_SOURCE", "/odMatrix/0/originZoneId")]


def test_zone_has_no_sink() -> None:
    def mutate(raw: dict[str, Any]) -> None:
        raw["trafficInputs"] = [{"zoneId": "zone-out", "edgeId": "g1", "direction": "SOURCE"}]

    assert _codes(_run(mutate)) == [("ZONE_HAS_NO_SINK", "/odMatrix/0/destinationZoneId")]


def test_zero_volume_cell_needs_no_source_or_sink() -> None:
    def mutate(raw: dict[str, Any]) -> None:
        raw["trafficInputs"] = []
        raw["odMatrix"][0]["vehiclesPerHour"] = 0

    assert _run(mutate) == []


def test_unknown_zone_does_not_add_second_code() -> None:
    def mutate(raw: dict[str, Any]) -> None:
        raw["odMatrix"][0]["originZoneId"] = "zone-nope"

    assert _codes(_run(mutate)) == [("OD_UNKNOWN_ZONE", "/odMatrix/0/originZoneId")]


def test_trip_cap_boundary() -> None:
    def total(n: int):
        def mutate(raw: dict[str, Any]) -> None:
            _window(0, 3600, 900, [0.25] * 4)(raw)
            raw["odMatrix"] = [
                {
                    "originZoneId": "zone-in",
                    "destinationZoneId": "zone-out",
                    "vehicleClass": c,
                    "vehiclesPerHour": v,
                }
                for c, v in zip(("passenger", "truck", "taxi"), _split(n), strict=True)
            ]

        return mutate

    def _split(n: int) -> list[int]:
        first = min(n, 10_000)
        rest = n - first
        second = min(rest, 10_000)
        return [first, second, rest - second]

    assert _run(total(20_000)) == []
    issues = _run(total(20_001))
    assert _codes(issues) == [("DEMAND_TRIP_CAP_EXCEEDED", None)]


def test_trip_cap_skipped_when_other_issue_exists() -> None:
    def mutate(raw: dict[str, Any]) -> None:
        raw["odMatrix"][0]["originZoneId"] = "zone-nope"
        raw["odMatrix"][0]["vehiclesPerHour"] = 10_000

    limits = DemandLimits(1, 7200, 600, 0.02)
    assert _codes(_run(mutate, limits=limits)) == [("OD_UNKNOWN_ZONE", "/odMatrix/0/originZoneId")]
