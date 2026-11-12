"""Unit tests for the item builders and the in-memory store FAKE (tasks 9.1, 9.4)."""

import pytest

from simtj_evaluation_agent.api.report_list import list_entry_sort_key, to_summary
from simtj_evaluation_agent.contracts import ID_PATTERNS
from simtj_evaluation_agent.items import (
    evaluation_key_item,
    evaluation_request_item,
    idempotency_record_item,
    item_size_bytes,
    parse_request_item,
    project_not_deleting_check,
    report_list_entry_item,
    strip_key_attributes,
)
from simtj_evaluation_agent.ports import (
    ConditionFailed,
    ObjectExists,
    ProjectCheck,
    Put,
    TransactionCancelled,
    Update,
)
from simtj_evaluation_agent.testing.fakes import (
    InMemoryArtifacts,
    InMemoryEvaluationStore,
    SeqIdSource,
)
from simtj_evaluation_agent.testing.generators import CORRELATION_ID, CREATED_AT

COMMON = {
    "project_id": "prj-demo",
    "goal": None,
    "locale": "en-US",
    "created_at": CREATED_AT,
}


def request_item(request_id: str = "req-ka") -> dict:
    return evaluation_request_item(
        request_id=request_id,
        comparison_id="cmp-001",
        status="QUEUED",
        created_by="sub-1",
        correlation_id=CORRELATION_ID,
        **COMMON,
    )


def test_builders_set_project_items_pk_except_the_idempotency_record() -> None:
    key = evaluation_key_item(
        comparison_id="cmp-001",
        evaluation_key="k" * 64,
        request_id="req-ka",
        report_id="rep-ka",
        result_s3_key="projects/prj-demo/ai/evaluations/rep-ka/report.json",
        result_checksum="sha256:" + "0" * 64,
        **COMMON,
    )
    entry = report_list_entry_item(
        comparison_id="cmp-001", request_id="req-ka", report_id="rep-ka", **COMMON
    )
    idem = idempotency_record_item(
        sub="sub-1",
        key="k" * 16,
        request_hash="h",
        status_code=202,
        response_body={"requestId": "req-ka"},
        created_at=CREATED_AT,
        expires_at=1,
    )
    for item in (request_item(), key, entry):
        assert item["ProjectItemsPK"] == "PROJECTITEMS#prj-demo"
    assert "ProjectItemsPK" not in idem
    assert (idem["PK"], idem["SK"]) == ("IDEMP#sub-1", "KEY#" + "k" * 16)


def test_generated_request_id_matches_the_req_pattern() -> None:
    import re

    assert re.fullmatch(ID_PATTERNS["req"], SeqIdSource().request_id())


def test_list_entries_sort_newest_first_then_by_request_id() -> None:
    same_a = list_entry_sort_key("2026-10-30T20:00:00.000Z", "req-ka")
    same_b = list_entry_sort_key("2026-10-30T20:00:00.000Z", "req-kb")
    later = list_entry_sort_key("2026-10-30T20:00:00.001Z", "req-kz")
    assert sorted([same_b, later, same_a]) == [later, same_a, same_b]
    assert len(same_a.split("#")[1]) == 13


def test_to_summary_drops_created_by_result_key_and_project() -> None:
    entry = report_list_entry_item(
        comparison_id="cmp-001", request_id="req-ka", report_id="rep-ka", **COMMON
    )
    entry["createdBy"] = "sub-1"
    entry["resultS3Key"] = "x"
    assert set(to_summary(entry)) == {"requestId", "reportId", "goal", "locale", "createdAt"}


def test_project_check_uses_the_ea22_expression() -> None:
    check = project_not_deleting_check("prj-demo")
    assert check["Key"] == {"PK": "PROJECT#prj-demo", "SK": "META"}
    assert check["ConditionExpression"] == (
        "attribute_exists(PK) AND (attribute_not_exists(deleting) OR deleting <> :true)"
    )


def test_parse_request_item_round_trips_and_rejects_corruption() -> None:
    item = request_item()
    assert {"PK", "SK", "ProjectItemsPK"}.isdisjoint(strip_key_attributes(item))
    parsed = parse_request_item(item)
    assert (parsed.request_id, parsed.status, parsed.attempt) == ("req-ka", "QUEUED", 0)
    broken = dict(item, status="MAYBE")
    with pytest.raises(ValueError):
        parse_request_item(broken)
    assert item_size_bytes(item) < 2000


def test_store_conditional_put_update_and_ttl() -> None:
    store = InMemoryEvaluationStore()
    store.put_item(request_item())
    with pytest.raises(ConditionFailed):
        store.put_item(request_item())
    store.update_item("EVALREQ#req-ka", "META", {"status": "RUNNING"}, expect_status=("QUEUED",))
    with pytest.raises(ConditionFailed):
        store.update_item(
            "EVALREQ#req-ka", "META", {"status": "RUNNING"}, expect_status=("QUEUED",)
        )
    store.seed(
        {"PK": "IDEMP#s", "SK": "KEY#k", "expiresAt": int(store.clock.now().timestamp()) + 5}
    )
    assert store.get_item("IDEMP#s", "KEY#k") is not None
    store.clock.advance(seconds=5)
    assert store.get_item("IDEMP#s", "KEY#k") is None


def test_store_query_orders_ascending_and_honours_prefix_and_limit() -> None:
    store = InMemoryEvaluationStore()
    for i, created in enumerate(("20:00:00.000", "20:00:00.002", "20:00:00.001")):
        store.seed(
            report_list_entry_item(
                comparison_id="cmp-001",
                request_id=f"req-k{i}",
                report_id=f"rep-k{i}",
                **{**COMMON, "created_at": f"2026-10-30T{created}Z"},
            )
        )
    store.seed({"PK": "EVALKEY#cmp-001", "SK": "KEY#abc"})
    rows = store.query_prefix("EVALKEY#cmp-001", "LIST#", limit=2)
    assert [r["requestId"] for r in rows] == ["req-k1", "req-k2"]


def test_transaction_is_all_or_nothing_with_per_entry_reasons() -> None:
    store = InMemoryEvaluationStore()
    store.seed_project("prj-demo", deleting=True)
    before = store.snapshot()
    with pytest.raises(TransactionCancelled) as error:
        store.transact_write([Put(request_item()), ProjectCheck("prj-demo")])
    assert error.value.reasons == (None, "ConditionalCheckFailed")
    assert store.snapshot() == before
    store.set_deleting("prj-demo", False)
    store.transact_write([Put(request_item()), ProjectCheck("prj-demo")])
    store.transact_write(
        [
            Update("EVALREQ#req-ka", "META", {"status": "RUNNING"}, ("QUEUED",)),
            ProjectCheck("prj-demo"),
        ]
    )
    assert store.get_item("EVALREQ#req-ka", "META")["status"] == "RUNNING"


def test_artifacts_refuse_overwrite_and_log_writes_and_deletes() -> None:
    artifacts = InMemoryArtifacts()
    artifacts.put_if_absent("k", b"one")
    with pytest.raises(ObjectExists):
        artifacts.put_if_absent("k", b"two")
    artifacts.tamper("k")
    assert artifacts.get("k") != b"one"
    artifacts.delete("k")
    assert (artifacts.writes, artifacts.deletes, artifacts.get("k")) == (["k"], ["k"], None)
