"""``promptVersion`` and ``toolSetVersion`` derived from packaged files (task 2.2, EA-19).

The API, the worker and the runtime compute the same values from the same bytes, so an
Evaluation_Key never describes a different build than the report it names.
"""

import hashlib
from collections.abc import Mapping, Sequence
from importlib import resources
from typing import Any, Final

from simtj_evaluation_agent.contracts import canonical_json
from simtj_evaluation_agent.tools.specs import SHAPING_VERSION, TOOL_SPECS

PROMPT_PREFIX: Final = "evaluation-system@1+"


def _as_bytes(value: str | bytes) -> bytes:
    return value if isinstance(value, bytes) else value.encode("utf-8")


def compute_prompt_version(prompt_bytes: bytes, sentences_bytes: bytes) -> str:
    """``evaluation-system@1+`` followed by the first 12 hex digits of SHA-256(prompt+sentences)."""
    digest = hashlib.sha256(prompt_bytes + sentences_bytes).hexdigest()
    return f"{PROMPT_PREFIX}{digest[:12]}"


def compute_tool_set_version(specs: Sequence[Mapping[str, Any]], shaping_version: str) -> str:
    """First 16 hex digits of SHA-256(canonical_json(specs) + shaping_version)."""
    material = _as_bytes(canonical_json(list(specs))) + shaping_version.encode("utf-8")
    return hashlib.sha256(material).hexdigest()[:16]


def _packaged(package: str, name: str) -> bytes:
    return resources.files(package).joinpath(name).read_bytes()


PROMPT_VERSION: Final = compute_prompt_version(
    _packaged("simtj_evaluation_agent.agent.prompts", "system.v1.md"),
    _packaged("simtj_evaluation_agent.guard", "sentences.json"),
)
TOOL_SET_VERSION: Final = compute_tool_set_version(TOOL_SPECS, SHAPING_VERSION)
