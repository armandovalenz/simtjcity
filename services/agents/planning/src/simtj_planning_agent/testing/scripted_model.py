"""A SYNTHETIC scripted Strands model (test support, not exported).

It replays authored turns (tool calls or a final text) in order and records what it was sent.
It is not a language model and never stands in for evidence of model behavior; it exists so the
real loop, tools, budget and guard run in process with no network.
"""

import json
from collections.abc import AsyncGenerator, Sequence
from typing import Any

from strands.models import Model


def tool_turn(name: str, tool_use_id: str, model_input: dict[str, Any] | None = None) -> dict:
    return {"tool": name, "id": tool_use_id, "input": model_input or {}}


def text_turn(text: str, stop_reason: str = "end_turn") -> dict:
    return {"text": text, "stopReason": stop_reason}


def guardrail_turn(text: str = "[Assistant output redacted.]") -> dict:
    """SYNTHETIC: what Bedrock streams when a guardrail intervenes (stopReason only)."""
    return text_turn(text, "guardrail_intervened")


async def stream_turn(
    turn: dict[str, Any], usage: dict[str, int]
) -> AsyncGenerator[dict[str, Any], None]:
    """The Strands stream events of one authored turn."""
    yield {"messageStart": {"role": "assistant"}}
    if "tool" in turn:
        start = {"toolUse": {"toolUseId": turn["id"], "name": turn["tool"]}}
        yield {"contentBlockStart": {"start": start}}
        yield {"contentBlockDelta": {"delta": {"toolUse": {"input": json.dumps(turn["input"])}}}}
        yield {"contentBlockStop": {}}
        yield {"messageStop": {"stopReason": "tool_use"}}
    else:
        yield {"contentBlockDelta": {"delta": {"text": turn["text"]}}}
        yield {"contentBlockStop": {}}
        yield {"messageStop": {"stopReason": turn.get("stopReason", "end_turn")}}
    yield {
        "metadata": {
            "usage": {**usage, "totalTokens": usage["inputTokens"] + usage["outputTokens"]},
            "metrics": {"latencyMs": 1},
        }
    }


class ScriptedModel(Model):
    """SYNTHETIC: replays ``turns``; each turn reports ``usage`` tokens."""

    def __init__(
        self, turns: Sequence[dict[str, Any]], usage: tuple[int, int] = (1000, 200)
    ) -> None:
        self._turns = list(turns)
        self._usage = {"inputTokens": usage[0], "outputTokens": usage[1]}
        self.config: dict[str, Any] = {"model_id": "synthetic-scripted-model", "max_tokens": 4096}
        self.requests: list[dict[str, Any]] = []

    def update_config(self, **model_config: Any) -> None:
        self.config.update(model_config)

    def get_config(self) -> dict[str, Any]:
        return dict(self.config)

    async def structured_output(self, *args: Any, **kwargs: Any) -> Any:  # PA-17: never used
        raise NotImplementedError("structured output is not used (PA-17)")
        yield  # pragma: no cover

    async def stream(
        self,
        messages: Any,
        tool_specs: Any = None,
        system_prompt: str | None = None,
        **kwargs: Any,
    ) -> AsyncGenerator[Any, None]:
        self.requests.append(
            {"messages": messages, "tool_specs": tool_specs, "system_prompt": system_prompt}
        )
        if not self._turns:
            raise AssertionError("scripted model ran out of turns")
        async for event in stream_turn(self._turns.pop(0), self._usage):
            yield event
