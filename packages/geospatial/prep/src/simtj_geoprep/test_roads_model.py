"""Bound parity of ``roads_model`` with the TS ``roads.ts`` schema (TS is the source of truth)."""

from __future__ import annotations

from typing import Any

import pytest
from pydantic import ValidationError

from simtj_geoprep.roads_model import (
    MAX_ROADS_FEATURES,
    RoadsFeatureCollection,
    SignalPhase,
)

JUNCTION: dict[str, Any] = {
    "type": "Feature",
    "id": "j1",
    "geometry": {"type": "Point", "coordinates": [-117.0, 32.5]},
    "properties": {"kind": "junction", "signalized": False},
}


def _doc(**over: Any) -> dict[str, Any]:
    doc: dict[str, Any] = {
        "type": "FeatureCollection",
        "schemaVersion": "1.0.0",
        "networkRevisionId": "net-abc",
        "transitRoutes": [],
        "features": [JUNCTION],
    }
    doc.update(over)
    return doc


def _junction(**props: Any) -> dict[str, Any]:
    return {**JUNCTION, "properties": {**JUNCTION["properties"], **props}}


def test_valid_document_accepted() -> None:
    RoadsFeatureCollection.model_validate(_doc())


@pytest.mark.parametrize(("seconds", "ok"), [(300, True), (300.5, False), (0, False)])
def test_phase_duration_cap(seconds: float, ok: bool) -> None:
    data = {"phaseId": "p", "durationSeconds": seconds}
    if ok:
        SignalPhase.model_validate(data)
    else:
        with pytest.raises(ValidationError):
            SignalPhase.model_validate(data)


@pytest.mark.parametrize(("n", "ok"), [(32, True), (33, False)])
def test_phases_per_signal_cap(n: int, ok: bool) -> None:
    phases = [{"phaseId": f"p{i}", "durationSeconds": 10} for i in range(n)]
    doc = _doc(features=[_junction(signalized=True, signalPhases=phases)])
    if ok:
        RoadsFeatureCollection.model_validate(doc)
    else:
        with pytest.raises(ValidationError):
            RoadsFeatureCollection.model_validate(doc)


@pytest.mark.parametrize(("n", "ok"), [(MAX_ROADS_FEATURES, True), (MAX_ROADS_FEATURES + 1, False)])
def test_features_cap(n: int, ok: bool) -> None:
    assert MAX_ROADS_FEATURES == 105_000
    doc = _doc(features=[JUNCTION] * n)
    if ok:
        RoadsFeatureCollection.model_validate(doc)
    else:
        with pytest.raises(ValidationError):
            RoadsFeatureCollection.model_validate(doc)


@pytest.mark.parametrize(("n", "ok"), [(1000, True), (1001, False)])
def test_transit_routes_cap(n: int, ok: bool) -> None:
    routes = [
        {"routeId": f"osm-route-{i:05d}", "stopIds": ["a", "b"], "headwayMinutes": 10}
        for i in range(n)
    ]
    doc = _doc(transitRoutes=routes)
    if ok:
        RoadsFeatureCollection.model_validate(doc)
    else:
        with pytest.raises(ValidationError):
            RoadsFeatureCollection.model_validate(doc)


@pytest.mark.parametrize(
    ("value", "ok"),
    [
        ("a" * 128, True),
        ("a" * 129, False),
        ("", False),
        ("a/b", False),
        ("a b", False),
        ("é", False),
        ("-12345#2", True),
        (":cluster_1_0", True),
    ],
)
def test_sumo_id_charset_and_length(value: str, ok: bool) -> None:
    doc = _doc(features=[{**JUNCTION, "id": value}])
    if ok:
        RoadsFeatureCollection.model_validate(doc)
    else:
        with pytest.raises(ValidationError):
            RoadsFeatureCollection.model_validate(doc)


def test_sumo_id_charset_applies_to_every_id_field() -> None:
    stop = {
        **JUNCTION,
        "properties": {"kind": "stop", "edgeId": "bad/id"},
    }
    with pytest.raises(ValidationError):
        RoadsFeatureCollection.model_validate(_doc(features=[stop]))
    with pytest.raises(ValidationError):
        RoadsFeatureCollection.model_validate(
            _doc(
                transitRoutes=[
                    {"routeId": "osm-route-1", "stopIds": ["a", "b c"], "headwayMinutes": 5}
                ]
            )
        )
    with pytest.raises(ValidationError):
        SignalPhase.model_validate({"phaseId": "p q", "durationSeconds": 5})


@pytest.mark.parametrize(
    ("version", "ok"),
    [
        ("1.0.0", True),
        ("1.0.12", True),
        ("1.1.0", True),
        ("1.1.7", True),
        ("1.2.0", False),
        ("2.0.0", False),
        ("1.0.01", False),
        ("1.0", False),
        ("1.0.0\n", False),
        ("1.0." + "9" * 40, False),
    ],
)
def test_schema_version_pattern_and_length(version: str, ok: bool) -> None:
    doc = _doc(schemaVersion=version)
    if ok:
        RoadsFeatureCollection.model_validate(doc)
    else:
        with pytest.raises(ValidationError):
            RoadsFeatureCollection.model_validate(doc)


@pytest.mark.parametrize(
    ("rev", "ok"),
    [
        ("net-a", True),
        ("net-" + "a" * 48, True),
        ("net-" + "a" * 49, False),
        ("net-", False),
        ("net--a", False),
        ("NET-a", False),
        ("run-a", False),
        ("net-a\n", False),
    ],
)
def test_network_revision_pattern(rev: str, ok: bool) -> None:
    doc = _doc(networkRevisionId=rev)
    if ok:
        RoadsFeatureCollection.model_validate(doc)
    else:
        with pytest.raises(ValidationError):
            RoadsFeatureCollection.model_validate(doc)


def test_lane_count_safe_integer_bound() -> None:
    edge = {
        "type": "Feature",
        "id": "e1",
        "geometry": {"type": "LineString", "coordinates": [[-117.0, 32.5], [-117.1, 32.6]]},
        "properties": {
            "kind": "edge",
            "fromJunctionId": "a",
            "toJunctionId": "b",
            "laneCount": 2**53 - 1,
            "allowsVehicles": True,
            "allowsBus": False,
            "inStudyArea": True,
            "speedMps": 10,
        },
    }
    RoadsFeatureCollection.model_validate(_doc(features=[edge]))
    edge["properties"] = {**edge["properties"], "laneCount": 2**53}  # type: ignore[dict-item]
    with pytest.raises(ValidationError):
        RoadsFeatureCollection.model_validate(_doc(features=[edge]))
