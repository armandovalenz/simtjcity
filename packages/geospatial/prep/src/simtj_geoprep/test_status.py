"""Guarded StudyArea updates (Requirements 2.1, 2.6, 2.7) against the in-memory fake."""

from __future__ import annotations

from hypothesis import given
from hypothesis import strategies as st

from simtj_geoprep import status
from simtj_geoprep.fakes import FakeDb

P, A = "prj-t", "area-t"
PIP = "PROJECTITEMS#prj-t"


def _db(state: str = "PENDING") -> FakeDb:
    db = FakeDb()
    db.items[status.study_area_key(P, A)] = {"status": state, "networkRevisionId": "net-old"}
    return db


def _item(db: FakeDb) -> dict[str, object]:
    return db.items[status.study_area_key(P, A)]


def test_happy_path_walks_the_states_and_sets_the_revision() -> None:
    db = _db()
    assert status.to_preparing(db, P, A)
    assert status.to_validating(db, P, A)
    assert status.to_ready(db, P, A, "net-1")
    assert db.history == ["PREPARING", "VALIDATING", "READY"]
    assert _item(db)["networkRevisionId"] == "net-1"
    assert _item(db)["ProjectItemsPK"] == PIP


def test_wrong_source_state_is_rejected_without_writing() -> None:
    db = _db("PENDING")
    assert not status.to_validating(db, P, A)
    assert not status.to_ready(db, P, A, "net-1")
    assert db.history == []


def test_failed_removes_the_revision_and_stores_the_failure() -> None:
    db = _db("VALIDATING")
    reasons = [{"reason": "ORPHAN_EDGE", "ids": ["e1"], "count": 1}]
    assert status.to_failed(db, P, A, "TOPOLOGY_INVALID", reasons)
    item = _item(db)
    assert item["status"] == "FAILED"
    assert "networkRevisionId" not in item
    assert item["failure"] == {"code": "TOPOLOGY_INVALID", "reasons": reasons}
    assert item["ProjectItemsPK"] == PIP


def test_missing_item_is_a_rejected_guard() -> None:
    assert not status.to_preparing(FakeDb(), P, A)


@given(st.lists(st.sampled_from(["prep", "val", "ready", "fail"]), max_size=12))
def test_terminal_states_never_move(steps: list[str]) -> None:
    """Property: after READY or FAILED the status, revision and failure stay as they were."""
    db = _db()
    _item(db).pop("networkRevisionId")
    terminal: dict[str, object] | None = None
    for step in steps:
        if step == "prep":
            status.to_preparing(db, P, A)
        elif step == "val":
            status.to_validating(db, P, A)
        elif step == "ready":
            status.to_ready(db, P, A, "net-1")
        else:
            status.to_failed(db, P, A, "PREPARATION_TASK_FAILED")
        if terminal is None and _item(db)["status"] in ("READY", "FAILED"):
            terminal = dict(_item(db))
        if terminal is not None:
            assert _item(db) == terminal
