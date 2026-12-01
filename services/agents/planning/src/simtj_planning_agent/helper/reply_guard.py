"""Numeric guard for the AI Helper reply (pure).

A number in the reply must come from a tool result of this turn or from the user's own request
(message, map context, ids). Recalled memory is deliberately not an allowed source, so memory
can never supply a number. List markers at the start of a line (``1.``, ``2)``) are not data.
"""

import re
from collections.abc import Iterable
from decimal import Decimal
from typing import TYPE_CHECKING, Final

from simtj_planning_agent.guard.numeric import NUMERIC_TOKEN, numeric_tokens

if TYPE_CHECKING:
    from simtj_planning_agent.helper.proposal import ProposalDraft

MAX_REPLY_CHARS: Final = 8000
_LIST_MARKER: Final = re.compile(r"(?m)^\s*(?:[-*]\s+)?\d{1,2}[.)]\s+")
_TOKEN: Final = re.compile(NUMERIC_TOKEN)
MAX_REPORTED_TOKENS: Final = 10


def reply_numbers(reply: str) -> list[Decimal]:
    return numeric_tokens(_LIST_MARKER.sub("", reply))


def disallowed_numbers(reply: str, allowed: Iterable[Decimal]) -> list[Decimal]:
    permitted = set(allowed)
    return [n for n in reply_numbers(reply) if n not in permitted]


def disallowed_number_tokens(reply: str, allowed: Iterable[Decimal]) -> list[str]:
    """The offending number tokens as written in the reply: first occurrence of each, in order.

    Only the digits the model wrote, never surrounding text, so the list is safe to hand back to
    the model as a repair instruction. Capped at ``MAX_REPORTED_TOKENS``.
    """
    permitted = set(allowed)
    seen: list[str] = []
    for match in _TOKEN.finditer(_LIST_MARKER.sub("", reply)):
        text = match.group(0)
        if Decimal(text.replace(",", "")) not in permitted and text not in seen:
            seen.append(text)
    return seen[:MAX_REPORTED_TOKENS]


def proposal_numbers(draft: "ProposalDraft | None") -> frozenset[Decimal]:
    """Numbers a proposal turn's reply may add (criterion 20 (c) and (d)).

    The numeric parameters and ID digit runs of the draft's operations and the draft's
    Computed_Change numbers. Empty when the turn has no draft, so a turn that did not (or could
    not) propose gets no extra number. Nothing else is newly allowed: no metric, no percentage,
    no model arithmetic.
    """
    return draft.numbers() if draft is not None else frozenset()


def request_numbers(texts: Iterable[str]) -> set[Decimal]:
    """Numbers the user supplied (message, ids, context)."""
    out: set[Decimal] = set()
    for text in texts:
        out.update(numeric_tokens(text))
    return out


def clip_reply(reply: str) -> str:
    """Cut an over-long reply at the last whitespace before the contract limit."""
    if len(reply) <= MAX_REPLY_CHARS:
        return reply
    cut = reply[:MAX_REPLY_CHARS]
    space = cut.rfind(" ")
    return (cut[:space] if space > MAX_REPLY_CHARS // 2 else cut).rstrip()


_SHINGLE_WORDS: Final = 10
_WORD: Final = re.compile(r"\w+", re.UNICODE)
_FORGED_MARKUP: Final = re.compile(r"</?\s*(?:simtj-data|user_context|simtj-memory)\b", re.I)


def reply_policy_violation(reply: str, system_prompt: str, nonce: str) -> str | None:
    """A stable category when the reply echoes the system prompt or forges data markup.

    ``PROMPT_LEAK``: ten consecutive words of the system prompt appear in the reply, or the
    per-turn nonce does. ``FORGED_MARKUP``: the reply writes a data-block or memory tag.
    ``None`` when the reply is clean. The check reads no model intent; it only compares text.
    """
    if nonce and nonce in reply:
        return "PROMPT_LEAK"
    if _FORGED_MARKUP.search(reply):
        return "FORGED_MARKUP"
    prompt_words = [w.lower() for w in _WORD.findall(system_prompt)]
    shingles = {
        " ".join(prompt_words[i : i + _SHINGLE_WORDS])
        for i in range(max(0, len(prompt_words) - _SHINGLE_WORDS + 1))
    }
    reply_words = [w.lower() for w in _WORD.findall(reply)]
    for i in range(max(0, len(reply_words) - _SHINGLE_WORDS + 1)):
        if " ".join(reply_words[i : i + _SHINGLE_WORDS]) in shingles:
            return "PROMPT_LEAK"
    return None


# Spín never starts, runs or finishes anything itself, and a delegation has only been requested
# when the reply is written. Wording that says otherwise is blocked (spin-agent-delegation 3.3).
_RAN_BY_ITSELF: Final = re.compile(
    r"\bI(?:'ve| have)?\s+(?:just\s+)?(?:started|launched|ran|run|executed|cancel(?:l)?ed)\s+"
    r"(?:the\s+|a\s+|your\s+)?(?:\w+\s+)?(?:runs?|simulations?)\b"
    r"|\b(?:inici[eé]|lanc[eé]|ejecut[eé]|cancel[eé])\s+(?:la\s+|una\s+|tu\s+)?"
    r"(?:\w+\s+)?(?:corridas?|simulaci(?:ó|o)n(?:es)?)\b",
    re.I,
)
_RESULT_CLAIM: Final = re.compile(
    r"\b(?:has|have|had|is|are|was|were)\s+(?:now\s+|already\s+|just\s+)?"
    r"(?:finished|completed|done|ready|complete)\b"
    r"|\b(?:finished|completed)\s+(?:successfully|already)\b"
    r"|\b(?:the\s+)?(?:results?|report|recommendations?|candidates?|findings?)\s+"
    r"(?:show|shows|showed|say|says|said|indicate|indicates|found|confirm|confirms|suggest|suggests)\b"
    r"|\b(?:ya\s+)?(?:termin[óo]|finaliz[óo]|complet[óo])\b"
    r"|\best[áa]n?\s+list[oa]s?\b"
    r"|\b(?:los\s+)?(?:resultados?|el\s+informe|las?\s+recomendaci(?:ó|o)n(?:es)?|"
    r"los?\s+candidatos?|los\s+hallazgos)\s+"
    r"(?:muestra|muestran|indica|indican|dice|dicen|encontr[óo]|encontraron|confirma|confirman|"
    r"sugiere|sugieren)\b",
    re.I,
)


def delegation_claim(reply: str, delegated: bool) -> bool:
    """True when the reply says Spín started or ran something, or reports a delegated result.

    A delegation (``delegated``) only asks the system to start a request after the reply, so
    no result exists yet: wording that says it finished, or reports what it found, is a claim
    before completion. Wording that says Spín itself started, ran or cancelled a run is blocked
    on any turn of a deployment where delegation is on. Pure text check, no model intent.
    """
    if _RAN_BY_ITSELF.search(reply):
        return True
    return delegated and _RESULT_CLAIM.search(reply) is not None
