from decimal import Decimal

from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.guard.numeric import numeric_tokens

# Text with no digits: letters and punctuation only, so a number is never glued to digits.
_FILLER = st.text(
    alphabet=st.characters(whitelist_categories=("Ll", "Lu", "Zs"), max_codepoint=0x24F),
    max_size=12,
)
_PUNCT = st.sampled_from(["", " ", ", ", ": ", " (", ") ", "; ", "-", "/"])


@st.composite
def _formatted_number(draw: st.DrawFn) -> tuple[Decimal, str]:
    integer = draw(st.integers(0, 10**12 - 1))
    fraction_digits = draw(st.integers(0, 6))
    fraction = draw(st.integers(0, 10**fraction_digits - 1)) if fraction_digits else 0
    grouped = draw(st.booleans()) and integer >= 1000
    int_text = f"{integer:,}" if grouped else str(integer)
    text = int_text + (f".{fraction:0{fraction_digits}d}" if fraction_digits else "")
    value = (
        Decimal(f"{integer}.{fraction:0{fraction_digits}d}")
        if fraction_digits
        else Decimal(integer)
    )
    return value, text


@given(_formatted_number(), _FILLER, _PUNCT, _FILLER, _PUNCT)
def test_property_16_numeric_token_parser_reads_formatted_numbers_back(
    number: tuple[Decimal, str], before: str, sep_before: str, after: str, sep_after: str
) -> None:
    """Feature: ai-planning-agent, Property 16: The Numeric_Token parser reads formatted numbers back

    Validates: Requirements 3.7, 14.5
    """
    value, text = number
    embedded = f"{before}{sep_before}{text}{sep_after}{after}"
    tokens = numeric_tokens(embedded)
    assert tokens == [value]
    # a run of digits is one token, never split (checked on the ungrouped integer form)
    digits = str(int(value))
    assert numeric_tokens(f"{before} {digits}{after}") == [Decimal(digits)]
