"""Property 50: Deletion record acceptance follows the status coupling (Python; 26.7-26.11, 26.18).

The Python twin of the TypeScript Property 49 test
(``src/project/deletion-status-coupling.property.test.ts``). A ``ProjectDeletionRecord`` is
accepted exactly when the status coupling of RF-33, the time arithmetic of RF-34 and the
``retryable`` rule of RF-15 all hold together.

The strategy draws a ``status`` and an independent presence flag for every status-dependent
field (``finishedAt``, ``deletedObjectCount``, ``deletedItemCount``, ``expiresAt``,
``failure``), plus the raw values RF-34 and RF-15 constrain: the started and finished instants
(so ``finishedAt`` can land before or after ``startedAt``), the stored ``expiresAt`` (so it can
match or miss the retention window) and the failure ``retryable`` flag (so it can match or miss
the error code table). Every other field is held valid, so acceptance turns only on the
coupling.

The design names "the candidate strategy from ``tools/gen_parity.py``", but that parity module
does not exist yet (it is built in task 16). So, mirroring the other local Python property
tests (for example ``test_string_length_property.py`` and ``test_candidate_merge_property.py``),
this file defines its strategy locally and draws the same candidate space as Property 49.

The reference predicate is written here from the requirement text, independent of the package's
helpers (``project_deletion_expires_at``, ``utc_timestamp_to_epoch_millis`` or the refinement
functions). The only package value it reads is the error code table, which is data, not
validation logic, and the retention constant. Timestamps are built from epoch milliseconds with
``datetime`` as an independent oracle; because every drawn instant is a real calendar date the
R-07 edge case (a date the pattern allows but the calendar does not) never arises, so
``datetime`` and the package's days-from-civil arithmetic agree.

Validates: Requirements 26.7, 26.8, 26.9, 26.10, 26.11, 26.18
"""

from datetime import UTC, datetime

from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts._generated.constants import (
    ERROR_CODE_TABLE,
    ERROR_CODES,
    PROJECT_DELETION_RECORD_RETENTION_SECONDS,
    PROJECT_DELETION_STATUSES,
)
from simtj_contracts.validation import parse_contract

_UUID = "11111111-2222-3333-4444-555555555555"
_PROJECT_ID = "prj-tijuana"

# A started instant kept well inside the UtcTimestamp range so every derived expiresAt stays
# within 0..MAX_EPOCH_SECONDS and no base-shape bound ever masks the coupling under test.
# Milliseconds are included so the floor-to-seconds step of RF-34/26.11 is exercised.
_STARTED_MIN_MILLIS = int(datetime(1970, 1, 2, tzinfo=UTC).timestamp() * 1_000)
_STARTED_MAX_MILLIS = int(datetime(3000, 1, 1, tzinfo=UTC).timestamp() * 1_000)


def _iso_millis(epoch_millis: int) -> str:
    """A canonical ``YYYY-MM-DDTHH:MM:SS.mmmZ`` string, independent of the package helpers."""
    moment = datetime.fromtimestamp(epoch_millis / 1_000, tz=UTC)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{epoch_millis % 1_000:03d}Z"


def _expected_expires_at(finished_millis: int) -> int:
    """Reference expiry: floor(finished epoch millis / 1000) + retention (26.11)."""
    return finished_millis // 1_000 + PROJECT_DELETION_RECORD_RETENTION_SECONDS


@st.composite
def _candidate(draw: st.DrawFn) -> tuple[dict[str, object], bool]:
    """A ``ProjectDeletionRecord`` candidate and its reference acceptance decision."""
    status = draw(st.sampled_from(PROJECT_DELETION_STATUSES))
    has_finished_at = draw(st.booleans())
    has_object_count = draw(st.booleans())
    has_item_count = draw(st.booleans())
    has_expires_at = draw(st.booleans())
    has_failure = draw(st.booleans())
    started_millis = draw(st.integers(min_value=_STARTED_MIN_MILLIS, max_value=_STARTED_MAX_MILLIS))
    # A non-negative gap gives a finishedAt at or after startedAt; a small negative gap lets
    # finishedAt fall before startedAt (RF-34a). Coarse enough that flooring to seconds does
    # not accidentally equalise a sub-second difference.
    elapsed_millis = draw(st.integers(min_value=-5_000, max_value=86_400_000))
    # When expiresAt is present, either store the correct retention value or perturb it by one
    # second (RF-34b).
    expires_at_correct = draw(st.booleans())
    failure_code = draw(st.sampled_from(ERROR_CODES))
    # When failure is present, either store the table-correct retryable or its negation (RF-15).
    retryable_correct = draw(st.booleans())

    finished_millis = started_millis + elapsed_millis
    started_at = _iso_millis(started_millis)
    finished_at = _iso_millis(finished_millis)

    doc: dict[str, object] = {
        "schemaVersion": "1.0.0",
        "projectId": _PROJECT_ID,
        "status": status,
        "requestedBy": _UUID,
        "startedAt": started_at,
        "correlationId": _UUID,
    }
    if has_finished_at:
        doc["finishedAt"] = finished_at
    if has_object_count:
        doc["deletedObjectCount"] = 7
    if has_item_count:
        doc["deletedItemCount"] = 3
    if has_expires_at:
        correct = _expected_expires_at(finished_millis)
        doc["expiresAt"] = correct if expires_at_correct else correct + 1
    if has_failure:
        table_retryable = ERROR_CODE_TABLE[failure_code]["retryable"]
        doc["failure"] = {
            "code": failure_code,
            "retryable": table_retryable if retryable_correct else not table_retryable,
        }

    is_deleting = status == "DELETING"
    is_deleted = status == "DELETED"
    is_failed = status == "FAILED"

    # --- RF-33 (26.7, 26.8, 26.9): status coupling -------------------------------
    # (a) finishedAt: absent when DELETING, present otherwise.
    finished_at_ok = (not has_finished_at) if is_deleting else has_finished_at
    # (b) counts and expiresAt: all present exactly when DELETED.
    counts_ok = (
        is_deleted == has_object_count
        and is_deleted == has_item_count
        and is_deleted == has_expires_at
    )
    # (c) failure: present exactly when FAILED.
    failure_ok = is_failed == has_failure

    # --- RF-34 (26.10, 26.11): time arithmetic -----------------------------------
    # (a) finishedAt at or after startedAt, compared in epoch milliseconds; only relevant when
    #     finishedAt is present.
    chronology_ok = (not has_finished_at) or finished_millis >= started_millis
    # (b) for a DELETED record with both finishedAt and expiresAt present, expiresAt equals the
    #     retention window after finishedAt.
    expires_value_ok = not (is_deleted and has_finished_at and has_expires_at) or expires_at_correct

    # --- RF-15 (26.5): failure.retryable matches the error code table ------------
    retryable_ok = (not has_failure) or retryable_correct

    accepted = (
        finished_at_ok
        and counts_ok
        and failure_ok
        and chronology_ok
        and expires_value_ok
        and retryable_ok
    )
    return doc, accepted


@given(_candidate())
def test_deletion_record_acceptance_follows_the_status_coupling(
    case: tuple[dict[str, object], bool],
) -> None:
    """Feature: data-contracts, Property 50: Deletion record acceptance follows the status coupling (Python).

    Validates: Requirements 26.7, 26.8, 26.9, 26.10, 26.11, 26.18
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    doc, accepted = case
    assert parse_contract("ProjectDeletionRecord", doc).ok is accepted
