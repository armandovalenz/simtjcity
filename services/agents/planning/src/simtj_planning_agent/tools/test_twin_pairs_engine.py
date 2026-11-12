"""ED-1 twin rule against the G-12 fixture, through the real scenario engine (PA-22).

``canonical_edge_id`` / ``pair_twins`` are the Python twin of ``buildNetworkContext``. The
fixture's ``expected`` list is the contract; the engine is run for real over the same edges and
both must agree with it, so neither side is compared with itself.
"""

import json

from simtj_planning_agent.testing.engine_bridge import (
    TWIN_FIXTURE,
    roads_from_twin_fixture,
    run_engine,
)
from simtj_planning_agent.tools.roads import parse_roads
from simtj_planning_agent.tools.shaping import canonical_edge_id, network_summary, pair_twins

FIXTURE = json.loads(TWIN_FIXTURE.read_text(encoding="utf-8"))
ENDS = {e["edgeId"]: (e["fromJunctionId"], e["toJunctionId"]) for e in FIXTURE["edges"]}


def test_python_twin_rule_matches_fixture_expectations() -> None:
    table = pair_twins(ENDS)
    for expected in FIXTURE["expected"]:
        got = table[expected["edgeId"]]
        assert got.canonical_edge_id == expected["canonicalEdgeId"], expected
        assert got.twin_edge_id == expected["twinEdgeId"], expected
        assert got.base_direction == expected["baseDirection"], expected
        assert canonical_edge_id(expected["edgeId"], table) == expected["canonicalEdgeId"]


def test_real_scenario_engine_agrees_with_fixture_and_python_twin() -> None:
    result = run_engine(FIXTURE["networkIdIndex"], roads_from_twin_fixture(FIXTURE))
    assert result["ok"] is True, result
    engine_edges = {e["edgeId"]: e for e in result["edges"]}
    assert set(engine_edges) == {e["edgeId"] for e in FIXTURE["expected"]}
    table = pair_twins(ENDS)
    for expected in FIXTURE["expected"]:
        engine = engine_edges[expected["edgeId"]]
        assert engine == expected  # the engine returns exactly the fixture's expectation
        py = table[expected["edgeId"]]
        assert (py.canonical_edge_id, py.twin_edge_id, py.base_direction) == (
            engine["canonicalEdgeId"],
            engine["twinEdgeId"],
            engine["baseDirection"],
        )


def test_network_summary_offers_exactly_the_engine_canonical_edges() -> None:
    roads_doc = roads_from_twin_fixture(FIXTURE)
    engine = run_engine(FIXTURE["networkIdIndex"], roads_doc)
    canonical = sorted(e["edgeId"] for e in engine["edges"] if e["canonicalEdgeId"] == e["edgeId"])
    shaped = network_summary(parse_roads(roads_doc))
    assert sorted(e["edgeId"] for e in shaped["edges"]) == canonical
    engine_direction = {e["edgeId"]: e["baseDirection"] for e in engine["edges"]}
    for edge in shaped["edges"]:
        assert edge["baseDirection"] == engine_direction[edge["edgeId"]]
