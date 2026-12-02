"""``get_patch_set_diff`` offers the places of the differing operations (task 3a.1).

The data is the FIXTURE comparison and a SYNTHETIC roads document served by the Fixture_Api. The
tool reads names and ids from the network data, never from the model: arguments are ignored (8.2),
a name that is not safe text is left out, and a roads read that fails leaves the places out without
failing the tool.
"""

from typing import Any

from simtj_evaluation_agent.testing.roads_fixture import PASEO, SANCHEZ
from simtj_evaluation_agent.testing.toolset_support import build, fixture_world, payload_of

REVISION = "net-zonario01"


def _places(toolset: Any) -> list[dict[str, Any]]:
    payload = payload_of(toolset.invoke("get_patch_set_diff", {}))
    [candidate] = payload["candidates"]
    return list(candidate["places"])


def test_the_places_of_the_differing_operations_come_from_the_roads() -> None:
    api, toolset = fixture_world()
    places = _places(toolset)
    assert [(p["kind"], p["id"]) for p in places] == [
        ("ROAD_SEGMENT", "e-paseo-1"),
        ("ROAD_SEGMENT", "e-sanchez-2"),
        ("TRAFFIC_SIGNAL", "j-cruce-9"),
    ]
    assert places[0]["displayName"] == PASEO and "crossStreets" not in places[0]
    assert places[1]["displayName"] == SANCHEZ and places[1]["crossStreets"] == [PASEO]
    assert places[2]["displayName"] == f"{SANCHEZ} / {PASEO}"
    assert {p["networkRevisionId"] for p in places} == {REVISION}
    assert any(r.path.endswith("/artifacts/roads") for r in api.requests)


def test_the_places_are_recorded_in_the_ledger_for_the_guard() -> None:
    _, toolset = fixture_world()
    toolset.invoke("get_patch_set_diff", {})
    assert [p["id"] for p in toolset.ledger.places] == ["e-paseo-1", "e-sanchez-2", "j-cruce-9"]


def test_a_failed_roads_read_leaves_the_places_out_and_the_tool_succeeds() -> None:
    api, _ = fixture_world()
    comparison = api.case["comparison"]
    entry = comparison["provenance"][0]
    api.fail_paths[f"/projects/{comparison['projectId']}/scenarios/{entry['scenarioId']}"] = 503
    toolset = build(api.client())
    result = toolset.invoke("get_patch_set_diff", {})
    assert result["status"] == "success"
    payload = payload_of(result)
    assert payload["candidates"][0]["places"] == [] and payload["candidates"][0]["operations"]
    assert toolset.ledger.places == []


def test_the_roads_are_read_once_per_revision() -> None:
    api, toolset = fixture_world()
    toolset.invoke("get_patch_set_diff", {})
    reads = [r for r in api.requests if r.path.endswith("/artifacts/roads")]
    assert len(reads) == 1
