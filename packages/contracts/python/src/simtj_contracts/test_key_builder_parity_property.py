"""Property 27: Key_Builder parity (parity).

The Python end of the Key_Builder cross-language contract. The TypeScript parity
writer (``src/tools/parity.ts``, task 16.1) emits
``fixtures/parity/ts/keys.jsonl.gz``, a gzipped JSON Lines file of 200 TS-written
cases spread across every S3 key builder plus the two DynamoDB key values of
Requirement 26 (``projectDeletionRecordKey`` and ``projectItemsPartitionValue``,
DC-19). Each line is ``{fn, args, key}``, where ``key`` is the key string an S3
builder returned, or the ``{PK, SK}`` object ``projectDeletionRecordKey`` returned
(design "Parity artifacts").

This test asserts, for the whole committed corpus, that the Python builder of the
same name, called with the same arguments, returns the same key. The TS ``fn`` is
camelCase (``networkBoundaryKey``) and the ``args`` keys are Wire_Names
(``networkRevisionId``); the Python twins are snake_case functions taking snake_case
keyword-only arguments (``network_boundary_key(network_revision_id=...)``). The
camelCase-to-snake_case conversion maps both the function name and every argument
name, so a divergence in either the builder set or an argument name surfaces as a
missing attribute or an unexpected keyword rather than a silent skip.

For ``projectDeletionRecordKey`` the recorded ``key`` is a ``{PK, SK}`` object and the
Python return is a ``dict[str, str]`` with the same keys; a plain ``==`` compares them
(26.16). Every other builder returns a string.

This is a parity property, so it iterates the whole committed corpus rather than
drawing with Hypothesis (``testing.md``: "parity properties iterate the whole
committed corpus"). Each line is one parametrized case, so a single divergent key is
reported with its ``fn`` and line number rather than collapsing the corpus into one
failure.

Each raw line is decoded through ``load_json`` (never ``json.loads`` — R-11). The test
reads only the committed ``fixtures/parity/ts/keys.jsonl.gz`` artifact; it never
imports or runs TS source, and pins no seed or ``@settings`` (there is nothing
stochastic to pin — the corpus is fixed on disk).

Validates: Requirements 22.5, 24.44, 26.16
"""

import gzip
import re
from pathlib import Path
from typing import Any

import pytest

from simtj_contracts import keys as key_builders
from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.validation import load_json

#: The committed TS-written Key_Builder parity corpus (design "Parity artifacts").
_KEYS_CORPUS = FIXTURES_DIR / "parity" / "ts" / "keys.jsonl.gz"

_CAMEL_BOUNDARY = re.compile(r"(?<!^)(?=[A-Z])")


def _snake(name: str) -> str:
    """``networkBoundaryKey`` -> ``network_boundary_key``; ``PK`` stays untouched by callers."""
    return _CAMEL_BOUNDARY.sub("_", name).lower()


def _keys_cases() -> list[tuple[int, str, dict[str, Any], Any]]:
    """Every ``(line_number, fn, args, expected_key)`` from the committed corpus.

    Raw lines are decoded through ``load_json`` so the JS number semantics of the TS
    writer (a run's ``chunkIndex`` is an integer) are reproduced before the builder sees
    the value.
    """
    text = gzip.decompress(Path(_KEYS_CORPUS).read_bytes()).decode("utf-8")
    cases: list[tuple[int, str, dict[str, Any], Any]] = []
    for line_number, line in enumerate(text.splitlines(), start=1):
        if line:
            record = load_json(line)
            cases.append((line_number, record["fn"], record["args"], record["key"]))
    return cases


_CASES = _keys_cases()


def test_keys_corpus_is_populated() -> None:
    """The committed corpus exists and is non-empty, so the parametrized test is real.

    Guards against an empty read silently turning Property 27 into zero assertions, and
    pins that every builder of ``keys.py`` is exercised at least once.
    """
    assert _CASES, f"no Key_Builder cases found in {_KEYS_CORPUS}"
    exercised = {fn for _, fn, _, _ in _CASES}
    expected = {
        "networkBoundaryKey",
        "networkSourceOsmKey",
        "networkRoadsKey",
        "networkNetXmlKey",
        "networkManifestKey",
        "networkConversionSettingsKey",
        "networkIdMappingKey",
        "networkIdIndexKey",
        "networkFeatureIndexKey",
        "networkSidewalksKey",
        "networkGeometryKey",
        "scenarioInterventionsKey",
        "scenarioManifestKey",
        "runInputKey",
        "runMetricsKey",
        "runResultManifestKey",
        "runTrajectoryKey",
        "signalStateChunkKey",
        "aiResultKey",
        "evaluationReportKey",
        "demandManifestKey",
        "demandOdInputsKey",
        "demandVtypesKey",
        "demandTripsKey",
        "demandRoutesKey",
        "demandBuildInputsKey",
        "zoneSetGeojsonKey",
        "zoneSetTazKey",
        "zoneSetManifestKey",
        "comparisonResultKey",
        "projectDeletionRecordKey",
        "projectItemsPartitionValue",
        "runOutputKey",
    }
    assert expected <= exercised, f"corpus is missing builders: {expected - exercised}"


@pytest.mark.parametrize(
    ("line_number", "fn", "args", "expected_key"),
    _CASES,
    ids=[f"{fn}:{line_number}" for line_number, fn, _, _ in _CASES],
)
def test_python_key_builder_matches_ts(
    line_number: int, fn: str, args: dict[str, Any], expected_key: Any
) -> None:
    """Feature: data-contracts, Property 27: Key_Builder parity (parity).

    Validates: Requirements 22.5, 24.44, 26.16
    """
    builder = getattr(key_builders, _snake(fn), None)
    assert builder is not None, f"line {line_number}: no Python builder named {_snake(fn)} ({fn})"

    kwargs = {_snake(arg): value for arg, value in args.items()}
    result = builder(**kwargs)

    assert result == expected_key, (
        f"{fn} corpus line {line_number}: Python key diverges from TS\n"
        f"  args:     {kwargs}\n"
        f"  expected: {expected_key!r}\n"
        f"  got:      {result!r}"
    )
