"""Path of the committed Fixture_Suite and the bound fixture recipe registry.

``FIXTURES_DIR`` resolves inside the monorepo, where this member is an editable install
(design "Exported fixture paths"). For tests only: wheels built for Lambda or containers do
not ship fixtures, and nothing at runtime reads them.

The growth rule registry is the Python twin of ``src/tools/growth-rules.ts`` (design DC-23).
A ``bound-<CONSTANT>.recipe.json`` commits a small seed document and a rule that grows one
field of it to ``targetSize``; ``recipe_document`` materializes it in memory and checks its
SHA-256. Both languages must give the same canonical bytes for the same recipe, and a new
rule is added to both in the same PR. Materialization is pure: no random source, clock or
file is read, and the seed is never mutated.
"""

import hashlib
import re
from collections.abc import Callable, Mapping
from pathlib import Path
from types import MappingProxyType
from typing import Any, Final

from simtj_contracts.canonical_json import canonical_json

FIXTURES_DIR: Final[Path] = Path(__file__).resolve().parents[3] / "fixtures"

# Shared demand draft fixtures (24.52): the Demand_Draft_Validator of `2d-editor`
# and the Demand_Builder of `synthetic-demand` load these same files and assert
# the expected code and path. Twin of DEMAND_DRAFT_FIXTURES_DIR in TS.
DEMAND_DRAFT_FIXTURES_DIR: Final[Path] = FIXTURES_DIR / "demand-drafts"

RECIPE_VERSION: Final = 1
RECIPE_SUFFIX: Final = ".recipe.json"
RECIPE_SEED_KEY: Final = "seed"

_INDEX = re.compile(r"0|[1-9][0-9]*")


class GrowthError(Exception):
    """A recipe or rule input that cannot be materialized (wrong type, bad params, shrinking)."""


class UnknownGrowthRuleError(GrowthError):
    def __init__(self, rule: str) -> None:
        super().__init__(f"unknown growth rule {rule}")
        self.rule = rule


class RecipeError(Exception):
    """A recipe file that fails to materialize or verify; the message is the failure line."""


GrowthRule = Callable[[Any, Mapping[str, Any], int], Any]


def _copy(value: Any) -> Any:
    if isinstance(value, list):
        return [_copy(v) for v in value]
    if isinstance(value, dict):
        return {k: _copy(v) for k, v in value.items()}
    return value


def parse_pointer(pointer: str) -> list[str]:
    """RFC 6901 tokens of ``pointer``; ``""`` is the whole document."""
    if pointer == "":
        return []
    if not pointer.startswith("/"):
        raise GrowthError(f"invalid JSON Pointer {pointer}")
    return [t.replace("~1", "/").replace("~0", "~") for t in pointer[1:].split("/")]


def _update_at(doc: Any, tokens: list[str], update: Callable[[Any], Any]) -> Any:
    if not tokens:
        return update(doc)
    head, rest = tokens[0], tokens[1:]
    if isinstance(doc, list):
        if not _INDEX.fullmatch(head) or int(head) >= len(doc):
            raise GrowthError(f"JSON Pointer token {head} is not an index of the array")
        i = int(head)
        doc[i] = _update_at(doc[i], rest, update)
        return doc
    if isinstance(doc, dict) and head in doc:
        doc[head] = _update_at(doc[head], rest, update)
        return doc
    raise GrowthError(f"JSON Pointer token {head} does not exist")


def _require_array(value: Any, rule: str, target_size: int) -> list[Any]:
    if not isinstance(value, list):
        raise GrowthError(f"{rule} grows an array")
    if not value:
        raise GrowthError(f"{rule} needs at least one item to copy")
    if len(value) > target_size:
        raise GrowthError(f"{rule} cannot shrink an array")
    return value


def _string_param(params: Mapping[str, Any], key: str, rule: str) -> str:
    value = params.get(key)
    if not isinstance(value, str):
        raise GrowthError(f"{rule} needs a string params.{key}")
    return value


def _pad_ascii(value: Any, _params: Mapping[str, Any], target_size: int) -> Any:
    """Appends ``x`` until the String_Length (code points) is ``target_size``."""
    if not isinstance(value, str):
        raise GrowthError("pad-ascii grows a string")
    if len(value) > target_size:
        raise GrowthError("pad-ascii cannot shrink a string")
    return value + "x" * (target_size - len(value))


def _repeat_last_item(value: Any, _params: Mapping[str, Any], target_size: int) -> Any:
    """Appends copies of the last item."""
    items = _require_array(value, "repeat-last-item", target_size)
    last = items[-1]
    while len(items) < target_size:
        items.append(_copy(last))
    return items


def _distinct_ids(value: Any, params: Mapping[str, Any], target_size: int) -> Any:
    """Appends copies of the last item with ``<prefix><n>`` at ``params.idPointer``.

    ``n`` is the item index zero-padded to the digit count of ``target_size - 1``.
    """
    items = _require_array(value, "distinct-ids", target_size)
    id_tokens = parse_pointer(_string_param(params, "idPointer", "distinct-ids"))
    prefix = _string_param(params, "prefix", "distinct-ids")
    width = len(str(target_size - 1))
    last = items[-1]
    while len(items) < target_size:
        new_id = f"{prefix}{len(items):0{width}d}"
        items.append(_update_at(_copy(last), id_tokens, lambda _old, i=new_id: i))
    return items


def _is_number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _append_frames(value: Any, params: Mapping[str, Any], target_size: int) -> Any:
    """Appends copies of the last frame, its time (item 0) increased by ``stepSeconds``."""
    items = _require_array(value, "append-frames", target_size)
    step = params.get("stepSeconds")
    if not _is_number(step) or not step > 0:
        raise GrowthError("append-frames needs a positive params.stepSeconds")
    while len(items) < target_size:
        prev = items[-1]
        if not isinstance(prev, list) or not prev or not _is_number(prev[0]):
            raise GrowthError("append-frames needs frames whose item 0 is a number")
        nxt = _copy(prev)
        nxt[0] = prev[0] + step
        items.append(nxt)
    return items


def _append_signal_changes(value: Any, params: Mapping[str, Any], target_size: int) -> Any:
    """Appends signal changes: ``t`` up by ``stepSeconds``, the first differing ``states`` entry."""
    items = _require_array(value, "append-signal-changes", target_size)
    step = params.get("stepSeconds")
    if not _is_number(step) or not step > 0:
        raise GrowthError("append-signal-changes needs a positive params.stepSeconds")
    states = params.get("states")
    if (
        not isinstance(states, list)
        or len(states) < 2
        or not all(isinstance(x, str) for x in states)
    ):
        raise GrowthError("append-signal-changes needs params.states of at least two strings")
    while len(items) < target_size:
        prev = items[-1]
        if (
            not isinstance(prev, dict)
            or not _is_number(prev.get("t"))
            or not isinstance(prev.get("state"), str)
        ):
            raise GrowthError("append-signal-changes needs changes of { t, state }")
        nxt = _copy(prev)
        nxt["t"] = prev["t"] + step
        nxt["state"] = next(x for x in states if x != prev["state"])
        items.append(nxt)
    return items


GROWTH_RULES: Final[Mapping[str, GrowthRule]] = MappingProxyType(
    {
        "pad-ascii": _pad_ascii,
        "repeat-last-item": _repeat_last_item,
        "distinct-ids": _distinct_ids,
        "append-frames": _append_frames,
        "append-signal-changes": _append_signal_changes,
    }
)


def materialize_recipe(recipe: Mapping[str, Any]) -> Any:
    """The document a recipe describes: the seed with the value at ``pointer`` grown.

    Raises ``UnknownGrowthRuleError`` for a rule outside the registry and ``GrowthError`` for
    an input the rule cannot grow.
    """
    growth = recipe["growth"]
    rule = GROWTH_RULES.get(growth["rule"])
    if rule is None:
        raise UnknownGrowthRuleError(growth["rule"])
    target_size = recipe["targetSize"]
    if not isinstance(target_size, int) or isinstance(target_size, bool) or target_size < 0:
        raise GrowthError("targetSize must be a non-negative integer")
    params = growth["params"]
    return _update_at(
        _copy(recipe[RECIPE_SEED_KEY]),
        parse_pointer(recipe["pointer"]),
        lambda v: rule(v, params, target_size),
    )


def document_sha256(doc: Any) -> str:
    """Lowercase hex SHA-256 of the JCS form of ``doc``, the value a recipe records."""
    return hashlib.sha256(canonical_json(doc).encode("utf-8")).hexdigest()


def _check_format(recipe: Any, label: str) -> Mapping[str, Any]:
    def fail(what: str) -> RecipeError:
        return RecipeError(f"RECIPE-FORMAT {label}: {what}")

    if not isinstance(recipe, dict):
        raise fail("not a JSON object")
    if recipe.get("recipeVersion") != RECIPE_VERSION:
        raise fail(f"recipeVersion is not {RECIPE_VERSION}")
    for key in ("contract", "pointer", "sha256"):
        if not isinstance(recipe.get(key), str):
            raise fail(f"{key} is not a string")
    if RECIPE_SEED_KEY not in recipe:
        raise fail(f"{RECIPE_SEED_KEY} is missing")
    growth = recipe.get("growth")
    if (
        not isinstance(growth, dict)
        or not isinstance(growth.get("rule"), str)
        or not isinstance(growth.get("params"), dict)
    ):
        raise fail("growth is not { rule, params }")
    if not _is_number(recipe.get("targetSize")):
        raise fail("targetSize is not a number")
    if not isinstance(recipe.get("bound"), dict):
        raise fail("bound is not an object")
    return recipe


def recipe_document(recipe: Any, label: str) -> Any:
    """What a fixture runner does with a recipe: materialize it and check its SHA-256.

    Raises ``RecipeError`` with ``RECIPE-RULE <label>: unknown growth rule <name>`` or
    ``RECIPE-HASH <label>: expected <sha256>, got <sha256>``.
    """
    checked = _check_format(recipe, label)
    try:
        doc = materialize_recipe(checked)
    except UnknownGrowthRuleError as err:
        raise RecipeError(f"RECIPE-RULE {label}: unknown growth rule {err.rule}") from err
    except GrowthError as err:
        raise RecipeError(f"RECIPE-FORMAT {label}: {err}") from err
    actual = document_sha256(doc)
    if actual != checked["sha256"]:
        raise RecipeError(f"RECIPE-HASH {label}: expected {checked['sha256']}, got {actual}")
    return doc


__all__ = (
    "DEMAND_DRAFT_FIXTURES_DIR",
    "FIXTURES_DIR",
    "GROWTH_RULES",
    "RECIPE_SEED_KEY",
    "RECIPE_SUFFIX",
    "RECIPE_VERSION",
    "GrowthError",
    "RecipeError",
    "UnknownGrowthRuleError",
    "document_sha256",
    "materialize_recipe",
    "parse_pointer",
    "recipe_document",
)
