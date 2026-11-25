"""A scripted FAKE model for the agent loop (tests only; no Bedrock call).

Each turn is either text (the final answer) or tool calls. It yields real Strands stream events,
so the real agent loop, hooks and tools run. LABEL: FAKE, authored input, not a model result.
"""

import json
from collections.abc import AsyncIterable
from dataclasses import dataclass, field
from typing import Any

from strands.models import Model


@dataclass(frozen=True)
class Say:
    text: str
    input_tokens: int = 100
    output_tokens: int = 50


@dataclass(frozen=True)
class CallTools:
    calls: tuple[tuple[str, dict[str, Any]], ...]
    input_tokens: int = 100
    output_tokens: int = 20


@dataclass
class ScriptedModel(Model):
    """Replays ``turns`` in order and records every request it receives."""

    turns: list[Say | CallTools] = field(default_factory=list)
    requests: list[dict[str, Any]] = field(default_factory=list)
    config: dict[str, Any] = field(default_factory=dict)
    raise_on_stream: BaseException | None = None

    def update_config(self, **model_config: Any) -> None:
        self.config.update(model_config)

    def get_config(self) -> dict[str, Any]:
        return dict(self.config)

    async def structured_output(self, *args: Any, **kwargs: Any) -> AsyncIterable[Any]:
        raise NotImplementedError("the evaluation product agent uses no structured output")
        yield  # pragma: no cover

    async def stream(  # type: ignore[override]
        self,
        messages: Any,
        tool_specs: Any = None,
        system_prompt: Any = None,
        **kwargs: Any,
    ) -> AsyncIterable[Any]:
        self.requests.append(
            {
                "messages": messages,
                "tool_specs": tool_specs,
                "system_prompt": system_prompt,
                "config": dict(self.config),
            }
        )
        if self.raise_on_stream is not None:
            raise self.raise_on_stream
        turn = self.turns.pop(0)
        yield {"messageStart": {"role": "assistant"}}
        if isinstance(turn, Say):
            yield {"contentBlockStart": {"start": {}}}
            yield {"contentBlockDelta": {"delta": {"text": turn.text}}}
            yield {"contentBlockStop": {}}
            yield {"messageStop": {"stopReason": "end_turn"}}
        else:
            for index, (name, arguments) in enumerate(turn.calls):
                yield {
                    "contentBlockStart": {
                        "start": {"toolUse": {"name": name, "toolUseId": f"tool-{index}"}}
                    }
                }
                yield {
                    "contentBlockDelta": {"delta": {"toolUse": {"input": json.dumps(arguments)}}}
                }
                yield {"contentBlockStop": {}}
            yield {"messageStop": {"stopReason": "tool_use"}}
        total = turn.input_tokens + turn.output_tokens
        yield {
            "metadata": {
                "usage": {
                    "inputTokens": turn.input_tokens,
                    "outputTokens": turn.output_tokens,
                    "totalTokens": total,
                },
                "metrics": {"latencyMs": 1},
            }
        }
