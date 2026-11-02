"""Property 46: Target key and merge parity (parity).

The Python end of the operation target-key and merge parity contract. The TypeScript
parity writer (``src/tools/parity.ts``, task 16.1) records ``operationTargetKey`` and
``mergeCandidateOperations`` outputs for 200 sampled source/candidate pairs (design
"Parity artifacts"):

- ``fixtures/parity/ts/operation-merge.jsonl.gz`` — 200
  ``{ source, candidate, sourceKeys, candidateKeys, merged }`` records. The generator
  draws candidate targets partly from the source targets, so about half the cases
  replace at least one source operation (25.8).

For every recorded case this test asserts the Python twins match the TS-recorded
output exactly (design Property 46):

    [operation_target_key(op) for op in record["source"]]    == record["sourceKeys"]
    [operation_target_key(op) for op in record["candidate"]] == record["candidateKeys"]
    [to_wire(op) for op in merge_candidate_operations(source, candidate)]
                                                             == record["merged"]

``source`` and ``candidate`` are the raw operation mappings the TS generator wrote, in
the JSON shape both ``operation_target_key`` and ``merge_candidate_operations`` accept
(a Wire_Name ``type`` with the Wire_Name target fields). ``merge_candidate_operations``
returns those same mappings in merge order (source operations whose target key is absent
from the candidate keys, in source order, followed by every candidate operation in
candidate order), so to compare each merged operation against the recorded ``merged`` in
Wire form, each merged operation is parsed into its model and serialized with ``to_wire``
(``by_alias``, ``exclude_unset``, ``mode="json"``). The operations are parsed together as
the ``operations`` of one ``PatchSet`` — the registered Contract that carries the
operation discriminated union — and ``to_wire`` is then applied to each parsed operation
member. The merged list has pairwise distinct target keys and globally unique ``opId``s
by construction, so it satisfies RF-01/RF-02 and parses cleanly; an empty merged list is
compared directly against the recorded empty list without a parse.

This is a parity property, so it iterates the whole committed corpus rather than drawing
with Hypothesis (``testing.md``: "parity properties iterate the whole committed corpus").
Each record is one parametrized case, so a single divergence is reported with its file
line rather than collapsing the whole corpus into one failure. The test reads only the
committed ``fixtures/parity/ts`` artifact; it never imports or runs TS source, and pins
no seed or ``@settings`` — the corpus is fixed on disk, nothing is stochastic.

Each raw line is decoded through ``load_json`` (never ``json.loads`` — R-11), so the JS
number semantics the TS writer used are reproduced on the Python side, matching the other
parity tests in this package.

Validates: Requirements 25.8
"""

import gzip

import pytest

from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.operation_target import merge_candidate_operations, operation_target_key
from simtj_contracts.validation import load_json, parse_contract, to_wire

#: The committed TS-written parity artifacts (design "Parity artifacts" table).
TS_PARITY_DIR = FIXTURES_DIR / "parity" / "ts"

OPERATION_MERGE_ARTIFACT = TS_PARITY_DIR / "operation-merge.jsonl.gz"

#: A well-formed network revision id, so the enclosing PatchSet used only to parse the
#: merged operations into models passes its own field shapes. It is never compared; only
#: the per-operation ``to_wire`` output is asserted against the recorded ``merged`` list.
_BASE_NETWORK_REVISION_ID = "net-zonario01"


def _records() -> list[tuple[int, dict]]:
    """Every ``(line_number, decoded_record)`` in the gzipped JSON Lines artifact.

    Raw lines are decoded through ``load_json`` so the JS number semantics the TS writer
    used are applied exactly once, at read time, before the record reaches the twins.
    """
    text = gzip.decompress(OPERATION_MERGE_ARTIFACT.read_bytes()).decode("utf-8")
    return [
        (line_number, load_json(line))
        for line_number, line in enumerate(text.splitlines(), start=1)
        if line
    ]


_CASES = _records()


def test_parity_artifact_has_at_least_the_sampled_cases() -> None:
    """The committed corpus holds at least the 200 sampled cases the design fixes (25.8).

    Guards against a truncated or empty artifact silently turning Property 46 into fewer
    assertions than the "at least 200" the design requires.
    """
    assert len(_CASES) >= 200, f"expected at least 200 merge records, found {len(_CASES)}"


def _merged_wire(source: list[dict], candidate: list[dict]) -> list[dict]:
    """``to_wire`` of each operation ``merge_candidate_operations`` returns.

    The merged operations are parsed together as the ``operations`` of one ``PatchSet``
    (the registered Contract carrying the operation union), then each parsed operation
    member is serialized with ``to_wire``. An empty merge returns ``[]`` without a parse,
    because an empty ``operations`` list is still a valid PatchSet but needs no round-trip.
    """
    merged = merge_candidate_operations(source, candidate)
    if not merged:
        return []
    result = parse_contract(
        "PatchSet",
        {
            "schemaVersion": "1.0.0",
            "baseNetworkRevisionId": _BASE_NETWORK_REVISION_ID,
            "operations": merged,
        },
    )
    assert result.ok, (
        "merge result did not parse as a PatchSet: "
        f"{None if result.issues is None else result.issues.code}"
    )
    assert result.value is not None
    return [to_wire(op) for op in result.value.operations]


@pytest.mark.parametrize(
    ("line_number", "record"),
    _CASES,
    ids=[f"operation-merge:{line_number}" for line_number, _ in _CASES],
)
def test_target_key_and_merge_match_ts_recorded_values(line_number: int, record: dict) -> None:
    """Feature: data-contracts, Property 46: Target key and merge parity — Python ``operation_target_key`` equals each recorded key and ``merge_candidate_operations`` equals the recorded merged list after ``to_wire`` (parity).

    Validates: Requirements 25.8
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    source = record["source"]
    candidate = record["candidate"]

    source_keys = [operation_target_key(op) for op in source]
    assert source_keys == record["sourceKeys"], (
        f"operation-merge line {line_number}: source target keys diverged — "
        f"Python {source_keys!r} vs TS {record['sourceKeys']!r}"
    )

    candidate_keys = [operation_target_key(op) for op in candidate]
    assert candidate_keys == record["candidateKeys"], (
        f"operation-merge line {line_number}: candidate target keys diverged — "
        f"Python {candidate_keys!r} vs TS {record['candidateKeys']!r}"
    )

    merged = _merged_wire(source, candidate)
    assert merged == record["merged"], (
        f"operation-merge line {line_number}: merge result diverged — "
        f"Python {merged!r} vs TS {record['merged']!r}"
    )
