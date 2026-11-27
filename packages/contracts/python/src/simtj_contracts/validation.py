"""Validation adapter, Python side (design "Validation adapter").

Mirrors ``src/errors/adapter.ts`` and ``src/validate.ts``: native Pydantic errors become
``ContractIssues`` with one top-level code and RFC 6901 ``fieldErrors`` sorted by path, then
code, so both languages report the same top-level code and the same set of paths (6.6).

Field error messages come from fixed templates per field code and never contain the
rejected input.

This is the one module of ``simtj_contracts`` allowed to call ``json.loads`` (R-11). Every
other module parses JSON through ``load_json``. At load time it imports only
``_generated.constants``, which imports nothing, so any module can import it without a cycle.
"""

import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final

from pydantic import BaseModel, ValidationError

from simtj_contracts._generated.constants import (
    ERROR_CODE_TABLE,
    ERROR_CODES,
    FIELD_CODE_RULES,
    FIELD_ERROR_ENTRY_CODES,
    FIELD_ERROR_MESSAGES,
    GENERIC_FIELD_MESSAGE,
    GENERIC_TOP_LEVEL_MESSAGE,
    MAX_FIELD_ERRORS,
    MAX_JSON_POINTER_LENGTH,
    MAX_MESSAGE_LENGTH,
    TOP_LEVEL_MESSAGES,
)

if TYPE_CHECKING:
    from simtj_contracts._base import ContractModel
    from simtj_contracts.models import ErrorEnvelope

# Pydantic error type of a refinement (RF-nn) issue raised by a public model in
# ``models.py``. Its ``ctx`` carries ``field_code`` and optional ``top_code``; ``loc`` is the
# issue path, which Pydantic prefixes with the enclosing location for nested models.
REFINEMENT_ERROR_TYPE: Final = "contract_refinement"

# Same as TS SEMVER_PATTERN (src/primitives/schema-version.ts); used with fullmatch.
_SEMVER_PATTERN = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")

_FIELD_ERROR_ENTRY_CODE_SET: Final = frozenset(FIELD_ERROR_ENTRY_CODES)
_ERROR_CODE_SET: Final = frozenset(ERROR_CODES)


# ---------------------------------------------------------------------------
# Issue shapes
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class FieldIssue:
    """One ``fieldErrors[]`` entry: an RFC 6901 JSON Pointer, a field code and a message.

    This is the adapter's own value type. ``to_error_envelope`` turns each entry into the
    ``FieldError`` Contract model.
    """

    path: str
    code: str
    message: str


@dataclass(frozen=True, slots=True)
class ContractIssues:
    """Mirror of TS ``ContractIssues``: a top-level code and field issues sorted by path, code."""

    code: str
    field_errors: tuple[FieldIssue, ...]


@dataclass(frozen=True, slots=True)
class ParseResult[T]:
    """Result of ``parse_contract``: ``ok`` with ``value``, or not ``ok`` with ``issues``."""

    ok: bool
    value: T | None = None
    issues: ContractIssues | None = None


class ContractValidationError(ValueError):
    """Raised by helpers that validate their argument; carries ``issues`` (design table).

    The message never includes the rejected value.
    """

    issues: ContractIssues

    def __init__(self, issues: ContractIssues, message: str = "contract validation failed"):
        super().__init__(message)
        self.issues = issues


def field_error_message(code: str) -> str:
    """The fixed ``fieldErrors[].message`` template of a field code."""
    return FIELD_ERROR_MESSAGES.get(code, GENERIC_FIELD_MESSAGE)


def field_issue(path: str, code: str) -> FieldIssue:
    """A ``FieldIssue`` whose message is the fixed template of ``code``."""
    return FieldIssue(path=path, code=code, message=field_error_message(code))


# ---------------------------------------------------------------------------
# load_json: JS number semantics (R-11)
# ---------------------------------------------------------------------------

_MAX_EXACT_INT: Final = 2**53
# Longer integer literals are at least 10^20 > 2^53 and become floats without calling int(),
# which also keeps Python's int-from-string digit limit out of reach.
_MAX_INT_LITERAL_DIGITS: Final = 20


def _parse_int(literal: str) -> int | float:
    if len(literal.lstrip("-")) > _MAX_INT_LITERAL_DIGITS:
        return float(literal)
    value = int(literal)
    return value if -_MAX_EXACT_INT < value < _MAX_EXACT_INT else float(literal)


def _parse_float(literal: str) -> int | float:
    value = float(literal)
    if value.is_integer() and -_MAX_EXACT_INT < value < _MAX_EXACT_INT:
        return int(value)
    return value


def _reject_constant(_literal: str) -> Any:
    # NaN, Infinity and -Infinity are not JSON; JSON.parse rejects them.
    raise ValueError("non-standard JSON constant")


def load_json(raw: bytes | bytearray | str) -> Any:
    """Parses JSON as ``JSON.parse`` would see the numbers (design "JS number semantics").

    An integral number literal below 2^53 in magnitude, written with or without a fraction
    or exponent (``35``, ``35.0``, ``3.5e1``), becomes an ``int``. Every other number becomes
    a ``float``. ``NaN`` and ``Infinity`` are rejected. Bytes must be UTF-8.

    Raises ``ContractValidationError`` (``VALIDATION_ERROR``, ``INVALID_FORMAT`` at ``""``)
    for anything that is not JSON. The input is never included in the error.
    """
    try:
        text = raw.decode("utf-8") if isinstance(raw, bytes | bytearray) else raw
        if not isinstance(text, str):
            raise TypeError("expected str or bytes")
        return json.loads(
            text,
            parse_int=_parse_int,
            parse_float=_parse_float,
            parse_constant=_reject_constant,
        )
    except (ValueError, TypeError, RecursionError):
        pass
    raise ContractValidationError(
        ContractIssues(code="VALIDATION_ERROR", field_errors=(field_issue("", "INVALID_FORMAT"),)),
        "invalid JSON",
    )


# ---------------------------------------------------------------------------
# to_wire
# ---------------------------------------------------------------------------


def to_wire(model: BaseModel) -> dict[str, Any]:
    """Wire form of a model: Wire_Names only, optional fields absent on input omitted (1.6)."""
    return model.model_dump(by_alias=True, exclude_unset=True, mode="json")


# ---------------------------------------------------------------------------
# JSON Pointer (RFC 6901)
# ---------------------------------------------------------------------------


def escape_reference_token(segment: str | int) -> str:
    """Escapes one reference token: ``~`` becomes ``~0``, then ``/`` becomes ``~1``."""
    return str(segment).replace("~", "~0").replace("/", "~1")


def to_json_pointer(path: Sequence[str | int]) -> str:
    """The JSON Pointer of a path; the empty path is the empty pointer."""
    return "".join(f"/{escape_reference_token(segment)}" for segment in path)


# ---------------------------------------------------------------------------
# Native error mapping
# ---------------------------------------------------------------------------

# Pydantic error type -> schema issue code. Types not listed fall back to
# INVARIANT_VIOLATED. ``test_adapter_mapping.py`` checks every type of the pinned
# ``pydantic_core.core_schema.ErrorType`` is either listed here or on its allowlist of
# intentional INVARIANT_VIOLATED types. Types of field kinds no Contract declares (dates,
# UUID objects, URLs, decimals, bytes) are mapped the way Zod reports the same failure, so
# a future field kind cannot fall to INVARIANT_VIOLATED by accident.
_ERROR_TYPE_CODES: Final[Mapping[str, str]] = {
    "missing": "REQUIRED",
    "extra_forbidden": "UNDECLARED_PROPERTY",
    "literal_error": "INVALID_ENUM",
    "enum": "INVALID_ENUM",
    "union_tag_invalid": "INVALID_ENUM",
    "union_tag_not_found": "INVALID_ENUM",
    "string_pattern_mismatch": "INVALID_FORMAT",
    "json_invalid": "INVALID_FORMAT",
    "string_too_long": "TOO_LONG",
    "string_too_short": "TOO_SHORT",
    # Zod reports binary size limits (`z.file`, origin "file") as too_big/too_small.
    "bytes_too_long": "TOO_LONG",
    "bytes_too_short": "TOO_SHORT",
    "url_too_long": "TOO_LONG",
    "too_long": "TOO_MANY_ITEMS",
    "too_short": "TOO_FEW_ITEMS",
    "greater_than": "OUT_OF_RANGE",
    "greater_than_equal": "OUT_OF_RANGE",
    "less_than": "OUT_OF_RANGE",
    "less_than_equal": "OUT_OF_RANGE",
    "multiple_of": "OUT_OF_RANGE",
    # Zod `z.int()` reports an integer beyond the safe range as too_big/too_small.
    "int_parsing_size": "OUT_OF_RANGE",
    # Zod `z.date().min()/.max()` reports too_small/too_big with origin "date".
    **{
        error_type: "OUT_OF_RANGE"
        for error_type in (
            "date_past",
            "date_future",
            "datetime_past",
            "datetime_future",
            "decimal_max_digits",
            "decimal_max_places",
            "decimal_whole_digits",
        )
    },
    # Zod string formats (`z.iso.*`, `z.uuid`, `z.url`) report invalid_format.
    **{
        error_type: "INVALID_FORMAT"
        for error_type in (
            "string_not_ascii",
            "bytes_invalid_encoding",
            "date_parsing",
            "date_from_datetime_parsing",
            "date_from_datetime_inexact",
            "time_parsing",
            "datetime_parsing",
            "datetime_object_invalid",
            "datetime_from_date_parsing",
            "timezone_naive",
            "timezone_aware",
            "timezone_offset",
            "time_delta_parsing",
            "url_parsing",
            "url_syntax_violation",
            "url_scheme",
            "uuid_parsing",
            "uuid_version",
            "decimal_parsing",
            "fraction_parsing",
            "complex_str_parsing",
        )
    },
    # Zod reports a non-finite number as invalid_type.
    "finite_number": "INVALID_TYPE",
    **{
        error_type: "INVALID_TYPE"
        for error_type in (
            "string_type",
            "string_unicode",
            "int_type",
            "int_from_float",
            "int_parsing",
            "float_type",
            "float_parsing",
            "bool_type",
            "bool_parsing",
            "list_type",
            "tuple_type",
            "set_type",
            "frozen_set_type",
            "dict_type",
            "mapping_type",
            "iterable_type",
            "model_type",
            "model_attributes_type",
            "dataclass_type",
            "none_required",
            "is_instance_of",
            "json_type",
            # A mapping key that is not a string; JSON object keys always are.
            "invalid_key",
            "bytes_type",
            "callable_type",
            "complex_type",
            "counter_type",
            "dataclass_exact_type",
            "date_type",
            "datetime_type",
            "decimal_type",
            "deque_type",
            "fraction_type",
            "frozen_dict_type",
            "is_subclass_of",
            "named_tuple_type",
            "ordered_dict_type",
            "time_delta_type",
            "time_type",
            "url_type",
            "uuid_type",
        )
    },
}

_UNION_TAG_TYPES: Final = frozenset({"union_tag_invalid", "union_tag_not_found"})
_ABSENT: Final = object()

# Bare scalar "wrong type" errors a non-matching union branch raises. In a smart
# union over, say, ``str | int``, an input string makes the ``int`` branch raise
# ``int_type`` at the same location as the string branch's own (more specific)
# error. Zod's union reports only the matched branch's error, so these bare
# type-mismatch errors are dropped when another issue is present at the same path
# (see ``to_contract_issues``). A lone type mismatch (no union, no sibling) is a
# genuine INVALID_TYPE and is kept. ``string_unicode`` is deliberately excluded:
# a non-well-formed string is a single INVALID_TYPE by DC-24 even when a length
# issue would otherwise coexist, so it must never be collapsed away.
_BRANCH_TYPE_MISMATCH_TYPES: Final = frozenset(
    {
        "string_type",
        "int_type",
        "int_parsing",
        "int_from_float",
        "float_type",
        "float_parsing",
        "bool_type",
        "bool_parsing",
        "none_required",
        "list_type",
        "dict_type",
        "model_type",
    }
)


@dataclass(frozen=True, slots=True)
class _MappedIssue:
    path: tuple[str | int, ...]
    code: str
    input: Any
    top_code: str | None = None
    unsupported_version: bool = False
    suppressed: bool = False
    # A bare union-branch type mismatch (``int_type`` from the ``int`` branch of a
    # ``str | int`` union). Dropped when a sibling issue exists at the same path.
    branch_type_mismatch: bool = False


def _normalize_loc(loc: Sequence[str | int], data: Any, error_type: str) -> tuple[str | int, ...]:
    """Removes union member tags from a Pydantic ``loc`` by walking the validated input.

    Pydantic inserts a segment for the union member it tried: the discriminator value
    (``('operations', 0, 'SET_SIGNAL_PHASE', 'durationSeconds')``), a type label (``'str'``)
    or a model name. Such a segment is not a key of the input at that point, so it is
    dropped. The last segment of a ``missing`` error is the missing key and is kept.
    """
    out: list[str | int] = []
    node: Any = data
    last = len(loc) - 1
    for index, segment in enumerate(loc):
        if node is _ABSENT:
            out.append(segment)
        elif isinstance(segment, int):
            out.append(segment)
            in_range = isinstance(node, list | tuple) and 0 <= segment < len(node)
            node = node[segment] if in_range else _ABSENT
        elif (
            isinstance(node, Mapping)
            and segment in node
            and index < last
            and node.get("type") == segment
            and not isinstance(node[segment], Mapping | list | tuple)
        ):
            # A union member tag that is also a key of the member (the `metric` citation
            # has `type: "metric"` and a scalar `metric` field, DC-51). A scalar has no
            # sub-path, so a following segment proves this one is the tag: drop it.
            continue
        elif isinstance(node, Mapping) and segment in node:
            out.append(segment)
            node = node[segment]
        elif index == last and error_type == "missing" and isinstance(node, Mapping):
            out.append(segment)
        # Otherwise: a union member tag, which is not part of the document path.
    return tuple(out)


def _node_at(data: Any, path: Sequence[str | int]) -> Any:
    """The input value at a normalized path, or ``_ABSENT``."""
    node = data
    for segment in path:
        if isinstance(segment, int) and isinstance(node, list | tuple):
            if not 0 <= segment < len(node):
                return _ABSENT
            node = node[segment]
        elif isinstance(segment, str) and isinstance(node, Mapping) and segment in node:
            node = node[segment]
        else:
            return _ABSENT
    return node


def _is_short_tuple_item(path: tuple[str | int, ...], data: Any) -> bool:
    """True for a ``missing`` error at an integer index whose parent is a JSON array.

    Only a ``tuple`` field reports ``missing`` at an index: a ``list`` reports ``too_short``
    at its own path, and an object's missing key is a string.
    """
    if not path or not isinstance(path[-1], int):
        return False
    return isinstance(_node_at(data, path[:-1]), list | tuple)


def _is_spurious_tuple_too_short(ctx: Mapping[str, Any] | None, value: Any) -> bool:
    """True for a ``too_short`` raised only because a present tuple element is invalid.

    pydantic-core's ``too_short`` carries ``ctx['min_length']`` and validates ``input`` (the
    sequence it checked) as ``value``. When the sequence already holds at least
    ``min_length`` items, it is long enough: the shortfall is pydantic-core not counting an
    element that failed its own constraint, so the ``too_short`` duplicates that element's
    issue and is dropped (6.6). A genuinely short sequence has fewer than ``min_length``
    items and is not matched here, so its ``TOO_FEW_ITEMS`` survives.
    """
    if not isinstance(ctx, Mapping):
        return False
    min_length = ctx.get("min_length")
    return (
        isinstance(min_length, int) and isinstance(value, list | tuple) and len(value) >= min_length
    )


def is_well_formed(text: str) -> bool:
    """True when ``text`` is a Well_Formed_String (20.12).

    A Python ``str`` from ``load_json`` holds a surrogate code point (U+D800 to U+DFFF) only
    for an unpaired ``\\uXXXX`` escape, because ``json.loads`` joins an escaped pair into one
    code point.
    """
    return not any(0xD800 <= ord(ch) <= 0xDFFF for ch in text)


def to_well_formed(text: str) -> str:
    """``text`` with each surrogate code point replaced by U+FFFD (``String.toWellFormed``)."""
    if is_well_formed(text):
        return text
    return "".join("\ufffd" if 0xD800 <= ord(ch) <= 0xDFFF else ch for ch in text)


def _discriminator_of(ctx: Mapping[str, Any] | None) -> str:
    # Pydantic renders the discriminator as a quoted repr, for example "'type'".
    raw = (ctx or {}).get("discriminator")
    if isinstance(raw, str) and len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "'\"":
        return raw[1:-1]
    return "type"


def _map_errors(error: Mapping[str, Any], data: Any) -> list[_MappedIssue]:
    """Maps one Pydantic error to its issues; usually one, see ``_map_error``.

    pydantic-core reports an object key holding an unpaired surrogate as one
    ``string_unicode`` at the object's own ``loc``, and no other error for that object.
    Zod reports ``UNDECLARED_PROPERTY`` at ``<object>/<key>``. Every Contract property
    name is ASCII camelCase, so a key that is not a Well_Formed_String (20.12) is never
    declared; one ``UNDECLARED_PROPERTY`` is emitted per such key instead.
    """
    if error["type"] == "string_unicode":
        path = _normalize_loc(error["loc"], data, "string_unicode")
        node = _node_at(data, path)
        if isinstance(node, Mapping):
            issues = [
                _MappedIssue(path=(*path, key), code="UNDECLARED_PROPERTY", input=None)
                for key in node
                if isinstance(key, str) and not is_well_formed(key)
            ]
            if issues:
                return issues
    return [_map_error(error, data)]


def _strip_leading_union_tag(loc: tuple[str | int, ...], data: Any) -> tuple[str | int, ...]:
    """Drops leading ``loc`` segments absent from the input, keeping the final segment.

    For a ``RootModel`` over a discriminated union, Pydantic prefixes a member's refinement
    ``loc`` with the discriminator tag value, which is not a key of the input document. This
    removes such leading tags (and only leading tags) so the refinement path matches the TS
    discriminated union, which reports the member path without a prefix. A trailing segment
    that is absent from the input — a coupling reporting at a missing field — is preserved,
    and a single-segment ``loc`` is never stripped.
    """
    if len(loc) <= 1:
        return loc
    index = 0
    while index < len(loc) - 1:
        segment = loc[index]
        # A phantom discriminator tag is a leading segment that is not a key or index of
        # the root input; descend no further, since the tag does not correspond to a step
        # into the document.
        present = (
            isinstance(segment, int) and isinstance(data, list | tuple) and 0 <= segment < len(data)
        ) or (isinstance(data, Mapping) and segment in data)
        if present:
            break
        index += 1
    return loc[index:]


def _map_error(error: Mapping[str, Any], data: Any) -> _MappedIssue:
    error_type: str = error["type"]
    ctx: Mapping[str, Any] | None = error.get("ctx")
    value = error.get("input")
    path = _normalize_loc(error["loc"], data, error_type)

    if error_type == REFINEMENT_ERROR_TYPE:
        # A refinement issue carries the exact contract path chosen by the RF-nn function
        # (``models.py``), not a native Pydantic ``loc``. It may name a field absent from the
        # input (a coupling such as RF-22 reports at ``/demandRevisionId`` or ``/failure``
        # precisely when that field is missing), so a trailing absent segment is kept. The one
        # exception is a Contract that is a ``RootModel`` over a discriminated union
        # (``RunEvent``): Pydantic prefixes the member's refinement ``loc`` with the
        # discriminator tag value (``('run.stage', 'toStatus')``). That leading tag is not a
        # key of the input, so ``_strip_leading_union_tag`` drops only leading segments absent
        # from the input while preserving the final segment, matching the TS discriminated
        # union, which reports the member path without a prefix.
        field_code = (ctx or {}).get("field_code")
        top_code = (ctx or {}).get("top_code")
        return _MappedIssue(
            path=_strip_leading_union_tag(tuple(error["loc"]), data),
            code=field_code if field_code in _FIELD_ERROR_ENTRY_CODE_SET else "INVARIANT_VIOLATED",
            input=None,
            top_code=top_code if top_code in _ERROR_CODE_SET else None,
        )
    if error_type in _UNION_TAG_TYPES:
        # Unknown or missing discriminator: report at `<element>/type` (4.7).
        discriminator = _discriminator_of(ctx)
        if not path or path[-1] != discriminator:
            path = (*path, discriminator)
        # The rule input is the tag value read from the element; Pydantic's ``ctx["tag"]``
        # has already replaced an unpaired surrogate, so it cannot be used.
        tag = value.get(discriminator) if isinstance(value, Mapping) else value
        return _MappedIssue(path=path, code="INVALID_ENUM", input=tag)
    if error_type == "missing" and _is_short_tuple_item(path, data):
        # DC-22 addendum: one `missing` per absent tuple index becomes `TOO_FEW_ITEMS` at
        # the tuple's path, as Zod reports one `too_small` there. Duplicates are dropped
        # by the (path, code) deduplication in `to_contract_issues`.
        return _MappedIssue(path=path[:-1], code="TOO_FEW_ITEMS", input=None)
    if error_type == "too_short" and _is_spurious_tuple_too_short(ctx, value):
        # A constrained ``tuple`` (``prefixItems`` with ``min_length``) whose element fails
        # its own numeric bound makes pydantic-core raise `too_short` at the tuple path
        # *in addition* to the element's error (e.g. `less_than_equal` at the element
        # index), because the failing element is not counted. Zod reports only the
        # element-index issue (6.6 parity). The array is already long enough, so this
        # `too_short` is spurious and is dropped; the element's own issue is kept. A
        # genuinely short tuple keeps its `TOO_FEW_ITEMS` through the `missing` collapse
        # above, and a genuinely short list reports `too_short` normally (DC-22).
        return _MappedIssue(path=path, code="TOO_FEW_ITEMS", input=None, suppressed=True)
    code = _ERROR_TYPE_CODES.get(error_type, "INVARIANT_VIOLATED")
    unsupported = (
        error_type == "string_pattern_mismatch"
        and path == ("schemaVersion",)
        and isinstance(value, str)
        and _SEMVER_PATTERN.fullmatch(value) is not None
    )
    return _MappedIssue(
        path=path,
        code=code,
        input=value,
        unsupported_version=unsupported,
        branch_type_mismatch=error_type in _BRANCH_TYPE_MISMATCH_TYPES,
    )


def _rule_matches(
    rule: Mapping[str, Any], issue: _MappedIssue, pointer: str, contract: str | None
) -> bool:
    if rule["schemaIssueCode"] != issue.code:
        return False
    if "contract" in rule and rule["contract"] != contract:
        return False
    if "pointer" in rule and rule["pointer"] != pointer:
        return False
    if "pointerSuffix" in rule and not pointer.endswith(rule["pointerSuffix"]):
        return False
    if "input" in rule and not (isinstance(issue.input, str) and issue.input == rule["input"]):
        return False
    if "inputWellFormed" in rule and not (
        isinstance(issue.input, str) and is_well_formed(issue.input) == rule["inputWellFormed"]
    ):
        return False
    return True


def _apply_field_code_rules(issue: _MappedIssue, pointer: str, contract: str | None) -> str:
    for rule in FIELD_CODE_RULES:
        if _rule_matches(rule, issue, pointer, contract):
            return rule["fieldCode"]
    return issue.code


def _utf16_key(text: str) -> bytes:
    """Sort key that orders strings by UTF-16 code units, as JavaScript `<` does."""
    return text.encode("utf-16-be", "surrogatepass")


def to_contract_issues(
    error: ValidationError, data: Any, *, contract: str | None = None
) -> ContractIssues:
    """Normalizes a Pydantic ``ValidationError`` to ``ContractIssues`` (design table).

    ``data`` is the input that was validated; the adapter walks it to remove union member
    tags from ``loc``. ``contract`` is the registered name, for rules scoped to one contract
    (``TOO_MANY_ZONES``).

    Top-level code: ``UNSUPPORTED_SCHEMA_VERSION`` (alone, at ``/schemaVersion``) when a
    well-formed ``schemaVersion`` fails the reader pattern; otherwise the first refinement
    ``top_code`` in sorted order; otherwise ``VALIDATION_ERROR``.
    """
    mapped = [m for e in error.errors(include_url=False) for m in _map_errors(e, data)]

    if any(m.unsupported_version for m in mapped):
        # Unknown fields are expected from an unknown version, so every other field error
        # is suppressed (18.4).
        return ContractIssues(
            code="UNSUPPORTED_SCHEMA_VERSION",
            field_errors=(field_issue("/schemaVersion", "UNSUPPORTED_SCHEMA_VERSION"),),
        )

    mapped = [m for m in mapped if not m.suppressed]

    # Drop a bare union-branch type mismatch (``int_type`` from the ``int`` branch of a
    # ``str | int`` union) at any path that also carries another issue, so the result
    # matches Zod, which reports only the matched branch's error. A branch type mismatch
    # with no sibling at its path is a genuine INVALID_TYPE and is kept.
    paths_with_other = {to_json_pointer(m.path) for m in mapped if not m.branch_type_mismatch}
    mapped = [
        m
        for m in mapped
        if not (m.branch_type_mismatch and to_json_pointer(m.path) in paths_with_other)
    ]

    entries: list[tuple[str, str, str | None]] = []
    for issue in mapped:
        pointer = to_json_pointer(issue.path)
        entries.append((pointer, _apply_field_code_rules(issue, pointer, contract), issue.top_code))
    entries.sort(key=lambda e: (_utf16_key(e[0]), _utf16_key(e[1])))

    seen: set[tuple[str, str]] = set()
    field_errors: list[FieldIssue] = []
    top_code: str | None = None
    for pointer, code, entry_top_code in entries:
        if top_code is None:
            top_code = entry_top_code
        if (pointer, code) in seen:
            continue
        seen.add((pointer, code))
        field_errors.append(field_issue(pointer, code))
    return ContractIssues(code=top_code or "VALIDATION_ERROR", field_errors=tuple(field_errors))


# ---------------------------------------------------------------------------
# parse_contract
# ---------------------------------------------------------------------------


def parse_model[M: BaseModel](
    model: type[M], data: Any, *, contract: str | None = None
) -> ParseResult[M]:
    """Validates ``data`` against ``model``; never raises for bad input.

    ``parse_contract`` calls this with the registered public model. It is public so a
    caller holding a model class gets the same normalized result.
    """
    try:
        return ParseResult(ok=True, value=model.model_validate(data))
    except ValidationError as error:
        return ParseResult(ok=False, issues=to_contract_issues(error, data, contract=contract))


def parse_contract(name: str, data: Any) -> "ParseResult[ContractModel]":
    """Validates ``data`` (already parsed with ``load_json``) against the Contract ``name``.

    Raises ``TypeError("unknown contract")`` for a name that is not registered, as TS
    ``parseContract`` does.
    """
    # Imported here: models.py imports this module.
    from simtj_contracts.models import CONTRACT_MODELS

    model = CONTRACT_MODELS.get(name)
    if model is None:
        raise TypeError("unknown contract")
    return parse_model(model, data, contract=name)


# ---------------------------------------------------------------------------
# ErrorEnvelope
# ---------------------------------------------------------------------------


def _utf16_length(text: str) -> int:
    return sum(2 if ord(ch) > 0xFFFF else 1 for ch in text)


def _truncate(text: str, max_units: int) -> str:
    """Cuts to at most ``max_units`` UTF-16 units without splitting a character (TS parity)."""
    units = 0
    for index, ch in enumerate(text):
        units += 2 if ord(ch) > 0xFFFF else 1
        if units > max_units:
            return text[:index]
    return text


def _clamp_pointer(pointer: str) -> str:
    """Longest prefix of whole reference tokens that fits ``MAX_JSON_POINTER_LENGTH``."""
    if _utf16_length(pointer) <= MAX_JSON_POINTER_LENGTH:
        return pointer
    result = ""
    for token in pointer.split("/")[1:]:
        candidate = f"{result}/{token}"
        if _utf16_length(candidate) > MAX_JSON_POINTER_LENGTH:
            break
        result = candidate
    return result


def to_error_envelope(
    issues: ContractIssues, correlation_id: str, message: str | None = None
) -> "ErrorEnvelope":
    """The ``ErrorEnvelope`` model for ``issues``; mirrors TS ``toErrorEnvelope``.

    ``retryable`` comes from the error code table, so a handler cannot set it wrongly (6.3).
    Field errors are capped at ``MAX_FIELD_ERRORS``, the message and pointers are kept
    within their bounds, and each unpaired surrogate in them is replaced with U+FFFD
    (DC-24), so the envelope always satisfies the Contract. The result is
    validated by the public model, so a malformed ``correlation_id`` raises
    ``ValidationError``. ``to_wire`` gives the wire form.
    """
    # Imported here: models.py imports this module.
    from simtj_contracts.models import ErrorEnvelope

    # An unpaired surrogate (from an undeclared key or a caller's message) becomes U+FFFD
    # before truncation, so the envelope passes its own Contract (DC-24).
    field_errors = [
        {"path": _clamp_pointer(to_well_formed(fe.path)), "code": fe.code, "message": fe.message}
        for fe in issues.field_errors[:MAX_FIELD_ERRORS]
    ]
    if message is None:
        message = TOP_LEVEL_MESSAGES.get(issues.code, GENERIC_TOP_LEVEL_MESSAGE)
    envelope: dict[str, Any] = {
        "code": issues.code,
        "message": _truncate(to_well_formed(message), MAX_MESSAGE_LENGTH),
        "correlationId": correlation_id,
        "retryable": ERROR_CODE_TABLE[issues.code]["retryable"],
    }
    if field_errors:
        envelope["fieldErrors"] = field_errors
    return ErrorEnvelope.model_validate(envelope)


__all__: Sequence[str] = (
    "REFINEMENT_ERROR_TYPE",
    "ContractIssues",
    "ContractValidationError",
    "FieldIssue",
    "ParseResult",
    "escape_reference_token",
    "field_error_message",
    "field_issue",
    "is_well_formed",
    "load_json",
    "parse_contract",
    "parse_model",
    "to_contract_issues",
    "to_error_envelope",
    "to_json_pointer",
    "to_well_formed",
    "to_wire",
)
