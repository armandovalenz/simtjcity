"""Hypothesis strategies for the planning package tests (test support, not exported).

PROVISIONAL: the design expects ``simtj_contracts`` to ship strategies for ``NetworkIdIndex``,
``Operation``, ``PlanningProposal`` and ``SumoId`` (gap A-06 / data-contracts 25). They do not
exist yet, so equivalents live here, bounded by Contract_Constants. When the contract
strategies land this module should re-export them and the local bodies be deleted.
"""

import random
from typing import Any

from hypothesis import strategies as st

from simtj_planning_agent.contract_refs import D02_METRICS, MAX_HEADWAY_MINUTES

# SumoId pattern ^[!-.0-~]{1,128}$ : printable ASCII except '/'. Kept short for speed.
_SUMO_ALPHABET = [chr(c) for c in range(0x21, 0x7F) if chr(c) != "/"]
_SAFE_ALPHABET = list("abcdefghijklmnopqrstuvwxyz0123456789")


def sumo_ids(max_size: int = 10) -> st.SearchStrategy[str]:
    return st.text(alphabet=_SUMO_ALPHABET, min_size=1, max_size=max_size)


def safe_ids(max_size: int = 8) -> st.SearchStrategy[str]:
    """IDs of letters and digits only (no '-' prefix, so twin logic stays explicit)."""
    return st.text(alphabet=_SAFE_ALPHABET, min_size=1, max_size=max_size)


@st.composite
def roads_documents(draw: st.DrawFn, max_edges: int = 900) -> dict[str, Any]:
    """A ``roads.geojson``-shaped document (geo GP-25 shape) built from a few drawn scalars.

    Built with a seeded ``random.Random`` so large documents (above the 500/300/100/50 count
    limits and the 32 KiB byte cap) stay cheap to generate.
    """
    n_edges = draw(st.integers(0, max_edges))
    twin_percent = draw(st.integers(0, 100))
    name_len = draw(st.integers(0, 120))
    n_junctions = draw(st.integers(0, 400))
    signal_percent = draw(st.integers(0, 100))
    n_routes = draw(st.integers(0, 80))
    seed = draw(st.integers(0, 2**32 - 1))
    rng = random.Random(seed)

    features: list[dict[str, Any]] = []
    edge_ids: list[str] = []
    for i in range(n_edges):
        base = f"e{i}#{rng.randint(0, 9)}"
        ids = [base]
        if rng.randint(0, 99) < twin_percent:
            ids.append("-" + base)
        start, end = f"j{rng.randint(0, 399)}", f"j{rng.randint(0, 399)}"
        for edge_id in ids:
            edge_ids.append(edge_id)
            # A "-X" twin runs the opposite way (ED-1): that is what makes it a twin.
            from_id, to_id = (end, start) if edge_id.startswith("-") else (start, end)
            props: dict[str, Any] = {
                "kind": "edge",
                "fromJunctionId": from_id,
                "toJunctionId": to_id,
                "laneCount": rng.randint(1, 4),
                "speedMps": round(rng.uniform(3, 30), 2),
                "allowsVehicles": rng.randint(0, 9) != 0,
                "allowsBus": rng.randint(0, 1) == 1,
                "inStudyArea": rng.randint(0, 1) == 1,
            }
            if name_len and rng.randint(0, 1):
                props["name"] = "n" * name_len
            features.append({"type": "Feature", "id": edge_id, "properties": props})
    for j in range(n_junctions):
        signalized = rng.randint(0, 99) < signal_percent
        props = {"kind": "junction", "signalized": signalized}
        if signalized:
            props["signalPhases"] = [
                {"phaseId": f"phase-{k}", "durationSeconds": rng.randint(1, 120)}
                for k in range(rng.randint(2, 6))
            ]
        features.append({"type": "Feature", "id": f"j{j}", "properties": props})
    stop_ids: list[str] = []
    for s in range(n_routes * 3):
        stop_ids.append(f"stop-{s}")
        features.append(
            {
                "type": "Feature",
                "id": f"stop-{s}",
                "properties": {"kind": "stop", "edgeId": rng.choice(edge_ids) if edge_ids else "x"},
            }
        )
    routes = [
        {
            "routeId": f"osm-route-{r}",
            "name": "r" * rng.randint(1, 60),
            "stopIds": [f"stop-{3 * r}", f"stop-{3 * r + 1}", f"stop-{3 * r + 2}"],
            "headwayMinutes": rng.randint(1, MAX_HEADWAY_MINUTES),
        }
        for r in range(n_routes)
    ]
    rng.shuffle(routes)
    return {
        "type": "FeatureCollection",
        "schemaVersion": "1.0.0",
        "networkRevisionId": "net-test",
        "transitRoutes": routes,
        "features": features,
    }


def d02_metric() -> st.SearchStrategy[str]:
    return st.sampled_from(D02_METRICS)
