"""Pure Hypothesis strategies for the synthetic-demand property tests (test support, not exported).

No SUMO dependency. ``valid_demand_cases()`` yields a ``DemandRequest`` and its ``ZoneIndex``
that pass semantic checks 1 to 14 with the default Limits_Parameters (A-03). Volumes are
synthetic assumptions, never observed data.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from fractions import Fraction

from hypothesis import strategies as st
from simtj_contracts import MAX_ZONES, DemandRequest, TrafficInput

from simtj_demand.zones import ZoneIndex, ZoneRecord, effective_zones

# A-03 defaults, mirrored here because strategies must not import orchestration code.
MAX_DEMAND_TRIPS = 20_000
MAX_DEMAND_WINDOW_SECONDS = 7_200
# Vehicle classes the pure generator uses: never ``bus`` (not a class) or ``bicycle`` (SD-14, off).
GENERATED_CLASSES = ("passenger", "taxi", "motorcycle", "delivery", "truck", "trailer", "coach")

PROJECT_ID = "prj-test"
NETWORK_REVISION_ID = "net-fixture-zona-rio-v1"
ZONE_SET_REVISION_ID = "zones-test"

_MAX_CELLS = 20
_MAX_VPH = 500  # 20 cells x 500 vph x 2 h = 20,000 = MAX_DEMAND_TRIPS


@st.composite
def zone_indexes(draw: st.DrawFn, max_zones: int = 6) -> ZoneIndex:
    """1 to ``max_zones`` zones, at least one Internal_Zone, each with a source or a sink."""
    count = draw(st.integers(min_value=1, max_value=max_zones))
    internal_flags = [True] + [draw(st.booleans()) for _ in range(count - 1)]
    zones: dict[str, ZoneRecord] = {}
    for z, internal in enumerate(internal_flags):
        zone_id = f"zone-{z:02d}"
        pool = [f"{'i' if internal else 'g'}{z:02d}e{k}" for k in range(draw(st.integers(1, 4)))]
        if internal:
            sources = draw(st.sets(st.sampled_from(pool), min_size=1))
            sinks = draw(st.sets(st.sampled_from(pool), min_size=1))
            gateways: frozenset[str] = frozenset()
        else:
            gateways = frozenset(pool)
            sources = draw(st.sets(st.sampled_from(pool)))
            sinks = draw(st.sets(st.sampled_from(pool), min_size=0 if sources else 1))
        zones[zone_id] = ZoneRecord(
            zone_id=zone_id,
            kind="INTERNAL" if internal else "SURROUNDING",
            gateway_edge_ids=gateways,
            source_edge_ids=frozenset(sources),
            sink_edge_ids=frozenset(sinks),
        )
    return ZoneIndex(zones=zones)


@st.composite
def traffic_inputs_for(draw: st.DrawFn, index: ZoneIndex) -> list[TrafficInput]:
    """Traffic_Inputs on gateway edges of Surrounding_Zones; one input per edge at most."""
    inputs: list[TrafficInput] = []
    for zone in index.zones.values():
        if zone.kind != "SURROUNDING":
            continue
        for edge_id in sorted(zone.gateway_edge_ids):
            if draw(st.booleans()):
                direction = draw(st.sampled_from(("SOURCE", "SINK", "BOTH")))
                inputs.append(
                    TrafficInput.model_validate(
                        {"zoneId": zone.zone_id, "edgeId": edge_id, "direction": direction}
                    )
                )
    return draw(st.permutations(inputs))


@st.composite
def _time_profiles(draw: st.DrawFn) -> dict[str, object]:
    window = draw(st.sampled_from((3600, 7200)))
    slice_counts = [n for n in range(1, 9) if window % n == 0 and (window // n) % 60 == 0]
    slices = draw(st.sampled_from(slice_counts))
    start = 60 * draw(st.integers(min_value=0, max_value=(86_400 - window) // 60))
    weights = draw(st.lists(st.integers(0, 20), min_size=slices, max_size=slices))
    if sum(weights) == 0:
        weights[draw(st.integers(0, slices - 1))] = 1
    total = sum(weights)
    return {
        "timeWindow": {"startSeconds": start, "endSeconds": start + window},
        "sliceSeconds": window // slices,
        "sliceShares": [float(Fraction(w, total)) for w in weights],
    }


@st.composite
def valid_demand_cases(draw: st.DrawFn) -> tuple[DemandRequest, ZoneIndex]:
    """A ``DemandRequest`` and its ``ZoneIndex`` that pass checks 1 to 14."""
    index = draw(zone_indexes())
    inputs = draw(traffic_inputs_for(index))
    effective = effective_zones(index, inputs)
    origins = sorted(z for z, e in effective.items() if e.sources)
    destinations = sorted(z for z, e in effective.items() if e.sinks)
    pairs = [
        (o, d)
        for o in origins
        for d in destinations
        if not (o == d and index.zones[o].kind == "SURROUNDING")
    ]
    # An Internal_Zone always has a source and a sink, so ``pairs`` is never empty.
    keys = draw(
        st.lists(
            st.tuples(st.sampled_from(pairs), st.sampled_from(GENERATED_CLASSES)),
            min_size=1,
            max_size=_MAX_CELLS,
            unique=True,
        )
    )
    cells = [
        {
            "originZoneId": o,
            "destinationZoneId": d,
            "vehicleClass": vehicle_class,
            "vehiclesPerHour": draw(st.integers(0, _MAX_VPH)),
        }
        for (o, d), vehicle_class in keys
    ]
    request = DemandRequest.model_validate(
        {
            "schemaVersion": "1.0.0",
            "projectId": PROJECT_ID,
            "networkRevisionId": NETWORK_REVISION_ID,
            "zoneSetRevisionId": ZONE_SET_REVISION_ID,
            "seed": draw(st.integers(0, 2_147_483_647)),
            "timeProfile": draw(_time_profiles()),
            "trafficInputs": [t.model_dump(by_alias=True) for t in inputs],
            "odMatrix": cells,
        }
    )
    return request, index


# --- SUMO properties (test support; the caller supplies the fixture network's edges) -------------

PBT_SUMO_MAX_TRIPS = 40
_SUMO_MAX_CELLS = 12
_SUMO_MAX_CLASSES = 3
_HEAVY = ("truck", "trailer")
SUMO_NETWORK_REVISION_ID = "net-fixture-zona-rio-v1"


@dataclass(frozen=True)
class SumoDemandCase:
    request: DemandRequest
    index: ZoneIndex
    effective: dict


@st.composite
def sumo_demand_cases(
    draw: st.DrawFn, internal_edges: Sequence[str], boundary_edges: Sequence[str]
) -> SumoDemandCase:
    """A case for the SUMO properties, within the bounds of design "Shared generator".

    Internal_Zones draw sources and sinks from ``internal_edges``; Surrounding_Zones draw
    Gateway_Edges from ``boundary_edges`` (each edge used by one zone at most). At most 12
    non-zero cells over at most 3 classes (never ``bus`` or ``bicycle``), ``truck`` or
    ``trailer`` in about half the cases or more, and 1 to ``PBT_SUMO_MAX_TRIPS`` trips.
    """
    internal_pool = list(internal_edges)
    boundary_pool = list(boundary_edges)
    count = draw(st.integers(min_value=1, max_value=MAX_ZONES))
    flags = [True] + [draw(st.booleans()) for _ in range(count - 1)]
    zones: dict[str, ZoneRecord] = {}
    used_gateways: set[str] = set()
    for z, internal in enumerate(flags):
        zone_id = f"zone-{z:02d}"
        if internal:
            sources = draw(st.sets(st.sampled_from(internal_pool), min_size=1, max_size=4))
            sinks = draw(st.sets(st.sampled_from(internal_pool), min_size=1, max_size=4))
            gateways: set[str] = set()
        else:
            free = [e for e in boundary_pool if e not in used_gateways]
            if not free:
                internal, flags[z] = True, True
                sources = draw(st.sets(st.sampled_from(internal_pool), min_size=1, max_size=4))
                sinks = draw(st.sets(st.sampled_from(internal_pool), min_size=1, max_size=4))
                gateways = set()
            else:
                gateways = draw(st.sets(st.sampled_from(free), min_size=1, max_size=3))
                used_gateways |= gateways
                sources, sinks = set(), set()
        zones[zone_id] = ZoneRecord(
            zone_id=zone_id,
            kind="INTERNAL" if internal else "SURROUNDING",
            gateway_edge_ids=frozenset(gateways),
            source_edge_ids=frozenset(sources),
            sink_edge_ids=frozenset(sinks),
        )
    index = ZoneIndex(zones=zones)
    inputs: list[TrafficInput] = []
    for zone in zones.values():
        for edge_id in sorted(zone.gateway_edge_ids):
            direction = draw(st.sampled_from(("SOURCE", "SINK", "BOTH")))
            inputs.append(
                TrafficInput.model_validate(
                    {"zoneId": zone.zone_id, "edgeId": edge_id, "direction": direction}
                )
            )
    effective = effective_zones(index, inputs)
    origins = sorted(z for z, e in effective.items() if e.sources)
    destinations = sorted(z for z, e in effective.items() if e.sinks)
    pairs = [
        (o, d)
        for o in origins
        for d in destinations
        if not (o == d and zones[o].kind == "SURROUNDING")
    ]
    heavy = draw(st.booleans())
    others = [c for c in GENERATED_CLASSES if c not in _HEAVY]
    classes = list(
        draw(st.lists(st.sampled_from(others), min_size=1, max_size=_SUMO_MAX_CLASSES, unique=True))
    )
    if heavy:
        classes[0] = draw(st.sampled_from(_HEAVY))
    keys = draw(
        st.lists(
            st.tuples(st.sampled_from(pairs), st.sampled_from(sorted(set(classes)))),
            min_size=1,
            max_size=_SUMO_MAX_CELLS,
            unique=True,
        )
    )
    profile = draw(_time_profiles())
    window = profile["timeWindow"]
    hours = (window["endSeconds"] - window["startSeconds"]) // 3600  # type: ignore[index]
    cap = max(1, PBT_SUMO_MAX_TRIPS // (len(keys) * hours))
    cells = [
        {
            "originZoneId": o,
            "destinationZoneId": d,
            "vehicleClass": vehicle_class,
            "vehiclesPerHour": draw(st.integers(1, cap)),
        }
        for (o, d), vehicle_class in keys
    ]
    request = DemandRequest.model_validate(
        {
            "schemaVersion": "1.0.0",
            "projectId": PROJECT_ID,
            "networkRevisionId": SUMO_NETWORK_REVISION_ID,
            "zoneSetRevisionId": ZONE_SET_REVISION_ID,
            "seed": draw(st.integers(0, 2_147_483_647)),
            "timeProfile": profile,
            "trafficInputs": [t.model_dump(by_alias=True) for t in inputs],
            "odMatrix": cells,
        }
    )
    return SumoDemandCase(request=request, index=index, effective=effective)
