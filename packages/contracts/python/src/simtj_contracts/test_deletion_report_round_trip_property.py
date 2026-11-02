"""Property 56: Deletion records and report lists round-trip (Python; 26.20, 27.7).

The Python twin of the TypeScript Property 55 test. It draws valid
``ProjectDeletionRecord`` documents of every ``status`` and valid
``EvaluationReportList`` documents with 0 to ``MAX_EVALUATION_REPORTS_PAGE`` items
(each item's ``goal`` either ``null`` or a ``PLANNING_GOALS`` value, and both
``PLANNING_LOCALES``), and checks that parsing then re-serializing is a byte-exact
round-trip under canonical JSON:

    canonical_json(to_wire(parse_contract(name, x).value)) == canonical_json(x)

Optional fields absent on input stay absent on output (``exclude_unset``) and every
key is a Wire_Name (``by_alias``), so the two canonical forms match exactly.

The design names "the candidate strategy from ``tools/gen_parity.py``", but that
parity module does not exist yet (it is built in task 16). So, mirroring the other
local Python property tests (for example ``test_deletion_status_coupling_property.py``
and ``test_relabelled_deleted_record_property.py``), this file defines its strategy
locally and draws the valid document space of Property 55.

Generators build only accepted documents: the status coupling (RF-33), the time
arithmetic (RF-34), the ``retryable`` rule (RF-15) and uniqueness of ``requestId``
(RF-35) all hold by construction. Timestamps are built from epoch milliseconds with
``datetime`` as an independent oracle, and ``expiresAt`` is computed here from the
requirement text (floor of finished epoch millis over 1000, plus the retention
window), not from the package helpers. Because every drawn instant is a real
calendar date the R-07 edge case never arises.

Validates: Requirements 26.20, 27.7
"""

from datetime import UTC, datetime

from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts._generated.constants import (
    ERROR_CODE_TABLE,
    ERROR_CODES,
    MAX_EVALUATION_REPORTS_PAGE,
    PLANNING_GOALS,
    PLANNING_LOCALES,
    PROJECT_DELETION_RECORD_RETENTION_SECONDS,
    PROJECT_DELETION_STATUSES,
)
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import parse_contract, to_wire

_UUID = "0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b"
_CORRELATION_ID = "1c7f2d4f-7b5f-4e3c-8a2b-3d4e5f6a7b8c"
_PROJECT_ID = "prj-zona-rio"

# Instants kept well inside the UtcTimestamp range so every derived expiresAt stays within
# 0..MAX_EPOCH_SECONDS. Milliseconds are drawn too, so the floor-to-seconds step of RF-34/26.11
# is exercised on the round-trip.
_STARTED_MIN_MILLIS = int(datetime(1970, 1, 2, tzinfo=UTC).timestamp() * 1_000)
_STARTED_MAX_MILLIS = int(datetime(3000, 1, 1, tzinfo=UTC).timestamp() * 1_000)


def _iso_millis(epoch_millis: int) -> str:
    """A canonical ``YYYY-MM-DDTHH:MM:SS.mmmZ`` string, independent of the package helpers."""
    moment = datetime.fromtimestamp(epoch_millis / 1_000, tz=UTC)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{epoch_millis % 1_000:03d}Z"


@st.composite
def _deletion_record(draw: st.DrawFn) -> dict[str, object]:
    """A valid ``ProjectDeletionRecord`` of a drawn status, accepted by construction."""
    status = draw(st.sampled_from(PROJECT_DELETION_STATUSES))
    started_millis = draw(st.integers(min_value=_STARTED_MIN_MILLIS, max_value=_STARTED_MAX_MILLIS))
    # finishedAt at or after startedAt (RF-34a): a non-negative gap, up to a day.
    elapsed_millis = draw(st.integers(min_value=0, max_value=86_400_000))
    finished_millis = started_millis + elapsed_millis

    doc: dict[str, object] = {
        "schemaVersion": "1.0.0",
        "projectId": _PROJECT_ID,
        "status": status,
        "requestedBy": _UUID,
        "startedAt": _iso_millis(started_millis),
        "correlationId": _CORRELATION_ID,
    }

    # RF-33 status coupling: finishedAt absent only when DELETING.
    if status != "DELETING":
        doc["finishedAt"] = _iso_millis(finished_millis)

    if status == "DELETED":
        # Counts and expiresAt present exactly when DELETED. expiresAt is the retention window
        # after the floored finished seconds (RF-34b, 26.11), computed here as an oracle.
        doc["deletedObjectCount"] = draw(st.integers(min_value=0, max_value=1_000_000))
        doc["deletedItemCount"] = draw(st.integers(min_value=0, max_value=1_000_000))
        doc["expiresAt"] = finished_millis // 1_000 + PROJECT_DELETION_RECORD_RETENTION_SECONDS

    if status == "FAILED":
        # failure present exactly when FAILED; retryable matches the error code table (RF-15).
        code = draw(st.sampled_from(ERROR_CODES))
        doc["failure"] = {"code": code, "retryable": ERROR_CODE_TABLE[code]["retryable"]}

    return doc


@st.composite
def _report_summary(draw: st.DrawFn, index: int) -> dict[str, object]:
    """One valid ``EvaluationReportSummary``; ``requestId`` carries the item index for RF-35."""
    created_millis = draw(st.integers(min_value=_STARTED_MIN_MILLIS, max_value=_STARTED_MAX_MILLIS))
    goal = draw(st.one_of(st.none(), st.sampled_from(PLANNING_GOALS)))
    return {
        # Distinct per item (zero-padded index) so RF-35 uniqueness holds by construction.
        "requestId": f"req-{index:03d}",
        "reportId": f"rep-{index:03d}",
        "goal": goal,
        "locale": draw(st.sampled_from(PLANNING_LOCALES)),
        "createdAt": _iso_millis(created_millis),
    }


@st.composite
def _report_list(draw: st.DrawFn) -> dict[str, object]:
    """A valid ``EvaluationReportList`` with 0 to MAX_EVALUATION_REPORTS_PAGE unique items."""
    count = draw(st.integers(min_value=0, max_value=MAX_EVALUATION_REPORTS_PAGE))
    items = [draw(_report_summary(index)) for index in range(count)]
    return {"items": items}


@given(
    st.one_of(
        st.tuples(st.just("ProjectDeletionRecord"), _deletion_record()),
        st.tuples(st.just("EvaluationReportList"), _report_list()),
    )
)
def test_deletion_records_and_report_lists_round_trip(
    case: tuple[str, dict[str, object]],
) -> None:
    """Feature: data-contracts, Property 56: Deletion records and report lists round-trip (Python).

    Validates: Requirements 26.20, 27.7
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    name, document = case
    result = parse_contract(name, document)
    assert result.ok, result.issues
    assert result.value is not None
    assert canonical_json(to_wire(result.value)) == canonical_json(document)
