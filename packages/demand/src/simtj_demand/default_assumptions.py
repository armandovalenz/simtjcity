"""Default_Assumptions: the one versioned table behind a default demand (requirement 16.2, D-15).

Every volume of a default synthetic demand comes from ``DEFAULT_ASSUMPTIONS`` and from nothing
else, so the table version answers "where did this number come from?". The values are
**hypotheses** the product owner approved as written on 2026-11-18 (A-16). They are chosen to give
a plausible, uncongested load on a Zona Río sized study area and are not measurements: no
observed traffic count stands behind any of them.

Changing any value requires a new ``assumptionsVersion`` (R-08). ``DEFAULT_ASSUMPTIONS`` is a
mapping keyed by ``assumptionsVersion`` and holds every published version side by side:
``default-demand-1.0.0`` (passenger 0.92, truck 0.08) stays byte-for-byte as approved so that a
rebuild reproduces the same bytes, and ``default-demand-1.1.0`` (passenger 0.87, motorcycle 0.05,
truck 0.08, 3d-sumo-scene Requirement 14) adds motorcycles. ``assumptions_hash`` is the canonical
hash of one row, and a test pins each row to its version so an edit without a bump fails.
The rows are keyed by literal version strings, never by the Contract constants, so the current
default version can move without changing what a published version means.

Pure module: no I/O, no clock, no random source, no environment variable.
"""

from __future__ import annotations

import dataclasses
import hashlib
from collections.abc import Mapping
from dataclasses import dataclass
from fractions import Fraction
from types import MappingProxyType
from typing import Any, Final

from simtj_contracts import DEFAULT_DEMAND_ASSUMPTIONS_VERSION, DEFAULT_DEMAND_SEED
from simtj_contracts.canonical_json import canonical_json

from simtj_demand.errors import BuilderError

# A road class of the network edge ``type`` that has its own rate (requirement 16.2).
ROAD_CLASSES: Final = ("primary", "secondary", "tertiary")
OTHER_ROAD_CLASS: Final = "other"
# The Vehicle_Classes of ``default-demand-1.0.0`` (requirement 16.8: buses come from transit lines).
DEFAULT_VEHICLE_CLASSES: Final = ("passenger", "truck")
# The Vehicle_Classes of ``default-demand-1.1.0``, in tie-break order (3d-sumo-scene 14.4, 14.5).
CLASSES_1_1_0: Final = ("passenger", "motorcycle", "truck")
VERSION_1_0_0: Final = "default-demand-1.0.0"
VERSION_1_1_0: Final = "default-demand-1.1.0"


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

    @property
    def vehicle_classes(self) -> tuple[str, ...]:
        """The Vehicle_Classes of this table, in split order (the tie-break order)."""
        return tuple(self.vehicle_class_split)

    def split_permille(self) -> tuple[int, ...]:
        """The class split in whole per mille, in ``vehicle_classes`` order (exact decimals)."""
        permille = [Fraction(repr(share)) * 1000 for share in self.vehicle_class_split.values()]
        if any(p.denominator != 1 for p in permille) or sum(permille) != 1000:
            raise BuilderError("INTERNAL_ERROR")
        return tuple(int(p) for p in permille)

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


_TIME_PROFILE: Final = MappingProxyType(
    {
        "timeWindow": MappingProxyType({"startSeconds": 25200, "endSeconds": 28800}),
        "sliceSeconds": 900,
        "sliceShares": (0.20, 0.30, 0.30, 0.20),
    }
)

# Hypothesis (A-16, A-18): proposed by the spec, approved by the product owner on 2026-11-18.
# Never edit this row: a change is a new version (R-08).
ASSUMPTIONS_1_0_0: Final = DefaultAssumptions(
    assumptions_version=VERSION_1_0_0,
    rate_per_lane=MappingProxyType(
        {"primary": 400, "secondary": 300, "tertiary": 200, OTHER_ROAD_CLASS: 100}
    ),
    gateway_edge_cap=1200,
    vehicle_class_split=MappingProxyType({"passenger": 0.92, "truck": 0.08}),
    through_traffic_share=0.30,
    intrazonal_share=0.15,
    # A-07: 07:00 to 08:00 in four 15-minute slices.
    time_profile=_TIME_PROFILE,
    seed=DEFAULT_DEMAND_SEED,
    # Half of ``maxDemandTrips`` (20000, A-03): leaves room for an Admin to add volume (A-18).
    trip_budget=10_000,
)

# Hypothesis (3d-sumo-scene Requirement 14, D-15 successor): split 870/50/80 per mille for
# passenger/motorcycle/truck. The motorcycle share (50) is taken from the passenger share (920 to
# 870); every other value is as in 1.0.0. Not a measurement.
ASSUMPTIONS_1_1_0: Final = dataclasses.replace(
    ASSUMPTIONS_1_0_0,
    assumptions_version=VERSION_1_1_0,
    vehicle_class_split=MappingProxyType({"passenger": 0.87, "motorcycle": 0.05, "truck": 0.08}),
)

DEFAULT_ASSUMPTIONS: Final[Mapping[str, DefaultAssumptions]] = MappingProxyType(
    {VERSION_1_0_0: ASSUMPTIONS_1_0_0, VERSION_1_1_0: ASSUMPTIONS_1_1_0}
)


def assumptions_for(version: str) -> DefaultAssumptions:
    """The table row of ``version``. An unknown version is a bug in the caller, not user input."""
    try:
        return DEFAULT_ASSUMPTIONS[version]
    except KeyError:
        raise BuilderError("INTERNAL_ERROR") from None


def current_assumptions() -> DefaultAssumptions:
    """The row the Contract constant ``DEFAULT_DEMAND_ASSUMPTIONS_VERSION`` currently names."""
    return assumptions_for(DEFAULT_DEMAND_ASSUMPTIONS_VERSION)


def assumptions_hash(assumptions: DefaultAssumptions) -> str:
    """``sha256:`` over the RFC 8785 serialization of the table (R-08)."""
    digest = hashlib.sha256(canonical_json(assumptions.as_document()).encode("utf-8")).hexdigest()
    return f"sha256:{digest}"
