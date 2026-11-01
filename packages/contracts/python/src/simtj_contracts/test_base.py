from typing import Annotated

import pytest
from pydantic import Field, ValidationError

from simtj_contracts._base import ContractModel


class _Sample(ContractModel):
    run_id: Annotated[str, Field(alias="runId", pattern=r"^run-[a-z0-9]+$")]
    count: int
    ratio: float


def test_validates_by_wire_name_and_serializes_by_alias() -> None:
    model = _Sample.model_validate({"runId": "run-1", "count": 3, "ratio": 2})
    assert model.run_id == "run-1"
    assert model.model_dump(mode="json") == {"runId": "run-1", "count": 3, "ratio": 2}


def test_accepts_snake_case_name_in_python() -> None:
    assert _Sample(run_id="run-1", count=1, ratio=0.5).run_id == "run-1"


@pytest.mark.parametrize(
    ("data", "error_type"),
    [
        ({"runId": "run-1", "count": 1, "ratio": 1.0, "extra": 1}, "extra_forbidden"),
        ({"runId": "run-1", "count": "1", "ratio": 1.0}, "int_type"),
        ({"runId": "run-1", "count": True, "ratio": 1.0}, "int_type"),
        ({"runId": "run-1", "count": 1, "ratio": float("nan")}, "finite_number"),
        ({"runId": "RUN-1", "count": 1, "ratio": 1.0}, "string_pattern_mismatch"),
    ],
)
def test_rejects_like_zod(data: dict[str, object], error_type: str) -> None:
    with pytest.raises(ValidationError) as info:
        _Sample.model_validate(data)
    assert [e["type"] for e in info.value.errors()] == [error_type]


def test_is_frozen() -> None:
    model = _Sample.model_validate({"runId": "run-1", "count": 1, "ratio": 1.0})
    with pytest.raises(ValidationError):
        model.count = 2  # type: ignore[misc]


# Closed positional arrays: the generator emits `tuple[...]` (Zod `z.tuple`, JSON Schema
# `prefixItems`), and the base converts JSON lists to tuples before strict validation.
type _Longitude = Annotated[float, Field(ge=-180, le=180)]
type _Latitude = Annotated[float, Field(ge=-90, le=90)]
type _Position = tuple[_Longitude, _Latitude]


class _Shape(ContractModel):
    position: _Position
    ring: Annotated[list[_Position], Field(alias="ringPositions", max_length=10)]
    maybe: _Position | None = None


def test_json_arrays_validate_as_tuples() -> None:
    model = _Shape.model_validate(
        {"position": [-117, 32.5], "ringPositions": [[1, 2], [3, 4]], "maybe": [0, 0]}
    )
    assert model.position == (-117, 32.5)
    assert model.ring == [(1, 2), (3, 4)]
    assert model.maybe == (0, 0)
    assert model.model_dump(mode="json")["ringPositions"] == [[1, 2], [3, 4]]


@pytest.mark.parametrize(
    ("data", "error"),
    [
        ({"position": ["1", 2], "ringPositions": []}, ("float_type", ("position", 0))),
        ({"position": [200, 2], "ringPositions": []}, ("less_than_equal", ("position", 0))),
        ({"position": [1, 2, 3], "ringPositions": []}, ("too_long", ("position",))),
        (
            {"position": [1, 2], "ringPositions": [[1, True]]},
            ("float_type", ("ringPositions", 0, 1)),
        ),
        ({"position": "1,2", "ringPositions": []}, ("tuple_type", ("position",))),
    ],
)
def test_tuple_items_stay_strict(
    data: dict[str, object], error: tuple[str, tuple[str | int, ...]]
) -> None:
    with pytest.raises(ValidationError) as info:
        _Shape.model_validate(data)
    assert [(e["type"], e["loc"]) for e in info.value.errors()] == [error]


def test_input_mapping_is_not_mutated() -> None:
    data = {"position": [1, 2], "ringPositions": []}
    _Shape.model_validate(data)
    assert data == {"position": [1, 2], "ringPositions": []}
