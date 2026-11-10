"""Projection and trajectory chunks (tasks 16.1 to 16.4; Properties 10, 11 and 28)."""

from __future__ import annotations

import gzip
import json
import math
import re
from pathlib import Path
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import VEHICLE_CLASSES, parse_contract
from simtj_contracts._generated.constants import (
    RENDERED_VEHICLE_TYPES,
    SERVICE_REGION_BBOX_WGS84,
)

from simtj_runner.outputs import deterministic_gzip, strip_generated_comment
from simtj_runner.projection import SumoProjection, normalize_heading, parse_net_offset
from simtj_runner.testing.plain_builders import LOCATION
from simtj_runner.testing.tiny_run import run_tiny_sumo
from simtj_runner.trajectories import (
    FcdStep,
    FcdVehicle,
    TrajectoryError,
    chunk_frames,
    iter_fcd,
    trajectory_object,
    validate_chunk,
    vehicle_type_for,
)

REPO_ROOT = Path(__file__).resolve().parents[4]
REFERENCE_MANIFEST = REPO_ROOT / "fixtures" / "zona-rio" / "reference" / "manifest.json"
RUN_ID = "run-traj-1"

# Zona Río candidate network: location convBoundary of the reference network, UTM zone 11.
X_RANGE = (496207.05, 505392.83)
Y_RANGE = (3595327.05, 3600537.75)


def _recorded_projection() -> str:
    return json.loads(REFERENCE_MANIFEST.read_text())["projection"]


# --- headings and offsets ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("angle", "expected"),
    [(0.0, 0.0), (359.996, 0.0), (359.99, 359.99), (360.0, 0.0), (-0.001, 0.0), (-90.0, 270.0),
     (720.5, 0.5), (12.345, 12.35)],
)  # fmt: skip
def test_heading_is_rounded_then_folded_into_0_360(angle: float, expected: float) -> None:
    assert normalize_heading(angle) == pytest.approx(expected)
    assert 0.0 <= normalize_heading(angle) < 360.0


@given(st.floats(-1e6, 1e6, allow_nan=False))
def test_heading_is_always_a_bearing_below_360(angle: float) -> None:
    assert 0.0 <= normalize_heading(angle) < 360.0


def test_heading_must_be_finite() -> None:
    with pytest.raises(ValueError, match="finite"):
        normalize_heading(float("nan"))


def test_net_offset_parsing() -> None:
    assert parse_net_offset("0.00,0.00") == (0.0, 0.0)
    assert parse_net_offset("-496207.05,-3595327.05") == (-496207.05, -3595327.05)
    for bad in ("1", "a,b", "1,2,3", "nan,0", ""):
        with pytest.raises(Exception):  # noqa: B017, PT011 - GeoValidationError
            parse_net_offset(bad)


# --- Property 10 ---------------------------------------------------------------------------


@given(
    x=st.floats(*X_RANGE),
    y=st.floats(*Y_RANGE),
    offset=st.sampled_from([(0.0, 0.0), (-X_RANGE[0], -Y_RANGE[0])]),
)
def test_property_10_sumo_xy_to_wgs84_to_sumo_xy_round_trip_within_5_cm(
    x: float, y: float, offset: tuple[float, float]
) -> None:
    """Feature: simulation-lifecycle, Property 10: SUMO x/y → WGS84 → SUMO x/y round trip
    within 0.05 m

    Validates: Requirements 12.2, 12.5
    """
    projection = SumoProjection(_recorded_projection(), offset)
    sx, sy = x + offset[0], y + offset[1]  # the point in SUMO's local coordinates
    lon, lat = projection.to_wgs84(sx, sy)
    lon7, lat7 = round(lon, 7), round(lat, 7)  # the frame rounding
    west, south, east, north = SERVICE_REGION_BBOX_WGS84
    assert west <= lon7 <= east and south <= lat7 <= north  # [longitude, latitude] order
    bx, by = projection.to_sumo(lon7, lat7)
    assert math.hypot(bx - sx, by - sy) < 0.05


def test_the_recorded_projection_and_offset_are_applied_in_the_right_order() -> None:
    plain = SumoProjection(_recorded_projection(), (0.0, 0.0))
    shifted = SumoProjection(_recorded_projection(), (100.0, -50.0))
    lon, lat = plain.to_wgs84(500000.0, 3598000.0)
    assert shifted.to_wgs84(500100.0, 3597950.0) == pytest.approx((lon, lat))
    assert -117.1 < lon < -116.9 and 32.5 < lat < 32.6  # Zona Río, longitude first
    assert shifted.net_offset == (100.0, -50.0) and "utm" in shifted.projection


def test_a_missing_projection_is_refused() -> None:
    with pytest.raises(Exception):  # noqa: B017, PT011 - GeoValidationError
        SumoProjection("", (0.0, 0.0))


# --- Property 11 ---------------------------------------------------------------------------

_POOL_TYPES = [*VEHICLE_CLASSES, "simtj_bus"]


def _veh(vehicle_id: str, vtype: str, i: int = 0) -> FcdVehicle:
    return FcdVehicle(vehicle_id, vtype, -117.01 + i * 1e-5, 32.52, 90.0, 5.0)


@given(
    types=st.lists(st.sampled_from(_POOL_TYPES), min_size=1, max_size=10),
    bad=st.sampled_from([None, "bus", "simtj_truck", "Passenger", "", "DEFAULT_VEHTYPE"]),
)
def test_property_11_trajectory_vehicle_types_come_from_the_vehicles_source(
    types: list[str], bad: str | None
) -> None:
    """Feature: simulation-lifecycle, Property 11: Trajectory vehicle types come from the
    vehicle's source

    Validates: Requirements 3.17, 12.7, 12.8
    """
    vehicles = [_veh(f"v{i}", t, i) for i, t in enumerate(types)]
    if bad is not None:
        with pytest.raises(ValueError, match="vehicle type"):
            vehicle_type_for(bad)
        with pytest.raises(ValueError, match="vehicle type"):
            list(
                chunk_frames(
                    [FcdStep(0, [*vehicles, _veh("odd", bad)])],
                    run_id=RUN_ID,
                    sample_seconds=1,
                    duration_seconds=60,
                )  # fmt: skip
            )
        return
    chunks = list(
        chunk_frames([FcdStep(0, vehicles)], run_id=RUN_ID, sample_seconds=1, duration_seconds=60)
    )
    produced = {v["vehicleId"]: v["vehicleType"] for c in chunks for v in c["vehicles"]}
    for vehicle in vehicles:
        expected = "bus" if vehicle.vtype == "simtj_bus" else vehicle.vtype
        assert produced[vehicle.vehicle_id] == expected == vehicle_type_for(vehicle.vtype)
        assert expected in RENDERED_VEHICLE_TYPES


# --- Property 28 ---------------------------------------------------------------------------


@st.composite
def _fcd_streams(draw: st.DrawFn) -> dict[str, Any]:
    pool_size = draw(st.integers(1, 8))
    pool = {f"veh{i}": draw(st.sampled_from(_POOL_TYPES)) for i in range(pool_size)}
    max_vehicles = draw(st.integers(1, pool_size + 2))
    max_frames = draw(st.integers(max_vehicles, max(max_vehicles, pool_size) * 4))
    per_step = min(pool_size, max_vehicles, max_frames)
    times = sorted(draw(st.sets(st.integers(0, 600), min_size=0, max_size=40)))
    steps = []
    for t in times:
        present = draw(st.lists(st.sampled_from(sorted(pool)), unique=True, max_size=per_step))
        steps.append(
            FcdStep(
                float(t),
                [
                    FcdVehicle(
                        v,
                        pool[v],
                        draw(st.floats(-117.1, -116.9)),
                        draw(st.floats(32.4, 32.6)),
                        draw(st.floats(0, 360)),
                        draw(st.floats(0, 40)),
                    )  # fmt: skip
                    for v in present
                ],
            )
        )
    return {
        "steps": steps,
        "max_frames": max_frames,
        "max_vehicles": max_vehicles,
        "duration": draw(st.integers(60, 700)),
        "sample": draw(st.sampled_from([1, 2, 5])),
    }


@given(case=_fcd_streams())
def test_property_28_trajectory_chunks_are_bounded_contiguous_and_complete(
    case: dict[str, Any],
) -> None:
    """Feature: simulation-lifecycle, Property 28: Trajectory chunks are bounded, contiguous and
    complete

    Validates: Requirements 12.3, 12.4
    """
    steps: list[FcdStep] = case["steps"]
    chunks = list(
        chunk_frames(
            steps,
            run_id=RUN_ID,
            sample_seconds=case["sample"],
            duration_seconds=case["duration"],
            max_frames=case["max_frames"],
            max_vehicles=case["max_vehicles"],
        )  # fmt: skip
    )
    assert [c["chunkIndex"] for c in chunks] == list(range(1, len(chunks) + 1))
    seen: dict[str, list[list[float]]] = {}
    for chunk in chunks:
        assert parse_contract("TrajectoryChunk", chunk).ok
        frame_total = sum(len(v["frames"]) for v in chunk["vehicles"])
        assert frame_total <= case["max_frames"] and len(chunk["vehicles"]) <= case["max_vehicles"]
        assert chunk["startSimTimeSeconds"] < chunk["endSimTimeSeconds"]
        for vehicle in chunk["vehicles"]:
            for frame in vehicle["frames"]:
                assert chunk["startSimTimeSeconds"] <= frame[0] < chunk["endSimTimeSeconds"]
            seen.setdefault(vehicle["vehicleId"], []).extend(vehicle["frames"])
    for before, after in zip(chunks, chunks[1:], strict=False):
        assert before["endSimTimeSeconds"] == after["startSimTimeSeconds"]  # contiguous
    expected: dict[str, list[list[float]]] = {}
    for step in steps:
        for v in step.vehicles:
            expected.setdefault(v.vehicle_id, []).append(
                [
                    int(step.time),
                    round(v.lon, 7),
                    round(v.lat, 7),
                    min(100.0, round(v.speed, 2)),
                    normalize_heading(v.angle),
                ]  # fmt: skip
            )
    assert seen == expected  # every input frame exactly once, in time order per vehicle
    if chunks:
        last = max(s.time for s in steps if s.vehicles)
        assert chunks[-1]["endSimTimeSeconds"] == max(last + case["sample"], case["duration"])


def test_a_step_larger_than_a_chunk_cannot_be_split() -> None:
    step = FcdStep(0.0, [_veh(f"v{i}", "passenger", i) for i in range(3)])
    with pytest.raises(TrajectoryError, match="timestep"):
        list(
            chunk_frames([step], run_id=RUN_ID, sample_seconds=1, duration_seconds=60, max_frames=2)
        )
    with pytest.raises(TrajectoryError, match="bounds"):
        list(chunk_frames([step], run_id=RUN_ID, sample_seconds=0, duration_seconds=60))


def test_chunk_windows_example() -> None:
    steps = [FcdStep(float(t), [_veh("a", "passenger"), _veh("b", "truck")]) for t in (0, 1, 2, 3)]
    chunks = list(
        chunk_frames(steps, run_id=RUN_ID, sample_seconds=1, duration_seconds=60, max_frames=4)
    )
    assert [(c["startSimTimeSeconds"], c["endSimTimeSeconds"]) for c in chunks] == [(0, 2), (2, 60)]
    assert chunks[0]["vehicles"][0]["frames"][0] == [0, -117.01, 32.52, 5.0, 90.0]


def test_empty_timesteps_and_empty_streams_yield_nothing() -> None:
    assert list(chunk_frames([], run_id=RUN_ID, sample_seconds=1, duration_seconds=60)) == []
    only_empty = [FcdStep(1.0, []), FcdStep(2.0, [])]
    assert (
        list(chunk_frames(only_empty, run_id=RUN_ID, sample_seconds=1, duration_seconds=60)) == []
    )


def test_a_chunk_that_breaks_the_contract_is_refused() -> None:
    bad = {"schemaVersion": "1.0.0", "runId": RUN_ID, "chunkIndex": 1, "vehicles": []}
    with pytest.raises(TrajectoryError, match="contract"):
        validate_chunk(bad)


def test_trajectory_objects_are_deterministic_gzip_under_the_key_builder() -> None:
    chunk = next(
        chunk_frames(
            [FcdStep(0.0, [_veh("a", "passenger")])],
            run_id=RUN_ID,
            sample_seconds=1,
            duration_seconds=60,
        )  # fmt: skip
    )
    key, data = trajectory_object(chunk, "prj-traj")
    assert key == "projects/prj-traj/runs/run-traj-1/outputs/trajectories-0001.json.gz"
    assert (key, data) == trajectory_object(chunk, "prj-traj")
    assert data[:2] == b"\x1f\x8b" and data[4:8] == b"\x00\x00\x00\x00"  # mtime 0
    assert data[3] & 0x08 == 0  # no FNAME flag: no file name in the header
    text = gzip.decompress(data).decode()
    assert text.endswith("\n") and json.loads(text)["chunkIndex"] == 1
    assert deterministic_gzip(b"x") == deterministic_gzip(b"x")


def test_strip_generated_comment_removes_only_the_header_comment() -> None:
    raw = (
        b'<?xml version="1.0" encoding="UTF-8"?>\n<!-- generated on T by X\n<a b="c"/>\n-->\n'
        b"<root><!-- keep --></root>\n"
    )
    assert strip_generated_comment(raw) == (
        b'<?xml version="1.0" encoding="UTF-8"?>\n<root><!-- keep --></root>\n'
    )
    plain = b'<?xml version="1.0"?>\n<root/>\n'
    assert strip_generated_comment(plain) == plain
    assert strip_generated_comment(b"<root/>") == b"<root/>"


# --- the real SUMO FCD ---------------------------------------------------------------------


@pytest.mark.sumo
def test_real_fcd_output_becomes_valid_deterministic_chunks(
    sumo_binaries: dict[str, str], tmp_path: Path
) -> None:
    run = run_tiny_sumo(tmp_path, sumo_binaries, vehicles=6, duration=120, with_bus=True)
    projection = SumoProjection(LOCATION.require("projParameter"), (0.0, 0.0))
    steps = list(iter_fcd(run.output("fcd.xml"), projection))
    assert steps and steps[0].time == 0.0
    chunks = list(chunk_frames(steps, run_id=RUN_ID, sample_seconds=1, duration_seconds=120))
    for chunk in chunks:
        validate_chunk(chunk)
    fcd_vehicle_rows = len(re.findall(rb"<vehicle ", run.output("fcd.xml").read_bytes()))
    assert fcd_vehicle_rows > 0
    assert sum(len(v["frames"]) for c in chunks for v in c["vehicles"]) == fcd_vehicle_rows
    types = {v["vehicleType"] for c in chunks for v in c["vehicles"]}
    assert types == {"passenger", "bus"}  # simtj_bus -> bus; demand keeps its class
    # the same real run again gives the same chunk bytes
    again_dir = tmp_path / "again"
    again_dir.mkdir()
    second = run_tiny_sumo(again_dir, sumo_binaries, vehicles=6, duration=120, with_bus=True)
    again = list(
        chunk_frames(
            iter_fcd(second.output("fcd.xml"), projection),
            run_id=RUN_ID,
            sample_seconds=1,
            duration_seconds=120,
        )  # fmt: skip
    )
    assert [trajectory_object(c, "prj-traj") for c in again] == [
        trajectory_object(c, "prj-traj") for c in chunks
    ]
    assert strip_generated_comment(run.output("fcd.xml").read_bytes()) == strip_generated_comment(
        second.output("fcd.xml").read_bytes()
    )
    assert parse_contract("TrajectoryChunk", chunks[0]).ok
