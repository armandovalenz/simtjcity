"""Unit tests for zones.py."""

from pathlib import Path

import pytest
from simtj_contracts import TrafficInput, ZoneSet, load_json, parse_contract

from simtj_demand.errors import BuilderError
from simtj_demand.zones import (
    ZoneIndex,
    effective_zones,
    taz_aliases,
    write_districts_taz,
)

ROOT = Path(__file__).resolve().parents[4]
ZONES = ROOT / "fixtures" / "zona-rio" / "zones"


def _poly() -> dict:
    ring = [[-117.0, 32.5], [-116.99, 32.5], [-116.99, 32.51], [-117.0, 32.5]]
    return {"type": "Polygon", "coordinates": [ring]}


def _zone_set(*zones: tuple[str, str, list[str], list[str], list[str]]) -> ZoneSet:
    features = [
        {
            "type": "Feature",
            "geometry": _poly(),
            "properties": {
                "zoneId": zid,
                "name": zid,
                "kind": kind,
                "gatewayEdgeIds": gw,
                "sourceEdgeIds": src,
                "sinkEdgeIds": snk,
            },
        }
        for zid, kind, gw, src, snk in zones
    ]
    result = parse_contract(
        "ZoneSet",
        {
            "schemaVersion": "1.0.0",
            "type": "FeatureCollection",
            "networkRevisionId": "net-test",
            "zoneSetRevisionId": "zones-test",
            "features": features,
        },
    )
    assert result.ok, result.issues
    return result.value  # type: ignore[return-value]


ZONE_SET = _zone_set(
    ("zone-in", "INTERNAL", [], ["e1", "e2"], ["e2"]),
    ("zone-out", "SURROUNDING", ["g1", "g2"], ["g1"], ["g2"]),
)
GOOD_TAZ = b"""<?xml version="1.0"?>
<additional>
  <taz id="zone-in"><tazSource id="e1" weight="1"/><tazSource id="e2" weight="1"/>
    <tazSink id="e2" weight="1"/></taz>
  <taz id="zone-out"><tazSource id="g1" weight="1"/><tazSink id="g2" weight="1"/></taz>
</additional>"""


def _inputs(*items: tuple[str, str, str]) -> list[TrafficInput]:
    return [
        TrafficInput.model_validate({"zoneId": z, "edgeId": e, "direction": d}) for z, e, d in items
    ]


def test_index_from_artifacts_happy_path() -> None:
    index = ZoneIndex.from_artifacts(ZONE_SET, GOOD_TAZ)
    assert set(index.zones) == {"zone-in", "zone-out"}
    assert index.zones["zone-out"].gateway_edge_ids == frozenset({"g1", "g2"})
    assert index.zones["zone-in"].sink_edge_ids == frozenset({"e2"})


def test_committed_fixture_zone_set_agrees_with_its_taz() -> None:
    zone_set = parse_contract("ZoneSet", load_json((ZONES / "zones.geojson").read_bytes()))
    assert zone_set.ok, zone_set.issues
    index = ZoneIndex.from_artifacts(zone_set.value, (ZONES / "zones.taz.xml").read_bytes())  # type: ignore[arg-type]
    assert index.zones


@pytest.mark.parametrize(
    "taz",
    [
        GOOD_TAZ.replace(b'<tazSink id="e2" weight="1"/>', b'<tazSink id="e1" weight="1"/>', 1),
        b'<!DOCTYPE additional [<!ENTITY x "y">]><additional/>',
        b"<!DOCTYPE additional><additional/>",
        b"<additional><evil/></additional>",
        b"<additional><taz id='zone-in'",
        b"<additional/>",
    ],
)
def test_taz_disagreement_or_unsafe_xml_is_checksum_mismatch(taz: bytes) -> None:
    with pytest.raises(BuilderError) as err:
        ZoneIndex.from_artifacts(ZONE_SET, taz)
    assert err.value.code == "ZONE_SET_CHECKSUM_MISMATCH"


def test_effective_zones_narrow_surrounding_zone() -> None:
    index = ZoneIndex.from_artifacts(ZONE_SET, GOOD_TAZ)
    eff = effective_zones(index, _inputs(("zone-out", "g2", "BOTH"), ("zone-out", "g1", "SOURCE")))
    assert eff["zone-in"].sources == ("e1", "e2")
    assert eff["zone-in"].sinks == ("e2",)
    assert eff["zone-out"].sources == ("g1", "g2")
    assert eff["zone-out"].sinks == ("g2",)
    assert effective_zones(index, [])["zone-out"].sources == ()


def test_aliases_and_districts_bytes() -> None:
    index = ZoneIndex.from_artifacts(ZONE_SET, GOOD_TAZ)
    aliases = taz_aliases(["zone-out", "zone-in"])
    assert aliases == {"zone-in": "t0000", "zone-out": "t0001"}
    xml = write_districts_taz(
        effective_zones(index, _inputs(("zone-out", "g1", "SOURCE"))), aliases
    )
    assert xml.decode() == (
        "<additional>\n"
        '    <taz id="t0000">\n'
        '        <tazSource id="e1" weight="1.00"/>\n'
        '        <tazSource id="e2" weight="1.00"/>\n'
        '        <tazSink id="e2" weight="1.00"/>\n'
        "    </taz>\n"
        '    <taz id="t0001">\n'
        '        <tazSource id="g1" weight="1.00"/>\n'
        "    </taz>\n"
        "</additional>\n"
    )
