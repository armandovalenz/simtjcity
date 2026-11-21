"""Unit tests for the Recorded_Model (task 14.9, Requirements 15.8, 15.9). Models are FAKES."""

import asyncio
from typing import Any

import pytest

from simtj_evaluation_agent.agent.recorded_model import (
    RecordedModel,
    Recording,
    RecordingModel,
    RecordingStale,
    hash_request,
)
from simtj_evaluation_agent.testing.scripted_model import Say, ScriptedModel

SYSTEM = "You evaluate comparisons."
TOOLS = [{"name": "get_comparison_result", "description": "d", "inputSchema": {"json": {}}}]


def messages(run: str, comparison: str, correlation: str, nonce: str) -> list[dict[str, Any]]:
    text = (
        f"Evaluate {comparison}. Data for {run} (correlation {correlation}) "
        f"carries nonce {nonce}.\n"
        f"Again {run}."
    )
    return [{"role": "user", "content": [{"text": text}]}]


def collect(model: Any, msgs: Any, system: str = SYSTEM) -> list[Any]:
    async def run() -> list[Any]:
        return [e async for e in model.stream(msgs, TOOLS, system)]

    return asyncio.run(run())


def record(msgs: Any) -> Recording:
    recorder = RecordingModel(ScriptedModel([Say('{"ok": true}')]))
    collect(recorder, msgs)
    return Recording(
        case_id="unit",
        model_id="scripted",
        recorded_at="2026-11-01T00:00:00.000Z",
        prompt_version="p",
        tool_set_version="t",
        turns=recorder.turns,
    )


FIRST = messages(
    "run-kone",
    "cmp-kone",
    "11111111-2222-3333-4444-555555555555",
    "0123456789abcdef0123456789abcdef",
)
SECOND = messages(
    "run-ktwo",
    "cmp-ktwo",
    "99999999-8888-7777-6666-555555555555",
    "fedcba9876543210fedcba9876543210",
)


def test_a_recording_replays_under_fresh_volatile_ids() -> None:
    recording = record(FIRST)
    assert recording.turns[0].request_hash == hash_request(FIRST, TOOLS, SYSTEM)
    assert hash_request(FIRST, TOOLS, SYSTEM) == hash_request(SECOND, TOOLS, SYSTEM)
    replayed = collect(RecordedModel(recording), SECOND)
    assert replayed == recording.turns[0].events
    assert {"messageStart": {"role": "assistant"}} in replayed


def test_a_one_character_prompt_change_raises_recording_stale() -> None:
    recording = record(FIRST)
    with pytest.raises(RecordingStale) as error:
        collect(RecordedModel(recording), FIRST, system=SYSTEM + "!")
    assert "Evaluate" not in str(error.value)  # a hash prefix only, never request text
    # A relaxed model replays the next unused turn instead (used for debugging only).
    assert collect(RecordedModel(recording, strict_inputs=False), FIRST, system=SYSTEM + "!")


def test_distinct_ids_that_become_equal_do_not_replay() -> None:
    """Renaming must keep the pattern of equal and distinct IDs (15.9)."""
    recording = record(
        messages("run-kone", "cmp-kone", "11111111-2222-3333-4444-555555555555", "a" * 32)
    )
    merged = messages("run-kone", "cmp-kone", "11111111-2222-3333-4444-555555555555", "a" * 32)
    merged[0]["content"][0]["text"] = merged[0]["content"][0]["text"].replace(
        "Again run-kone", "Again run-kzzz"
    )
    with pytest.raises(RecordingStale):
        collect(RecordedModel(recording), merged)


def test_a_literal_placeholder_in_a_message_does_not_collide_with_a_normalized_id() -> None:
    recording = record(
        messages("run-kone", "cmp-kone", "11111111-2222-3333-4444-555555555555", "a" * 32)
    )
    literal = messages("<runId:1>", "cmp-kone", "11111111-2222-3333-4444-555555555555", "a" * 32)
    with pytest.raises(RecordingStale):
        collect(RecordedModel(recording), literal)


def test_each_turn_is_used_once_and_an_exhausted_recording_is_stale() -> None:
    recording = record(FIRST)
    model = RecordedModel(recording)
    collect(model, FIRST)
    with pytest.raises(RecordingStale):
        collect(model, FIRST)
    assert model.requests == 2
