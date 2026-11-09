"""Regression: ``NetworkIdIndex.signalizedJunctionIds`` entries are ``{junctionId, phaseIds}``
objects (contract ``SignalizedJunctionSchema``), not plain strings. REAL netconvert on a
SYNTHETIC 4x4 residential grid with one ``highway=traffic_signals`` node."""

from __future__ import annotations

import io
from pathlib import Path

import pytest

from simtj_geoprep.artifacts import build_network_id_index, read_net
from simtj_geoprep.netconvert import (
    NetconvertPaths,
    build_command,
    resolve_netconvert,
    run_netconvert,
)
from simtj_geoprep.settings import ConversionSettings

BINARY = resolve_netconvert()
pytestmark = pytest.mark.skipif(BINARY is None, reason="netconvert binary not found")

LON0, LAT0 = -117.0300, 32.5200
SIGNAL_NODE = 6  # interior node (col 1, row 1)


def _grid_osm() -> str:
    ids = {(c, r): 1 + c + r * 4 for c in range(4) for r in range(4)}
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<osm version="0.6" generator="synthetic">']
    for (c, r), nid in ids.items():
        tag = '<tag k="highway" v="traffic_signals"/>' if nid == SIGNAL_NODE else ""
        lines.append(
            f'  <node id="{nid}" lat="{LAT0 + r * 120 / 110950:.7f}" '
            f'lon="{LON0 + c * 120 / 93700:.7f}">{tag}</node>'
        )
    way = 100
    rows = [[ids[(c, r)] for c in range(4)] for r in range(4)]
    cols = [[ids[(c, r)] for r in range(4)] for c in range(4)]
    for refs in rows + cols:
        nds = "".join(f'<nd ref="{n}"/>' for n in refs)
        lines.append(f'  <way id="{way}">{nds}<tag k="highway" v="residential"/></way>')
        way += 1
    lines.append("</osm>")
    return "\n".join(lines) + "\n"


def test_signalized_junction_ids_are_objects_with_tllogic_phase_ids(tmp_path: Path) -> None:
    paths = NetconvertPaths(
        tmp_path / "source.osm.xml",
        tmp_path / "network.net.xml",
        tmp_path / "stops.xml",
        tmp_path / "lines.xml",
    )
    paths.osm_file.write_text(_grid_osm(), encoding="utf-8")
    assert BINARY is not None
    run_netconvert(
        build_command(ConversionSettings(), paths, BINARY),
        correlation_id="corr-7-3",
        stream=io.StringIO(),
        timeout_seconds=60,
    )
    net = read_net(paths.net_file)
    index = build_network_id_index(net, "net-signal-regression")  # contract-validated

    signals = index["signalizedJunctionIds"]
    assert signals, "netconvert produced no signalised junction"
    junction_ids = set(index["junctionIds"])
    for entry in signals:
        assert set(entry) == {"junctionId", "phaseIds"}
        assert entry["junctionId"] in junction_ids
        assert entry["phaseIds"], entry
        assert all(isinstance(p, str) for p in entry["phaseIds"])
    # phase IDs come from the junction's own tlLogic program
    node = net.getNode(signals[0]["junctionId"])
    program = next(iter(net.getTLS(node.getTLSID()).getPrograms().values()))
    expected = [f"phase-{i}" for i, p in enumerate(program.getPhases()) if p.duration > 0]
    assert signals[0]["phaseIds"] == expected
