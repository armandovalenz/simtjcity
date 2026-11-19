"""``run_build`` for a ``DEFAULT`` build (task 17.4, 17.5; requirements 16.1, 16.10 to 16.14).

The Zona Río reference network and zone set are real committed fixtures. The SUMO pipeline is a
labeled FAKE (``fake_build_artifacts``), so nothing here runs od2trips or duarouter; the SUMO build
of a default demand is covered by the ``sumo``-marked tests. Volumes are synthetic assumptions.
"""

from __future__ import annotations

import gzip
import json
from pathlib import Path
from typing import Any

import pytest
from simtj_contracts import DemandPointer, DemandRevisionManifest, parse_contract
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import load_json

from simtj_demand import orchestrator
from simtj_demand.aws_store import (
    area_sk,
    demand_build_sk,
    demand_pointer_item,
    demand_pointer_sk,
    project_pk,
    strip_key_attributes,
)
from simtj_demand.conftest import FIXTURE_DIR, NETWORK_GZ
from simtj_demand.default_assumptions import ASSUMPTIONS_1_0_0, VERSION_1_1_0
from simtj_demand.errors import BuilderError
from simtj_demand.fingerprint import fingerprint_inputs
from simtj_demand.manifest import build_manifest, refuse_unlabelled_default
from simtj_demand.orchestrator import JobInput, run_build
from simtj_demand.request import apply_default_time_profile, load_request
from simtj_demand.testing.fakes import RecordingToolRunner
from simtj_demand.testing.world import (
    AREA_ID,
    DEMAND_BUILD_ID,
    NETWORK_REVISION_ID,
    PROJECT_ID,
    ZONE_SET_REVISION_ID,
    World,
    draft_fixture,
    fake_build_artifacts,
    fake_outputs,
    make_world,
    request_dict,
)

VERSION = ASSUMPTIONS_1_0_0.assumptions_version


@pytest.fixture(scope="module")
def net_bytes() -> bytes:
    return gzip.decompress(NETWORK_GZ.read_bytes())


@pytest.fixture(scope="module")
def fixture_zone_set() -> dict[str, Any]:
    zone_set = json.loads((FIXTURE_DIR / "zones" / "zones.geojson").read_text(encoding="utf-8"))
    zone_set["zoneSetRevisionId"] = ZONE_SET_REVISION_ID
    zone_set["networkRevisionId"] = NETWORK_REVISION_ID
    return zone_set


@pytest.fixture
def fake_pipeline(monkeypatch: pytest.MonkeyPatch) -> None:
    """FAKE: replaces ``build_artifacts`` so a build succeeds without running SUMO."""
    monkeypatch.setattr(orchestrator, "build_artifacts", fake_build_artifacts)


def gateway_edges(zone_set: dict[str, Any], directions: tuple[str, ...]) -> list[dict[str, str]]:
    """Every gateway edge of the fixture zone set, directions cycling through ``directions``."""
    edges: list[dict[str, str]] = []
    for feature in zone_set["features"]:
        props = feature["properties"]
        if props["kind"] != "SURROUNDING":
            continue
        for k, edge_id in enumerate(props["gatewayEdgeIds"]):
            edges.append(
                {
                    "zoneId": props["zoneId"],
                    "edgeId": edge_id,
                    "direction": directions[k % len(directions)],
                }
            )
    return edges


def default_world(
    tmp_path: Path,
    net_bytes: bytes,
    zone_set: dict[str, Any],
    *,
    directions: tuple[str, ...] = ("IN", "OUT", "BOTH"),
    demand_revision_ids: tuple[str, ...] = (),
    version: str = VERSION,
) -> World:
    inputs = {
        "schemaVersion": "1.0.0",
        "networkRevisionId": NETWORK_REVISION_ID,
        "zoneSetRevisionId": ZONE_SET_REVISION_ID,
        "assumptionsVersion": version,
        "internalZoneId": "zone-rio-poniente",
        "gatewayEdges": gateway_edges(zone_set, directions),
    }
    world = make_world(
        tmp_path,
        request=inputs,
        zone_set=zone_set,
        net_xml=net_bytes,
        demand_revision_ids=demand_revision_ids,
    )
    items_pk = world.store.items[(project_pk(PROJECT_ID), "META")]["ProjectItemsPK"]
    area = world.store.items[(project_pk(PROJECT_ID), area_sk(AREA_ID))]
    area["defaultDemand"] = {"status": "BUILDING", "assumptionsVersion": version}
    world.store.seed(
        {
            "PK": project_pk(PROJECT_ID),
            "SK": demand_build_sk(DEMAND_BUILD_ID),
            "ProjectItemsPK": items_pk,
            "demandBuildId": DEMAND_BUILD_ID,
            "projectId": PROJECT_ID,
            "zoneSetRevisionId": ZONE_SET_REVISION_ID,
            "networkRevisionId": NETWORK_REVISION_ID,
            "status": "PENDING",
            "origin": "DEFAULT",
        }
    )
    return world


def area_of(world: World) -> dict[str, Any]:
    item = world.store.get_item(project_pk(PROJECT_ID), area_sk(AREA_ID))
    assert item is not None
    return item


def test_default_build_publishes_a_labelled_default_revision(
    tmp_path: Path, net_bytes: bytes, fixture_zone_set: dict[str, Any], fake_pipeline: None
) -> None:
    world = default_world(tmp_path, net_bytes, fixture_zone_set, demand_revision_ids=("demand-d1",))
    result = run_build(world.job, world.deps)
    assert result.status == "READY" and result.demand_revision_id == "demand-d1"

    manifest = parse_contract(
        "DemandRevisionManifest",
        load_json(world.blobs.get(f"projects/{PROJECT_ID}/demand/demand-d1/manifest.json")),
    ).value
    assert isinstance(manifest, DemandRevisionManifest)
    wire = load_json(world.blobs.get(f"projects/{PROJECT_ID}/demand/demand-d1/manifest.json"))
    assert wire["origin"] == "DEFAULT"
    assert wire["assumptionsVersion"] == VERSION
    assert wire["synthetic"] is True and wire["dataLabel"] == "SYNTHETIC_DEMAND"
    assert wire["seed"] == 42
    profile = wire["assumptions"]["defaultProfile"]
    assert profile["gatewayEdgeCapVehiclesPerHour"] == 1200
    assert profile["tripBudget"] == 10_000
    assert (
        profile["gatewayEdgeCount"]
        == len(profile["gatewayCapacities"]) + profile["excludedGatewayEdges"]
    )
    assert 0 < profile["budgetScale"] <= 1.0

    pointer = world.store.get_item(project_pk(PROJECT_ID), demand_pointer_sk("demand-d1"))
    assert pointer is not None
    assert pointer["origin"] == "DEFAULT" and pointer["assumptionsVersion"] == VERSION
    assert pointer["synthetic"] is True and pointer["dataLabel"] == "SYNTHETIC_DEMAND"
    assert parse_contract("DemandPointer", strip_key_attributes(pointer)).ok

    area = area_of(world)
    assert area["status"] == "READY" and area["networkRevisionId"] == NETWORK_REVISION_ID
    assert area["defaultDemand"] == {
        "status": "READY",
        "assumptionsVersion": VERSION,
        "zoneSetRevisionId": ZONE_SET_REVISION_ID,
        "demandRevisionId": "demand-d1",
    }
    assert world.build_item()["status"] == "READY"


def test_a_second_default_build_of_the_same_inputs_reuses_the_revision(
    tmp_path: Path, net_bytes: bytes, fixture_zone_set: dict[str, Any], fake_pipeline: None
) -> None:
    world = default_world(
        tmp_path, net_bytes, fixture_zone_set, demand_revision_ids=("demand-d1", "demand-d2")
    )
    first = run_build(world.job, world.deps)
    # A retry builds a new Demand_Build over the same inputs; the claim returns the same revision.
    items_pk = world.store.items[(project_pk(PROJECT_ID), "META")]["ProjectItemsPK"]
    world.store.seed(
        {
            "PK": project_pk(PROJECT_ID),
            "SK": demand_build_sk("dbuild-0002"),
            "ProjectItemsPK": items_pk,
            "demandBuildId": "dbuild-0002",
            "projectId": PROJECT_ID,
            "zoneSetRevisionId": ZONE_SET_REVISION_ID,
            "networkRevisionId": NETWORK_REVISION_ID,
            "status": "PENDING",
            "origin": "DEFAULT",
        }
    )
    second_key = "projects/prj-test/demand-builds/dbuild-0002/inputs.json"
    world.blobs.seed(second_key, world.blobs.get(world.job.input_key))
    second = run_build(
        JobInput(
            PROJECT_ID, "dbuild-0002", "projects/prj-test/demand-builds/dbuild-0002/inputs.json"
        ),
        world.deps,
    )
    assert first.status == second.status == "READY"
    assert second.reused and second.demand_revision_id == first.demand_revision_id
    assert len(world.pointer_items()) == 1


def test_no_gateway_with_a_sink_fails_without_a_pointer_and_leaves_the_area_ready(
    tmp_path: Path, net_bytes: bytes, fixture_zone_set: dict[str, Any], fake_pipeline: None
) -> None:
    world = default_world(tmp_path, net_bytes, fixture_zone_set, directions=("IN",))
    result = run_build(world.job, world.deps)
    assert result.status == "FAILED" and result.demand_revision_id is None
    assert result.error is not None and result.error.code == "DEFAULT_DEMAND_NO_GATEWAYS"
    assert world.pointer_items() == [] and world.demand_objects() == []
    area = area_of(world)
    assert area["status"] == "READY" and area["networkRevisionId"] == NETWORK_REVISION_ID
    assert area["defaultDemand"] == {
        "status": "FAILED",
        "assumptionsVersion": VERSION,
        "failure": {"code": "DEFAULT_DEMAND_NO_GATEWAYS", "retryable": False},
    }
    assert world.build_item()["status"] == "FAILED"


def test_unroutable_default_fails_as_a_user_build_does_and_shows_failed(
    tmp_path: Path,
    net_bytes: bytes,
    fixture_zone_set: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def mostly_unroutable(req: Any, *args: Any, **kwargs: Any) -> Any:
        del args, kwargs
        return fake_outputs(req, unroutable_by_class={"passenger": 500})

    monkeypatch.setattr(orchestrator, "build_artifacts", mostly_unroutable)
    world = default_world(tmp_path, net_bytes, fixture_zone_set, demand_revision_ids=("demand-d1",))
    result = run_build(world.job, world.deps)
    assert result.status == "FAILED"
    assert result.error is not None and result.error.code == "DEMAND_UNROUTABLE_THRESHOLD"
    # Same failure rules as a user build (16.1): the gate fails before persistence starts, so the
    # build is FAILED with its code and no Demand_Pointer exists (Requirement 10 criterion 6).
    assert result.demand_revision_id is None and world.pointer_items() == []
    assert world.build_item()["status"] == "FAILED"
    assert area_of(world)["defaultDemand"]["failure"] == {
        "code": "DEMAND_UNROUTABLE_THRESHOLD",
        "retryable": False,
    }
    assert area_of(world)["status"] == "READY"


def test_a_user_build_does_not_touch_default_demand(tmp_path: Path, fake_pipeline: None) -> None:
    world = make_world(tmp_path, demand_revision_ids=("demand-u1",))
    area = world.store.items[(project_pk(PROJECT_ID), area_sk(AREA_ID))]
    area["defaultDemand"] = {"status": "BUILDING", "assumptionsVersion": VERSION}
    result = run_build(world.job, world.deps)
    assert result.status == "READY"
    pointer = world.store.get_item(project_pk(PROJECT_ID), demand_pointer_sk("demand-u1"))
    assert pointer is not None and "origin" not in pointer and "assumptionsVersion" not in pointer
    assert area_of(world)["defaultDemand"]["status"] == "BUILDING"


def test_default_fingerprint_adds_origin_and_version_and_user_fingerprint_is_unchanged() -> None:
    request, _, _ = draft_fixture("valid")
    request.update(request_dict())
    req = apply_default_time_profile(load_request(canonical_json(request).encode()))
    common = {"generator_version": "g", "sumo_version": "1.28.0", "vtype_defaults_version": "v"}
    user = fingerprint_inputs(req, **common)
    assert "origin" not in user and "assumptionsVersion" not in user
    assert user == fingerprint_inputs(req, origin="USER", **common)
    default = fingerprint_inputs(req, origin="DEFAULT", assumptions_version=VERSION, **common)
    assert default["origin"] == "DEFAULT" and default["assumptionsVersion"] == VERSION
    assert {k: v for k, v in default.items() if k not in ("origin", "assumptionsVersion")} == user


def test_a_default_manifest_without_the_synthetic_label_is_refused() -> None:
    base = {"origin": "DEFAULT", "synthetic": True, "dataLabel": "SYNTHETIC_DEMAND"}
    refuse_unlabelled_default(dict(base))  # labelled: accepted
    for broken in ({"synthetic": False}, {"dataLabel": "OBSERVED"}, {"synthetic": None}):
        with pytest.raises(BuilderError) as caught:
            refuse_unlabelled_default({**base, **broken})
        assert caught.value.code == "INTERNAL_ERROR"
    refuse_unlabelled_default({"origin": "USER", "synthetic": True})  # not a default: no rule


def test_a_default_manifest_needs_its_profile(tmp_path: Path) -> None:
    del tmp_path
    request, _, _ = draft_fixture("valid")
    request.update(request_dict())
    req = apply_default_time_profile(load_request(canonical_json(request).encode()))
    outputs = fake_outputs(req)
    from simtj_demand.manifest import DemandKeys  # noqa: PLC0415

    with pytest.raises(BuilderError) as caught:
        build_manifest(
            demand_revision_id="demand-x",
            req=req,
            outputs=outputs,
            report=outputs.report,
            keys=DemandKeys.for_revision(PROJECT_ID, "demand-x"),
            sumo_version="1.28.0",
            fingerprint="sha256:" + "0" * 64,
            correlation_id="11111111-1111-4111-8111-111111111111",
            created_at="2026-11-18T00:00:00.000Z",
            origin="DEFAULT",
            assumptions_version=VERSION,
            default_profile=None,
        )
    assert caught.value.code == "INTERNAL_ERROR"


def test_a_user_pointer_stays_unchanged_and_a_default_pointer_names_its_origin() -> None:
    common: dict[str, Any] = {
        "project_id": PROJECT_ID,
        "demand_revision_id": "demand-x",
        "network_revision_id": NETWORK_REVISION_ID,
        "zone_set_revision_id": ZONE_SET_REVISION_ID,
        "demand_build_id": DEMAND_BUILD_ID,
        "input_fingerprint": "sha256:" + "1" * 64,
        "status": "FAILED",
        "correlation_id": "11111111-1111-4111-8111-111111111111",
        "created_at": "2026-11-18T00:00:00.000Z",
        "failure_code": "DEMAND_UNROUTABLE_THRESHOLD",
    }
    user = demand_pointer_item(**common)
    assert "origin" not in user and "assumptionsVersion" not in user
    default = demand_pointer_item(**common, origin="DEFAULT", assumptions_version=VERSION)
    assert default["origin"] == "DEFAULT" and default["assumptionsVersion"] == VERSION
    assert isinstance(
        parse_contract("DemandPointer", strip_key_attributes(default)).value, DemandPointer
    )


def test_the_stub_tool_runner_is_never_used_by_a_default_build(
    tmp_path: Path, net_bytes: bytes, fixture_zone_set: dict[str, Any], fake_pipeline: None
) -> None:
    runner = RecordingToolRunner()
    world = default_world(tmp_path, net_bytes, fixture_zone_set, demand_revision_ids=("demand-d1",))
    world.runner = runner
    assert run_build(world.job, world.deps).status == "READY"
    assert runner.calls == []  # the fake pipeline ran no tool


@pytest.mark.xfail(
    strict=True,
    reason=(
        "BLOCKED on contracts-agent: Contract DefaultProfile.vehicleClassSplit accepts only "
        "passenger and truck, so a 1.1.0 manifest fails DemandRevisionManifest validation. "
        "Remove this mark when DefaultProfile accepts motorcycle and motorcycleVehiclesPerHour."
    ),
)
def test_default_1_1_0_build_publishes_motorcycles_and_records_the_version(
    tmp_path: Path, net_bytes: bytes, fixture_zone_set: dict[str, Any], fake_pipeline: None
) -> None:
    """3d-sumo-scene 14.5, 14.6: motorcycle cells in the request and the profile."""
    world = default_world(
        tmp_path,
        net_bytes,
        fixture_zone_set,
        demand_revision_ids=("demand-d2",),
        version=VERSION_1_1_0,
    )
    result = run_build(world.job, world.deps)
    assert result.status == "READY", result.error
    wire = load_json(world.blobs.get(f"projects/{PROJECT_ID}/demand/demand-d2/manifest.json"))
    assert wire["origin"] == "DEFAULT" and wire["assumptionsVersion"] == VERSION_1_1_0
    assert wire["synthetic"] is True and wire["dataLabel"] == "SYNTHETIC_DEMAND"
    totals = wire["assumptions"]["odTotalsByVehicleClass"]
    classes = {name for name, trips in totals.items() if trips > 0}
    assert classes == {"passenger", "motorcycle", "truck"}
    profile = wire["assumptions"]["defaultProfile"]
    assert profile["vehicleClassSplit"] == {"passenger": 0.87, "motorcycle": 0.05, "truck": 0.08}
    assert profile["motorcycleVehiclesPerHour"] > 0
    pointer = world.store.get_item(project_pk(PROJECT_ID), demand_pointer_sk("demand-d2"))
    assert pointer is not None and pointer["assumptionsVersion"] == VERSION_1_1_0


def test_an_unpublished_assumptions_version_fails_the_build(
    tmp_path: Path, net_bytes: bytes, fixture_zone_set: dict[str, Any], fake_pipeline: None
) -> None:
    world = default_world(tmp_path, net_bytes, fixture_zone_set, version="default-demand-9.9.9")
    result = run_build(world.job, world.deps)
    assert result.status == "FAILED"
    assert result.error is not None and result.error.code == "INTERNAL_ERROR"


def test_unroutable_motorcycles_fail_a_1_1_0_build_with_the_threshold_code(
    tmp_path: Path,
    net_bytes: bytes,
    fixture_zone_set: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """3d-sumo-scene 14.9: motorcycle trips count against ``maxUnroutableFraction`` as any class."""

    def motorcycles_unroutable(req: Any, *args: Any, **kwargs: Any) -> Any:
        del args, kwargs
        all_motorcycle = sum(
            c.vehicles_per_hour for c in req.od_matrix if c.vehicle_class == "motorcycle"
        )
        assert all_motorcycle > 0
        # Every motorcycle trip is unroutable, and there are more than the 5% limit allows.
        trips = fake_outputs(req).report.by_vehicle_class["motorcycle"].requested_trips
        return fake_outputs(req, unroutable_by_class={"motorcycle": trips})

    monkeypatch.setattr(orchestrator, "build_artifacts", motorcycles_unroutable)
    world = default_world(
        tmp_path,
        net_bytes,
        fixture_zone_set,
        demand_revision_ids=("demand-d3",),
        version=VERSION_1_1_0,
    )
    result = run_build(world.job, world.deps)
    assert result.status == "FAILED"
    assert result.error is not None and result.error.code == "DEMAND_UNROUTABLE_THRESHOLD"
    assert result.demand_revision_id is None and world.pointer_items() == []
