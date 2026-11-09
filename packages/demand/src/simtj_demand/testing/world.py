"""Test support: a seeded in-memory world for the orchestrator tests (not exported).

Everything here is a FAKE or a synthetic fixture. The network is the stand-in ``FAKE_NET_XML``
(never parsed by the unit tests, whose tool runners fake the tools); the zone set comes from the
shared demand-draft fixtures of ``simtj_contracts``. ``fake_build_artifacts`` replaces the SUMO
pipeline where a test only needs a successful ``BuildOutputs``; it runs no tool and says so in the
bytes it writes. Volumes are synthetic assumptions, never observed traffic.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from simtj_contracts import (
    VEHICLE_CLASSES,
    DemandRequest,
    demand_build_inputs_key,
    network_manifest_key,
    network_net_xml_key,
    project_items_partition_value,
    zone_set_geojson_key,
    zone_set_manifest_key,
    zone_set_taz_key,
)
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.fixtures import DEMAND_DRAFT_FIXTURES_DIR
from simtj_contracts.validation import to_wire

from simtj_demand.allocation import cell_trip_total
from simtj_demand.aws_store import (
    area_sk,
    demand_build_sk,
    project_pk,
    zone_set_sk,
)
from simtj_demand.fingerprint import od_inputs_bytes
from simtj_demand.manifest import sha256_checksum
from simtj_demand.orchestrator import Deps, JobInput
from simtj_demand.pipeline import BuildOutputs
from simtj_demand.routability import ClassCounts, RoutabilityReport
from simtj_demand.semantics import DemandLimits
from simtj_demand.sumo_tools import ToolRunner
from simtj_demand.testing.fakes import (
    CapturingLogger,
    FakeClock,
    InMemoryBlobs,
    InMemoryStore,
    RecordingIdSource,
    RecordingToolRunner,
)
from simtj_demand.vtypes import write_vtypes
from simtj_demand.zones import EffectiveZone, ZoneIndex

PROJECT_ID = "prj-test"
AREA_ID = "area-test"
NETWORK_REVISION_ID = "net-0001"
ZONE_SET_REVISION_ID = "zones-0001"
DEMAND_BUILD_ID = "dbuild-0001"
USER_SUB = "00000000-0000-4000-8000-000000000001"
SUMO_VERSION = "1.28.0"

FAKE_NET_XML = b"<net><!-- FAKE network: never parsed by the orchestrator unit tests --></net>\n"
DEFAULT_LIMITS = DemandLimits(
    max_demand_trips=20_000,
    max_demand_window_seconds=7_200,
    max_demand_build_seconds=900,
    max_unroutable_fraction=0.02,
)

_FIXTURE_NETWORK_MANIFEST = (
    Path(__file__).resolve().parents[5] / "fixtures" / "zona-rio" / "reference" / "manifest.json"
)


def draft_fixture_names() -> list[str]:
    return sorted(p.name for p in DEMAND_DRAFT_FIXTURES_DIR.iterdir() if p.is_dir())


def draft_fixture(name: str) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    """``(request, zone set, expected)`` of one shared demand-draft fixture."""
    base = DEMAND_DRAFT_FIXTURES_DIR / name
    request = json.loads((base / "request.json").read_text(encoding="utf-8"))
    request.setdefault("schemaVersion", "1.0.0")
    request.setdefault("projectId", PROJECT_ID)
    request.setdefault("networkRevisionId", NETWORK_REVISION_ID)
    zone_set = json.loads((base / "zone-set.json").read_text(encoding="utf-8"))
    expected = json.loads((base / "expected.json").read_text(encoding="utf-8"))
    return request, zone_set, expected


def taz_xml_for(zone_set: Mapping[str, Any]) -> bytes:
    """``zones.taz.xml`` in the form ``ZoneIndex.from_artifacts`` compares with the zone set."""
    lines = ["<additional>"]
    for feature in zone_set["features"]:
        p = feature["properties"]
        lines.append(f'  <taz id="{p["zoneId"]}">')
        lines.extend(f'    <tazSource id="{e}" weight="1.00"/>' for e in p["sourceEdgeIds"])
        lines.extend(f'    <tazSink id="{e}" weight="1.00"/>' for e in p["sinkEdgeIds"])
        lines.append("  </taz>")
    lines.append("</additional>")
    return ("\n".join(lines) + "\n").encode("utf-8")


def _network_manifest(net_xml: bytes) -> dict[str, Any]:
    text = _FIXTURE_NETWORK_MANIFEST.read_text(encoding="utf-8")
    for old, new in (
        ("prj-fixture-zona-rio", PROJECT_ID),
        ("area-fixture-zona-rio", AREA_ID),
        ("net-fixture-zona-rio-v1", NETWORK_REVISION_ID),
    ):
        text = text.replace(old, new)
    manifest = json.loads(text)
    for artifact in manifest["artifacts"]:
        if artifact["role"] == "network":
            artifact["checksum"] = sha256_checksum(net_xml)
            artifact["bytes"] = len(net_xml)
    return manifest


def request_dict(**overrides: Any) -> dict[str, Any]:
    """A valid request against the ``valid`` fixture zone set (synthetic volumes).

    Unlike the shared ``valid`` draft, it marks the Surrounding_Zone's gateway edges as Traffic
    Inputs: design 13.5 lets a Surrounding_Zone use only its marked edges
    (the shared ``valid`` draft now marks them too; this helper stays explicit).
    """
    request, _, _ = draft_fixture("valid")
    request["trafficInputs"] = [
        {"zoneId": "zone-otay", "edgeId": "gw-1", "direction": "SOURCE"},
        {"zoneId": "zone-otay", "edgeId": "gw-2", "direction": "SINK"},
    ]
    request.update(overrides)
    return request


def zone_set_for_index(index: ZoneIndex) -> dict[str, Any]:
    """A contract-valid ``ZoneSet`` for a generated ``ZoneIndex`` (disjoint stand-in squares)."""
    features = []
    for n, zone in enumerate(index.zones.values()):
        west = -117.2 + 0.01 * n
        ring = [
            [west, 32.5],
            [west + 0.005, 32.5],
            [west + 0.005, 32.505],
            [west, 32.505],
            [west, 32.5],
        ]
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Polygon", "coordinates": [ring]},
                "properties": {
                    "zoneId": zone.zone_id,
                    "name": f"Zone {n}",
                    "kind": zone.kind,
                    "gatewayEdgeIds": sorted(zone.gateway_edge_ids),
                    "sourceEdgeIds": sorted(zone.source_edge_ids),
                    "sinkEdgeIds": sorted(zone.sink_edge_ids),
                },
            }
        )
    return {
        "schemaVersion": "1.0.0",
        "zoneSetRevisionId": ZONE_SET_REVISION_ID,
        "networkRevisionId": NETWORK_REVISION_ID,
        "type": "FeatureCollection",
        "features": features,
    }


def case_world(
    workdir: Path, request: DemandRequest, index: ZoneIndex, **kwargs: Any
) -> tuple[World, dict[str, Any]]:
    """A world for a generated case: the request retargeted at the world's ids (wire form).

    Returns the world and the request dict, so a property can inject a defect and re-seed it with
    ``reseed_request``. Volumes are synthetic assumptions.
    """
    wire = to_wire(request)
    wire["networkRevisionId"] = NETWORK_REVISION_ID
    wire["zoneSetRevisionId"] = ZONE_SET_REVISION_ID
    wire["projectId"] = PROJECT_ID
    world = make_world(workdir, request=wire, zone_set=zone_set_for_index(index), **kwargs)
    return world, wire


def reseed_request(world: World, request: Mapping[str, Any]) -> None:
    """Replace the stored build inputs (the object the job reads) with ``request``."""
    world.blobs.seed(world.job.input_key, canonical_json(request).encode("utf-8"))


def add_build(world: World, build_id: str, request: Mapping[str, Any]) -> JobInput:
    """Add another ``PENDING`` Demand_Build (and its inputs) to ``world``; returns its job."""
    key = demand_build_inputs_key(project_id=PROJECT_ID, demand_build_id=build_id)
    world.blobs.seed(key, canonical_json(request).encode("utf-8"))
    world.store.seed(
        {
            "PK": project_pk(PROJECT_ID),
            "SK": demand_build_sk(build_id),
            "ProjectItemsPK": project_items_partition_value(project_id=PROJECT_ID),
            "demandBuildId": build_id,
            "projectId": PROJECT_ID,
            "status": "PENDING",
        }
    )
    return JobInput(PROJECT_ID, build_id, key, world.job.correlation_id)


@dataclass
class World:
    """Seeded fakes plus the pieces a test needs to call ``run_build``."""

    store: InMemoryStore
    blobs: InMemoryBlobs
    clock: FakeClock
    ids: RecordingIdSource
    logger: CapturingLogger
    runner: ToolRunner
    workdir: Path
    zone_set: dict[str, Any]
    job: JobInput
    limits: DemandLimits = DEFAULT_LIMITS
    deps_overrides: dict[str, Any] = field(default_factory=dict)

    @property
    def deps(self) -> Deps:
        fields: dict[str, Any] = {
            "store": self.store,
            "blobs": self.blobs,
            "runner": self.runner,
            "clock": self.clock,
            "ids": self.ids,
            "logger": self.logger,
            "limits": self.limits,
            "workdir": self.workdir,
            "sumo_version": lambda: SUMO_VERSION,
        }
        fields.update(self.deps_overrides)
        return Deps(**fields)

    def build_item(self) -> dict[str, Any]:
        item = self.store.get_item(project_pk(PROJECT_ID), demand_build_sk(DEMAND_BUILD_ID))
        assert item is not None
        return item

    def demand_objects(self) -> list[str]:
        return self.blobs.keys_with_prefix(f"projects/{PROJECT_ID}/demand/")

    def pointer_items(self) -> list[tuple[str, str]]:
        return self.store.keys_with_prefix("DEMAND#")

    def claim_items(self) -> list[tuple[str, str]]:
        return self.store.keys_with_prefix("DEMANDFP#")


def make_world(
    workdir: Path,
    *,
    request: dict[str, Any] | None = None,
    zone_set: dict[str, Any] | None = None,
    runner: ToolRunner | None = None,
    correlation_id: str | None = "11111111-1111-4111-8111-111111111111",
    demand_revision_ids: tuple[str, ...] = (),
    seed_project: bool = True,
    net_xml: bytes = FAKE_NET_XML,
) -> World:
    """In-memory world with a READY network, a READY zone set and a ``PENDING`` Demand_Build."""
    if request is None:
        request = request_dict()
    if zone_set is None:
        _, zone_set, _ = draft_fixture("valid")
    store, blobs = InMemoryStore(), InMemoryBlobs()
    clock = FakeClock()
    created_at = clock.now()
    ids = {"project_id": PROJECT_ID, "area_id": AREA_ID}

    # Network revision (FAKE net.xml, manifest from the committed reference manifest).
    net_ids = {**ids, "network_revision_id": NETWORK_REVISION_ID}
    blobs.seed(network_net_xml_key(**net_ids), net_xml, "application/xml")
    blobs.seed(network_manifest_key(**net_ids), canonical_json(_network_manifest(net_xml)).encode())

    # Zone set revision.
    zone_ids = {**ids, "zone_set_revision_id": ZONE_SET_REVISION_ID}
    geojson = canonical_json(zone_set).encode("utf-8")
    taz = taz_xml_for(zone_set)
    zone_manifest = {
        "schemaVersion": "1.0.0",
        "zoneSetRevisionId": ZONE_SET_REVISION_ID,
        "networkRevisionId": NETWORK_REVISION_ID,
        "areaId": AREA_ID,
        "parentZoneSetRevisionId": None,
        "gatewayToleranceMeters": 15,
        "zoneCount": len(zone_set["features"]),
        "artifacts": [
            {
                "role": "zonesGeojson",
                "s3Key": zone_set_geojson_key(**zone_ids),
                "checksum": sha256_checksum(geojson),
                "bytes": len(geojson),
            },
            {
                "role": "zonesTaz",
                "s3Key": zone_set_taz_key(**zone_ids),
                "checksum": sha256_checksum(taz),
                "bytes": len(taz),
            },
        ],
        "createdAt": created_at,
        "createdBy": USER_SUB,
    }
    manifest_bytes_ = canonical_json(zone_manifest).encode("utf-8")
    blobs.seed(zone_set_geojson_key(**zone_ids), geojson)
    blobs.seed(zone_set_taz_key(**zone_ids), taz, "application/xml")
    blobs.seed(zone_set_manifest_key(**zone_ids), manifest_bytes_)

    # Demand request (the DemandRequest the API wrote) and its inputs key.
    input_key = demand_build_inputs_key(project_id=PROJECT_ID, demand_build_id=DEMAND_BUILD_ID)
    blobs.seed(input_key, canonical_json(request).encode("utf-8"))

    # Projects_Table items.
    items_pk = project_items_partition_value(project_id=PROJECT_ID)
    if seed_project:
        store.seed({"PK": project_pk(PROJECT_ID), "SK": "META", "ProjectItemsPK": items_pk})
    store.seed(
        {
            "PK": project_pk(PROJECT_ID),
            "SK": area_sk(AREA_ID),
            "ProjectItemsPK": items_pk,
            "areaId": AREA_ID,
            "status": "READY",
            "networkRevisionId": NETWORK_REVISION_ID,
        }
    )
    store.seed(
        {
            "PK": project_pk(PROJECT_ID),
            "SK": zone_set_sk(ZONE_SET_REVISION_ID),
            "ProjectItemsPK": items_pk,
            "projectId": PROJECT_ID,
            "areaId": AREA_ID,
            "networkRevisionId": NETWORK_REVISION_ID,
            "zoneSetRevisionId": ZONE_SET_REVISION_ID,
            "status": "READY",
            "manifestS3Key": zone_set_manifest_key(**zone_ids),
            "manifestChecksum": sha256_checksum(manifest_bytes_),
        }
    )
    store.seed(
        {
            "PK": project_pk(PROJECT_ID),
            "SK": demand_build_sk(DEMAND_BUILD_ID),
            "ProjectItemsPK": items_pk,
            "demandBuildId": DEMAND_BUILD_ID,
            "projectId": PROJECT_ID,
            "status": "PENDING",
        }
    )
    return World(
        store=store,
        blobs=blobs,
        clock=clock,
        ids=RecordingIdSource(demand_revision_ids=demand_revision_ids),
        logger=CapturingLogger(),
        runner=runner if runner is not None else RecordingToolRunner(),
        workdir=workdir,
        zone_set=zone_set,
        job=JobInput(
            project_id=PROJECT_ID,
            demand_build_id=DEMAND_BUILD_ID,
            input_key=input_key,
            correlation_id=correlation_id,
        ),
    )


def fake_outputs(
    req: DemandRequest, *, unroutable_by_class: Mapping[str, int] | None = None
) -> BuildOutputs:
    """FAKE ``BuildOutputs``: real ``od-inputs.json`` and ``vtypes.add.xml`` bytes, placeholder
    trips and routes, and a report in which every requested trip is routed (unless told otherwise).
    """
    window = req.time_profile.time_window  # type: ignore[union-attr]
    requested = dict.fromkeys(VEHICLE_CLASSES, 0)
    for cell in req.od_matrix:
        requested[cell.vehicle_class] += cell_trip_total(cell.vehicles_per_hour, window)
    bad = dict(unroutable_by_class or {})
    counts = {c: ClassCounts(n, n - bad.get(c, 0), bad.get(c, 0)) for c, n in requested.items()}
    total = sum(requested.values())
    unroutable = sum(c.unroutable_trips for c in counts.values())
    classes = [c for c in VEHICLE_CLASSES if requested[c] > 0]
    ids = tuple(sorted(f"fake-{k}" for k in range(unroutable)))
    return BuildOutputs(
        od_inputs=od_inputs_bytes(req),
        vtypes=write_vtypes(classes),
        trips=b"<routes><!-- FAKE trips: no od2trips ran --></routes>\n",
        routes=b"<routes><!-- FAKE routes: no duarouter ran --></routes>\n",
        report=RoutabilityReport(total, total - unroutable, unroutable, counts, ids),
    )


def fake_build_artifacts(
    req: DemandRequest,
    effective: Mapping[str, EffectiveZone],
    net_path: Path,
    *,
    runner: ToolRunner,
    workdir: Path,
    deadline: float,
    graph: object | None = None,
) -> BuildOutputs:
    """FAKE replacement of ``pipeline.build_artifacts`` (monkeypatched into the orchestrator)."""
    del effective, net_path, runner, workdir, deadline, graph
    return fake_outputs(req)
