"""Run fingerprint, Python side (Requirement 21; design "Fingerprint").

The twin of TS ``src/run/fingerprint.ts``. ``compute_run_fingerprint`` is a pure function
(its only side effect is the SHA-256 hash primitive) that turns the exact 8 run inputs of
21.1 into one deterministic ``sha256:<64 hex>`` value, so two runs with identical inputs are
recognized as identical in both languages.

The inputs are validated field by field, in the same order as the TS
``RunFingerprintInputsSchema``, against the same patterns and bounds. An extra, missing or
invalid field raises ``ContractValidationError`` before any hashing; the message and issues
never include the rejected value (22.4-style). The hash is SHA-256 over the RFC 8785 (JCS)
serialization of an object holding exactly those 8 fields, through the shared
``canonical_json`` (``rfc8785``) and ``hashlib``, so TS and Python produce the same bytes and
the same digest for equal inputs (21.2, 21.3).
"""

import hashlib
import re
from typing import Any

from simtj_contracts._generated.constants import (
    MAX_RUN_DURATION_SECONDS,
    MAX_SEED,
    MAX_VERSION_STRING_LENGTH,
    MIN_RUN_DURATION_SECONDS,
)
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import (
    ContractIssues,
    ContractValidationError,
    field_issue,
)

# The 8 fingerprint fields in TS declaration order (21.1). JCS sorts object keys, so the
# order here fixes only the validation order, not the hashed bytes.
_FIELDS: tuple[str, ...] = (
    "networkRevisionId",
    "scenarioVersionId",
    "interventionsChecksum",
    "demandRevisionId",
    "sumoVersion",
    "seed",
    "durationSeconds",
    "sumoConfigChecksum",
)

# Same patterns as the TS primitives, so both languages accept the same strings.
_NET_ID_PATTERN = re.compile(r"^net-[a-z0-9][a-z0-9-]{0,47}$")
_DEMAND_ID_PATTERN = re.compile(r"^demand-[a-z0-9][a-z0-9-]{0,47}$")
_VERSION_ID_PATTERN = re.compile(r"^v[0-9]{6}$")
_FIRST_VERSION_ID_FLOOR = "v000000"  # excluded by RF-27
_SHA256_CHECKSUM_PATTERN = re.compile(r"^sha256:[0-9a-f]{64}$")
# `sumoVersion` form `^[0-9]+\.[0-9]+\.[0-9]+` (10.9): a prefix match, so `1.20.0+build` is
# accepted while a placeholder such as `RECORD_ACTUAL_VERSION` is not.
_SUMO_VERSION_PATTERN = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+")


def _fail(path: str, code: str) -> ContractValidationError:
    return ContractValidationError(
        ContractIssues(code="VALIDATION_ERROR", field_errors=(field_issue(f"/{path}", code),)),
        "invalid run fingerprint inputs",
    )


def _check_str(inputs: dict[str, Any], field: str, pattern: re.Pattern[str]) -> None:
    value = inputs[field]
    if not isinstance(value, str):
        raise _fail(field, "INVALID_TYPE")
    if pattern.search(value) is None:
        raise _fail(field, "INVALID_FORMAT")


def _check_int(inputs: dict[str, Any], field: str, minimum: int, maximum: int) -> None:
    value = inputs[field]
    # A bool is an int in Python; reject it, as Zod `z.int()` rejects a boolean.
    if isinstance(value, bool) or not isinstance(value, int):
        raise _fail(field, "INVALID_TYPE")
    if value < minimum or value > maximum:
        raise _fail(field, "OUT_OF_RANGE")


def _validate(inputs: dict[str, Any]) -> None:
    """Validate the 8 inputs in TS field order; raise on the first defect (strict shape)."""
    extra = set(inputs) - set(_FIELDS)
    if extra:
        # Report the first extra key in TS field-sorted order to match the strict object.
        raise _fail(sorted(extra)[0], "UNDECLARED_PROPERTY")
    for field in _FIELDS:
        if field not in inputs:
            raise _fail(field, "REQUIRED")

    _check_str(inputs, "networkRevisionId", _NET_ID_PATTERN)

    scenario_version_id = inputs["scenarioVersionId"]
    if not isinstance(scenario_version_id, str):
        raise _fail("scenarioVersionId", "INVALID_TYPE")
    if _VERSION_ID_PATTERN.match(scenario_version_id) is None:
        raise _fail("scenarioVersionId", "INVALID_FORMAT")
    if scenario_version_id == _FIRST_VERSION_ID_FLOOR:  # RF-27
        raise _fail("scenarioVersionId", "INVARIANT_VIOLATED")

    _check_str(inputs, "interventionsChecksum", _SHA256_CHECKSUM_PATTERN)
    _check_str(inputs, "demandRevisionId", _DEMAND_ID_PATTERN)

    sumo_version = inputs["sumoVersion"]
    if not isinstance(sumo_version, str):
        raise _fail("sumoVersion", "INVALID_TYPE")
    if len(sumo_version) < 1 or len(sumo_version) > MAX_VERSION_STRING_LENGTH:
        raise _fail("sumoVersion", "TOO_LONG" if len(sumo_version) > 0 else "TOO_SHORT")
    if _SUMO_VERSION_PATTERN.match(sumo_version) is None:
        raise _fail("sumoVersion", "INVALID_FORMAT")

    _check_int(inputs, "seed", 0, MAX_SEED)
    _check_int(inputs, "durationSeconds", MIN_RUN_DURATION_SECONDS, MAX_RUN_DURATION_SECONDS)
    _check_str(inputs, "sumoConfigChecksum", _SHA256_CHECKSUM_PATTERN)


def compute_run_fingerprint(inputs: dict[str, Any]) -> str:
    """The deterministic fingerprint of a run's inputs (21.2): ``sha256:<64 hex>``.

    1. Validate ``inputs`` against the 8-field shape; a bad value raises
       ``ContractValidationError`` before any hashing, without echoing the value.
    2. Serialize an object holding exactly the 8 fields with JCS.
    3. Return ``sha256:`` + the lowercase hex SHA-256 of its UTF-8 bytes.

    The inputs are strings and integers only, so JCS number formatting is never exercised
    beyond integers; TS and Python therefore produce the same bytes and the same digest for
    equal inputs (21.3).
    """
    _validate(inputs)
    canonical = {field: inputs[field] for field in _FIELDS}
    digest = hashlib.sha256(canonical_json(canonical).encode("utf-8")).hexdigest()
    return f"sha256:{digest}"
