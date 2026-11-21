"""Feature: ai-evaluation-agent, Property 17: Phrase matching ignores case, accents and Unicode
form, and respects word boundaries.

Validates: Requirements 18.5, 2.6, 5.6
"""

import unicodedata

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.guard.wording import (
    PREDICTION_WORDING,
    WINNER_WORDING,
    all_locales,
    find_phrases,
)

PHRASES = (*all_locales(PREDICTION_WORDING), *all_locales(WINNER_WORDING))
_ACUTE = {"a": "á", "e": "é", "i": "í", "o": "ó", "u": "ú"}
_STRIP = {v: k for k, v in _ACUTE.items()}
_SEPARATORS = st.sampled_from([" ", "  ", "\t", "\n", " \u00a0 "])
_FRAMES = st.sampled_from([" ", ".", ",", ";", "(", ")", "-", "!", "\n", ""])


@st.composite
def variant(draw: st.DrawFn, phrase: str) -> str:
    chars = []
    for ch in phrase:
        flip = draw(st.booleans())
        chars.append(ch.upper() if flip else ch.lower())
    text = "".join(chars)
    # Drop existing acute accents or add them to random vowels.
    mode = draw(st.sampled_from(["keep", "strip", "add"]))
    if mode == "strip":
        text = "".join(_STRIP.get(ch.lower(), ch) if ch.lower() in _STRIP else ch for ch in text)
    elif mode == "add":
        text = "".join(_ACUTE[ch] if ch in _ACUTE and draw(st.booleans()) else ch for ch in text)
    words = text.split(" ")
    text = words[0]
    for word in words[1:]:
        text += draw(_SEPARATORS) + word
    form = draw(st.sampled_from(["NFC", "NFD"]))
    return unicodedata.normalize(form, text)


@given(st.data())
def test_property_17_phrase_matching(data: st.DataObject) -> None:
    phrase = data.draw(st.sampled_from(PHRASES))
    # Positive: any variant between non-alphanumeric frames is found.
    text = data.draw(variant(phrase))
    before, after = data.draw(_FRAMES), data.draw(_FRAMES)
    assert find_phrases(f"a {before}{text}{after} b", [phrase]) == [phrase]
    # Negative: a letter or digit attached directly before or after is not a match.
    attached = data.draw(st.sampled_from("abcdefghijklmnopqrstuvwxyz0123456789"))
    glued = f"{attached}{phrase}" if data.draw(st.booleans()) else f"{phrase}{attached}"
    assert find_phrases(f"see {glued} here", [phrase]) == []
