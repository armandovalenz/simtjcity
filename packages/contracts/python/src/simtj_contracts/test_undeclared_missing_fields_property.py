"""Property 2: undeclared and missing fields are rejected at their path (Python).

The Python twin of TS Property 1 (``src/undeclared-missing-fields.property.test.ts``). For a
document drawn from the committed TS-written corpora and any object node in it, two mutations
are rejected by ``parse_contract``, each at the mutated property's RFC 6901 JSON Pointer:

- Injecting a property that is not declared at the node fails with exactly one
  ``UNDECLARED_PROPERTY`` field error at the injected property's pointer (1.3, 6.5). Every
  Contract is a strict object, so an unknown key is always rejected at its own path.
- Deleting a property of the node, when that makes the parse fail, reports a field error at
  the deleted property's pointer (1.4). Deleting an optional property keeps the document valid
  and asserts nothing, so the assertion fires only when the deletion actually breaks the
  document — that is, only for a required property.

Mirroring the TS twin:

- The base document comes from ``fixtures/parity/ts/corpus-<Contract>.jsonl.gz`` with
  ``sampled_from``; the node and the key are drawn by Hypothesis. Only documents the Contract
  currently accepts are used as a base, because base selection is refinement-neutral: a draw
  the Contract already rejects would carry an unrelated defect that could mask or spoof the
  mutation under test. Every corpus Contract is still walked. (The TS twin discards such bases
  with ``.filter((d) => parseContract(name, d).ok)`` for the same reason.)
- The injected key is a Well_Formed_String carrying a leading ``$`` — a character no Contract
  property name uses, so it is always genuinely undeclared — mixed with ``/`` and ``~`` so the
  expected pointer exercises the ``~1``/``~0`` escaping of RFC 6901. The key strategy draws
  Well_Formed_Strings only; a lone surrogate in a key is covered by the single-defect
  ``undeclared-key-lone-surrogate`` fixture, for the reason given under Property 1.

Known cross-language parity nuance (documented in the task and the adapter): a *missing*
required nullable-enum key can report a different per-field code across languages — Zod
``INVALID_ENUM`` vs Pydantic ``REQUIRED`` — while both still reject at the same path with
top-level ``VALIDATION_ERROR``. The deletion assertion therefore checks the path and the
top-level code, not a per-field code that is known to legitimately differ. The injection
assertion is unaffected: an extra forbidden key maps to ``UNDECLARED_PROPERTY`` in both
languages.

Validates: Requirements 1.3, 1.4, 6.5
"""

import copy
import gzip
from dataclasses import dataclass
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.validation import field_issue, load_json, parse_contract

TS_CORPUS_DIR = FIXTURES_DIR / "parity" / "ts"


@dataclass(frozen=True)
class CorpusDoc:
    """One valid document from a TS corpus, tagged with the Contract it belongs to."""

    contract: str
    document: Any


def _escape(token: str) -> str:
    """Escapes one reference token: ``~`` -> ``~0``, then ``/`` -> ``~1`` (matches the adapter)."""
    return token.replace("~", "~0").replace("/", "~1")


def _load_corpus() -> list[CorpusDoc]:
    """Every TS corpus document the Contract still accepts, read with ``load_json``.

    The file name ``corpus-<Contract>.jsonl.gz`` names the Contract. A document the current
    Contract rejects (a generator artifact, e.g. a floating-point value a content refinement
    pushes out of tolerance) is left out of the base set so the single mutation stays the only
    defect under test; the Contract itself is still represented by its other corpus documents.
    """
    docs: list[CorpusDoc] = []
    for path in sorted(TS_CORPUS_DIR.glob("corpus-*.jsonl.gz")):
        contract = path.name.removeprefix("corpus-").removesuffix(".jsonl.gz")
        raw = gzip.decompress(path.read_bytes())
        for line in raw.decode("utf-8").splitlines():
            if not line:
                continue
            document = load_json(line.encode("utf-8"))
            if parse_contract(contract, document).ok:
                docs.append(CorpusDoc(contract, document))
    return docs


CORPUS: list[CorpusDoc] = _load_corpus()


def test_corpus_is_present_and_every_contract_is_walked() -> None:
    """Guards the sample: the corpora exist and contribute an accepted base per Contract."""
    assert CORPUS, "no TS corpus documents were loaded"
    expected = {
        path.name.removeprefix("corpus-").removesuffix(".jsonl.gz")
        for path in TS_CORPUS_DIR.glob("corpus-*.jsonl.gz")
    }
    assert expected, "no TS corpus files found"
    walked = {d.contract for d in CORPUS}
    assert walked == expected, sorted(expected - walked)


def _collect_object_nodes(value: Any, pointer: str, out: list[tuple[Any, str]]) -> None:
    """Collects every plain-object (dict) node in ``value`` with its JSON Pointer."""
    if isinstance(value, dict):
        out.append((value, pointer))
        for key, child in value.items():
            _collect_object_nodes(child, f"{pointer}/{_escape(key)}", out)
    elif isinstance(value, list):
        for index, child in enumerate(value):
            _collect_object_nodes(child, f"{pointer}/{index}", out)


def _node_at(root: Any, pointer: str) -> Any:
    """The container at ``pointer`` within ``root`` (``''`` is the root)."""
    cursor = root
    if pointer == "":
        return cursor
    for raw in pointer.split("/")[1:]:
        token = raw.replace("~1", "/").replace("~0", "~")
        cursor = cursor[int(token)] if isinstance(cursor, list) else cursor[token]
    return cursor


# An undeclared property name: a leading ``$`` (used by no Contract key) plus characters that
# exercise pointer escaping. Drawn as a Well_Formed_String only (design: Property 2 key rule).
_UNDECLARED_KEY = st.lists(
    st.sampled_from(["a", "b", "0", "/", "~", "-"]), min_size=0, max_size=6
).map(lambda chars: "$" + "".join(chars))


@st.composite
def _injection_case(draw: st.DrawFn) -> tuple[str, Any, str]:
    """A base document, the pointer of an injected undeclared key, and that key."""
    base = draw(st.sampled_from(CORPUS))
    nodes: list[tuple[Any, str]] = []
    _collect_object_nodes(base.document, "", nodes)
    _, node_pointer = draw(st.sampled_from(nodes))
    existing = set(_node_at(base.document, node_pointer).keys())
    key = draw(_UNDECLARED_KEY.filter(lambda k: k not in existing))
    return base.contract, base.document, f"{node_pointer}/{_escape(key)}"


def _has_a_key(base: Any) -> bool:
    nodes: list[tuple[Any, str]] = []
    _collect_object_nodes(base.document, "", nodes)
    return any(node for node, _ in nodes)


CORPUS_WITH_A_KEY = [base for base in CORPUS if _has_a_key(base)]


@st.composite
def _deletion_case(draw: st.DrawFn) -> tuple[str, Any, str]:
    """A base document and the pointer of one existing key removed from one of its nodes."""
    # A corpus document whose objects are all empty (a `PageQuery` of `{}`) has no key to
    # delete, so it is not a base for this case; skipping it keeps the draw total.
    base = draw(st.sampled_from(CORPUS_WITH_A_KEY))
    nodes: list[tuple[Any, str]] = []
    _collect_object_nodes(base.document, "", nodes)
    non_empty = [(node, ptr) for node, ptr in nodes if node]
    _, node_pointer = draw(st.sampled_from(non_empty))
    key = draw(st.sampled_from(sorted(_node_at(base.document, node_pointer).keys())))
    return base.contract, base.document, f"{node_pointer}/{_escape(key)}"


@given(_injection_case())
def test_injected_undeclared_property_is_rejected_at_its_pointer(
    case: tuple[str, Any, str],
) -> None:
    """Feature: data-contracts, Property 2: Undeclared and missing fields are rejected at their path (Python).

    Validates: Requirements 1.3, 1.4, 6.5
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    contract, document, pointer = case
    # The corpus base is accepted (refinement-neutral selection); the injection is the only
    # mutation, so the only new defect is the undeclared key at its own pointer.
    assert parse_contract(contract, document).ok
    node_pointer, _, escaped_key = pointer.rpartition("/")
    key = escaped_key.replace("~1", "/").replace("~0", "~")
    mutated = copy.deepcopy(document)
    _node_at(mutated, node_pointer)[key] = "undeclared-value"

    result = parse_contract(contract, mutated)
    assert not result.ok
    assert result.issues is not None
    assert result.issues.code == "VALIDATION_ERROR"
    at_pointer = [fe for fe in result.issues.field_errors if fe.path == pointer]
    assert at_pointer == [field_issue(pointer, "UNDECLARED_PROPERTY")]


@given(_deletion_case())
def test_deleting_a_required_property_is_rejected_at_its_pointer(
    case: tuple[str, Any, str],
) -> None:
    """Feature: data-contracts, Property 2: Undeclared and missing fields are rejected at their path (Python).

    Validates: Requirements 1.3, 1.4, 6.5
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    contract, document, pointer = case
    node_pointer, _, escaped_key = pointer.rpartition("/")
    key = escaped_key.replace("~1", "/").replace("~0", "~")
    mutated = copy.deepcopy(document)
    del _node_at(mutated, node_pointer)[key]

    result = parse_contract(contract, mutated)
    # Deleting an optional property keeps the document valid; the property only claims a
    # failure for a required field, and that failure must name the deleted field's pointer.
    if result.ok:
        return
    assert result.issues is not None
    assert result.issues.code == "VALIDATION_ERROR"
    # Path only, not the per-field code: a missing required nullable-enum key can report
    # REQUIRED (Pydantic) where Zod reports INVALID_ENUM, while both reject at this same path.
    assert pointer in {fe.path for fe in result.issues.field_errors}
