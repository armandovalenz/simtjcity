"""Unit tests for shaping and caps (Requirements 2.4, 2.6, 2.8, 2.9).

The ED-1 twin-pair fixture of ``packages/contracts/fixtures/`` (gap G-12) does not exist yet,
so the twin rule is exercised on the committed Zona Río ``roads.geojson`` (read-only,
``geo-agent``) and on small in-test documents. Replace with the G-12 fixture when it lands.
"""

import copy
from pathlib import Path
from typing import Any

import pytest
from simtj_contracts import load_json, parse_contract
from simtj_contracts.fixtures import FIXTURES_DIR

from simtj_planning_agent.limits import TOOL_MAX_RESPONSE_BYTES
from simtj_planning_agent.tools.caps import HttpOutcome, cap_result, payload_size, to_tool_error
from simtj_planning_agent.tools.roads import parse_roads
from simtj_planning_agent.tools.shaping import (
    baseline_metrics,
    canonical_edge_id,
    network_summary,
    select_verified_run,
    transit_routes,
)

ZONA_RIO_ROADS = Path(__file__).resolve().parents[6] / "fixtures/zona-rio/reference/roads.geojson"


def _edge(edge_id: str, *, in_area: bool = True, vehicles: bool = True) -> dict[str, Any]:
    return {
        "type": "Feature",
        "id": edge_id,
        "properties": {
            "kind": "edge",
            "fromJunctionId": "j1",
            "toJunctionId": "j2",
            "laneCount": 1,
            "speedMps": 13.9,
            "allowsVehicles": vehicles,
            "allowsBus": False,
            "inStudyArea": in_area,
        },
    }


def _doc(
    features: list[dict[str, Any]], routes: list[dict[str, Any]] | None = None
) -> dict[str, Any]:
    return {
        "type": "FeatureCollection",
        "networkRevisionId": "net-t",
        "schemaVersion": "1.0.0",
        "transitRoutes": routes or [],
        "features": features,
    }


def test_twin_rule_on_zona_rio_fixture() -> None:
    doc = load_json(ZONA_RIO_ROADS.read_bytes())
    roads = parse_roads(doc)
    ids = {e.id for e in roads.edges}
    twins = [i for i in ids if i.startswith("-") and i[1:] in ids]
    assert twins, "fixture must contain twin pairs"
    for twin in twins:
        assert canonical_edge_id(twin, {i: 1 for i in ids}) == twin[1:]
        assert canonical_edge_id(twin[1:], {i: 1 for i in ids}) == twin[1:]
    shaped = network_summary(roads)
    shaped_ids = {e["edgeId"] for e in shaped["edges"]}
    assert not any(t in shaped_ids for t in twins)
    assert shaped["truncated"] is True  # the fixture has more than 500 canonical edges
    assert len(shaped["edges"]) == 500


def test_lone_negative_edge_maps_to_itself_and_pair_is_two_way() -> None:
    roads = parse_roads(_doc([_edge("-9"), _edge("5"), _edge("-5")]))
    shaped = network_summary(roads)
    by_id = {e["edgeId"]: e for e in shaped["edges"]}
    assert set(by_id) == {"-9", "5"}
    assert by_id["5"]["baseDirection"] == "TWO_WAY"
    assert by_id["-9"]["baseDirection"] == "ONE_WAY_FORWARD"


def test_non_vehicle_edges_are_not_offered_and_study_area_comes_first() -> None:
    roads = parse_roads(
        _doc([_edge("b", in_area=False), _edge("a", in_area=True), _edge("p", vehicles=False)])
    )
    assert [e["edgeId"] for e in network_summary(roads)["edges"]] == ["a", "b"]


def test_stop_on_negative_twin_is_returned_on_the_canonical_edge() -> None:
    features = [
        _edge("E"),
        _edge("-E"),
        {"type": "Feature", "id": "s1", "properties": {"kind": "stop", "edgeId": "-E"}},
        {"type": "Feature", "id": "s2", "properties": {"kind": "stop", "edgeId": "-lone"}},
    ]
    routes = [{"routeId": "osm-route-1", "stopIds": ["s1", "s2"], "headwayMinutes": 10}]
    shaped = transit_routes(parse_roads(_doc(features, routes)))
    assert shaped["stops"] == [
        {"stopId": "s1", "edgeId": "E"},
        {"stopId": "s2", "edgeId": "-lone"},
    ]


def _padded(n_bytes: int) -> dict[str, Any]:
    value: dict[str, Any] = {"items": ["x" * 10 for _ in range(1000)], "truncated": False}
    size = payload_size(value)
    # pad the first item so the serialized size is exactly n_bytes
    value["items"][0] += "y" * (n_bytes - size)
    assert payload_size(value) == n_bytes
    return value


def test_cap_boundary_exactly_at_limit_is_not_truncated() -> None:
    at_limit = _padded(TOOL_MAX_RESPONSE_BYTES)
    assert cap_result(at_limit) == at_limit
    over = _padded(TOOL_MAX_RESPONSE_BYTES + 1)
    capped = cap_result(over)
    assert capped["truncated"] is True
    assert payload_size(capped) <= TOOL_MAX_RESPONSE_BYTES
    assert capped["items"] == over["items"][: len(capped["items"])]
    assert len(capped["items"]) == 999


def test_cap_does_not_mutate_its_input() -> None:
    value = _padded(TOOL_MAX_RESPONSE_BYTES + 500)
    before = copy.deepcopy(value)
    cap_result(value)
    assert value == before


@pytest.mark.parametrize(
    ("status", "code"),
    [
        (401, "UNAUTHENTICATED"),
        (403, "FORBIDDEN"),
        (404, "NOT_FOUND"),
        (409, "SERVICE_UNAVAILABLE"),
        (503, "SERVICE_UNAVAILABLE"),
    ],
)
def test_tool_error_mapping(status: int, code: str) -> None:
    assert to_tool_error(HttpOutcome(status, body={"secret": "x"})) == {"error": {"code": code}}
    assert to_tool_error(HttpOutcome(200)) is None
    assert to_tool_error(HttpOutcome(None, timed_out=True)) == {
        "error": {"code": "SERVICE_UNAVAILABLE"}
    }


def _run(run_id: str, version: str, status_file: str, updated: str) -> Any:
    doc = load_json((FIXTURES_DIR / "valid/run/1.0.0" / f"{status_file}.json").read_bytes())
    doc.update({"runId": run_id, "scenarioVersionId": version, "updatedAt": updated})
    return parse_contract("Run", doc).value


def test_select_newest_verified_run_and_ties_by_run_id() -> None:
    runs = [
        _run("run-a", "v000001", "succeeded", "2026-11-01T09:00:00Z"),
        _run("run-b", "v000001", "succeeded", "2026-11-01T09:00:00Z"),
        _run("run-c", "v000001", "failed", "2026-11-02T09:00:00Z"),
        _run("run-d", "v000002", "succeeded", "2026-11-03T09:00:00Z"),
    ]
    chosen = select_verified_run(runs, "v000001")
    assert chosen is not None and chosen.run_id == "run-b"
    assert select_verified_run(runs, "v000009") is None


def test_unverified_results_give_available_false() -> None:
    run = _run("run-a", "v000001", "succeeded", "2026-11-01T09:00:00Z")
    assert baseline_metrics(run, None) == {"available": False, "reason": "NO_VERIFIED_RUN"}
    assert baseline_metrics(None, None) == {"available": False, "reason": "NO_VERIFIED_RUN"}
