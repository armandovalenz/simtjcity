"""Transit overlay (D-14): verification, and the local build with and without an overlay."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest

from simtj_demand import cli, orchestrator
from simtj_demand.test_cli import (
    CORRELATION_ID,
    CREATED_AT,
    DEMAND_ID,
    FIVE_FILES,
    export_world,
    last_json,
    run,
)
from simtj_demand.testing.world import NETWORK_REVISION_ID, fake_build_artifacts, make_world
from simtj_demand.transit_overlay import (
    OVERLAY_FILES,
    TransitOverlayError,
    check_overlay_matches,
    load_transit_overlay,
)


@pytest.fixture(autouse=True)
def fake_pipeline(monkeypatch: pytest.MonkeyPatch) -> None:
    """FAKE: no od2trips or duarouter runs; the version probe is replaced as well."""
    monkeypatch.setattr(orchestrator, "build_artifacts", fake_build_artifacts)
    monkeypatch.setattr(cli, "sumo_version", lambda env: "1.28.0")


ADD = (
    '<?xml version="1.0"?>\n<!-- SYNTHETIC test -->\n<additional>\n'
    '  <vType id="simtj_bus" vClass="bus" length="12.00"/>\n</additional>\n'
)
ROU = (
    '<?xml version="1.0"?>\n<routes>\n  <route id="transit_r1_p1" edges="a b"/>\n'
    '  <flow id="transit_r1_p1" type="simtj_bus" route="transit_r1_p1" line="r1" begin="0" '
    'end="900" period="600"/>\n</routes>\n'
)


def sha(text: str) -> str:
    return "sha256:" + hashlib.sha256(text.encode()).hexdigest()


def make_overlay(
    directory: Path,
    *,
    revision: str = NETWORK_REVISION_ID,
    label: str = "SYNTHETIC",
    add: str = ADD,
    rou: str = ROU,
) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    manifest = {
        "kind": "TRANSIT_APPLICATION",
        "catalogVersion": "transit-catalog-000000000000",
        "networkRevisionId": revision,
        "headway": {"label": label},
        "files": [
            {"name": "transit.add.xml", "checksum": sha(ADD)},
            {"name": "transit.rou.xml", "checksum": sha(ROU)},
        ],
    }
    (directory / "transit.add.xml").write_text(add)
    (directory / "transit.rou.xml").write_text(rou)
    (directory / "transit-manifest.json").write_text(json.dumps(manifest))
    return directory


def test_valid_overlay_loads(tmp_path: Path) -> None:
    overlay = load_transit_overlay(make_overlay(tmp_path / "t"))
    assert overlay.network_revision_id == NETWORK_REVISION_ID
    assert sorted(overlay.files()) == sorted(OVERLAY_FILES)


def test_altered_file_is_rejected(tmp_path: Path) -> None:
    directory = make_overlay(tmp_path / "t", rou=ROU.replace("600", "60"))
    with pytest.raises(TransitOverlayError, match="checksum"):
        load_transit_overlay(directory)


def test_headway_must_be_labeled_synthetic(tmp_path: Path) -> None:
    with pytest.raises(TransitOverlayError, match="SYNTHETIC"):
        load_transit_overlay(make_overlay(tmp_path / "t", label="OBSERVED"))


def test_demand_class_vtype_id_is_rejected(tmp_path: Path) -> None:
    clash = ADD.replace("simtj_bus", "passenger")
    directory = make_overlay(tmp_path / "t")
    (directory / "transit.add.xml").write_text(clash)
    manifest = json.loads((directory / "transit-manifest.json").read_text())
    manifest["files"][0]["checksum"] = sha(clash)
    (directory / "transit-manifest.json").write_text(json.dumps(manifest))
    with pytest.raises(TransitOverlayError, match="demand vehicle class"):
        load_transit_overlay(directory)


def test_missing_files_are_rejected(tmp_path: Path) -> None:
    with pytest.raises(TransitOverlayError):
        load_transit_overlay(tmp_path / "absent")


def test_other_network_revision_is_rejected(tmp_path: Path) -> None:
    overlay = load_transit_overlay(make_overlay(tmp_path / "t", revision="net-other"))
    with pytest.raises(TransitOverlayError, match="another network revision"):
        check_overlay_matches(overlay, NETWORK_REVISION_ID)


def _build(tmp_path: Path, *extra: str) -> tuple[int, str, str, Path]:
    dirs = export_world(make_world(tmp_path / "w"), tmp_path / "in")
    out = tmp_path / "out"
    code, stdout, stderr = run(
        "build-local",
        "--request", str(dirs["request"]),
        "--network", str(dirs["network"]),
        "--zone-set", str(dirs["zones"]),
        "--out", str(out),
        "--demand-revision-id", DEMAND_ID,
        "--created-at", CREATED_AT,
        "--correlation-id", CORRELATION_ID,
        *extra,
    )  # fmt: skip
    return code, stdout, stderr, out


def test_build_local_without_overlay_is_unchanged(tmp_path: Path) -> None:
    code, out, err, out_dir = _build(tmp_path)
    assert code == 0, err
    assert sorted(p.name for p in out_dir.iterdir()) == FIVE_FILES
    assert "transit" not in last_json(out)


def test_build_local_with_overlay_copies_it_and_leaves_demand_untouched(tmp_path: Path) -> None:
    code0, _, _, plain = _build(tmp_path / "a")
    overlay = make_overlay(tmp_path / "overlay")
    code, out, err, out_dir = _build(tmp_path / "b", "--transit-dir", str(overlay))
    assert code0 == 0 and code == 0, err
    assert sorted(p.name for p in out_dir.iterdir()) == sorted([*FIVE_FILES, *OVERLAY_FILES])
    for name in FIVE_FILES:  # the demand revision itself is byte-identical
        assert (out_dir / name).read_bytes() == (plain / name).read_bytes()
    assert last_json(out)["transit"]["syntheticHeadway"] is True
    routes = (out_dir / "routes.rou.xml").read_text()
    assert "simtj_bus" not in routes and "transit_" not in routes  # no buses in demand files


def test_build_local_rejects_an_overlay_for_another_network_revision(tmp_path: Path) -> None:
    overlay = make_overlay(tmp_path / "overlay", revision="net-other")
    code, _, err, out_dir = _build(tmp_path, "--transit-dir", str(overlay))
    assert code != 0
    assert "NETWORK_NOT_READY" in err
    assert not (out_dir / "transit.rou.xml").exists()
