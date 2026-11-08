"""Tests for ``netconvert.py``. The ``requires_netconvert`` tests run the real binary."""

from __future__ import annotations

import io
import json
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest

from simtj_geoprep.errors import PrepFailure
from simtj_geoprep.netconvert import (
    NetconvertPaths,
    assert_net_offset,
    build_command,
    netconvert_version,
    resolve_netconvert,
    run_netconvert,
)
from simtj_geoprep.settings import ConversionSettings

PINNED_SUMO_VERSION = "1.28.0"
BINARY = resolve_netconvert()
requires_netconvert = pytest.mark.skipif(
    BINARY is None,
    reason="netconvert binary not found on PATH or next to the interpreter (eclipse-sumo dev dep)",
)

# Hand-written crossing of two bidirectional tertiary roads near Zona Rio, Tijuana.
TINY_OSM = """<?xml version='1.0' encoding='UTF-8'?>
<osm version="0.6" generator="hand-written test fixture">
  <node id="1" lat="32.5300" lon="-117.0220"/>
  <node id="2" lat="32.5300" lon="-117.0180"/>
  <node id="3" lat="32.5300" lon="-117.0200"/>
  <node id="4" lat="32.5320" lon="-117.0200"/>
  <node id="5" lat="32.5280" lon="-117.0200"/>
  <way id="10"><nd ref="1"/><nd ref="3"/><tag k="highway" v="tertiary"/></way>
  <way id="11"><nd ref="3"/><nd ref="2"/><tag k="highway" v="tertiary"/></way>
  <way id="12"><nd ref="4"/><nd ref="3"/><tag k="highway" v="tertiary"/></way>
  <way id="13"><nd ref="3"/><nd ref="5"/><tag k="highway" v="tertiary"/></way>
</osm>
"""


def _paths(tmp_path: Path) -> NetconvertPaths:
    return NetconvertPaths(
        osm_file=tmp_path / "source.osm.xml",
        net_file=tmp_path / "network.net.xml",
        stops_file=tmp_path / "stops.xml",
        lines_file=tmp_path / "lines.xml",
    )


def _option_names(command: list[str]) -> list[str]:
    return [a for a in command if a.startswith("--")]


def test_build_command_uses_fixed_options_paths_and_settings_projection(tmp_path: Path) -> None:
    settings = ConversionSettings(projection="+proj=utm +zone=10 +datum=WGS84 +units=m +no_defs")
    paths = _paths(tmp_path)
    command = build_command(settings, paths, "nc")
    assert command[0] == "nc"
    assert _option_names(command) == [n for n, _ in settings.netconvert_options]
    assert command[command.index("--osm-files") + 1] == str(paths.osm_file)
    assert command[command.index("--output-file") + 1] == str(paths.net_file)
    assert command[command.index("--proj") + 1] == settings.projection
    assert command[command.index("--offset.disable-normalization") + 1] == "true"


def test_build_command_drops_pt_outputs_without_transit(tmp_path: Path) -> None:
    command = build_command(ConversionSettings(include_transit=False), _paths(tmp_path))
    assert "--ptstop-output" not in command
    assert "--ptline-output" not in command
    assert "--osm-files" in command


def test_run_netconvert_failure_logs_last_20_stderr_lines_only_in_log() -> None:
    stderr = "\n".join(f"line {i}" for i in range(30))

    def fake_runner(*_a: object, **_k: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess([], 1, stdout="", stderr=stderr)

    stream = io.StringIO()
    with pytest.raises(PrepFailure) as raised:
        run_netconvert(["nc"], correlation_id="corr-1", runner=fake_runner, stream=stream)
    assert raised.value.code == "NETCONVERT_FAILED"
    assert "line" not in str(raised.value)
    entry = json.loads(stream.getvalue())
    assert entry["errorCode"] == "NETCONVERT_FAILED"
    assert entry["correlationId"] == "corr-1"
    assert "line 29" in entry["message"]
    assert "line 10" in entry["message"]
    assert "line 9\n" not in entry["message"] + "\n"


def test_assert_net_offset_rejects_nonzero_missing_and_malformed(tmp_path: Path) -> None:
    net = tmp_path / "n.net.xml"
    for body in (
        '<net><location netOffset="12.00,3.00"/></net>',
        "<net></net>",
        "<net><location",
    ):
        net.write_text(body, encoding="utf-8")
        with pytest.raises(PrepFailure) as raised:
            assert_net_offset(net)
        assert raised.value.code == "MANIFEST_INVALID"
    with pytest.raises(PrepFailure):
        assert_net_offset(tmp_path / "absent.net.xml")
    net.write_text('<net><location netOffset="0.00,0.00"/></net>', encoding="utf-8")
    assert_net_offset(net)


@requires_netconvert
def test_netconvert_version_matches_pinned_eclipse_sumo() -> None:
    assert BINARY is not None
    assert netconvert_version(BINARY) == PINNED_SUMO_VERSION


@requires_netconvert
def test_fixed_option_names_exist_in_real_netconvert(tmp_path: Path) -> None:
    """Every option name in settings.py must be a real option of the pinned binary."""
    assert BINARY is not None
    template = tmp_path / "template.xml"
    subprocess.run([BINARY, "--save-template", str(template)], check=True, capture_output=True)
    known: set[str] = set()
    for element in ET.parse(template).iter():
        known.add(element.tag)
        known.update((element.get("synonymes") or "").split())
    missing = [
        name
        for name, _ in ConversionSettings().netconvert_options
        if name.removeprefix("--") not in known
    ]
    assert missing == []


@requires_netconvert
def test_real_netconvert_builds_zero_offset_network_with_original_names(tmp_path: Path) -> None:
    assert BINARY is not None
    paths = _paths(tmp_path)
    paths.osm_file.write_text(TINY_OSM, encoding="utf-8")
    command = build_command(ConversionSettings(), paths, BINARY)
    run_netconvert(command, correlation_id="corr-real", stream=io.StringIO(), timeout_seconds=60)
    assert paths.net_file.is_file()
    assert_net_offset(paths.net_file)

    root = ET.parse(paths.net_file).getroot()
    location = root.find("location")
    assert location is not None
    assert location.get("projParameter") == ConversionSettings().projection
    edges = [e for e in root.findall("edge") if e.get("function") != "internal"]
    assert len(edges) == 8  # 4 ways, one edge per direction
    orig_ids = {p.get("value") for e in edges for p in e.iter("param") if p.get("key") == "origId"}
    assert {o.lstrip("-") for o in orig_ids if o} == {"10", "11", "12", "13"}


@requires_netconvert
def test_real_netconvert_failure_on_malformed_osm_is_netconvert_failed(tmp_path: Path) -> None:
    assert BINARY is not None
    paths = _paths(tmp_path)
    paths.osm_file.write_text("<osm><node id=", encoding="utf-8")
    stream = io.StringIO()
    with pytest.raises(PrepFailure) as raised:
        run_netconvert(
            build_command(ConversionSettings(), paths, BINARY),
            correlation_id="corr-bad",
            stream=stream,
            timeout_seconds=60,
        )
    assert raised.value.code == "NETCONVERT_FAILED"
    assert json.loads(stream.getvalue())["errorCode"] == "NETCONVERT_FAILED"
