"""Trajectory chunks from SUMO's FCD output (design "Trajectories", Requirement 12, task 16.1).

``iter_fcd`` streams ``fcd.xml`` with ``iterparse`` and converts each vehicle position to WGS84
with the recorded projection. ``chunk_frames`` groups timesteps into ``TrajectoryChunk``
documents bounded by ``MAX_FRAMES_PER_TRAJECTORY_CHUNK`` frames and
``MAX_VEHICLES_PER_TRAJECTORY_CHUNK`` vehicles. Every frame is ``[t, lon, lat, speed,
heading]`` with 7-decimal lon/lat and 2-decimal speed (12.3, 12.4).
"""

from __future__ import annotations

import io
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final
from xml.etree import ElementTree as ET  # noqa: S405 - fcd.xml is written by our own sumo run

from simtj_contracts import VEHICLE_CLASSES, parse_contract, run_trajectory_key
from simtj_contracts._generated.constants import (
    MAX_FRAMES_PER_TRAJECTORY_CHUNK,
    MAX_VEHICLES_PER_TRAJECTORY_CHUNK,
)
from simtj_contracts.canonical_json import canonical_json

from simtj_runner.outputs import deterministic_gzip
from simtj_runner.patch.transit import TRANSIT_BUS_VTYPE
from simtj_runner.projection import SumoProjection, normalize_heading

SCHEMA_VERSION: Final[str] = "1.0.0"
MAX_CHUNK_INDEX: Final[int] = 9999
MAX_FRAME_SPEED_MPS: Final[float] = 100.0
LON_LAT_DECIMALS: Final[int] = 7
SPEED_DECIMALS: Final[int] = 2


class TrajectoryError(ValueError):
    """The FCD stream cannot be chunked within the contract bounds. No value is echoed."""


def vehicle_type_for(vtype_id: str) -> str:
    """The rendered vehicle type: a Vehicle_Class is itself, ``simtj_bus`` is ``bus`` (12.7);
    any other vType ID raises ``ValueError``."""
    if vtype_id in VEHICLE_CLASSES:
        return vtype_id
    if vtype_id == TRANSIT_BUS_VTYPE:
        return "bus"
    raise ValueError("vehicle type is not a Vehicle_Class or the transit bus type")


@dataclass(frozen=True)
class FcdVehicle:
    vehicle_id: str
    vtype: str
    lon: float
    lat: float
    angle: float
    speed: float


@dataclass(frozen=True)
class FcdStep:
    time: float
    vehicles: Sequence[FcdVehicle]


def _steps_from_events(
    events: Iterable[tuple[str, Any]], projection: SumoProjection
) -> Iterator[FcdStep]:
    """The ``iterparse`` event loop shared by the whole-file and the tailed (segment) readers, so
    both convert every timestep with exactly the same code."""
    vehicles: list[FcdVehicle] = []
    time = 0.0
    for event, element in events:
        if event == "start":
            if element.tag == "timestep":
                time = float(element.attrib["time"])
                vehicles = []
            continue
        if element.tag == "vehicle":
            lon, lat = projection.to_wgs84(float(element.attrib["x"]), float(element.attrib["y"]))
            vehicles.append(
                FcdVehicle(
                    element.attrib["id"],
                    element.attrib["type"],
                    lon,
                    lat,
                    float(element.attrib["angle"]),
                    float(element.attrib["speed"]),
                )
            )
        elif element.tag == "timestep":
            yield FcdStep(time, vehicles)
            element.clear()


def iter_fcd(fcd_path: Path, projection: SumoProjection) -> Iterator[FcdStep]:
    """Stream ``<timestep>`` elements, converting ``x``/``y`` to WGS84. Memory stays bounded
    by one timestep: elements are cleared as they close."""
    events = ET.iterparse(fcd_path, events=("start", "end"))  # noqa: S314
    yield from _steps_from_events(events, projection)


def steps_from_segment(segment: bytes, projection: SumoProjection) -> list[FcdStep]:
    """Timesteps of a byte slice made only of complete ``<timestep>`` elements (a slice of
    ``fcd.xml`` between two timestep boundaries), converted exactly as ``iter_fcd`` does."""
    wrapped = io.BytesIO(b"<fcd-export>" + segment + b"</fcd-export>")
    events = ET.iterparse(wrapped, events=("start", "end"))  # noqa: S314
    return list(_steps_from_events(events, projection))


def _time_value(value: float) -> int | float:
    return int(value) if value == int(value) else round(value, 2)


def _frame(time: float, vehicle: FcdVehicle) -> list[float]:
    speed = min(MAX_FRAME_SPEED_MPS, max(0.0, round(vehicle.speed, SPEED_DECIMALS)))
    return [
        _time_value(time),
        round(vehicle.lon, LON_LAT_DECIMALS),
        round(vehicle.lat, LON_LAT_DECIMALS),
        speed,
        normalize_heading(vehicle.angle),
    ]


def chunk_frames(
    steps: Iterable[FcdStep],
    *,
    run_id: str,
    sample_seconds: int,
    duration_seconds: int,
    max_frames: int = MAX_FRAMES_PER_TRAJECTORY_CHUNK,
    max_vehicles: int = MAX_VEHICLES_PER_TRAJECTORY_CHUNK,
) -> Iterator[dict[str, Any]]:
    """Yield ``TrajectoryChunk`` documents (camelCase wire form), ``chunkIndex`` from 1.

    A chunk is closed before the timestep that would push it past ``max_frames`` frames or
    ``max_vehicles`` vehicles. ``startSimTimeSeconds`` is its first timestep and
    ``endSimTimeSeconds`` the next chunk's first timestep, or for the last chunk
    ``max(last timestep + sample, durationSeconds)``: ``start < end`` and every frame lies in its
    window (RF-10). A timestep without vehicles contributes nothing.
    """
    if max_frames < 1 or max_vehicles < 1 or sample_seconds < 1:
        raise TrajectoryError("bounds must be positive")
    frames_by_vehicle: dict[str, list[list[float]]] = {}
    type_by_vehicle: dict[str, str] = {}
    frame_count = 0
    start: float | None = None
    last_time = 0.0
    index = 0

    def close(end: float) -> dict[str, Any]:
        assert start is not None
        return {
            "schemaVersion": SCHEMA_VERSION,
            "runId": run_id,
            "chunkIndex": index,
            "sampleIntervalSeconds": sample_seconds,
            "startSimTimeSeconds": _time_value(start),
            "endSimTimeSeconds": _time_value(end),
            "vehicles": [
                {
                    "vehicleId": vehicle_id,
                    "vehicleType": type_by_vehicle[vehicle_id],
                    "frames": frames_by_vehicle[vehicle_id],
                }
                for vehicle_id in sorted(frames_by_vehicle)
            ],
        }

    for step in steps:
        if not step.vehicles:
            continue
        if len(step.vehicles) > max_frames or len(step.vehicles) > max_vehicles:
            raise TrajectoryError("one timestep exceeds the chunk bounds")
        incoming = {v.vehicle_id for v in step.vehicles} - set(frames_by_vehicle)
        if start is not None and (
            frame_count + len(step.vehicles) > max_frames
            or len(frames_by_vehicle) + len(incoming) > max_vehicles
        ):
            yield close(step.time)
            frames_by_vehicle, type_by_vehicle, frame_count, start = {}, {}, 0, None
        if start is None:
            index += 1
            if index > MAX_CHUNK_INDEX:
                raise TrajectoryError("too many trajectory chunks")
            start = step.time
        for vehicle in step.vehicles:
            frames_by_vehicle.setdefault(vehicle.vehicle_id, []).append(_frame(step.time, vehicle))
            type_by_vehicle.setdefault(vehicle.vehicle_id, vehicle_type_for(vehicle.vtype))
        frame_count += len(step.vehicles)
        last_time = step.time
    if start is not None:
        yield close(max(last_time + sample_seconds, duration_seconds))


def validate_chunk(chunk: dict[str, Any]) -> None:
    """Raise ``TrajectoryError`` unless ``chunk`` satisfies the ``TrajectoryChunk`` contract."""
    if not parse_contract("TrajectoryChunk", chunk).ok:
        raise TrajectoryError("chunk does not satisfy the TrajectoryChunk contract")


def chunk_bytes(chunk: dict[str, Any]) -> bytes:
    """``canonical_json(chunk) + "\\n"``, validated first."""
    validate_chunk(chunk)
    return (canonical_json(chunk) + "\n").encode("utf-8")


def trajectory_object(chunk: dict[str, Any], project_id: str) -> tuple[str, bytes]:
    """``(S3 key, deterministic gzip bytes)`` of one chunk, keyed with ``run_trajectory_key``."""
    key = run_trajectory_key(
        project_id=project_id, run_id=chunk["runId"], chunk_index=chunk["chunkIndex"]
    )
    return key, deterministic_gzip(chunk_bytes(chunk))
