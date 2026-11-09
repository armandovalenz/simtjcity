"""Tests of the FAKE ports themselves (task 10.1): they must model the documented semantics that
the orchestrator tests rely on, or those tests would prove nothing.
"""

import re

import pytest

from simtj_demand.ports import REMOVE, AlreadyExists, PublishResult, StatusUpdate
from simtj_demand.testing.fakes import (
    CapturingLogger,
    FakeClock,
    InMemoryBlobs,
    InMemoryStore,
    RecordingIdSource,
    StoreError,
)

P = "PROJECT#prj-test"


def build(status: str = "PENDING") -> dict:
    return {
        "PK": P,
        "SK": "DBUILD#dbuild-1",
        "status": status,
        "ProjectItemsPK": "PROJECTITEMS#prj-test",
    }


def pointer() -> dict:
    return {"PK": P, "SK": "DEMAND#demand-1", "projectId": "prj-test", "status": "READY"}


def claim() -> dict:
    return {"PK": P, "SK": "DEMANDFP#sha256:x", "demandRevisionId": "demand-1"}


def update() -> StatusUpdate:
    return StatusUpdate(
        P, "DBUILD#dbuild-1", "READY", ("PENDING", "BUILDING"), {"demandRevisionId": "demand-1"}
    )


def test_put_if_absent_is_conditional() -> None:
    store = InMemoryStore()
    assert store.put_if_absent(pointer()) is True
    assert store.put_if_absent({**pointer(), "status": "FAILED"}) is False
    assert store.get_item(P, "DEMAND#demand-1")["status"] == "READY"


def test_get_item_returns_a_copy() -> None:
    store = InMemoryStore()
    store.seed(build())
    store.get_item(P, "DBUILD#dbuild-1")["status"] = "FAILED"
    assert store.get_item(P, "DBUILD#dbuild-1")["status"] == "PENDING"


def test_update_status_is_guarded_and_set_only() -> None:
    store = InMemoryStore()
    store.seed(build())
    assert store.update_status(P, "DBUILD#dbuild-1", "BUILDING", ["PENDING"], {}) is True
    assert store.update_status(P, "DBUILD#dbuild-1", "BUILDING", ["PENDING"], {}) is False
    assert store.update_status(P, "DBUILD#missing", "FAILED", ["PENDING"], {}) is False
    with pytest.raises(ValueError, match="REMOVE"):
        store.update_status(P, "DBUILD#dbuild-1", "FAILED", ["BUILDING"], {"failure": REMOVE})
    assert store.get_item(P, "DBUILD#dbuild-1")["ProjectItemsPK"] == "PROJECTITEMS#prj-test"


def test_transact_publish_writes_everything() -> None:
    store = InMemoryStore()
    store.seed(build())
    assert store.transact_publish(pointer(), claim(), update()) == PublishResult.PUBLISHED
    assert store.get_item(P, "DEMAND#demand-1") is not None
    assert store.get_item(P, "DEMANDFP#sha256:x") is not None
    done = store.get_item(P, "DBUILD#dbuild-1")
    assert (done["status"], done["demandRevisionId"]) == ("READY", "demand-1")


@pytest.mark.parametrize(
    ("setup", "expected", "index"),
    [
        (lambda s: s.seed(claim()), PublishResult.CLAIM_EXISTS, 1),
        (
            lambda s: s.items[(P, "DBUILD#dbuild-1")].update(status="FAILED"),
            PublishResult.BUILD_NOT_ACTIVE,
            2,
        ),
        (
            lambda s: s.seed({"PK": P, "SK": "META", "deleting": True}),
            PublishResult.PROJECT_DELETING,
            3,
        ),
    ],
)
def test_transact_publish_is_all_or_nothing(setup, expected, index) -> None:
    store = InMemoryStore()
    store.seed(build())
    setup(store)
    before = {k: dict(v) for k, v in store.items.items()}
    assert store.transact_publish(pointer(), claim(), update()) == expected
    assert store.last_cancellations[index] == expected
    assert store.items == before  # nothing was written


def test_project_check_passes_when_deleting_is_absent_or_false() -> None:
    for meta in ({"PK": P, "SK": "META"}, {"PK": P, "SK": "META", "deleting": False}):
        store = InMemoryStore()
        store.seed(build())
        store.seed(meta)
        assert store.transact_publish(pointer(), claim(), update()) == PublishResult.PUBLISHED


def test_pointer_collision_is_a_store_error() -> None:
    store = InMemoryStore()
    store.seed(build())
    store.seed(pointer())
    with pytest.raises(StoreError):
        store.transact_publish(pointer(), claim(), update())


def test_blobs_if_none_match_and_logs() -> None:
    blobs = InMemoryBlobs()
    blobs.put_if_absent("a", b"1", "application/json")
    with pytest.raises(AlreadyExists):
        blobs.put_if_absent("a", b"2", "application/json")
    assert blobs.get("a") == b"1"
    assert blobs.read_log == ["a"]
    with pytest.raises(KeyError):
        blobs.get("missing")
    blobs.delete("a")
    assert (blobs.write_log, blobs.delete_log, blobs.objects) == (["a"], ["a"], {})


def test_blobs_failure_injection_per_key() -> None:
    blobs = InMemoryBlobs()
    blobs.fail_put["bad"] = OSError("put")
    blobs.put_if_absent("ok", b"x", "application/json")
    with pytest.raises(OSError, match="put"):
        blobs.put_if_absent("bad", b"x", "application/json")
    assert "bad" not in blobs.objects
    blobs.fail_delete["ok"] = OSError("delete")
    with pytest.raises(OSError, match="delete"):
        blobs.delete("ok")
    assert "ok" in blobs.objects


def test_clock_and_ids_are_deterministic() -> None:
    clock = FakeClock()
    assert clock.now() == "2026-11-08T00:00:00.000Z"
    clock.advance(1.5)
    assert clock.now() == "2026-11-08T00:00:01.500Z"
    assert clock.monotonic() == 1001.5
    ids = RecordingIdSource()
    assert re.fullmatch(r"demand-[0-9a-z]{26}", ids.new_demand_revision_id())
    assert re.fullmatch(
        r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",
        ids.new_correlation_id(),
    )
    assert ids.calls == ["demand_revision_id", "correlation_id"]


def test_capturing_logger_enforces_the_catalogue() -> None:
    logger = CapturingLogger()
    logger.log("INFO", "demand.build.started", correlationId="c")
    assert logger.messages() == ["demand.build.started"]
    with pytest.raises(ValueError, match="catalogue"):
        logger.log("INFO", "demand.something.else")
    with pytest.raises(ValueError, match="field"):
        logger.log("INFO", "demand.build.started", prompt="secret")
