"""Property 3: Python reads every TS-written document and round-trips it (parity).

The Python end of the cross-language round-trip contract. The TypeScript parity
writer (``src/tools/parity.ts``, task 16.1) emits one
``fixtures/parity/ts/corpus-<Contract>.jsonl.gz`` per registered Contract, each a
gzipped JSON Lines file of 200 valid TS-written documents
(``fc.sample(validArb, { seed, numRuns: 200 })``; design "Parity artifacts").

This test asserts, for the whole committed corpus, that:

    parse_contract(name, load_json(raw)).ok is True
    canonical_json(to_wire(model)) == canonical_json(load_json(raw))

That is, every TS-written document parses in Python, and re-serializing the parsed
model (Wire_Names only via ``by_alias``, optional fields absent on input omitted via
``exclude_unset``) produces the same canonical JSON as the input. Optional fields
absent on input stay absent on output and every key is a Wire_Name, so the two
canonical forms match byte-for-byte (1.6, 17.5, 17.6, 24.53). ``<Contract>`` in the
file name is the Contract's registry key, which is the ``name`` ``parse_contract``
expects (12.6).

This is a parity property, so it iterates the whole committed corpus rather than
drawing with Hypothesis (``testing.md``: "parity properties iterate the whole
committed corpus"). Each ``(contract, line)`` pair is one parametrized case, so a
single divergent document is reported with its Contract and line rather than
collapsing the whole corpus into one failure.

Each raw line is decoded through ``load_json`` (never ``json.loads`` — R-11), so the
JS number semantics the TS writer used are reproduced on the Python side before the
model sees the value, which is what keeps the round-trip byte-exact.

The test reads only the committed ``fixtures/parity/ts`` artifacts; it never imports
or runs TS source, and pins no seed or ``@settings`` (there is nothing stochastic to
pin — the corpus is fixed on disk).

Validates: Requirements 1.6, 12.6, 17.5, 17.6, 24.53
"""

import gzip

import pytest

from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.validation import load_json, parse_contract, to_wire

#: The committed TS-written parity corpora (design "Parity artifacts" table).
TS_CORPUS_DIR = FIXTURES_DIR / "parity" / "ts"

#: Prefix and suffix of a ``corpus-<Contract>.jsonl.gz`` file.
_CORPUS_PREFIX = "corpus-"
_CORPUS_SUFFIX = ".jsonl.gz"


def _corpus_cases() -> list[tuple[str, int, str]]:
    """Every ``(contract, line_number, raw_line)`` across all TS corpus files.

    The Contract name is the file name between ``corpus-`` and ``.jsonl.gz`` — the
    registry key ``parse_contract`` expects. Raw lines are kept as text and decoded
    through ``load_json`` inside the test, so the JS number semantics are applied
    exactly once, at read time.
    """
    cases: list[tuple[str, int, str]] = []
    for path in sorted(TS_CORPUS_DIR.glob(f"{_CORPUS_PREFIX}*{_CORPUS_SUFFIX}")):
        contract = path.name[len(_CORPUS_PREFIX) : -len(_CORPUS_SUFFIX)]
        text = gzip.decompress(path.read_bytes()).decode("utf-8")
        for line_number, line in enumerate(text.splitlines(), start=1):
            if line:
                cases.append((contract, line_number, line))
    return cases


_CASES = _corpus_cases()


def test_ts_corpus_dir_is_populated() -> None:
    """The committed TS corpus exists and is non-empty, so the parametrized test is real.

    Guards against an empty glob silently turning Property 3 into zero assertions.
    """
    assert _CASES, f"no TS corpus documents found under {TS_CORPUS_DIR}"


@pytest.mark.parametrize(
    ("contract", "line_number", "raw"),
    _CASES,
    ids=[f"{contract}:{line_number}" for contract, line_number, _ in _CASES],
)
def test_python_reads_and_round_trips_ts_written_documents(
    contract: str, line_number: int, raw: str
) -> None:
    """Feature: data-contracts, Property 3: Python reads every TS-written document and round-trips it (parity).

    Validates: Requirements 1.6, 12.6, 17.5, 17.6, 24.53
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    document = load_json(raw)

    result = parse_contract(contract, document)
    assert result.ok, (
        f"{contract} corpus line {line_number}: Python rejected a TS-written document: "
        f"{None if result.issues is None else result.issues.code}"
    )
    assert result.value is not None

    round_tripped = canonical_json(to_wire(result.value))
    original = canonical_json(document)
    assert round_tripped == original, (
        f"{contract} corpus line {line_number}: canonical round-trip mismatch"
    )
