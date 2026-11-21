import unicodedata
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.guard.guard import guard_output
from simtj_planning_agent.guard.wording import find_causal_phrases
from simtj_planning_agent.testing.guard_support import (
    TEST_WORDING,
    make_candidate,
    make_ctx,
    make_index,
    make_output,
    to_raw,
)
from simtj_planning_agent.tools.ledger import ToolLedger

_SAFE_WORDS = [
    "consider",
    "signal",
    "timing",
    "bus",
    "route",
    "headway",
    "crossing",
    "street",
    "queue",
    "causal",
    "becauses",
    "causality",
    "will",
    "reduced",
    "improvement",
    "predictable",
    "proved",
    "reduciría",
    "mejora",
    "causante",
    "aumento",
    "demostración",
]
_SAFE_TEXT = st.lists(st.sampled_from(_SAFE_WORDS), min_size=0, max_size=8).map(" ".join)
_PHRASES = list(TEST_WORDING.phrases)


def _scramble(text: str, flags: list[bool]) -> str:
    return "".join(c.upper() if flags[i % len(flags)] else c.lower() for i, c in enumerate(text))


@given(
    safe=_SAFE_TEXT,
    phrase=st.sampled_from(_PHRASES),
    flags=st.lists(st.booleans(), min_size=1, max_size=12),
    form=st.sampled_from(["NFC", "NFD"]),
    field=st.sampled_from(["rationale", "assumption", "risk"]),
    locale=st.sampled_from(["en-US", "es-MX"]),
    inside=st.sampled_from(["", "x", "ing"]),
)
def test_property_18_causal_wording_is_rejected_in_every_locale_and_letter_case(
    safe: str, phrase: str, flags: list[bool], form: str, field: str, locale: str, inside: str
) -> None:
    """Feature: ai-planning-agent, Property 18: Causal wording is rejected in every locale and letter case

    Validates: Requirements 14.4
    """
    # safe vocabulary never matches (including "causal" and "becauses" word-embeddings)
    assert find_causal_phrases(safe, TEST_WORDING) == []

    ctx = make_ctx(locale=locale)
    index = make_index()
    cand: dict[str, Any] = make_candidate(ctx)
    inserted = unicodedata.normalize(form, _scramble(phrase, flags))
    text = f"{safe} {inserted} {safe}".strip()
    if field == "rationale":
        cand["rationale"] = text
    elif field == "assumption":
        cand["assumptions"].append(text)
    else:
        cand["risks"].append(text)
    result = guard_output(to_raw(make_output([cand])), ctx, index, ToolLedger(), TEST_WORDING)
    assert result.proposal is None
    assert [r.reason for r in result.rejections] == ["CAUSAL_WORDING"]

    # the same phrase glued into a longer word is not a match
    glued = f"{safe} pre{phrase}{inside or 'z'} {safe}"
    assert find_causal_phrases(glued, TEST_WORDING) == []
