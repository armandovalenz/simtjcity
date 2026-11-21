"""Default demand fixture rebuild test (task 17.7, requirements 16.9, 16.11, 16.15).

Rebuilds ``fixtures/zona-rio/demand/default`` with the real ``od2trips`` and ``duarouter`` from
the pinned ``eclipse-sumo`` wheel against the committed reference network and the
``zones-default`` zone set (consumed read-only, owned by ``packages/geospatial``). Any checksum
difference fails and prints expected and actual values. Nothing is faked.

``trips.trips.xml`` (1.7 MB) and ``routes.rou.xml`` (4.8 MB) are not committed: they exceed the
small-fixture rule. Their checksums are in ``SHA256SUMS`` and in the manifest ``artifacts``.
Checksums hold only between builds on the same architecture and SUMO version.
"""

from __future__ import annotations

import io
from pathlib import Path

import pytest

from simtj_demand.cli import IO, main

pytestmark = pytest.mark.sumo

ROOT = Path(__file__).resolve().parents[4]
DEFAULT_DIR = ROOT / "fixtures" / "zona-rio" / "demand" / "default"
ZONES_DEFAULT = ROOT / "fixtures" / "zona-rio" / "zones-default"
REFERENCE = ROOT / "fixtures" / "zona-rio" / "reference"
COMMITTED = ("manifest.json", "od-inputs.json", "vtypes.add.xml")


def _sums() -> dict[str, str]:
    lines = (DEFAULT_DIR / "SHA256SUMS").read_text(encoding="utf-8").splitlines()
    return {line.split("  ")[1]: line.split("  ")[0] for line in lines}


def test_inputs_object_equals_the_zones_default_fixture() -> None:
    """The gateway list is consumed read-only from the zones-default fixture (R30.20).

    The fixture here is a ``default-demand-1.0.0`` build and never changes. ``zones-default`` is
    regenerated with the current Contract constant, so only ``assumptionsVersion`` may differ.
    """

    def gateways_only(raw: bytes) -> bytes:
        return raw.replace(b"default-demand-1.0.0", b"V").replace(b"default-demand-1.1.0", b"V")

    assert gateways_only((DEFAULT_DIR / "default-demand-inputs.json").read_bytes()) == (
        gateways_only((ZONES_DEFAULT / "default-demand-inputs.json").read_bytes())
    )


def test_default_fixture_rebuilds_with_identical_checksums(tmp_path: Path) -> None:
    out = tmp_path / "out"
    stdout, stderr = io.StringIO(), io.StringIO()
    code = main(
        [
            "build-default",
            "--inputs",
            str(DEFAULT_DIR / "default-demand-inputs.json"),
            "--network",
            str(REFERENCE),
            "--zone-set",
            str(ZONES_DEFAULT),
            "--out",
            str(out),
            "--demand-revision-id",
            "demand-fixture-zona-rio-default-v1",
            "--created-at",
            "2026-11-08T00:00:00.000Z",
            "--correlation-id",
            "00000000-0000-4000-8000-000000000000",
        ],
        IO(stdout, stderr),
    )
    assert code == 0, stderr.getvalue()
    mismatches = []
    for name, expected in _sums().items():
        data = (out / name).read_bytes()
        import hashlib

        actual = "sha256:" + hashlib.sha256(data).hexdigest()
        if actual != expected:
            mismatches.append(f"MISMATCH {name}: expected {expected} actual {actual}")
    assert not mismatches, "\n".join(mismatches)
    for name in COMMITTED:
        assert (out / name).read_bytes() == (DEFAULT_DIR / name).read_bytes(), name


def test_default_manifest_carries_the_synthetic_label_and_profile() -> None:
    import json

    manifest = json.loads((DEFAULT_DIR / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["origin"] == "DEFAULT"
    assert manifest["synthetic"] is True
    assert manifest["dataLabel"] == "SYNTHETIC_DEMAND"
    assert manifest["assumptionsVersion"] == "default-demand-1.0.0"
    profile = manifest["assumptions"]["defaultProfile"]
    assert profile["gatewayEdgeCount"] > 0
    assert (
        len(profile["gatewayCapacities"]) + profile["excludedGatewayEdges"]
        == profile["gatewayEdgeCount"]
    )
    assert not (DEFAULT_DIR / "routes.rou.xml").exists()  # bulk file: checksum only
