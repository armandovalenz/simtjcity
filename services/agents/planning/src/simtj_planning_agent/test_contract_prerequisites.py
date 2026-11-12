"""Contract prerequisite test (task 1.3).

Fails, naming each missing item with its gap ID, while a contract addition or cross-spec
fixture this spec needs has not landed. It is the only test allowed to fail by design until
``contracts-agent`` (A-06, A-14), ``map-editor-agent``/``contracts-agent`` (G-12) deliver.
Names the contract already generates but does not yet re-export from ``simtj_contracts`` are
read through ``contract_refs`` (see the report: request to export them).
"""

import importlib
from pathlib import Path

import simtj_contracts
from simtj_contracts import _generated as generated

REPO = Path(__file__).resolve().parents[5]
FIXTURES = REPO / "packages" / "contracts" / "fixtures"

# (name, module that must provide it, gap ID). ``None`` module = simtj_contracts (public).
PUBLIC_NAMES = [
    "PlanningProposal",
    "PlanningCandidate",
    "CreatePlanningRequest",
    "PlanningRequestAccepted",
    "PlanningRequestView",
    "NetworkIdIndex",
    "ErrorEnvelope",
    "ERROR_CODE_TABLE",
    "GOAL_METRIC",
    "to_error_envelope",
    "parse_contract",
    "to_wire",
    "load_json",
    "canonical_json",
    "authorize",
    "resolve_role",
    "AUTHZ_REASON_ERROR_CODE",
    "check_patch_set_references",
    "merge_candidate_operations",
    "operation_target_key",
    "project_items_partition_value",
    "ai_result_key",
    "network_id_index_key",
    "PLANNING_REQUEST_STATUSES",
    "SYNTHETIC_DEMAND",
]
CONSTANT_NAMES = [
    "D02_METRICS",
    "MAX_ASSUMPTIONS",
    "MAX_MESSAGE_LENGTH",
    "MAX_PLANNING_NOTE_LENGTH",
    "MAX_RATIONALE_LENGTH",
    "MAX_REQUEST_BODY_BYTES",
    "MAX_RISKS",
    "PERMISSION_MATRIX",
    "PERMISSIONS",
    "ROLES",
    "PLANNING_LOCALES",
]
# Required by the design but absent from the contracts: name -> gap ID.
REQUIRED_MISSING_CHECKS = {
    "PLANNING_FAILURE_CATEGORIES": "A-06",
}


def _missing() -> list[str]:
    missing: list[str] = []
    for name in PUBLIC_NAMES:
        if not hasattr(simtj_contracts, name):
            missing.append(f"simtj_contracts.{name} (A-06)")
    constants = importlib.import_module("simtj_contracts._generated.constants")
    for name in CONSTANT_NAMES:
        if not hasattr(constants, name):
            missing.append(f"constant {name} (A-06)")
    for name, gap in REQUIRED_MISSING_CHECKS.items():
        if not hasattr(constants, name) and not hasattr(simtj_contracts, name):
            missing.append(f"constant {name} ({gap}): planning failure categories")
    if "req" not in constants.ID_PATTERNS:
        missing.append("request ID pattern (A-06)")
    if not hasattr(generated, "models"):
        missing.append("generated models (A-06)")
    if not (FIXTURES / "wording" / "banned-wording.json").is_file():
        missing.append("packages/contracts/fixtures/wording/banned-wording.json (A-14)")
    if not list(FIXTURES.rglob("*twin*")):
        missing.append("ED-1 twin-pair fixture under packages/contracts/fixtures/ (G-12)")
    if not _has_python_strategies():
        missing.append(
            "simtj_contracts test strategies for NetworkIdIndex, Operation, PlanningProposal, "
            "SumoId (A-06 / data-contracts 25)"
        )
    return missing


def _has_python_strategies() -> bool:
    try:
        importlib.import_module("simtj_contracts.strategies")
    except ImportError:
        return False
    return True


def test_contract_prerequisites_present() -> None:
    """KNOWN BLOCKER: fails by design while any listed prerequisite is missing."""
    missing = _missing()
    assert not missing, "missing contract prerequisites:\n  - " + "\n  - ".join(missing)


def test_constants_match_planning_expectations() -> None:
    """What does exist must agree with the design (these must pass now)."""
    constants = importlib.import_module("simtj_contracts._generated.constants")
    assert constants.MAX_PLANNING_NOTE_LENGTH == 500
    assert tuple(constants.PLANNING_LOCALES) == ("es-MX", "en-US")
    assert set(constants.GOAL_METRIC) == set(constants.PLANNING_GOALS)
    assert set(constants.GOAL_METRIC.values()) <= set(constants.D02_METRICS)
    assert "proposal.request" in constants.PERMISSIONS
