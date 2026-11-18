"""Network quality gates of settings 1.3.0 (pure, over a ``NetModel``).
The topology gates of ``topology.py`` ask whether the network is connected. These ask whether it
is a usable *drivable* network of the study area, with the numbers recorded in ``QualityMetrics``
(logged by the task):
* ``TOO_MANY_COMPONENTS``: weak components of the vehicle-permitted graph after pruning.
* ``DEAD_END_SHARE``: share of vehicle junctions with one neighbour that are not on the
  Buffered_Boundary (cut approach roads are dead ends by construction and are not counted).
* ``LOW_NAME_COVERAGE``: share of vehicle-permitted study-area edges that carry a street name.
* ``SERVICE_EDGE_SHARE``: share of normal edges of type ``highway.service``.
* ``EXTENT_EXCEEDED``: network bounding-box diagonal against the Buffered_Boundary diagonal.
A gate whose threshold is ``None`` is off. Failures list the first ``MAX_REPORTED_IDS`` sorted IDs
and the full count, like the topology gates.
"""

from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass

from .net_model import NetEdge, NetModel
from .settings import ConversionSettings
from .topology import MAX_REPORTED_IDS, GateFailure, GateReason

SERVICE_EDGE_TYPE = "highway.service"


@dataclass(frozen=True)
class QualityMetrics:
    vehicle_edges: int
    vehicle_study_edges: int
    vehicle_components: int
    non_boundary_vehicle_junctions: int
    non_boundary_dead_ends: int
    dead_end_share: float
    named_study_edges: int
    name_coverage: float | None  # None when no vehicle-permitted edge is in the study area
    normal_edges: int
    service_edges: int
    service_edge_share: float
    extent_diagonal_meters: float
    reference_diagonal_meters: float
    extent_ratio: float
    name_coverage_all: float | None = None  # share over every vehicle-permitted edge
    length_km: float = 0.0  # total length of the normal edges

    def as_log_text(self) -> str:
        """Compact ``key=value`` text of the numbers, for the sanitized log."""

        def fmt(value: float | int | None) -> str:
            if value is None:
                return "na"
            return f"{value:.4f}" if isinstance(value, float) else str(value)

        return " ".join(f"{name}={fmt(value)}" for name, value in vars(self).items())


def weak_components(edges: Iterable[NetEdge]) -> list[list[NetEdge]]:
    """Weak components of the graph whose vertices are junctions and whose links are ``edges``."""
    parent: dict[str, str] = {}

    def find(node: str) -> str:
        parent.setdefault(node, node)
        while parent[node] != node:
            parent[node] = parent[parent[node]]
            node = parent[node]
        return node

    edge_list = list(edges)
    for e in edge_list:
        a, b = find(e.from_junction_id), find(e.to_junction_id)
        if a != b:
            parent[max(a, b)] = min(a, b)
    groups: dict[str, list[NetEdge]] = {}
    for e in edge_list:
        groups.setdefault(find(e.from_junction_id), []).append(e)
    return sorted(groups.values(), key=lambda g: (-len(g), min(e.edge_id for e in g)))


def _ids(edges: Iterable[NetEdge]) -> list[str]:
    return [e.edge_id for e in edges]


def compute_metrics(
    net: NetModel, *, reference_diagonal_meters: float
) -> tuple[QualityMetrics, dict[str, list[str]]]:
    """Metrics plus the affected IDs per gate (full, unsorted lists)."""
    normal = [e for e in net.edges if e.is_normal]
    vehicle = [e for e in normal if e.is_vehicle_permitted]
    study = [e for e in vehicle if e.in_study_area]
    components = weak_components(vehicle)
    outside_largest = _ids(e for group in components[1:] for e in group)
    boundary = {j.junction_id for j in net.junctions if j.is_boundary}
    neighbours: dict[str, set[str]] = {}
    for e in vehicle:
        if e.from_junction_id != e.to_junction_id:
            neighbours.setdefault(e.from_junction_id, set()).add(e.to_junction_id)
            neighbours.setdefault(e.to_junction_id, set()).add(e.from_junction_id)
    interior = [j for j in neighbours if j not in boundary]
    dead_ends = [j for j in interior if len(neighbours[j]) == 1]
    unnamed = _ids(e for e in study if not e.name)
    service = _ids(e for e in normal if e.edge_type == SERVICE_EDGE_TYPE)
    boxes = [e.bbox for e in normal if e.bbox is not None]
    extreme: list[str] = []
    diagonal = 0.0
    if boxes:
        xmin, ymin = min(b[0] for b in boxes), min(b[1] for b in boxes)
        xmax, ymax = max(b[2] for b in boxes), max(b[3] for b in boxes)
        diagonal = math.hypot(xmax - xmin, ymax - ymin)
        extreme = _ids(
            e
            for e in normal
            if e.bbox is not None
            and (e.bbox[0] == xmin or e.bbox[1] == ymin or e.bbox[2] == xmax or e.bbox[3] == ymax)
        )
    metrics = QualityMetrics(
        vehicle_edges=len(vehicle),
        vehicle_study_edges=len(study),
        vehicle_components=len(components),
        non_boundary_vehicle_junctions=len(interior),
        non_boundary_dead_ends=len(dead_ends),
        dead_end_share=len(dead_ends) / len(interior) if interior else 0.0,
        named_study_edges=len(study) - len(unnamed),
        name_coverage=(len(study) - len(unnamed)) / len(study) if study else None,
        normal_edges=len(normal),
        service_edges=len(service),
        service_edge_share=len(service) / len(normal) if normal else 0.0,
        extent_diagonal_meters=diagonal,
        reference_diagonal_meters=reference_diagonal_meters,
        extent_ratio=diagonal / reference_diagonal_meters if reference_diagonal_meters > 0 else 0.0,
        name_coverage_all=(sum(1 for e in vehicle if e.name) / len(vehicle) if vehicle else None),
        length_km=sum(e.length_meters for e in normal) / 1000.0,
    )
    return metrics, {
        "TOO_MANY_COMPONENTS": outside_largest,
        "DEAD_END_SHARE": dead_ends,
        "LOW_NAME_COVERAGE": unnamed,
        "SERVICE_EDGE_SHARE": service,
        "EXTENT_EXCEEDED": extreme,
    }


def manifest_quality(metrics: QualityMetrics) -> dict[str, float | int]:
    """``NetworkRevisionManifest.quality`` (DC-42) from the measured metrics; optional shares are
    left out when they have no denominator."""
    quality: dict[str, float | int] = {
        "vehicleComponents": metrics.vehicle_components,
        "deadEndShare": metrics.dead_end_share,
        "serviceEdgeShare": metrics.service_edge_share,
        "extentRatio": metrics.extent_ratio,
        "edges": metrics.normal_edges,
        "lengthKm": round(metrics.length_km, 3),
    }
    if metrics.name_coverage_all is not None:
        quality["nameCoverageAll"] = metrics.name_coverage_all
    if metrics.name_coverage is not None:
        quality["nameCoverageStudy"] = metrics.name_coverage
    return quality


def _failure(reason: GateReason, affected: Iterable[str]) -> GateFailure:
    unique = sorted(set(affected))
    return GateFailure(reason, tuple(unique[:MAX_REPORTED_IDS]), len(unique))


def quality_failures(
    metrics: QualityMetrics, affected: dict[str, list[str]], settings: ConversionSettings
) -> list[GateFailure]:
    """One ``GateFailure`` per exceeded threshold, in a fixed order."""
    out: list[GateFailure] = []
    if (
        settings.max_vehicle_components is not None
        and metrics.vehicle_components > settings.max_vehicle_components
    ):
        out.append(_failure("TOO_MANY_COMPONENTS", affected["TOO_MANY_COMPONENTS"]))
    if (
        settings.max_dead_end_share is not None
        and metrics.dead_end_share > settings.max_dead_end_share
    ):
        out.append(_failure("DEAD_END_SHARE", affected["DEAD_END_SHARE"]))
    if (
        settings.min_name_coverage is not None
        and metrics.name_coverage is not None
        and metrics.name_coverage < settings.min_name_coverage
    ):
        out.append(_failure("LOW_NAME_COVERAGE", affected["LOW_NAME_COVERAGE"]))
    if (
        settings.max_service_edge_share is not None
        and metrics.service_edge_share > settings.max_service_edge_share
    ):
        out.append(_failure("SERVICE_EDGE_SHARE", affected["SERVICE_EDGE_SHARE"]))
    if settings.max_extent_ratio is not None and metrics.extent_ratio > settings.max_extent_ratio:
        out.append(_failure("EXTENT_EXCEEDED", affected["EXTENT_EXCEEDED"]))
    return out
