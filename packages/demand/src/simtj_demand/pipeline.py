"""Build pipeline: writers, ``od2trips``, ``duarouter`` and the routability accounting.

``build_artifacts`` takes no store, bucket or clock (design "Pipeline"). It runs the five steps:
writers, ``od2trips`` per class, canonical trips, ``duarouter``, then routability accounting with
invalid vehicles removed before the canonical routes are written (requirement 4.4). All outputs are
synthetic demand; nothing here reads observed traffic.
"""

from __future__ import annotations

import shutil
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

from simtj_contracts import VEHICLE_CLASSES, DemandRequest

from simtj_demand.canonical_xml import (
    canonical_xml,
    canonicalize_routes,
    canonicalize_trips,
    parse_xml,
)
from simtj_demand.errors import BuilderError
from simtj_demand.fingerprint import od_inputs_bytes
from simtj_demand.odformat import plan_od_files
from simtj_demand.routability import (
    NetGraph,
    RoutabilityReport,
    RoutedVehicle,
    TripRef,
    check_routability,
    load_net_graph,
)
from simtj_demand.sumo_tools import ToolRunner, duarouter_args, od2trips_args
from simtj_demand.vtypes import write_vtypes
from simtj_demand.zones import EffectiveZone, taz_aliases, write_districts_taz

_NETWORK_LINK = "network.net.xml"


@dataclass(frozen=True)
class BuildOutputs:
    od_inputs: bytes
    vtypes: bytes
    trips: bytes
    routes: bytes
    report: RoutabilityReport


def _place_network(net_path: Path, workdir: Path) -> None:
    target = workdir / _NETWORK_LINK
    try:
        target.symlink_to(net_path.resolve())
    except OSError:
        shutil.copyfile(net_path, target)


def _trip_refs(trips_xml: bytes) -> list[TripRef]:
    refs: list[TripRef] = []
    for trip in parse_xml(trips_xml):
        if trip.tag != "trip":
            continue
        refs.append(
            TripRef(
                trip_id=trip.attrib["id"],
                vehicle_class=trip.attrib["type"],
                from_edge=trip.attrib.get("from", ""),
                to_edge=trip.attrib.get("to", ""),
            )
        )
    return refs


def _routed_vehicles(raw_routes: bytes) -> list[RoutedVehicle]:
    vehicles: list[RoutedVehicle] = []
    for vehicle in parse_xml(raw_routes):
        if vehicle.tag != "vehicle":
            continue
        route = vehicle.find("route")
        edges = tuple(route.attrib.get("edges", "").split()) if route is not None else ()
        vehicles.append(
            RoutedVehicle(
                vehicle_id=vehicle.attrib["id"],
                vehicle_class=vehicle.attrib.get("type", ""),
                edges=edges,
            )
        )
    return vehicles


def build_artifacts(
    req: DemandRequest,
    effective: Mapping[str, EffectiveZone],
    net_path: Path,
    *,
    runner: ToolRunner,
    workdir: Path,
    deadline: float,
    graph: NetGraph | None = None,
) -> BuildOutputs:
    """Run the pipeline in ``workdir`` (empty, private to this call).

    ``req`` must carry its applied Time_Profile. ``graph`` is an optional pre-parsed network, so
    callers that build many times parse it once; ``duarouter`` still reloads the network itself.
    """
    workdir.mkdir(parents=True, exist_ok=True)
    seed = req.seed

    # 1. pure writers
    aliases = taz_aliases(effective)
    alias_to_zone = {alias: zone_id for zone_id, alias in aliases.items()}
    (workdir / "districts.taz.xml").write_bytes(write_districts_taz(effective, aliases))
    classes = [c for c in VEHICLE_CLASSES if any(x.vehicle_class == c for x in req.od_matrix)]
    vtypes = write_vtypes(classes)
    (workdir / "vtypes.add.xml").write_bytes(vtypes)
    od_files = plan_od_files(req, aliases)
    for od_file in od_files:
        (workdir / od_file.file_name).write_bytes(od_file.content)
    _place_network(net_path, workdir)

    # 2. od2trips, one call per class that has at least one non-empty slice
    raw_trips: dict[str, bytes] = {}
    for vehicle_class in classes:
        names = [f.file_name for f in od_files if f.vehicle_class == vehicle_class]
        if not names:
            continue
        runner.run(
            "od2trips",
            od2trips_args(vehicle_class, names, seed),
            cwd=workdir,
            deadline=deadline,
        )
        raw_trips[vehicle_class] = (workdir / f"raw-trips-{vehicle_class}.xml").read_bytes()

    # 3. canonical trips, which are also duarouter's input
    try:
        trips = canonicalize_trips(raw_trips, alias_to_zone)
    except ValueError as exc:
        raise BuilderError("DEMAND_TOOL_FAILED", details={"tool": "od2trips"}) from exc
    (workdir / "trips.trips.xml").write_bytes(trips)

    # 4. duarouter
    runner.run("duarouter", duarouter_args(seed), cwd=workdir, deadline=deadline)
    raw_routes = (workdir / "raw-routes.xml").read_bytes()

    # 5. routability accounting; invalid vehicles leave the route file
    net_graph = graph if graph is not None else load_net_graph(net_path)
    try:
        requested = _trip_refs(trips)
        report = check_routability(requested, _routed_vehicles(raw_routes), net_graph)
        invalid = set(report.unroutable_trip_ids)
        source = parse_xml(raw_routes)
    except (ValueError, KeyError) as exc:
        raise BuilderError("DEMAND_TOOL_FAILED", details={"tool": "duarouter"}) from exc
    for child in list(source):
        if child.tag == "vehicle" and child.attrib.get("id") in invalid:
            source.remove(child)
    routes = canonicalize_routes(canonical_xml(source))

    return BuildOutputs(
        od_inputs=od_inputs_bytes(req),
        vtypes=vtypes,
        trips=trips,
        routes=routes,
        report=report,
    )
