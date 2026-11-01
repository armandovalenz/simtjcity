import ast
import json
from pathlib import Path

import pytest

from simtj_contracts import helpers
from simtj_contracts.helpers import utc_timestamp_to_epoch_millis
from simtj_contracts.validation import ContractValidationError

# Shared with src/primitives/time.test.ts so both languages assert the same numbers
# (Requirements 1.7, 26.10; design DC-17, R-07).
_FIXTURE = Path(__file__).parents[3] / "fixtures" / "utc-timestamp-epoch-millis.json"
# Test-only read of an integer-and-string table, not a contract parse; load_json
# (task 3.x) does not exist yet and R-11 number semantics do not apply here.
_EPOCH_CASES = json.loads(_FIXTURE.read_text(encoding="utf-8"))["cases"]  # noqa: TID251


def test_shared_table_covers_required_values() -> None:
    stamps = {case["ts"] for case in _EPOCH_CASES}
    assert {
        "1970-01-01T00:00:00Z",
        "1970-01-01T00:00:00.999Z",
        "9999-12-31T23:59:59.999Z",
        "2026-02-30T00:00:00Z",
    } <= stamps
    assert any(case["epochMillis"] < 0 for case in _EPOCH_CASES)


@pytest.mark.parametrize("case", _EPOCH_CASES, ids=lambda case: case["ts"])
def test_converts_to_epoch_millis(case: dict[str, object]) -> None:
    result = utc_timestamp_to_epoch_millis(case["ts"])  # type: ignore[arg-type]
    assert type(result) is int
    assert result == case["epochMillis"]


@pytest.mark.parametrize(
    "bad",
    [
        "2026-10-31T12:00:00+00:00",
        "2026-10-31T12:00:00.1Z",
        "2026-13-01T00:00:00Z",
        "2026-10-31T12:00:00Z\n",
        42,
    ],
)
def test_rejects_malformed_without_echoing_value(bad: object) -> None:
    with pytest.raises(ContractValidationError) as info:
        utc_timestamp_to_epoch_millis(bad)  # type: ignore[arg-type]
    assert info.value.issues.code == "VALIDATION_ERROR"
    assert [e.path for e in info.value.issues.field_errors] == [""]
    assert str(bad) not in str(info.value)


def test_helpers_import_no_clock_or_environment_module() -> None:
    tree = ast.parse(Path(helpers.__file__).read_text(encoding="utf-8"))
    imported: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module is not None:
            imported.add(node.module.split(".")[0])
    assert imported <= {"re", "simtj_contracts"}
    assert imported.isdisjoint({"datetime", "time", "calendar", "os", "zoneinfo", "sys"})
