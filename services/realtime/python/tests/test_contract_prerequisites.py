"""Prerequisite test (task 1.3, gap X-01): names every simtj_contracts item this spec needs that
is missing, with its gap ID. It must pass before the publisher tasks start."""

import importlib
from collections.abc import Mapping

import pytest
import simtj_contracts

REQUIRED_NAMES = (
    "parse_contract",
    "to_wire",
    "RunEvent",
    "MAX_MQTT_PAYLOAD_BYTES",
    "MAX_TELEMETRY_VEHICLES",
    "MAX_SUMO_ID_LENGTH",
    "SERVICE_REGION_BBOX_WGS84",
    "canonical_json",
)
REQUIRED_ERROR_CODES = (
    "EVENT_INVALID",
    "PUBLISH_FAILED",
    "EVENT_SEQUENCE_STALE",
    "TOPIC_ID_INVALID",
    "PAYLOAD_TOO_LARGE",
    "INTERNAL_ERROR",
)


def _lookup(name: str) -> object | None:
    if hasattr(simtj_contracts, name):
        return getattr(simtj_contracts, name)
    for module in ("simtj_contracts.validation", "simtj_contracts.canonical_json"):
        mod = importlib.import_module(module)
        if hasattr(mod, name):
            return getattr(mod, name)
    constants = importlib.import_module("simtj_contracts._generated.constants")
    return getattr(constants, name, None)


def test_required_contract_names_exist() -> None:
    missing = [name for name in REQUIRED_NAMES if _lookup(name) is None]
    assert not missing, f"Missing from simtj_contracts (X-01): {', '.join(missing)}"


def test_required_error_codes_exist() -> None:
    table = _lookup("ERROR_CODE_TABLE")
    assert isinstance(table, Mapping)
    missing = [code for code in REQUIRED_ERROR_CODES if code not in table]
    assert not missing, f"Missing ERROR_CODE_TABLE rows (X-01): {', '.join(missing)}"


# Gap X-17 (owner: contracts-agent): the package root does not re-export these, so this package
# imports them from simtj_contracts.validation and simtj_contracts._generated.constants. strict
# xfail: green while the gap is open, red once the root exports them (then delete the fallbacks).
@pytest.mark.xfail(strict=True, reason="gap X-17: simtj_contracts root lacks these names")
def test_root_exports_constants_and_helpers() -> None:
    missing = [name for name in REQUIRED_NAMES if not hasattr(simtj_contracts, name)]
    assert not missing, f"Not exported by simtj_contracts root (X-17): {', '.join(missing)}"
