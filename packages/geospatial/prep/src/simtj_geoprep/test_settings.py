import dataclasses
import json

import pytest

from simtj_geoprep.settings import EPSG_32611_PROJ, LEGACY_NETCONVERT_OPTIONS, ConversionSettings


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


def test_version_1_3_1_records_drivable_only_and_street_names_in_netconvert_options() -> None:
    s = ConversionSettings()
    assert s.settings_version == "1.3.1"
    assert ("--keep-edges.by-vclass", "passenger,bus") in s.netconvert_options
    assert ("--output.street-names", "true") in s.netconvert_options
    names = {
        o["name"]: o["value"] for o in s.to_document(netconvert_version="1")["netconvertOptions"]
    }
    assert names["--keep-edges.by-vclass"] == "passenger,bus"
    assert names["--output.street-names"] == "true"


def test_legacy_options_stay_available_for_existing_revisions() -> None:
    legacy = dict(LEGACY_NETCONVERT_OPTIONS)
    assert "--keep-edges.by-vclass" not in legacy and "--output.street-names" not in legacy


def test_quality_gate_defaults_and_rejection_of_out_of_range_values() -> None:
    s = ConversionSettings()
    assert (s.max_extent_ratio, s.max_vehicle_components) == (3.0, 1)
    assert (s.max_dead_end_share, s.min_name_coverage, s.max_service_edge_share) == (0.15, 0.5, 0.1)
    assert s.road_gap_bound_meters == 60.0
    assert s.without_quality_gates().max_vehicle_components is None
    for bad in (
        {"min_name_coverage": 1.5},
        {"max_dead_end_share": -0.1},
        {"max_extent_ratio": 0.0},
    ):
        with pytest.raises(ValueError):
            ConversionSettings(**bad)


def test_document_records_quality_gates_and_extract_rules_of_1_3_1() -> None:
    doc = ConversionSettings().to_document(netconvert_version="1.28.0")
    assert doc["qualityGates"] == {
        "maxVehicleComponents": 1,
        "maxDeadEndShare": 0.15,
        "minNameCoverage": 0.5,
        "maxServiceEdgeShare": 0.1,
        "maxExtentToBoxDiagonalRatio": 3.0,
    }
    assert doc["extractRules"] == {
        "clipWaysToBufferPlusNodes": True,
        "excludedServiceValues": ["parking_aisle", "driveway"],
        "roadGapBoundMeters": 60.0,
    }


def test_legacy_settings_record_neither_so_pinned_fixture_bytes_hold() -> None:
    from simtj_geoprep.settings import LEGACY_NETCONVERT_OPTIONS

    legacy = ConversionSettings(
        settings_version="1.2.0",
        netconvert_options=LEGACY_NETCONVERT_OPTIONS,
        clip_ways_to_buffer=False,
        excluded_service_kinds=(),
        road_gap_bound_meters=None,
        max_extent_ratio=None,
        max_vehicle_components=None,
        max_dead_end_share=None,
        min_name_coverage=None,
        max_service_edge_share=None,
    ).to_document(netconvert_version="1.28.0")
    assert "qualityGates" not in legacy and "extractRules" not in legacy
