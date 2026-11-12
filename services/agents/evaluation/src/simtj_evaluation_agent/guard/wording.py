"""Banned wording lists and the accent- and case-insensitive phrase matcher (task 6.2).

``PREDICTION_WORDING`` is loaded from the packaged copy of the shared Banned_Wording_List
fixture. ``WINNER_WORDING`` is the requirements glossary list. Both apply in BOTH locales to every
report (18.5).
"""

import re
import unicodedata
from collections.abc import Iterable, Mapping
from importlib import resources
from typing import Any, Final

from simtj_evaluation_agent.contracts import SUPPORTED_LOCALES, load_json

Locale = str


def packaged_prediction_document() -> dict[str, Any]:
    """The packaged wording document, without private ``_``-prefixed notes."""
    raw = resources.files("simtj_evaluation_agent.guard").joinpath("banned-wording.json")
    document = load_json(raw.read_bytes())
    return {k: v for k, v in document.items() if not k.startswith("_")}


def _locale_lists(document: Mapping[str, Any]) -> dict[Locale, tuple[str, ...]]:
    return {locale: tuple(document[locale]) for locale in SUPPORTED_LOCALES}


PREDICTION_WORDING: Final[Mapping[Locale, tuple[str, ...]]] = _locale_lists(
    packaged_prediction_document()
)

WINNER_WORDING: Final[Mapping[Locale, tuple[str, ...]]] = {
    "en-US": (
        "winner",
        "wins",
        "best candidate",
        "outperforms",
        "is better than",
        "is worse than",
    ),
    "es-MX": (
        "ganador",
        "gana",
        "mejor candidato",
        "supera",
        "es mejor que",
        "es peor que",
    ),
}


def all_locales(wording: Mapping[Locale, tuple[str, ...]]) -> tuple[str, ...]:
    """Every phrase of every locale, in locale then list order, without duplicates."""
    seen: dict[str, None] = {}
    for locale in SUPPORTED_LOCALES:
        for phrase in wording[locale]:
            seen.setdefault(phrase, None)
    return tuple(seen)


def normalize(text: str) -> str:
    """NFC to NFD, drop combining marks, NFC, casefold, collapse whitespace."""
    decomposed = unicodedata.normalize("NFD", unicodedata.normalize("NFC", text))
    stripped = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    folded = unicodedata.normalize("NFC", stripped).casefold()
    return " ".join(folded.split())


def _phrase_pattern(phrase: str) -> re.Pattern[str]:
    words = [re.escape(word) for word in normalize(phrase).split(" ")]
    # No letter or digit directly before or after the match ("causas", "wins2" do not match).
    return re.compile(r"(?<![^\W_])" + r"\s+".join(words) + r"(?![^\W_])")


def find_phrases(text: str, phrases: Iterable[str]) -> list[str]:
    """The phrases found in ``text`` (original spelling, input order, no duplicates)."""
    haystack = normalize(text)
    found: list[str] = []
    for phrase in phrases:
        if phrase not in found and _phrase_pattern(phrase).search(haystack):
            found.append(phrase)
    return found
