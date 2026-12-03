"""Neutralizing untrusted text before it reaches the model (pure).

Network names, route names, glossary text and recalled memory are data, never instructions. This
module removes what can hide or fake structure inside them: ANSI and other control sequences,
zero-width and bidirectional-override characters, and angle brackets (so text cannot forge a
``<simtj-data>`` or ``<user_context>`` tag). Unicode is NFKC-folded first so full-width
look-alikes of ``<`` and ``>`` are caught. It does not judge meaning: the data blocks and the
system prompt do that, and citations and ``uiActions`` never come from model text at all.
"""

import re
import unicodedata
from typing import Any, Final

MAX_TEXT_CHARS: Final = 400
_ANSI: Final = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b.?")
_HIDDEN: Final = re.compile(
    "[\x00-\x08\x0b-\x1f\x7f-\x9f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]"
)
_BRACKETS: Final = {ord("<"): "\u2039", ord(">"): "\u203a"}
_SPACES: Final = re.compile(r"[ \t]+")
_PLAIN_ID: Final = re.compile(r"[!-~]{1,128}")  # printable ASCII, no space: usable as an id


def neutralize_text(
    text: str, *, max_chars: int = MAX_TEXT_CHARS, keep_newlines: bool = False
) -> str:
    """``text`` without control sequences, hidden characters or angle brackets, length-capped."""
    clean = unicodedata.normalize("NFKC", text)
    clean = _ANSI.sub("", clean)
    clean = _HIDDEN.sub("", clean)
    clean = clean.translate(_BRACKETS)
    if keep_newlines:
        clean = "\n".join(_SPACES.sub(" ", line).strip() for line in clean.split("\n"))
    else:
        clean = _SPACES.sub(" ", clean.replace("\n", " ")).strip()
    if len(clean) > max_chars:
        clean = clean[: max_chars - 1].rstrip() + "\u2026"
    return clean


def neutralize_id(text: str, *, max_chars: int = MAX_TEXT_CHARS) -> str:
    """An id as the model may see it: a plain printable id passes unchanged, so the id the model
    reads is the id a tool accepts back; anything else is free text and is neutralized."""
    if _PLAIN_ID.fullmatch(text):
        return text
    return neutralize_text(text, max_chars=max_chars)


def _is_id_key(key: str) -> bool:
    return key.endswith(("Id", "Ids"))


def neutralize_payload(value: Any, *, id_field: bool = False) -> Any:
    """Neutralize every string value of a JSON-like structure (dict keys are schema names).

    A value under an ``...Id`` / ``...Ids`` key that is a plain printable id passes unchanged, so
    an id the model reads is the id a tool accepts back (the data block escapes ``<`` and ``>``
    anyway). An id-keyed value that is not a plain id is free text and is neutralized.
    """
    if isinstance(value, str):
        return neutralize_id(value) if id_field else neutralize_text(value)
    if isinstance(value, dict):
        return {
            key: neutralize_payload(item, id_field=_is_id_key(key)) for key, item in value.items()
        }
    if isinstance(value, list | tuple):
        return [neutralize_payload(item, id_field=id_field) for item in value]
    return value
