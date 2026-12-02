"""One import point for everything this package takes from ``simtj_contracts``.

Several names are public in the Python contracts only through ``simtj_contracts._generated`` or a
submodule (the top-level ``__init__`` exports a subset). Importing them here keeps every other
module on one stable path; when ``contracts-agent`` re-exports a name at the top level, only this
file changes. Nothing is redeclared: these are the contract objects themselves.
"""

from pydantic import MISSING
from simtj_contracts import (
    AUTHZ_REASON_ERROR_CODE,
    ERROR_CODE_TABLE,
    GOAL_METRIC,
    ComparisonResult,
    ContractIssues,
    CreateEvaluationRequest,
    ErrorEnvelope,
    EvaluationFinding,
    EvaluationReport,
    EvaluationReportList,
    EvaluationReportSummary,
    EvaluationRequestAccepted,
    EvaluationRequestView,
    PatchSet,
    ResultManifest,
    Run,
    RunResultsView,
    authorize,
    check_report_against_comparison,
    load_json,
    parse_contract,
    project_items_partition_value,
    resolve_role,
    to_error_envelope,
    to_wire,
)
from simtj_contracts._generated.constants import (
    BETTER_DIRECTION,
    COMPARABILITY_FIELDS,
    COMPARISON_KINDS,
    CURRENT_SCHEMA_VERSION,
    D02_METRICS,
    EVALUATION_REQUEST_STATUSES,
    EVALUATION_SUGGESTED_ACTIONS,
    ID_PATTERNS,
    MAX_COMPARISON_RUNS,
    MAX_EVALUATION_REPORTS_PAGE,
    MAX_FINDINGS,
    MAX_IDEMPOTENCY_KEY_LENGTH,
    MAX_LIMITATIONS,
    MAX_MESSAGE_LENGTH,
    MAX_MISMATCHES,
    MAX_NARRATIVE_LENGTH,
    MAX_RECOMMENDATION_CROSS_STREETS,
    MAX_RECOMMENDATION_TARGET_NAME_LENGTH,
    MAX_RECOMMENDATION_TARGETS,
    MAX_REQUEST_BODY_BYTES,
    METRIC_UNITS,
    MIN_IDEMPOTENCY_KEY_LENGTH,
    PERMISSION_MATRIX,
    PLANNING_LOCALES,
    ROLES,
    SYNTHETIC_DEMAND_LIMITATION,
)
from simtj_contracts._generated.models import InsufficientRun
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import ContractValidationError, field_issue

# The spec spells this SUPPORTED_LOCALES; the Python contracts name it PLANNING_LOCALES
# (same values).
SUPPORTED_LOCALES = PLANNING_LOCALES

__all__ = [
    "AUTHZ_REASON_ERROR_CODE",
    "BETTER_DIRECTION",
    "COMPARABILITY_FIELDS",
    "COMPARISON_KINDS",
    "CURRENT_SCHEMA_VERSION",
    "D02_METRICS",
    "ERROR_CODE_TABLE",
    "EVALUATION_REQUEST_STATUSES",
    "EVALUATION_SUGGESTED_ACTIONS",
    "METRIC_UNITS",
    "GOAL_METRIC",
    "InsufficientRun",
    "ID_PATTERNS",
    "MAX_COMPARISON_RUNS",
    "MAX_EVALUATION_REPORTS_PAGE",
    "MAX_FINDINGS",
    "MAX_IDEMPOTENCY_KEY_LENGTH",
    "MAX_LIMITATIONS",
    "MAX_MESSAGE_LENGTH",
    "MAX_MISMATCHES",
    "MAX_NARRATIVE_LENGTH",
    "MAX_RECOMMENDATION_CROSS_STREETS",
    "MAX_RECOMMENDATION_TARGETS",
    "MAX_RECOMMENDATION_TARGET_NAME_LENGTH",
    "MAX_REQUEST_BODY_BYTES",
    "MIN_IDEMPOTENCY_KEY_LENGTH",
    "PERMISSION_MATRIX",
    "ROLES",
    "SUPPORTED_LOCALES",
    "SYNTHETIC_DEMAND_LIMITATION",
    "MISSING",
    "ComparisonResult",
    "ContractValidationError",
    "ContractIssues",
    "CreateEvaluationRequest",
    "ErrorEnvelope",
    "EvaluationFinding",
    "EvaluationReport",
    "EvaluationReportList",
    "EvaluationReportSummary",
    "EvaluationRequestAccepted",
    "EvaluationRequestView",
    "PatchSet",
    "ResultManifest",
    "Run",
    "RunResultsView",
    "authorize",
    "canonical_json",
    "check_report_against_comparison",
    "field_issue",
    "load_json",
    "parse_contract",
    "present",
    "project_items_partition_value",
    "resolve_role",
    "to_error_envelope",
    "to_wire",
]


def present[T](value: T) -> T | None:
    """An optional contract field's value, or ``None`` when absent (the ``MISSING`` sentinel)."""
    return None if value is MISSING else value
