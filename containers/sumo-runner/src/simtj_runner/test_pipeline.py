"""Pipeline tests that need no SUMO binary: input verification (Property 24), base route
parsing (Property 36), the version pin and the wall-clock limit (tasks 18.1, 18.6 to 18.8,
19.5). Real-SUMO pipeline tests are in ``test_runner_sumo.py``."""

from __future__ import annotations

import json
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from unittest import mock

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts._generated.constants import MAX_HEADWAY_MINUTES, MAX_STOPS_PER_ROUTE

from simtj_runner.checksums import sha256_checksum
from simtj_runner.cli import build_inputs
from simtj_runner.context import RunContext
from simtj_runner.errors import RunnerFailure
from simtj_runner.exit_codes import RunnerExit
from simtj_runner.inputs import ROLES, read_run_inputs
from simtj_runner.logging import JsonLogger
from simtj_runner.patch.transit import parse_base_routes
from simtj_runner.pipeline import execute_run
from simtj_runner.ports import EngineControl, RunnerPorts
from simtj_runner.testing.zona_rio import FIXTURE, RecordingStore

PIN = "1.28.0"


class FakeClock:
    """A deterministic clock; ``step`` seconds pass on every ``monotonic`` read."""

    def __init__(self, step: float = 0.0) -> None:
        self._now = 0.0
        self._step = step

    def now_iso(self) -> str:
        return "2026-01-01T00:00:00.000Z"

    def monotonic(self) -> float:
        self._now += self._step
        return self._now


@dataclass
class StubTools:
    """Stands in for the SUMO binaries where a test must not reach them: versions are
    reported, and any attempt to run a tool fails the test."""

    versions_reported: dict[str, str | None] = field(
        default_factory=lambda: {"sumo": PIN, "netconvert": PIN, "duarouter": PIN}
    )
    netconvert: str = "netconvert"
    duarouter: str = "duarouter"

    def versions(self) -> dict[str, str | None]:
        return self.versions_reported

    def run(self, *args: Any, **kwargs: Any) -> None:
        raise AssertionError("a tool ran")


class RecordingStatus:
    def __init__(self) -> None:
        self.transitions: list[tuple[str, str]] = []
        self.checksums: list[str] = []

    def transition(
        self, run_id: str, from_status: str, to_status: str, correlation_id: str, fields: Any = None
    ) -> str:
        self.transitions.append((from_status, to_status))
        return "APPLIED"

    def record_result_manifest_checksum(self, run_id: str, checksum: str) -> bool:
        self.checksums.append(checksum)
        return True

    def is_cancel_requested(self, run_id: str) -> bool:
        return False


class NeverEngine:
    sumo_version = PIN

    def run(
        self, sumocfg_path: Path, *, seed: int, duration_seconds: int, control: EngineControl
    ) -> None:
        raise AssertionError("the engine ran")


class NullEvents:
    def publish(self, event: Any, *, project_id: str) -> None:
        return None


@dataclass(frozen=True)
class Baseline:
    objects: dict[str, bytes]
    info: dict[str, str]


@pytest.fixture(scope="session")
def baseline_objects(tmp_path_factory: pytest.TempPathFactory) -> Baseline:
    """Run inputs of the Zona Río baseline, loaded into memory once per session."""
    out = tmp_path_factory.mktemp("pipeline-inputs")
    info = build_inputs(
        fixture=FIXTURE,
        patch_set="EMPTY",
        seed=42,
        duration_seconds=3600,
        telemetry=False,
        out=out,
    )
    objects = {
        path.relative_to(out).as_posix(): path.read_bytes()
        for path in out.rglob("*")
        if path.is_file()
    }
    return Baseline(objects, info)


def _context(info: dict[str, str], work: Path) -> RunContext:
    return RunContext(
        run_id=info["runId"],
        correlation_id=info["correlationId"],
        run_input_manifest_key=info["runInputManifestKey"],
        output_prefix=info["outputPrefix"],
        max_runtime_seconds=3600,
        started_monotonic=0.0,
        env_name="test",
        project_id=info["projectId"],
        work_dir=work / "work",
        pinned_sumo_version=PIN,
    )


def _ports(store: RecordingStore, status: RecordingStatus, clock: Any = None) -> RunnerPorts:
    return RunnerPorts(
        blobs=store,
        status=status,
        events=NullEvents(),
        engine=NeverEngine(),
        clock=clock or FakeClock(),
    )


def _artifact_keys(baseline: Baseline) -> dict[str, str]:
    manifest = json.loads(baseline.objects[baseline.info["runInputManifestKey"]])
    return {a["role"]: a["s3Key"] for a in manifest["artifacts"]}


def _report(store: RecordingStore, baseline: Baseline) -> Any:
    return json.loads(store.objects[f"{baseline.info['outputPrefix']}runner-failure.json"])


QUIET = JsonLogger(stream=open("/dev/null", "w"))  # noqa: SIM115, PTH123 - process-lifetime sink


# --- Property 24 --------------------------------------------------------------------------


def test_the_unmodified_set_passes_verification(baseline_objects: Baseline) -> None:
    with tempfile.TemporaryDirectory() as directory:
        ctx = _context(baseline_objects.info, Path(directory))
        verified = read_run_inputs(RecordingStore(dict(baseline_objects.objects)), ctx)
    assert set(verified.artifacts) == set(ROLES)


@given(
    role=st.sampled_from(ROLES),
    damage=st.sampled_from(["missing", "changed"]),
    position=st.integers(min_value=0, max_value=2**40),
)
def test_property_24_inputs_are_verified_before_any_processing(
    baseline_objects: Baseline, role: str, damage: str, position: int
) -> None:
    """Feature: simulation-lifecycle, Property 24: Inputs are verified before any processing

    Validates: Requirements 2.3, 2.4, 3.21
    """
    keys = _artifact_keys(baseline_objects)
    objects = dict(baseline_objects.objects)
    target = keys[role]
    if damage == "missing":
        del objects[target]
    else:
        body = bytearray(objects[target])
        body[position % len(body)] ^= 0x01
        objects[target] = bytes(body)
    store = RecordingStore(objects)
    status = RecordingStatus()
    with (
        tempfile.TemporaryDirectory() as directory,
        mock.patch.multiple(
            "simtj_runner.pipeline",
            parse_base_routes=mock.DEFAULT,
            apply_patch_set=mock.DEFAULT,
            check_route_file=mock.DEFAULT,
            check_demand_files=mock.DEFAULT,
            build_sumocfg=mock.DEFAULT,
        ) as spies,
    ):
        ctx = _context(baseline_objects.info, Path(directory))
        exit_code = execute_run(ctx, _ports(store, status), tools=StubTools(), log=QUIET)  # type: ignore[arg-type]
    assert exit_code is RunnerExit.INPUT_MISSING
    for spy in spies.values():
        spy.assert_not_called()
    assert status.transitions == [] and status.checksums == []
    # The only write is the failure report, and no output exists beside it.
    written = [key for key, _type, _corr in store.puts]
    assert written == [f"{baseline_objects.info['outputPrefix']}runner-failure.json"]
    report = json.loads(store.objects[written[0]])
    expected = "INPUT_ARTIFACT_MISSING" if damage == "missing" else "INPUT_CHECKSUM_MISMATCH"
    assert report["detailCode"] == expected and report["exitCode"] == 2


def test_the_manifest_must_name_this_run(baseline_objects: Baseline) -> None:
    other = {**baseline_objects.info, "runId": "run-another"}
    with tempfile.TemporaryDirectory() as directory:
        ctx = _context(other, Path(directory))
        with pytest.raises(RunnerFailure) as raised:
            read_run_inputs(RecordingStore(dict(baseline_objects.objects)), ctx)
    assert raised.value.detail_code == "RUN_INPUT_INVALID"


def test_an_unparsable_manifest_is_invalid(baseline_objects: Baseline) -> None:
    objects = dict(baseline_objects.objects)
    objects[baseline_objects.info["runInputManifestKey"]] = b"{not json"
    with tempfile.TemporaryDirectory() as directory:
        ctx = _context(baseline_objects.info, Path(directory))
        with pytest.raises(RunnerFailure) as raised:
            read_run_inputs(RecordingStore(objects), ctx)
    assert raised.value.detail_code == "RUN_INPUT_INVALID"
    assert raised.value.exit_code is RunnerExit.INPUT_MISSING


# --- Property 36 --------------------------------------------------------------------------


@st.composite
def _route_lists(draw: st.DrawFn) -> list[dict[str, Any]]:
    numbers = draw(st.lists(st.integers(1, 10**6), min_size=1, max_size=5, unique=True))
    routes = []
    for number in numbers:
        stops = draw(
            st.lists(
                st.from_regex(r"[a-z][a-z0-9]{0,8}", fullmatch=True),
                min_size=2,
                max_size=min(6, MAX_STOPS_PER_ROUTE),
                unique=True,
            )
        )
        routes.append(
            {
                "routeId": f"osm-route-{number}",
                "stopIds": stops,
                "headwayMinutes": draw(st.integers(1, MAX_HEADWAY_MINUTES)),
            }
        )
    return routes


@given(routes=_route_lists())
def test_property_36_valid_lists_come_back_unchanged_and_in_order(
    routes: list[dict[str, Any]],
) -> None:
    """Feature: simulation-lifecycle, Property 36: Base route parsing accepts valid lists and
    names the first defect

    Validates: Requirements 3.23, 3.24
    """
    parsed = parse_base_routes({"transitRoutes": routes})
    assert [(r.route_id, r.stop_ids, r.headway_minutes) for r in parsed] == [
        (r["routeId"], r["stopIds"], r["headwayMinutes"]) for r in routes
    ]
    assert parse_base_routes({}) == []


@given(
    routes=_route_lists(),
    member=st.sampled_from(["routeId", "stopIds", "headwayMinutes"]),
    where=st.integers(min_value=0, max_value=4),
)
def test_property_36_a_removed_member_names_the_entry_index(
    routes: list[dict[str, Any]], member: str, where: int
) -> None:
    """Feature: simulation-lifecycle, Property 36: Base route parsing accepts valid lists and
    names the first defect

    Validates: Requirements 3.23, 3.24
    """
    index = where % len(routes)
    damaged = [dict(r) for r in routes]
    route_id = damaged[index]["routeId"]
    del damaged[index][member]
    with pytest.raises(RunnerFailure) as raised:
        parse_base_routes({"transitRoutes": damaged})
    failure = raised.value
    assert failure.detail_code == "BASE_ROUTE_INVALID"
    assert failure.entry_index == index
    assert failure.route_id == (None if member == "routeId" else route_id)
    assert failure.exit_code is RunnerExit.VALIDATION_FAILED


@given(routes=_route_lists().filter(lambda r: len(r) >= 2), data=st.data())
def test_property_36_a_repeated_route_id_names_the_second_entry(
    routes: list[dict[str, Any]], data: st.DataObject
) -> None:
    """Feature: simulation-lifecycle, Property 36: Base route parsing accepts valid lists and
    names the first defect

    Validates: Requirements 3.23, 3.24
    """
    later = data.draw(st.integers(1, len(routes) - 1))
    earlier = data.draw(st.integers(0, later - 1))
    damaged = [dict(r) for r in routes]
    damaged[later]["routeId"] = damaged[earlier]["routeId"]
    with pytest.raises(RunnerFailure) as raised:
        parse_base_routes({"transitRoutes": damaged})
    failure = raised.value
    assert failure.detail_code == "BASE_ROUTE_DUPLICATE"
    assert failure.entry_index == later
    assert failure.route_id == damaged[earlier]["routeId"]


def test_a_defective_base_route_exits_3_before_the_patch_applier(
    baseline_objects: Baseline,
) -> None:
    """Property 36 (pipeline half): exit 3 and no Patch_Applier call."""
    objects = dict(baseline_objects.objects)
    manifest = json.loads(objects[baseline_objects.info["runInputManifestKey"]])
    roads_key = next(a["s3Key"] for a in manifest["artifacts"] if a["role"] == "roads")
    roads = json.loads(objects[roads_key])
    roads["transitRoutes"] = [{"routeId": "osm-route-1", "stopIds": ["a"], "headwayMinutes": 5}]
    roads_bytes = json.dumps(roads).encode()
    objects[roads_key] = roads_bytes
    for artifact in manifest["artifacts"]:
        if artifact["role"] == "roads":
            artifact["checksum"] = sha256_checksum(roads_bytes)
    objects[baseline_objects.info["runInputManifestKey"]] = json.dumps(manifest).encode()
    store, status = RecordingStore(objects), RecordingStatus()
    with (
        tempfile.TemporaryDirectory() as directory,
        mock.patch("simtj_runner.pipeline.apply_patch_set") as applier,
    ):
        ctx = _context(baseline_objects.info, Path(directory))
        code = execute_run(ctx, _ports(store, status), tools=StubTools(), log=QUIET)  # type: ignore[arg-type]
    assert code is RunnerExit.VALIDATION_FAILED
    applier.assert_not_called()
    report = _report(store, baseline_objects)
    assert report["detailCode"] == "BASE_ROUTE_INVALID" and report["routeId"] == "osm-route-1"


# --- 18.8 / 19.5 without SUMO --------------------------------------------------------------


def test_a_version_mismatch_exits_4_before_any_simulation(baseline_objects: Baseline) -> None:
    """2.8: a tool whose version differs from the pin ends the run before inputs are read."""
    store, status = RecordingStore(dict(baseline_objects.objects)), RecordingStatus()
    tools = StubTools({"sumo": PIN, "netconvert": "1.27.0", "duarouter": PIN})
    with tempfile.TemporaryDirectory() as directory:
        ctx = _context(baseline_objects.info, Path(directory))
        code = execute_run(ctx, _ports(store, status), tools=tools, log=QUIET)  # type: ignore[arg-type]
    assert code is RunnerExit.SUMO_ERROR
    assert status.transitions == [] and store.gets == []
    report = _report(store, baseline_objects)
    assert report["detailCode"] == "SUMO_VERSION_MISMATCH" and report["exitCode"] == 4


def test_a_tool_that_reports_no_version_is_a_mismatch(baseline_objects: Baseline) -> None:
    store, status = RecordingStore(dict(baseline_objects.objects)), RecordingStatus()
    tools = StubTools({"sumo": None, "netconvert": PIN, "duarouter": PIN})
    with tempfile.TemporaryDirectory() as directory:
        ctx = _context(baseline_objects.info, Path(directory))
        code = execute_run(ctx, _ports(store, status), tools=tools, log=QUIET)  # type: ignore[arg-type]
    assert code is RunnerExit.SUMO_ERROR


def test_the_wall_clock_limit_exits_5_with_a_report(baseline_objects: Baseline) -> None:
    """6.10: with an injected clock that has passed the deadline, the first step boundary
    exits 5 and writes the report."""
    store, status = RecordingStore(dict(baseline_objects.objects)), RecordingStatus()
    clock = FakeClock(step=10_000.0)
    with tempfile.TemporaryDirectory() as directory:
        ctx = _context(baseline_objects.info, Path(directory))
        code = execute_run(ctx, _ports(store, status, clock), tools=StubTools(), log=QUIET)  # type: ignore[arg-type]
    assert code is RunnerExit.TIMEOUT
    report = _report(store, baseline_objects)
    assert report["detailCode"] == "WALL_CLOCK_LIMIT" and report["category"] == "TIMEOUT"
    assert f"{baseline_objects.info['outputPrefix']}manifest.json" not in store.objects


def test_work_files_are_removed_after_a_run(baseline_objects: Baseline) -> None:
    store, status = RecordingStore(dict(baseline_objects.objects)), RecordingStatus()
    with tempfile.TemporaryDirectory() as directory:
        ctx = _context(baseline_objects.info, Path(directory))
        ctx.work_dir.mkdir(parents=True)
        (ctx.work_dir / "leftover.xml").write_text("x")
        execute_run(
            ctx,
            _ports(store, status),
            tools=StubTools({"sumo": "0.0.1"}),
            log=QUIET,  # type: ignore[arg-type]
        )
        assert not ctx.work_dir.exists()
