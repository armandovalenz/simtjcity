"""Content tests for the committed Zona_Rio_Demand_Fixture (task 14.2, requirements 8.1 to 8.4).

These tests read the committed files only; no SUMO tool runs. The demand is synthetic.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from simtj_contracts import DemandOdInputs, DemandRevisionManifest, parse_contract
from simtj_contracts.validation import load_json

from simtj_demand.cli import CHECKSUMS_FILE, DEFAULT_FIXTURE_DIR, DEMAND_FILES, REPO_ROOT
from simtj_demand.manifest import sha256_checksum

FIXTURE = DEFAULT_FIXTURE_DIR
ZONES_GEOJSON = REPO_ROOT / "fixtures" / "zona-rio" / "zones" / "zones.geojson"
GEO_SHA256SUMS = REPO_ROOT / "fixtures" / "zona-rio" / "SHA256SUMS"
MAX_FIXTURE_BYTES = 1_000_000  # 8.4: the fixture stays below 1 MB

DEMAND_REVISION_ID = "demand-fixture-zona-rio-v1"
NETWORK_REVISION_ID = "net-fixture-zona-rio-v1"
ZONE_SET_REVISION_ID = "zones-fixture-zona-rio-v1"
PROJECT_ID = "prj-fixture-zona-rio"


def _zones() -> dict[str, dict[str, Any]]:
    features = json.loads(ZONES_GEOJSON.read_text(encoding="utf-8"))["features"]
    return {f["properties"]["zoneId"]: f["properties"] for f in features}


def _od_inputs() -> DemandOdInputs:
    result = parse_contract("DemandOdInputs", load_json((FIXTURE / "od-inputs.json").read_bytes()))
    assert result.ok, result.issues
    assert isinstance(result.value, DemandOdInputs)
    return result.value


def _manifest() -> DemandRevisionManifest:
    raw = load_json((FIXTURE / "manifest.json").read_bytes())
    result = parse_contract("DemandRevisionManifest", raw)
    assert result.ok, result.issues
    assert isinstance(result.value, DemandRevisionManifest)
    return result.value


def test_all_six_files_exist() -> None:
    """8.1: the five demand files and CHECKSUMS are committed (plus the README)."""
    for name in (*DEMAND_FILES, CHECKSUMS_FILE, "README.md"):
        assert (FIXTURE / name).is_file(), name


def test_manifest_validates_and_names_the_fixture_network_and_zone_set() -> None:
    """8.2: the manifest is a valid DemandRevisionManifest over the fixture inputs."""
    manifest = _manifest()
    assert manifest.demand_revision_id == DEMAND_REVISION_ID
    assert manifest.network_revision_id == NETWORK_REVISION_ID
    assert manifest.zone_set_revision_id == ZONE_SET_REVISION_ID
    assert manifest.seed == 42
    assert manifest.synthetic is True
    assert manifest.data_label == "SYNTHETIC_DEMAND"
    prefix = f"projects/{PROJECT_ID}/demand/{DEMAND_REVISION_ID}/"
    assert all(a.s3_key.startswith(prefix) for a in manifest.artifacts)


def test_manifest_artifact_checksums_match_the_committed_files() -> None:
    """8.2: every artifact entry describes the committed bytes."""
    for artifact in _manifest().artifacts:
        body = (FIXTURE / artifact.s3_key.rsplit("/", 1)[-1]).read_bytes()
        assert artifact.checksum == sha256_checksum(body), artifact.role
        assert artifact.bytes == len(body), artifact.role


def test_checksums_file_lists_all_five_files_sorted_and_matches_them() -> None:
    """SD-13: ``sha256:<hex>  <file>`` per line, all five files, sorted by file name."""
    lines = (FIXTURE / CHECKSUMS_FILE).read_text(encoding="utf-8").splitlines()
    names = [line.split("  ", 1)[1] for line in lines]
    assert names == sorted(DEMAND_FILES)
    for line in lines:
        checksum, name = line.split("  ", 1)
        assert checksum == sha256_checksum((FIXTURE / name).read_bytes()), name


def test_od_inputs_cover_the_required_cells() -> None:
    """8.3: an Internal_Zone origin, a Surrounding_Zone with Gateway_Edges, Through_Traffic,
    and both ``passenger`` and ``truck`` cells."""
    zones = _zones()
    od = _od_inputs()
    kind = {zone_id: props["kind"] for zone_id, props in zones.items()}
    cells = [c for c in od.od_matrix if c.vehicles_per_hour > 0]

    assert any(kind[c.origin_zone_id] == "INTERNAL" for c in cells)
    assert any(
        kind[c.origin_zone_id] == "SURROUNDING" and kind[c.destination_zone_id] == "SURROUNDING"
        for c in cells
    ), "no Through_Traffic cell"
    assert {"passenger", "truck"} <= {c.vehicle_class for c in cells}

    surrounding_with_inputs = {t.zone_id for t in od.traffic_inputs}
    assert surrounding_with_inputs, "no Traffic_Inputs"
    for item in od.traffic_inputs:
        props = zones[item.zone_id]
        assert props["kind"] == "SURROUNDING"
        assert props["gatewayEdgeIds"], item.zone_id
        assert item.edge_id in props["gatewayEdgeIds"], item.edge_id


def test_od_inputs_hold_the_design_cells() -> None:
    """8.3: the OD content of design "Zona_Rio_Demand_Fixture"."""
    kind = {zone_id: props["kind"] for zone_id, props in _zones().items()}
    keys = {
        (c.origin_zone_id, c.destination_zone_id, c.vehicle_class)
        for c in _od_inputs().od_matrix
        if c.vehicles_per_hour > 0
    }
    assert any(
        kind[o] == "INTERNAL" and kind[d] == "INTERNAL" and v == "passenger" for o, d, v in keys
    )
    assert any(
        o == "zone-centro" and kind[d] == "INTERNAL" and v == "passenger" for o, d, v in keys
    )
    assert any(kind[o] == "INTERNAL" and d == "zone-otay" and v == "truck" for o, d, v in keys)
    for vehicle_class in ("passenger", "truck"):
        assert ("zone-otay", "zone-san-ysidro-el-chaparral", vehicle_class) in keys


def test_fixture_is_routed_and_about_300_trips() -> None:
    """8.4: about 300 trips; the committed build routed every one of them."""
    manifest = _manifest()
    assert 250 <= manifest.trip_count <= 350
    assert manifest.routability.unroutable_trips == 0
    assert manifest.trip_count == manifest.routability.routed_trips


def test_total_size_is_below_one_megabyte() -> None:
    """8.4: the whole fixture directory stays below 1 MB."""
    total = sum(p.stat().st_size for p in Path(FIXTURE).iterdir() if p.is_file())
    assert total < MAX_FIXTURE_BYTES, total


def test_readme_carries_the_synthetic_label() -> None:
    """8.1: the README states the synthetic label and the fixed IDs."""
    text = (FIXTURE / "README.md").read_text(encoding="utf-8")
    assert "SYNTHETIC_DEMAND: generated, not observed" in text
    for value in (DEMAND_REVISION_ID, NETWORK_REVISION_ID, ZONE_SET_REVISION_ID, PROJECT_ID):
        assert value in text
    assert "rebuild-fixture" in text


def test_geospatial_sha256sums_lists_no_demand_path() -> None:
    """X-06: ``fixtures/zona-rio/SHA256SUMS`` excludes ``demand/`` as it excludes ``zones/``."""
    lines = GEO_SHA256SUMS.read_text(encoding="utf-8").splitlines()
    listed = [line.split("  ", 1)[-1] for line in lines if line.strip()]
    offending = [name for name in listed if name.startswith("demand/")]
    assert not offending, f"X-06 open: SHA256SUMS lists demand/ paths {offending}"
