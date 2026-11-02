"""Property 51: Deletion record decisions match, TS-written (parity).

The Python end of the cross-language deletion-decision contract for
``ProjectDeletionRecord``. The TypeScript parity writer (``src/tools/parity.ts``)
emits ``fixtures/parity/ts/project-deletion-candidates.jsonl.gz``: a gzipped JSON
Lines file of 200 candidates spanning the accept/reject boundary (every ``status``
combined with every presence and absence of ``finishedAt``, ``deletedObjectCount``,
``deletedItemCount``, ``failure`` and ``expiresAt``), each record carrying the TS
``parseContract('ProjectDeletionRecord', candidate)`` decision as
``{candidate, accepted, code, paths}``.

This test asserts, for the whole committed corpus, that Python
``parse_contract('ProjectDeletionRecord', candidate)``:

    * returns the recorded ``accepted`` value (accept exactly when TS accepted); and
    * on rejection, returns the recorded top-level ``code`` and the same set of
      ``fieldErrors[].path`` values the TS adapter recorded.

An accepted record is recorded with ``code`` ``null`` and an empty ``paths`` list;
a rejected record carries the top-level code (``VALIDATION_ERROR``) and the set of
offending JSON pointers (``/finishedAt``, the first of ``deletedObjectCount`` /
``deletedItemCount`` / ``expiresAt``, ``/failure`` or ``/expiresAt``, per the status
coupling of Requirement 26 criteria 7 to 11). This is the cross-language check that
TS's recorded decision and Python's decision coincide for every candidate.

This is a parity property, so it iterates the whole committed corpus rather than
drawing with Hypothesis (``testing.md``: "parity properties iterate the whole
committed corpus"). Each candidate is one parametrized case, so a single divergent
record is reported with its line number rather than collapsing the corpus into one
failure. Each candidate is decoded through ``load_json`` (never ``json.loads`` —
R-11) so the JS number semantics the TS writer used are reproduced before the model
sees the value. The test reads only the committed artifact; it never imports or runs
TS source, and pins no seed or ``@settings`` (the corpus is fixed on disk).

Validates: Requirements 26.19
"""

import gzip
from typing import Any

import pytest

from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.validation import load_json, parse_contract

#: The committed TS-written deletion-candidate corpus (design "Property 51").
DELETION_CANDIDATES_ARTIFACT = (
    FIXTURES_DIR / "parity" / "ts" / "project-deletion-candidates.jsonl.gz"
)

#: The Contract whose decision this corpus records (design "Property 51").
_CONTRACT = "ProjectDeletionRecord"


def _read_records() -> list[tuple[int, dict[str, Any]]]:
    """Every ``(line_number, {candidate, accepted, code, paths})`` of the TS artifact.

    Each raw line is decoded through ``load_json`` so the JS number semantics the TS
    writer used are applied exactly once, at read time. The record shape is asserted
    here so a malformed artifact fails loudly instead of silently skipping cases.
    """
    text = gzip.decompress(DELETION_CANDIDATES_ARTIFACT.read_bytes()).decode("utf-8")
    records: list[tuple[int, dict[str, Any]]] = []
    for line_number, line in enumerate(text.splitlines(), start=1):
        if not line.strip():
            continue
        record = load_json(line)
        assert isinstance(record, dict), f"line {line_number}: record is not an object"
        assert record.keys() == {"candidate", "accepted", "code", "paths"}, (
            f"line {line_number}: unexpected keys {sorted(record.keys())}"
        )
        assert isinstance(record["accepted"], bool), f"line {line_number}: accepted"
        paths = record["paths"]
        assert isinstance(paths, list) and all(isinstance(p, str) for p in paths), (
            f"line {line_number}: paths is not a list of strings"
        )
        if record["accepted"]:
            # An accepted candidate carries no rejection detail.
            assert record["code"] is None, f"line {line_number}: accepted record has a code"
            assert paths == [], f"line {line_number}: accepted record has paths"
        else:
            assert isinstance(record["code"], str) and record["code"], (
                f"line {line_number}: rejected record has no code"
            )
        records.append((line_number, record))
    return records


_RECORDS = _read_records()


def test_deletion_candidates_artifact_is_populated() -> None:
    """The committed corpus exists and is non-empty, so the parametrized test is real.

    Guards against an empty artifact silently turning Property 51 into zero assertions.
    The Property 49 generator writes 200 candidates, so the corpus is expected to hold 200.
    """
    assert len(_RECORDS) == 200, (
        f"expected 200 TS-written deletion candidates, found {len(_RECORDS)} "
        f"in {DELETION_CANDIDATES_ARTIFACT}"
    )


@pytest.mark.parametrize(
    ("line_number", "record"),
    _RECORDS,
    ids=[str(line_number) for line_number, _ in _RECORDS],
)
def test_python_deletion_decision_matches_ts(line_number: int, record: dict[str, Any]) -> None:
    """Feature: data-contracts, Property 51: Deletion record decisions match, TS-written (parity).

    Validates: Requirements 26.19
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    result = parse_contract(_CONTRACT, record["candidate"])

    assert result.ok == record["accepted"], (
        f"line {line_number}: TS {'accepted' if record['accepted'] else 'rejected'} "
        f"but Python {'accepted' if result.ok else 'rejected'} the candidate "
        f"(Python code: {None if result.ok or result.issues is None else result.issues.code})"
    )

    if record["accepted"]:
        # Both accept: there is no rejection detail to compare.
        assert result.value is not None, f"line {line_number}: accepted but no model value"
        return

    # Both reject: the top-level code and the set of field-error paths must match.
    assert result.issues is not None, f"line {line_number}: rejected but no issues"
    assert result.issues.code == record["code"], (
        f"line {line_number}: code mismatch, TS {record['code']!r} vs "
        f"Python {result.issues.code!r}"
    )
    python_paths = {fe.path for fe in result.issues.field_errors}
    assert python_paths == set(record["paths"]), (
        f"line {line_number}: path set mismatch, TS {sorted(record['paths'])} vs "
        f"Python {sorted(python_paths)}"
    )
