"""DC-22 regressions: JSON arrays as tuples, and explicit ``null`` for an optional field.

The tuple model is local because no registered Contract has a ``prefixItems`` field yet;
it is built like the generated code (``type`` aliases over ``Annotated`` scalars). The
``null`` case runs through ``parse_contract`` on the generated ``ErrorEnvelope``, whose
optional ``fieldErrors`` comes from ``use-missing-sentinel``.
"""

from pathlib import Path
from typing import Annotated

import pytest
from pydantic import Field, ValidationError

from simtj_contracts._base import ContractModel
from simtj_contracts.validation import load_json, parse_contract, parse_model

FIXTURES = Path(__file__).resolve().parents[3] / "fixtures"

type _Longitude = Annotated[float, Field(ge=-180, le=180)]
type _Latitude = Annotated[float, Field(ge=-90, le=90)]
type _Position = tuple[_Longitude, _Latitude]


class _Stop(ContractModel):
    position: _Position
    route_ids: Annotated[list[int], Field(alias="routeIds", max_length=5)]


def test_position_like_tuple_accepted_from_a_json_list() -> None:
    data = load_json('{"position": [-117.03, 32.53], "routeIds": [1, 2]}')
    assert isinstance(data["position"], list)
    result = parse_model(_Stop, data)
    assert result.ok and result.value is not None
    assert result.value.position == (-117.03, 32.53)
    assert isinstance(result.value.position, tuple)


def test_list_field_is_left_a_list() -> None:
    result = parse_model(_Stop, {"position": [0, 0], "routeIds": [1, 2]})
    assert result.ok and result.value is not None
    assert result.value.route_ids == [1, 2]
    assert type(result.value.route_ids) is list


@pytest.mark.parametrize(
    ("position", "errors", "code"),
    [
        ([1, 2, 3], [("too_long", ("position",))], "TOO_MANY_ITEMS"),
        ([1], [("missing", ("position", 1))], "TOO_FEW_ITEMS"),
        ([], [("missing", ("position", 0)), ("missing", ("position", 1))], "TOO_FEW_ITEMS"),
    ],
)
def test_wrong_length_list_rejected_at_the_field_path(
    position: list[int], errors: list[tuple[str, tuple[str | int, ...]]], code: str
) -> None:
    # Pydantic's usual tuple errors: too many items at the field, a missing item at its
    # index inside the field. The before-validator must not change either. The adapter
    # collapses the `missing` errors into one TOO_FEW_ITEMS at the tuple's path, as Zod
    # reports one `too_small` there (DC-22 addendum).
    data = {"position": position, "routeIds": []}
    with pytest.raises(ValidationError) as info:
        _Stop.model_validate(data)
    assert [(e["type"], e["loc"]) for e in info.value.errors()] == errors
    result = parse_model(_Stop, data)
    assert not result.ok and result.issues is not None
    assert [(i.path, i.code) for i in result.issues.field_errors] == [("/position", code)]


def test_missing_object_key_stays_required() -> None:
    result = parse_model(_Stop, {"routeIds": []})
    assert not result.ok and result.issues is not None
    assert [(i.path, i.code) for i in result.issues.field_errors] == [("/position", "REQUIRED")]


def test_explicit_null_for_an_optional_field_is_rejected_at_that_field() -> None:
    file = FIXTURES / "valid" / "error-envelope" / "unversioned" / "internal-error.json"
    data = load_json(file.read_bytes())
    assert "fieldErrors" not in data
    assert parse_contract("ErrorEnvelope", data).ok

    result = parse_contract("ErrorEnvelope", {**data, "fieldErrors": None})
    assert not result.ok and result.issues is not None
    assert [(i.path, i.code) for i in result.issues.field_errors] == [
        ("/fieldErrors", "INVALID_TYPE")
    ]
