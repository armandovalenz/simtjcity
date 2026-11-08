import dataclasses
import json

import pytest

from simtj_geoprep.settings import EPSG_32611_PROJ, ConversionSettings


def test_defaults_match_design() -> None:
    s = ConversionSettings()
    assert s.projection == EPSG_32611_PROJ
    assert s.buffer_meters == 300
    assert s.default_headway_minutes == 15
    assert s.max_unreachable_edge_share == 0.0
    assert s.transit_route_types == ("bus",)
    assert len(s.highway_types) == 14
    assert ("--proj", s.projection) in s.netconvert_options
    assert ("--offset.disable-normalization", "true") in s.netconvert_options


def test_frozen() -> None:
    with pytest.raises(dataclasses.FrozenInstanceError):
        ConversionSettings().buffer_meters = 1  # type: ignore[misc]


def test_to_document_shape_and_determinism() -> None:
    doc = ConversionSettings().to_document(
        netconvert_version="1.2.3",
        transit_route_headway_sources=(("osm-route-9", "DEFAULT"), ("osm-route-2", "OSM_INTERVAL")),
        excluded_transit_routes=((7, "TOO_FEW_MAPPED_STOPS"), (3, "TOO_MANY_MAPPED_STOPS")),
    )
    assert doc["bufferMeters"] == 300
    assert doc["vehiclePermittedClass"] == "passenger"
    assert doc["netconvertVersion"] == "1.2.3"
    assert doc["netconvertOptions"][0] == {"name": "--osm-files", "value": "source.osm.xml"}
    assert [h["routeId"] for h in doc["transitRouteHeadwaySources"]] == [
        "osm-route-2",
        "osm-route-9",
    ]
    assert [e["osmRelationId"] for e in doc["excludedTransitRoutes"]] == [3, 7]
    assert json.dumps(doc, sort_keys=True) == json.dumps(
        ConversionSettings().to_document(
            netconvert_version="1.2.3",
            transit_route_headway_sources=(
                ("osm-route-2", "OSM_INTERVAL"),
                ("osm-route-9", "DEFAULT"),
            ),
            excluded_transit_routes=((3, "TOO_MANY_MAPPED_STOPS"), (7, "TOO_FEW_MAPPED_STOPS")),
        ),
        sort_keys=True,
    )
