"""Property 54: A deleted record relabelled to another status is rejected (Python; 26.21).

The twin of TS Property 53. A valid ``ProjectDeletionRecord`` with ``status`` ``DELETED``
carries ``finishedAt`` and the three ``DELETED``-only fields (``deletedObjectCount``,
``deletedItemCount``, ``expiresAt``) and no ``failure``. Changing only ``status`` to another
value must make ``parse_contract`` reject the document, because the status coupling (RF-33)
no longer holds:

- relabelled ``DELETING``: ``finishedAt`` must be absent and the counts must be absent, so the
  reject paths include ``/finishedAt`` and ``/deletedObjectCount``;
- relabelled ``FAILED``: the counts must be absent and ``failure`` must be present, so the
  reject paths include ``/deletedObjectCount`` and ``/failure``.

Hypothesis draws the valid ``DELETED`` record (from the committed valid fixture, varying only
fields that keep it valid) and the replacement status. The reference expectation is written
here without calling the package's refinement helpers.
"""

from pathlib import Path
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts.validation import load_json, parse_contract

FIXTURES = Path(__file__).resolve().parents[3] / "fixtures"
_DELETED_FIXTURE = FIXTURES / "valid" / "project-deletion-record" / "1.0.0" / "deleted.json"

# The replacement statuses of Property 53/54: every non-DELETED finished/active status.
_REPLACEMENT_STATUSES = ("DELETING", "FAILED")

# Reject paths that must appear for each relabelling (design Property 53).
_EXPECTED_PATHS: dict[str, frozenset[str]] = {
    "DELETING": frozenset({"/finishedAt", "/deletedObjectCount"}),
    "FAILED": frozenset({"/deletedObjectCount", "/failure"}),
}


def _base_deleted_record() -> dict[str, Any]:
    record = load_json(_DELETED_FIXTURE.read_bytes())
    assert record["status"] == "DELETED"
    # Sanity: the committed seed is a valid DELETED record before any relabelling.
    assert parse_contract("ProjectDeletionRecord", record).ok
    return record


_BASE_DELETED = _base_deleted_record()


@st.composite
def _relabelled(draw: st.DrawFn) -> tuple[dict[str, Any], str]:
    """A valid DELETED record (counts varied within bounds) with only ``status`` changed."""
    record = dict(_BASE_DELETED)
    # Vary the two DELETED-only counts; both stay present so the record is still valid DELETED.
    record["deletedObjectCount"] = draw(st.integers(min_value=0, max_value=10_000))
    record["deletedItemCount"] = draw(st.integers(min_value=0, max_value=10_000))
    replacement = draw(st.sampled_from(_REPLACEMENT_STATUSES))
    record["status"] = replacement
    return record, replacement


@given(_relabelled())
def test_relabelled_deleted_record_is_rejected(case: tuple[dict[str, Any], str]) -> None:
    """Feature: data-contracts, Property 54: A deleted record relabelled to another status is rejected (Python).

    Validates: Requirements 26.21
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    record, replacement = case
    result = parse_contract("ProjectDeletionRecord", record)

    # Only the status changed, so the altered record must be rejected.
    assert not result.ok
    assert result.issues is not None
    assert result.issues.code == "VALIDATION_ERROR"

    paths = {fe.path for fe in result.issues.field_errors}
    assert _EXPECTED_PATHS[replacement] <= paths, (replacement, sorted(paths))
