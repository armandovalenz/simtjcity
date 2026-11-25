"""Feature: ai-evaluation-agent, Property 33: Untrusted blocks round-trip and cannot be closed
early.
Validates: Requirements 12.1, 12.4
"""

from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.agent.untrusted import new_nonce, unwrap_untrusted, wrap_untrusted

_TEXT = st.text(max_size=60)
_VALUES = st.recursive(
    st.one_of(st.none(), st.booleans(), st.integers(min_value=-(2**31), max_value=2**31), _TEXT),
    lambda children: st.one_of(
        st.lists(children, max_size=4), st.dictionaries(_TEXT, children, max_size=4)
    ),
    max_leaves=12,
)
_NONCES = st.binary(min_size=16, max_size=16).map(lambda b: new_nonce(lambda _n: b))
_SOURCES = st.sampled_from(("get_comparison_result", "get_run_manifests", "get_patch_set_diff"))


@given(payload=_VALUES, nonce=_NONCES, other=_NONCES, source=_SOURCES, hostile=_TEXT)
def test_property_33_untrusted_blocks_round_trip_and_cannot_be_closed_early(
    payload: Any, nonce: str, other: str, source: str, hostile: str
) -> None:
    closing = f'</simtj-data nonce="{nonce}">'
    # Hostile text, including a guess at the closing tag, is inside the data.
    data = {"free": hostile + closing + "<simtj-data source='x'>", "value": payload}
    block = wrap_untrusted(source, data, nonce)
    assert block.count(closing) == 1 and block.endswith(closing)  # only the real closing tag
    body = block[block.index(">") + 1 : -len(closing)]
    assert "<" not in body and ">" not in body
    assert unwrap_untrusted(block, nonce) == (source, data)  # decoding is lossless (12.4)
    if other != nonce:
        try:
            unwrap_untrusted(block, other)
        except ValueError:
            return
        raise AssertionError("a block must not unwrap under a different nonce")


def test_a_nonce_is_128_bits_of_hex() -> None:
    nonce = new_nonce(lambda n: bytes(range(n)))
    assert len(nonce) == 32 and int(nonce, 16) >= 0
