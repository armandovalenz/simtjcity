"""``build-fixture`` tests. The input is a tiny hand-written SYNTHETIC OSM crossing (reused from
``test_task``), NOT a Zona Rio extract; the network is built by the REAL netconvert. No AWS."""

from __future__ import annotations

import gzip
import json
from pathlib import Path

import pytest

from simtj_geoprep import cli
from simtj_geoprep.artifacts import sha256_checksum
from simtj_geoprep.boundary import canonical_box_polygon
from simtj_geoprep.netconvert import resolve_netconvert
from simtj_geoprep.settings import ConversionSettings
from simtj_geoprep.test_task import OSM, STUDY, write_fixture

pytestmark = pytest.mark.skipif(resolve_netconvert() is None, reason="netconvert binary not found")

EXPECTED = {
    "manifest.json",
    "conversion-settings.json",
    "network-id-index.json",
    "feature-index.json",
    "network-geometry.json",
    "id-mapping.json",
    "roads.geojson",
    "sidewalks.geojson",
    "network.net.xml.gz",
}


def make_fixture(tmp: Path, osm: str = OSM) -> Path:
    fixture = write_fixture(tmp / "fixture", osm)
    (fixture / "boundary.geojson").write_text(
        json.dumps(canonical_box_polygon(STUDY)), encoding="utf-8"
    )
    return fixture


def test_build_fixture_writes_the_reference_set_with_fixed_ids(tmp_path: Path) -> None:
    fixture, out = make_fixture(tmp_path), tmp_path / "out"
    assert cli.main(["build-fixture", str(out), "--fixture-dir", str(fixture)]) == 0
    assert {p.name for p in out.iterdir()} == EXPECTED
    manifest = json.loads((out / "manifest.json").read_text())
    assert manifest["projectId"] == "prj-fixture-zona-rio"
    assert manifest["areaId"] == "area-fixture-zona-rio"
    assert manifest["networkRevisionId"] == "net-fixture-zona-rio-v1"
    assert manifest["createdAt"] == "2025-01-01T00:00:00.000Z"  # pinned, reproducible
    by_name = {Path(a["s3Key"]).name: a for a in manifest["artifacts"]}
    net = gzip.decompress((out / "network.net.xml.gz").read_bytes())
    assert sha256_checksum(net) == by_name["network.net.xml"]["checksum"]
    for name in EXPECTED - {"manifest.json", "network.net.xml.gz"}:
        assert sha256_checksum((out / name).read_bytes()) == by_name[name]["checksum"]


def test_two_builds_are_byte_identical(tmp_path: Path) -> None:
    # Regression: netconvert writes a generation timestamp and the temp work paths into net.xml.
    # They are normalized, so every output, network.net.xml and manifest included, is identical.
    fixture = make_fixture(tmp_path)
    for name in ("a", "b"):
        assert cli.main(["build-fixture", str(tmp_path / name), "--fixture-dir", str(fixture)]) == 0
    for name in EXPECTED:
        assert (tmp_path / "a" / name).read_bytes() == (tmp_path / "b" / name).read_bytes(), name
    net = gzip.decompress((tmp_path / "a" / "network.net.xml.gz").read_bytes()).decode()
    assert "generated on" not in net
    assert "simtj-fixture-" not in net


def test_fixture_settings_are_the_approved_1_1_0_tolerance(tmp_path: Path) -> None:
    fixture, out = make_fixture(tmp_path), tmp_path / "out"
    assert cli.main(["build-fixture", str(out), "--fixture-dir", str(fixture)]) == 0
    doc = json.loads((out / "conversion-settings.json").read_text())
    assert doc["settingsVersion"] == "1.1.0"
    assert doc["maxUnreachableEdgeShare"] == 0.02
    assert ConversionSettings().max_unreachable_edge_share == 0.0  # default gate unchanged


def test_missing_boundary_is_a_usage_error(tmp_path: Path) -> None:
    fixture = write_fixture(tmp_path / "fixture")
    assert cli.main(["build-fixture", str(tmp_path / "o"), "--fixture-dir", str(fixture)]) == 2
    assert not (tmp_path / "o").exists()


def test_checksum_mismatch_writes_nothing(tmp_path: Path) -> None:
    fixture = make_fixture(tmp_path)
    (fixture / "ATTRIBUTION.md").write_text("tampered\nExtract date: 2025-01-01\n")
    assert cli.main(["build-fixture", str(tmp_path / "o"), "--fixture-dir", str(fixture)]) == 2
    assert not (tmp_path / "o").exists()
