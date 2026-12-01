"""Patch_Applier orchestration (design "Patch_Applier", requirements 3.1 to 3.7).

Without a topology-changing direction operation, ``candidate.net.xml`` is a byte copy of the base
network, so an empty patch set yields the network revision's checksum (3.7). Otherwise the base
is exported to plain XML with the real ``netconvert``, ``apply_direction_ops`` edits it (pure),
and ``netconvert`` rebuilds from the edited files with every heuristic off. Signals, transit and
the candidate ID map follow. Nothing here interprets a direction operation inside netconvert
(2d-editor G-11).
"""

from __future__ import annotations

import xml.etree.ElementTree as ET  # noqa: S405 - reading SUMO's own network output
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Final

import sumolib
from pydantic import ValidationError
from simtj_geoprep.roads_model import BaseTransitRoute, StopFeature

from simtj_runner.errors import sumo_failure, validation_failure
from simtj_runner.outputs import strip_generated_comment
from simtj_runner.patch.direction import (
    DIRECTION_OP_TYPES,
    IdChange,
    affected_junctions,
    apply_direction_ops,
    find_twins,
)
from simtj_runner.patch.id_map import (
    build_candidate_id_map,
    candidate_id_map_bytes,
    transit_and_signal_changes,
)
from simtj_runner.patch.plain import PlainFiles, parse_plain, write_plain
from simtj_runner.patch.signals import (
    signal_tl_ids,
    tls_programs_for_ops,
    write_tls_additional,
)
from simtj_runner.patch.traffic_signals import (
    SIGNAL_TOPOLOGY_OP_TYPES,
    apply_signal_topology_ops,
    check_phase_conflicts,
    check_signal_topology_ops,
    read_generated_programs,
    signal_state_problems,
)
from simtj_runner.patch.transit import (
    BusGraph,
    effective_routes,
    place_stops,
    stop_ids_of,
    transit_files,
)
from simtj_runner.projection import SumoProjection, parse_net_offset

# Runs ``netconvert`` with the given argument list (cwd and failure mapping are bound by the
# caller); a failure raises exit 4 ``NETCONVERT_FAILED``.
NetconvertRunner = Callable[[Sequence[str]], None]

PLAIN_EXPORT_OPTIONS: Final[tuple[str, ...]] = (
    "--plain-output.lanes",
    "true",
    "--offset.disable-normalization",
    "true",
)
# Every heuristic off: the rebuild must reproduce the edited plain XML and nothing else. The
# exact list is pinned by a snapshot test.
REBUILD_OPTIONS: Final[tuple[str, ...]] = (
    "--offset.disable-normalization",
    "true",
    "--output.original-names",
    "true",
    "--geometry.remove",
    "false",
    "--ramps.guess",
    "false",
    "--junctions.join",
    "false",
    "--tls.guess",
    "false",
    "--tls.guess-signals",
    "false",
    "--tls.join",
    "false",
)
SIGNAL_OP_TYPE: Final[str] = "SET_SIGNAL_PHASE"
TRANSIT_OP_TYPES: Final[frozenset[str]] = frozenset(
    {"UPSERT_TRANSIT_ROUTE", "REMOVE_TRANSIT_ROUTE"}
)
# Every operation type the runner implements. Anything else exits 3 (SL-12): an operation that is
# silently ignored would let a run SUCCEED on a network that lacks the change.
IMPLEMENTED_OP_TYPES: Final[frozenset[str]] = (
    DIRECTION_OP_TYPES | SIGNAL_TOPOLOGY_OP_TYPES | TRANSIT_OP_TYPES | {SIGNAL_OP_TYPE}
)
_NON_NORMAL_FUNCTIONS: Final[frozenset[str]] = frozenset({"internal", "crossing", "walkingarea"})


def plain_export_args(base_net: Path, prefix: Path) -> list[str]:
    return [
        "--sumo-net-file",
        str(base_net),
        "--plain-output-prefix",
        str(prefix),
        *PLAIN_EXPORT_OPTIONS,
    ]


def rebuild_args(prefix: Path, output: Path, *, with_types: bool) -> list[str]:
    """The ``netconvert`` call that rebuilds a network from edited plain files."""
    args = [
        "--node-files",
        f"{prefix}.nod.xml",
        "--edge-files",
        f"{prefix}.edg.xml",
        "--connection-files",
        f"{prefix}.con.xml",
        "--tllogic-files",
        f"{prefix}.tll.xml",
    ]
    if with_types:
        args += ["--type-files", f"{prefix}.typ.xml"]
    return [*args, *REBUILD_OPTIONS, "--output-file", str(output)]


@dataclass(frozen=True)
class NetSummary:
    net_offset: str
    proj_parameter: str
    edge_ends: Mapping[str, tuple[str, str]]  # non-internal edge id -> (from, to)
    junction_ids: frozenset[str]
    signalized_junction_ids: frozenset[str] = frozenset()  # non-internal, type traffic_light*
    program_ids: frozenset[str] = frozenset()  # ids of the tlLogic elements


def summarize_net(path: Path) -> NetSummary:
    """Stream a ``.net.xml`` for its ``<location>``, non-internal edges and junctions."""
    offset = proj = ""
    edges: dict[str, tuple[str, str]] = {}
    junctions: set[str] = set()
    signalized: set[str] = set()
    programs: set[str] = set()
    for _event, element in ET.iterparse(path, events=("end",)):  # noqa: S314
        tag = element.tag
        if tag == "location":
            offset = element.attrib.get("netOffset", "")
            proj = element.attrib.get("projParameter", "")
        elif tag == "edge":
            if element.attrib.get("function") not in _NON_NORMAL_FUNCTIONS:
                edges[element.attrib["id"]] = (
                    element.attrib.get("from", ""),
                    element.attrib.get("to", ""),
                )
            element.clear()
        elif tag == "junction":
            if element.attrib.get("type") != "internal":
                junctions.add(element.attrib["id"])
                if element.attrib.get("type", "").startswith("traffic_light"):
                    signalized.add(element.attrib["id"])
            element.clear()
        elif tag == "tlLogic":
            programs.add(element.attrib["id"])
            element.clear()
    return NetSummary(
        offset, proj, edges, frozenset(junctions), frozenset(signalized), frozenset(programs)
    )


@dataclass(frozen=True)
class PatchResult:
    candidate_net: Path
    tls_additional: Path | None
    transit_additional: Path | None
    transit_routes: Path | None
    id_map_bytes: bytes
    rebuilt: bool
    # Transit routes the run simulates (0 when the transit files are not written).
    transit_route_count: int = 0


def _is_topology_op(op: Any) -> bool:
    return op.type in DIRECTION_OP_TYPES


def stop_features(roads: Mapping[str, Any]) -> dict[str, StopFeature]:
    """The ``kind: "stop"`` features of ``roads.geojson`` by stop ID. A feature that does not
    validate is left out; a route that needs it then exits 3 with ``STOP_UNPLACEABLE``."""
    stops: dict[str, StopFeature] = {}
    features = roads.get("features")
    if not isinstance(features, list):
        return stops
    for feature in features:
        properties = feature.get("properties") if isinstance(feature, dict) else None
        if not isinstance(properties, dict) or properties.get("kind") != "stop":
            continue
        try:
            parsed = StopFeature.model_validate(feature)
        except ValidationError:
            continue
        stops[parsed.id] = parsed
    return stops


def _check_candidate(
    base: NetSummary,
    candidate: NetSummary,
    changes: Sequence[IdChange],
    added_signals: frozenset[str] = frozenset(),
    removed_signals: frozenset[str] = frozenset(),
    regenerated_signals: Mapping[str, frozenset[str]] | None = None,
) -> None:
    """Post-checks of step 4; each failure exits 4 (3.5, 3.6, R-02)."""
    if (candidate.net_offset, candidate.proj_parameter) != (base.net_offset, base.proj_parameter):
        raise sumo_failure("CANDIDATE_LOCATION_CHANGED")
    removed = {c.id for c in changes if c.kind == "EDGE" and c.change == "REMOVED"}
    added = {c.id for c in changes if c.kind == "EDGE" and c.change == "ADDED"}
    expected = (set(base.edge_ends) - removed) | added
    if set(candidate.edge_ends) != expected or candidate.junction_ids != base.junction_ids:
        raise sumo_failure("CANDIDATE_ID_DRIFT")
    for change in changes:
        if change.kind == "EDGE" and change.change == "REVERSED":
            old_from, old_to = base.edge_ends[change.id]
            if candidate.edge_ends.get(change.id) != (old_to, old_from):
                raise sumo_failure("CANDIDATE_ID_DRIFT")
    if signal_state_problems(
        candidate.signalized_junction_ids,
        candidate.program_ids,
        added_signals,
        removed_signals,
        regenerated_signals,
    ):
        raise sumo_failure("CANDIDATE_SIGNAL_MISMATCH")


def apply_patch_set(
    *,
    run_id: str,
    scenario_version_id: str,
    network_revision_id: str,
    operations: Sequence[Any],
    base_net_bytes: bytes,
    projection: str,
    roads: Mapping[str, Any],
    base_routes: Sequence[BaseTransitRoute],
    duration_seconds: int,
    workdir: Path,
    netconvert: NetconvertRunner,
) -> PatchResult:
    ops = list(operations)
    for op in ops:
        if op.type not in IMPLEMENTED_OP_TYPES:
            raise validation_failure("OPERATION_UNSUPPORTED", opId=op.op_id)
    direction_ops = [op for op in ops if _is_topology_op(op)]
    signal_ops = [op for op in ops if op.type == SIGNAL_OP_TYPE]
    topology_signal_ops = [op for op in ops if op.type in SIGNAL_TOPOLOGY_OP_TYPES]
    transit_ops = [op for op in ops if op.type in TRANSIT_OP_TYPES]

    base_net = workdir / "base.net.xml"
    base_net.write_bytes(base_net_bytes)
    candidate_net = workdir / "candidate.net.xml"
    changes: list[IdChange] = []
    rebuilt = False
    plain = None
    twins: dict[str, str] = {}

    added_signals: frozenset[str] = frozenset()
    removed_signals: frozenset[str] = frozenset()
    regenerated_signals: Mapping[str, frozenset[str]] = {}
    if direction_ops or signal_ops or topology_signal_ops:
        plain_dir = workdir / "plain"
        plain_dir.mkdir(exist_ok=True)
        netconvert(plain_export_args(base_net, plain_dir / "base"))
        exported = PlainFiles(
            nod=(plain_dir / "base.nod.xml").read_bytes(),
            edg=(plain_dir / "base.edg.xml").read_bytes(),
            con=(plain_dir / "base.con.xml").read_bytes(),
            tll=(plain_dir / "base.tll.xml").read_bytes(),
            typ=(plain_dir / "base.typ.xml").read_bytes()
            if (plain_dir / "base.typ.xml").exists()
            else None,
        )
        plain = parse_plain(exported)
        twins = find_twins(plain)
        check_phase_conflicts(topology_signal_ops, signal_ops, plain)
        edited, direction_changes = apply_direction_ops(plain, direction_ops, twins)
        signal_changes: list[IdChange] = []
        if topology_signal_ops:
            # Validated against the base network, applied to the direction-edited one (SL-13).
            check_signal_topology_ops(plain, topology_signal_ops)
            topology = apply_signal_topology_ops(edited, topology_signal_ops)
            edited, signal_changes = topology.plain, topology.changes
            added_signals, removed_signals = topology.added, topology.removed
            regenerated_signals = topology.regenerated
        if direction_changes or signal_changes:
            files = write_plain(edited)
            prefix = plain_dir / "cand"
            (plain_dir / "cand.nod.xml").write_bytes(files.nod)
            (plain_dir / "cand.edg.xml").write_bytes(files.edg)
            (plain_dir / "cand.con.xml").write_bytes(files.con)
            (plain_dir / "cand.tll.xml").write_bytes(files.tll)
            if files.typ is not None:
                (plain_dir / "cand.typ.xml").write_bytes(files.typ)
            netconvert(rebuild_args(prefix, candidate_net, with_types=files.typ is not None))
            # netconvert's generation comment holds a timestamp and the absolute work paths;
            # without removing it two applications of one patch set would differ (3.8).
            candidate_net.write_bytes(strip_generated_comment(candidate_net.read_bytes()))
            changes.extend(direction_changes)
            changes.extend(signal_changes)
            rebuilt = True

    if rebuilt:
        _check_candidate(
            summarize_net(base_net),
            summarize_net(candidate_net),
            changes,
            added_signals,
            removed_signals,
            regenerated_signals,
        )
    else:
        candidate_net.write_bytes(base_net_bytes)

    tls_path: Path | None = None
    tl_by_junction: dict[str, str] = {}
    if signal_ops:
        assert plain is not None
        regenerated = affected_junctions(plain, direction_ops, twins) if direction_ops else {}
        lookup = plain
        if added_signals:
            # SL-15: phase-<i> of an added signal resolves against the program netconvert
            # generated in the rebuild, by the same rule as for a base program (SL-11).
            generated = read_generated_programs(candidate_net, added_signals)
            lookup = replace(plain, tl_logics=(*plain.tl_logics, *generated))
        programs = tls_programs_for_ops(lookup, signal_ops, regenerated)
        tl_by_junction = signal_tl_ids(lookup, {op.junction_id for op in signal_ops})
        if programs:
            tls_path = workdir / "tls.add.xml"
            tls_path.write_bytes(write_tls_additional(programs))

    effective = effective_routes(base_routes, transit_ops)
    transit_add_path: Path | None = None
    transit_rou_path: Path | None = None
    if effective:
        net = sumolib.net.readNet(str(candidate_net), withInternal=False)
        offset = parse_net_offset(summarize_net(candidate_net).net_offset)
        placed = place_stops(
            stop_features(roads), stop_ids_of(effective), net, SumoProjection(projection, offset)
        )
        files = transit_files(effective, placed, BusGraph.from_sumolib(net), duration_seconds)
        if files.add_xml is not None and files.rou_xml is not None:
            transit_add_path = workdir / "transit.add.xml"
            transit_rou_path = workdir / "transit.rou.xml"
            transit_add_path.write_bytes(files.add_xml)
            transit_rou_path.write_bytes(files.rou_xml)

    changes.extend(
        transit_and_signal_changes(ops, {route.route_id for route in base_routes}, tl_by_junction)
    )
    id_map = build_candidate_id_map(
        run_id=run_id,
        network_revision_id=network_revision_id,
        scenario_version_id=scenario_version_id,
        changes=changes,
    )
    return PatchResult(
        candidate_net,
        tls_path,
        transit_add_path,
        transit_rou_path,
        candidate_id_map_bytes(id_map),
        rebuilt,
        len(effective) if transit_add_path is not None else 0,
    )
