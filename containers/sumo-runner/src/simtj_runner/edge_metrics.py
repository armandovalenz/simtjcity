"""Per-edge metrics from SUMO's ``edgeData`` output (3d-playback A-01, X-02; DC-31).

``edgedata.xml`` holds one ``<interval>`` for the whole run (no ``period``) with one ``<edge>``
per edge a vehicle sampled (``excludeEmpty``). An edge nobody drove on is therefore absent from
``edge-metrics.json``, and the playback Congestion_Layer shows it as "No data" (requirement
5.4): absence is not "0 percent occupied".

Mapping of SUMO attributes to the ``EdgeMetricItem`` fields:

- ``edgeId``: ``edge/@id`` (SUMO's internal junction edges are not written).
- ``meanSpeedMps``: ``edge/@speed``, metres per second, averaged over vehicle-seconds.
- ``meanWaitingTimeSeconds``: ``edge/@waitingTime / (@entered + @departed)``, seconds per vehicle
  that was on the edge.
- ``occupancyPercent``: ``edge/@occupancy`` in percent, capped at 100 (the contract maximum).

``@waitingTime`` is the *sum* of the waiting seconds of every vehicle on the edge, so the mean
divides it by the number of vehicles that were on the edge during the run. Values are parsed
into ``Fraction`` and converted to ``float`` once, rounded to 2 decimals, so equal ``edgedata``
inputs give equal bytes. Items are sorted by ``edgeId``.
"""

from __future__ import annotations

import io
import re
from dataclasses import dataclass
from fractions import Fraction
from typing import Final
from xml.etree import ElementTree as ET  # noqa: S405 - DTDs are refused before parsing

from simtj_contracts import parse_contract
from simtj_contracts._generated.constants import (
    MAX_INDEX_EDGES,
    MAX_METRIC_VALUE,
    MAX_OCCUPANCY_PERCENT,
    MAX_SPEED_MPS,
)
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import to_wire

from simtj_runner.errors import sumo_failure

SCHEMA_VERSION: Final[str] = "1.0.0"
DECIMALS: Final[int] = 2
_DECIMAL: Final[re.Pattern[str]] = re.compile(r"\A[0-9]+(\.[0-9]+)?\Z")


@dataclass(frozen=True)
class EdgeFigures:
    edge_id: str
    mean_speed_mps: float
    mean_waiting_time_seconds: float
    occupancy_percent: float


def _fraction(attributes: dict[str, str], name: str) -> Fraction:
    raw = attributes.get(name)
    if raw is None or _DECIMAL.match(raw) is None:
        raise sumo_failure("OUTPUT_INCONSISTENT")
    return Fraction(raw)


def _rounded(value: Fraction, upper: float) -> float:
    return min(upper, max(0.0, round(float(value), DECIMALS)))


def parse_edgedata(data: bytes) -> list[EdgeFigures]:
    """The figures of every sampled edge, sorted by ``edgeId``. A missing or malformed
    attribute, a duplicate edge or a second interval is ``OUTPUT_INCONSISTENT``."""
    if b"<!DOCTYPE" in data or b"<!ENTITY" in data:
        raise sumo_failure("OUTPUT_INCONSISTENT")
    found: dict[str, EdgeFigures] = {}
    intervals = 0
    try:
        for _event, element in ET.iterparse(io.BytesIO(data), events=("end",)):  # noqa: S314
            if element.tag == "interval":
                intervals += 1
                continue
            if element.tag != "edge":
                continue
            attrs = element.attrib
            edge_id = attrs.get("id", "")
            if not edge_id or edge_id in found:
                raise sumo_failure("OUTPUT_INCONSISTENT")
            vehicles = _fraction(attrs, "entered") + _fraction(attrs, "departed")
            waiting = _fraction(attrs, "waitingTime")
            mean_waiting = waiting / vehicles if vehicles > 0 else Fraction(0)
            found[edge_id] = EdgeFigures(
                edge_id,
                _rounded(_fraction(attrs, "speed"), MAX_SPEED_MPS),
                _rounded(mean_waiting, MAX_METRIC_VALUE),
                _rounded(_fraction(attrs, "occupancy"), MAX_OCCUPANCY_PERCENT),
            )
    except ET.ParseError:
        raise sumo_failure("OUTPUT_INCONSISTENT") from None
    if intervals > 1 or len(found) > MAX_INDEX_EDGES:
        raise sumo_failure("OUTPUT_INCONSISTENT")
    return [found[edge_id] for edge_id in sorted(found)]


def edge_metrics_bytes(network_revision_id: str, figures: list[EdgeFigures]) -> bytes:
    """``canonical_json(EdgeMetrics) + "\\n"``, validated against the contract first."""
    document = {
        "schemaVersion": SCHEMA_VERSION,
        "networkRevisionId": network_revision_id,
        "items": [
            {
                "edgeId": item.edge_id,
                "meanSpeedMps": item.mean_speed_mps,
                "meanWaitingTimeSeconds": item.mean_waiting_time_seconds,
                "occupancyPercent": item.occupancy_percent,
            }
            for item in figures
        ],
    }
    result = parse_contract("EdgeMetrics", document)
    if not result.ok:
        raise sumo_failure("OUTPUT_INCONSISTENT")
    return (canonical_json(to_wire(result.value)) + "\n").encode("utf-8")
