"""Property 24: Fingerprint parity (parity).

The cross-language half of the run-fingerprint contract. The TypeScript parity writer
(``src/tools/parity.ts``, task 16.1) emits ``fixtures/parity/ts/fingerprint.jsonl.gz``, a
gzipped JSON Lines file of at least 200 ``{"fingerprint", "inputs"}`` records. Each
``inputs`` is a valid ``RunFingerprintInputs`` object (the 8 fields of 21.1) and each
``fingerprint`` is the ``sha256:<64 hex>`` value TS computed with ``computeRunFingerprint``.

This test asserts, for the whole committed corpus, that for every record:

    compute_run_fingerprint(inputs) == record["fingerprint"]

and that the recorded fingerprint matches ``^sha256:[0-9a-f]{64}$`` (design Property 24).
Because both languages hash the UTF-8 of the same RFC 8785 (JCS) serialization of the same
8-field object, the digests must be byte-identical for equal inputs (21.2, 21.3). A single
mismatch would mean the two implementations have diverged.

This is a parity property, so it iterates the whole committed corpus rather than drawing
with Hypothesis (``testing.md``: "parity properties iterate the whole committed corpus").
Each record is one parametrized case, so a divergent record is reported with its line number
rather than collapsing the corpus into one failure.

The raw lines are decoded through ``load_json`` (never ``json.loads`` — R-11), so the JS
number semantics the TS writer used are reproduced on the Python side before
``compute_run_fingerprint`` sees ``seed`` and ``durationSeconds``, matching how an input
reaches the function in production.

The test reads only the committed ``fixtures/parity/ts`` artifact; it never imports or runs
TS source, and pins no seed or ``@settings`` (there is nothing stochastic to pin — the corpus
is fixed on disk).

Validates: Requirements 21.3
"""

import gzip
import re
from typing import Any

import pytest

from simtj_contracts.fingerprint import compute_run_fingerprint
from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.validation import load_json

#: The committed TS-written fingerprint parity artifact (design "Parity artifacts" table).
_FINGERPRINT_ARTIFACT = FIXTURES_DIR / "parity" / "ts" / "fingerprint.jsonl.gz"

#: Both the recorded and the recomputed fingerprint must match this form (Property 24).
_SHA256 = re.compile(r"^sha256:[0-9a-f]{64}$")


def _fingerprint_cases() -> list[tuple[int, dict[str, Any]]]:
    """Every ``(line_number, record)`` in the TS fingerprint corpus.

    Each raw line is decoded through ``load_json`` so the JS number semantics are applied
    once, at read time, before the record's ``inputs`` reach ``compute_run_fingerprint``.
    """
    text = gzip.decompress(_FINGERPRINT_ARTIFACT.read_bytes()).decode("utf-8")
    cases: list[tuple[int, dict[str, Any]]] = []
    for line_number, line in enumerate(text.splitlines(), start=1):
        if line:
            cases.append((line_number, load_json(line)))
    return cases


_CASES = _fingerprint_cases()


def test_fingerprint_corpus_is_populated() -> None:
    """The committed corpus holds at least 200 records, so Property 24 is a real assertion.

    Guards against an empty or truncated artifact silently reducing the property to zero or
    too few cases (design Property 24 requires at least 200).
    """
    assert len(_CASES) >= 200, (
        f"expected at least 200 fingerprint parity cases, found {len(_CASES)} "
        f"in {_FINGERPRINT_ARTIFACT}"
    )


@pytest.mark.parametrize(
    ("line_number", "record"),
    _CASES,
    ids=[f"fingerprint:{line_number}" for line_number, _ in _CASES],
)
def test_python_fingerprint_matches_ts(line_number: int, record: dict[str, Any]) -> None:
    """Feature: data-contracts, Property 24: Fingerprint parity (parity).

    Validates: Requirements 21.3
    """
    recorded = record["fingerprint"]
    assert _SHA256.match(recorded) is not None, (
        f"fingerprint corpus line {line_number}: recorded value is not sha256:<64 hex>"
    )

    computed = compute_run_fingerprint(record["inputs"])
    assert _SHA256.match(computed) is not None, (
        f"fingerprint corpus line {line_number}: Python computed a malformed fingerprint"
    )
    assert computed == recorded, (
        f"fingerprint corpus line {line_number}: Python/TS fingerprint divergence "
        f"(TS={recorded}, Python={computed})"
    )
