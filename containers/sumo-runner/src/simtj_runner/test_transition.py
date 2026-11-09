"""Transition_Function tests (tasks 2.4 and 2.5).

The parity half reads the TypeScript suite's ``transition-cases.json`` (A-08); the property
half runs against DynamoDB Local (marker ``ddb``).
"""

from __future__ import annotations

import io
import json
from itertools import count
from pathlib import Path
from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts._generated.constants import RUN_TRANSITIONS

from simtj_runner.adapters.aws import DynamoRunStatusStore
from simtj_runner.logging import JsonLogger
from simtj_runner.transition import (
    ACTIVE_RUNS_KEY,
    Planned,
    Refused,
    TransitionRefused,
    TransitionRequest,
    classify_condition_failure,
    deserialize_item,
    plan_transition,
    read_run,
    run_key,
    serialize_item,
)

REPO_ROOT = Path(__file__).resolve().parents[4]
CASES_PATH = REPO_ROOT / "services" / "simulation" / "fixtures" / "transition-cases.json"
STATUSES = (
    "CREATED",
    "VALIDATING",
    "QUEUED",
    "PREPARING",
    "RUNNING",
    "FINALIZING",
    "SUCCEEDED",
    "FAILED",
    "CANCELLED",
)
TERMINAL = {"SUCCEEDED", "FAILED", "CANCELLED"}
CORRELATION = "11111111-2222-3333-4444-555555555555"


def _request(raw: dict[str, Any]) -> TransitionRequest:
    return TransitionRequest(
        run_id=raw["runId"],
        from_status=raw["from"],
        to_status=raw["to"],
        correlation_id=raw["correlationId"],
        set=raw.get("set", {}),
    )


def _plan_to_json(planned: Planned) -> dict[str, Any]:
    plan = planned.plan
    return {
        "ok": True,
        "plan": {
            "update": {
                "key": dict(plan.update.key),
                "set": dict(plan.update.set),
                "condition": dict(plan.update.condition),
            },
            "decrementActive": plan.decrement_active,
        },
    }


# --- fixture parity (A-08) ---------------------------------------------------------------


def _cases() -> list[dict[str, Any]]:
    assert CASES_PATH.is_file(), "services/simulation/fixtures/transition-cases.json is missing"
    return json.loads(CASES_PATH.read_text())["cases"]


def test_transition_cases_fixture_is_not_empty() -> None:
    cases = _cases()
    pairs = {(c["request"]["from"], c["request"]["to"]) for c in cases}
    assert set(RUN_TRANSITIONS) <= pairs, "every pair in RUN_TRANSITIONS needs a case"
    assert len(cases) >= len(RUN_TRANSITIONS)


@pytest.mark.parametrize("case", _cases() if CASES_PATH.is_file() else [], ids=lambda c: c["name"])
def test_transition_cases_match_typescript(case: dict[str, Any]) -> None:
    now_iso = json.loads(CASES_PATH.read_text())["nowIso"]
    req = _request(case["request"])
    planned = plan_transition(req, now_iso)
    expected = case["expectedPlanOrReason"]
    if expected["ok"]:
        assert isinstance(planned, Planned)
        assert _plan_to_json(planned) == expected
    else:
        assert planned == Refused(expected["reason"])
    assert classify_condition_failure(case["stored"], req) == case["expectedClassification"]


# --- pure examples -----------------------------------------------------------------------


def test_terminal_transition_decrements_the_active_counter() -> None:
    req = TransitionRequest("run-a", "RUNNING", "CANCELLED", CORRELATION)
    planned = plan_transition(req, "2026-01-01T00:00:00.000Z")
    assert isinstance(planned, Planned) and planned.plan.decrement_active is True


def test_non_terminal_transition_does_not_decrement() -> None:
    req = TransitionRequest("run-a", "QUEUED", "PREPARING", CORRELATION)
    planned = plan_transition(req, "2026-01-01T00:00:00.000Z")
    assert isinstance(planned, Planned) and planned.plan.decrement_active is False
    assert planned.plan.update.set["updatedAt"] == "2026-01-01T00:00:00.000Z"


def test_pair_outside_the_table_is_refused() -> None:
    req = TransitionRequest("run-a", "SUCCEEDED", "RUNNING", CORRELATION)
    assert plan_transition(req, "2026-01-01T00:00:00.000Z") == Refused("NOT_IN_TABLE")


def test_item_round_trip_keeps_numbers_and_nested_values() -> None:
    item = {"PK": "RUN#x", "n": 3, "f": 12.5, "m": {"costIsEstimate": True, "q": [1, 2.5]}}
    assert deserialize_item(serialize_item(item)) == item


# --- DynamoDB Local ----------------------------------------------------------------------


class RecordingSink:
    def __init__(self) -> None:
        self.events: list[dict[str, Any]] = []

    def publish(self, event: Any, *, project_id: str) -> None:
        self.events.append({"projectId": project_id, **event})


def _clock() -> Any:
    ticks = count(1)

    def now_iso() -> str:
        tick = next(ticks)
        return f"2026-01-01T{tick // 3600 % 24:02d}:{tick // 60 % 60:02d}:{tick % 60:02d}.000Z"

    return now_iso


def _put_run(ddb: Any, run_id: str, status: str = "CREATED") -> None:
    ddb.client.put_item(
        TableName=ddb.simulations,
        Item=serialize_item(
            {
                **run_key(run_id),
                "projectId": "prj-ddb",
                "runId": run_id,
                "status": status,
                "updatedAt": "2026-01-01T00:00:00.000Z",
                "ProjectItemsPK": "PROJECTITEMS#prj-ddb",
            }
        ),
    )


def _active(ddb: Any) -> int:
    response = ddb.client.get_item(
        TableName=ddb.simulations, Key=serialize_item(ACTIVE_RUNS_KEY), ConsistentRead=True
    )
    item = response.get("Item")
    return int(deserialize_item(item).get("activeRuns", 0)) if item else 0


def _store(ddb: Any, sink: RecordingSink) -> DynamoRunStatusStore:
    return DynamoRunStatusStore(
        client=ddb.client,
        table=ddb.simulations,
        now_iso=_clock(),
        events=sink,
        log=JsonLogger(io.StringIO()),
    )


@pytest.mark.ddb
def test_applied_transition_publishes_one_stage_event(ddb: Any) -> None:
    _put_run(ddb, "run-ddb-applied", "QUEUED")
    sink = RecordingSink()
    store = _store(ddb, sink)
    assert store.transition("run-ddb-applied", "QUEUED", "PREPARING", CORRELATION) == "APPLIED"
    assert [e["type"] for e in sink.events] == ["run.stage"]
    assert sink.events[0]["projectId"] == "prj-ddb"
    assert sink.events[0]["sequence"] == 3_000_000  # PREPARING rank 3, counter 0
    stored = read_run(ddb.client, ddb.simulations, "run-ddb-applied")
    assert stored is not None and stored["status"] == "PREPARING"


@pytest.mark.ddb
def test_repeated_transition_is_already_applied_and_publishes_nothing(ddb: Any) -> None:
    _put_run(ddb, "run-ddb-repeat", "QUEUED")
    sink = RecordingSink()
    store = _store(ddb, sink)
    store.transition("run-ddb-repeat", "QUEUED", "PREPARING", CORRELATION)
    sink.events.clear()
    assert store.transition("run-ddb-repeat", "QUEUED", "PREPARING", CORRELATION) == (
        "ALREADY_APPLIED"
    )
    assert sink.events == []


@pytest.mark.ddb
def test_stale_from_status_is_rejected_and_leaves_the_item(ddb: Any) -> None:
    _put_run(ddb, "run-ddb-stale", "CANCELLED")
    sink = RecordingSink()
    store = _store(ddb, sink)
    assert store.transition("run-ddb-stale", "QUEUED", "PREPARING", CORRELATION) == "REJECTED"
    assert sink.events == []
    stored = read_run(ddb.client, ddb.simulations, "run-ddb-stale")
    assert stored is not None and stored["status"] == "CANCELLED"


@pytest.mark.ddb
def test_missing_run_is_rejected(ddb: Any) -> None:
    store = _store(ddb, RecordingSink())
    assert store.transition("run-ddb-missing", "QUEUED", "PREPARING", CORRELATION) == "REJECTED"


@pytest.mark.ddb
def test_terminal_transition_decrements_once_and_publishes_completed(ddb: Any) -> None:
    _put_run(ddb, "run-ddb-term", "RUNNING")
    sink = RecordingSink()
    store = _store(ddb, sink)
    before = _active(ddb)
    failure = {"category": "SUMO_ERROR", "code": "INTERNAL_ERROR", "message": "at x (a.js:1:2)"}
    assert (
        store.transition("run-ddb-term", "RUNNING", "FAILED", CORRELATION, {"failure": failure})
        == "APPLIED"
    )
    assert _active(ddb) == before - 1
    assert [e["type"] for e in sink.events] == ["run.stage", "run.completed"]
    assert sink.events[1]["failureCategory"] == "SUMO_ERROR"
    assert sink.events[1]["sequence"] == 6_000_001
    stored = read_run(ddb.client, ddb.simulations, "run-ddb-term")
    assert stored is not None
    assert stored["failure"]["message"] == "The run failed."  # the stack frame was removed
    # the loser of the race changes nothing and does not decrement again
    assert store.transition("run-ddb-term", "RUNNING", "CANCELLED", CORRELATION) == "REJECTED"
    assert _active(ddb) == before - 1


@pytest.mark.ddb
def test_failed_transition_without_failure_still_applies_but_publishes_only_the_stage(
    ddb: Any,
) -> None:
    _put_run(ddb, "run-ddb-nofail", "RUNNING")
    sink = RecordingSink()
    store = _store(ddb, sink)
    assert store.transition("run-ddb-nofail", "RUNNING", "FAILED", CORRELATION) == "APPLIED"
    # the completed event is invalid without a failure category: logged, not raised
    assert [e["type"] for e in sink.events] == ["run.stage"]
    stored = read_run(ddb.client, ddb.simulations, "run-ddb-nofail")
    assert stored is not None and stored["status"] == "FAILED"


@pytest.mark.ddb
def test_field_not_allowed_raises_before_any_write(ddb: Any) -> None:
    _put_run(ddb, "run-ddb-field", "RUNNING")
    store = _store(ddb, RecordingSink())
    with pytest.raises(TransitionRefused):
        store.transition(
            "run-ddb-field", "RUNNING", "FINALIZING", CORRELATION, {"runFingerprint": "x"}
        )
    stored = read_run(ddb.client, ddb.simulations, "run-ddb-field")
    assert stored is not None and stored["status"] == "RUNNING"


_any_pair = st.tuples(st.sampled_from(STATUSES), st.sampled_from(STATUSES))
_pair = st.one_of(st.sampled_from(sorted(RUN_TRANSITIONS)), _any_pair)
_FAILURE = {"category": "SUMO_ERROR", "code": "INTERNAL_ERROR", "message": "The simulation failed."}
_SUCCESS = {
    "resultManifestS3Key": "projects/prj-ddb/runs/run-x/outputs/manifest.json",
    "runFingerprint": "sha256:" + "a" * 64,
}
_extra = st.sampled_from([{}, {}, {"executionArn": "arn:x"}, {"foo": "bar"}])


def _fields_for(to_status: str, extra: dict[str, str]) -> dict[str, Any]:
    """A terminal target carries the fields its completed event needs (RF-07)."""
    base: dict[str, Any] = {}
    if to_status == "FAILED":
        base = {"failure": _FAILURE}
    elif to_status == "SUCCEEDED":
        base = dict(_SUCCESS)
    return {**base, **extra}


@pytest.mark.ddb
@given(requests=st.lists(st.tuples(_pair, _extra), min_size=1, max_size=12))
def test_property_8_python_transition_sequences_stay_on_the_table(
    ddb: Any, requests: list[tuple[tuple[str, str], dict[str, str]]]
) -> None:
    """Feature: simulation-lifecycle, Property 8: Transition sequences stay on the contract
    table (Python, DDB)

    Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5
    """
    run_id = f"run-p8-{next(_RUN_COUNTER)}"
    _put_run(ddb, run_id, "CREATED")
    sink = RecordingSink()
    store = _store(ddb, sink)
    before = _active(ddb)
    model = "CREATED"
    history = ["CREATED"]
    applied_terminal = 0
    for (from_status, to_status), extra in requests:
        fields = _fields_for(to_status, extra)
        sink.events.clear()
        stored_before = read_run(ddb.client, ddb.simulations, run_id)
        assert stored_before is not None
        legal = (from_status, to_status) in RUN_TRANSITIONS and "foo" not in fields
        if not legal:
            with pytest.raises(TransitionRefused):
                store.transition(run_id, from_status, to_status, CORRELATION, fields)
            assert read_run(ddb.client, ddb.simulations, run_id) == stored_before
            assert sink.events == []
            continue
        outcome = store.transition(run_id, from_status, to_status, CORRELATION, fields)
        stored_after = read_run(ddb.client, ddb.simulations, run_id)
        assert stored_after is not None
        if model == from_status:
            assert outcome == "APPLIED"
            model = to_status
            history.append(to_status)
            expected = ["run.stage"] + (["run.completed"] if to_status in TERMINAL else [])
            assert [e["type"] for e in sink.events] == expected
            assert stored_after["status"] == to_status
            assert stored_after["updatedAt"] != stored_before["updatedAt"]
            applied_terminal += 1 if to_status in TERMINAL else 0
        elif model == to_status:
            assert outcome == "ALREADY_APPLIED"
            assert sink.events == []
            assert stored_after == stored_before
        else:
            assert outcome == "REJECTED"
            assert sink.events == []
            assert stored_after == stored_before
    final = read_run(ddb.client, ddb.simulations, run_id)
    assert final is not None and final["status"] == model
    assert all(pair in RUN_TRANSITIONS for pair in zip(history, history[1:], strict=False))
    assert sum(1 for s in history if s in TERMINAL) <= 1
    assert _active(ddb) == before - applied_terminal


_RUN_COUNTER = count(1)
