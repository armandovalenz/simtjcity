"""Python constants dump for the constants-parity check (design "Python constants generation").

Spawned by ``src/tools/generate.ts`` through ``uv run --frozen python -m
simtj_contracts.tools.dump_constants`` after the Pydantic models are generated. It imports the
package and writes ``fixtures/parity/py/constants.json`` from the imported values.

The TS test ``constants-parity.test.ts`` (task 16.4) compares every TypeScript constant export
with this file, so the two languages agree on every Contract_Constant, the error code table,
the Role and Permission data, the vehicle data and the schema-version map (20.4, 23.7, 24.48).
``check:generated`` proves the committed file is current: because the Python constants are
themselves generated from the TypeScript sources into ``_generated/constants.py``, a dump that
drifted from TS would be caught either here or by the ``_generated`` drift group.

The emitted JSON uses sorted keys, two-space indentation, LF line endings and a trailing
newline so the bytes are reproducible for the byte-exact drift check. Every ``tuple`` becomes a
JSON array and every ``MappingProxyType`` a JSON object; the declaration order of the Python
constants does not affect the output because the keys are sorted. The constant *values* and
*members* are what the parity test compares, and arrays preserve their element order.

This module follows R-11: it never calls ``json.loads``. It only writes JSON.
"""

from __future__ import annotations

import argparse
import json
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, Final

import simtj_contracts as pkg
from simtj_contracts._generated import constants as c
from simtj_contracts.fixtures import FIXTURES_DIR

#: The package root (parent of ``fixtures/``), the default output base.
PACKAGE_ROOT: Final = FIXTURES_DIR.parent

#: Where the dump is written under the default (committed) output base.
CONSTANTS_JSON_PATH: Final = FIXTURES_DIR / "parity" / "py" / "constants.json"


def _constants_path(out_base: Path) -> Path:
    """The ``fixtures/parity/py/constants.json`` path under ``out_base`` (default: package root)."""
    return out_base / "fixtures" / "parity" / "py" / "constants.json"


# The constant names dumped for the parity comparison. This is the Python side of the set
# ``constants-parity.test.ts`` (task 16.4) enumerates: every Contract_Constant bound, the error
# code data, the Role and Permission data, the comparison and vehicle data, the schema-version
# map and the ID patterns. Names are resolved from ``_generated/constants.py``, which is itself
# generated from the TypeScript sources, so this list never introduces a value of its own.
_CONSTANT_NAMES: Final[tuple[str, ...]] = (
    # Error codes and the error code table.
    "ERROR_CODES",
    "ERROR_CODE_TABLE",
    "FIELD_ERROR_CODES",
    "SCHEMA_ISSUE_CODES",
    "FIELD_ERROR_ENTRY_CODES",
    "FIELD_CODE_RULES",
    # Access control.
    "ROLES",
    "ROLE_RANK",
    "PERMISSIONS",
    "PERMISSION_KIND",
    "PERMISSION_MATRIX",
    "AUTHZ_REASON_ERROR_CODE",
    # Comparison and metrics.
    "COMPARABILITY_FIELDS",
    "D02_METRICS",
    "METRIC_UNITS",
    "COMPARISON_KINDS",
    "BETTER_DIRECTION",
    "DELTA_OUTCOMES",
    "DISCLOSURE_CODES",
    "LIMITATION_CODES",
    "COMPARISON_ALGORITHM_VERSION",
    "DEMAND_COMPARABILITY_FIELDS",
    "DELTA_PERCENT_REASONS",
    # Runs.
    "RUN_STATUSES",
    "RUN_TRANSITIONS",
    "FAILURE_CATEGORIES",
    # Demand and vehicles.
    "VEHICLE_CLASSES",
    "VTYPE_DEFAULTS",
    "RENDERED_VEHICLE_TYPES",
    # Labels and service region.
    "SYNTHETIC_DEMAND",
    "SIMULATED",
    "PRECOMPUTED",
    "SYNTHETIC_DEMAND_LIMITATION",
    "SERVICE_REGION_BBOX_WGS84",
    # Schema version and identifiers.
    "CURRENT_SCHEMA_VERSION",
    "ID_PATTERNS",
    # Planning.
    "PLANNING_GOALS",
    "PLANNING_LOCALES",
    "GOAL_METRIC",
    "PLANNING_FAILURE_CATEGORIES",
    "EVALUATION_FAILURE_CATEGORIES",
    "EVALUATION_REQUEST_STATUSES",
    "PLANNING_REQUEST_STATUSES",
    "INSUFFICIENT_RUN_REASONS",
    "EVALUATION_SUGGESTED_ACTIONS",
    "EXPECTED_DIRECTIONS",
    # Signal state characters (3d-sumo-scene Requirement 5, DC-44).
    "CONNECTION_STATES",
    # AI Helper (DC-49).
    "HELPER_DISCLOSURE",
    "HELPER_ACTIVE_TOOLS",
    "HELPER_UI_ACTION_TYPES",
    "HELPER_CITATION_SOURCES",
    "HELPER_CITATION_TYPES",
    "HELPER_MEMORY_KINDS",
    "HELPER_MEMORY_CLEAR_SCOPES",
    "HELPER_PLAYBACK_MODES",
    "HELPER_PLAYBACK_VIEWS",
    "HELPER_PLAYBACK_LAYERS",
    # Project deletion status set (the key prefixes and separators are dumped below from the
    # package exports, because they live in ``keys.py`` / ``operation_target.py``, not in the
    # generated constants module).
    "PROJECT_DELETION_STATUSES",
)

# Key-builder prefixes and separators that the package exposes directly (``keys.py``,
# ``operation_target.py``) rather than through ``_generated/constants.py``. Dumped from the
# public package so the dump reflects the shipped values.
_PACKAGE_CONSTANT_NAMES: Final[tuple[str, ...]] = (
    "PROJECT_DELETION_PK_PREFIX",
    "PROJECT_DELETION_SK",
    "PROJECT_ITEMS_PK_PREFIX",
    "PROJECT_ITEMS_PK_ATTRIBUTE",
    "OPERATION_TARGET_KEY_SEPARATOR",
)


def _to_json(value: Any) -> Any:
    """A JSON-serializable copy of a constant value.

    Tuples become lists, mappings (including ``MappingProxyType``) become dicts, and scalars
    pass through. A ``str`` is a ``Sequence`` too, so it is handled before the sequence case.
    """
    if isinstance(value, str | bytes):
        return value
    if isinstance(value, Mapping):
        return {str(key): _to_json(item) for key, item in value.items()}
    if isinstance(value, Sequence):
        return [_to_json(item) for item in value]
    return value


def _bound_constants() -> dict[str, int | float]:
    """Every scalar ``UPPER_SNAKE`` number in ``_generated.constants``: the Contract_Constants.

    These are the bounds the schema walk and the parity test compare one by one. A name is a
    bound when it is an all-uppercase module attribute whose value is a plain ``int`` or
    ``float`` (not ``bool``); the structured constants are dumped by name instead.
    """
    out: dict[str, int | float] = {}
    for name in dir(c):
        if not name.isupper() or name.startswith("_"):
            continue
        value = getattr(c, name)
        if isinstance(value, bool):
            continue
        if isinstance(value, int | float):
            out[name] = value
    return out


def build_constants() -> dict[str, Any]:
    """The full constants payload: the Contract_Constants plus the named structured constants."""
    payload: dict[str, Any] = _bound_constants()
    for name in _CONSTANT_NAMES:
        payload[name] = _to_json(getattr(c, name))
    for name in _PACKAGE_CONSTANT_NAMES:
        payload[name] = _to_json(getattr(pkg, name))
    return payload


def dump_constants(out_base: Path = PACKAGE_ROOT) -> Path:
    """Writes ``fixtures/parity/py/constants.json`` under ``out_base`` and returns its path.

    Sorted keys, two-space indentation, LF endings and a trailing newline keep the bytes
    reproducible for ``check:generated``.
    """
    payload = build_constants()
    text = json.dumps(payload, sort_keys=True, indent=2, ensure_ascii=False) + "\n"
    target = _constants_path(out_base)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(text, encoding="utf-8", newline="\n")
    return target


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entry point. ``--out <dir>`` writes under ``<dir>`` instead of the package root."""
    parser = argparse.ArgumentParser(prog="simtj_contracts.tools.dump_constants")
    parser.add_argument("--out", default=None, help="output base directory (default: package root)")
    args = parser.parse_args(argv)
    out_base = Path(args.out).resolve() if args.out is not None else PACKAGE_ROOT
    dump_constants(out_base)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
