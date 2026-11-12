"""Shared cross-language fixtures that are not Contract documents (DC-34): the banned wording
list (A-14, X-08) and the ED-1 twin-pair cases (ED-1, G-12). Twin of ``shared-fixtures.test.ts``.
"""

from typing import Any

from simtj_contracts import load_json, parse_contract
from simtj_contracts.fixtures import FIXTURES_DIR


def _read(*segments: str) -> Any:
    return load_json(FIXTURES_DIR.joinpath(*segments).read_bytes())


def test_banned_wording_lists() -> None:
    document = _read("wording", "banned-wording.json")
    assert sorted(document) == ["en-US", "es-MX"]
    for locale in ("en-US", "es-MX"):
        phrases = document[locale]
        assert phrases
        assert all(p and p == p.strip() for p in phrases)
        assert len({p.lower() for p in phrases}) == len(phrases)


def test_ed1_twin_pairs_follow_the_rule() -> None:
    document = _read("network", "ed1-twin-pairs.json")
    assert parse_contract("NetworkIdIndex", document["networkIdIndex"]).ok
    edges = document["edges"]
    assert [e["edgeId"] for e in edges] == document["networkIdIndex"]["edgeIds"]

    def dashes(edge_id: str) -> int:
        return len(edge_id) - len(edge_id.lstrip("-"))

    by_id = {e["edgeId"]: e for e in edges}
    twin_of: dict[str, str] = {}
    for edge in sorted(edges, key=lambda e: (dashes(e["edgeId"]), e["edgeId"])):
        edge_id = edge["edgeId"]
        other = by_id.get(f"-{edge_id}")
        if edge_id in twin_of or other is None or other["edgeId"] in twin_of:
            continue
        if (
            other["fromJunctionId"] == edge["toJunctionId"]
            and other["toJunctionId"] == edge["fromJunctionId"]
        ):
            twin_of[edge_id] = other["edgeId"]
            twin_of[other["edgeId"]] = edge_id
    derived = []
    for edge in edges:
        edge_id = edge["edgeId"]
        twin = twin_of.get(edge_id)
        derived.append(
            {
                "edgeId": edge_id,
                "canonicalEdgeId": twin if twin is not None and edge_id == f"-{twin}" else edge_id,
                "twinEdgeId": twin,
                "baseDirection": "ONE_WAY_FORWARD" if twin is None else "TWO_WAY",
            }
        )
    assert document["expected"] == derived
