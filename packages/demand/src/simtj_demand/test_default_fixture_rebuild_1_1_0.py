"""Fixture rebuild of ``default-demand-1.1.0`` (3d-sumo-scene tasks 5.3, Requirement 14.3, 14.5).

Rebuilds the artifacts of ``fixtures/zona-rio/demand-1.1.0`` with the real ``od2trips`` and
``duarouter`` from the pinned ``eclipse-sumo`` wheel and compares every checksum. It also pins that
the ``default-demand-1.0.0`` fixture still carries its committed checksums. Nothing is faked.
Checksums hold only between builds on the same architecture and SUMO version.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest

from simtj_demand.limits import local_limits
from simtj_demand.outcome import decide_outcome
from simtj_demand.testing.default_fixture_1_1_0 import (
    ARTIFACT_FILES,
    FIXTURE_DIR,
    FIXTURE_ROOT,
    artifact_checksums,
    build_1_1_0_artifacts,
)

V100_DIR = FIXTURE_ROOT / "demand" / "default"

# The committed 1.0.0 checksums, copied here so editing the fixture alone cannot hide a change.
V100_CHECKSUMS = {
    "manifest.json": "sha256:d435bf884dc580cbce27d1c6be53ac662b03d307a806e5307dd159590d897ac5",
    "od-inputs.json": "sha256:76b5f36fae6a54090a78295298c1a23e158cfa9d988ddffd8c0880485e31e970",
    "routes.rou.xml": "sha256:c4c8fd13dcd60dfb001158462e148948833e96e0617c4a6ef0c00100d0326510",
    "trips.trips.xml": "sha256:fff1bfd14e53981857bc9a3e07e9e13e74fda485245569efa15db73ee4368b92",
    "vtypes.add.xml": "sha256:5d8a2bc3f9de2d6b7187b26f7b3bcef962a17e9d87fab802febf3801aa3422be",
}


def _sums(directory: Path) -> dict[str, str]:
    lines = (directory / "SHA256SUMS").read_text(encoding="utf-8").splitlines()
    return {line.split("  ")[1]: line.split("  ")[0] for line in lines}


def _sha(path: Path) -> str:
    return "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()


def test_the_1_0_0_fixture_keeps_its_committed_checksums() -> None:
    """Requirement 14.3: existing demand stays ``default-demand-1.0.0`` and immutable."""
    assert _sums(V100_DIR) == V100_CHECKSUMS
    for name in ("manifest.json", "od-inputs.json", "vtypes.add.xml"):
        assert _sha(V100_DIR / name) == V100_CHECKSUMS[name], name
    manifest = json.loads((V100_DIR / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["assumptionsVersion"] == "default-demand-1.0.0"
    assert "motorcycle" not in (V100_DIR / "od-inputs.json").read_text(encoding="utf-8")


def test_1_1_0_inputs_equal_the_zones_default_inputs_except_the_version() -> None:
    new = (FIXTURE_DIR / "default-demand-inputs.json").read_text(encoding="utf-8")
    old = (FIXTURE_ROOT / "zones-default" / "default-demand-inputs.json").read_text(
        encoding="utf-8"
    )
    for version in ("default-demand-1.0.0", "default-demand-1.1.0"):
        old = old.replace(version, "default-demand-X")
        new = new.replace(version, "default-demand-X")
    assert new == old
    assert json.loads((FIXTURE_DIR / "default-demand-inputs.json").read_text())[
        "assumptionsVersion"
    ] == ("default-demand-1.1.0")


def test_1_1_0_fixture_has_motorcycle_cells_with_the_contract_vtype_and_no_other_extra_class() -> (
    None
):
    od = json.loads((FIXTURE_DIR / "od-inputs.json").read_text(encoding="utf-8"))
    assert {cell["vehicleClass"] for cell in od["odMatrix"]} == {"passenger", "motorcycle", "truck"}
    vtypes = (FIXTURE_DIR / "vtypes.add.xml").read_text(encoding="utf-8")
    assert 'id="motorcycle" vClass="motorcycle" length="2.2" maxSpeed="55.56"' in vtypes
    assert 'accel="6.0" decel="10.0"' in vtypes
    for absent in ("bus", "taxi", "delivery", "trailer", "coach", "bicycle"):
        assert f'id="{absent}"' not in vtypes


@pytest.mark.sumo
def test_1_1_0_artifacts_rebuild_with_identical_checksums(tmp_path: Path) -> None:
    outputs = build_1_1_0_artifacts(tmp_path)
    actual = artifact_checksums(outputs)
    expected = _sums(FIXTURE_DIR)
    assert set(expected) == {*ARTIFACT_FILES, "manifest.json"}
    assert _sha(FIXTURE_DIR / "manifest.json") == expected["manifest.json"]
    manifest = json.loads((FIXTURE_DIR / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["assumptionsVersion"] == "default-demand-1.1.0"
    assert manifest["demandRevisionId"] == "demand-fixture-zona-rio-default-v1-1-0"
    assert {a["role"]: a["checksum"] for a in manifest["artifacts"]} == {
        "odInputs": expected["od-inputs.json"],
        "vtypes": expected["vtypes.add.xml"],
        "trips": expected["trips.trips.xml"],
        "routes": expected["routes.rou.xml"],
    }
    mismatches = [
        f"MISMATCH {name}: expected {expected[name]} actual {actual[name]}"
        for name in ARTIFACT_FILES
        if actual[name] != expected[name]
    ]
    assert not mismatches, "\n".join(mismatches)
    for name in ("od-inputs.json", "vtypes.add.xml"):
        assert (FIXTURE_DIR / name).read_bytes() == getattr(outputs, ARTIFACT_FILES[name]), name
    # 14.9: the gate that fails a build over the limit passes this real 1.1.0 build.
    moto = outputs.report.by_vehicle_class["motorcycle"]
    assert moto.requested_trips > 0
    assert decide_outcome(outputs.report, local_limits()) is None
