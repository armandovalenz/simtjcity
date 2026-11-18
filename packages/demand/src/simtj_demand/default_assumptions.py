"""Default_Assumptions: the one versioned table behind a default demand (requirement 16.2, D-15).

Every volume of a default synthetic demand comes from ``DEFAULT_ASSUMPTIONS`` and from nothing
else, so the table version answers "where did this number come from?". The values are
**hypotheses** the product owner approved as written on 2026-11-18 (A-16). They are chosen to give
a plausible, uncongested load on a Zona Río sized study area and are not measurements: no
observed traffic count stands behind any of them.

Changing any value requires a new ``assumptionsVersion`` (R-08). ``assumptions_hash`` is the
canonical hash of the table, and a test pins it to the version so an edit without a bump fails.

Pure module: no I/O, no clock, no random source, no environment variable.
"""

from __future__ import annotations

import hashlib
from collections.abc import Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any, Final

from simtj_contracts import DEFAULT_DEMAND_ASSUMPTIONS_VERSION, DEFAULT_DEMAND_SEED
from simtj_contracts.canonical_json import canonical_json

# A road class of the network edge ``type`` that has its own rate (requirement 16.2).
ROAD_CLASSES: Final = ("primary", "secondary", "tertiary")
OTHER_ROAD_CLASS: Final = "other"
# The only Vehicle_Classes of a default demand (requirement 16.8: buses come from transit lines).
DEFAULT_VEHICLE_CLASSES: Final = ("passenger", "truck")


@dataclass(frozen=True)
class DefaultAssumptions:
    """The table. ``rate_per_lane`` is vehicles per hour per lane, by road class."""

    assumptions_version: str
    rate_per_lane: Mapping[str, int]
    gateway_edge_cap: int
    vehicle_class_split: Mapping[str, float]
    through_traffic_share: float
    intrazonal_share: float
    time_profile: Mapping[str, Any]
    seed: int
    trip_budget: int

    def as_document(self) -> dict[str, Any]:
        """The table as a plain JSON-compatible document (the hash input)."""
        return {
            "assumptionsVersion": self.assumptions_version,
            "ratePerLaneVehiclesPerHour": dict(self.rate_per_lane),
            "gatewayEdgeCapVehiclesPerHour": self.gateway_edge_cap,
            "vehicleClassSplit": dict(self.vehicle_class_split),
            "throughTrafficShare": self.through_traffic_share,
            "intrazonalShare": self.intrazonal_share,
            "timeProfile": {
                "timeWindow": dict(self.time_profile["timeWindow"]),
                "sliceSeconds": self.time_profile["sliceSeconds"],
                "sliceShares": list(self.time_profile["sliceShares"]),
            },
            "seed": self.seed,
            "tripBudget": self.trip_budget,
        }


# Hypothesis (A-16, A-18): proposed by the spec, approved by the product owner on 2026-11-18.
DEFAULT_ASSUMPTIONS: Final = DefaultAssumptions(
    assumptions_version=DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
    rate_per_lane=MappingProxyType(
        {"primary": 400, "secondary": 300, "tertiary": 200, OTHER_ROAD_CLASS: 100}
    ),
    gateway_edge_cap=1200,
    vehicle_class_split=MappingProxyType({"passenger": 0.92, "truck": 0.08}),
    through_traffic_share=0.30,
    intrazonal_share=0.15,
    # A-07: 07:00 to 08:00 in four 15-minute slices.
    time_profile=MappingProxyType(
        {
            "timeWindow": MappingProxyType({"startSeconds": 25200, "endSeconds": 28800}),
            "sliceSeconds": 900,
            "sliceShares": (0.20, 0.30, 0.30, 0.20),
        }
    ),
    seed=DEFAULT_DEMAND_SEED,
    # Half of ``maxDemandTrips`` (20000, A-03): leaves room for an Admin to add volume (A-18).
    trip_budget=10_000,
)


def assumptions_hash(assumptions: DefaultAssumptions = DEFAULT_ASSUMPTIONS) -> str:
    """``sha256:`` over the RFC 8785 serialization of the table (R-08)."""
    digest = hashlib.sha256(canonical_json(assumptions.as_document()).encode("utf-8")).hexdigest()
    return f"sha256:{digest}"
