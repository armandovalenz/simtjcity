"""The SUMO configuration and the D-02 metrics (tasks 15.4 to 15.7; Properties 27 and 9)."""

from __future__ import annotations

import importlib.metadata
import json
import re
from decimal import Decimal, localcontext
from fractions import Fraction
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import parse_contract
from simtj_contracts._generated.constants import DEFAULT_TRAJECTORY_SAMPLE_SECONDS, MAX_SEED

from simtj_runner import PACKAGE_NAME, RUNNER_VERSION
from simtj_runner.checksums import sha256_checksum
from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.metrics import (
    SummaryStep,
    TripInfo,
    compute_metrics,
    metrics_json,
    parse_summary_last_step,
    parse_teleport_count,
    parse_tripinfos,
)
from simtj_runner.outputs import deterministic_gzip, strip_generated_comment
from simtj_runner.sumocfg import (
    EDGEDATA_ADD_FILE,
    INPUT_FILE_ORDER,
    NET_FILE,
    ROUTES_FILE,
    TLS_ADD_FILE,
    TLS_STATES_ADD_FILE,
    TRANSIT_ADD_FILE,
    TRANSIT_ROUTES_FILE,
    VTYPES_FILE,
    GeneratedFiles,
    build_sumocfg,
    tls_states_additional,
)
from simtj_runner.testing.tiny_run import run_tiny_sumo

# --- Property 27 ---------------------------------------------------------------------------

_OPTIONAL = (
    EDGEDATA_ADD_FILE,
    TRANSIT_ADD_FILE,
    TLS_ADD_FILE,
    TLS_STATES_ADD_FILE,
    TRANSIT_ROUTES_FILE,
)


@st.composite
def _file_sets(draw: st.DrawFn) -> dict[str, bytes]:
    names = [NET_FILE, VTYPES_FILE, ROUTES_FILE, *draw(st.sets(st.sampled_from(_OPTIONAL)))]
    return {n: draw(st.binary(min_size=1, max_size=40)) for n in names}


def _config(files: dict[str, bytes], seed: int, duration: int, sample: int = 1) -> bytes:
    return build_sumocfg(
        seed=seed,
        duration_seconds=duration,
        sample_seconds=sample,
        files=GeneratedFiles({n: sha256_checksum(b) for n, b in files.items()}),
        runner_version=RUNNER_VERSION,
    )


def _options(config: bytes) -> dict[str, str]:
    root = ET.fromstring(config)  # noqa: S314 - bytes built above
    return {option.tag: option.attrib["value"] for section in root for option in section}


@given(
    files=_file_sets(),
    seed=st.integers(0, MAX_SEED),
    duration=st.integers(60, 7200),
    flip=st.integers(0, 10_000),
)
def test_property_27_the_sumo_configuration_is_fixed_by_its_inputs(
    files: dict[str, bytes], seed: int, duration: int, flip: int
) -> None:
    """Feature: simulation-lifecycle, Property 27: The SUMO configuration is fixed by its inputs

    Validates: Requirements 3.16, 10.1, 10.3, 11.1, 12.1
    """
    config = _config(files, seed, duration, DEFAULT_TRAJECTORY_SAMPLE_SECONDS)
    assert config == _config(files, seed, duration, DEFAULT_TRAJECTORY_SAMPLE_SECONDS)
    options = _options(config)
    assert options["seed"] == str(seed) and options["begin"] == "0"
    assert options["end"] == str(duration) and options["step-length"] == "1"
    assert options["threads"] == "1" and "random" not in options
    for name in ("tripinfo-output", "summary-output", "statistic-output", "fcd-output"):
        assert options[name]
    assert options["device.fcd.period"] == str(DEFAULT_TRAJECTORY_SAMPLE_SECONDS)
    additional = options["additional-files"].split(",")
    assert additional[0] == VTYPES_FILE  # vTypes before every other additional file
    assert set(additional) == {VTYPES_FILE, *(n for n in files if n.endswith(".add.xml"))}
    if EDGEDATA_ADD_FILE in files:  # right after the vTypes (X-02)
        assert additional[1] == EDGEDATA_ADD_FILE
    assert options["route-files"].split(",")[0] == ROUTES_FILE
    assert config.index(b"<additional-files") < config.index(b"<route-files")
    present = [n for n in INPUT_FILE_ORDER if n in files]
    comment = re.search(rb"<!-- (.*?) -->", config, re.DOTALL)
    assert comment is not None
    lines = comment.group(1).decode().splitlines()
    assert lines[0] == f"simtj-sumo-runner {RUNNER_VERSION}"
    assert [line.split(" ")[0] for line in lines[1:]] == present
    assert all(line.split(" ")[1].startswith("sha256:") for line in lines[1:])
    # changing one byte of any input file changes the configuration checksum
    name = sorted(files)[flip % len(files)]
    changed = dict(files)
    data = bytearray(changed[name])
    data[flip % len(data)] ^= 0x01
    changed[name] = bytes(data)
    assert sha256_checksum(_config(changed, seed, duration)) != sha256_checksum(
        _config(files, seed, duration)
    )


def test_seed_duration_and_runner_version_change_the_checksum() -> None:
    files = {NET_FILE: b"n", VTYPES_FILE: b"v", ROUTES_FILE: b"r"}
    base = sha256_checksum(_config(files, 42, 3600))
    assert base != sha256_checksum(_config(files, 43, 3600))
    assert base != sha256_checksum(_config(files, 42, 3601))
    other = build_sumocfg(
        seed=42, duration_seconds=3600, sample_seconds=1, runner_version="9.9.9",
        files=GeneratedFiles({n: sha256_checksum(b) for n, b in files.items()}),
    )  # fmt: skip
    assert base != sha256_checksum(other)


def test_the_header_lists_the_signal_states_file_with_its_checksum_only_when_present() -> None:
    """Feature: 3d-sumo-scene, Requirement 6.1: the header covers ``tls-states.add.xml``."""
    base = {NET_FILE: b"n", VTYPES_FILE: b"v", ROUTES_FILE: b"r", TLS_ADD_FILE: b"t"}
    states = tls_states_additional()
    with_file = _config({**base, TLS_STATES_ADD_FILE: states}, 42, 3600)
    without = _config(base, 42, 3600)
    header = re.search(rb"<!-- (.*?) -->", with_file, re.DOTALL)
    assert header is not None
    lines = header.group(1).decode().splitlines()
    assert f"{TLS_STATES_ADD_FILE} {sha256_checksum(states)}" in lines
    assert lines.index(f"{TLS_STATES_ADD_FILE} {sha256_checksum(states)}") == (
        lines.index(f"{TLS_ADD_FILE} {sha256_checksum(b't')}") + 1
    )  # after the signal programs file
    assert _options(with_file)["additional-files"].split(",") == [
        VTYPES_FILE,
        TLS_ADD_FILE,
        TLS_STATES_ADD_FILE,
    ]
    assert TLS_STATES_ADD_FILE.encode() not in without
    assert sha256_checksum(with_file) != sha256_checksum(without)


def test_tls_states_additional_is_canonical_with_and_without_a_source() -> None:
    assert tls_states_additional() == tls_states_additional(None)
    root = ET.fromstring(tls_states_additional())  # noqa: S314 - bytes built above
    (event,) = list(root)
    assert event.attrib == {"type": "SaveTLSStates", "dest": "tls-states.xml"}
    per_signal = ET.fromstring(tls_states_additional(["b", "a"]))  # noqa: S314
    assert [e.attrib for e in per_signal] == [
        {"type": "SaveTLSStates", "source": "a", "dest": "tls-states-0.xml"},
        {"type": "SaveTLSStates", "source": "b", "dest": "tls-states-1.xml"},
    ]


def test_the_file_set_must_hold_the_required_files_and_no_stranger() -> None:
    with pytest.raises(ValueError, match="file set"):
        GeneratedFiles({NET_FILE: sha256_checksum(b"n")})
    with pytest.raises(ValueError, match="file set"):
        GeneratedFiles({NET_FILE: "x", VTYPES_FILE: "x", ROUTES_FILE: "x", "other.xml": "x"})
    with pytest.raises(ValueError, match="sample"):
        build_sumocfg(
            seed=1, duration_seconds=60, sample_seconds=0, runner_version="0",
            files=GeneratedFiles({NET_FILE: "x", VTYPES_FILE: "x", ROUTES_FILE: "x"}),
        )  # fmt: skip


def test_runner_version_matches_the_distribution() -> None:
    assert importlib.metadata.version(PACKAGE_NAME) == RUNNER_VERSION


# --- Property 9 ----------------------------------------------------------------------------

_decimal = st.decimals(min_value=0, max_value=2000, places=2, allow_nan=False, allow_infinity=False)


@st.composite
def _tripinfo_documents(draw: st.DrawFn) -> dict[str, Any]:
    duration = draw(st.integers(60, 7200))
    trips = draw(
        st.lists(
            st.fixed_dictionaries(
                {
                    "duration": _decimal,
                    "waitingTime": _decimal,
                    "timeLoss": _decimal,
                    "waitingCount": st.integers(0, 20),
                    "arrival": st.decimals(
                        min_value=0, max_value=duration, places=2, allow_nan=False
                    ),
                    "vType": st.sampled_from(["passenger", "truck", "simtj_bus"]),
                }
            ),
            min_size=0,
            max_size=500,
        )
    )
    return {"duration_seconds": duration, "trips": trips}


def _tripinfo_xml(trips: list[dict[str, Any]]) -> bytes:
    body = "".join(
        f'<tripinfo id="v{i}" depart="0.00" arrival="{t["arrival"]}" duration="{t["duration"]}" '
        f'waitingTime="{t["waitingTime"]}" waitingCount="{t["waitingCount"]}" '
        f'timeLoss="{t["timeLoss"]}" vType="{t["vType"]}"/>'
        for i, t in enumerate(trips)
    )
    return f'<?xml version="1.0"?><tripinfos>{body}</tripinfos>'.encode()


def _summary_xml(inserted: int, arrived: int) -> bytes:
    return (
        '<summary><step time="0.00" inserted="0" running="0" waiting="0" arrived="0"/>'
        f'<step time="9.00" inserted="{inserted}" running="1" waiting="2" arrived="{arrived}"/>'
        "</summary>"
    ).encode()


@given(document=_tripinfo_documents())
def test_property_9_d02_metrics_equal_the_reference_computation(document: dict[str, Any]) -> None:
    """Feature: simulation-lifecycle, Property 9: D-02 metrics equal the reference computation

    Validates: Requirements 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9
    """
    duration: int = document["duration_seconds"]
    trips: list[dict[str, Any]] = document["trips"]
    n = len(trips)
    last = parse_summary_last_step(_summary_xml(n + 3, n))
    parsed = list(parse_tripinfos(_tripinfo_xml(trips)))
    if n == 0:
        with pytest.raises(RunnerFailure) as raised:
            compute_metrics(parsed, last, duration)
        assert raised.value.detail_code == "NO_ARRIVALS"
        assert raised.value.exit_code is RunnerExit.SUMO_ERROR
        return
    values = compute_metrics(parsed, last, duration)
    with localcontext() as context:
        context.prec = 50
        count = Decimal(n)
        reference = {
            "meanTravelTimeSeconds": float(sum(t["duration"] for t in trips) / count),
            "meanWaitingTimeSeconds": float(sum(t["waitingTime"] for t in trips) / count),
            "totalDelaySeconds": float(sum(t["timeLoss"] for t in trips)),
            "throughputVehicles": float(n),
            "meanStopCount": float(Decimal(sum(t["waitingCount"] for t in trips)) / count),
        }
    document_out = json.loads(metrics_json("run-p9", values))
    for name, expected in reference.items():
        assert document_out[name] == expected
        assert 0 <= document_out[name] < float("inf")
    assert parse_contract("RunMetrics", document_out).ok
    assert values.arrived_transit_buses == sum(1 for t in trips if t["vType"] == "simtj_bus")
    # a summary that disagrees with the tripinfo count is inconsistent output
    with pytest.raises(RunnerFailure) as raised:
        compute_metrics(parsed, parse_summary_last_step(_summary_xml(n, n + 1)), duration)
    assert raised.value.detail_code == "OUTPUT_INCONSISTENT"


def test_a_vehicle_arriving_after_the_end_is_not_counted() -> None:
    trips = [
        {"duration": "10.00", "waitingTime": "1.00", "timeLoss": "2.00", "waitingCount": 1,
         "arrival": "50.00", "vType": "passenger"},
        {"duration": "99.00", "waitingTime": "9.00", "timeLoss": "9.00", "waitingCount": 9,
         "arrival": "61.00", "vType": "passenger"},
    ]  # fmt: skip
    values = compute_metrics(
        parse_tripinfos(_tripinfo_xml(trips)), parse_summary_last_step(_summary_xml(2, 1)), 60
    )
    assert values.mean_travel_time_seconds == 10.0 and values.arrived_count == 1


def test_a_value_outside_the_bounds_is_inconsistent_output() -> None:
    trips = [{"duration": "1.00", "waitingTime": "0.00", "timeLoss": "nan", "waitingCount": 0,
              "arrival": "1.00", "vType": "passenger"}]  # fmt: skip
    with pytest.raises(RunnerFailure) as raised:
        list(parse_tripinfos(_tripinfo_xml(trips)))  # NaN is not a number to sum
    assert raised.value.detail_code == "OUTPUT_INCONSISTENT"
    one, zero = Fraction(1), Fraction(0)
    huge = TripInfo("v", "passenger", one, one, zero, Fraction(2_000_000_000_000), zero)
    with pytest.raises(RunnerFailure):
        compute_metrics([huge], SummaryStep(one, 1, 0, 0, 1), 60)


@pytest.mark.parametrize(
    "xml",
    [b"<tripinfos><tripinfo id='a'/></tripinfos>", b"<tripinfos", b"<!DOCTYPE x><tripinfos/>"],
)
def test_malformed_tripinfo_is_inconsistent_output(xml: bytes) -> None:
    with pytest.raises(RunnerFailure) as raised:
        list(parse_tripinfos(xml))
    assert raised.value.detail_code == "OUTPUT_INCONSISTENT"


def test_summary_and_stats_parsing() -> None:
    assert parse_summary_last_step(_summary_xml(7, 5)) == SummaryStep(
        parse_summary_last_step(_summary_xml(7, 5)).time, 7, 1, 2, 5
    )
    assert parse_teleport_count(b'<statistics><teleports total="3" jam="2"/></statistics>') == 3
    for bad in (b"<statistics/>", b"<summary/>"):
        with pytest.raises(RunnerFailure):
            parse_teleport_count(bad) if bad == b"<statistics/>" else parse_summary_last_step(bad)


# --- the real SUMO ------------------------------------------------------------------------


@pytest.mark.sumo
def test_real_sumo_accepts_the_configuration_and_its_outputs_give_consistent_metrics(
    sumo_binaries: dict[str, str], tmp_path: Path
) -> None:
    run = run_tiny_sumo(tmp_path, sumo_binaries, vehicles=6, duration=120, with_bus=True)
    for name in ("tripinfo.xml", "summary.xml", "stats.xml", "fcd.xml"):
        assert run.output(name).stat().st_size > 0, name
    last = parse_summary_last_step(run.output("summary.xml").read_bytes())
    trips = list(parse_tripinfos(run.output("tripinfo.xml").read_bytes()))
    assert len(trips) == last.arrived == 6 + 2  # 6 passenger vehicles + 2 buses (flow 0..60 / 30)
    values = compute_metrics(trips, last, 120)
    assert values.arrived_count == 8 and values.arrived_transit_buses == 2
    assert values.throughput_vehicles == 8.0
    assert 10 < values.mean_travel_time_seconds < 60  # 400 m at <= 13.89 m/s
    assert parse_teleport_count(run.output("stats.xml").read_bytes()) == 0
    assert b"<!-- simtj-sumo-runner " in run.config_bytes
    # the same inputs and seed give byte-identical outputs and metrics (10.6)
    again_dir = tmp_path / "again"
    again_dir.mkdir()
    second = run_tiny_sumo(again_dir, sumo_binaries, vehicles=6, duration=120, with_bus=True)
    raw_first, raw_second = (
        run.output("tripinfo.xml").read_bytes(),
        second.output("tripinfo.xml").read_bytes(),
    )
    assert raw_first != raw_second  # SUMO's own header names the time and the paths
    # summary.xml (per-step wall-clock "duration") and stats.xml (<performance> clock fields)
    # carry wall-clock measurements by design; tripinfo and fcd are deterministic
    for name in ("tripinfo.xml", "fcd.xml"):
        assert deterministic_gzip(strip_generated_comment(run.output(name).read_bytes())) == (
            deterministic_gzip(strip_generated_comment(second.output(name).read_bytes()))
        ), name
    again = compute_metrics(
        parse_tripinfos(second.output("tripinfo.xml").read_bytes()),
        parse_summary_last_step(second.output("summary.xml").read_bytes()),
        120,
    )
    assert metrics_json("run-real", again) == metrics_json("run-real", values)
