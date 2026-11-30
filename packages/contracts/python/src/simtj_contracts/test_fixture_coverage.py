"""Fixture coverage tests, Python side (task 14.2; Requirements 17.1, 17.9).

Twin of ``src/fixtures-coverage.test.ts`` for the language-agnostic coverage rules: every
Contract with a generated model has at least one valid fixture, every operation type and
``RunEvent`` member appears in a valid fixture, and ``ProjectDeletionRecord`` has one valid
fixture per status. The refinement, rejection-criterion and bound coverage lives only in the
TypeScript file, because those sets are built from the Zod registry, the exported type lists
and the generated JSON Schema, which the Python package consumes rather than owns.

Reads only committed fixtures and the generated constants; never a requirements or design
document. The one documented pre-existing gap (``EvaluationFinding`` has no standalone valid
fixture) is recorded in ``CONTRACTS_WITHOUT_VALID_FIXTURE`` and owned by the AI evaluation
contract family, mirroring the TypeScript test.
"""

from pathlib import Path
from typing import Any

from simtj_contracts._generated.constants import PROJECT_DELETION_STATUSES
from simtj_contracts.fixtures import FIXTURES_DIR
from simtj_contracts.models import CONTRACT_MODELS
from simtj_contracts.validation import load_json

VALID_DIR = FIXTURES_DIR / "valid"

# The seven operation discriminator values (4.7, DC-54) and the five RunEvent members (11.1),
# transcribed from `src/scenario/operations.ts` and `src/run/run-event.ts`. Kept as literals
# here because the generated Python constants do not export these two tuples.
OPERATION_TYPES = (
    "REVERSE_DIRECTION",
    "SET_EDGE_DIRECTION",
    "SET_SIGNAL_PHASE",
    "UPSERT_TRANSIT_ROUTE",
    "REMOVE_TRANSIT_ROUTE",
    "ADD_TRAFFIC_SIGNAL",
    "REMOVE_TRAFFIC_SIGNAL",
)
RUN_EVENT_TYPES = (
    "run.progress",
    "run.stage",
    "run.warning",
    "run.completed",
    "run.telemetry",
)

# Documented pre-existing gap, owned by the AI evaluation contract family: every embedded
# Contract has a standalone valid fixture directory except `EvaluationFinding`, whose only
# valid instances live inside the `EvaluationReport` fixtures. The set of registered models
# lacking a valid fixture must equal this set exactly, so a new gap fails and closing this one
# forces the set to shrink.
CONTRACTS_WITHOUT_VALID_FIXTURE = {"EvaluationFinding"}


def _contract_name_dir(name: str) -> str:
    """``ErrorEnvelope`` -> ``error-envelope``; the inverse of the fixture runner's rule.

    Mirrors ``toKebab`` in ``src/fixtures-coverage.test.ts``: a ``-`` goes before an uppercase
    letter whose predecessor is a lowercase letter or a digit.
    """
    out: list[str] = []
    for index, ch in enumerate(name):
        if ch.isupper() and index > 0 and (name[index - 1].islower() or name[index - 1].isdigit()):
            out.append("-")
        out.append(ch.lower())
    return "".join(out)


def _valid_contract_dirs() -> set[str]:
    if not VALID_DIR.is_dir():
        return set()
    return {p.name for p in VALID_DIR.iterdir() if p.is_dir()}


def _valid_files(contract_dir: str) -> list[Path]:
    root = VALID_DIR / contract_dir
    if not root.is_dir():
        return []
    return [f for version in root.iterdir() if version.is_dir() for f in version.glob("*.json")]


def _all_valid_files() -> list[Path]:
    return [f for d in _valid_contract_dirs() for f in _valid_files(d)]


def _collect_type_values(node: Any, out: set[str]) -> None:
    """Every value of a ``type`` key anywhere in a JSON document."""
    if isinstance(node, list):
        for item in node:
            _collect_type_values(item, out)
    elif isinstance(node, dict):
        for key, value in node.items():
            if key == "type" and isinstance(value, str):
                out.add(value)
            _collect_type_values(value, out)


def test_every_registered_model_has_a_valid_fixture() -> None:
    """17.1, with the documented EvaluationFinding debt."""
    valid_dirs = _valid_contract_dirs()
    missing = {name for name in CONTRACT_MODELS if _contract_name_dir(name) not in valid_dirs}
    assert missing == CONTRACTS_WITHOUT_VALID_FIXTURE, missing


def test_documented_gap_is_a_registered_model() -> None:
    for name in CONTRACTS_WITHOUT_VALID_FIXTURE:
        assert name in CONTRACT_MODELS, name


def test_every_operation_type_has_a_valid_fixture() -> None:
    """17.1."""
    seen: set[str] = set()
    for path in _all_valid_files():
        _collect_type_values(load_json(path.read_bytes()), seen)
    missing = [t for t in OPERATION_TYPES if t not in seen]
    assert not missing, f"operation types with no valid fixture: {missing}"


def test_every_run_event_member_has_a_valid_fixture() -> None:
    """17.1."""
    seen: set[str] = set()
    for path in _valid_files("run-event"):
        _collect_type_values(load_json(path.read_bytes()), seen)
    missing = [t for t in RUN_EVENT_TYPES if t not in seen]
    assert not missing, f"RunEvent members with no valid fixture: {missing}"


def test_one_valid_project_deletion_record_per_status() -> None:
    """17.9."""
    statuses: set[str] = set()
    for path in _valid_files("project-deletion-record"):
        doc = load_json(path.read_bytes())
        if isinstance(doc, dict) and isinstance(doc.get("status"), str):
            statuses.add(doc["status"])
    missing = [s for s in PROJECT_DELETION_STATUSES if s not in statuses]
    assert not missing, f"deletion statuses with no valid fixture: {missing}"
