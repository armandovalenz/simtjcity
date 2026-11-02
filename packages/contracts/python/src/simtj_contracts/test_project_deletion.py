"""Example-based unit tests for the project deletion helpers (Requirements 1.9, 20.8, 26.11).

``project_deletion_expires_at`` is the Python twin of TS ``projectDeletionExpiresAt``
(``src/project/project-deletion.ts``) and the single definition of the DELETED-record TTL
used by both the schema (RF-34) and ``geospatial-persistence``. The TypeScript twin of this
file is ``src/project/project-deletion.test.ts``.

It asserts:
  - on ``deleted.json``'s ``finishedAt`` it equals that fixture's ``expiresAt``;
  - on ``1970-01-01T00:00:00.999Z`` (millisecond floored to 0 epoch seconds) it returns
    exactly ``PROJECT_DELETION_RECORD_RETENTION_SECONDS``;
  - a malformed timestamp raises ``ContractValidationError`` without the value in the message;
  - the two constants (26.11, 20.8);
  - a maximum-size record is at most ``MAX_METADATA_ITEM_BYTES``;
  - ``helpers.py`` imports no clock or environment module (shared with ``test_helpers.py``).
"""

import ast
from pathlib import Path

import pytest

from simtj_contracts import helpers
from simtj_contracts._generated.constants import (
    MAX_DELETED_COUNT,
    MAX_EPOCH_SECONDS,
    MAX_EVALUATION_REPORTS_PAGE,
    MAX_ID_SUFFIX_LENGTH,
    MAX_METADATA_ITEM_BYTES,
    PROJECT_DELETION_RECORD_RETENTION_SECONDS,
)
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.helpers import project_deletion_expires_at
from simtj_contracts.validation import ContractValidationError, load_json, parse_contract, to_wire

_DELETION_FIXTURE_DIR = (
    Path(__file__).parents[3] / "fixtures" / "valid" / "project-deletion-record" / "1.0.0"
)


def _read_deletion_fixture(name: str) -> dict[str, object]:
    return load_json((_DELETION_FIXTURE_DIR / name).read_bytes())


# ---------------------------------------------------------------------------
# project_deletion_expires_at
# ---------------------------------------------------------------------------


def test_expires_at_equals_deleted_fixture() -> None:
    deleted = _read_deletion_fixture("deleted.json")
    assert project_deletion_expires_at(deleted["finishedAt"]) == deleted["expiresAt"]  # type: ignore[arg-type]


def test_expires_at_floors_milliseconds_to_zero_epoch_seconds() -> None:
    # epoch 999 ms -> floor to 0 s, plus the 30-day window and nothing else.
    assert (
        project_deletion_expires_at("1970-01-01T00:00:00.999Z")
        == PROJECT_DELETION_RECORD_RETENTION_SECONDS
    )
    # The zero-millisecond form of the same second gives the same answer.
    assert (
        project_deletion_expires_at("1970-01-01T00:00:00Z")
        == PROJECT_DELETION_RECORD_RETENTION_SECONDS
    )


def test_expires_at_is_floor_of_finished_seconds_plus_window() -> None:
    # 2026-03-15T10:30:45.678Z -> floor to 2026-03-15T10:30:45Z epoch seconds.
    from simtj_contracts.helpers import utc_timestamp_to_epoch_millis

    finished_seconds = utc_timestamp_to_epoch_millis("2026-03-15T10:30:45.678Z") // 1_000
    assert (
        project_deletion_expires_at("2026-03-15T10:30:45.678Z")
        == finished_seconds + PROJECT_DELETION_RECORD_RETENTION_SECONDS
    )


@pytest.mark.parametrize(
    "bad",
    ["secret-when", "2026-13-01T00:00:00Z", "2026-10-31T12:00:00+00:00", 42],
)
def test_expires_at_rejects_malformed_without_echoing_value(bad: object) -> None:
    with pytest.raises(ContractValidationError) as info:
        project_deletion_expires_at(bad)  # type: ignore[arg-type]
    assert info.value.issues.code == "VALIDATION_ERROR"
    assert str(bad) not in str(info.value)


# ---------------------------------------------------------------------------
# Constants (Requirements 20.8, 26.11)
# ---------------------------------------------------------------------------


def test_retention_window_is_thirty_days() -> None:
    assert PROJECT_DELETION_RECORD_RETENTION_SECONDS == 2_592_000


def test_max_evaluation_reports_page_is_fifty() -> None:
    assert MAX_EVALUATION_REPORTS_PAGE == 50


# ---------------------------------------------------------------------------
# A maximum-size ProjectDeletionRecord fits a metadata item (Requirement 1.9)
# ---------------------------------------------------------------------------


def test_max_size_deletion_record_fits_metadata_item() -> None:
    # The largest record is DELETED: every optional field present, counts at the
    # maximum safe integer, expiresAt at the maximum epoch, and every id at its
    # maximum length.
    max_suffix = "a" * MAX_ID_SUFFIX_LENGTH
    finished_at = "9999-12-31T23:59:58.999Z"
    max_record = {
        "schemaVersion": "1.0.0",
        "projectId": f"prj-{max_suffix}",
        "status": "DELETED",
        "requestedBy": "0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b",
        "startedAt": "9999-12-31T23:59:58.999Z",
        "correlationId": "1c7f2d4f-7b5f-4e3c-8a2b-3d4e5f6a7b8c",
        "finishedAt": finished_at,
        "deletedObjectCount": MAX_DELETED_COUNT,
        "deletedItemCount": MAX_DELETED_COUNT,
        "expiresAt": project_deletion_expires_at(finished_at),
    }

    result = parse_contract("ProjectDeletionRecord", max_record)
    assert result.ok, result.issues
    assert project_deletion_expires_at(finished_at) <= MAX_EPOCH_SECONDS

    byte_length = len(canonical_json(to_wire(result.value)).encode("utf-8"))  # type: ignore[arg-type]
    assert byte_length <= MAX_METADATA_ITEM_BYTES


# ---------------------------------------------------------------------------
# Purity: no clock or environment module
# ---------------------------------------------------------------------------


def test_helpers_import_no_clock_or_environment_module() -> None:
    tree = ast.parse(Path(helpers.__file__).read_text(encoding="utf-8"))
    imported: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module is not None:
            imported.add(node.module.split(".")[0])
    assert imported.isdisjoint({"datetime", "time", "calendar", "os", "zoneinfo", "sys"})
