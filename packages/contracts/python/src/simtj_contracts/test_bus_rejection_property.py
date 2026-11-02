"""Property 36: ``bus`` is never an accepted vehicle class (Python).

The Python twin of the TypeScript Property 35 test (``src/demand/bus-rejection.property.test.ts``),
for ``parse_contract``. ``bus`` is not a Vehicle_Class; buses come only from scenario transit
lines (Requirement 24, criteria 54 and 55). An ``OdCell`` whose ``vehicleClass`` is ``bus``
fails the ``VehicleClass`` enum, and ``FIELD_CODE_RULES`` maps that failure at a path ending
``/vehicleClass`` with input ``"bus"`` to the domain field code ``OD_BUS_NOT_ALLOWED`` under the
top-level code ``VALIDATION_ERROR`` (design "FIELD_CODE_RULES", Requirement 24.18).

Following the design statement for Property 36, the base document is drawn from the TS-written
parity corpora rather than regenerated: the two corpora that carry an ``odMatrix`` —
``CreateDemandBuildRequest`` and ``DemandRequest`` — each hold 200 valid TS-written documents,
so every base document is one the Contract already accepts (Property 3's invariant). Hypothesis
then draws a non-empty set of cell indices into that document's ``odMatrix``. Setting
``vehicleClass`` to ``bus`` at exactly those cells makes ``parse_contract`` fail with top-level
``VALIDATION_ERROR`` and, for each chosen index ``i``, a field error ``OD_BUS_NOT_ALLOWED`` at
``/odMatrix/{i}/vehicleClass``; the bus cells are the only new defect, so those are the only
field errors. Setting the same cells instead to any real ``VehicleClass`` value keeps the
document accepted, so the rejection is specific to ``bus`` and not to the position.

The two paired invariants from the TS twin are checked directly: for every corpus document the
Contract accepts, no ``vehicleClass`` in its ``odMatrix`` equals ``bus``, and ``VTYPE_DEFAULTS``
carries no ``bus`` key. ``bus`` is also absent from the ``VEHICLE_CLASSES`` enum itself.

Base documents come from the committed corpus on disk; raw lines are decoded through
``load_json`` (never ``json.loads`` — R-11), matching the corpus round-trip reader. No seed or
``@settings`` is pinned: the cell indices are the only stochastic draw, and the corpus is fixed
on disk.

Validates: Requirements 24.54, 24.55
"""

from __future__ import annotations

import gzip
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts._generated.constants import VEHICLE_CLASSES, VTYPE_DEFAULTS
from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.validation import load_json, parse_contract

type Doc = dict[str, Any]

#: The TS-written parity corpora (design "Parity artifacts" table).
_TS_CORPUS_DIR = FIXTURES_DIR / "parity" / "ts"

#: Contracts whose corpus documents carry an ``odMatrix`` of ``OdCell`` entries. These are the
#: base documents Property 36 injects a ``bus`` cell into.
_OD_CONTRACTS = ("CreateDemandBuildRequest", "DemandRequest")


def _corpus_documents(contract: str) -> list[Doc]:
    """Every TS-written document for ``contract``, decoded through ``load_json`` (R-11)."""
    path = _TS_CORPUS_DIR / f"corpus-{contract}.jsonl.gz"
    text = gzip.decompress(path.read_bytes()).decode("utf-8")
    return [load_json(line) for line in text.splitlines() if line]


def _documents_with_cells(contract: str) -> list[Doc]:
    """Corpus documents for ``contract`` whose ``odMatrix`` holds at least one cell."""
    return [doc for doc in _corpus_documents(contract) if doc.get("odMatrix")]


#: Base documents paired with their Contract name, filtered to those with a non-empty odMatrix,
#: so the index draw always has at least one cell to target.
_BASE_DOCUMENTS: list[tuple[str, Doc]] = [
    (contract, doc) for contract in _OD_CONTRACTS for doc in _documents_with_cells(contract)
]


def _set_vehicle_class_at(doc: Doc, indices: frozenset[int], value: str) -> Doc:
    """A deep-ish copy of ``doc`` whose ``odMatrix`` cells at ``indices`` carry ``value``.

    Only the chosen cells change; every other cell and every sibling field is copied verbatim,
    so the ``vehicleClass`` edit is the only mutation.
    """
    cells = doc["odMatrix"]
    new_cells = [
        {**cell, "vehicleClass": value} if index in indices else dict(cell)
        for index, cell in enumerate(cells)
    ]
    return {**doc, "odMatrix": new_cells}


@st.composite
def _base_with_indices(draw: st.DrawFn) -> tuple[str, Doc, frozenset[int]]:
    """A corpus (contract, document) pair and a non-empty set of its ``odMatrix`` cell indices."""
    contract, doc = draw(st.sampled_from(_BASE_DOCUMENTS))
    cell_count = len(doc["odMatrix"])
    indices = draw(
        st.sets(st.integers(min_value=0, max_value=cell_count - 1), min_size=1, max_size=cell_count)
    )
    return contract, doc, frozenset(indices)


#: Any real Vehicle_Class value, used as the accepted counterpart to ``bus``.
_non_bus_vehicle_class = st.sampled_from(VEHICLE_CLASSES)


def test_bus_is_not_a_vehicle_class_enum_member() -> None:
    """Feature: data-contracts, Property 36: ``bus`` is absent from the VehicleClass enum (Python).

    Validates: Requirements 24.54, 24.55
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    assert "bus" not in VEHICLE_CLASSES


def test_vtype_defaults_has_no_bus_key() -> None:
    """Feature: data-contracts, Property 36: VTYPE_DEFAULTS carries no ``bus`` key (Python).

    Validates: Requirements 24.54, 24.55
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    assert "bus" not in VTYPE_DEFAULTS


@given(_base_with_indices(), _non_bus_vehicle_class)
def test_bus_cells_are_rejected_other_classes_accepted(
    base: tuple[str, Doc, frozenset[int]], accepted_class: str
) -> None:
    """Feature: data-contracts, Property 36: ``bus`` is never an accepted vehicle class (Python).

    Validates: Requirements 24.54, 24.55
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    contract, doc, indices = base

    # A `bus` at the chosen cells is rejected: top-level VALIDATION_ERROR, and the only field
    # errors are OD_BUS_NOT_ALLOWED at each chosen cell's vehicleClass pointer.
    bus_doc = _set_vehicle_class_at(doc, indices, "bus")
    bus_result = parse_contract(contract, bus_doc)
    assert bus_result.ok is False
    assert bus_result.issues is not None
    assert bus_result.issues.code == "VALIDATION_ERROR"
    expected = sorted(
        (f"/odMatrix/{index}/vehicleClass", "OD_BUS_NOT_ALLOWED") for index in indices
    )
    actual = sorted((fe.path, fe.code) for fe in bus_result.issues.field_errors)
    assert actual == expected
    for field_error in bus_result.issues.field_errors:
        assert isinstance(field_error.message, str)
        assert field_error.message != ""

    # The same cells accept every real Vehicle_Class, so the rejection is specific to `bus`.
    accepted_doc = _set_vehicle_class_at(doc, indices, accepted_class)
    accepted_result = parse_contract(contract, accepted_doc)
    assert accepted_result.ok is True


@given(contract=st.sampled_from(_OD_CONTRACTS), index=st.integers(min_value=0))
def test_accepted_corpus_documents_have_no_bus_cell(contract: str, index: int) -> None:
    """Feature: data-contracts, Property 36: no accepted ``odMatrix`` cell is ``bus`` (Python).

    Validates: Requirements 24.54, 24.55
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    documents = _corpus_documents(contract)
    doc = documents[index % len(documents)]
    result = parse_contract(contract, doc)
    assert result.ok is True
    for cell in doc.get("odMatrix", []):
        assert cell["vehicleClass"] != "bus"
