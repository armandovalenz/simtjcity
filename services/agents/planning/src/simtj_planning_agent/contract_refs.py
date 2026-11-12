"""The single place this package reaches below the public ``simtj_contracts`` namespace.

Some Contract_Constants are generated but not yet re-exported from ``simtj_contracts``
(request to ``contracts-agent``). They are collected here so the day they are exported only
this module changes. Nothing here redeclares a value: every name is the contract's own.
"""

from simtj_contracts._generated.constants import (
    D02_METRICS,
    ID_PATTERNS,
    MAX_ASSUMPTIONS,
    MAX_HEADWAY_MINUTES,
    MAX_IDEMPOTENCY_KEY_LENGTH,
    MAX_MESSAGE_LENGTH,
    MAX_PLANNING_NOTE_LENGTH,
    MAX_RATIONALE_LENGTH,
    MAX_REQUEST_BODY_BYTES,
    MAX_RISKS,
    MAX_SUMO_ID_LENGTH,
    MIN_IDEMPOTENCY_KEY_LENGTH,
    PERMISSION_MATRIX,
    PERMISSIONS,
    PLANNING_FAILURE_CATEGORIES,
    PLANNING_GOALS,
    PLANNING_LOCALES,
    ROLES,
)

# The design calls these SUPPORTED_LOCALES and the plnreq- pattern; the contract names them
# PLANNING_LOCALES and ID_PATTERNS["req"] (recorded as deviations in the task report).
SUPPORTED_LOCALES = PLANNING_LOCALES
PLANNING_REQUEST_ID_PATTERN = ID_PATTERNS["req"]

__all__ = [
    "D02_METRICS",
    "ID_PATTERNS",
    "MAX_ASSUMPTIONS",
    "MAX_HEADWAY_MINUTES",
    "MAX_IDEMPOTENCY_KEY_LENGTH",
    "MAX_MESSAGE_LENGTH",
    "MAX_PLANNING_NOTE_LENGTH",
    "MAX_RATIONALE_LENGTH",
    "MAX_REQUEST_BODY_BYTES",
    "MAX_RISKS",
    "MAX_SUMO_ID_LENGTH",
    "MIN_IDEMPOTENCY_KEY_LENGTH",
    "PERMISSIONS",
    "PERMISSION_MATRIX",
    "PLANNING_FAILURE_CATEGORIES",
    "PLANNING_GOALS",
    "PLANNING_LOCALES",
    "PLANNING_REQUEST_ID_PATTERN",
    "ROLES",
    "SUPPORTED_LOCALES",
]
