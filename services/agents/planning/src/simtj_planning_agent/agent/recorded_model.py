"""Recorded_Model: replays recorded model turns keyed by a normalized request hash (Req. 13).

The Recorded_Model never claims to be a live model. It replays the stream events a recording
holds for the exact request it is sent, after ``normalize_volatile_ids`` (PA-21):

1. Escape ``\\`` as ``\\\\`` and ``<`` as ``\\<`` over the whole text, so a literal
   ``<runId:1>`` in the request can never collide with a placeholder.
2. Scan left to right for Volatile_Ids: the contract ID patterns of run, comparison, report,
   request and proposal IDs, the UUID form of ``correlationId`` and the 32-hex untrusted-block
   nonce. Replace each with ``<kind:n>``, numbered by first occurrence per kind; equal values
   share one placeholder.

So a test execution that only generates new IDs replays the same recording, and any other
change (prompt, tool specs, shaping, tool output, a different pattern of equal and distinct
IDs) fails with ``RecordingStale`` until ``evals/record.py`` re-records (13.8, 13.9).

Only ``role`` and ``content`` of each message are hashed: Strands adds a random
``tracking_id`` and usage ``metadata`` to assistant messages, and neither is model input.
"""

import hashlib
import re
from collections.abc import AsyncGenerator, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Final

from simtj_contracts.canonical_json import canonical_json
from strands.models import Model

from simtj_planning_agent.contract_refs import ID_PATTERNS

VOLATILE_ID_KINDS: Final = (
    "runId",
    "comparisonId",
    "reportId",
    "requestId",
    "proposalId",
    "correlationId",
    "nonce",
)
_PREFIX_BY_KIND: Final = {
    "runId": "run",
    "comparisonId": "cmp",
    "reportId": "rep",
    "requestId": "req",
    "proposalId": "prop",
}


def _body(pattern: str) -> str:
    """A contract ID pattern without its anchors, for searching inside text."""
    return pattern.removeprefix("^").removesuffix("$")


_ID_CHARS: Final = r"[A-Za-z0-9_-]"
_ALTERNATIVES: Final = [
    *(f"(?P<{kind}>{_body(ID_PATTERNS[prefix])})" for kind, prefix in _PREFIX_BY_KIND.items()),
    r"(?P<correlationId>[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})",
    r"(?P<nonce>[0-9a-f]{32})",
]
# A Volatile_Id is a whole token: no ID character directly before or after it.
VOLATILE_ID: Final = re.compile(rf"(?<!{_ID_CHARS})(?:{'|'.join(_ALTERNATIVES)})(?!{_ID_CHARS})")


def normalize_volatile_ids(text: str) -> str:
    escaped = text.replace("\\", "\\\\").replace("<", "\\<")
    numbering: dict[str, dict[str, int]] = {kind: {} for kind in VOLATILE_ID_KINDS}

    def replace(match: re.Match[str]) -> str:
        kind = match.lastgroup
        assert kind is not None
        seen = numbering[kind]
        value = match.group(0)
        if value not in seen:
            seen[value] = len(seen) + 1
        return f"<{kind}:{seen[value]}>"

    return VOLATILE_ID.sub(replace, escaped)


def _message_inputs(messages: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    return [{"role": m.get("role"), "content": m.get("content")} for m in messages]


def request_hash(
    system_prompt: str | None,
    tool_specs: Sequence[Mapping[str, Any]] | None,
    messages: Sequence[Mapping[str, Any]],
) -> str:
    document = {
        "system": system_prompt or "",
        "tools": [dict(spec) for spec in tool_specs or []],
        "messages": _message_inputs(messages),
    }
    return hashlib.sha256(normalize_volatile_ids(canonical_json(document)).encode()).hexdigest()


class RecordingStale(AssertionError):
    """No recorded turn matches the request: re-record with ``evals/record.py``."""


@dataclass
class Recording:
    case_id: str
    model_id: str  # "scripted" for authored turns, the Bedrock model ID for live recordings
    recorded_at: str
    prompt_version: str
    tool_set_version: str
    mode: str  # "scripted" | "live"
    turns: list[dict[str, Any]] = field(default_factory=list)

    def to_wire(self) -> dict[str, Any]:
        return {
            "caseId": self.case_id,
            "modelId": self.model_id,
            "recordedAt": self.recorded_at,
            "promptVersion": self.prompt_version,
            "toolSetVersion": self.tool_set_version,
            "mode": self.mode,
            "turns": self.turns,
        }

    @classmethod
    def from_wire(cls, doc: Mapping[str, Any]) -> "Recording":
        return cls(
            case_id=doc["caseId"],
            model_id=doc["modelId"],
            recorded_at=doc["recordedAt"],
            prompt_version=doc["promptVersion"],
            tool_set_version=doc["toolSetVersion"],
            mode=doc["mode"],
            turns=list(doc["turns"]),
        )


class RecordedModel(Model):
    """Replays the turn whose ``requestHash`` matches the normalized request (13.8)."""

    def __init__(self, recording: Recording, strict_inputs: bool = True) -> None:
        self.recording = recording
        self._strict = strict_inputs
        self._used: set[int] = set()
        self.config: dict[str, Any] = {"model_id": f"recorded:{recording.model_id}"}

    def update_config(self, **model_config: Any) -> None:
        self.config.update(model_config)

    def get_config(self) -> dict[str, Any]:
        return dict(self.config)

    async def structured_output(self, *args: Any, **kwargs: Any) -> Any:  # PA-17: never used
        raise NotImplementedError("structured output is not used (PA-17)")
        yield  # pragma: no cover

    def _turn_for(self, digest: str) -> dict[str, Any]:
        for position, turn in enumerate(self.recording.turns):
            if position not in self._used and turn["requestHash"] == digest:
                self._used.add(position)
                return turn
        if self._strict:
            raise RecordingStale(f"no recorded turn for request {digest[:12]} (re-record)")
        position = len(self._used)
        self._used.add(position)
        return self.recording.turns[position]

    async def stream(
        self,
        messages: Any,
        tool_specs: Any = None,
        system_prompt: str | None = None,
        **kwargs: Any,
    ) -> AsyncGenerator[Any, None]:
        turn = self._turn_for(request_hash(system_prompt, tool_specs, messages))
        for event in turn["events"]:
            yield event


class RecordingModel(Model):
    """Wraps a model and records each request hash with the events it streamed.

    Used by ``evals/record.py`` only: over a SYNTHETIC scripted model (``--scripted``) or, run
    by a human with credentials, over the live Bedrock model (``--live``).
    """

    def __init__(self, inner: Model) -> None:
        self.inner = inner
        self.turns: list[dict[str, Any]] = []

    def update_config(self, **model_config: Any) -> None:
        self.inner.update_config(**model_config)

    def get_config(self) -> Any:
        return self.inner.get_config()

    async def structured_output(self, *args: Any, **kwargs: Any) -> Any:
        raise NotImplementedError("structured output is not used (PA-17)")
        yield  # pragma: no cover

    async def stream(
        self,
        messages: Any,
        tool_specs: Any = None,
        system_prompt: str | None = None,
        **kwargs: Any,
    ) -> AsyncGenerator[Any, None]:
        digest = request_hash(system_prompt, tool_specs, messages)
        events: list[Any] = []
        async for event in self.inner.stream(messages, tool_specs, system_prompt, **kwargs):
            events.append(event)
            yield event
        self.turns.append({"requestHash": digest, "events": events})
