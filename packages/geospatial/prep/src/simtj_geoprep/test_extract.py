"""extract_osm tests on a hand-written LOCAL FIXTURE, not a real OSM download.

The fixture is a synthetic 14-node file with metadata attributes; no OSM data is fetched.
"""

from dataclasses import replace
from pathlib import Path

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_geoprep.boundary import BoxExtent
from simtj_geoprep.errors import GeoValidationError
from simtj_geoprep.extract import clip_refs, extract_osm, is_excluded_service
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


# --- 1.3.0: clipping to the buffer and service exclusion --------------------------------------
def _long_source(tmp_path: Path, extra_tags: str = "") -> Path:
    """A 6-node way with two nodes inside the box and a far tail on each side."""
    nodes = "".join(
        _node(i, lon, 32.505)
        for i, lon in [
            (1, -117.5),  # far west
            (2, -117.2),  # outside
            (3, -116.995),  # inside
            (4, -116.993),  # inside
            (5, -116.9),  # outside, one beyond
            (6, -116.4),  # far east
        ]
    )
    way = (
        f'<way id="30" {META}>'
        + "".join(f'<nd ref="{r}"/>' for r in range(1, 7))
        + '<tag k="highway" v="secondary"/>'
        + extra_tags
        + "</way>"
    )
    path = tmp_path / "long.osm"
    path.write_text(
        f"<?xml version='1.0'?><osm version=\"0.6\">{nodes}{way}</osm>", encoding="utf-8"
    )
    return path


def test_a_long_way_is_clipped_to_the_buffer_plus_one_node_and_keeps_its_id(tmp_path: Path) -> None:
    out = tmp_path / "out.osm.xml"
    extract_osm(_long_source(tmp_path), out, BOX, ConversionSettings())
    text = out.read_text(encoding="utf-8")
    assert _ids(text, "way") == ["30"]
    assert _ids(text, "node") == ["2", "3", "4", "5"]  # nodes 1 and 6 are cut away


def test_clipping_can_be_switched_off_for_legacy_settings(tmp_path: Path) -> None:
    out = tmp_path / "out.osm.xml"
    extract_osm(
        _long_source(tmp_path), out, BOX, replace(ConversionSettings(), clip_ways_to_buffer=False)
    )
    assert _ids(out.read_text(encoding="utf-8"), "node") == ["1", "2", "3", "4", "5", "6"]


def test_parking_aisles_and_driveways_are_skipped_but_other_service_ways_stay(
    tmp_path: Path,
) -> None:
    nodes = _node(1, -116.995, 32.505) + _node(2, -116.994, 32.506)
    ways = "".join(
        f'<way id="{i}" {META}><nd ref="1"/><nd ref="2"/><tag k="highway" v="service"/>'
        + (f'<tag k="service" v="{kind}"/>' if kind else "")
        + "</way>"
        for i, kind in [(40, "parking_aisle"), (41, "driveway"), (42, "alley"), (43, "")]
    )
    path = tmp_path / "service.osm"
    path.write_text(
        f"<?xml version='1.0'?><osm version=\"0.6\">{nodes}{ways}</osm>", encoding="utf-8"
    )
    out = tmp_path / "out.osm.xml"
    extract_osm(path, out, BOX, ConversionSettings())
    assert _ids(out.read_text(encoding="utf-8"), "way") == ["42", "43"]
    legacy = tmp_path / "legacy.osm.xml"
    extract_osm(path, legacy, BOX, replace(ConversionSettings(), excluded_service_kinds=()))
    assert _ids(legacy.read_text(encoding="utf-8"), "way") == ["40", "41", "42", "43"]


def test_is_excluded_service_only_matches_service_ways() -> None:
    assert is_excluded_service({"highway": "service", "service": "driveway"}, {"driveway"})
    assert not is_excluded_service({"highway": "residential", "service": "driveway"}, {"driveway"})
    assert not is_excluded_service({"highway": "service"}, {"driveway"})


# Property: clip_refs returns a contiguous slice of the way that contains every inside node, at
# most one extra node on each side, and never grows the way (Validates: Requirement 2.12).
@given(
    st.lists(st.integers(0, 40), min_size=2, max_size=30, unique=True),
    st.sets(st.integers(0, 40), max_size=12),
)
def test_property_clip_refs_is_a_bounded_contiguous_slice(
    refs: list[int], inside: set[int]
) -> None:
    clipped = clip_refs(refs, inside)
    hits = [i for i, r in enumerate(refs) if r in inside]
    if not hits:
        assert clipped == refs
        return
    start = refs.index(clipped[0])
    assert refs[start : start + len(clipped)] == clipped
    assert set(hits) <= set(range(start, start + len(clipped)))
    assert hits[0] - start in (0, 1) and (start + len(clipped) - 1) - hits[-1] in (0, 1)


def test_closed_ways_are_never_clipped() -> None:
    ring = [1, 2, 3, 4, 1]
    assert clip_refs(ring, {2}) == ring
