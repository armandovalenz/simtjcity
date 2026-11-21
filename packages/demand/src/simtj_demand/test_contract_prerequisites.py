"""Prerequisite test: every contract, constant and function this spec needs from simtj_contracts.

KNOWN BLOCKER BY DESIGN (task 1.3): this test fails naming each missing item with its gap ID
(A-02, X-01) until ``contracts-agent`` lands them in ``packages/contracts``. Nothing here
defines a local substitute. It must pass before task 10 starts.
"""

from __future__ import annotations

import importlib
import typing
from pathlib import Path
from typing import Any

import pytest
import simtj_contracts
from pydantic import BaseModel
from simtj_contracts import _generated
from simtj_contracts import models as contract_models
from simtj_contracts._generated import constants as gen_constants
from simtj_contracts.fixtures import DEMAND_DRAFT_FIXTURES_DIR

A02 = "A-02"
X01 = "X-01"

_NAMESPACES: tuple[Any, ...] = (
    simtj_contracts,
    contract_models,
    gen_constants,
    _generated,
)


def _find(name: str) -> Any:
    """Look a name up; a callable wins over a same-named submodule (``canonical_json``)."""
    candidates: list[Any] = [getattr(ns, name) for ns in _NAMESPACES if hasattr(ns, name)]
    for module_name in ("validation", "canonical_json", "keys", "helpers"):
        module = importlib.import_module(f"simtj_contracts.{module_name}")
        if hasattr(module, name):
            candidates.append(getattr(module, name))
    for candidate in candidates:
        if callable(candidate):
            return candidate
    return candidates[0] if candidates else _MISSING


_MISSING = object()

# (name, gap ID). Python spelling of each TypeScript name in task 1.3.
REQUIRED_CONTRACTS = [
    ("DemandRequest", A02),
    ("TimeProfile", A02),
    ("OdCell", A02),
    ("TrafficInput", A02),
    ("ZoneSet", A02),
    ("ZoneSetManifest", A02),
    ("NetworkRevisionManifest", A02),
    ("DemandRevisionManifest", A02),
    ("DemandBuild", A02),
    ("DemandPointer", X01),
    ("DemandOdInputs", X01),
    ("PerClassCounts", X01),
]

REQUIRED_CONSTANTS = [
    ("VEHICLE_CLASSES", A02),
    ("VTYPE_DEFAULTS", A02),
    ("MAX_ZONES", A02),
    ("SYNTHETIC_DEMAND", A02),
    ("ERROR_CODE_TABLE", A02),
    ("FIELD_ERROR_CODES", A02),
    ("MAX_FIELD_ERRORS", A02),
    ("MAX_METADATA_ITEM_BYTES", A02),
    ("MAX_TIME_SLICES", A02),
    ("SLICE_SHARE_SUM_TOLERANCE", A02),
]

REQUIRED_FUNCTIONS = [
    ("canonical_json", A02),
    ("parse_contract", A02),
    ("load_json", A02),
    ("project_items_partition_value", A02),
    ("demand_od_inputs_key", A02),
    ("demand_vtypes_key", A02),
    ("demand_trips_key", A02),
    ("demand_routes_key", A02),
    ("demand_manifest_key", A02),
    ("demand_build_inputs_key", A02),
    ("zone_set_geojson_key", A02),
    ("zone_set_taz_key", A02),
    ("zone_set_manifest_key", A02),
    ("network_manifest_key", A02),
    ("network_net_xml_key", A02),
]

# Every code of design "Error Handling" ("Codes raised by the builder").
REQUIRED_ERROR_CODES = [
    "VALIDATION_ERROR",
    "UNSUPPORTED_SCHEMA_VERSION",
    "OD_BUS_NOT_ALLOWED",
    "ZONE_SET_NOT_READY",
    "ZONE_SET_NETWORK_MISMATCH",
    "NETWORK_NOT_READY",
    "ZONE_SET_CHECKSUM_MISMATCH",
    "NETWORK_CHECKSUM_MISMATCH",
    "DEMAND_TRIP_CAP_EXCEEDED",
    "DEMAND_EMPTY",
    "DEMAND_BUILD_TIMEOUT",
    "DEMAND_TOOL_FAILED",
    "NETWORK_PARSE_FAILED",
    "DEMAND_UNROUTABLE_THRESHOLD",
    "DEMAND_PERSIST_FAILED",
    "INTERNAL_ERROR",
]

REQUIRED_DRAFT_CASES = ["od-bus", "od-bus-mixed", "slice-not-minute-aligned"]


def _model_classes(annotation: Any) -> list[type[BaseModel]]:
    """Every pydantic model reachable through unions, Annotated and containers."""
    found: list[type[BaseModel]] = []
    stack = [annotation]
    while stack:
        item = stack.pop()
        if isinstance(item, type) and issubclass(item, BaseModel):
            found.append(item)
        stack.extend(typing.get_args(item))
    return found


def _fields_of(model: type[BaseModel], field: str) -> list[type[BaseModel]]:
    info = model.model_fields.get(field)
    return [] if info is None else _model_classes(info.annotation)


@pytest.mark.parametrize(
    ("name", "gap"), REQUIRED_CONTRACTS, ids=[n for n, _ in REQUIRED_CONTRACTS]
)
def test_contract_exists(name: str, gap: str) -> None:
    assert _find(name) is not _MISSING, f"missing contract {name} ({gap})"


@pytest.mark.parametrize(
    ("name", "gap"), REQUIRED_CONSTANTS, ids=[n for n, _ in REQUIRED_CONSTANTS]
)
def test_constant_exists(name: str, gap: str) -> None:
    assert _find(name) is not _MISSING, f"missing constant {name} ({gap})"


@pytest.mark.parametrize(
    ("name", "gap"), REQUIRED_FUNCTIONS, ids=[n for n, _ in REQUIRED_FUNCTIONS]
)
def test_function_exists(name: str, gap: str) -> None:
    found = _find(name)
    assert found is not _MISSING, f"missing function {name} ({gap})"
    assert callable(found), f"{name} is not callable ({gap})"


@pytest.mark.parametrize("code", REQUIRED_ERROR_CODES)
def test_error_code_in_table(code: str) -> None:
    assert code in gen_constants.ERROR_CODE_TABLE, f"ERROR_CODE_TABLE lacks {code} ({A02})"


def test_field_error_codes_has_od_bus_not_allowed() -> None:
    assert "OD_BUS_NOT_ALLOWED" in gen_constants.FIELD_ERROR_CODES, (
        f"FIELD_ERROR_CODES lacks OD_BUS_NOT_ALLOWED ({A02})"
    )


def test_vehicle_classes_exclude_bus() -> None:
    classes = gen_constants.VEHICLE_CLASSES
    assert classes, f"VEHICLE_CLASSES is empty ({A02})"
    assert "bus" not in classes, f"VEHICLE_CLASSES must not contain bus ({A02})"


def test_vtype_defaults_carry_version() -> None:
    assert "version" in gen_constants.VTYPE_DEFAULTS, f"VTYPE_DEFAULTS lacks version ({A02})"


def test_demand_revision_manifest_fields() -> None:
    fields = set(contract_models.DemandRevisionManifest.model_fields)
    needed = {"zone_set_revision_id", "assumptions", "routability", "data_label", "provenance"}
    missing = sorted(needed - fields)
    assert not missing, f"DemandRevisionManifest lacks {missing} ({A02})"


def test_demand_artifact_roles_include_od_inputs_and_vtypes() -> None:
    roles: set[str] = set()
    for artifact in _fields_of(contract_models.DemandRevisionManifest, "artifacts"):
        info = artifact.model_fields.get("role")
        if info is not None:
            roles |= {a for a in typing.get_args(info.annotation) if isinstance(a, str)}
            for inner in typing.get_args(info.annotation):
                roles |= {a for a in typing.get_args(inner) if isinstance(a, str)}
    missing = sorted({"odInputs", "vtypes"} - roles)
    assert not missing, f"DemandRevisionManifest artifact roles lack {missing} ({A02})"


def test_demand_build_failure_details_shape() -> None:
    details: list[type[BaseModel]] = []
    for failure in _fields_of(contract_models.DemandBuild, "failure"):
        details += _fields_of(failure, "details")
    assert details, f"DemandBuild.failure.details is not defined ({X01})"
    names = set().union(*(set(d.model_fields) for d in details))
    missing = sorted({"total_trips", "by_vehicle_class", "tool"} - names)
    assert not missing, f"DemandBuild.failure.details lacks {missing} ({X01})"


@pytest.mark.parametrize("case", REQUIRED_DRAFT_CASES)
def test_demand_draft_fixture_case_exists(case: str) -> None:
    assert (Path(DEMAND_DRAFT_FIXTURES_DIR) / case).is_dir(), (
        f"demand draft fixture case {case} is missing ({X01})"
    )


# --- D-15 additions (task 17.1, gap A-15) -------------------------------------------------------
A15 = "A-15"


def test_default_demand_contracts_exist() -> None:
    for name in ("DefaultDemandInputs", "DefaultDemand"):
        assert _find(name) is not _MISSING, f"missing contract {name} ({A15})"


def test_default_demand_constants_exist() -> None:
    for name in (
        "DEFAULT_DEMAND_ASSUMPTIONS_VERSION",
        "DEFAULT_DEMAND_SEED",
        "SYSTEM_ACTOR_ID",
    ):
        assert _find(name) is not _MISSING, f"missing constant {name} ({A15})"


def test_default_demand_error_codes_in_table() -> None:
    for code in ("DEFAULT_DEMAND_NO_GATEWAYS", "DEFAULT_ZONE_SET_INVALID"):
        assert code in gen_constants.ERROR_CODE_TABLE, f"ERROR_CODE_TABLE lacks {code} ({A15})"


def test_manifest_and_carriers_have_origin_and_assumptions_version() -> None:
    for model in (
        contract_models.DemandRevisionManifest,
        contract_models.DemandBuild,
        contract_models.DemandPointer,
        contract_models.ZoneSetManifest,
    ):
        fields = set(model.model_fields)
        missing = sorted({"origin", "assumptions_version"} - fields)
        assert not missing, f"{model.__name__} lacks {missing} ({A15})"
