"""Property 58: String_Length bounds count Unicode code points (Python; 20.9, 20.10, 20.12).

The bounded string fields come from the committed ``schema/<Contract>.schema.json`` files and
the seed documents from the committed valid fixtures, both read with ``load_json``. No TS
source is read. For a Well_Formed_String the reference predicate is ``len(s)``, which counts
code points, as ``Array.from(s).length`` does in JavaScript. A string with a surrogate code
point (U+D800 to U+DFFF, always unpaired in a Python ``str`` from ``load_json``) is not
well-formed and is rejected with only ``INVALID_TYPE`` at the field's pointer, at any length
(DC-24).
"""

import copy
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts.validation import field_issue, load_json, parse_contract

PACKAGE_ROOT = Path(__file__).resolve().parents[3]
SCHEMA_DIR = PACKAGE_ROOT / "schema"
VALID_FIXTURES = PACKAGE_ROOT / "fixtures" / "valid"

_SUBSCHEMA_LISTS = ("anyOf", "oneOf", "allOf")


@dataclass(frozen=True)
class BoundedField:
    contract: str
    pointer: str
    min_length: int
    max_length: int | None
    seed: Any


def _kebab(name: str) -> str:
    return re.sub(r"(?<!^)(?=[A-Z])", "-", name).lower()


def _resolve(root: dict[str, Any], node: Any) -> Any:
    ref = node.get("$ref") if isinstance(node, dict) else None
    if ref is None:
        return node
    if not ref.startswith("#/"):
        raise AssertionError(f"unsupported $ref {ref}")
    target: Any = root
    for token in ref[2:].split("/"):
        target = target[token.replace("~1", "/").replace("~0", "~")]
    return _resolve(root, target)


def _escape(token: str) -> str:
    return token.replace("~", "~0").replace("/", "~1")


def _walk(root: dict[str, Any], node: Any, pointer: str, out: list[tuple[str, int, int | None]]):
    """Collects (pointer, min, max) of every unpatterned string node with a length bound."""
    node = _resolve(root, node)
    if not isinstance(node, dict):
        return
    if (
        node.get("type") == "string"
        and "pattern" not in node
        and ("minLength" in node or "maxLength" in node)
    ):
        out.append((pointer, node.get("minLength", 0), node.get("maxLength")))
    for name, child in (node.get("properties") or {}).items():
        _walk(root, child, f"{pointer}/{_escape(name)}", out)
    if isinstance(node.get("items"), dict):
        _walk(root, node["items"], f"{pointer}/0", out)
    for index, child in enumerate(node.get("prefixItems") or []):
        _walk(root, child, f"{pointer}/{index}", out)
    for keyword in _SUBSCHEMA_LISTS:
        for child in node.get(keyword) or []:
            _walk(root, child, pointer, out)


def _get(document: Any, pointer: str) -> Any:
    target = document
    for raw in pointer.split("/")[1:]:
        token = raw.replace("~1", "/").replace("~0", "~")
        if isinstance(target, list):
            if not token.isdigit() or int(token) >= len(target):
                raise KeyError(pointer)
            target = target[int(token)]
        elif isinstance(target, dict) and token in target:
            target = target[token]
        else:
            raise KeyError(pointer)
    return target


def _with_value(document: Any, pointer: str, value: str) -> Any:
    """A copy of ``document`` with ``value`` at ``pointer`` (which must already exist)."""
    result = copy.deepcopy(document)
    tokens = pointer.split("/")[1:]
    parent = _get(result, "/".join(["", *tokens[:-1]])) if len(tokens) > 1 else result
    last = tokens[-1].replace("~1", "/").replace("~0", "~")
    parent[int(last) if isinstance(parent, list) else last] = value
    return result


def _probe_string(min_length: int, max_length: int | None) -> str:
    """A benign ASCII string within ``[min_length, max_length]`` for the seed-selection check.

    It is in bounds for the field being replaced, so the only way the probe-replaced document
    can be rejected is a content refinement over that field (never a length defect). This value
    is used solely to pick the seed; it is never the string the property asserts on.
    """
    length = max(min_length, 1)
    if max_length is not None:
        length = min(length, max_length)
    return "x" * length


def _seed_for(contract: str, pointer: str, min_length: int, max_length: int | None) -> Any:
    """A committed valid fixture of ``contract`` whose acceptance survives replacing ``pointer``.

    Returns the first sorted valid fixture that has a string at ``pointer`` and, critically, is
    still accepted when that one field is swapped for a benign in-bounds string. The second
    condition matters for a field whose acceptance is governed by a content refinement rather
    than by its own length alone: ``EvaluationReport.limitations[0]`` is bounded by
    MAX_TEXT_ITEM_LENGTH, but RF-13 additionally requires at least one ``limitations`` entry to
    start with ``SYNTHETIC_DEMAND_LIMITATION``. A seed whose only entry is that disclosure stops
    satisfying RF-13 the moment ``/limitations/0`` is overwritten, so a generic in-bounds string
    would be rejected at ``/limitations`` — not because of its length. Preferring a seed that
    keeps a disclosure entry elsewhere (the ``two-findings-extra-limitation`` fixture holds it at
    index 1) keeps the "in-bounds strings are accepted" assumption true for the walked field,
    matching how the TypeScript twin (Property 57) seeds EvaluationReport. This never weakens the
    property: the min/max bounds, code-point counting and the lone-surrogate INVALID_TYPE
    rejection are all still asserted against the real adapter.
    """
    fallback: Any = None
    for path in sorted((VALID_FIXTURES / _kebab(contract)).rglob("*.json")):
        document = load_json(path.read_bytes())
        try:
            reachable = isinstance(_get(document, pointer), str)
        except KeyError:
            continue
        if not (reachable and parse_contract(contract, document).ok):
            continue
        if fallback is None:
            fallback = document
        # Prefer a seed that stays valid when the walked field is replaced, so a
        # content refinement (e.g. RF-13) is not a second, hidden defect.
        probe = _probe_string(min_length, max_length)
        if parse_contract(contract, _with_value(document, pointer, probe)).ok:
            return document
    if fallback is not None:
        return fallback
    raise AssertionError(f"no committed valid fixture of {contract} reaches {pointer}")


def _bounded_fields() -> list[BoundedField]:
    fields: list[BoundedField] = []
    for path in sorted(SCHEMA_DIR.glob("*.schema.json")):
        if path.name.startswith("_"):
            continue
        contract = path.name.removesuffix(".schema.json")
        root = load_json(path.read_bytes())
        found: list[tuple[str, int, int | None]] = []
        _walk(root, root, "", found)
        for pointer, min_length, max_length in found:
            seed = _seed_for(contract, pointer, min_length, max_length)
            fields.append(BoundedField(contract, pointer, min_length, max_length, seed))
    return fields


BOUNDED_FIELDS = _bounded_fields()


def test_schema_walk_finds_the_error_envelope_messages() -> None:
    pointers = {(f.contract, f.pointer) for f in BOUNDED_FIELDS}
    assert ("ErrorEnvelope", "/message") in pointers
    assert ("ErrorEnvelope", "/fieldErrors/0/message") in pointers


# Character classes of Property 57: ASCII, other BMP (no surrogates), non-BMP, lone surrogates.
_ASCII = st.characters(min_codepoint=0x20, max_codepoint=0x7E)
_OTHER_BMP = st.characters(min_codepoint=0x80, max_codepoint=0xFFFF, exclude_categories=("Cs",))
_NON_BMP = st.characters(min_codepoint=0x10000, max_codepoint=0x10FFFF)
_LONE_SURROGATE = st.integers(min_value=0xD800, max_value=0xDFFF).map(chr)
_CLASSES = (_ASCII, _OTHER_BMP, _NON_BMP, _LONE_SURROGATE)


@st.composite
def _field_and_string(draw: st.DrawFn) -> tuple[BoundedField, str]:
    field = draw(st.sampled_from(BOUNDED_FIELDS))
    bounds = [b for b in (field.min_length, field.max_length) if b is not None]
    near = sorted({n for b in bounds for n in range(b - 2, b + 3) if n >= 0})
    upper = (field.max_length if field.max_length is not None else field.min_length) + 2
    length = draw(st.one_of(st.sampled_from(near), st.sampled_from(near), st.integers(0, upper)))
    # A short pattern repeated to the target length keeps the Hypothesis buffer small for
    # strings of hundreds of code points; single-class patterns include all-non-BMP strings,
    # whose UTF-16 length is over the bound while their code point count is within it.
    alphabet = draw(st.one_of(st.sampled_from(_CLASSES), st.just(st.one_of(*_CLASSES))))
    pattern = draw(st.lists(alphabet, min_size=1, max_size=8))
    s = "".join(pattern[i % len(pattern)] for i in range(length))
    return field, s


@given(_field_and_string())
def test_string_length_bounds_count_code_points(case: tuple[BoundedField, str]) -> None:
    """Feature: data-contracts, Property 58: String length bounds count Unicode code points (Python).

    Validates: Requirements 20.9, 20.10, 20.12
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    field, s = case
    result = parse_contract(field.contract, _with_value(field.seed, field.pointer, s))
    # Reference predicate of Well_Formed_String, independent of the adapter's helper.
    if any(0xD800 <= ord(ch) <= 0xDFFF for ch in s):
        assert not result.ok
        assert result.issues is not None
        assert result.issues.code == "VALIDATION_ERROR"
        assert result.issues.field_errors == (field_issue(field.pointer, "INVALID_TYPE"),)
        return
    too_short = len(s) < field.min_length
    too_long = field.max_length is not None and len(s) > field.max_length
    if not (too_short or too_long):
        assert result.ok, result.issues
        return
    assert not result.ok
    assert result.issues is not None
    assert result.issues.code == "VALIDATION_ERROR"
    expected = field_issue(field.pointer, "TOO_LONG" if too_long else "TOO_SHORT")
    assert result.issues.field_errors == (expected,)
