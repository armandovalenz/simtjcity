"""Unit tests for ``cli.py`` (task 12.8).

No AWS and no SUMO: ``build_artifacts`` is replaced by the labeled FAKE of ``testing/world.py``,
so these tests show the CLI wiring (arguments, directories, output files, error envelopes), not a
real SUMO build. The real-tool two-process rebuild belongs to the fixture tests (task 14). Network
and zone set directories are exported from the in-memory FAKE world; volumes are synthetic.
"""

from __future__ import annotations

import io
import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from simtj_contracts import (
    network_manifest_key,
    network_net_xml_key,
    zone_set_geojson_key,
    zone_set_manifest_key,
    zone_set_taz_key,
)

from simtj_demand import cli, orchestrator
from simtj_demand.cli import COMMANDS, IO, Command, main, register
from simtj_demand.testing.world import (
    AREA_ID,
    NETWORK_REVISION_ID,
    PROJECT_ID,
    ZONE_SET_REVISION_ID,
    World,
    fake_build_artifacts,
    make_world,
)

CORRELATION_ID = "22222222-2222-4222-8222-222222222222"
CREATED_AT = "2026-11-08T00:00:00.000Z"
DEMAND_ID = "demand-clitest"
FIVE_FILES = [
    "manifest.json",
    "od-inputs.json",
    "routes.rou.xml",
    "trips.trips.xml",
    "vtypes.add.xml",
]


@pytest.fixture(autouse=True)
def fake_pipeline(monkeypatch: pytest.MonkeyPatch) -> None:
    """FAKE: no od2trips or duarouter runs; the version probe is replaced as well."""
    monkeypatch.setattr(orchestrator, "build_artifacts", fake_build_artifacts)
    monkeypatch.setattr(cli, "sumo_version", lambda env: "1.28.0")


def run(*argv: str) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    code = main(list(argv), IO(out, err))
    return code, out.getvalue(), err.getvalue()


def last_json(text: str) -> dict[str, Any]:
    return json.loads(text.strip().splitlines()[-1])


def export_world(world: World, root: Path) -> dict[str, Path]:
    """Write the world's network and zone set as directories, plus its request file."""
    objects = world.blobs.objects
    net_ids = {
        "project_id": PROJECT_ID,
        "area_id": AREA_ID,
        "network_revision_id": NETWORK_REVISION_ID,
    }
    zone_ids = {
        "project_id": PROJECT_ID,
        "area_id": AREA_ID,
        "zone_set_revision_id": ZONE_SET_REVISION_ID,
    }
    network, zones = root / "network", root / "zones"
    network.mkdir(parents=True)
    zones.mkdir(parents=True)
    (network / "manifest.json").write_bytes(objects[network_manifest_key(**net_ids)])
    (network / "network.net.xml").write_bytes(objects[network_net_xml_key(**net_ids)])
    (zones / "manifest.json").write_bytes(objects[zone_set_manifest_key(**zone_ids)])
    (zones / "zones.geojson").write_bytes(objects[zone_set_geojson_key(**zone_ids)])
    (zones / "zones.taz.xml").write_bytes(objects[zone_set_taz_key(**zone_ids)])
    request = root / "request.json"
    request.write_bytes(objects[world.job.input_key])
    return {"network": network, "zones": zones, "request": request}


@pytest.fixture
def dirs(tmp_path: Path) -> dict[str, Path]:
    return export_world(make_world(tmp_path / "w"), tmp_path / "in")


def build_local(dirs: dict[str, Path], out: Path, *extra: str) -> tuple[int, str, str]:
    return run(
        "build-local",
        "--request", str(dirs["request"]),
        "--network", str(dirs["network"]),
        "--zone-set", str(dirs["zones"]),
        "--out", str(out),
        *extra,
    )  # fmt: skip


# --- the synthetic label cannot be changed from the command line (7.3) -----


@pytest.mark.parametrize(
    "argv",
    [
        ["--synthetic"],
        ["--no-synthetic"],
        ["--observed"],
        ["--synthetic=false"],
        ["--observed=true"],
        ["build-local", "--observed"],
        ["rebuild-fixture", "--no-synthetic"],
        ["check-routes", "--synthetic"],
    ],
)
def test_synthetic_flags_are_rejected_at_slash_synthetic(argv: list[str]) -> None:
    code, out, err = run(*argv)
    assert code == 1 and out == ""
    envelope = last_json(err)
    assert envelope["code"] == "VALIDATION_ERROR"
    assert [(e["path"], e["code"]) for e in envelope["fieldErrors"]] == [
        ("/synthetic", "UNDECLARED_PROPERTY")
    ]
    assert envelope["correlationId"]


def test_unknown_option_is_a_usage_error(dirs: dict[str, Path], tmp_path: Path) -> None:
    code, _, _ = build_local(dirs, tmp_path / "out", "--bogus")
    assert code == 2
    assert not (tmp_path / "out").exists()


def test_missing_required_option_and_missing_command_are_usage_errors() -> None:
    assert run("build-local")[0] == 2
    assert run()[0] == 2
    assert run("no-such-command")[0] == 2


@pytest.mark.parametrize(
    "extra",
    [["--created-at", "yesterday"], ["--demand-revision-id", "not-an-id"]],
)
def test_malformed_identity_options_are_usage_errors(
    dirs: dict[str, Path], tmp_path: Path, extra: list[str]
) -> None:
    assert build_local(dirs, tmp_path / "out", *extra)[0] == 2
    assert not (tmp_path / "out").exists()


# --- build-local -----


def test_build_local_writes_the_five_files(dirs: dict[str, Path], tmp_path: Path) -> None:
    out_dir = tmp_path / "out"
    code, out, err = build_local(
        dirs,
        out_dir,
        "--demand-revision-id", DEMAND_ID,
        "--created-at", CREATED_AT,
        "--correlation-id", CORRELATION_ID,
    )  # fmt: skip
    assert code == 0, err
    assert sorted(p.name for p in out_dir.iterdir()) == FIVE_FILES
    summary = last_json(out)
    assert summary["demandRevisionId"] == DEMAND_ID
    assert summary["synthetic"] is True and summary["dataLabel"] == "SYNTHETIC_DEMAND"
    assert sorted(summary["checksums"]) == FIVE_FILES
    manifest = json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["demandRevisionId"] == DEMAND_ID
    assert manifest["createdAt"] == CREATED_AT
    assert manifest["provenance"]["correlationId"] == CORRELATION_ID
    assert manifest["synthetic"] is True
    # Every artifact checksum in the manifest is the SHA-256 of the file written.
    for artifact in manifest["artifacts"]:
        name = artifact["s3Key"].rsplit("/", 1)[-1]
        assert artifact["checksum"] == summary["checksums"][name]
    # Logs go to stderr as JSON lines carrying the correlation ID.
    lines = [json.loads(line) for line in err.splitlines()]
    assert lines and all(line["correlationId"] == CORRELATION_ID for line in lines)


def test_build_local_generates_ids_when_none_given(dirs: dict[str, Path], tmp_path: Path) -> None:
    code, out, _ = build_local(dirs, tmp_path / "out")
    assert code == 0
    assert last_json(out)["demandRevisionId"].startswith("demand-")


def test_build_local_reads_a_gzipped_network(dirs: dict[str, Path], tmp_path: Path) -> None:
    import gzip

    plain = dirs["network"] / "network.net.xml"
    (dirs["network"] / "network.net.xml.gz").write_bytes(gzip.compress(plain.read_bytes()))
    plain.unlink()
    assert build_local(dirs, tmp_path / "out")[0] == 0


def test_build_local_does_not_overwrite_existing_output(
    dirs: dict[str, Path], tmp_path: Path
) -> None:
    out_dir = tmp_path / "out"
    assert build_local(dirs, out_dir)[0] == 0
    before = {p.name: p.read_bytes() for p in out_dir.iterdir()}
    code, _, err = build_local(dirs, out_dir)
    assert code == 1
    assert last_json(err)["code"] == "DEMAND_PERSIST_FAILED"
    assert {p.name: p.read_bytes() for p in out_dir.iterdir()} == before


def test_invalid_request_gives_an_envelope_with_the_correlation_id(
    dirs: dict[str, Path], tmp_path: Path
) -> None:
    dirs["request"].write_text('{"schemaVersion": "1.0.0"}', encoding="utf-8")
    code, out, err = build_local(dirs, tmp_path / "out", "--correlation-id", CORRELATION_ID)
    assert code == 1 and out == ""
    envelope = last_json(err)
    assert envelope["code"] == "VALIDATION_ERROR"
    assert envelope["correlationId"] == CORRELATION_ID
    assert envelope["retryable"] is False
    assert not (tmp_path / "out").exists()


def test_failure_without_a_given_correlation_id_still_carries_one(
    dirs: dict[str, Path], tmp_path: Path
) -> None:
    dirs["request"].write_text("not json", encoding="utf-8")
    code, _, err = build_local(dirs, tmp_path / "out")
    assert code == 1
    assert len(last_json(err)["correlationId"]) == 36


@pytest.mark.parametrize(
    ("victim", "code"),
    [
        ("network/manifest.json", "NETWORK_NOT_READY"),
        ("zones/manifest.json", "ZONE_SET_NOT_READY"),
        ("zones/zones.geojson", "ZONE_SET_NOT_READY"),
        ("network/network.net.xml", "NETWORK_NOT_READY"),
    ],
)
def test_missing_input_files_are_reported_by_code(
    dirs: dict[str, Path], tmp_path: Path, victim: str, code: str
) -> None:
    (dirs["network"].parent / victim).unlink()
    exit_code, _, err = build_local(dirs, tmp_path / "out", "--correlation-id", CORRELATION_ID)
    assert exit_code == 1
    envelope = last_json(err)
    assert envelope["code"] == code and envelope["correlationId"] == CORRELATION_ID


def test_missing_request_file_is_a_validation_error(dirs: dict[str, Path], tmp_path: Path) -> None:
    dirs["request"].unlink()
    code, _, err = build_local(dirs, tmp_path / "out")
    assert code == 1 and last_json(err)["code"] == "VALIDATION_ERROR"


def test_tampered_zone_artifact_is_a_checksum_mismatch(
    dirs: dict[str, Path], tmp_path: Path
) -> None:
    (dirs["zones"] / "zones.taz.xml").write_bytes(b"<additional/>\n")
    code, _, err = build_local(dirs, tmp_path / "out")
    assert code == 1 and last_json(err)["code"] == "ZONE_SET_CHECKSUM_MISMATCH"


# --- rebuild-fixture -----


def fixture_args(dirs: dict[str, Path], fixture_dir: Path, *extra: str) -> list[str]:
    return [
        "rebuild-fixture",
        "--fixture-dir", str(fixture_dir),
        "--network", str(dirs["network"]),
        "--zone-set", str(dirs["zones"]),
        *extra,
    ]  # fmt: skip


@pytest.fixture
def committed(dirs: dict[str, Path], tmp_path: Path) -> Path:
    """A stand-in 'committed' demand directory: manifest.json and od-inputs.json only."""
    seed = tmp_path / "seed"
    code, _, err = build_local(
        dirs, seed, "--demand-revision-id", DEMAND_ID, "--created-at", CREATED_AT,
        "--correlation-id", CORRELATION_ID,
    )  # fmt: skip
    assert code == 0, err
    fixture = tmp_path / "fixture"
    fixture.mkdir()
    for name in ("manifest.json", "od-inputs.json"):
        (fixture / name).write_bytes((seed / name).read_bytes())
    return fixture


def test_rebuild_fixture_regenerates_all_files_and_checksums(
    dirs: dict[str, Path], committed: Path, tmp_path: Path
) -> None:
    original_manifest = (committed / "manifest.json").read_bytes()
    code, _, err = run(*fixture_args(dirs, committed))
    assert code == 0, err
    assert sorted(p.name for p in committed.iterdir()) == sorted([*FIVE_FILES, "CHECKSUMS"])
    # The committed ID, createdAt and correlationId are reused, so the manifest is reproduced.
    assert (committed / "manifest.json").read_bytes() == original_manifest
    lines = (committed / "CHECKSUMS").read_text(encoding="utf-8").splitlines()
    assert [line.split("  ")[1] for line in lines] == sorted(FIVE_FILES)
    for line in lines:
        checksum, name = line.split("  ")
        assert checksum == cli.sha256_checksum((committed / name).read_bytes())


def test_rebuild_fixture_check_passes_and_writes_nothing(
    dirs: dict[str, Path], committed: Path
) -> None:
    assert run(*fixture_args(dirs, committed))[0] == 0
    before = {p.name: p.read_bytes() for p in committed.iterdir()}
    code, out, _ = run(*fixture_args(dirs, committed, "--check"))
    assert code == 0 and out.startswith("OK")
    assert {p.name: p.read_bytes() for p in committed.iterdir()} == before


def test_rebuild_fixture_check_reports_role_expected_and_actual(
    dirs: dict[str, Path], committed: Path
) -> None:
    assert run(*fixture_args(dirs, committed))[0] == 0
    checksums = (committed / "CHECKSUMS").read_text(encoding="utf-8")
    entry = next(line for line in checksums.splitlines() if line.endswith("  routes.rou.xml"))
    expected = entry.split("  ")[0]
    (committed / "CHECKSUMS").write_text(
        checksums.replace(expected, "sha256:" + "0" * 64), encoding="utf-8"
    )
    before = {p.name: p.read_bytes() for p in committed.iterdir()}
    code, out, _ = run(*fixture_args(dirs, committed, "--check"))
    assert code == 1
    (line,) = out.strip().splitlines()
    assert line.startswith("MISMATCH role=routes ")
    assert "expected=sha256:" + "0" * 64 in line and f"actual={expected}" in line
    assert {p.name: p.read_bytes() for p in committed.iterdir()} == before


def test_rebuild_fixture_check_without_checksums_file_is_a_mismatch(
    dirs: dict[str, Path], committed: Path
) -> None:
    code, out, _ = run(*fixture_args(dirs, committed, "--check"))
    assert code == 1
    assert out.count("MISMATCH") == 5 and "expected=<missing>" in out
    assert not (committed / "CHECKSUMS").exists()


def test_rebuild_fixture_without_committed_inputs_is_an_error(
    dirs: dict[str, Path], tmp_path: Path
) -> None:
    empty = tmp_path / "empty"
    empty.mkdir()
    code, _, err = run(*fixture_args(dirs, empty))
    assert code == 1 and last_json(err)["code"] == "VALIDATION_ERROR"


# --- extension point for check-routes (task 13) -----


@pytest.fixture
def clean_registry() -> Iterator[None]:
    before = dict(COMMANDS)
    yield
    COMMANDS.clear()
    COMMANDS.update(before)


def test_a_new_command_can_be_registered_without_changing_main(clean_registry: None) -> None:
    def configure(parser: Any) -> None:
        parser.add_argument("--routes", required=True)

    def run_it(args: Any, streams: IO) -> int:
        streams.out.write(f"routes={args.routes}\n")
        return 0

    register(Command("stand-in-command", "stand-in", configure, run_it))
    code, out, _ = run("stand-in-command", "--routes", "r.rou.xml")
    assert (code, out) == (0, "routes=r.rou.xml\n")
    with pytest.raises(ValueError, match="already registered"):
        register(Command("stand-in-command", "again", configure, run_it))
    # The synthetic-flag rule applies to every command, including later ones.
    assert run("stand-in-command", "--routes", "x", "--observed")[0] == 1


# --- check-routes (task 13.3) ---------------------------------------------------------------


def test_check_routes_prints_the_report_as_json(tmp_path: Path) -> None:
    net = Path(__file__).parent / "fixtures" / "lane-permissions.net.xml"
    routes = tmp_path / "r.rou.xml"
    routes.write_text(
        '<routes><vehicle id="t1" type="truck"><route edges="e_in e_ban e_after"/></vehicle>'
        '<vehicle id="p1" type="passenger"><route edges="e_in e_ban e_after"/></vehicle></routes>',
        encoding="utf-8",
    )
    code, out, _ = run("check-routes", "--routes", str(routes), "--network", str(net))
    report = json.loads(out)
    assert code == 0
    assert (report["requestedTrips"], report["routedTrips"], report["unroutableTrips"]) == (2, 1, 1)
    assert report["unroutableTripIds"] == ["t1"]
    assert report["byVehicleClass"]["truck"] == {
        "requestedTrips": 1,
        "routedTrips": 0,
        "unroutableTrips": 1,
    }
    assert len(report["byVehicleClass"]) == 8


def test_check_routes_unparsable_network_is_an_error_envelope(tmp_path: Path) -> None:
    net, routes = tmp_path / "bad.net.xml", tmp_path / "r.rou.xml"
    net.write_text("not xml", encoding="utf-8")
    routes.write_text("<routes/>", encoding="utf-8")
    code, out, err = run("check-routes", "--routes", str(routes), "--network", str(net))
    assert (code, out) == (1, "")
    envelope = last_json(err)
    assert envelope["code"] == "NETWORK_PARSE_FAILED" and envelope["correlationId"]


def test_check_routes_missing_routes_file_is_a_validation_error(tmp_path: Path) -> None:
    code, _, err = run(
        "check-routes", "--routes", str(tmp_path / "none.xml"), "--network", str(tmp_path / "n")
    )
    assert code == 1 and last_json(err)["code"] == "VALIDATION_ERROR"
