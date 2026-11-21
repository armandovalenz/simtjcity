"""Causal wording and note echo checks (Requirements 10.7, 14.4, 14.9).

The Causal_Wording_List is the cross-language fixture
``packages/contracts/fixtures/wording/banned-wording.json`` (``{"en-US": [...], "es-MX": [...]}``,
gap A-14: not yet published). ``CausalWordingList.load`` reads the packaged copy first, then
the repository fixture; with neither it raises ``WordingListUnavailable`` rather than guess a
list. Tests that need a list build one explicitly with ``from_mapping`` and label it a test
double.
"""

import re
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from simtj_contracts import load_json

from simtj_planning_agent.limits import NOTE_ECHO_WINDOW

PACKAGED_PATH: Final = Path(__file__).resolve().parent.parent / "data" / "banned-wording.json"


def _repo_fixture_path(here: Path | None = None) -> Path | None:
    """The fixture in a repository checkout; ``None`` when installed (a Lambda zip or image).

    Computed without indexing past the filesystem root, so importing the guard never fails
    in a shallow install path such as ``/var/task``.
    """
    parents = (here or Path(__file__).resolve()).parents
    if len(parents) <= 6:
        return None
    return parents[6] / "packages/contracts/fixtures/wording/banned-wording.json"


REPO_FIXTURE_PATH: Final = _repo_fixture_path()
LOCALE_PARTS: Final = ("en-US", "es-MX")


class WordingListUnavailable(RuntimeError):
    """The Causal_Wording_List fixture is not present (gap A-14)."""


def normalize(text: str) -> str:
    """NFC, casefold, NFC again (casefold can denormalize)."""
    return unicodedata.normalize("NFC", unicodedata.normalize("NFC", text).casefold())


@dataclass(frozen=True, slots=True)
class CausalWordingList:
    """Both locale parts of the list; matching ignores the Planning_Locale (14.4)."""

    parts: Mapping[str, tuple[str, ...]]

    @classmethod
    def from_mapping(cls, raw: Mapping[str, Sequence[str]]) -> "CausalWordingList":
        missing = [p for p in LOCALE_PARTS if p not in raw]
        if missing:
            raise ValueError(f"causal wording list lacks parts: {missing}")
        return cls({p: tuple(raw[p]) for p in LOCALE_PARTS})

    @classmethod
    def load(cls, path: Path | None = None) -> "CausalWordingList":
        """Read the packaged copy, else the repository fixture (14.9)."""
        for candidate in [path] if path is not None else [PACKAGED_PATH, REPO_FIXTURE_PATH]:
            if candidate is not None and candidate.is_file():
                return cls.from_mapping(load_json(candidate.read_bytes()))
        raise WordingListUnavailable("banned-wording.json not found (gap A-14)")

    @property
    def phrases(self) -> tuple[str, ...]:
        return tuple(p for part in LOCALE_PARTS for p in self.parts[part])


def _pattern(phrase: str) -> re.Pattern[str]:
    words = normalize(phrase).split()
    body = r"\s+".join(re.escape(w) for w in words)
    # No letter or digit on either side: [^\W_] is "alphanumeric" in Unicode mode.
    return re.compile(rf"(?<![^\W_]){body}(?![^\W_])")


def find_causal_phrases(text: str, wording: CausalWordingList) -> list[str]:
    """Phrases of either locale part found in ``text`` (whole words, any letter case/form)."""
    haystack = normalize(text)
    return [p for p in wording.phrases if p.strip() and _pattern(p).search(haystack)]


def note_echo(text: str, note: str | None) -> bool:
    """True when ``text`` contains a 24-character window of the Planning_Note (10.7).

    Both sides are NFC and casefolded; windows count characters of the normalized note. A
    note shorter than 24 characters is never checked, because ordinary words would match.
    """
    if not note:
        return False
    needle_source = normalize(note)
    if len(needle_source) < NOTE_ECHO_WINDOW:
        return False
    haystack = normalize(text)
    return any(
        needle_source[i : i + NOTE_ECHO_WINDOW] in haystack
        for i in range(len(needle_source) - NOTE_ECHO_WINDOW + 1)
    )
