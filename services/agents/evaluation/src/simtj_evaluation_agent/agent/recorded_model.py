"""The Recorded_Model (task 14.3, Requirement 15): a Strands ``Model`` that replays recordings.

LABEL: a recording is a replay of authored or previously captured model turns, not a live model.
``modelId`` says which: ``scripted`` for authored turns (planted-defect cases and the CI dataset
here), or a Bedrock model ID for a human-run ``record.py --live`` capture.

Each turn stores the SHA-256 of the canonical request after Volatile_Id normalization (EA-23). In
``strict_inputs`` mode a request whose hash matches no unused turn raises ``RecordingStale``, so a
prompt, tool spec or shaping change fails CI until the recordings are regenerated.
"""

import copy
from collections.abc import AsyncIterable
from typing import Any

from strands.models import Model

from simtj_evaluation_agent.agent.volatile_ids import request_hash
from simtj_evaluation_agent.models import StrictModel


class RecordingStale(Exception):  # noqa: N818 - named by the design
    """No recorded turn matches the request. The message carries a hash prefix, never text."""


class RecordedTurn(StrictModel):
    request_hash: str
    events: list[dict[str, Any]]
    usage: dict[str, int] | None = None


class Recording(StrictModel):
    case_id: str
    model_id: str
    recorded_at: str
    prompt_version: str
    tool_set_version: str
    turns: list[RecordedTurn]


def _system_text(system_prompt: Any, system_prompt_content: Any) -> str | None:
    if isinstance(system_prompt, str):
        return system_prompt
    if system_prompt_content:
        return "".join(b.get("text", "") for b in system_prompt_content if isinstance(b, dict))
    return None


def hash_request(messages: Any, tool_specs: Any, system_prompt: Any, content: Any = None) -> str:
    return request_hash(_system_text(system_prompt, content), tool_specs, messages)


class RecordedModel(Model):
    def __init__(self, recording: Recording, strict_inputs: bool = True) -> None:
        self.recording = recording
        self.strict_inputs = strict_inputs
        self.config: dict[str, Any] = {}
        self._used: set[int] = set()
        self.requests = 0

    def update_config(self, **model_config: Any) -> None:
        self.config.update(model_config)

    def get_config(self) -> dict[str, Any]:
        return dict(self.config)

    async def structured_output(self, *args: Any, **kwargs: Any) -> AsyncIterable[Any]:
        raise NotImplementedError("the evaluation product agent uses no structured output")
        yield  # pragma: no cover

    def _next_turn(self, digest: str) -> RecordedTurn:
        for index, turn in enumerate(self.recording.turns):
            if index not in self._used and turn.request_hash == digest:
                self._used.add(index)
                return turn
        if self.strict_inputs:
            raise RecordingStale(f"no recorded turn for request {digest[:12]}")
        for index, turn in enumerate(self.recording.turns):
            if index not in self._used:
                self._used.add(index)
                return turn
        raise RecordingStale("the recording has no turns left")

    async def stream(  # type: ignore[override]
        self,
        messages: Any,
        tool_specs: Any = None,
        system_prompt: Any = None,
        *,
        system_prompt_content: Any = None,
        **kwargs: Any,
    ) -> AsyncIterable[Any]:
        self.requests += 1
        turn = self._next_turn(
            hash_request(messages, tool_specs, system_prompt, system_prompt_content)
        )
        for event in copy.deepcopy(turn.events):
            yield event


class RecordingModel(Model):
    """Wraps another model and records each turn (used by ``evals/record.py``)."""

    def __init__(self, inner: Model) -> None:
        self.inner = inner
        self.turns: list[RecordedTurn] = []

    def update_config(self, **model_config: Any) -> None:
        self.inner.update_config(**model_config)

    def get_config(self) -> Any:
        return self.inner.get_config()

    async def structured_output(self, *args: Any, **kwargs: Any) -> AsyncIterable[Any]:
        raise NotImplementedError("the evaluation product agent uses no structured output")
        yield  # pragma: no cover

    async def stream(  # type: ignore[override]
        self,
        messages: Any,
        tool_specs: Any = None,
        system_prompt: Any = None,
        *,
        system_prompt_content: Any = None,
        **kwargs: Any,
    ) -> AsyncIterable[Any]:
        digest = hash_request(messages, tool_specs, system_prompt, system_prompt_content)
        events: list[dict[str, Any]] = []
        async for event in self.inner.stream(
            messages,
            tool_specs,
            system_prompt,
            system_prompt_content=system_prompt_content,
            **kwargs,
        ):
            events.append(copy.deepcopy(event))
            yield event
        usage = next((e["metadata"]["usage"] for e in events if "metadata" in e), None)
        self.turns.append(RecordedTurn(request_hash=digest, events=events, usage=usage))
