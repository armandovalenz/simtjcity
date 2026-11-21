"""Unit tests for version derivation and tool specs (task 2.2)."""

import hashlib

from simtj_evaluation_agent.contracts import canonical_json
from simtj_evaluation_agent.tools.specs import SHAPING_VERSION, TOOL_SPECS
from simtj_evaluation_agent.versions import (
    PROMPT_VERSION,
    TOOL_SET_VERSION,
    compute_prompt_version,
    compute_tool_set_version,
)


def test_prompt_version_is_derived_from_the_bytes() -> None:
    expected = "evaluation-system@1+" + hashlib.sha256(b"promptsentences").hexdigest()[:12]
    assert compute_prompt_version(b"prompt", b"sentences") == expected
    assert compute_prompt_version(b"prompt!", b"sentences") != expected


def test_tool_set_version_is_derived_from_specs_and_shaping() -> None:
    expected = hashlib.sha256(
        canonical_json(list(TOOL_SPECS)).encode() + SHAPING_VERSION.encode()
    ).hexdigest()[:16]
    assert compute_tool_set_version(TOOL_SPECS, SHAPING_VERSION) == expected
    assert compute_tool_set_version(TOOL_SPECS, SHAPING_VERSION + "x") != expected


def test_module_constants_are_deterministic_and_well_formed() -> None:
    assert PROMPT_VERSION.startswith("evaluation-system@1+") and len(PROMPT_VERSION) == 32
    assert len(TOOL_SET_VERSION) == 16
    assert compute_tool_set_version(TOOL_SPECS, SHAPING_VERSION) == TOOL_SET_VERSION
