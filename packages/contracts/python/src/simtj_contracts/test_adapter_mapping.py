"""Adapter mapping and error table tests (task 4.4; Requirements 6.3, 6.6, 6.8, 6.9, 6.10).

Every error type of the pinned ``pydantic_core.core_schema.ErrorType`` literal must map to a
schema issue code other than ``INVARIANT_VIOLATED``, unless it is on the explicit allowlist
below. The TypeScript twin is ``src/errors/adapter-mapping.test.ts``.
"""

from typing import Annotated, Any, Literal, get_args

import pydantic
import pydantic_core
import pytest
from pydantic import Field, field_validator
from pydantic_core.core_schema import ErrorType

from simtj_contracts._base import ContractModel
from simtj_contracts._generated.constants import (
    ERROR_CODE_TABLE,
    ERROR_CODES,
    FIELD_ERROR_MESSAGES,
    GENERIC_FIELD_MESSAGE,
)
from simtj_contracts.validation import (
    _ERROR_TYPE_CODES,  # pyright: ignore[reportPrivateUsage]
    REFINEMENT_ERROR_TYPE,
    _map_error,  # pyright: ignore[reportPrivateUsage]
    parse_model,
)

SECRET = "SECRET-person@example.com"

ALL_ERROR_TYPES: frozenset[str] = frozenset(get_args(ErrorType))

# Error types that map to INVARIANT_VIOLATED on purpose, with the reason. None of them can
# come from validating a JSON document against a Contract model.
INTENTIONAL_INVARIANT_VIOLATED: dict[str, str] = {
    # A validator failed without a field code; same as a Zod custom issue without fieldCode.
    "value_error": "validator raised ValueError without a field code",
    "assertion_error": "validator raised AssertionError without a field code",
    # Not reachable from JSON input.
    "recursion_loop": "cyclic input; JSON cannot be cyclic",
    "iteration_error": "a Python iterator raised; JSON arrays are lists",
    "set_item_not_hashable": "set fields only; no Contract declares one",
    "needs_python_object": "Python-only input kinds",
    "no_such_attribute": "attribute access on a model instance, not input validation",
    "get_attribute_error": "from_attributes validation; Contracts validate mappings",
    "frozen_field": "assignment to a frozen field, not input validation",
    "frozen_instance": "assignment to a frozen model, not input validation",
    "default_factory_not_called": "internal to default factories",
    "missing_sentinel_error": "internal MISSING sentinel",
    "ellipsis_error": "internal Ellipsis checks",
    # validate_call only.
    "arguments_type": "validate_call only",
    "missing_argument": "validate_call only",
    "unexpected_keyword_argument": "validate_call only",
    "missing_keyword_only_argument": "validate_call only",
    "unexpected_positional_argument": "validate_call only",
    "missing_positional_only_argument": "validate_call only",
    "multiple_argument_values": "validate_call only",
}

# Mapped by the shared Zod analog; the expected codes equal the TS test's expectations.
SHARED_EXPECTATIONS: dict[str, str] = {
    "missing": "REQUIRED",
    "extra_forbidden": "UNDECLARED_PROPERTY",
    "string_type": "INVALID_TYPE",
    "int_type": "INVALID_TYPE",
    "string_too_long": "TOO_LONG",
    "string_too_short": "TOO_SHORT",
    "bytes_too_long": "TOO_LONG",
    "bytes_too_short": "TOO_SHORT",
    "too_long": "TOO_MANY_ITEMS",
    "too_short": "TOO_FEW_ITEMS",
    "string_pattern_mismatch": "INVALID_FORMAT",
    "uuid_parsing": "INVALID_FORMAT",
    "multiple_of": "OUT_OF_RANGE",
    "less_than_equal": "OUT_OF_RANGE",
    "literal_error": "INVALID_ENUM",
    "union_tag_invalid": "INVALID_ENUM",
}


def test_pinned_versions() -> None:
    # The type list below is the one of these versions; an upgrade re-checks it.
    assert pydantic.VERSION == "2.14.2"
    assert len(ALL_ERROR_TYPES) > 100, pydantic_core.__version__


def test_every_error_type_is_mapped_or_allowlisted() -> None:
    mapped = set(_ERROR_TYPE_CODES)
    allowlisted = set(INTENTIONAL_INVARIANT_VIOLATED)
    assert not mapped & allowlisted
    assert sorted(ALL_ERROR_TYPES - mapped - allowlisted) == []
    # No stale entries for types the pinned version no longer has.
    assert sorted((mapped | allowlisted) - ALL_ERROR_TYPES) == []
    assert REFINEMENT_ERROR_TYPE not in ALL_ERROR_TYPES
    assert all(code != "INVARIANT_VIOLATED" for code in _ERROR_TYPE_CODES.values())


def _error(error_type: str, ctx: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"type": error_type, "loc": ("a",), "input": SECRET, "ctx": ctx or {}}


@pytest.mark.parametrize("error_type", sorted(ALL_ERROR_TYPES))
def test_map_error_falls_to_invariant_violated_only_when_allowlisted(error_type: str) -> None:
    ctx = {"discriminator": "'type'"} if error_type.startswith("union_tag") else None
    issue = _map_error(_error(error_type, ctx), {"a": SECRET})
    if error_type in INTENTIONAL_INVARIANT_VIOLATED:
        assert issue.code == "INVARIANT_VIOLATED"
    else:
        assert issue.code != "INVARIANT_VIOLATED"


@pytest.mark.parametrize(("error_type", "expected"), sorted(SHARED_EXPECTATIONS.items()))
def test_shared_types_map_like_typescript(error_type: str, expected: str) -> None:
    ctx = {"discriminator": "'type'"} if error_type.startswith("union_tag") else None
    assert _map_error(_error(error_type, ctx), {"a": SECRET}).code == expected


# ---------------------------------------------------------------------------
# Real validation failures
# ---------------------------------------------------------------------------


class _Inner(ContractModel):
    q: str


class _Doc(ContractModel):
    name: Annotated[str, Field(max_length=2)] = "ok"
    code: Annotated[str, Field(min_length=64)] = "x" * 64
    pattern: Annotated[str, Field(pattern=r"^a$")] = "a"
    count: Annotated[int, Field(le=3)] = 1
    even: Annotated[int, Field(multiple_of=2)] = 2
    ratio: float = 1.0
    flag: bool = True
    items: Annotated[list[str], Field(max_length=0)] = []
    role: Literal["admin"] = "admin"
    inner: _Inner = _Inner(q="x")
    pos: tuple[float, float] = (0.0, 0.0)


@pytest.mark.parametrize(
    ("data", "error_type", "expected"),
    [
        ({"name": SECRET}, "string_too_long", "TOO_LONG"),
        ({"code": SECRET}, "string_too_short", "TOO_SHORT"),
        ({"pattern": SECRET}, "string_pattern_mismatch", "INVALID_FORMAT"),
        ({"count": 9}, "less_than_equal", "OUT_OF_RANGE"),
        ({"even": 3}, "multiple_of", "OUT_OF_RANGE"),
        ({"count": SECRET}, "int_type", "INVALID_TYPE"),
        ({"count": 1.5}, "int_type", "INVALID_TYPE"),
        ({"ratio": SECRET}, "float_type", "INVALID_TYPE"),
        ({"ratio": float("inf")}, "finite_number", "INVALID_TYPE"),
        ({"flag": SECRET}, "bool_type", "INVALID_TYPE"),
        ({"name": 1}, "string_type", "INVALID_TYPE"),
        ({"items": SECRET}, "list_type", "INVALID_TYPE"),
        ({"items": [SECRET]}, "too_long", "TOO_MANY_ITEMS"),
        ({"role": SECRET}, "literal_error", "INVALID_ENUM"),
        ({"inner": SECRET}, "model_type", "INVALID_TYPE"),
        ({"inner": {}}, "missing", "REQUIRED"),
        ({"pos": SECRET}, "tuple_type", "INVALID_TYPE"),
        ({SECRET: SECRET}, "extra_forbidden", "UNDECLARED_PROPERTY"),
    ],
)
def test_real_failures_map_to_schema_issue_codes(
    data: dict[str, Any], error_type: str, expected: str
) -> None:
    with pytest.raises(pydantic.ValidationError) as caught:
        _Doc.model_validate(data)
    assert error_type in {e["type"] for e in caught.value.errors()}
    result = parse_model(_Doc, data)
    assert result.issues is not None
    assert [fe.code for fe in result.issues.field_errors] == [expected]


class _Validated(ContractModel):
    a: str

    @field_validator("a")
    @classmethod
    def _check(cls, value: str) -> str:
        raise ValueError(value)


def test_validator_value_error_is_the_allowlisted_invariant_violated() -> None:
    result = parse_model(_Validated, {"a": SECRET})
    assert result.issues is not None
    assert [(fe.path, fe.code) for fe in result.issues.field_errors] == [
        ("/a", "INVARIANT_VIOLATED")
    ]
    # The ValueError carried the input; the field error message does not.
    assert "SECRET" not in result.issues.field_errors[0].message


def test_field_error_messages_never_contain_the_rejected_input() -> None:
    templates = {*FIELD_ERROR_MESSAGES.values(), GENERIC_FIELD_MESSAGE}
    data = {
        "name": SECRET,
        "code": SECRET,
        "pattern": SECRET,
        "count": SECRET,
        "ratio": SECRET,
        "flag": SECRET,
        "items": [SECRET],
        "role": SECRET,
        "inner": SECRET,
        "pos": SECRET,
        SECRET: SECRET,
    }
    result = parse_model(_Doc, data)
    assert result.issues is not None
    assert len(result.issues.field_errors) == len(data)
    for fe in result.issues.field_errors:
        assert "SECRET" not in fe.message
        assert "example.com" not in fe.message
        assert fe.message in templates


# ---------------------------------------------------------------------------
# Error code table
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("code", "http", "retryable"),
    [
        # 6.3
        ("LAST_ADMIN", 409, False),
        ("USER_NOT_ALLOWLISTED", 404, False),
        # 6.8
        ("ROLE_CONFLICT", 409, False),
        ("NETWORK_CHECKSUM_MISMATCH", 500, False),
        ("NETWORK_PARSE_FAILED", 500, False),
        ("DEMAND_TOOL_FAILED", 500, False),
        ("DEMAND_UNROUTABLE_THRESHOLD", 422, False),
        ("DEMAND_EMPTY", 422, False),
        ("DEMAND_TRIP_CAP_EXCEEDED", 400, False),
        ("DEMAND_BUILD_TIMEOUT", 504, True),
        ("DEMAND_PERSIST_FAILED", 503, True),
        ("EVENT_INVALID", 400, False),
        ("TOPIC_ID_INVALID", 400, False),
        ("PUBLISH_FAILED", 503, True),
        ("EVENT_SEQUENCE_STALE", 409, False),
        # 6.10
        ("PROJECT_HAS_ACTIVE_RUNS", 409, False),
        ("PROJECT_DELETION_FAILED", 503, True),
    ],
)
def test_error_code_table_rows_fixed_by_the_criteria(code: str, http: int, retryable: bool) -> None:
    assert dict(ERROR_CODE_TABLE[code]) == {"http": http, "retryable": retryable}


def test_error_codes_contain_both_project_deletion_codes() -> None:
    # 6.9
    assert "PROJECT_HAS_ACTIVE_RUNS" in ERROR_CODES
    assert "PROJECT_DELETION_FAILED" in ERROR_CODES
