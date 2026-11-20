"""Prerequisite test (task 1.3, gap X-01): names every simtj_contracts item this spec needs that
is missing, with its gap ID. It must pass before the publisher tasks start."""

from collections.abc import Mapping

import simtj_contracts

REQUIRED_NAMES = (
    "parse_contract",
    "to_wire",
    "RunEvent",
    "MAX_MQTT_PAYLOAD_BYTES",
    "MAX_TELEMETRY_VEHICLES_PER_PART",
    "MAX_TELEMETRY_PARTS",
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
    return getattr(simtj_contracts, name, None)


def test_required_contract_names_exist() -> None:
    missing = [name for name in REQUIRED_NAMES if _lookup(name) is None]
    assert not missing, f"Missing from simtj_contracts (X-01): {', '.join(missing)}"


def test_required_error_codes_exist() -> None:
    table = _lookup("ERROR_CODE_TABLE")
    assert isinstance(table, Mapping)
    missing = [code for code in REQUIRED_ERROR_CODES if code not in table]
    assert not missing, f"Missing ERROR_CODE_TABLE rows (X-01): {', '.join(missing)}"


# Gap X-17 closed: the package root exports the constants and helpers directly.
def test_root_exports_constants_and_helpers() -> None:
    missing = [name for name in REQUIRED_NAMES if not hasattr(simtj_contracts, name)]
    assert not missing, f"Not exported by simtj_contracts root: {', '.join(missing)}"
