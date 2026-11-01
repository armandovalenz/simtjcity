import json

from hypothesis import given
from hypothesis import strategies as st

plain_dicts = st.dictionaries(
    st.text(),
    st.one_of(st.text(), st.integers(), st.booleans(), st.none()),
)


@given(plain_dicts)
def test_property_0_json_round_trip(value: dict[str, str | int | bool | None]) -> None:
    """Feature: repo-scaffold, Property 0: JSON round-trip preserves plain dicts.

    Validates: Requirements 7.6
    """
    assert json.loads(json.dumps(value)) == value
