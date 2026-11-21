"""Feature: ai-evaluation-agent, Property 15: The Numeric_Token rule reads formatted numbers back
and ignores IDs.

Validates: Requirements 3.7, 18.6
"""

from decimal import Decimal

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.guard.numeric import disallowed_numeric_tokens, numeric_tokens
from simtj_evaluation_agent.testing.generators import (
    comparisons,
    context_for,
    ids,
)
from simtj_evaluation_agent.tools.ledger import ToolLedger

_SENTENCES = (
    "The mean travel time moved by {x} seconds in this simulated run.",
    "El tiempo medio de viaje cambió {x} segundos en esta corrida simulada.",
    "{x}",
    "Result: {x}.",
)
_VALUES = st.decimals(
    min_value=Decimal("-1000000000"), max_value=Decimal("1000000000"), places=4, allow_nan=False
)
_WORDS = st.text(alphabet="abcdefghijklmnopqrstuvwxyz ", min_size=0, max_size=12)


@given(
    _VALUES,
    st.integers(0, 4),
    st.booleans(),
    st.sampled_from(_SENTENCES),
    comparisons(),
    st.lists(st.one_of(ids("run"), ids("cmp"), ids("net"), ids("demand"), _WORDS), max_size=8),
    _VALUES,
)
def test_property_15_numeric_tokens_read_back_and_ignore_ids(
    value: Decimal,
    places: int,
    fixed: bool,
    sentence: str,
    c,
    parts: list[str],
    negative: Decimal,
) -> None:
    # Formatted numbers are read back, in either locale's sentence.
    text = format(round(value, places), f".{places}f") if fixed else format(value, "f")
    assert Decimal(text) in numeric_tokens(sentence.format(x=text))
    # Text made only of known IDs and digit-free words has nothing to source.
    en, es = context_for(c, "en-US"), context_for(c, "es-MX")
    ledger = ToolLedger()
    only_ids = " ".join(sorted(en.id_strings)) + " and some words"
    assert disallowed_numeric_tokens([only_ids], ledger, en) == []
    # The result does not depend on the Report_Locale.
    words = " ".join(p for p in parts if not any(ch.isdigit() for ch in p))
    sample = " ".join(sorted(en.id_strings)[:3]) + " " + words + " " + text
    assert disallowed_numeric_tokens([sample], ledger, en) == disallowed_numeric_tokens(
        [sample], ledger, es
    )
    # A negative value v in the ledger allows both v and |v| (EA-10).
    v = -abs(negative) if negative != 0 else Decimal("-1")
    ledger.values.add(v)
    both = f"{format(v, 'f')} and {format(abs(v), 'f')}"
    assert disallowed_numeric_tokens([both], ledger, en) == []
    assert disallowed_numeric_tokens([both], ToolLedger(), en) != []
