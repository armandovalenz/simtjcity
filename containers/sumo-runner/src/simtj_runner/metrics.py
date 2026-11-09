"""D-02 metrics from SUMO's outputs (design "D-02 metrics", Requirement 11, task 15.6).

Values are parsed from SUMO's decimal strings into ``fractions.Fraction``. Sums and means are
exact and each value is converted to ``float`` once at the end, so equal outputs always give
byte-identical ``metrics.json`` (10.6).

| D-02 metric             | SUMO source                      | formula          |
|-------------------------|----------------------------------|------------------|
| meanTravelTimeSeconds   | tripinfo/@duration               | sum / n          |
| meanWaitingTimeSeconds  | tripinfo/@waitingTime            | sum / n          |
| totalDelaySeconds       | tripinfo/@timeLoss               | sum              |
| throughputVehicles      | summary/step[last]/@arrived      | the value (= n)  |
| meanStopCount           | tripinfo/@waitingCount           | sum / n          |

The population n is every vehicle that arrived at or before ``durationSeconds``, buses
included (SL-7). That keeps ``throughputVehicles`` consistent with the other four.
"""

from __future__ import annotations

import io
import math
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from fractions import Fraction
from typing import Final
from xml.etree import ElementTree as ET  # noqa: S405 - DTDs are refused before parsing

from simtj_contracts import parse_contract
from simtj_contracts._generated.constants import MAX_METRIC_VALUE
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import to_wire

from simtj_runner.errors import sumo_failure
from simtj_runner.patch.transit import TRANSIT_BUS_VTYPE

SCHEMA_VERSION: Final[str] = "1.0.0"


@dataclass(frozen=True)
class TripInfo:
    vehicle_id: str
    vtype: str
    arrival: Fraction
    duration: Fraction
    waiting_time: Fraction
    time_loss: Fraction
    waiting_count: Fraction


@dataclass(frozen=True)
class SummaryStep:
    time: Fraction
    inserted: int
    running: int
    waiting: int
    arrived: int


@dataclass(frozen=True)
class RunMetricValues:
    mean_travel_time_seconds: float
    mean_waiting_time_seconds: float
    total_delay_seconds: float
    throughput_vehicles: float
    mean_stop_count: float
    arrived_count: int
    arrived_transit_buses: int


def _iterparse(source: bytes) -> Iterator[tuple[str, ET.Element]]:
    if b"<!DOCTYPE" in source[:4096] or b"<!ENTITY" in source[:4096]:
        raise ValueError("DTD or entity declarations are not accepted")
    return ET.iterparse(io.BytesIO(source), events=("end",))  # noqa: S314


def _fraction(value: str | None) -> Fraction:
    if value is None:
        raise ValueError("missing attribute")
    return Fraction(value)  # raises ValueError for anything but a plain decimal


def parse_tripinfos(tripinfo_xml: bytes) -> Iterator[TripInfo]:
    """Stream ``<tripinfo>`` elements; clears each element after use."""
    try:
        for _event, element in _iterparse(tripinfo_xml):
            if element.tag != "tripinfo":
                continue
            attrs = element.attrib
            yield TripInfo(
                vehicle_id=attrs["id"],
                vtype=attrs.get("vType", ""),
                arrival=_fraction(attrs.get("arrival")),
                duration=_fraction(attrs.get("duration")),
                waiting_time=_fraction(attrs.get("waitingTime")),
                time_loss=_fraction(attrs.get("timeLoss")),
                waiting_count=_fraction(attrs.get("waitingCount", "0")),
            )
            element.clear()
    except (ET.ParseError, ValueError, KeyError, ZeroDivisionError):
        raise sumo_failure("OUTPUT_INCONSISTENT") from None


def parse_summary_last_step(summary_xml: bytes) -> SummaryStep:
    """The last ``<step>`` of ``summary.xml``."""
    last: SummaryStep | None = None
    try:
        for _event, element in _iterparse(summary_xml):
            if element.tag != "step":
                continue
            attrs = element.attrib
            last = SummaryStep(
                time=_fraction(attrs.get("time")),
                inserted=int(attrs["inserted"]),
                running=int(attrs["running"]),
                waiting=int(attrs["waiting"]),
                arrived=int(attrs["arrived"]),
            )
            element.clear()
    except (ET.ParseError, ValueError, KeyError):
        raise sumo_failure("OUTPUT_INCONSISTENT") from None
    if last is None:
        raise sumo_failure("OUTPUT_INCONSISTENT")
    return last


def parse_teleport_count(stats_xml: bytes) -> int:
    """``teleports/@total`` of ``stats.xml`` (10.5)."""
    try:
        for _event, element in _iterparse(stats_xml):
            if element.tag == "teleports":
                return int(element.attrib["total"])
    except (ET.ParseError, ValueError, KeyError):
        raise sumo_failure("OUTPUT_INCONSISTENT") from None
    raise sumo_failure("OUTPUT_INCONSISTENT")


def compute_metrics(
    tripinfos: Iterable[TripInfo], last_summary_step: SummaryStep, duration_seconds: int
) -> RunMetricValues:
    """The five D-02 values. Exit 4 with ``NO_ARRIVALS`` when no vehicle arrived (11.8), with
    ``OUTPUT_INCONSISTENT`` when ``summary`` ``arrived`` differs from the number of ``tripinfo``
    elements or a value is not finite or outside [0, ``MAX_METRIC_VALUE``]."""
    count = 0
    buses = 0
    total_duration = total_waiting = total_loss = total_stops = Fraction(0)
    for trip in tripinfos:
        if not 0 <= trip.arrival <= duration_seconds:
            continue
        count += 1
        buses += 1 if trip.vtype == TRANSIT_BUS_VTYPE else 0
        total_duration += trip.duration
        total_waiting += trip.waiting_time
        total_loss += trip.time_loss
        total_stops += trip.waiting_count
    if count == 0:
        raise sumo_failure("NO_ARRIVALS")
    if last_summary_step.arrived != count:
        raise sumo_failure("OUTPUT_INCONSISTENT")
    values = RunMetricValues(
        mean_travel_time_seconds=float(total_duration / count),
        mean_waiting_time_seconds=float(total_waiting / count),
        total_delay_seconds=float(total_loss),
        throughput_vehicles=float(last_summary_step.arrived),
        mean_stop_count=float(total_stops / count),
        arrived_count=count,
        arrived_transit_buses=buses,
    )
    for number in (
        values.mean_travel_time_seconds,
        values.mean_waiting_time_seconds,
        values.total_delay_seconds,
        values.throughput_vehicles,
        values.mean_stop_count,
    ):
        if not math.isfinite(number) or not 0 <= number <= MAX_METRIC_VALUE:
            raise sumo_failure("OUTPUT_INCONSISTENT")
    return values


def metrics_document(run_id: str, values: RunMetricValues) -> dict[str, object]:
    return {
        "schemaVersion": SCHEMA_VERSION,
        "runId": run_id,
        "meanTravelTimeSeconds": values.mean_travel_time_seconds,
        "meanWaitingTimeSeconds": values.mean_waiting_time_seconds,
        "totalDelaySeconds": values.total_delay_seconds,
        "throughputVehicles": values.throughput_vehicles,
        "meanStopCount": values.mean_stop_count,
    }


def metrics_json(run_id: str, values: RunMetricValues) -> bytes:
    """``canonical_json(RunMetrics) + "\\n"``; the document is validated first."""
    document = metrics_document(run_id, values)
    result = parse_contract("RunMetrics", document)
    if not result.ok:
        raise sumo_failure("OUTPUT_INCONSISTENT")
    assert result.value is not None
    return (canonical_json(to_wire(result.value)) + "\n").encode("utf-8")
