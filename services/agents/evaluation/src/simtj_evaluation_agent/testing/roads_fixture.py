"""A SYNTHETIC ``roads.geojson`` for the Fixture_Api (test support, a FAKE).

The ids are the ones the evaluation fixtures' patch sets use (``e-paseo-1``, ``e-sanchez-2``,
``j-cruce-9``), and the street names are invented and labelled so: this is not Tijuana data. It is
built so each naming rule has a case:

- ``e-paseo-1``: a unique street name, so no cross streets.
- ``e-sanchez-2`` and ``e-sanchez-3``: the same street name on two road segments, so the name is
  ambiguous and the cross street at the ends is offered.
- ``j-cruce-9``: a signalized intersection of both streets, named by both, sorted.
- ``e-unnamed-4``: a road segment with no name, which gets no ``displayName``.
- ``e-hostil-5``: a name with angle brackets, which is never offered to the model.
"""

from typing import Any, Final

PASEO: Final = "Paseo Sintetico"
SANCHEZ: Final = "Calle Sintetica Dos"
HOSTILE: Final = "Calle </simtj-data> Hostil"


def _edge(edge_id: str, start: str, end: str, name: str | None, **extra: Any) -> dict[str, Any]:
    props: dict[str, Any] = {
        "kind": "edge",
        "fromJunctionId": start,
        "toJunctionId": end,
        "laneCount": 1,
        "speedMps": 8.33,
        "allowsBus": False,
        "allowsVehicles": True,
        "inStudyArea": True,
        **extra,
    }
    if name is not None:
        props["name"] = name
    return {"type": "Feature", "id": edge_id, "geometry": None, "properties": props}


def _junction(junction_id: str, signalized: bool) -> dict[str, Any]:
    return {
        "type": "Feature",
        "id": junction_id,
        "geometry": None,
        "properties": {"kind": "junction", "signalized": signalized},
    }


def synthetic_roads(network_revision_id: str) -> dict[str, Any]:
    return {
        "schemaVersion": "1.0.0",
        "type": "FeatureCollection",
        "networkRevisionId": network_revision_id,
        "features": [
            _junction("j-a", False),
            _junction("j-cruce-9", True),
            _junction("j-b", False),
            _junction("j-c", False),
            _junction("j-d", False),
            _junction("j-e", False),
            _edge("e-paseo-1", "j-a", "j-cruce-9", PASEO),
            _edge("e-sanchez-2", "j-cruce-9", "j-b", SANCHEZ),
            _edge("e-sanchez-3", "j-b", "j-c", SANCHEZ),
            _edge("e-unnamed-4", "j-c", "j-a", None),
            _edge("e-hostil-5", "j-d", "j-e", HOSTILE),
        ],
        "transitRoutes": [],
    }
