from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import VEHICLE_CLASSES

from simtj_demand.routability import NetGraph, RoutedVehicle, TripRef, check_routability

CLASSES = st.sampled_from(VEHICLE_CLASSES)
CLASS_SETS = st.sets(CLASSES).map(frozenset)


@st.composite
def graphs(draw: st.DrawFn) -> NetGraph:
    count = draw(st.integers(min_value=2, max_value=30))
    names = [f"e{i}" for i in range(count)]
    edge_classes = {name: draw(CLASS_SETS) for name in names}
    pairs = draw(st.sets(st.tuples(st.sampled_from(names), st.sampled_from(names)), max_size=60))
    links = {pair: draw(CLASS_SETS) for pair in pairs}
    return NetGraph(edge_classes=edge_classes, links=links)


def _walk(draw: st.DrawFn, graph: NetGraph, vclass: str, start: str) -> list[str]:
    """A random walk that follows links allowing ``vclass`` for up to five steps."""
    edges = [start]
    for _ in range(draw(st.integers(min_value=0, max_value=5))):
        options = [
            b
            for (a, b), classes in sorted(graph.links.items())
            if a == edges[-1] and vclass in classes and vclass in graph.edge_classes[b]
        ]
        if not options:
            break
        edges.append(draw(st.sampled_from(options)))
    return edges


@st.composite
def cases(draw: st.DrawFn) -> tuple[NetGraph, list[TripRef], list[RoutedVehicle]]:
    graph = draw(graphs())
    names = sorted(graph.edge_classes)
    trips: list[TripRef] = []
    vehicles: list[RoutedVehicle] = []
    for i in range(draw(st.integers(min_value=0, max_value=25))):
        vclass = draw(CLASSES)
        start = draw(st.sampled_from(names))
        walk = _walk(draw, graph, vclass, start)
        trip = TripRef(f"t{i}", vclass, walk[0], walk[-1])
        trips.append(trip)
        mode = draw(
            st.sampled_from(["walk", "omit", "wrong_end", "random", "truncate", "wrong_class"])
        )
        edges = list(walk)
        if mode == "omit":
            continue
        if mode == "wrong_end":
            edges[-1] = draw(st.sampled_from(names))
        elif mode == "random":
            edges = draw(st.lists(st.sampled_from(names), min_size=0, max_size=4))
        elif mode == "truncate":
            edges = edges[:-1]
        vehicle_class = draw(CLASSES) if mode == "wrong_class" else vclass
        vehicles.append(RoutedVehicle(trip.trip_id, vehicle_class, tuple(edges)))
    for j in range(draw(st.integers(min_value=0, max_value=3))):
        vehicles.append(
            RoutedVehicle(f"never-requested-{j}", draw(CLASSES), (draw(st.sampled_from(names)),))
        )
    return graph, trips, vehicles


def _oracle_valid(trip: TripRef, vehicles: list[RoutedVehicle], graph: NetGraph) -> bool:
    for vehicle in vehicles:
        if vehicle.vehicle_id != trip.trip_id or vehicle.vehicle_class != trip.vehicle_class:
            continue
        edges = vehicle.edges
        if not edges or edges[0] != trip.from_edge or edges[-1] != trip.to_edge:
            continue
        if not all(trip.vehicle_class in graph.edge_classes[e] for e in edges):
            continue
        ok = True
        for a, b in zip(edges, edges[1:], strict=False):
            if trip.vehicle_class not in graph.links.get((a, b), frozenset()):
                ok = False
        if ok:
            return True
    return False


@given(case=cases())
def test_property_09_routability_checker_never_loses_a_trip(
    case: tuple[NetGraph, list[TripRef], list[RoutedVehicle]],
) -> None:
    """Feature: synthetic-demand, Property 9: The Routability_Checker never loses a trip.
    Validates: Requirements 4.1, 4.4, 9.5, 14.2, 14.3, 14.4
    """
    graph, trips, vehicles = case
    report = check_routability(trips, vehicles, graph)

    assert report.requested_trips == len(trips)
    assert report.requested_trips == report.routed_trips + report.unroutable_trips
    assert set(report.by_vehicle_class) == set(VEHICLE_CLASSES)
    for vehicle_class in VEHICLE_CLASSES:
        counts = report.by_vehicle_class[vehicle_class]
        assert counts.requested_trips == sum(t.vehicle_class == vehicle_class for t in trips)
        assert counts.requested_trips == counts.routed_trips + counts.unroutable_trips
    assert (
        sum(c.unroutable_trips for c in report.by_vehicle_class.values()) == report.unroutable_trips
    )

    expected = sorted(t.trip_id for t in trips if not _oracle_valid(t, vehicles, graph))
    assert list(report.unroutable_trip_ids) == expected
    assert report.unroutable_trips == len(expected)
