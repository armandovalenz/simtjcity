"""Unit tests for the Recorded_Model (task 12.9; Requirements 13.8, 13.9).

The recordings here are made in-test from a SYNTHETIC scripted model; no live model is used.
"""

import pytest

from simtj_planning_agent.agent.app import run_attempt
from simtj_planning_agent.agent.recorded_model import (
    RecordedModel,
    Recording,
    RecordingModel,
    RecordingStale,
    normalize_volatile_ids,
    request_hash,
)
from simtj_planning_agent.testing.fakes import PROJECT_ID
from simtj_planning_agent.testing.fixture_api import FixtureApi
from simtj_planning_agent.testing.runtime_support import fixed_bytes, fixture_client_factory
from simtj_planning_agent.testing.scripted_model import ScriptedModel, text_turn, tool_turn

TOKEN = "FAKE-ACCESS-TOKEN-recorded"


def _payload(request_n: int, correlation: str) -> dict:
    return {
        "requestId": "req-" + str(request_n).zfill(26),
        "correlationId": correlation,
        "projectId": PROJECT_ID,
        "areaId": "area-fixture-zona-rio",
        "scenarioId": "scn-zona-rio-a",
        "sourceScenarioVersionId": "v000001",
        "baseNetworkRevisionId": "net-fixture-zona-rio-v1",
        "demandRevisionId": "demand-fixture-zona-rio-v1",
        "goal": "reduce_waiting_time",
        "locale": "es-MX",
    }


def _api() -> FixtureApi:
    api = FixtureApi()
    api.add_caller(TOKEN, "sub-rec", "simtj-admin")
    return api


TURNS = [
    tool_turn("get_signal_programs", "t1"),
    tool_turn("get_baseline_run_metrics", "t2"),
    text_turn('{"requiresUserApproval": true, "candidates": []}'),
]


def _record(payload: dict, seed: int) -> Recording:
    recorder = RecordingModel(ScriptedModel(list(TURNS)))
    run_attempt(
        payload,
        TOKEN,
        model=recorder,
        model_id="scripted",
        client_factory=fixture_client_factory(_api()),
        random_bytes=fixed_bytes(seed),
    )
    return Recording(
        "unit", "scripted", "2026-11-01T00:00:00Z", "p", "t", "scripted", recorder.turns
    )


def test_a_recording_replays_under_new_request_correlation_and_nonce_values() -> None:
    recording = _record(_payload(1, "00000000-0000-4000-8000-000000000001"), seed=1)
    out = run_attempt(
        _payload(2, "11111111-2222-4333-8444-555555555555"),
        TOKEN,
        model=RecordedModel(recording),
        model_id="recorded:scripted",
        client_factory=fixture_client_factory(_api()),
        random_bytes=fixed_bytes(999),  # a different nonce
    )
    assert out["outcome"] == "OUTPUT"
    assert out["rawOutput"] == '{"requiresUserApproval": true, "candidates": []}'


def test_a_one_character_prompt_change_raises_recording_stale(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    recording = _record(_payload(1, "00000000-0000-4000-8000-000000000001"), seed=1)
    from simtj_planning_agent.agent import app

    original = app.load_system_prompt()
    monkeypatch.setattr(app, "load_system_prompt", lambda: original + ".")
    with pytest.raises(Exception) as raised:
        run_attempt(
            _payload(1, "00000000-0000-4000-8000-000000000001"),
            TOKEN,
            model=RecordedModel(recording),
            model_id="recorded:scripted",
            client_factory=fixture_client_factory(_api()),
            random_bytes=fixed_bytes(1),
        )
    chain, current = [], raised.value
    while current is not None:
        chain.append(current)
        current = current.__cause__ or current.__context__
    assert any(isinstance(e, RecordingStale) for e in chain)


def test_a_literal_placeholder_does_not_collide_with_a_normalized_id() -> None:
    literal = normalize_volatile_ids("see <runId:1> here")
    real = normalize_volatile_ids("see run-abc here")
    assert literal != real
    assert real == "see <runId:1> here" and literal == "see \\<runId:1> here"
    msgs_literal = [{"role": "user", "content": [{"text": "see <runId:1> here"}]}]
    msgs_real = [{"role": "user", "content": [{"text": "see run-abc here"}]}]
    assert request_hash("s", [], msgs_literal) != request_hash("s", [], msgs_real)


def test_equal_and_distinct_patterns_are_part_of_the_hash() -> None:
    same = [{"role": "user", "content": [{"text": "run-a run-a"}]}]
    distinct = [{"role": "user", "content": [{"text": "run-a run-b"}]}]
    renamed = [{"role": "user", "content": [{"text": "run-z run-z"}]}]
    assert request_hash("s", [], same) == request_hash("s", [], renamed)
    assert request_hash("s", [], same) != request_hash("s", [], distinct)


def test_tracking_ids_and_usage_metadata_are_not_hashed() -> None:
    a = [{"role": "assistant", "content": [{"text": "{}"}], "tracking_id": "x", "metadata": {}}]
    b = [{"role": "assistant", "content": [{"text": "{}"}], "tracking_id": "y"}]
    assert request_hash("s", [], a) == request_hash("s", [], b)
