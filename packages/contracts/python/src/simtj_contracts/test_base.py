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
