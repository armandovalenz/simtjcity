from typing import Any

from hypothesis import assume, given
from hypothesis import strategies as st

from simtj_planning_agent.agent.recorded_model import VOLATILE_ID, request_hash

_HEX = "0123456789abcdef"
_ALNUM = "abcdefghijklmnopqrstuvwxyz0123456789"
_PREFIX = {
    "runId": "run",
    "comparisonId": "cmp",
    "reportId": "rep",
    "requestId": "req",
    "proposalId": "prop",
}
KINDS = (*_PREFIX, "correlationId", "nonce")


def id_values(kind: str) -> st.SearchStrategy[str]:
    if kind in _PREFIX:
        return st.text(_ALNUM, min_size=1, max_size=12).map(lambda s: f"{_PREFIX[kind]}-{s}")
    if kind == "correlationId":
        parts = [st.text(_HEX, min_size=n, max_size=n) for n in (8, 4, 4, 4, 12)]
        return st.tuples(*parts).map("-".join)
    return st.text(_HEX, min_size=32, max_size=32)


_literal_chars = st.characters(blacklist_categories=("Cs",))
_tricky = st.sampled_from(["<runId:1>", "\\<nonce:2>", "<", "\\", "\\\\<", "<requestId:1>"])
literals = st.lists(st.one_of(st.text(_literal_chars, max_size=12), _tricky), max_size=3).map(
    "".join
)

# A template is a list of segments: ("lit", text) or ("id", kind, slot).
segments = st.one_of(
    st.tuples(st.just("lit"), literals),
    st.tuples(st.just("id"), st.sampled_from(KINDS), st.integers(0, 2)),
)


def _render(template: list[tuple[Any, ...]], values: dict[tuple[str, int], str]) -> str:
    out = []
    for segment in template:
        if segment[0] == "lit":
            out.append(segment[1])
        else:
            out.append(f" {values[(segment[1], segment[2])]} ")  # IDs are whole tokens
    return "".join(out)


def _request(texts: tuple[str, str, str]) -> tuple[str, list[dict], list[dict]]:
    system, tool, message = texts
    tools = [{"name": "get_network_summary", "description": tool}]
    return system, tools, [{"role": "user", "content": [{"text": message}]}]


@st.composite
def distinct_values(draw: st.DrawFn) -> dict[tuple[str, int], str]:
    values: dict[tuple[str, int], str] = {}
    for kind in KINDS:
        pool = draw(st.lists(id_values(kind), min_size=3, max_size=3, unique=True))
        for slot, value in enumerate(pool):
            values[(kind, slot)] = value
    return values


@given(
    templates=st.tuples(*(st.lists(segments, max_size=8) for _ in range(3))),
    original=distinct_values(),
    renamed=distinct_values(),
    edit=st.tuples(st.integers(0, 2), st.integers(0, 50), _literal_chars),
    merge=st.tuples(st.sampled_from(KINDS), st.integers(0, 2), st.integers(0, 2)),
)
def test_property_30_recorded_model_hashes_ignore_only_volatile_id_values(
    templates: tuple[list[tuple[Any, ...]], ...],
    original: dict[tuple[str, int], str],
    renamed: dict[tuple[str, int], str],
    edit: tuple[int, int, str],
    merge: tuple[str, int, int],
) -> None:
    """Feature: ai-planning-agent, Property 30: Recorded_Model hashes ignore only Volatile_Id values
    Validates: Requirements 13.8, 13.9
    """
    for template in templates:
        for segment in template:
            if segment[0] == "lit":
                assume(VOLATILE_ID.search(segment[1]) is None)  # literal text holds no IDs
    base = tuple(_render(t, original) for t in templates)
    digest = request_hash(*_request(base))  # type: ignore[arg-type]

    # 1. A consistent renaming of every Volatile_Id (distinct stays distinct) hashes equal.
    renamed_texts = tuple(_render(t, renamed) for t in templates)
    assert request_hash(*_request(renamed_texts)) == digest  # type: ignore[arg-type]

    # 2. Changing one character of literal text changes the hash.
    part, position, char = edit
    template = templates[part]
    literal_positions = [i for i, s in enumerate(template) if s[0] == "lit" and s[1]]
    if literal_positions:
        index = literal_positions[position % len(literal_positions)]
        text = template[index][1]
        at = position % len(text)
        if text[at] != char:
            changed = list(template)
            changed[index] = ("lit", text[:at] + char + text[at + 1 :])
            edited = list(base)
            edited[part] = _render(changed, original)
            assert request_hash(*_request(tuple(edited))) != digest  # type: ignore[arg-type]

    # 3. Making two distinct IDs of a kind equal changes the hash (when both appear).
    kind, a, b = merge
    used = {(s[1], s[2]) for t in templates for s in t if s[0] == "id"}
    if a != b and (kind, a) in used and (kind, b) in used:
        merged = dict(original)
        merged[(kind, b)] = original[(kind, a)]
        merged_texts = tuple(_render(t, merged) for t in templates)
        assert request_hash(*_request(merged_texts)) != digest  # type: ignore[arg-type]
