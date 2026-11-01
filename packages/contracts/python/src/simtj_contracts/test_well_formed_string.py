"""Well_Formed_String (20.12, DC-24), Python side.

pydantic-core rejects an unpaired surrogate with one ``string_unicode`` error in every
constrained ``str`` (length, pattern, or both) and in a ``Literal``, and the adapter maps it
to ``INVALID_TYPE``; in an object key it maps to ``UNDECLARED_PROPERTY`` at the key, as in
TS. These tests pin that for each string kind, through the generated
``ErrorEnvelope`` and a local model built like the generated code, and pin that a bare
``str`` accepts it, which is why ``generate.ts`` fails with ``GEN-STR`` on one.
"""

from typing import Annotated, Literal

import pytest
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from simtj_contracts._base import ContractModel
from simtj_contracts._generated.constants import MAX_MESSAGE_LENGTH
from simtj_contracts.models import ErrorEnvelope
from simtj_contracts.validation import (
    ContractIssues,
    field_issue,
    parse_contract,
    parse_model,
    to_error_envelope,
    to_well_formed,
)

LONE = "\ud83d"
CORRELATION_ID = "0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b"


class _A(ContractModel):
    type: Literal["A"]


class _B(ContractModel):
    type: Literal["B"]


class _Doc(ContractModel):
    text: Annotated[str, Field(max_length=MAX_MESSAGE_LENGTH)]
    project_id: Annotated[str, Field(alias="projectId", pattern="^prj-[a-z0-9][a-z0-9-]{0,47}$")]
    created_at: Annotated[
        str,
        Field(
            alias="createdAt",
            pattern=(
                "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3])"
                ":[0-5][0-9]:[0-5][0-9](\\.[0-9]{3})?Z$"
            ),
        ),
    ]
    checksum: Annotated[str, Field(pattern="^sha256:[0-9a-f]{64}$")]
    status: Literal["READY", "FAILED"]
    ops: Annotated[list[Annotated[_A | _B, Field(discriminator="type")]], Field(max_length=5)] = []


_VALID = {
    "text": "ok",
    "projectId": "prj-1",
    "createdAt": "2026-10-31T00:00:00Z",
    "checksum": "sha256:" + "0" * 64,
    "status": "READY",
}


def _issues(data: dict[str, object]) -> list[tuple[str, str]]:
    result = parse_model(_Doc, data)
    assert not result.ok and result.issues is not None
    return [(i.path, i.code) for i in result.issues.field_errors]


def test_valid_document_is_accepted() -> None:
    assert parse_model(_Doc, _VALID).ok


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("text", LONE),
        ("text", "x" * (MAX_MESSAGE_LENGTH + 5) + LONE),
        ("projectId", f"prj-{LONE}"),
        ("projectId", f"prj-{'a' * 80}{LONE}"),
        ("createdAt", f"2026-10-31T00:00:00Z{LONE}"),
        ("checksum", f"sha256:{LONE}"),
        ("status", f"READY{LONE}"),
    ],
)
def test_lone_surrogate_gives_only_invalid_type(key: str, value: str) -> None:
    with pytest.raises(ValidationError) as info:
        _Doc.model_validate({**_VALID, key: value})
    assert [e["type"] for e in info.value.errors()] == ["string_unicode"]
    assert _issues({**_VALID, key: value}) == [(f"/{key}", "INVALID_TYPE")]


def test_discriminator_tag_not_well_formed_gives_invalid_type() -> None:
    # Pydantic reports `union_tag_invalid`; the FIELD_CODE_RULES row reads the tag from
    # the element and maps it to INVALID_TYPE, as in TS.
    assert _issues({**_VALID, "ops": [{"type": f"A{LONE}"}]}) == [("/ops/0/type", "INVALID_TYPE")]
    assert _issues({**_VALID, "ops": [{"type": "C"}]}) == [("/ops/0/type", "INVALID_ENUM")]


def test_bare_str_accepts_a_lone_surrogate() -> None:
    class Bare(BaseModel):
        model_config = ConfigDict(strict=True)
        s: str

    assert Bare.model_validate({"s": LONE}).s == LONE


def test_registered_contract_rejects_a_long_lone_surrogate_message() -> None:
    data = {
        "code": "VALIDATION_ERROR",
        "message": "x" * (MAX_MESSAGE_LENGTH + 5) + LONE,
        "correlationId": CORRELATION_ID,
        "retryable": False,
    }
    result = parse_contract("ErrorEnvelope", data)
    assert not result.ok and result.issues is not None
    assert result.issues.code == "VALIDATION_ERROR"
    assert result.issues.field_errors == (field_issue("/message", "INVALID_TYPE"),)


def test_undeclared_key_with_lone_surrogate_gives_undeclared_property() -> None:
    # pydantic-core reports such a key as one `string_unicode` at the object's own loc;
    # the adapter turns it into one UNDECLARED_PROPERTY per key that is not well-formed.
    data = {
        "code": "VALIDATION_ERROR",
        "message": "m",
        "correlationId": CORRELATION_ID,
        "retryable": False,
        f"k{LONE}": 1,
        "j\udc00": 2,
    }
    result = parse_contract("ErrorEnvelope", data)
    assert not result.ok and result.issues is not None
    assert [(i.path, i.code) for i in result.issues.field_errors] == [
        ("/j\udc00", "UNDECLARED_PROPERTY"),
        (f"/k{LONE}", "UNDECLARED_PROPERTY"),
    ]
    nested = {
        "code": "VALIDATION_ERROR",
        "message": "m",
        "correlationId": CORRELATION_ID,
        "retryable": False,
        "fieldErrors": [{"path": "/a", "code": "REQUIRED", "message": "m", f"k{LONE}": 1}],
    }
    result = parse_contract("ErrorEnvelope", nested)
    assert not result.ok and result.issues is not None
    assert [(i.path, i.code) for i in result.issues.field_errors] == [
        (f"/fieldErrors/0/k{LONE}", "UNDECLARED_PROPERTY"),
    ]


def test_lone_surrogate_key_hides_the_other_errors_of_its_object() -> None:
    # Known difference from TS: pydantic-core stops validating the object at such a key,
    # so the missing `correlationId` and `retryable` are not reported. Zod also reports
    # `/correlationId` and `/retryable` as REQUIRED (well-formed-string.test.ts). The
    # document is rejected in both languages with VALIDATION_ERROR and the key's issue.
    data = {"code": "VALIDATION_ERROR", "message": "m", f"k{LONE}": 1}
    result = parse_contract("ErrorEnvelope", data)
    assert not result.ok and result.issues is not None
    assert result.issues.code == "VALIDATION_ERROR"
    assert [(i.path, i.code) for i in result.issues.field_errors] == [
        (f"/k{LONE}", "UNDECLARED_PROPERTY"),
    ]


def test_to_error_envelope_replaces_lone_surrogates_with_replacement_character() -> None:
    data = {
        "code": "VALIDATION_ERROR",
        "message": "m",
        "correlationId": CORRELATION_ID,
        "retryable": False,
        f"k{LONE}": 1,
    }
    result = parse_contract("ErrorEnvelope", data)
    assert not result.ok and result.issues is not None
    envelope = to_error_envelope(result.issues, CORRELATION_ID, f"bad \udc00{LONE} text")
    assert isinstance(envelope, ErrorEnvelope)
    assert envelope.message == "bad \ufffd\ufffd text"
    assert [fe.path for fe in envelope.field_errors] == ["/k\ufffd"]


def test_to_well_formed_keeps_well_formed_text() -> None:
    text = "ok \U0001f6a6"
    assert to_well_formed(text) is text
    issues = ContractIssues(code="INTERNAL_ERROR", field_errors=())
    assert to_error_envelope(issues, CORRELATION_ID, text).message == text
