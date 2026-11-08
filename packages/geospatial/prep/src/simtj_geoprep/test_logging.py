import io
import json

import pytest
from hypothesis import given
from hypothesis import strategies as st

from simtj_geoprep.logging import LOG_FIELDS, log

# Property: the logger accepts exactly the closed field set and nothing else.
_STR = st.text(max_size=20)
_VALID = st.fixed_dictionaries(
    {"level": st.sampled_from(["debug", "info", "warn", "error"]), "message": _STR},
    optional={
        **{k: _STR for k in LOG_FIELDS - {"level", "message", "durationMs", "count"}},
        "durationMs": st.integers(0, 10**6),
        "count": st.integers(0, 10**6),
    },
)


def test_writes_one_json_line() -> None:
    buf = io.StringIO()
    log(buf, level="info", message="done", step="extract", durationMs=12, count=3)
    lines = buf.getvalue().splitlines()
    assert len(lines) == 1
    assert json.loads(lines[0]) == {
        "level": "info",
        "message": "done",
        "step": "extract",
        "durationMs": 12,
        "count": 3,
    }


def test_rejects_unknown_key() -> None:
    buf = io.StringIO()
    with pytest.raises(ValueError, match="authorization"):
        log(buf, level="info", message="x", authorization="Bearer abc")
    assert buf.getvalue() == ""


@pytest.mark.parametrize("bad", [{"a": 1}, ["x"], None, 1.5])
def test_rejects_non_scalar_string_value(bad: object) -> None:
    with pytest.raises(ValueError):
        log(io.StringIO(), level="info", message=bad)


def test_rejects_non_int_count_and_bad_level() -> None:
    with pytest.raises(ValueError):
        log(io.StringIO(), level="info", message="x", count="3")
    with pytest.raises(ValueError):
        log(io.StringIO(), level="info", message="x", durationMs=True)
    with pytest.raises(ValueError):
        log(io.StringIO(), level="trace", message="x")


def test_requires_level_and_message() -> None:
    with pytest.raises(ValueError):
        log(io.StringIO(), message="x")


@given(_VALID)
def test_valid_fields_round_trip(fields: dict) -> None:
    buf = io.StringIO()
    log(buf, **fields)
    assert json.loads(buf.getvalue()) == fields


_IDENT_HEAD = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_"
_IDENT_TAIL = _IDENT_HEAD + "0123456789"


def _outside_log_fields(key: str) -> str:
    # Constructive, not a filter: a key that collides with the closed set is moved outside it.
    return key + "_x" if key in LOG_FIELDS else key


# Valid identifiers (head letter/underscore, then alphanumerics), at most 12 characters,
# built directly so no example is ever discarded.
_EXTRA_KEY = st.builds(
    lambda head, tail: head + tail,
    st.sampled_from(_IDENT_HEAD),
    st.text(alphabet=_IDENT_TAIL, max_size=11),
).map(_outside_log_fields)


@given(_EXTRA_KEY)
def test_any_extra_key_rejected(key: str) -> None:
    assert key not in LOG_FIELDS and key.isidentifier()
    with pytest.raises(ValueError):
        log(io.StringIO(), **{"level": "info", "message": "x", key: "v"})
