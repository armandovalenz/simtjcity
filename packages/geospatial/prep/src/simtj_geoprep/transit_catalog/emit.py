"""Apply a catalog to one network revision and emit the SUMO transit files plus a manifest.

Output files use the names the runner already uses for transit (``transit.add.xml`` and
``transit.rou.xml``) and its ``simtj_bus`` vType, so they are drop-in for the same slot.

Everything about frequency is SYNTHETIC: the source data has no headway, no stops and no vehicle
counts. Headways are configurable per-mode defaults; departure offsets are a deterministic hash of
the flow ID. No stops are emitted: SUMO runs the flows as stop-less lines, which the runner's own
transit path does not support (it requires stops), so this is a different, labeled mode.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import shutil
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final
from xml.sax.saxutils import quoteattr

import sumolib
from simtj_contracts import VTYPE_DEFAULTS
from simtj_contracts._generated.constants import TRANSIT_BUS_LENGTH_METERS
from simtj_contracts.canonical_json import canonical_json

from simtj_geoprep.errors import PrepFailure
from simtj_geoprep.transit_catalog.catalog import Catalog, sha256_of
from simtj_geoprep.transit_catalog.graph import VClassGraph, WayIndex
from simtj_geoprep.transit_catalog.mapping import MappingParams, RouteResult, map_route

APPLICATION_SCHEMA_VERSION: Final = "1.0.0"
ADD_FILE: Final = "transit.add.xml"
ROU_FILE: Final = "transit.rou.xml"
MANIFEST_FILE: Final = "transit-manifest.json"
GENERATOR: Final = "simtj_geoprep.transit_catalog"
GENERATOR_VERSION: Final = "0.1.0"

# vType id and SUMO vClass per catalog mode. ``simtj_bus`` is the runner's own vType (vClass bus,
# length from the contract). Share taxis are vans, not buses: they use the contract's ``taxi``
# vType numbers and vClass ``taxi``, so the runner's "simtj_bus is the only bus vClass" rule holds.
MODE_VTYPE: Final = {"bus": "simtj_bus", "share_taxi": "simtj_share_taxi"}
MODE_VCLASS: Final = {"bus": "bus", "share_taxi": "taxi"}

DEFAULT_HEADWAY_MINUTES: Final = {"bus": 15, "share_taxi": 10}  # SYNTHETIC placeholders
DEFAULT_END_SECONDS: Final = 3600

SYNTHETIC_NOTE: Final = (
    "SYNTHETIC: headways (flow period) and departure offsets are assumptions, not observed "
    "service. The source data has no headway, stops or vehicle counts."
)


@dataclass(frozen=True)
class ApplyParams:
    mapping: MappingParams = field(default_factory=MappingParams)
    headway_minutes: Mapping[str, int] = field(
        default_factory=lambda: dict(DEFAULT_HEADWAY_MINUTES)
    )
    end_seconds: int = DEFAULT_END_SECONDS

    def validate(self) -> ApplyParams:
        self.mapping.validate()
        for mode in MODE_VTYPE:
            minutes = self.headway_minutes.get(mode)
            if not isinstance(minutes, int) or isinstance(minutes, bool) or minutes < 1:
                raise ValueError(f"headway for {mode} must be an integer >= 1 minute")
        if self.end_seconds < 1:
            raise ValueError("end_seconds must be >= 1")
        return self


@dataclass(frozen=True)
class ApplyOutput:
    add_xml: bytes
    rou_xml: bytes
    manifest_bytes: bytes
    results: tuple[RouteResult, ...]
    flow_count: int


def _json_bytes(value: Any) -> bytes:
    return canonical_json(value).encode("utf-8")


def _read_bytes(path: Path) -> bytes:
    data = path.read_bytes()
    return gzip.decompress(data) if path.suffix == ".gz" else data


def _vtype_xml(mode: str) -> str:
    if mode == "bus":
        attrs = {
            "id": MODE_VTYPE[mode],
            "vClass": "bus",
            "length": f"{float(TRANSIT_BUS_LENGTH_METERS):.2f}",
        }
    else:
        d = VTYPE_DEFAULTS["taxi"]
        attrs = {"id": MODE_VTYPE[mode], "vClass": MODE_VCLASS[mode]}
        for key in ("length", "maxSpeed", "accel", "decel", "sigma"):
            attrs[key] = repr(float(d[key]))
    return "    <vType " + " ".join(f"{k}={quoteattr(v)}" for k, v in attrs.items()) + "/>\n"


def stagger_seconds(flow_id: str, period: int) -> int:
    """Deterministic SYNTHETIC departure offset in ``[0, period)``."""
    return int(hashlib.sha256(flow_id.encode()).hexdigest()[:8], 16) % period


def flow_id_for(route_id: str, index: int) -> str:
    return f"transit_{route_id}_p{index}"


def _verify_inputs(
    network_manifest: Mapping[str, Any],
    net_bytes: bytes,
    id_mapping_bytes: bytes,
    id_mapping: Mapping[str, Any],
) -> None:
    revision = network_manifest.get("networkRevisionId")
    if id_mapping.get("networkRevisionId") != revision:
        raise PrepFailure("TRANSIT_NETWORK_MISMATCH", "id-mapping and manifest revisions differ")
    recorded = {a["role"]: a["checksum"] for a in network_manifest.get("artifacts", [])}
    if recorded.get("network") != sha256_of(net_bytes):
        raise PrepFailure(
            "TRANSIT_NETWORK_MISMATCH", "network does not match its manifest checksum"
        )
    if recorded.get("idMapping") != sha256_of(id_mapping_bytes):
        raise PrepFailure("TRANSIT_NETWORK_MISMATCH", "id-mapping does not match its checksum")


def apply_catalog(
    catalog: Catalog,
    net_path: Path,
    id_mapping_path: Path,
    network_manifest: Mapping[str, Any],
    params: ApplyParams | None = None,
    *,
    net: Any = None,
) -> ApplyOutput:
    """Map every catalog route onto the network revision and render the transit files.

    ``net`` is an optional pre-read sumolib net (tests); the file bytes are still verified
    against the manifest checksums.
    """
    params = (params or ApplyParams()).validate()
    id_bytes = id_mapping_path.read_bytes()
    id_mapping = json.loads(id_bytes)
    _verify_inputs(network_manifest, _read_bytes(net_path), id_bytes, id_mapping)
    if net is None:
        net = sumolib.net.readNet(str(net_path), withInternal=False)
    ways = WayIndex.from_id_mapping(id_mapping)
    graphs = {mode: VClassGraph.from_sumolib(net, MODE_VCLASS[mode]) for mode in MODE_VTYPE}

    results: list[RouteResult] = []
    route_lines: list[str] = []
    flows: list[tuple[int, str, str]] = []
    route_docs: list[dict[str, Any]] = []
    for route in catalog.routes:
        result = map_route(route, ways, graphs[route.mode], params.mapping)
        results.append(result)
        period = params.headway_minutes[route.mode] * 60
        piece_docs: list[dict[str, Any]] = []
        n = 0
        for piece in result.pieces:
            doc: dict[str, Any] = {
                "bridgeLengthM": round(piece.bridge_length_m, 3),
                "bridges": [
                    {
                        "fromEdge": b.from_edge,
                        "lengthM": round(b.length_m, 3),
                        "reason": b.reason,
                        "skippedSourceM": round(b.skipped_source_m, 3),
                        "toEdge": b.to_edge,
                        "viaEdges": list(b.via_edges),
                    }
                    for b in piece.bridges
                ],
                "dropReason": piece.drop_reason,
                "edges": list(piece.edges),
                "endReason": piece.end_reason,
                "flowId": None,
                "ownLengthM": round(piece.own_length_m, 3),
                "startReason": piece.start_reason,
                "status": piece.status,
            }
            if piece.status == "KEPT":
                n += 1
                fid = flow_id_for(route.route_id, n)
                begin = stagger_seconds(fid, period)
                doc["flowId"] = fid
                doc["begin"] = begin
                route_lines.append(
                    f"    <route id={quoteattr(fid)} edges={quoteattr(' '.join(piece.edges))}/>\n"
                )
                flows.append(
                    (
                        begin,
                        fid,
                        f"    <flow id={quoteattr(fid)} type={quoteattr(MODE_VTYPE[route.mode])} "
                        f"route={quoteattr(fid)} line={quoteattr(route.route_id)} "
                        f'begin="{begin}" end="{max(params.end_seconds, begin + 1)}" '
                        f'period="{period}" departLane="best" departSpeed="max"/>\n',
                    )
                )
            piece_docs.append(doc)
        by_reason: dict[str, dict[str, Any]] = {}
        for u in result.unmapped:
            slot = by_reason.setdefault(u.reason, {"lengthM": 0.0, "ways": 0})
            slot["ways"] += 1
            slot["lengthM"] = round(slot["lengthM"] + u.length_m, 3)
        route_docs.append(
            {
                "bridgeLengthM": round(sum(p.bridge_length_m for p in result.pieces), 3),
                "catalogRouteId": route.route_id,
                "droppedLengthM": round(result.dropped_length_m, 3),
                "headwayMinutes": params.headway_minutes[route.mode],
                "headwayLabel": "SYNTHETIC",
                "keptLengthM": round(result.kept_length_m, 3),
                "mappedLengthM": round(result.mapped_length_m, 3),
                "mode": route.mode,
                "name": route.name,
                "operator": route.operator,
                "pieces": piece_docs,
                "sourceLengthM": round(result.source_length_m, 3),
                "tier": route.tier,
                "touchesNetwork": bool(result.pieces),
                "unmappedByReason": dict(sorted(by_reason.items())),
                "vClass": MODE_VCLASS[route.mode],
                "vType": MODE_VTYPE[route.mode],
            }
        )

    modes_used = sorted({r["mode"] for r in route_docs if any(p["flowId"] for p in r["pieces"])})
    header = (
        f"<!-- {SYNTHETIC_NOTE} Catalog {catalog.version}, network revision "
        f"{network_manifest['networkRevisionId']}. Routes: Ruta 664 (no license stated, may be "
        "outdated) map matched to OpenStreetMap (c) OpenStreetMap contributors, ODbL. "
        "Do not commit. -->\n"
    )
    add_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        + header
        + "<additional>\n"
        + "".join(_vtype_xml(m) for m in modes_used)
        + "</additional>\n"
    ).encode()
    flows.sort()
    rou_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        + header
        + "<routes>\n"
        + "".join(route_lines)
        + "".join(line for _b, _i, line in flows)
        + "</routes>\n"
    ).encode()

    kept = [r for r in route_docs if any(p["status"] == "KEPT" for p in r["pieces"])]
    manifest = {
        "assumptions": [
            SYNTHETIC_NOTE,
            "No stops are emitted; vehicles run the path without dwell.",
            "Edges are matched at SUMO edge granularity; an edge merged from several OSM ways "
            "is used whole when any of its ways is on the route.",
            "Tier 'review' routes are applied as-is (user decision).",
        ],
        "catalogContentSha256": catalog.manifest["contentSha256"],
        "catalogVersion": catalog.version,
        "dataLabel": "SYNTHETIC_HEADWAY_UNVERIFIED_ROUTES",
        "files": [
            {"bytes": len(b), "checksum": sha256_of(b), "name": n}
            for n, b in ((ADD_FILE, add_xml), (ROU_FILE, rou_xml))
        ],
        "generator": {"name": GENERATOR, "version": GENERATOR_VERSION},
        "headway": {
            "endSeconds": params.end_seconds,
            "label": "SYNTHETIC",
            "minutesByMode": {m: params.headway_minutes[m] for m in MODE_VTYPE},
            "offsets": "deterministic sha256(flowId) modulo period; SYNTHETIC",
        },
        "idMappingChecksum": network_manifest["idMappingChecksum"],
        "kind": "TRANSIT_APPLICATION",
        "mappingParams": {
            "maxBridgeM": params.mapping.max_bridge_m,
            "minPieceM": params.mapping.min_piece_m,
        },
        "networkChecksum": next(
            a["checksum"] for a in network_manifest["artifacts"] if a["role"] == "network"
        ),
        "networkRevisionId": network_manifest["networkRevisionId"],
        "projectId": network_manifest.get("projectId"),
        "routes": route_docs,
        "schemaVersion": APPLICATION_SCHEMA_VERSION,
        "stops": {"emitted": False, "reason": "not in the source data"},
        "sumolibVersion": getattr(sumolib, "__version__", None),
        "totals": {
            "bridgeCount": sum(len(p["bridges"]) for r in route_docs for p in r["pieces"]),
            "bridgeLengthM": round(sum(r["bridgeLengthM"] for r in route_docs), 3),
            "catalogRoutes": len(route_docs),
            "droppedLengthM": round(sum(r["droppedLengthM"] for r in route_docs), 3),
            "droppedPieces": sum(
                1 for r in route_docs for p in r["pieces"] if p["status"] == "DROPPED"
            ),
            "flows": len(flows),
            "keptLengthM": round(sum(r["keptLengthM"] for r in route_docs), 3),
            "routesTouchingNetwork": sum(1 for r in route_docs if r["touchesNetwork"]),
            "routesWithKeptPieces": len(kept),
        },
        "vehicleTypes": {m: {"id": MODE_VTYPE[m], "vClass": MODE_VCLASS[m]} for m in modes_used},
    }
    return ApplyOutput(add_xml, rou_xml, _json_bytes(manifest), tuple(results), len(flows))


def write_application(out: ApplyOutput, root: Path, network_revision_id: str, catalog: str) -> Path:
    """Write ``root/<networkRevisionId>__<catalogVersion>__<manifest sha8>/`` once.

    The manifest hash covers the parameters, so different parameters never collide; an existing
    directory is verified, never rewritten."""
    tag = hashlib.sha256(out.manifest_bytes).hexdigest()[:8]
    final = root / f"{network_revision_id}__{catalog}__{tag}"
    files = {ADD_FILE: out.add_xml, ROU_FILE: out.rou_xml, MANIFEST_FILE: out.manifest_bytes}
    if final.exists():
        for name, data in files.items():
            if not (final / name).is_file() or (final / name).read_bytes() != data:
                raise PrepFailure(
                    "TRANSIT_APPLICATION_CONFLICT",
                    f"{final.name} already exists with different content; it is not rewritten",
                )
        return final
    root.mkdir(parents=True, exist_ok=True)
    staging = root / f".{final.name}.tmp-{os.getpid()}"
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir()
    for name, data in files.items():
        (staging / name).write_bytes(data)
    os.rename(staging, final)
    return final
