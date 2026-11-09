"""Unit tests for ``orchestrator.run_build`` and ``persist`` (tasks 10.3 to 10.5, X-11).

All ports are FAKES (``testing/fakes.py``). The SUMO pipeline is replaced by
``fake_build_artifacts`` wherever a test needs a successful build, and the tool runners are the
blocking and exiting fakes: no SUMO tool runs here. Volumes are synthetic assumptions.
"""

import json
import re
from pathlib import Path
from typing import Any

import pytest
from simtj_contracts import MAX_METADATA_ITEM_BYTES
from simtj_contracts.validation import to_wire

from simtj_demand import orchestrator
from simtj_demand.allocation import cell_trip_total
from simtj_demand.aws_store import project_pk
from simtj_demand.errors import BuilderError, to_error_envelope
from simtj_demand.orchestrator import run_build
from simtj_demand.request import apply_default_time_profile, load_request
from simtj_demand.semantics import DemandLimits
from simtj_demand.testing.fakes import (
    BlockingToolRunner,
    ExitingToolRunner,
    RecordingToolRunner,
)
from simtj_demand.testing.world import (
    DEFAULT_LIMITS,
    DEMAND_BUILD_ID,
    PROJECT_ID,
    World,
    draft_fixture,
    draft_fixture_names,
    fake_build_artifacts,
    make_world,
    request_dict,
)

CID = "11111111-1111-4111-8111-111111111111"


@pytest.fixture
def fake_pipeline(monkeypatch: pytest.MonkeyPatch) -> None:
    """FAKE: replaces ``build_artifacts`` so a build succeeds without running SUMO."""
    monkeypatch.setattr(orchestrator, "build_artifacts", fake_build_artifacts)


def assert_failed_before_persistence(world: World, code: str) -> Any:
    result = run_build(world.job, world.deps)
    assert result.status == "FAILED"
    assert result.error is not None and result.error.code == code
    assert result.demand_revision_id is None
    assert world.demand_objects() == []
    assert world.pointer_items() == []
    assert world.claim_items() == []
    assert "demand_revision_id" not in world.ids.calls
    build = world.build_item()
    assert build["status"] == "FAILED"
    assert build["failure"]["code"] == code
    assert "demandRevisionId" not in build
    assert build["ProjectItemsPK"] == f"PROJECTITEMS#{PROJECT_ID}"
    envelope = to_wire(to_error_envelope(result.error, result.correlation_id))
    assert "demandRevisionId" not in json.dumps(envelope)
    return result


# --- preconditions (1.3 to 1.8) -----------------------------------------------------------


def test_network_not_ready_when_area_is_not_ready(tmp_path: Path) -> None:
    world = make_world(tmp_path)
    world.store.items[(project_pk(PROJECT_ID), "AREA#area-test")]["status"] = "PREPARING"
    assert_failed_before_persistence(world, "NETWORK_NOT_READY")


def test_network_not_ready_on_another_network_revision(tmp_path: Path) -> None:
    world = make_world(tmp_path)
    world.store.items[(project_pk(PROJECT_ID), "AREA#area-test")]["networkRevisionId"] = "net-0002"
    assert_failed_before_persistence(world, "NETWORK_NOT_READY")


def test_zone_set_not_ready_when_absent(tmp_path: Path) -> None:
    world = make_world(tmp_path)
    del world.store.items[(project_pk(PROJECT_ID), "ZONESET#zones-0001")]
    assert_failed_before_persistence(world, "ZONE_SET_NOT_READY")


def test_zone_set_not_ready_when_it_belongs_to_another_project(tmp_path: Path) -> None:
    world = make_world(tmp_path)
    world.store.items[(project_pk(PROJECT_ID), "ZONESET#zones-0001")]["projectId"] = "prj-other"
    assert_failed_before_persistence(world, "ZONE_SET_NOT_READY")


def test_zone_set_not_ready_when_status_is_not_ready(tmp_path: Path) -> None:
    world = make_world(tmp_path)
    world.store.items[(project_pk(PROJECT_ID), "ZONESET#zones-0001")]["status"] = "PENDING"
    assert_failed_before_persistence(world, "ZONE_SET_NOT_READY")


def test_zone_set_network_mismatch(tmp_path: Path) -> None:
    world = make_world(tmp_path)
    world.store.items[(project_pk(PROJECT_ID), "ZONESET#zones-0001")]["networkRevisionId"] = (
        "net-0002"
    )
    assert_failed_before_persistence(world, "ZONE_SET_NETWORK_MISMATCH")


@pytest.mark.parametrize("suffix", ["zones.taz.xml", "zones.geojson", "manifest.json"])
def test_zone_set_checksum_mismatch(tmp_path: Path, suffix: str) -> None:
    world = make_world(tmp_path)
    key = next(k for k in world.blobs.objects if k.endswith(f"zone-sets/zones-0001/{suffix}"))
    world.blobs.objects[key] += b" "
    assert_failed_before_persistence(world, "ZONE_SET_CHECKSUM_MISMATCH")


def test_network_checksum_mismatch(tmp_path: Path) -> None:
    world = make_world(tmp_path)
    key = next(k for k in world.blobs.objects if k.endswith("/network.net.xml"))
    world.blobs.objects[key] += b" "
    assert_failed_before_persistence(world, "NETWORK_CHECKSUM_MISMATCH")


def test_network_gzip_is_decompressed_before_the_checksum(tmp_path: Path) -> None:
    import gzip

    world = make_world(tmp_path, runner=BlockingToolRunner())
    key = next(k for k in world.blobs.objects if k.endswith("/network.net.xml"))
    world.blobs.objects[key + ".gz"] = gzip.compress(world.blobs.objects.pop(key))
    world.deps_overrides["network_gzip"] = True
    result = run_build(world.job, world.deps)
    assert result.error is not None and result.error.code == "DEMAND_BUILD_TIMEOUT"


def test_schema_failure_reads_only_the_input_key(tmp_path: Path) -> None:
    request = request_dict()
    del request["seed"]
    world = make_world(tmp_path, request=request)
    result = assert_failed_before_persistence(world, "VALIDATION_ERROR")
    assert world.blobs.read_log == [world.job.input_key]
    assert result.error.issues


def test_bus_cell_with_unknown_zone_gives_od_bus_not_allowed(tmp_path: Path) -> None:
    request = request_dict()
    request["odMatrix"][0].update(vehicleClass="bus", destinationZoneId="zone-unknown")
    world = make_world(tmp_path, request=request)
    assert_failed_before_persistence(world, "OD_BUS_NOT_ALLOWED")
    assert world.blobs.read_log == [world.job.input_key]


def test_already_started_build_is_skipped(tmp_path: Path) -> None:
    world = make_world(tmp_path)
    world.store.items[(project_pk(PROJECT_ID), f"DBUILD#{DEMAND_BUILD_ID}")]["status"] = "READY"
    result = run_build(world.job, world.deps)
    assert result.status == "SKIPPED"
    assert world.blobs.read_log == [world.job.input_key]
    assert world.logger.of("demand.build.failed") == []


@pytest.mark.parametrize("name", draft_fixture_names())
def test_builder_expectation_of_every_demand_draft_fixture(tmp_path: Path, name: str) -> None:
    request, zone_set, expected = draft_fixture(name)
    runner = BlockingToolRunner()
    world = make_world(tmp_path, request=request, zone_set=zone_set, runner=runner)
    result = run_build(world.job, world.deps)
    builder = expected["builder"]
    assert result.status == "FAILED" and result.error is not None
    if builder.get("ok"):
        # Accepted by both layers: the build reached the (fake, blocking) tools.
        assert result.error.code == "DEMAND_BUILD_TIMEOUT"
        assert runner.calls == 1
        return
    assert result.error.code == builder["code"]
    assert runner.calls == 0
    assert world.demand_objects() == [] and world.pointer_items() == []
    actual = [(i.path, i.code) for i in result.error.issues]
    if "fieldErrors" in builder:
        assert actual == [(e["path"], e["code"]) for e in builder["fieldErrors"]]
    else:
        for path in builder["paths"]:  # an expected path is the issue path or its ancestor
            assert any(p == path or (p or "").startswith(path + "/") for p, _ in actual), actual


# --- tools and outcome --------------------------------------------------------------------


def test_blocking_tool_gives_timeout_and_no_pointer(tmp_path: Path) -> None:
    runner = BlockingToolRunner()
    world = make_world(tmp_path, runner=runner)
    result = assert_failed_before_persistence(world, "DEMAND_BUILD_TIMEOUT")
    assert result.error.retryable is True  # 5.4
    assert runner.calls == 1


def test_exiting_tool_gives_tool_failed(tmp_path: Path) -> None:
    runner = ExitingToolRunner()
    world = make_world(tmp_path, runner=runner)
    result = assert_failed_before_persistence(world, "DEMAND_TOOL_FAILED")
    assert result.error.details == {"tool": "od2trips"}


def test_deadline_is_start_plus_limit_minus_reserve(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[float] = []

    def spy(*args: Any, deadline: float, **kwargs: Any) -> Any:
        seen.append(deadline)
        return fake_build_artifacts(*args, deadline=deadline, **kwargs)

    monkeypatch.setattr(orchestrator, "build_artifacts", spy)
    world = make_world(tmp_path)
    start = world.clock.monotonic()
    run_build(world.job, world.deps)
    assert seen == [start + DEFAULT_LIMITS.max_demand_build_seconds - 30]


def _total(world: World) -> int:
    request = apply_default_time_profile(load_request(world.blobs.objects[world.job.input_key]))
    window = request.time_profile.time_window  # type: ignore[union-attr]
    return sum(cell_trip_total(c.vehicles_per_hour, window) for c in request.od_matrix)


def test_trip_cap_exceeded_runs_no_tool(tmp_path: Path) -> None:
    runner = RecordingToolRunner()
    world = make_world(tmp_path, runner=runner)
    total = _total(world)
    world.limits = DemandLimits(total - 1, 7200, 900, 0.02)
    result = assert_failed_before_persistence(world, "DEMAND_TRIP_CAP_EXCEEDED")
    assert result.error.details == {"totalTrips": total}
    assert runner.calls == []


def test_trip_cap_boundary_is_inclusive(tmp_path: Path) -> None:
    runner = BlockingToolRunner()
    world = make_world(tmp_path, runner=runner)
    world.limits = DemandLimits(_total(world), 7200, 900, 0.02)
    run_build(world.job, world.deps)
    assert runner.calls == 1


def test_zero_trips_stop_with_demand_empty_and_no_tool(tmp_path: Path) -> None:
    request = request_dict()
    for cell in request["odMatrix"]:
        cell["vehiclesPerHour"] = 0
    runner = RecordingToolRunner()
    world = make_world(tmp_path, request=request, runner=runner)
    assert_failed_before_persistence(world, "DEMAND_EMPTY")
    assert runner.calls == []


def test_unexpected_exception_becomes_internal_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def boom(*args: Any, **kwargs: Any) -> Any:
        raise RuntimeError("secret internal detail")

    monkeypatch.setattr(orchestrator, "build_artifacts", boom)
    world = make_world(tmp_path)
    result = assert_failed_before_persistence(world, "INTERNAL_ERROR")
    assert "secret" not in result.error.message
    assert "secret" not in json.dumps(world.build_item())


# --- persistence --------------------------------------------------------------------------


def _build_again(world: World, build_id: str, request: dict[str, Any] | None = None) -> Any:
    """Add another PENDING Demand_Build (and its inputs) to the same world and run it."""
    from simtj_contracts import demand_build_inputs_key
    from simtj_contracts.canonical_json import canonical_json

    key = demand_build_inputs_key(project_id=PROJECT_ID, demand_build_id=build_id)
    world.blobs.seed(key, canonical_json(request or request_dict()).encode())
    base = world.build_item()
    world.store.seed({**base, "SK": f"DBUILD#{build_id}", "demandBuildId": build_id})
    world.store.items[(project_pk(PROJECT_ID), f"DBUILD#{build_id}")]["status"] = "PENDING"
    job = type(world.job)(PROJECT_ID, build_id, key, world.job.correlation_id)
    return run_build(job, world.deps)


def test_happy_path_publishes_five_objects_then_the_pointer(
    tmp_path: Path, fake_pipeline: None
) -> None:
    world = make_world(tmp_path)
    result = run_build(world.job, world.deps)
    assert result.status == "READY" and result.reused is False
    revision = result.demand_revision_id
    assert revision is not None and re.fullmatch(r"demand-[0-9a-z]{26}", revision)
    prefix = f"projects/{PROJECT_ID}/demand/{revision}/"
    assert world.blobs.write_log == [
        prefix + n
        for n in ("od-inputs.json", "vtypes.add.xml", "trips.trips.xml", "routes.rou.xml")
    ] + [prefix + "manifest.json"]
    pointer = world.store.get_item(project_pk(PROJECT_ID), f"DEMAND#{revision}")
    assert pointer is not None and pointer["status"] == "READY"
    assert pointer["manifestS3Key"] == prefix + "manifest.json"
    assert pointer["GSI1PK"] == "ZONESET#zones-0001#DEMANDS"
    assert pointer["synthetic"] is True and pointer["dataLabel"] == "SYNTHETIC_DEMAND"
    build = world.build_item()
    assert (build["status"], build["demandRevisionId"]) == ("READY", revision)
    assert build["ProjectItemsPK"] == f"PROJECTITEMS#{PROJECT_ID}"
    assert len(world.claim_items()) == 1
    manifest = json.loads(world.blobs.objects[prefix + "manifest.json"])
    assert manifest["synthetic"] is True and manifest["dataLabel"] == "SYNTHETIC_DEMAND"
    assert world.blobs.content_types[prefix + "routes.rou.xml"] == "application/xml"
    assert world.blobs.content_types[prefix + "manifest.json"] == "application/json"


def test_same_inputs_reuse_the_existing_revision_and_write_no_object(
    tmp_path: Path, fake_pipeline: None
) -> None:
    world = make_world(tmp_path)
    first = run_build(world.job, world.deps)
    writes = list(world.blobs.write_log)
    again = _build_again(world, "dbuild-0002")
    assert again.status == "READY" and again.reused is True
    assert again.demand_revision_id == first.demand_revision_id
    assert world.blobs.write_log == writes
    assert world.ids.calls.count("demand_revision_id") == 1
    second = world.store.get_item(project_pk(PROJECT_ID), "DBUILD#dbuild-0002")
    assert second["demandRevisionId"] == first.demand_revision_id


def test_an_edit_gives_a_new_revision_and_leaves_the_old_one_unchanged(
    tmp_path: Path, fake_pipeline: None
) -> None:
    world = make_world(tmp_path)
    first = run_build(world.job, world.deps)
    old_objects = {k: v for k, v in world.blobs.objects.items() if first.demand_revision_id in k}
    old_items = {
        k: dict(v) for k, v in world.store.items.items() if first.demand_revision_id in str(v)
    }
    edited = _build_again(world, "dbuild-0002", request_dict(seed=4321))
    assert edited.status == "READY" and edited.reused is False
    assert edited.demand_revision_id != first.demand_revision_id
    assert {k: world.blobs.objects[k] for k in old_objects} == old_objects
    assert {k: dict(world.store.items[k]) for k in old_items} == old_items
    assert len(world.claim_items()) == 2 and len(world.pointer_items()) == 2


def test_project_deleting_rejects_publication_without_a_pointer(
    tmp_path: Path, fake_pipeline: None
) -> None:
    world = make_world(tmp_path)
    world.store.items[(project_pk(PROJECT_ID), "META")]["deleting"] = True
    result = run_build(world.job, world.deps)
    assert result.status == "FAILED" and result.error is not None
    assert result.error.code == "DEMAND_PERSIST_FAILED" and result.error.retryable is True
    assert result.demand_revision_id is not None  # the ID existed; no pointer for it (X-11)
    assert world.blobs.delete_log == list(reversed(world.blobs.write_log))
    assert len(world.blobs.write_log) == 5 and world.demand_objects() == []
    assert world.pointer_items() == [] and world.claim_items() == []
    build = world.build_item()
    assert build["status"] == "FAILED" and build["failure"]["code"] == "DEMAND_PERSIST_FAILED"
    assert "demandRevisionId" not in build


def test_project_items_pk_survives_every_demand_build_transition(
    tmp_path: Path, fake_pipeline: None
) -> None:
    pk_value = f"PROJECTITEMS#{PROJECT_ID}"
    world = make_world(tmp_path)
    seen: list[tuple[str, str | None]] = []
    world.store.before_transact = lambda s: seen.append(
        (
            s.items[(project_pk(PROJECT_ID), f"DBUILD#{DEMAND_BUILD_ID}")]["status"],
            s.items[(project_pk(PROJECT_ID), f"DBUILD#{DEMAND_BUILD_ID}")].get("ProjectItemsPK"),
        )
    )
    run_build(world.job, world.deps)
    assert seen == [("BUILDING", pk_value)]
    assert world.build_item()["ProjectItemsPK"] == pk_value  # READY
    failed = make_world(tmp_path / "f")
    del failed.store.items[(project_pk(PROJECT_ID), "ZONESET#zones-0001")]
    run_build(failed.job, failed.deps)
    assert failed.build_item()["status"] == "FAILED"
    assert failed.build_item()["ProjectItemsPK"] == pk_value


def test_other_persist_failures_follow_the_design(tmp_path: Path, fake_pipeline: None) -> None:
    # An upload fails: keys deleted in reverse, FAILED pointer (no GSI1) then FAILED build.
    world = make_world(tmp_path)
    world.ids = type(world.ids)(demand_revision_ids=("demand-fixed1",))
    world.blobs.fail_put[f"projects/{PROJECT_ID}/demand/demand-fixed1/trips.trips.xml"] = OSError()
    result = run_build(world.job, world.deps)
    assert result.demand_revision_id == "demand-fixed1"
    assert result.error is not None and result.error.code == "DEMAND_PERSIST_FAILED"
    assert world.blobs.delete_log == list(reversed(world.blobs.write_log)) != []
    pointer = world.store.get_item(project_pk(PROJECT_ID), "DEMAND#demand-fixed1")
    assert pointer is not None and pointer["status"] == "FAILED"
    assert "GSI1PK" not in pointer and pointer["failure"] == {"code": "DEMAND_PERSIST_FAILED"}
    assert world.build_item()["failure"]["code"] == "DEMAND_PERSIST_FAILED"
    assert world.claim_items() == []


def test_lost_claim_race_points_the_build_at_the_winner(
    tmp_path: Path, fake_pipeline: None
) -> None:
    world = make_world(tmp_path)

    def winner_publishes(store: Any) -> None:
        fingerprint_sk = None
        # Another build publishes the same inputs first: seed the claim at the real fingerprint.
        from simtj_demand import orchestrator as o

        fingerprint_sk = o.fingerprint_claim_sk(captured["fingerprint"])
        store.seed(
            {"PK": project_pk(PROJECT_ID), "SK": fingerprint_sk, "demandRevisionId": "demand-win"}
        )

    captured: dict[str, str] = {}
    real_persist = orchestrator.persist

    def spy(ctx: Any, outputs: Any, deps: Any) -> str:
        captured["fingerprint"] = ctx.fingerprint
        return real_persist(ctx, outputs, deps)

    world.store.before_transact = winner_publishes
    import simtj_demand.orchestrator as module

    module.persist, saved = spy, module.persist
    try:
        result = run_build(world.job, world.deps)
    finally:
        module.persist = saved
    assert result.status == "READY" and result.demand_revision_id == "demand-win"
    assert world.build_item()["demandRevisionId"] == "demand-win"
    assert world.pointer_items() == [] and world.demand_objects() == []


def test_build_already_failed_by_the_failure_handler_marks_the_id_failed(
    tmp_path: Path, fake_pipeline: None
) -> None:
    world = make_world(tmp_path)

    def failure_handler_wins(store: Any) -> None:
        item = store.items[(project_pk(PROJECT_ID), f"DBUILD#{DEMAND_BUILD_ID}")]
        item["status"] = "FAILED"
        item["failure"] = {"code": "DEMAND_BUILD_TIMEOUT"}

    world.store.before_transact = failure_handler_wins
    result = run_build(world.job, world.deps)
    assert result.error is not None and result.error.code == "DEMAND_BUILD_TIMEOUT"
    pointer = world.store.get_item(project_pk(PROJECT_ID), f"DEMAND#{result.demand_revision_id}")
    assert pointer is not None and pointer["failure"] == {"code": "DEMAND_BUILD_TIMEOUT"}
    assert world.demand_objects() == []


def test_sigterm_after_the_id_exists_writes_the_pointer_before_the_build(
    tmp_path: Path, fake_pipeline: None
) -> None:
    world = make_world(tmp_path)
    world.blobs.fail_put[next_key := f"projects/{PROJECT_ID}/demand/demand-term/routes.rou.xml"] = (
        BuilderError("DEMAND_BUILD_TIMEOUT")
    )
    world.ids = type(world.ids)(demand_revision_ids=("demand-term",))
    result = run_build(world.job, world.deps)
    assert next_key.endswith("routes.rou.xml")
    assert result.error is not None and result.error.code == "DEMAND_BUILD_TIMEOUT"
    calls = world.store.calls
    assert calls.index("put_if_absent") < len(calls) - 1 - calls[::-1].index("update_status")
    assert world.store.items[(project_pk(PROJECT_ID), "DEMAND#demand-term")]["failure"] == {
        "code": "DEMAND_BUILD_TIMEOUT"
    }
    assert world.build_item()["failure"]["code"] == "DEMAND_BUILD_TIMEOUT"


def test_invalid_manifest_is_internal_error_with_a_failed_pointer(
    tmp_path: Path, fake_pipeline: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    def bad(**kwargs: Any) -> Any:
        raise BuilderError("INTERNAL_ERROR")

    monkeypatch.setattr(orchestrator, "build_manifest", bad)
    world = make_world(tmp_path)
    result = run_build(world.job, world.deps)
    assert result.error is not None and result.error.code == "INTERNAL_ERROR"
    assert world.blobs.write_log == []
    pointer = world.store.get_item(project_pk(PROJECT_ID), f"DEMAND#{result.demand_revision_id}")
    assert pointer is not None and pointer["failure"] == {"code": "INTERNAL_ERROR"}


def test_failed_delete_is_logged_with_its_key(tmp_path: Path, fake_pipeline: None) -> None:
    world = make_world(tmp_path)
    world.store.items[(project_pk(PROJECT_ID), "META")]["deleting"] = True
    world.ids = type(world.ids)(demand_revision_ids=("demand-del",))
    key = f"projects/{PROJECT_ID}/demand/demand-del/vtypes.add.xml"
    world.blobs.fail_delete[key] = OSError()
    run_build(world.job, world.deps)
    lines = world.logger.of("demand.cleanup.failed")
    assert [line.fields["key"] for line in lines] == [key]
    assert key in world.blobs.objects  # left for the Orphan_Sweeper


def test_maximal_demand_pointer_stays_below_the_item_limit() -> None:
    from simtj_demand.test_aws_store import test_maximal_pointer_is_below_the_metadata_item_limit

    test_maximal_pointer_is_below_the_metadata_item_limit()
    assert MAX_METADATA_ITEM_BYTES == 32768


# --- logging and correlation --------------------------------------------------------------


def test_completed_line_carries_duration_and_trip_count(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    world = make_world(tmp_path)

    def slow(*args: Any, **kwargs: Any) -> Any:
        world.clock.advance(2.5)
        return fake_build_artifacts(*args, **kwargs)

    monkeypatch.setattr(orchestrator, "build_artifacts", slow)
    run_build(world.job, world.deps)
    (line,) = world.logger.of("demand.build.completed")
    assert line.fields["durationMs"] == 2500
    assert line.fields["tripCount"] == _total(world)
    assert line.fields["demandRevisionId"].startswith("demand-")


def _manifest_correlation(world: World) -> str:
    key = next(k for k in world.blobs.objects if k.endswith("/manifest.json") and "/demand/" in k)
    return json.loads(world.blobs.objects[key])["provenance"]["correlationId"]


def test_supplied_correlation_id_is_used_everywhere(tmp_path: Path, fake_pipeline: None) -> None:
    world = make_world(tmp_path)
    run_build(world.job, world.deps)
    assert world.ids.calls.count("correlation_id") == 0
    assert world.logger.lines and all(
        ln.fields["correlationId"] == CID for ln in world.logger.lines
    )
    assert _manifest_correlation(world) == CID


def test_missing_correlation_id_is_generated_once_and_used_everywhere(
    tmp_path: Path, fake_pipeline: None
) -> None:
    world = make_world(tmp_path, correlation_id=None)
    result = run_build(world.job, world.deps)
    assert world.ids.calls.count("correlation_id") == 1
    generated = result.correlation_id
    assert re.fullmatch(r"[0-9a-f-]{36}", generated)
    assert all(ln.fields["correlationId"] == generated for ln in world.logger.lines)
    assert _manifest_correlation(world) == generated
