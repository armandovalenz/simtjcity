import math

import pytest

from simtj_contracts.canonical_json import canonical_json


def test_sorts_keys_and_drops_whitespace() -> None:
    value = {"b": 1, "a": [True, None, "x"], "A": {"d": 2, "c": 1}}
    assert canonical_json(value) == '{"A":{"c":1,"d":2},"a":[true,null,"x"],"b":1}'


def test_formats_numbers_as_ecmascript_does() -> None:
    assert canonical_json([35.0, 1e21, 0.000001, 1e-7, -0.0]) == "[35,1e+21,0.000001,1e-7,0]"


@pytest.mark.parametrize("bad", [math.nan, math.inf, 2**53])
def test_rejects_values_jcs_cannot_represent(bad: float) -> None:
    with pytest.raises(ValueError):
        canonical_json({"x": bad})
