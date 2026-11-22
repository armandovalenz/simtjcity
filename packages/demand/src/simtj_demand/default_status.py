"""``StudyArea.defaultDemand`` status writes of a default build (geospatial-persistence R30).

The Default_Demand_Job (``services/api``) claims ``defaultDemand`` with status ``PENDING`` and then
``BUILDING`` before it starts this builder. When the builder finishes a ``DEFAULT`` build it records
the outcome here, so the study area shows the default as ``READY`` or ``FAILED`` with no further
step. Every write is a compare-and-set of the whole ``defaultDemand`` map, so a concurrent writer
(the failure handler, a retry) cannot be overwritten.

The study area ``status`` and ``networkRevisionId`` are never written (30.11): a failed default
leaves the area ``READY``. Nothing here raises: a status that cannot be recorded is logged by the
caller and the Demand_Build item remains the source of truth.
"""

from __future__ import annotations

from typing import Any, Final

from simtj_contracts import ERROR_CODE_TABLE, parse_contract

from simtj_demand.aws_store import area_sk, project_pk
from simtj_demand.ports import Store

ATTRIBUTE: Final = "defaultDemand"
_OPEN: Final = ("PENDING", "BUILDING")
_ATTEMPTS: Final = 3


def _retryable(code: str) -> bool:
    entry = ERROR_CODE_TABLE.get(code)
    return bool(entry["retryable"]) if entry is not None else False


def _swap(
    store: Store,
    project_id: str,
    area_id: str,
    network_revision_id: str,
    build: Any,
) -> bool:
    """Read, derive the next map with ``build(current)`` and swap; repeat when a writer raced."""
    pk, sk = project_pk(project_id), area_sk(area_id)
    for _ in range(_ATTEMPTS):
        item = store.get_item(pk, sk)
        if (
            item is None
            or item.get("status") != "READY"
            or item.get("networkRevisionId") != network_revision_id
        ):
            return False
        current = item.get(ATTRIBUTE)
        if not isinstance(current, dict) or current.get("status") not in _OPEN:
            return False  # absent, or already terminal: nothing to move
        new = build(current)
        parsed = parse_contract("DefaultDemand", new)
        if not parsed.ok:
            return False
        if store.swap_attribute(pk, sk, ATTRIBUTE, current, new):
            return True
    return False


def record_default_ready(
    store: Store,
    *,
    project_id: str,
    area_id: str,
    network_revision_id: str,
    zone_set_revision_id: str,
    demand_revision_id: str,
) -> bool:
    """``PENDING`` or ``BUILDING`` to ``READY`` with both revision IDs (30.10)."""

    def build(current: dict[str, Any]) -> dict[str, Any]:
        return {
            "status": "READY",
            "assumptionsVersion": current["assumptionsVersion"],
            "zoneSetRevisionId": zone_set_revision_id,
            "demandRevisionId": demand_revision_id,
        }

    return _swap(store, project_id, area_id, network_revision_id, build)


def record_default_failed(
    store: Store,
    *,
    project_id: str,
    area_id: str,
    network_revision_id: str,
    code: str,
) -> bool:
    """``PENDING`` or ``BUILDING`` to ``FAILED`` with the stable code and ``retryable`` (30.11)."""

    def build(current: dict[str, Any]) -> dict[str, Any]:
        failed: dict[str, Any] = {
            "status": "FAILED",
            "assumptionsVersion": current["assumptionsVersion"],
            "failure": {"code": code, "retryable": _retryable(code)},
        }
        if "zoneSetRevisionId" in current:
            failed["zoneSetRevisionId"] = current["zoneSetRevisionId"]
        return failed

    return _swap(store, project_id, area_id, network_revision_id, build)
