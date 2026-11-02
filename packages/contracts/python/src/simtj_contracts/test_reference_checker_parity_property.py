"""Property 10: Reference_Checker parity (parity).

The Python end of the cross-language Reference_Checker contract. The TypeScript
parity writer (``src/tools/parity.ts``, task 16.1) emits
``fixtures/parity/ts/reference-checker.jsonl.gz``: a gzipped JSON Lines file of 200
sampled (plus all fixture) cases, each a record ``{patchSet, index, errors}`` where
``errors`` is the ``ReferenceError[]`` that TS ``checkPatchSetReferences(patchSet,
index)`` returned for that ``(patchSet, index)`` pair (design "Parity artifacts").

This test asserts, for the whole committed corpus, that Python
``check_patch_set_references(patch_set, index)`` returns a list equal to the recorded
TS ``errors`` — the same errors, in the same order, with the same JSON Pointer
``path`` and the same per-field values (3.6). Both ``patchSet`` and ``index`` are
wire-name mappings, which ``check_patch_set_references`` reads directly via its
``_field`` helper, so no parsing step is needed before the comparison.

Equality is checked on the serialized wire shape: each Python ``ReferenceError`` is
rendered to the dict the TS writer recorded (``{code, expected, actual}`` for a
revision mismatch, ``{code, opId, path, unresolvedId}`` for an unknown reference),
dropping the keys that do not apply to the variant exactly as ``JSON.stringify`` drops
``undefined`` on the TS side. Comparing the lists element by element in order asserts
both the error set and its ordering, and comparing each dict asserts the exact
``path`` and the per-field values.

This is a parity property, so it iterates the whole committed corpus rather than
drawing with Hypothesis (``testing.md``: "parity properties iterate the whole
committed corpus"). Each line is one parametrized case, so a single divergent record
is reported with its line number rather than collapsing the whole corpus into one
failure.

Each raw line is decoded through ``load_json`` (never ``json.loads`` — R-11), so the
JS number semantics the TS writer used are reproduced on the Python side before the
checker sees the value.

The test reads only the committed ``fixtures/parity/ts`` artifact; it never imports or
runs TS source, and pins no seed or ``@settings`` (there is nothing stochastic to pin —
the corpus is fixed on disk).

Validates: Requirements 3.6
"""

import gzip

import pytest

from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.reference_checker import ReferenceError, check_patch_set_references
from simtj_contracts.validation import load_json

#: The committed TS-written Reference_Checker parity corpus (design "Parity artifacts").
_ARTIFACT = FIXTURES_DIR / "parity" / "ts" / "reference-checker.jsonl.gz"


def _error_to_wire(error: ReferenceError) -> dict[str, object]:
    """Renders a Python ``ReferenceError`` to the dict the TS writer recorded.

    ``JSON.stringify`` on the TS side omits ``undefined`` keys, so a revision mismatch
    serializes to ``{code, expected, actual}`` and an unknown reference to
    ``{code, opId, path, unresolvedId}``. This mirrors that shape so the recorded
    ``errors`` entries and the Python result compare as equal dicts, Wire_Name for
    Wire_Name.
    """
    if error.code == "NETWORK_REVISION_MISMATCH":
        return {"code": error.code, "expected": error.expected, "actual": error.actual}
    return {
        "code": error.code,
        "opId": error.op_id,
        "path": error.path,
        "unresolvedId": error.unresolved_id,
    }


def _cases() -> list[tuple[int, dict[str, object]]]:
    """Every ``(line_number, record)`` in the committed Reference_Checker corpus.

    Raw lines are decoded through ``load_json`` so the JS number semantics the writer
    used are applied once, at read time.
    """
    text = gzip.decompress(_ARTIFACT.read_bytes()).decode("utf-8")
    cases: list[tuple[int, dict[str, object]]] = []
    for line_number, line in enumerate(text.splitlines(), start=1):
        if line:
            cases.append((line_number, load_json(line)))
    return cases


_CASES = _cases()


def test_reference_checker_corpus_is_populated() -> None:
    """The committed corpus exists and holds at least the 200 sampled cases.

    Guards against an empty glob or a truncated artifact silently turning Property 10
    into zero assertions.
    """
    assert len(_CASES) >= 200, f"expected >= 200 cases in {_ARTIFACT}, found {len(_CASES)}"


@pytest.mark.parametrize(
    ("line_number", "record"),
    _CASES,
    ids=[str(line_number) for line_number, _ in _CASES],
)
def test_check_patch_set_references_matches_ts(line_number: int, record: dict[str, object]) -> None:
    """Feature: data-contracts, Property 10: Reference_Checker parity (parity).

    Validates: Requirements 3.6
    """
    patch_set = record["patchSet"]
    index = record["index"]
    expected_errors = record["errors"]

    actual = [_error_to_wire(error) for error in check_patch_set_references(patch_set, index)]

    assert actual == expected_errors, (
        f"reference-checker corpus line {line_number}: "
        f"Python errors diverge from the TS-recorded errors"
    )
