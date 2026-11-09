"""Outcome gate after routing (design "Outcome", SD-9, requirements 4.3, 4.4, 4.6)."""

from __future__ import annotations

from fractions import Fraction
from typing import Protocol

from simtj_contracts import VEHICLE_CLASSES
from simtj_contracts._generated.constants import MAX_UNROUTABLE_TRIP_IDS

from simtj_demand.errors import BuilderError
from simtj_demand.routability import RoutabilityReport


class _FractionLimit(Protocol):
    @property
    def max_unroutable_fraction(self) -> float: ...


def decide_outcome(report: RoutabilityReport, limits: _FractionLimit) -> BuilderError | None:
    """``DEMAND_EMPTY`` first, then ``DEMAND_UNROUTABLE_THRESHOLD``, otherwise ``None``.

    Exact rationals are used, so a fraction exactly at the limit passes (4.4 "within").
    More unroutable trips than ``MAX_UNROUTABLE_TRIP_IDS`` also fails, because the manifest cannot
    list their IDs. ``details.byVehicleClass`` holds the unroutable count of each class.
    """
    if report.routed_trips == 0:
        return BuilderError("DEMAND_EMPTY")
    over_fraction = Fraction(report.unroutable_trips, report.requested_trips) > Fraction(
        str(limits.max_unroutable_fraction)
    )
    if over_fraction or report.unroutable_trips > MAX_UNROUTABLE_TRIP_IDS:
        return BuilderError(
            "DEMAND_UNROUTABLE_THRESHOLD",
            details={
                "totalTrips": report.requested_trips,
                "byVehicleClass": {
                    vehicle_class: report.by_vehicle_class[vehicle_class].unroutable_trips
                    for vehicle_class in VEHICLE_CLASSES
                },
            },
        )
    return None
