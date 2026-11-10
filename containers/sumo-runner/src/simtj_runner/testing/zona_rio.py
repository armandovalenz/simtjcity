"""Test helpers over the Zona Río fixture: facts for generators, a roads document with transit
stops, the run-input builder and a recording blob store. Nothing here runs or fakes SUMO."""

from __future__ import annotations

import gzip
import json
import subprocess
import xml.etree.ElementTree as ET  # noqa: S405 - parsing the committed fixture network
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any

from simtj_runner.ports import ObjectExists, ObjectMissing

REPO_ROOT = Path(__file__).resolve().parents[5]
FIXTURE = REPO_ROOT / "fixtures" / "zona-rio"
REFERENCE = FIXTURE / "reference"
PATCH_SETS = REPO_ROOT / "containers" / "sumo-runner" / "fixtures" / "patch-sets"


@dataclass(frozen=True)
class ReferenceFacts:
    twins: tuple[str, ...]  # canonical edge IDs of twin pairs
    lones: tuple[str, ...]  # canonical edge IDs without a twin
    signal_phases: dict[str, int]  # signalized junction ID -> phase count
    roads: dict[str, Any]


@lru_cache(maxsize=1)
def reference_facts() -> ReferenceFacts:
    """Light parsing of the committed fixture (no SUMO binary needed)."""
    roads = json.loads((REFERENCE / "roads.geojson").read_text(encoding="utf-8"))
    edges = {f["id"] for f in roads["features"] if f["properties"]["kind"] == "edge"}
    vehicle_edges = {
        f["id"]
        for f in roads["features"]
        if f["properties"]["kind"] == "edge" and f["properties"]["allowsVehicles"]
    }
    twins = tuple(sorted(e for e in vehicle_edges if not e.startswith("-") and "-" + e in edges))
    lones = tuple(
        sorted(
            e
            for e in vehicle_edges
            if not e.startswith("-") and "-" + e not in edges and e[1:] not in edges
        )
    )
    junctions = {f["id"] for f in roads["features"] if f["properties"]["kind"] == "junction"}
    phases: dict[str, int] = {}
    with gzip.open(REFERENCE / "network.net.xml.gz", "rb") as source:
        for _event, element in ET.iterparse(source, events=("end",)):  # noqa: S314
            if element.tag == "tlLogic" and element.attrib["id"] in junctions:
                phases[element.attrib["id"]] = len(element.findall("phase"))
            if element.tag in {"tlLogic", "edge", "junction", "connection"}:
                element.clear()
    return ReferenceFacts(twins, lones, phases, roads)


def base_network_bytes() -> bytes:
    with gzip.open(REFERENCE / "network.net.xml.gz", "rb") as source:
        return source.read()


def base_network_checksum() -> str:
    manifest = json.loads((REFERENCE / "manifest.json").read_text(encoding="utf-8"))
    return str(next(a["checksum"] for a in manifest["artifacts"] if a["role"] == "network"))


def netconvert_runner(binary: str, cwd: Path) -> Callable[[Sequence[str]], None]:
    def run(args: Sequence[str]) -> None:
        subprocess.run([binary, *args], check=True, capture_output=True, cwd=cwd)  # noqa: S603

    return run


def edge_midpoint(roads: dict[str, Any], edge_id: str) -> list[float]:
    for feature in roads["features"]:
        if feature["id"] == edge_id and feature["properties"]["kind"] == "edge":
            coordinates = feature["geometry"]["coordinates"]
            return list(coordinates[len(coordinates) // 2])
    raise KeyError(edge_id)


def bus_path(net_path: Path, length: int = 6) -> list[str]:
    """A simple path of ``length`` bus-connected edges of the reference network, found by a
    deterministic depth-first search (smallest edge ID first)."""
    import sumolib

    from simtj_runner.patch.transit import BusGraph

    net = sumolib.net.readNet(str(net_path), withInternal=False)
    graph = BusGraph.from_sumolib(net)

    def extend(path: list[str]) -> list[str] | None:
        if len(path) == length:
            return path
        for successor in graph.successors.get(path[-1], ()):
            if successor not in path:
                found = extend([*path, successor])
                if found is not None:
                    return found
        return None

    for start in sorted(graph.successors):
        found = extend([start])
        if found is not None:
            return found
    raise LookupError("no bus path of the requested length")


def roads_with_transit(roads: dict[str, Any], path: Sequence[str]) -> dict[str, Any]:
    """A copy of ``roads`` with three stops along ``path`` and one base route between the first
    two (`osm-route-1`). The committed fixture carries neither (checked: ``transitRoutes`` is
    empty and there are no ``stop`` features), so transit tests derive them here."""
    stops = []
    for stop_id, index in (("stop-a", 0), ("stop-b", 2), ("stop-c", len(path) - 1)):
        stops.append(
            {
                "type": "Feature",
                "id": stop_id,
                "geometry": {"type": "Point", "coordinates": edge_midpoint(roads, path[index])},
                "properties": {"kind": "stop", "edgeId": path[index]},
            }
        )
    derived = dict(roads)
    derived["features"] = [*roads["features"], *stops]
    derived["transitRoutes"] = [
        {"routeId": "osm-route-1", "stopIds": ["stop-a", "stop-b"], "headwayMinutes": 10}
    ]
    return derived


def fixture_with_roads(root: Path, roads: dict[str, Any]) -> Path:
    """A copy of the fixture directory whose ``reference/roads.geojson`` is ``roads``; the
    other reference and demand files are linked to the committed ones. Returns the new
    fixture root. ``build_inputs`` recomputes every checksum from the bytes it writes."""
    (root / "reference").mkdir(parents=True)
    (root / "demand").mkdir(parents=True)
    for name in ("manifest.json", "network.net.xml.gz"):
        (root / "reference" / name).write_bytes((REFERENCE / name).read_bytes())
    (root / "reference" / "roads.geojson").write_text(json.dumps(roads), encoding="utf-8")
    for name in ("manifest.json", "vtypes.add.xml", "routes.rou.xml"):
        (root / "demand" / name).write_bytes((FIXTURE / "demand" / name).read_bytes())
    return root


# Two passenger-reachable edges of the reference network with no path from the first to the
# second (checked with sumolib ``getShortestPath``; ``test_runner_sumo`` re-checks it).
UNREACHABLE_PAIR = ("-129031072#0", "784645638#0")


def fixture_with_extra_vehicles(root: Path, count: int) -> Path:
    """A copy of the fixture whose demand routes hold ``count`` extra passenger vehicles
    between ``UNREACHABLE_PAIR``: they count as requested and can never be routed."""
    roads = json.loads((REFERENCE / "roads.geojson").read_text(encoding="utf-8"))
    fixture_with_roads(root, roads)
    routes = (FIXTURE / "demand" / "routes.rou.xml").read_text(encoding="utf-8")
    extra = "".join(
        f'    <vehicle id="extra_{i}" type="passenger" depart="25300.00" departLane="best" '
        f'departSpeed="max"><route edges="{UNREACHABLE_PAIR[0]} {UNREACHABLE_PAIR[1]}"/>'
        "</vehicle>\n"
        for i in range(count)
    )
    (root / "demand" / "routes.rou.xml").write_text(
        routes.replace("</routes>", extra + "</routes>"), encoding="utf-8"
    )
    return root


@dataclass
class RecordingStore:
    """In-memory ``BlobStore`` that records every call; PUTs are conditional like S3."""

    objects: dict[str, bytes] = field(default_factory=dict)
    puts: list[tuple[str, str, str]] = field(default_factory=list)  # key, content type, corr id
    gets: list[str] = field(default_factory=list)
    fail_put_for: set[str] = field(default_factory=set)

    def get(self, key: str) -> bytes:
        self.gets.append(key)
        try:
            return self.objects[key]
        except KeyError:
            raise ObjectMissing from None

    def put_new(self, key: str, body: bytes, content_type: str, *, correlation_id: str) -> None:
        if key in self.fail_put_for:
            raise OSError("injected failure")
        self.puts.append((key, content_type, correlation_id))
        if key in self.objects:
            raise ObjectExists
        self.objects[key] = body

    def exists(self, key: str) -> bool:
        return key in self.objects
