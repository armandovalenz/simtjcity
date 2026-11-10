"""Prerequisite test (task 1.3): the Pydantic mirrors of the task 1.2 list.

KNOWN BLOCKER BY DESIGN: this test fails naming each missing item with its gap ID
(X-01, A-03, A-11, A-13) until ``contracts-agent`` lands them in ``packages/contracts``.
Nothing here defines a local substitute. It must pass before task 10 starts.
"""

from __future__ import annotations

import importlib
import typing
from typing import Any

import pytest
import simtj_contracts
from simtj_contracts import models as contract_models
from simtj_contracts._generated import constants as gen_constants

_MISSING = object()
_NAMESPACES: tuple[Any, ...] = (simtj_contracts, contract_models, gen_constants)


def _find(name: str) -> Any:
    for ns in _NAMESPACES:
        if hasattr(ns, name):
            return getattr(ns, name)
    for module_name in ("keys", "helpers", "authz", "fingerprint"):
        module = importlib.import_module(f"simtj_contracts.{module_name}")
        if hasattr(module, name):
            return getattr(module, name)
    return _MISSING


def _fields(model_name: str) -> set[str] | None:
    model = _find(model_name)
    if model is _MISSING:
        return None
    return set(model.model_fields)


REQUIRED_CONTRACTS = [
    ("RunInputManifest", "X-01"),
    ("CandidateIdMap", "X-01"),
    ("UnroutableTrips", "X-01"),
    ("RunnerFailureReport", "X-01"),
    ("RunResultsView", "X-01"),
]
# (model, snake_case field, gap). Pydantic fields are snake_case; the wire is camelCase.
REQUIRED_FIELDS = [
    ("CreateRunRequest", "telemetry", "X-01"),
    ("Run", "created_by", "A-11"),
    ("Run", "measurements", "A-03"),
    ("Run", "result_manifest_checksum", "A-03"),
    ("Run", "cancel_requested_at", "A-03"),
    ("ResultManifest", "sumo_config_checksum", "A-03"),
    ("ResultManifest", "routability", "A-13"),
    ("ResultManifest", "teleport_count", "A-03"),
    ("ResultManifest", "vehicle_counts", "A-03"),
    ("ResultManifest", "stage_timings", "A-03"),
    ("ResultManifest", "candidate_id_map_key", "A-03"),
]
REQUIRED_CONSTANTS_AND_FUNCTIONS = [
    ("run_output_key", "X-01"),
    ("DEFAULT_RUN_SEED", "A-03"),
    ("DEFAULT_RUN_DURATION_SECONDS", "A-03"),
    ("DEFAULT_TRAJECTORY_SAMPLE_SECONDS", "A-03"),
    ("TRANSIT_BUS_LENGTH_METERS", "A-13"),
    ("RUN_STATUS_RANK", "X-01"),
    ("RUN_TRANSITIONS", "X-01"),
    ("PERMISSION_MATRIX", "A-11"),
    ("authorize", "A-11"),
    ("compute_run_fingerprint", "X-01"),
    ("check_version_matches_patch_set", "X-01"),
    ("project_items_partition_value", "X-01"),
    ("is_project_deleting", "X-01"),
]


@pytest.mark.parametrize(
    ("name", "gap"), REQUIRED_CONTRACTS, ids=[n for n, _ in REQUIRED_CONTRACTS]
)
def test_contract_exists(name: str, gap: str) -> None:
    assert _find(name) is not _MISSING, f"missing contract {name} ({gap})"


@pytest.mark.parametrize(
    ("model", "field", "gap"), REQUIRED_FIELDS, ids=[f"{m}.{f}" for m, f, _ in REQUIRED_FIELDS]
)
def test_model_field_exists(model: str, field: str, gap: str) -> None:
    fields = _fields(model)
    assert fields is not None, f"missing contract {model} ({gap})"
    assert field in fields, f"missing {model}.{field} ({gap})"


def test_routability_by_vehicle_class_exists() -> None:
    manifest = _find("ResultManifest")
    assert manifest is not _MISSING, "missing contract ResultManifest (A-13)"
    info = manifest.model_fields.get("routability")
    assert info is not None, "missing ResultManifest.routability (A-13)"
    stack = [info.annotation]
    names: set[str] = set()
    while stack:
        item = stack.pop()
        names |= set(getattr(item, "model_fields", None) or {})
        stack.extend(typing.get_args(item))
    assert "by_vehicle_class" in names, "missing ResultManifest.routability.byVehicleClass (A-13)"


@pytest.mark.parametrize(
    ("name", "gap"),
    REQUIRED_CONSTANTS_AND_FUNCTIONS,
    ids=[n for n, _ in REQUIRED_CONSTANTS_AND_FUNCTIONS],
)
def test_constant_or_function_exists(name: str, gap: str) -> None:
    assert _find(name) is not _MISSING, f"missing {name} ({gap})"


def test_forbidden_in_error_code_table() -> None:
    assert "FORBIDDEN" in gen_constants.ERROR_CODE_TABLE, "ERROR_CODE_TABLE lacks FORBIDDEN (A-11)"


def test_base_transit_route_importable() -> None:
    from simtj_geoprep.roads_model import BaseTransitRoute  # noqa: F401


def test_check_route_file_importable() -> None:
    from simtj_demand.routability import check_route_file  # noqa: F401
