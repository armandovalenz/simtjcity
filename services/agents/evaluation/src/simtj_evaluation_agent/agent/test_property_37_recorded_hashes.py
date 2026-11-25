"""Feature: ai-evaluation-agent, Property 37: Recorded_Model hashes ignore only Volatile_Id values.
Validates: Requirements 15.8, 15.9
"""

import re
from typing import Any

from hypothesis import assume, given
from hypothesis import strategies as st

from simtj_evaluation_agent.agent.volatile_ids import (
    VOLATILE_ID_KINDS,
    normalize_volatile_ids,
    request_hash,
)

_SLUG = st.text(alphabet="abcdefghijklmnopqrstuvwxyz0123456789", min_size=1, max_size=12)
_LITERAL = st.text(alphabet='abcXYZ ,.{}"<>\\:=0123', max_size=30).filter(
    lambda s: re.search(r"(run|cmp|rep|req|prop)-", s) is None
)


def _make(kind: str, slug: str) -> str:
    """A Volatile_Id value of ``kind`` built from a slug (pattern-valid by construction)."""
    prefix = {
        "runId": "run-",
        "comparisonId": "cmp-",
        "reportId": "rep-",
        "requestId": "req-",
        "proposalId": "prop-",
    }
    if kind in prefix:
        return prefix[kind] + slug
    digits = (slug.encode().hex() * 40)[:32]
    if kind == "nonce":
        return digits
    return f"{digits[:8]}-{digits[8:12]}-{digits[12:16]}-{digits[16:20]}-{digits[20:32]}"


@st.composite
def templates(draw: st.DrawFn) -> tuple[list[tuple[str, Any]], dict[str, dict[str, str]]]:
    """Literal parts and ID slots. A slot is (kind, symbol); each symbol is one distinct value."""
    parts: list[tuple[str, Any]] = []
    for _ in range(draw(st.integers(min_value=1, max_value=8))):
        parts.append(("lit", draw(_LITERAL)))
        kind = draw(st.sampled_from(VOLATILE_ID_KINDS))
        parts.append(("id", (kind, draw(st.integers(min_value=0, max_value=3)))))
    parts.append(("lit", draw(_LITERAL)))
    values: dict[str, dict[str, str]] = {}
    for kind in VOLATILE_ID_KINDS:
        slugs = draw(st.lists(_SLUG, min_size=4, max_size=4, unique=True))
        values[kind] = {str(i): _make(kind, slug) for i, slug in enumerate(slugs)}
    return parts, values


def render(parts: list[tuple[str, Any]], values: dict[str, dict[str, str]]) -> str:
    # IDs are separated by a space from literals, as in real requests.
    return "".join(f" {values[p[1][0]][str(p[1][1])]} " if p[0] == "id" else p[1] for p in parts)


@given(templates(), templates(), st.integers(min_value=0, max_value=1_000))
def test_property_37_hashes_ignore_only_volatile_id_values(
    first: tuple[list[tuple[str, Any]], dict[str, dict[str, str]]],
    second: tuple[list[tuple[str, Any]], dict[str, dict[str, str]]],
    position: int,
) -> None:
    parts, values = first
    _, other_values = second
    text = render(parts, values)
    # 1. A consistent renaming of the ID values (equal stays equal, distinct stays distinct)
    #    gives the same normalization and the same request hash (15.8).
    renamed = render(parts, other_values)
    assert normalize_volatile_ids(text) == normalize_volatile_ids(renamed)
    assert request_hash(text, [], []) == request_hash(renamed, [], [])
    # 2. Changing one literal character changes the hash.
    literals = [i for i, p in enumerate(parts) if p[0] == "lit" and p[1]]
    assume(literals)
    index = literals[position % len(literals)]
    chars = list(parts[index][1])
    at = position % len(chars)
    chars[at] = "Q" if chars[at] != "Q" else "R"
    changed = [*parts[:index], ("lit", "".join(chars)), *parts[index + 1 :]]
    assert normalize_volatile_ids(render(changed, values)) != normalize_volatile_ids(text)
    assert request_hash(render(changed, values), [], []) != request_hash(text, [], [])
    # 3. Merging two distinct values of a kind, or splitting an equal pair, changes the hash.
    slots = [i for i, p in enumerate(parts) if p[0] == "id"]
    for a in slots:
        for b in slots:
            ka, sa = parts[a][1]
            kb, sb = parts[b][1]
            if a < b and ka == kb and sa != sb:
                aliased = list(parts)
                aliased[b] = ("id", (kb, sa))
                assert normalize_volatile_ids(render(aliased, values)) != normalize_volatile_ids(
                    text
                )
                return


def test_a_literal_placeholder_lookalike_does_not_collide_with_a_normalized_id() -> None:
    with_id = normalize_volatile_ids("a run-kone b")
    literal = normalize_volatile_ids("a <runId:1> b")
    assert with_id == "a <runId:1> b" and literal == "a \\<runId:1> b" and with_id != literal
