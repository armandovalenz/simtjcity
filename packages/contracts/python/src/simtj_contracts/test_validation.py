"""Example tests of the Python validation adapter (Requirements 1.5, 1.6, 6.6, 16.4, 16.5).

The normalization cases mirror ``src/errors/adapter.test.ts`` with test-local models, so
both adapters are checked against the same expected (path, code) pairs. Generated
Contract models arrive with task 4.3.
"""

import math
from typing import Annotated, Literal, Self

import pytest
from pydantic import Field, ValidationError, model_validator

from simtj_contracts._base import ContractModel
from simtj_contracts._generated.constants import (
    ERROR_CODE_TABLE,
    FIELD_ERROR_MESSAGES,
    MAX_FIELD_ERRORS,
    MAX_JSON_POINTER_LENGTH,
)
from simtj_contracts.models import raise_refinement_issues
from simtj_contracts.refinements import RefinementIssue, check_retryable
from simtj_contracts.validation import (
    ContractIssues,
    ContractValidationError,
    FieldIssue,
    escape_reference_token,
    load_json,
    parse_contract,
    parse_model,
    to_error_envelope,
    to_json_pointer,
    to_wire,
)

CORRELATION_ID = "0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b"


def issues_of(model: type[ContractModel], data: object, contract: str | None = None):
    result = parse_model(model, data, contract=contract)
    assert not result.ok, "expected a validation failure"
    assert result.issues is not None
    return result.issues


def pairs(issues: ContractIssues) -> list[tuple[str, str]]:
    return [(fe.path, fe.code) for fe in issues.field_errors]


# ---------------------------------------------------------------------------
# load_json
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("35", 35),
        ("35.0", 35),
        ("3.5e1", 35),
        ("-0.0", 0),
        ("1E2", 100),
        ("9007199254740991", 9007199254740991),
        ("9007199254740991.0", 9007199254740991),
    ],
)
def test_load_json_integral_literals_below_2_53_become_int(raw: str, expected: int) -> None:
    value = load_json(raw)
    assert type(value) is int
    assert value == expected


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("35.5", 35.5),
        ("9007199254740992", 9007199254740992.0),
        ("-9007199254740992.0", -9007199254740992.0),
        ("12345678901234567890", 1.2345678901234567e19),
        ("1" * 5000, float("1" * 5000)),
    ],
)
def test_load_json_other_numbers_become_float(raw: str, expected: float) -> None:
    value = load_json(raw)
    assert type(value) is float
    assert value == expected


def test_load_json_reads_bytes_and_nested_values() -> None:
    assert load_json(b'{"a": [1.0, 2.5, "x", null, true]}') == {"a": [1, 2.5, "x", None, True]}
    assert type(load_json(bytearray(b"[2.0]"))[0]) is int


@pytest.mark.parametrize(
    "raw", ["NaN", "[Infinity]", '{"a": -Infinity}', "{", "", b"\xff", "\ufeff{}", "[1,]"]
)
def test_load_json_rejects_non_json_without_echoing_it(raw: str | bytes) -> None:
    with pytest.raises(ContractValidationError) as info:
        load_json(raw)
    assert info.value.issues == ContractIssues(
        code="VALIDATION_ERROR",
        field_errors=(FieldIssue("", "INVALID_FORMAT", FIELD_ERROR_MESSAGES["INVALID_FORMAT"]),),
    )
    assert str(info.value) == "invalid JSON"


def test_load_json_overflowing_literal_is_infinite_like_json_parse() -> None:
    assert load_json("1e400") == math.inf


# ---------------------------------------------------------------------------
# JSON Pointer
# ---------------------------------------------------------------------------


def test_escapes_tilde_and_slash() -> None:
    assert escape_reference_token("a~/b") == "a~0~1b"
    assert escape_reference_token("~1") == "~01"
    assert to_json_pointer(["ops", 0, "x/y"]) == "/ops/0/x~1y"
    assert to_json_pointer([]) == ""


# ---------------------------------------------------------------------------
# Path normalization (same cases as adapter.test.ts)
# ---------------------------------------------------------------------------


class _OpA(ContractModel):
    type: Literal["A"]
    a: Annotated[int, Field(le=3)]


class _OpB(ContractModel):
    type: Literal["B"]
    b: str


class _Inner(ContractModel):
    q: str


class _Doc(ContractModel):
    ops: Annotated[list[Annotated[_OpA | _OpB, Field(discriminator="type")]], Field(max_length=2)]
    name: Annotated[str, Field(min_length=1, max_length=4)]
    count: float
    k: Annotated[_Inner, Field(alias="k/~")]
    union: str | int = ""


VALID = {"ops": [{"type": "A", "a": 1}], "name": "ok", "count": 1, "k/~": {"q": "x"}}


def test_valid_document_parses() -> None:
    result = parse_model(_Doc, VALID)
    assert result.ok and result.issues is None
    assert isinstance(result.value, _Doc)


def test_reports_each_undeclared_key_at_its_own_path() -> None:
    issues = issues_of(_Doc, {**VALID, "stack": "x", "cause": "y"})
    assert issues.code == "VALIDATION_ERROR"
    assert pairs(issues) == [("/cause", "UNDECLARED_PROPERTY"), ("/stack", "UNDECLARED_PROPERTY")]


def test_reports_a_missing_key_as_required() -> None:
    rest = {k: v for k, v in VALID.items() if k != "count"}
    assert pairs(issues_of(_Doc, rest)) == [("/count", "REQUIRED")]


def test_reports_a_wrong_type_as_invalid_type() -> None:
    assert pairs(issues_of(_Doc, {**VALID, "count": "1"})) == [("/count", "INVALID_TYPE")]


def test_reports_unknown_or_missing_discriminator_at_element_type() -> None:
    issues = issues_of(_Doc, {**VALID, "ops": [{"type": "C"}, {"a": 1}]})
    assert pairs(issues) == [("/ops/0/type", "INVALID_ENUM"), ("/ops/1/type", "INVALID_ENUM")]


def test_removes_the_discriminator_tag_segment_from_loc() -> None:
    issues = issues_of(_Doc, {**VALID, "ops": [{"type": "A"}, {"type": "B", "b": 1}]})
    assert pairs(issues) == [("/ops/0/a", "REQUIRED"), ("/ops/1/b", "INVALID_TYPE")]


def test_removes_union_member_labels_from_loc() -> None:
    # Pydantic reports ('union', 'str') and ('union', 'int'); Zod one invalid_union at /union.
    assert pairs(issues_of(_Doc, {**VALID, "union": 1.5})) == [("/union", "INVALID_TYPE")]


def test_escapes_tilde_and_slash_in_key_names() -> None:
    assert pairs(issues_of(_Doc, {**VALID, "k/~": {}})) == [("/k~1~0/q", "REQUIRED")]


def test_maps_size_and_range_failures_sorted_by_path() -> None:
    ops = [{"type": "A", "a": 1}] * 3
    issues = issues_of(_Doc, {**VALID, "ops": ops, "name": "toolong"})
    assert pairs(issues) == [("/name", "TOO_LONG"), ("/ops", "TOO_MANY_ITEMS")]
    assert pairs(issues_of(_Doc, {**VALID, "ops": [{"type": "A", "a": 9}]})) == [
        ("/ops/0/a", "OUT_OF_RANGE")
    ]
    assert pairs(issues_of(_Doc, {**VALID, "name": ""})) == [("/name", "TOO_SHORT")]


def test_over_long_array_reports_only_the_length_like_zod() -> None:
    # Observed with pydantic 2.14: as in Zod 4, element errors of an array over its
    # max_length are not reported.
    ops = [{"type": "C"}, {"type": "A", "a": 9}, {"a": 1}]
    assert pairs(issues_of(_Doc, {**VALID, "ops": ops})) == [("/ops", "TOO_MANY_ITEMS")]


# ---------------------------------------------------------------------------
# FIELD_CODE_RULES
# ---------------------------------------------------------------------------


class _Cell(ContractModel):
    vehicle_class: Annotated[Literal["passenger", "taxi"], Field(alias="vehicleClass")]


class _Cells(ContractModel):
    cells: list[_Cell]


class _ZoneSetLike(ContractModel):
    features: Annotated[list[int], Field(max_length=1)]


class _RequestLike(ContractModel):
    zones: _ZoneSetLike


def test_maps_vehicle_class_bus_to_od_bus_not_allowed() -> None:
    issues = issues_of(_Cells, {"cells": [{"vehicleClass": "passenger"}, {"vehicleClass": "bus"}]})
    assert issues.code == "VALIDATION_ERROR"
    assert pairs(issues) == [("/cells/1/vehicleClass", "OD_BUS_NOT_ALLOWED")]
    assert issues.field_errors[0].message == (
        "Buses come only from scenario transit lines; remove this OD cell."
    )


def test_leaves_other_vehicle_class_failures_as_invalid_enum() -> None:
    assert pairs(issues_of(_Cell, {"vehicleClass": "tram"})) == [("/vehicleClass", "INVALID_ENUM")]


def test_maps_too_many_features_to_too_many_zones_only_for_that_contract() -> None:
    data = {"features": [1, 2]}
    assert pairs(issues_of(_ZoneSetLike, data, "ZoneSet")) == [("/features", "TOO_MANY_ZONES")]
    assert pairs(issues_of(_ZoneSetLike, data, "Other")) == [("/features", "TOO_MANY_ITEMS")]
    assert pairs(issues_of(_RequestLike, {"zones": data}, "CreateZoneSetRequest")) == [
        ("/zones/features", "TOO_MANY_ZONES")
    ]


# ---------------------------------------------------------------------------
# Refinement issues (models.py pattern)
# ---------------------------------------------------------------------------


class _Refined(ContractModel):
    ops: list[str]

    @model_validator(mode="after")
    def _refine(self) -> Self:
        issues: list[RefinementIssue] = []
        if len(self.ops) > 1:
            issues.append(RefinementIssue(("ops", 1), "DUPLICATE", "CONFLICTING_OPERATIONS"))
        if len(self.ops) > 2:
            issues.append(RefinementIssue(("ops", 2), "NOT_A_KNOWN_CODE"))
        raise_refinement_issues(type(self).__name__, issues)
        return self


class _Wrapper(ContractModel):
    items: list[_Refined]


def test_refinement_field_code_and_top_code() -> None:
    issues = issues_of(_Refined, {"ops": ["a", "a"]})
    assert issues.code == "CONFLICTING_OPERATIONS"
    assert pairs(issues) == [("/ops/1", "DUPLICATE")]


def test_one_validation_error_carries_every_refinement_issue() -> None:
    with pytest.raises(ValidationError) as info:
        _Refined.model_validate({"ops": ["a", "a", "a"]})
    assert [(e["type"], e["loc"]) for e in info.value.errors()] == [
        ("contract_refinement", ("ops", 1)),
        ("contract_refinement", ("ops", 2)),
    ]
    # An unknown field code falls back to INVARIANT_VIOLATED.
    assert pairs(issues_of(_Refined, {"ops": ["a", "a", "a"]})) == [
        ("/ops/1", "DUPLICATE"),
        ("/ops/2", "INVARIANT_VIOLATED"),
    ]


def test_nested_refinement_paths_are_prefixed_with_the_enclosing_location() -> None:
    issues = issues_of(_Wrapper, {"items": [{"ops": []}, {"ops": ["a", "b"]}]})
    assert issues.code == "CONFLICTING_OPERATIONS"
    assert pairs(issues) == [("/items/1/ops/1", "DUPLICATE")]


class _Envelope(ContractModel):
    code: str
    retryable: bool

    @model_validator(mode="after")
    def _refine(self) -> Self:
        raise_refinement_issues(type(self).__name__, check_retryable(self.code, self.retryable))
        return self


@pytest.mark.parametrize(
    ("code", "retryable", "accepted"),
    [
        ("PROJECT_DELETION_FAILED", True, True),
        ("PROJECT_DELETION_FAILED", False, False),
        ("PROJECT_HAS_ACTIVE_RUNS", False, True),
        ("PROJECT_HAS_ACTIVE_RUNS", True, False),
    ],
)
def test_rf15_retryable_must_match_the_table(code: str, retryable: bool, accepted: bool) -> None:
    result = parse_model(_Envelope, {"code": code, "retryable": retryable})
    assert result.ok is accepted
    if not accepted:
        assert result.issues is not None
        assert pairs(result.issues) == [("/retryable", "INVARIANT_VIOLATED")]


def test_rf15_path_is_relative_to_the_refined_model() -> None:
    issues = check_retryable("RATE_LIMITED", False, ("failure", "retryable"))
    assert issues == [RefinementIssue(("failure", "retryable"), "INVARIANT_VIOLATED")]
    assert check_retryable("NOT_A_CODE", True) == []


# ---------------------------------------------------------------------------
# schemaVersion (18.4)
# ---------------------------------------------------------------------------


class _Versioned(ContractModel):
    schema_version: Annotated[
        str, Field(alias="schemaVersion", pattern=r"^1\.0\.(0|[1-9][0-9]*)$", max_length=32)
    ]
    name: str


@pytest.mark.parametrize("version", ["2.0.0", "1.1.0"])
def test_unreadable_version_returns_only_unsupported_schema_version(version: str) -> None:
    issues = issues_of(_Versioned, {"schemaVersion": version, "extra": 1})
    assert issues.code == "UNSUPPORTED_SCHEMA_VERSION"
    assert pairs(issues) == [("/schemaVersion", "UNSUPPORTED_SCHEMA_VERSION")]


def test_malformed_version_returns_validation_error() -> None:
    issues = issues_of(_Versioned, {"schemaVersion": "1.0", "name": "x"})
    assert issues.code == "VALIDATION_ERROR"
    assert pairs(issues) == [("/schemaVersion", "INVALID_FORMAT")]


# ---------------------------------------------------------------------------
# Messages
# ---------------------------------------------------------------------------


class _Secretive(ContractModel):
    email: Annotated[str, Field(max_length=5)]
    role: Literal["admin"]


def test_field_error_messages_are_templates_and_never_echo_input() -> None:
    secret = "person@example.com-SECRET"
    issues = issues_of(_Secretive, {"email": secret, "role": secret, secret: secret})
    assert len(issues.field_errors) == 3
    for fe in issues.field_errors:
        assert "SECRET" not in fe.message
        assert fe.message in FIELD_ERROR_MESSAGES.values()
    envelope = to_error_envelope(issues, CORRELATION_ID)
    assert "SECRET" not in envelope.message


# ---------------------------------------------------------------------------
# to_error_envelope
# ---------------------------------------------------------------------------


def test_envelope_sets_retryable_from_the_table() -> None:
    issues = ContractIssues(
        code="VALIDATION_ERROR",
        field_errors=(FieldIssue("/name", "REQUIRED", "This field is required."),),
    )
    assert to_wire(to_error_envelope(issues, CORRELATION_ID)) == {
        "code": "VALIDATION_ERROR",
        "message": "The request failed validation.",
        "correlationId": CORRELATION_ID,
        "retryable": False,
        "fieldErrors": [
            {"path": "/name", "code": "REQUIRED", "message": "This field is required."}
        ],
    }
    retryable = to_wire(
        to_error_envelope(ContractIssues("PROJECT_DELETION_FAILED", ()), CORRELATION_ID)
    )
    assert retryable["retryable"] is True
    assert "fieldErrors" not in retryable
    assert retryable["message"] == "The request could not be completed."


@pytest.mark.parametrize("code", list(ERROR_CODE_TABLE))
def test_envelope_retryable_equals_the_table_for_every_code(code: str) -> None:
    envelope = to_error_envelope(ContractIssues(code, ()), CORRELATION_ID)
    assert envelope.retryable is ERROR_CODE_TABLE[code]["retryable"]


def test_envelope_keeps_field_errors_pointers_and_message_within_bounds() -> None:
    long_pointer = f"/{'a' * 300}/{'b' * 300}"
    field_errors = tuple(
        FieldIssue(long_pointer if i == 0 else f"/f{i}", "REQUIRED", "This field is required.")
        for i in range(MAX_FIELD_ERRORS + 5)
    )
    envelope = to_error_envelope(
        ContractIssues("VALIDATION_ERROR", field_errors), CORRELATION_ID, "x" * 1_000
    )
    assert len(envelope.field_errors) == MAX_FIELD_ERRORS
    assert envelope.field_errors[0].path == f"/{'a' * 300}"
    assert len(envelope.field_errors[0].path) <= MAX_JSON_POINTER_LENGTH
    assert envelope.message == "x" * 500


def test_envelope_message_counts_utf16_units_like_typescript() -> None:
    envelope = to_error_envelope(ContractIssues("VALIDATION_ERROR", ()), CORRELATION_ID, "😀" * 300)
    assert envelope.message == "😀" * 250


# ---------------------------------------------------------------------------
# to_wire, model_validate_json, parse_contract
# ---------------------------------------------------------------------------


class _Optional(ContractModel):
    run_id: Annotated[str, Field(alias="runId")]
    count: int
    note: str | None = None


def test_to_wire_emits_wire_names_and_omits_absent_optionals() -> None:
    model = _Optional.model_validate({"runId": "run-1", "count": 2})
    assert to_wire(model) == {"runId": "run-1", "count": 2}
    explicit = _Optional.model_validate({"runId": "run-1", "count": 2, "note": None})
    assert to_wire(explicit) == {"runId": "run-1", "count": 2, "note": None}


def test_model_validate_json_uses_js_number_semantics() -> None:
    model = _Optional.model_validate_json(b'{"runId": "run-1", "count": 35.0}')
    assert type(model.count) is int and model.count == 35


@pytest.mark.parametrize(
    "raw", ['{"runId": "r", "count": NaN}', "{", '{"runId": "r", "count": 1.5}']
)
def test_model_validate_json_rejects_what_json_parse_and_zod_reject(raw: str) -> None:
    with pytest.raises(ValidationError):
        _Optional.model_validate_json(raw)


def test_model_validate_json_does_not_echo_invalid_json() -> None:
    with pytest.raises(ValidationError) as info:
        _Optional.model_validate_json('{"runId": "SECRET-VALUE"')
    assert [e["type"] for e in info.value.errors()] == ["json_invalid"]
    assert "SECRET-VALUE" not in str(info.value)


def test_parse_contract_rejects_an_unknown_name() -> None:
    with pytest.raises(TypeError, match="^unknown contract$"):
        parse_contract("NoSuchContract", {})
