"""Synthetic fixtures for the transit catalog tests: a tiny grid network and catalog routes.

A 4 x 4 node grid, 200 m links. Every link is an OSM way (id ``1000 + n``) with a forward SUMO edge
``<way>`` (a -> b) and, for two-way links, a backward edge ``-<way>`` (b -> a). Every fifth way is
split into ``#0``/``#1`` edges. A few links are one-way, and one is closed to buses and taxis.
Nothing here is real data; the net text is written directly, no ``netconvert`` involved.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path

import sumolib

from simtj_geoprep.transit_catalog.catalog import (
    CatalogChain,
    CatalogRoute,
    CatalogWay,
    sha256_of,
)

SIZE = 4
SPACING = 200.0
BASE_WAY = 1000
NETWORK_REVISION_ID = "net-synthetic-grid-v1"
ONEWAY = frozenset({1001, 1010})  # forward only
CLOSED_TO_TRANSIT = 1005  # passenger only


@dataclass(frozen=True)
class Link:
    way_id: int
    a: int
    b: int


def links() -> list[Link]:
    out: list[Link] = []
    n = 0
    for r in range(SIZE):
        for c in range(SIZE):
            node = r * SIZE + c
            if c + 1 < SIZE:
                out.append(Link(BASE_WAY + n, node, node + 1))
                n += 1
            if r + 1 < SIZE:
                out.append(Link(BASE_WAY + n, node, node + SIZE))
                n += 1
    return out


def _xy(node: int) -> tuple[float, float]:
    return (node % SIZE) * SPACING, (node // SIZE) * SPACING


@dataclass
class _Edge:
    edge_id: str
    from_node: int
    to_node: int
    length: float
    way_id: int
    allow: str | None  # None = all
    # split edges chain through an interior node id
    from_name: str = ""
    to_name: str = ""


@dataclass
class GridNet:
    net_xml: str
    id_mapping: dict[str, object]
    edges: list[_Edge] = field(default_factory=list)

    def write(self, directory: Path) -> tuple[Path, Path, dict[str, object]]:
        """Write net, id-mapping and manifest; returns their paths and the manifest."""
        net_bytes = self.net_xml.encode()
        map_bytes = json.dumps(self.id_mapping, sort_keys=True).encode()
        (directory / "network.net.xml").write_bytes(net_bytes)
        (directory / "id-mapping.json").write_bytes(map_bytes)
        manifest: dict[str, object] = {
            "networkRevisionId": NETWORK_REVISION_ID,
            "projectId": "prj-synthetic",
            "idMappingChecksum": sha256_of(map_bytes),
            "artifacts": [
                {"role": "network", "checksum": sha256_of(net_bytes)},
                {"role": "idMapping", "checksum": sha256_of(map_bytes)},
            ],
        }
        return directory / "network.net.xml", directory / "id-mapping.json", manifest

    def read_net(self, directory: Path):  # noqa: ANN201 - sumolib's Net
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / "network.net.xml"
        path.write_text(self.net_xml)
        return sumolib.net.readNet(str(path), withInternal=False)


def build_grid() -> GridNet:
    edges: list[_Edge] = []
    mapping: list[dict[str, object]] = []
    for link in links():
        allow = "private" if link.way_id == CLOSED_TO_TRANSIT else None
        directions = [(link.a, link.b, "")]
        if link.way_id not in ONEWAY:
            directions.append((link.b, link.a, "-"))
        for start, end, sign in directions:
            if link.way_id % 5 == 0:
                mid = f"m{link.way_id}{'r' if sign else 'f'}"
                parts = [
                    _Edge(f"{sign}{link.way_id}#0", start, end, SPACING / 2, link.way_id, allow),
                    _Edge(f"{sign}{link.way_id}#1", start, end, SPACING / 2, link.way_id, allow),
                ]
                parts[0].from_name, parts[0].to_name = f"n{start}", mid
                parts[1].from_name, parts[1].to_name = mid, f"n{end}"
                ordered = parts
                # split edges of a backward way are numbered against travel order, as netconvert
                # does: -W#1 is travelled first.
                if sign:
                    ordered = [
                        _Edge(f"-{link.way_id}#1", start, end, SPACING / 2, link.way_id, allow),
                        _Edge(f"-{link.way_id}#0", start, end, SPACING / 2, link.way_id, allow),
                    ]
                    ordered[0].from_name, ordered[0].to_name = f"n{start}", mid
                    ordered[1].from_name, ordered[1].to_name = mid, f"n{end}"
                for e in ordered:
                    edges.append(e)
                    mapping.append(
                        {
                            "edgeId": e.edge_id,
                            "osmWayIds": [link.way_id],
                            "provenance": "GENERATED",
                            "reason": "EDGE_SPLIT",
                        }
                    )
            else:
                e = _Edge(f"{sign}{link.way_id}", start, end, SPACING, link.way_id, allow)
                e.from_name, e.to_name = f"n{start}", f"n{end}"
                edges.append(e)
                mapping.append(
                    {"edgeId": e.edge_id, "osmWayIds": [link.way_id], "provenance": "INHERITED"}
                )
    return GridNet(
        _net_xml(edges), {"edges": mapping, "networkRevisionId": NETWORK_REVISION_ID}, edges
    )


def _coords(name: str, edges: list[_Edge]) -> tuple[float, float]:
    if name.startswith("n"):
        return _xy(int(name[1:]))
    for e in edges:  # a split midpoint
        if e.to_name == name:
            (x1, y1), (x2, y2) = _xy(e.from_node), _xy(e.to_node)
            return (x1 + x2) / 2, (y1 + y2) / 2
    raise KeyError(name)


def _net_xml(edges: list[_Edge]) -> str:
    names = sorted({e.from_name for e in edges} | {e.to_name for e in edges})
    out = ['<?xml version="1.0" encoding="UTF-8"?>', '<net version="1.20">']
    for e in edges:
        (x1, y1), (x2, y2) = _coords(e.from_name, edges), _coords(e.to_name, edges)
        allow = f' allow="{e.allow}"' if e.allow else ""
        out.append(f'  <edge id="{e.edge_id}" from="{e.from_name}" to="{e.to_name}" priority="1">')
        out.append(
            f'    <lane id="{e.edge_id}_0" index="0" speed="13.89" length="{e.length}"{allow} '
            f'shape="{x1},{y1} {x2},{y2}"/>'
        )
        out.append("  </edge>")
    for name in names:
        x, y = _coords(name, edges)
        inc = " ".join(f"{e.edge_id}_0" for e in edges if e.to_name == name)
        out.append(
            f'  <junction id="{name}" type="priority" x="{x}" y="{y}" incLanes="{inc}" '
            f'intLanes="" shape="{x},{y}"/>'
        )
    for a in edges:
        for b in edges:
            if a.to_name != b.from_name or a is b:
                continue
            if b.to_name == a.from_name:
                continue  # no U-turn
            out.append(
                f'  <connection from="{a.edge_id}" to="{b.edge_id}" fromLane="0" toLane="0" '
                'dir="s" state="M"/>'
            )
    out.append("</net>")
    return "\n".join(out) + "\n"


# --- catalog routes over the grid ------------------------------------------------------------


def way_step(a: int, b: int) -> CatalogWay | None:
    """The catalog way for travelling node ``a`` -> ``b`` (None if there is no such link)."""
    for link in links():
        if (link.a, link.b) == (a, b):
            return CatalogWay(link.way_id, "forward", SPACING)
        if (link.b, link.a) == (a, b):
            return CatalogWay(link.way_id, "backward", SPACING)
    return None


def route_over(
    route_id: str, nodes: list[int], mode: str = "bus", tier: str = "good", chain_breaks=()
) -> CatalogRoute:
    """A catalog route that follows ``nodes``; ``chain_breaks`` are way indices that start a new
    chain (a source gap)."""
    ways = [w for a, b in zip(nodes, nodes[1:], strict=False) if (w := way_step(a, b))]
    chains: list[CatalogChain] = []
    start = 0
    cuts = sorted(set(chain_breaks)) + [len(ways)]
    drawn = 0.0
    for cut in cuts:
        if cut <= start:
            continue
        part = ways[start:cut]
        length = sum(w.length_m for w in part)
        chains.append(CatalogChain(drawn, drawn + length, tuple(part)))
        drawn += length + 30.0
        start = cut
    return CatalogRoute(
        route_id=route_id,
        name=f"synthetic {route_id}",
        ref=None,
        operator="synthetic operator",
        mode=mode,
        tier=tier,
        chains=tuple(chains),
    )


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
