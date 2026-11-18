"""Quality gates of settings 1.3.0 (``quality.py``), pure and over ``NetModel``.

Validates: Requirement 9.10 (network quality gates). Each gate has a happy path, a failing case
with the documented reason, and a property test where the logic is pure.
"""

from __future__ import annotations

import itertools
from dataclasses import replace

from hypothesis import given
from hypothesis import strategies as st

from simtj_geoprep.net_model import NetEdge, NetJunction, NetLane, NetModel
from simtj_geoprep.quality import (
    SERVICE_EDGE_TYPE,
    compute_metrics,
    quality_failures,
    weak_components,
)
from simtj_geoprep.settings import ConversionSettings

SETTINGS = ConversionSettings()
VEHICLE = frozenset({"passenger"})
FOOT = frozenset({"pedestrian"})


def _edge(
    edge_id: str,
    a: str,
    b: str,
    *,
    name: str = "Calle",
    edge_type: str = "highway.tertiary",
    allow: frozenset[str] = VEHICLE,
    study: bool = True,
    bbox: tuple[float, float, float, float] | None = (0.0, 0.0, 10.0, 10.0),
) -> NetEdge:
    return NetEdge(
        edge_id, "", (NetLane(f"{edge_id}_0", allow),), study, a, b, name, edge_type, bbox
    )


def _model(edges: list[NetEdge], boundary: tuple[str, ...] = ()) -> NetModel:
    nodes = sorted({n for e in edges for n in (e.from_junction_id, e.to_junction_id)})
    return NetModel(
        tuple(edges),
        (),
        tuple(NetJunction(n, None, 0, n in boundary) for n in nodes),
        (),
    )


def _ring() -> list[NetEdge]:
    return [_edge("e1", "a", "b"), _edge("e2", "b", "c"), _edge("e3", "c", "a")]


def _failures(net: NetModel, settings: ConversionSettings = SETTINGS, diagonal: float = 100.0):
    metrics, affected = compute_metrics(net, reference_diagonal_meters=diagonal)
    return metrics, quality_failures(metrics, affected, settings)


def test_clean_named_connected_network_passes_every_gate() -> None:
    metrics, failures = _failures(_model(_ring()))
    assert failures == []
    assert metrics.vehicle_components == 1
    assert metrics.name_coverage == 1.0
    assert metrics.service_edges == 0


def test_two_vehicle_components_fail_with_the_smaller_one_named() -> None:
    edges = _ring() + [_edge("x1", "p", "q"), _edge("x2", "q", "r")]
    _, failures = _failures(_model(edges))
    reasons = {f.reason: f for f in failures}
    assert reasons["TOO_MANY_COMPONENTS"].ids == ("x1", "x2")
    assert reasons["TOO_MANY_COMPONENTS"].count == 2


def test_non_drivable_fragments_do_not_count_as_components() -> None:
    edges = _ring() + [_edge("walk", "p", "q", allow=FOOT, name="")]
    metrics, failures = _failures(_model(edges))
    assert metrics.vehicle_components == 1
    assert failures == []


def test_interior_dead_end_counts_but_boundary_dead_end_does_not() -> None:
    # a-b-c path: a and c are dead ends.
    edges = [_edge("e1", "a", "b"), _edge("e2", "b", "c")]
    interior, failures = _failures(_model(edges), replace(SETTINGS, max_dead_end_share=0.5))
    assert interior.non_boundary_dead_ends == 2
    assert [f.reason for f in failures] == ["DEAD_END_SHARE"]
    assert failures[0].ids == ("a", "c")
    cut, failures = _failures(
        _model(edges, boundary=("a", "c")), replace(SETTINGS, max_dead_end_share=0.0)
    )
    assert cut.non_boundary_dead_ends == 0
    assert failures == []


def test_low_name_coverage_lists_unnamed_study_edges_only() -> None:
    edges = [
        _edge("n1", "a", "b"),
        _edge("u1", "b", "c", name=""),
        _edge("u2", "c", "a", name="", study=False),  # outside the study area: not judged
    ]
    metrics, failures = _failures(_model(edges), replace(SETTINGS, min_name_coverage=0.9))
    assert metrics.name_coverage == 0.5
    assert [(f.reason, f.ids, f.count) for f in failures] == [("LOW_NAME_COVERAGE", ("u1",), 1)]


def test_name_coverage_is_not_judged_when_no_vehicle_edge_is_in_the_study_area() -> None:
    edges = [
        _edge(e.edge_id, e.from_junction_id, e.to_junction_id, study=False, name="")
        for e in _ring()
    ]
    metrics, failures = _failures(_model(edges))
    assert metrics.name_coverage is None
    assert failures == []


def test_service_edge_share_fails_above_the_threshold() -> None:
    edges = _ring() + [_edge("s1", "c", "d", edge_type=SERVICE_EDGE_TYPE)]
    _, failures = _failures(_model(edges), replace(SETTINGS, max_service_edge_share=0.1))
    service = [f for f in failures if f.reason == "SERVICE_EDGE_SHARE"]
    assert [(f.ids, f.count) for f in service] == [(("s1",), 1)]


def test_extent_gate_names_the_edges_that_set_the_extent() -> None:
    inner = (200.0, 100.0, 210.0, 110.0)
    edges = [replace(e, bbox=inner) for e in _ring()]
    edges.append(_edge("far", "c", "d", bbox=(0.0, 0.0, 500.0, 300.0)))
    metrics, failures = _failures(_model(edges), diagonal=100.0)
    assert metrics.extent_ratio > SETTINGS.max_extent_ratio  # type: ignore[operator]
    assert [(f.reason, f.ids) for f in failures if f.reason == "EXTENT_EXCEEDED"] == [
        ("EXTENT_EXCEEDED", ("far",))
    ]


def test_a_gate_with_no_threshold_is_off() -> None:
    edges = _ring() + [_edge("x1", "p", "q", edge_type=SERVICE_EDGE_TYPE, name="")]
    off = SETTINGS.without_quality_gates()
    _, failures = _failures(_model(edges), off)
    assert failures == []


# Property: weak_components agrees with a brute-force closure (Validates: Requirement 9.10).
_edge_lists = st.lists(
    st.tuples(st.integers(0, 7), st.integers(0, 7)), min_size=0, max_size=14, unique=True
)


@given(_edge_lists)
def test_property_weak_components_match_a_brute_force_closure(pairs: list[tuple[int, int]]) -> None:
    edges = [_edge(f"e{i}", f"n{a}", f"n{b}") for i, (a, b) in enumerate(pairs)]
    groups = weak_components(edges)
    # Brute force: repeatedly merge edge sets that share a junction.
    sets = [{e.from_junction_id, e.to_junction_id} for e in edges]
    merged = True
    while merged:
        merged = False
        for x, y in itertools.combinations(range(len(sets)), 2):
            if sets[x] & sets[y]:
                sets[x] |= sets[y]
                del sets[y]
                merged = True
                break
    assert len(groups) == len(sets)
    assert sum(len(g) for g in groups) == len(edges)
    for group in groups:
        nodes = {n for e in group for n in (e.from_junction_id, e.to_junction_id)}
        assert any(nodes == s for s in sets)


def test_manifest_quality_maps_metrics_and_omits_absent_shares() -> None:
    from simtj_geoprep.quality import QualityMetrics, manifest_quality

    metrics = QualityMetrics(
        vehicle_edges=4,
        vehicle_study_edges=0,
        vehicle_components=1,
        non_boundary_vehicle_junctions=2,
        non_boundary_dead_ends=1,
        dead_end_share=0.5,
        named_study_edges=0,
        name_coverage=None,
        normal_edges=5,
        service_edges=1,
        service_edge_share=0.2,
        extent_diagonal_meters=10.0,
        reference_diagonal_meters=20.0,
        extent_ratio=0.5,
        name_coverage_all=0.25,
        length_km=1.23456,
    )
    quality = manifest_quality(metrics)
    assert quality["lengthKm"] == 1.235 and quality["edges"] == 5
    assert quality["nameCoverageAll"] == 0.25
    assert "nameCoverageStudy" not in quality
