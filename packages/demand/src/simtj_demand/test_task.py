"""Unit tests for the Fargate entrypoint ``task.py`` (task 12.6).

Fakes injected: the in-memory Projects_Table and bucket of ``testing/fakes.py`` (FAKES, not
evidence of AWS behavior) and the stand-in ``fake_build_artifacts``, so no SUMO tool, no AWS call
and no credential is involved. ``SIGTERM`` is delivered to this process with
``signal.raise_signal`` while ``run_task`` has its handler installed; the process is not killed.
Volumes are synthetic assumptions.
"""

from __future__ import annotations

import signal
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from simtj_contracts import demand_build_inputs_key

from simtj_demand import orchestrator
from simtj_demand.aws_store import project_pk
from simtj_demand.errors import BuilderError
from simtj_demand.task import (
    REQUIRED_ENV,
    SystemClock,
    TaskPorts,
    UlidIdSource,
    run_task,
)
from simtj_demand.testing.fakes import StoreError
from simtj_demand.testing.world import (
    DEMAND_BUILD_ID,
    PROJECT_ID,
    SUMO_VERSION,
    World,
    fake_build_artifacts,
    make_world,
)


@pytest.fixture(autouse=True)
def fake_pipeline(monkeypatch: pytest.MonkeyPatch) -> None:
    """FAKE: replaces ``build_artifacts`` so a build succeeds without running SUMO."""
    monkeypatch.setattr(orchestrator, "build_artifacts", fake_build_artifacts)


def env_for(world: World) -> dict[str, str]:
    return {
        "PROJECT_ID": PROJECT_ID,
        "CORRELATION_ID": "11111111-1111-4111-8111-111111111111",
        "JOB_ID": DEMAND_BUILD_ID,
        "INPUT_KEY": demand_build_inputs_key(
            project_id=PROJECT_ID, demand_build_id=DEMAND_BUILD_ID
        ),
        "ARTIFACT_BUCKET": "test-artifacts",
        "PROJECTS_TABLE": "test-projects",
        "LIMITS_PARAMETER_PREFIX": "/simtj/test/limits",
    }


class Harness:
    """Runs ``run_task`` against a world; records the work directories it handed out."""

    def __init__(self, world: World, tmp_path: Path) -> None:
        self.world = world
        self.tmp_path = tmp_path
        self.workdirs: list[Path] = []
        self.limits_error: BuilderError | None = None

    def mkdtemp(self) -> str:
        path = self.tmp_path / f"work-{len(self.workdirs)}"
        path.mkdir()
        self.workdirs.append(path)
        return str(path)

    def ports(self, env: Any) -> TaskPorts:
        def limits() -> Any:
            if self.limits_error is not None:
                raise self.limits_error
            return self.world.limits

        return TaskPorts(
            blobs=self.world.blobs,
            runner=self.world.runner,
            clock=self.world.clock,
            ids=self.world.ids,
            limits=limits,
            sumo_version=lambda: SUMO_VERSION,
        )

    def run(self, env: dict[str, str], **kwargs: Any) -> int:
        return run_task(
            env,
            store_factory=lambda _env: self.world.store,
            ports_factory=self.ports,
            logger_factory=lambda _correlation_id: self.world.logger,
            mkdtemp=self.mkdtemp,
            **kwargs,
        )


@pytest.fixture
def harness(tmp_path: Path) -> Harness:
    world = make_world(tmp_path)
    return Harness(world, tmp_path)


def build_failure_code(world: World) -> str:
    return str(world.build_item()["failure"]["code"])


def test_success_exits_0_with_the_build_ready(harness: Harness) -> None:
    code = harness.run(env_for(harness.world))
    assert code == 0
    item = harness.world.build_item()
    assert item["status"] == "READY"
    assert item["demandRevisionId"].startswith("demand-")
    assert len(harness.world.pointer_items()) == 1


@pytest.mark.parametrize("name", REQUIRED_ENV)
def test_missing_variable_never_builds(harness: Harness, name: str) -> None:
    env = env_for(harness.world)
    del env[name]
    code = harness.run(env)
    world = harness.world
    assert world.pointer_items() == [] and world.demand_objects() == []
    if name in ("PROJECT_ID", "JOB_ID", "PROJECTS_TABLE"):
        # The build cannot be identified or reached: nothing can be written, so exit 1.
        assert code == 1
        assert world.build_item()["status"] == "PENDING"
    else:
        assert code == 0
        assert world.build_item()["status"] == "FAILED"
        assert build_failure_code(world) == "INTERNAL_ERROR"


def test_empty_variable_counts_as_missing(harness: Harness) -> None:
    env = env_for(harness.world)
    env["ARTIFACT_BUCKET"] = ""
    assert harness.run(env) == 0
    assert build_failure_code(harness.world) == "INTERNAL_ERROR"


def test_wrong_input_key_is_internal_error_and_reads_nothing(harness: Harness) -> None:
    env = env_for(harness.world)
    env["INPUT_KEY"] = demand_build_inputs_key(
        project_id=PROJECT_ID, demand_build_id="dbuild-other"
    )
    code = harness.run(env)
    assert code == 0
    assert harness.world.build_item()["status"] == "FAILED"
    assert build_failure_code(harness.world) == "INTERNAL_ERROR"
    assert harness.world.blobs.read_log == []


def test_builder_reported_failure_exits_0(harness: Harness) -> None:
    del harness.world.store.items[(project_pk(PROJECT_ID), "ZONESET#zones-0001")]
    assert harness.run(env_for(harness.world)) == 0
    assert build_failure_code(harness.world) == "ZONE_SET_NOT_READY"


def test_already_terminal_build_exits_0_and_does_nothing(harness: Harness) -> None:
    harness.world.store.items[(project_pk(PROJECT_ID), f"DBUILD#{DEMAND_BUILD_ID}")]["status"] = (
        "READY"
    )
    assert harness.run(env_for(harness.world)) == 0
    assert harness.world.pointer_items() == [] and harness.world.demand_objects() == []
    assert harness.world.build_item()["status"] == "READY"


def test_unreachable_table_exits_1(harness: Harness) -> None:
    harness.world.store.inject("update_status", StoreError("unreachable"), times=50)
    assert harness.run(env_for(harness.world)) == 1


def test_store_factory_failure_exits_1(harness: Harness) -> None:
    def broken(_env: Any) -> Any:
        raise OSError("no endpoint")

    code = run_task(
        env_for(harness.world),
        store_factory=broken,
        ports_factory=harness.ports,
        logger_factory=lambda _c: harness.world.logger,
        mkdtemp=harness.mkdtemp,
    )
    assert code == 1
    assert harness.workdirs == []


def test_limits_failure_is_recorded_as_internal_error(harness: Harness) -> None:
    harness.limits_error = BuilderError("INTERNAL_ERROR")
    assert harness.run(env_for(harness.world)) == 0
    assert build_failure_code(harness.world) == "INTERNAL_ERROR"


def test_unexpected_exception_is_internal_error_without_the_cause(
    harness: Harness, monkeypatch: pytest.MonkeyPatch
) -> None:
    def boom(*args: Any, **kwargs: Any) -> Any:
        raise RuntimeError("secret internal detail")

    monkeypatch.setattr("simtj_demand.task.run_build", boom)
    assert harness.run(env_for(harness.world)) == 0
    item = harness.world.build_item()
    assert item["failure"]["code"] == "INTERNAL_ERROR"
    assert "secret" not in str(item)


def test_workdir_removed_after_success_and_after_failure(harness: Harness) -> None:
    assert harness.run(env_for(harness.world)) == 0
    (first,) = harness.workdirs
    assert not first.exists()

    del harness.world.store.items[(project_pk(PROJECT_ID), "ZONESET#zones-0001")]
    harness.world.store.items[(project_pk(PROJECT_ID), f"DBUILD#{DEMAND_BUILD_ID}")]["status"] = (
        "PENDING"
    )
    assert harness.run(env_for(harness.world)) == 0
    assert len(harness.workdirs) == 2 and not harness.workdirs[1].exists()


def test_workdir_removed_when_run_raises(harness: Harness, monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(*args: Any, **kwargs: Any) -> Any:
        raise RuntimeError("x")

    monkeypatch.setattr("simtj_demand.task.run_build", boom)
    harness.run(env_for(harness.world))
    (path,) = harness.workdirs
    assert not path.exists()


def test_bicycle_switch_is_read_from_the_environment(
    harness: Harness, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[bool] = []
    real = orchestrator.run_build

    def spy(job: Any, deps: Any) -> Any:
        seen.append(deps.bicycle_enabled)
        return real(job, deps)

    monkeypatch.setattr("simtj_demand.task.run_build", spy)
    harness.run({**env_for(harness.world), "SIMTJ_DEMAND_BICYCLE": "1"})
    harness.run(env_for(harness.world))
    assert seen == [True, False]


# --- SIGTERM ----------------------------------------------------------------------------------


def test_sigterm_before_the_id_is_assigned(
    harness: Harness, monkeypatch: pytest.MonkeyPatch
) -> None:
    def terminated(*args: Any, **kwargs: Any) -> Any:
        signal.raise_signal(signal.SIGTERM)  # while the tools would be running
        raise AssertionError("the handler must interrupt the build")

    monkeypatch.setattr(orchestrator, "build_artifacts", terminated)
    before = signal.getsignal(signal.SIGTERM)
    assert harness.run(env_for(harness.world)) == 0
    world = harness.world
    assert world.build_item()["status"] == "FAILED"
    assert build_failure_code(world) == "DEMAND_BUILD_TIMEOUT"
    assert world.ids.calls.count("demand_revision_id") == 0
    assert world.pointer_items() == [] and world.demand_objects() == []  # 5.4: no pointer
    assert signal.getsignal(signal.SIGTERM) == before  # handler restored
    assert not harness.workdirs[0].exists()


def sigterm_on_put(world: World, nth: int) -> None:
    original = world.blobs.put_if_absent
    count = 0

    def put(key: str, body: bytes, content_type: str) -> None:
        nonlocal count
        count += 1
        if count == nth:
            signal.raise_signal(signal.SIGTERM)
        original(key, body, content_type)

    world.blobs.put_if_absent = put  # type: ignore[method-assign]


def test_sigterm_after_the_id_is_assigned_cleans_up_and_marks_the_id_failed(
    harness: Harness,
) -> None:
    sigterm_on_put(harness.world, 3)  # two objects are already uploaded
    assert harness.run(env_for(harness.world)) == 0
    world = harness.world
    assert world.ids.calls.count("demand_revision_id") == 1
    assert world.demand_objects() == []  # both uploads deleted
    assert len(world.blobs.delete_log) == 2
    ((_, sk),) = world.pointer_items()
    pointer = world.store.items[(project_pk(PROJECT_ID), sk)]
    assert pointer["status"] == "FAILED"
    assert pointer["failure"] == {"code": "DEMAND_BUILD_TIMEOUT"}
    assert "GSI1PK" not in pointer
    assert world.claim_items() == []
    assert world.build_item()["status"] == "FAILED"
    assert build_failure_code(world) == "DEMAND_BUILD_TIMEOUT"


def test_second_sigterm_does_not_interrupt_the_cleanup(harness: Harness) -> None:
    sigterm_on_put(harness.world, 2)
    original_delete = harness.world.blobs.delete

    def delete(key: str) -> None:
        signal.raise_signal(signal.SIGTERM)  # a repeated stop request during cleanup
        original_delete(key)

    harness.world.blobs.delete = delete  # type: ignore[method-assign]
    assert harness.run(env_for(harness.world)) == 0
    assert harness.world.demand_objects() == []
    assert harness.world.build_item()["status"] == "FAILED"


def test_handler_is_not_installed_when_disabled(harness: Harness) -> None:
    before = signal.getsignal(signal.SIGTERM)
    seen: list[Any] = []
    original = harness.ports

    def ports(env: Any) -> TaskPorts:
        seen.append(signal.getsignal(signal.SIGTERM))
        return original(env)

    harness.ports = ports  # type: ignore[method-assign]
    assert harness.run(env_for(harness.world), install_signals=False) == 0
    assert seen == [before]


# --- real clock and id sources ------------------------------------------------------------------


def test_system_clock_uses_the_contract_timestamp_form() -> None:
    clock: Callable[[], str] = SystemClock().now
    assert len(clock()) == len("2026-11-08T00:00:00.000Z") and clock().endswith("Z")
    first = SystemClock().monotonic()
    assert SystemClock().monotonic() >= first


def test_ulid_ids_have_the_contract_forms() -> None:
    ids = UlidIdSource()
    first, second = ids.new_demand_revision_id(), ids.new_demand_revision_id()
    assert first != second
    assert first.startswith("demand-") and first == first.lower() and len(first) == 7 + 26
    assert len(ids.new_correlation_id()) == 36
