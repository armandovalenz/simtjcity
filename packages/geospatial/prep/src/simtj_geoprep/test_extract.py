"""extract_osm tests on a hand-written LOCAL FIXTURE, not a real OSM download.

The fixture is a synthetic 14-node file with metadata attributes; no OSM data is fetched.
"""

from dataclasses import replace
from pathlib import Path

import pytest

from simtj_geoprep.boundary import BoxExtent
from simtj_geoprep.errors import GeoValidationError
from simtj_geoprep.extract import extract_osm
from simtj_geoprep.settings import ConversionSettings

META = 'version="3" timestamp="2020-01-01T00:00:00Z" uid="5" user="bob" changeset="9"'
BOX = BoxExtent(west=-117.0, south=32.50, east=-116.99, north=32.51)


def _node(i: int, lon: float, lat: float, tag: str = "") -> str:
    return f'<node id="{i}" {META} lat="{lat}" lon="{lon}">{tag}</node>'


def _way(i: int, refs: list[int], highway: str) -> str:
    nds = "".join(f'<nd ref="{r}"/>' for r in refs)
    return f'<way id="{i}" {META}>{nds}<tag k="highway" v="{highway}"/></way>'


def _relation(i: int, route: str, members: list[tuple[str, int, str]]) -> str:
    ms = "".join(f'<member type="{t}" ref="{r}" role="{role}"/>' for t, r, role in members)
    return (
        f'<relation id="{i}" {META}>{ms}'
        f'<tag k="type" v="route"/><tag k="route" v="{route}"/></relation>'
    )


SOURCE = (
    "<?xml version='1.0' encoding='UTF-8'?><osm version=\"0.6\">"
    + _node(1, -116.995, 32.505, '<tag k="highway" v="traffic_signals"/>')  # inside
    + _node(2, -116.995, 32.509)  # inside
    + _node(3, -116.995, 32.600)  # outside, far end of a crossing way
    + _node(4, -116.900, 32.600)  # outside
    + _node(5, -116.900, 32.650)  # outside
    + _node(6, -116.994, 32.506, '<tag k="public_transport" v="stop_position"/>')  # inside, stop
    + _node(7, -116.8, 32.7)  # outside, stop of a relation without kept ways
    + _way(10, [1, 2], "residential")  # inside
    + _way(11, [2, 3], "secondary")  # crosses the boundary, node 3 must be kept
    + _way(12, [4, 5], "residential")  # entirely outside
    + _way(13, [1, 6], "footway")  # inside but not a configured highway type
    + _relation(20, "bus", [("w", 10, ""), ("w", 12, ""), ("n", 6, "stop"), ("n", 7, "stop")])
    + _relation(21, "bus", [("w", 12, ""), ("n", 7, "stop")])  # no kept way
    + _relation(22, "tram", [("w", 10, "")])  # route type not configured
    + "</osm>"
)


@pytest.fixture
def source(tmp_path: Path) -> Path:
    path = tmp_path / "in.osm"
    path.write_text(SOURCE, encoding="utf-8")
    return path


def _ids(text: str, tag: str) -> list[str]:
    return [part.split('"', 2)[1] for part in text.split(f"<{tag} id=")[1:]]


def test_complete_ways_keep_outside_nodes_and_drop_unrelated_ways(
    source: Path, tmp_path: Path
) -> None:
    out = tmp_path / "source.osm.xml"
    stats = extract_osm(source, out, BOX, ConversionSettings())
    text = out.read_text(encoding="utf-8")
    assert _ids(text, "way") == ["10", "11"]
    # 3 is outside but its way is kept; 7 is a stop of kept relation 20.
    assert _ids(text, "node") == ["1", "2", "3", "6", "7"]
    assert (stats.node_count, stats.way_count, stats.relation_count) == (5, 2, 1)


def test_transit_relation_kept_with_members_present_in_the_extract(
    source: Path, tmp_path: Path
) -> None:
    out = tmp_path / "source.osm.xml"
    extract_osm(source, out, BOX, ConversionSettings())
    text = out.read_text(encoding="utf-8")
    assert _ids(text, "relation") == ["20"]
    relation = text.split("<relation")[1]
    assert 'ref="10"' in relation and 'ref="6"' in relation
    assert 'ref="7"' in relation  # stop present in the extract
    assert 'ref="12"' not in relation  # way 12 was not kept


def test_transit_disabled_writes_no_relations(source: Path, tmp_path: Path) -> None:
    out = tmp_path / "source.osm.xml"
    extract_osm(source, out, BOX, replace(ConversionSettings(), include_transit=False))
    text = out.read_text(encoding="utf-8")
    assert "<relation" not in text
    assert _ids(text, "node") == ["1", "2", "3"]  # stop node 6 is no longer needed


def test_output_has_no_osm_metadata(source: Path, tmp_path: Path) -> None:
    out = tmp_path / "source.osm.xml"
    extract_osm(source, out, BOX, ConversionSettings())
    text = out.read_text(encoding="utf-8")
    for attribute in ("user=", "uid=", "changeset=", "timestamp=", 'version="3"'):
        assert attribute not in text


def test_output_is_deterministic(source: Path, tmp_path: Path) -> None:
    first, second = tmp_path / "a.osm.xml", tmp_path / "b.osm.xml"
    extract_osm(source, first, BOX, ConversionSettings())
    extract_osm(source, second, BOX, ConversionSettings())
    assert first.read_bytes() == second.read_bytes()


def test_existing_destination_is_never_overwritten(source: Path, tmp_path: Path) -> None:
    out = tmp_path / "source.osm.xml"
    out.write_text("keep", encoding="utf-8")
    with pytest.raises(GeoValidationError) as info:
        extract_osm(source, out, BOX, ConversionSettings())
    assert info.value.path == "destination"
    assert out.read_text(encoding="utf-8") == "keep"


def test_missing_source_rejected(tmp_path: Path) -> None:
    with pytest.raises(GeoValidationError) as info:
        extract_osm(tmp_path / "nope.osm", tmp_path / "out.osm.xml", BOX, ConversionSettings())
    assert info.value.path == "source"


def test_way_with_node_absent_from_source_fails_and_leaves_no_file(tmp_path: Path) -> None:
    broken = tmp_path / "broken.osm"
    broken.write_text(
        '<osm version="0.6">'
        + _node(1, -116.995, 32.505)
        + _way(10, [1, 99], "residential")
        + "</osm>",
        encoding="utf-8",
    )
    out = tmp_path / "out.osm.xml"
    with pytest.raises(GeoValidationError) as info:
        extract_osm(broken, out, BOX, ConversionSettings())
    assert info.value.path == "source"
    assert not out.exists()
