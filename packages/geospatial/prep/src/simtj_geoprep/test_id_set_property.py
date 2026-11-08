"""Task 7.7: Property 10, the Id_Mapping, Network_Id_Index and net.xml carry the same ID set.

Property 10: The Id_Mapping, Network_Id_Index and net.xml carry the same ID set (Python).
Validates: Requirements 10.5, 10.4.

Generation: small SYNTHETIC OSM grids (not observed city data) placed inside a Zona Rio-sized
area, with generated spacing, road class, one-way flags and traffic signals. Every network is
built by the REAL netconvert (settings from ``ConversionSettings``); nothing is fabricated.

Budget note: each example costs one netconvert subprocess plus a sumolib read; the test runs under
the central Hypothesis profile (conftest.py) with no per-test override.

Deviation from the design text: the design generates Sub_Portion boxes inside the Fixture_Boundary
and reads the task-9.1 fixture. Task 9.1 does not exist yet, so this generates synthetic OSM
grids instead; a fixture-based run stays with 9.1.
"""

from __future__ import annotations

import io
from pathlib import Path
from tempfile import TemporaryDirectory

import sumolib
from hypothesis import given
from hypothesis import strategies as st

from simtj_geoprep.artifacts import build_id_mapping, build_network_id_index, read_net
from simtj_geoprep.netconvert import (
    NetconvertPaths,
    build_command,
    resolve_netconvert,
    run_netconvert,
)
from simtj_geoprep.settings import ConversionSettings

SETTINGS = ConversionSettings()
ORIGIN_LON, ORIGIN_LAT = -117.0300, 32.5200
M_PER_DEG_LAT = 110_950.0
M_PER_DEG_LON = 93_700.0
ROAD_CLASSES = ("residential", "tertiary", "secondary", "primary")


@st.composite
def grids(draw: st.DrawFn) -> tuple[str, set[int], set[int]]:
    """A synthetic OSM grid; returns (xml, node ids, way ids)."""
    cols = draw(st.integers(2, 4))
    rows = draw(st.integers(2, 4))
    spacing = draw(st.integers(80, 200))  # metres between grid nodes
    node_id = {(c, r): 1 + c + r * cols for c in range(cols) for r in range(rows)}
    signals = {
        key
        for key in node_id
        if 0 < key[0] < cols - 1 and 0 < key[1] < rows - 1 and draw(st.booleans())
    }
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<osm version="0.6" generator="synthetic">']
    for (c, r), nid in node_id.items():
        lat = ORIGIN_LAT + r * spacing / M_PER_DEG_LAT
        lon = ORIGIN_LON + c * spacing / M_PER_DEG_LON
        tag = '<tag k="highway" v="traffic_signals"/>' if (c, r) in signals else ""
        lines.append(f'  <node id="{nid}" lat="{lat:.7f}" lon="{lon:.7f}">{tag}</node>')
    way_ids: set[int] = set()
    next_way = 100
    # One way per grid row and per grid column, each with its own class and one-way flag.
    lines_of_nodes = [[node_id[(c, r)] for c in range(cols)] for r in range(rows)]
    lines_of_nodes += [[node_id[(c, r)] for r in range(rows)] for c in range(cols)]
    for refs in lines_of_nodes:
        highway = draw(st.sampled_from(ROAD_CLASSES))
        oneway = draw(st.booleans())
        way_ids.add(next_way)
        nds = "".join(f'<nd ref="{ref}"/>' for ref in refs)
        flag = '<tag k="oneway" v="yes"/>' if oneway else ""
        lines.append(f'  <way id="{next_way}">{nds}<tag k="highway" v="{highway}"/>{flag}</way>')
        next_way += 1
    lines.append("</osm>")
    return "\n".join(lines) + "\n", set(node_id.values()), way_ids


def _direct_ids(net_file: Path) -> tuple[set[str], set[str]]:
    """Edge and junction IDs from a plain sumolib read, non-internal only."""
    net = sumolib.net.readNet(str(net_file), withInternal=False)
    edges = {e.getID() for e in net.getEdges() if e.getFunction() == ""}
    junctions = {n.getID() for n in net.getNodes() if n.getType() != "internal"}
    return edges, junctions


@given(grids())
def test_property_10_id_mapping_index_and_net_xml_carry_the_same_id_set(
    grid: tuple[str, set[int], set[int]],
) -> None:
    """Property 10 (Python). Validates: Requirements 10.5, 10.4."""
    osm, osm_nodes, osm_ways = grid
    binary = resolve_netconvert()
    assert binary is not None, "netconvert binary not found; Property 10 needs the real one"
    with TemporaryDirectory() as tmp:
        work = Path(tmp)
        paths = NetconvertPaths(
            work / "source.osm.xml",
            work / "network.net.xml",
            work / "stops.xml",
            work / "lines.xml",
        )
        paths.osm_file.write_text(osm, encoding="utf-8")
        run_netconvert(
            build_command(SETTINGS, paths, binary),
            correlation_id="corr-7-7",
            stream=io.StringIO(),
            timeout_seconds=60,
        )
        net = read_net(paths.net_file)
        mapping = build_id_mapping(net, "net-property-10")
        index = build_network_id_index(net, "net-property-10")
        direct_edges, direct_junctions = _direct_ids(paths.net_file)

    mapping_edges = {e["edgeId"] for e in mapping["edges"]}
    mapping_junctions = {j["junctionId"] for j in mapping["junctions"]}
    assert direct_edges and direct_junctions  # the build produced a real network
    assert len(mapping["edges"]) == len(mapping_edges)  # no duplicate IDs
    assert len(mapping["junctions"]) == len(mapping_junctions)
    assert mapping_edges == set(index["edgeIds"]) == direct_edges
    assert mapping_junctions == set(index["junctionIds"]) == direct_junctions

    # INHERITED entries list at least one OSM ID present in the source.osm.xml.
    for edge in mapping["edges"]:
        if edge["provenance"] == "INHERITED":
            assert edge["osmWayIds"], edge
            assert set(edge["osmWayIds"]) <= osm_ways, edge
    for junction in mapping["junctions"]:
        if junction["provenance"] == "INHERITED":
            assert junction["osmNodeIds"], junction
            assert set(junction["osmNodeIds"]) <= osm_nodes, junction
