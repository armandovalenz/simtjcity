"""``build_default_request`` (task 17.3; requirements 16.1 and 16.3 to 16.9, 16.12).

The network is a small labeled FAKE (``FakeNet``): lanes and edge types only, which is all the
function reads (A-17). Volumes are synthetic assumptions, never observed traffic.
"""

from __future__ import annotations

import dataclasses
from dataclasses import dataclass
from typing import Any

import pytest
from simtj_contracts import DefaultDemandInputs
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import to_wire

from simtj_demand.default_assumptions import (
    ASSUMPTIONS_1_0_0,
    ASSUMPTIONS_1_1_0,
    VERSION_1_1_0,
)
from simtj_demand.default_request import (
    build_default_request,
    default_request_bytes,
    gateway_capacity,
    road_class,
)
from simtj_demand.errors import BuilderError

PROJECT = "prj-test"


@dataclass(frozen=True)
class FakeLane:
    """FAKE lane: a set of allowed classes."""

    allowed: frozenset[str]

    def allows(self, vclass: str) -> bool:
        return vclass in self.allowed


@dataclass(frozen=True)
class FakeEdge:
    """FAKE edge: a ``type`` string and lanes."""

    type: str
    lanes: tuple[FakeLane, ...]

    def getType(self) -> str:  # noqa: N802 - sumolib spelling
        return self.type

    def getLanes(self) -> list[FakeLane]:  # noqa: N802
        return list(self.lanes)


class FakeNet:
    """FAKE network (a mapping of edges); never a real SUMO network."""

    def __init__(self, edges: dict[str, FakeEdge]) -> None:
        self.edges = edges

    def hasEdge(self, edge_id: str) -> bool:  # noqa: N802
        return edge_id in self.edges

    def getEdge(self, edge_id: str) -> FakeEdge:  # noqa: N802
        return self.edges[edge_id]


CAR = FakeLane(frozenset({"passenger", "truck"}))
BIKE = FakeLane(frozenset({"bicycle"}))


def edge(kind: str, lanes: int = 1) -> FakeEdge:
    return FakeEdge(kind, tuple(CAR for _ in range(lanes)))


def inputs(
    *gateways: tuple[str, str, str], version: str = ASSUMPTIONS_1_0_0.assumptions_version
) -> DefaultDemandInputs:
    """``DefaultDemandInputs`` from ``(zoneId, edgeId, direction)`` triples."""
    return DefaultDemandInputs.model_validate(
        {
            "schemaVersion": "1.0.0",
            "networkRevisionId": "net-test",
            "zoneSetRevisionId": "zones-test",
            "assumptionsVersion": version,
            "internalZoneId": "zone-internal",
            "gatewayEdges": [{"zoneId": z, "edgeId": e, "direction": d} for z, e, d in gateways],
        }
    )


WORKED_NET = FakeNet(
    {
        "a1": edge("highway.primary", 2),  # 2 x 400 = 800
        "a2": edge("highway.secondary", 1),  # 1 x 300 = 300
        "b1": edge("highway.tertiary", 2),  # 2 x 200 = 400
    }
)
WORKED = inputs(
    ("zone-gw-a", "a1", "IN"),
    ("zone-gw-a", "a2", "OUT"),
    ("zone-gw-b", "b1", "BOTH"),
)

# Worked by hand from requirement 16.6 (through 0.30, intrazonal 0.15): total source 1200,
# total sink 700; pair volumes in vehicles per hour, then the 0.92 / 0.08 largest-remainder split.
WORKED_PAIRS = {
    ("zone-gw-a", "zone-gw-b"): (221, 19),  # 240
    ("zone-gw-a", "zone-internal"): (515, 45),  # 560
    ("zone-gw-b", "zone-gw-a"): (110, 10),  # 120
    ("zone-gw-b", "zone-internal"): (258, 22),  # 280
    ("zone-internal", "zone-gw-a"): (331, 29),  # 360
    ("zone-internal", "zone-gw-b"): (442, 38),  # 480
    ("zone-internal", "zone-internal"): (166, 14),  # 180
}


def cells_of(wire: dict[str, Any]) -> dict[tuple[str, str, str], int]:
    return {
        (c["originZoneId"], c["destinationZoneId"], c["vehicleClass"]): c["vehiclesPerHour"]
        for c in wire["odMatrix"]
    }


@pytest.mark.parametrize(
    ("edge_type", "expected"),
    [
        ("highway.primary", "primary"),
        ("highway.secondary", "secondary"),
        ("highway.tertiary", "tertiary"),
        ("highway.primary|railway.tram", "primary"),
        ("highway.primary_link", "other"),
        ("highway.trunk", "other"),
        ("highway.residential", "other"),
        ("", "other"),
        (None, "other"),
    ],
)
def test_road_class_reads_the_edge_type(edge_type: str | None, expected: str) -> None:
    assert road_class(edge_type) == expected


@pytest.mark.parametrize(
    ("kind", "lanes", "capacity"),
    [
        ("highway.primary", 2, 800),
        ("highway.secondary", 4, 1200),  # 4 x 300 equals the cap
        ("highway.primary", 6, 1200),  # 6 x 400 = 2400 is capped
        ("highway.residential", 3, 300),  # "every other type"
        ("", 1, 100),  # a missing type is "every other type"
    ],
)
def test_gateway_capacity_is_the_lesser_of_cap_and_lanes_times_rate(
    kind: str, lanes: int, capacity: int
) -> None:
    net = FakeNet({"e": edge(kind, lanes)})
    assert gateway_capacity(net, "e", ASSUMPTIONS_1_0_0) == capacity


def test_only_lanes_that_allow_passenger_count() -> None:
    mixed = FakeEdge("highway.primary", (CAR, BIKE, CAR))
    assert gateway_capacity(FakeNet({"e": mixed}), "e", ASSUMPTIONS_1_0_0) == 800


def test_worked_example_pair_volumes_and_class_split() -> None:
    build = build_default_request(WORKED_NET, WORKED, project_id=PROJECT)
    wire = to_wire(build.request)
    expected = {
        (o, d, c): v
        for (o, d), (passenger, truck) in WORKED_PAIRS.items()
        for c, v in (("passenger", passenger), ("truck", truck))
    }
    assert cells_of(wire) == expected
    assert build.profile["budgetScale"] == 1.0  # 2,220 trips fit the 10,000 budget
    assert build.profile["gatewayEdgeCount"] == 3
    assert build.profile["excludedGatewayEdges"] == 0
    assert build.profile["gatewayCapacities"] == [
        {"edgeId": "a1", "capacityVehiclesPerHour": 800},
        {"edgeId": "a2", "capacityVehiclesPerHour": 300},
        {"edgeId": "b1", "capacityVehiclesPerHour": 400},
    ]
    assert wire["trafficInputs"] == [
        {"zoneId": "zone-gw-a", "edgeId": "a1", "direction": "SOURCE"},
        {"zoneId": "zone-gw-a", "edgeId": "a2", "direction": "SINK"},
        {"zoneId": "zone-gw-b", "edgeId": "b1", "direction": "BOTH"},
    ]
    assert wire["seed"] == 42
    assert wire["timeProfile"]["timeWindow"] == {"startSeconds": 25200, "endSeconds": 28800}


def test_no_bus_or_other_class_cell_is_emitted() -> None:
    wire = to_wire(build_default_request(WORKED_NET, WORKED, project_id=PROJECT).request)
    assert {c["vehicleClass"] for c in wire["odMatrix"]} == {"passenger", "truck"}


def test_cells_and_inputs_are_sorted() -> None:
    wire = to_wire(build_default_request(WORKED_NET, WORKED, project_id=PROJECT).request)
    keys = [
        (c["originZoneId"], c["destinationZoneId"], c["vehicleClass"]) for c in wire["odMatrix"]
    ]
    assert keys == sorted(keys)
    ti = [(t["zoneId"], t["edgeId"]) for t in wire["trafficInputs"]]
    assert ti == sorted(ti)


def test_budget_scaling_floors_every_volume_and_records_the_scale() -> None:
    small = dataclasses.replace(ASSUMPTIONS_1_0_0, trip_budget=1000)
    build = build_default_request(WORKED_NET, WORKED, small, project_id=PROJECT)
    unscaled = {
        (o, d, c): v
        for (o, d), (p, t) in WORKED_PAIRS.items()
        for c, v in (("passenger", p), ("truck", t))
    }
    total = sum(unscaled.values())  # one hour: trips equal vehicles per hour
    assert total == 2220
    expected = {k: v * 1000 // total for k, v in unscaled.items() if v * 1000 // total > 0}
    got = cells_of(to_wire(build.request))
    assert got == expected
    assert sum(got.values()) <= 1000
    assert build.profile["budgetScale"] == pytest.approx(1000 / 2220)
    assert all(got[k] <= unscaled[k] for k in got)


def test_scaling_omits_cells_that_reach_zero() -> None:
    tiny = dataclasses.replace(ASSUMPTIONS_1_0_0, trip_budget=60)
    got = cells_of(
        to_wire(build_default_request(WORKED_NET, WORKED, tiny, project_id=PROJECT).request)
    )
    assert got
    assert all(v >= 1 for v in got.values())
    assert ("zone-gw-a", "zone-gw-b", "truck") not in got  # 19 * 60 // 2220 == 0


def test_gateway_edges_that_cannot_carry_passenger_are_excluded_and_counted() -> None:
    net = FakeNet(
        {
            "ok-in": edge("highway.primary", 1),
            "ok-out": edge("highway.primary", 1),
            "bike": FakeEdge("highway.cycleway", (BIKE,)),
        }
    )
    build = build_default_request(
        net,
        inputs(
            ("zone-gw-a", "ok-in", "IN"),
            ("zone-gw-a", "ok-out", "OUT"),
            ("zone-gw-a", "bike", "BOTH"),
            ("zone-gw-a", "ghost", "BOTH"),
        ),
        project_id=PROJECT,
    )
    assert build.profile["gatewayEdgeCount"] == 4
    assert build.profile["excludedGatewayEdges"] == 2
    assert [c["edgeId"] for c in build.profile["gatewayCapacities"]] == ["ok-in", "ok-out"]
    assert {t.edge_id for t in build.request.traffic_inputs} == {"ok-in", "ok-out"}


@pytest.mark.parametrize(
    "gateways",
    [
        (),
        (("zone-gw-a", "e1", "IN"),),  # a source but no sink
        (("zone-gw-a", "e1", "OUT"),),  # a sink but no source
        (("zone-gw-a", "e1", "IN"), ("zone-gw-a", "ghost", "OUT")),  # the only sink is excluded
    ],
)
def test_no_source_or_no_sink_fails_with_default_demand_no_gateways(
    gateways: tuple[tuple[str, str, str], ...],
) -> None:
    net = FakeNet({"e1": edge("highway.primary", 1)})
    with pytest.raises(BuilderError) as caught:
        build_default_request(net, inputs(*gateways), project_id=PROJECT)
    assert caught.value.code == "DEFAULT_DEMAND_NO_GATEWAYS"


def test_a_single_both_edge_is_enough() -> None:
    net = FakeNet({"e1": edge("highway.primary", 1)})
    build = build_default_request(net, inputs(("zone-gw-a", "e1", "BOTH")), project_id=PROJECT)
    assert build.request.od_matrix  # internal <-> surrounding and intrazonal volumes exist


def test_an_assumptions_version_the_table_does_not_know_is_refused() -> None:
    other = dataclasses.replace(ASSUMPTIONS_1_0_0, assumptions_version="default-demand-9.9.9")
    with pytest.raises(BuilderError) as caught:
        build_default_request(WORKED_NET, WORKED, other, project_id=PROJECT)
    assert caught.value.code == "INTERNAL_ERROR"


def test_same_inputs_give_byte_identical_requests_and_input_order_does_not_matter() -> None:
    first = build_default_request(WORKED_NET, WORKED, project_id=PROJECT)
    shuffled = inputs(
        ("zone-gw-b", "b1", "BOTH"), ("zone-gw-a", "a2", "OUT"), ("zone-gw-a", "a1", "IN")
    )
    second = build_default_request(WORKED_NET, shuffled, project_id=PROJECT)
    assert default_request_bytes(first) == default_request_bytes(second)
    assert canonical_json(first.profile) == canonical_json(second.profile)


# --- default-demand-1.1.0 (3d-sumo-scene Requirement 14) -----------------------------------------
WORKED_1_1_0 = inputs(
    ("zone-gw-a", "a1", "IN"),
    ("zone-gw-a", "a2", "OUT"),
    ("zone-gw-b", "b1", "BOTH"),
    version=VERSION_1_1_0,
)
# The same pair volumes as WORKED_PAIRS (240, 560, ...), split 870/50/80 per mille by largest
# remainder and worked by hand: (passenger, motorcycle, truck).
WORKED_PAIRS_1_1_0 = {
    ("zone-gw-a", "zone-gw-b"): (209, 12, 19),  # 240
    ("zone-gw-a", "zone-internal"): (487, 28, 45),  # 560
    ("zone-gw-b", "zone-gw-a"): (104, 6, 10),  # 120
    ("zone-gw-b", "zone-internal"): (244, 14, 22),  # 280
    ("zone-internal", "zone-gw-a"): (313, 18, 29),  # 360
    ("zone-internal", "zone-gw-b"): (418, 24, 38),  # 480
    ("zone-internal", "zone-internal"): (157, 9, 14),  # 180
}


def test_1_1_0_worked_example_splits_pair_volumes_three_ways() -> None:
    build = build_default_request(WORKED_NET, WORKED_1_1_0, project_id=PROJECT)
    wire = to_wire(build.request)
    expected = {
        (o, d, c): v
        for (o, d), counts in WORKED_PAIRS_1_1_0.items()
        for c, v in zip(("passenger", "motorcycle", "truck"), counts, strict=True)
    }
    assert cells_of(wire) == expected
    for (origin, destination), counts in WORKED_PAIRS_1_1_0.items():
        pair_total = sum(
            v for (o, d, _c), v in cells_of(wire).items() if (o, d) == (origin, destination)
        )
        assert pair_total == sum(counts)
    assert {c["vehicleClass"] for c in wire["odMatrix"]} == {"passenger", "motorcycle", "truck"}
    assert build.profile["budgetScale"] == 1.0


def test_1_1_0_profile_records_the_split_and_the_motorcycle_volume() -> None:
    profile = build_default_request(WORKED_NET, WORKED_1_1_0, project_id=PROJECT).profile
    assert profile["vehicleClassSplit"] == {"passenger": 0.87, "motorcycle": 0.05, "truck": 0.08}
    assert profile["motorcycleVehiclesPerHour"] == sum(c[1] for c in WORKED_PAIRS_1_1_0.values())
    assert profile["motorcycleVehiclesPerHour"] == 111
    # Every other profile value is as in 1.0.0.
    old = build_default_request(WORKED_NET, WORKED, project_id=PROJECT).profile
    for key in old:
        if key != "vehicleClassSplit":
            assert profile[key] == old[key], key
    assert "motorcycleVehiclesPerHour" not in old


def test_1_1_0_cells_use_the_motorcycle_vtype_and_no_other_class() -> None:
    from simtj_contracts import VTYPE_DEFAULTS

    wire = to_wire(build_default_request(WORKED_NET, WORKED_1_1_0, project_id=PROJECT).request)
    assert {c["vehicleClass"] for c in wire["odMatrix"]} <= {"passenger", "motorcycle", "truck"}
    assert "motorcycle" in VTYPE_DEFAULTS  # the vType the build writes is the contract default


def test_1_0_0_request_bytes_do_not_depend_on_the_1_1_0_row() -> None:
    explicit = build_default_request(WORKED_NET, WORKED, ASSUMPTIONS_1_0_0, project_id=PROJECT)
    by_version = build_default_request(WORKED_NET, WORKED, project_id=PROJECT)
    assert default_request_bytes(explicit) == default_request_bytes(by_version)
    assert "motorcycle" not in default_request_bytes(by_version).decode()


def test_1_1_0_table_is_read_by_the_version_the_inputs_name() -> None:
    explicit = build_default_request(
        WORKED_NET, WORKED_1_1_0, ASSUMPTIONS_1_1_0, project_id=PROJECT
    )
    by_version = build_default_request(WORKED_NET, WORKED_1_1_0, project_id=PROJECT)
    assert default_request_bytes(explicit) == default_request_bytes(by_version)
    with pytest.raises(BuilderError) as caught:  # 1.1.0 inputs with the 1.0.0 row
        build_default_request(WORKED_NET, WORKED_1_1_0, ASSUMPTIONS_1_0_0, project_id=PROJECT)
    assert caught.value.code == "INTERNAL_ERROR"


def test_1_1_0_budget_scaling_keeps_class_cells_within_their_unscaled_volume() -> None:
    small = dataclasses.replace(ASSUMPTIONS_1_1_0, trip_budget=500)
    full = build_default_request(WORKED_NET, WORKED_1_1_0, project_id=PROJECT)
    scaled = build_default_request(WORKED_NET, WORKED_1_1_0, small, project_id=PROJECT)
    assert scaled.profile["budgetScale"] < 1.0
    unscaled = cells_of(to_wire(full.request))
    for key, volume in cells_of(to_wire(scaled.request)).items():
        assert 1 <= volume <= unscaled[key]


def test_unroutable_motorcycles_alone_can_cross_the_threshold() -> None:
    """3d-sumo-scene 14.9: motorcycle trips count against the limit as any class."""
    from simtj_contracts import VEHICLE_CLASSES

    from simtj_demand.limits import local_limits
    from simtj_demand.outcome import decide_outcome
    from simtj_demand.routability import ClassCounts, RoutabilityReport

    counts = {c: ClassCounts(0, 0, 0) for c in VEHICLE_CLASSES}
    counts["passenger"] = ClassCounts(900, 900, 0)
    counts["motorcycle"] = ClassCounts(100, 70, 30)  # 3% of 1000 trips, limit 2%
    report = RoutabilityReport(1000, 970, 30, counts, tuple(f"motorcycle_{k}" for k in range(30)))
    error = decide_outcome(report, local_limits())
    assert error is not None and error.code == "DEMAND_UNROUTABLE_THRESHOLD"
    assert error.details["byVehicleClass"]["motorcycle"] == 30  # type: ignore[index]
