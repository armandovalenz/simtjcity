"""Guarded StudyArea status updates (design, "Job status guards"; Requirements 2.1, 2.6, 2.7).

Every update is conditional on the current ``status`` and writes ``ProjectItemsPK`` unchanged
(GP-21). ``READY`` and ``FAILED`` are terminal: no guard lists them as a source, so a late
writer can never move a terminal item. Each function returns ``False`` when the guard rejects.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from simtj_contracts import project_items_partition_value
from simtj_contracts._generated.constants import (
    MAX_FAILURE_REASON_LENGTH,
    MAX_FAILURE_REASONS,
    MAX_REASON_IDS,
)

from .store import ConditionFailed, DbPort

OVERFLOW_REASON = "OTHER_REASONS"
MAX_REASON_COUNT = 10_000_000  # contract bound on ``count``
FAILABLE_FROM = ("PENDING", "PREPARING", "VALIDATING")


def study_area_key(project_id: str, area_id: str) -> tuple[str, str]:
    return f"PROJECT#{project_id}", f"AREA#{area_id}"


def _transition(
    db: DbPort,
    project_id: str,
    area_id: str,
    sources: Sequence[str],
    set_values: Mapping[str, Any],
    remove: Sequence[str] = (),
) -> bool:
    pk, sk = study_area_key(project_id, area_id)
    values = {
        **set_values,
        "ProjectItemsPK": project_items_partition_value(project_id=project_id),
    }
    try:
        db.guarded_update(pk, sk, status_in=sources, set_values=values, remove=remove)
    except ConditionFailed:
        return False
    return True


def to_preparing(db: DbPort, project_id: str, area_id: str) -> bool:
    return _transition(db, project_id, area_id, ("PENDING",), {"status": "PREPARING"})


def to_validating(db: DbPort, project_id: str, area_id: str) -> bool:
    return _transition(db, project_id, area_id, ("PREPARING",), {"status": "VALIDATING"})


def to_ready(db: DbPort, project_id: str, area_id: str, network_revision_id: str) -> bool:
    return _transition(
        db,
        project_id,
        area_id,
        ("VALIDATING",),
        {"status": "READY", "networkRevisionId": network_revision_id},
    )


def _bounded(reason: Mapping[str, Any]) -> dict[str, Any]:
    ids = [str(i) for i in reason.get("ids", ())][:MAX_REASON_IDS]
    count = min(max(int(reason.get("count", len(ids))), 0), MAX_REASON_COUNT)
    text = str(reason["reason"])[:MAX_FAILURE_REASON_LENGTH]
    return {"reason": text, "ids": ids, "count": count}


def bound_reasons(reasons: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Fit ``reasons`` to the StudyArea contract: at most ``MAX_FAILURE_REASONS`` entries,
    ``MAX_REASON_IDS`` ids each and ``MAX_FAILURE_REASON_LENGTH`` characters of text.

    Deterministic: the first ``MAX_FAILURE_REASONS - 1`` reasons are kept in order and the rest
    are aggregated into one ``OTHER_REASONS`` entry (sorted unique ids, summed count).
    """
    bounded = [_bounded(r) for r in reasons]
    if len(bounded) <= MAX_FAILURE_REASONS:
        return bounded
    kept, rest = bounded[: MAX_FAILURE_REASONS - 1], bounded[MAX_FAILURE_REASONS - 1 :]
    ids = sorted({i for r in rest for i in r["ids"]})[:MAX_REASON_IDS]
    count = min(sum(r["count"] for r in rest), MAX_REASON_COUNT)
    return [*kept, {"reason": OVERFLOW_REASON, "ids": ids, "count": count}]


def to_failed(
    db: DbPort,
    project_id: str,
    area_id: str,
    code: str,
    reasons: Sequence[Mapping[str, Any]] = (),
) -> bool:
    failure = {"code": code, "reasons": bound_reasons(reasons)}
    return _transition(
        db,
        project_id,
        area_id,
        FAILABLE_FROM,
        {"status": "FAILED", "failure": failure},
        remove=("networkRevisionId",),
    )
