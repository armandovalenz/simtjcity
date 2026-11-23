"""Applying a catalog to the synthetic network revision and the CLI (Goal 2, boundary test)."""

from __future__ import annotations

import gzip
import json
from pathlib import Path
from xml.etree import ElementTree

import pytest

from simtj_geoprep.errors import PrepFailure
from simtj_geoprep.transit_catalog import run as cli
from simtj_geoprep.transit_catalog.catalog import Catalog, load_catalog, write_catalog
from simtj_geoprep.transit_catalog.emit import (
    ApplyParams,
    apply_catalog,
    stagger_seconds,
    write_application,
)
from simtj_geoprep.transit_catalog.fakes import NETWORK_REVISION_ID, build_grid, route_over
from simtj_geoprep.transit_catalog.mapping import MappingParams
from simtj_geoprep.transit_catalog.test_catalog import docs_for, feature


@pytest.fixture
def setup(tmp_path: Path):
    grid = build_grid()
    net_path, map_path, manifest = grid.write(tmp_path)
    routes = (
        route_over("bus-a", [0, 1, 2, 3], "bus"),
        route_over("taxi-b", [4, 5, 6], "share_taxi", tier="review"),
        route_over("tiny", [8, 9], "bus"),  # 200 m, dropped at the default 300 m minimum
    )
    catalog = Catalog("transit-catalog-test", tmp_path, {"contentSha256": "sha256:x"}, routes)
    return grid, net_path, map_path, manifest, catalog


LEGACY = ApplyParams(stops=None)  # the stop-less flows mode (CLI --no-stops)


def test_apply_emits_flows_with_lines_synthetic_headway_and_no_stops(setup, tmp_path: Path) -> None:
    grid, net_path, map_path, manifest, catalog = setup
    out = apply_catalog(catalog, net_path, map_path, manifest, LEGACY)
    add = ElementTree.fromstring(out.add_xml)
    rou = ElementTree.fromstring(out.rou_xml)
    vtypes = {v.attrib["id"]: v.attrib for v in add.iter("vType")}
    assert vtypes["simtj_bus"]["vClass"] == "bus" and vtypes["simtj_bus"]["length"] == "12.00"
    assert vtypes["simtj_share_taxi"]["vClass"] == "taxi"
    flows = {f.attrib["line"]: f.attrib for f in rou.iter("flow")}
    assert set(flows) == {"bus-a", "taxi-b"}  # "tiny" was dropped
    assert flows["bus-a"]["period"] == "900" and flows["taxi-b"]["period"] == "600"
    assert int(flows["bus-a"]["begin"]) == stagger_seconds("transit_bus-a_p1", 900)
    assert not list(rou.iter("stop")) and "SYNTHETIC" in out.rou_xml.decode()
    manifest_out = json.loads(out.manifest_bytes)
    assert (
        manifest_out["headway"]["label"] == "SYNTHETIC"
        and manifest_out["stops"]["emitted"] is False
    )
    assert manifest_out["networkRevisionId"] == NETWORK_REVISION_ID
    tiny = next(r for r in manifest_out["routes"] if r["catalogRouteId"] == "tiny")
    assert tiny["pieces"][0]["dropReason"] == "TOO_SHORT" and tiny["keptLengthM"] == 0
    totals = manifest_out["totals"]
    assert totals["droppedPieces"] == 1 and totals["flows"] == 2
    assert {f["name"] for f in manifest_out["files"]} == {"transit.add.xml", "transit.rou.xml"}
    # every emitted route is contiguous according to sumolib
    net = grid.read_net(tmp_path / "sumo")
    for route in rou.iter("route"):
        edges = route.attrib["edges"].split()
        for a, b in zip(edges, edges[1:], strict=False):
            assert net.getEdge(b) in net.getEdge(a).getOutgoing()


def test_apply_is_deterministic_and_parameters_change_the_output(setup) -> None:
    _, net_path, map_path, manifest, catalog = setup
    a = apply_catalog(catalog, net_path, map_path, manifest, LEGACY)
    b = apply_catalog(catalog, net_path, map_path, manifest, LEGACY)
    assert a.manifest_bytes == b.manifest_bytes and a.rou_xml == b.rou_xml
    c = apply_catalog(
        catalog,
        net_path,
        map_path,
        manifest,
        ApplyParams(
            MappingParams(min_piece_m=100.0), {"bus": 30, "share_taxi": 5}, 1800, stops=None
        ),
    )
    assert c.manifest_bytes != a.manifest_bytes and c.flow_count == 3


def test_wrong_network_checksum_is_rejected(setup) -> None:
    _, net_path, map_path, manifest, catalog = setup
    net_path.write_bytes(net_path.read_bytes() + b" ")
    with pytest.raises(PrepFailure) as caught:
        apply_catalog(catalog, net_path, map_path, manifest)
    assert caught.value.code == "TRANSIT_NETWORK_MISMATCH"


def test_wrong_revision_in_id_mapping_is_rejected(setup) -> None:
    _, net_path, map_path, manifest, catalog = setup
    manifest = {**manifest, "networkRevisionId": "net-other"}
    with pytest.raises(PrepFailure) as caught:
        apply_catalog(catalog, net_path, map_path, manifest)
    assert caught.value.code == "TRANSIT_NETWORK_MISMATCH"


@pytest.mark.parametrize(
    "bad",
    [
        ApplyParams(headway_minutes={"bus": 0, "share_taxi": 5}),
        ApplyParams(headway_minutes={"bus": 5}),
        ApplyParams(end_seconds=0),
        ApplyParams(mapping=MappingParams(min_piece_m=-1)),
    ],
)
def test_invalid_parameters_are_rejected(bad: ApplyParams) -> None:
    with pytest.raises(ValueError):
        bad.validate()


def test_application_directory_is_written_once(setup, tmp_path: Path) -> None:
    _, net_path, map_path, manifest, catalog = setup
    out = apply_catalog(catalog, net_path, map_path, manifest)
    root = tmp_path / "applied"
    first = write_application(out, root, NETWORK_REVISION_ID, catalog.version)
    assert write_application(out, root, NETWORK_REVISION_ID, catalog.version) == first
    (first / "transit.rou.xml").write_bytes(b"changed")
    with pytest.raises(PrepFailure) as caught:
        write_application(out, root, NETWORK_REVISION_ID, catalog.version)
    assert caught.value.code == "TRANSIT_APPLICATION_CONFLICT"
    assert (first / "transit.rou.xml").read_bytes() == b"changed"


def test_cli_builds_then_applies_end_to_end(setup, tmp_path: Path, capsys) -> None:
    grid, net_path, map_path, manifest, _ = setup
    network_dir = tmp_path / "net"
    network_dir.mkdir()
    (network_dir / "network.net.xml.gz").write_bytes(gzip.compress(net_path.read_bytes()))
    (network_dir / "id-mapping.json").write_bytes(map_path.read_bytes())
    (network_dir / "manifest.json").write_text(json.dumps(manifest))
    docs = docs_for([feature("r1")])
    catalog_dir, _ = write_catalog(docs, tmp_path / "cat")
    code = cli.main(
        ["apply", "--catalog", str(catalog_dir), "--network-dir", str(network_dir),
         "--out-root", str(tmp_path / "applied")]
    )  # fmt: skip
    assert code == 0
    assert "wrote" in capsys.readouterr().out
    assert load_catalog(catalog_dir).version == docs.version
    # the way ids of the synthetic matched feature (10..12) are not in the grid: nothing touches
    (applied,) = (tmp_path / "applied").iterdir()
    result = json.loads((applied / "transit-manifest.json").read_bytes())
    assert result["totals"]["routesTouchingNetwork"] == 0 and result["totals"]["flows"] == 0


def test_cli_reports_a_tampered_catalog_with_its_code(tmp_path: Path, capsys) -> None:
    catalog_dir, _ = write_catalog(docs_for([feature("r1")]), tmp_path / "cat")
    (catalog_dir / "routes.json").write_bytes(b"{}")
    code = cli.main(["apply", "--catalog", str(catalog_dir), "--out-root", str(tmp_path / "o")])
    assert code == 4 and "CATALOG_CHECKSUM_MISMATCH" in capsys.readouterr().err
